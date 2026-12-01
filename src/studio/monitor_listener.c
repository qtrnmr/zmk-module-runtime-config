// Copyright (c) 2026 qtrnmr
// SPDX-License-Identifier: MIT
//
// ZMK Runtime Monitor - Event listeners. While rt_monitor_enabled(), every
// position / layer / keycode event is forwarded to ZMK Studio as one
// `zmk__monitor` custom notification. Modelled on cormoran's
// src/studio/input_processor_listener.c (encode callback + find_subsystem_index).
//
// Runs on the central: peripheral key positions already arrive here through the
// split transport with `source` set, so the left half needs no change.
//
// ---- Never send to nobody ---------------------------------------------------
// These listeners run inside key processing, and ZMK's Studio send does not
// return until the whole frame is in its TX ring: rpc.c rpc_tx_buffer_write()
// sleeps 1 ms and retries, with no limit, while the ring is full. If the host
// has stopped reading, the ring never drains, the send never returns, and the
// keyboard takes no more keys until it is reset (2026-12-01: `zmkrt ui`
// stopped with Ctrl-C while 練習モード was open). Worse, ZMK's UART TX callback
// (uart_rpc_transport.c serial_cb) spins for as long as the ring holds bytes
// and uart_fifo_fill() takes none, and the CDC ACM driver takes none while the
// bus is suspended. It spins on the cooperative USB work queue, so a single
// frame sent while the host sleeps hangs the keyboard. So before each
// notification, while the USB transport is selected:
//
//  (a) Gone: USB unplugged (zmk_usb_get_status() disconnected, or no status
//      ever seen), or the port closed (DTR low on the Studio UART; the host
//      drops it when the last process closes the port, killed or not). Send
//      nothing and switch the monitor off.
//  (b) Room: the TX ring must have room for this exact frame plus
//      MONITOR_TX_SLACK. A reader that looks alive (DTR high, bus awake) gets
//      up to MONITOR_ROOM_WAIT_MS to make room, 1 ms at a time; any other
//      reader (BLE transport, DTR unreadable) gets no wait. No room -> drop
//      the notification. When drops go on for MONITOR_GIVE_UP_MS with nothing
//      sent in between, switch the monitor off.
//  (c) Asleep: the bus is suspended (the host sleeps, e.g. the 小窓 left open
//      and a key pressed to wake the Mac). Send nothing, but leave the monitor
//      on: the host comes back with the same page open. Checked before (b), so
//      a sleeping host is never waited on.
//
// DTR needs CONFIG_UART_LINE_CTRL (the studio-rpc-usb-uart snippet turns it
// on). Without it, or on a UART that cannot report DTR, (a) goes by the USB
// state alone and (b) does not wait. A program that opens the port without
// raising DTR gets no monitor. Without USB at all (no CONFIG_USB_DEVICE_STACK)
// only (b) is left, without the wait.
//
// What this does NOT cover:
//  - Checking and sending are not one step. The host can suspend, or another
//    writer (an RPC response, another subsystem's notification) can take the
//    room, between our check and ZMK draining the frame; then ZMK waits or
//    spins as described above. Those other writers are not guarded at all.
//    Only ZMK can close this (rpc.c, uart_rpc_transport.c).
//  - A host that keeps DTR high but stops reading (the process is stopped,
//    another program holds the port) costs up to MONITOR_ROOM_WAIT_MS per
//    notification, a few per key, for MONITOR_GIVE_UP_MS until the monitor
//    switches itself off.
//  - Dropping loses events. A lost key or keycode event does not come back; a
//    layer notification carries the whole state, so the next one puts the UI
//    right. With the default 64-byte ring (CONFIG_ZMK_STUDIO_RPC_TX_BUF_SIZE)
//    and ~22-byte key frames, the wait in (b) is what keeps a burst (a
//    hold-tap deciding and replaying the keys it held back) whole; a larger
//    ring makes the wait rarely needed. Not too large, though: ZMK's
//    serial_cb also spins when this ring holds more than the CDC ACM ring
//    (CONFIG_USB_CDC_ACM_RINGBUF_SIZE) has free, even with the host reading.
//    With a 1024-byte CDC ring, a model of the two rings found that possible
//    from 363 bytes up while a long response (the ~3.4 KB keymap) streams;
//    256 stays clear of it.

#include <string.h>

#include <pb_encode.h>
#include <zephyr/drivers/uart.h>
#include <zephyr/kernel.h>
#include <zephyr/logging/log.h>
#include <zephyr/sys/ring_buffer.h>

#include <zmk/endpoints.h>
#include <zmk/event_manager.h>
#include <zmk/events/keycode_state_changed.h>
#include <zmk/events/layer_state_changed.h>
#include <zmk/events/position_state_changed.h>
#include <zmk/keymap.h>
#include <zmk/monitor/monitor.pb.h>
#include <zmk/runtime_monitor.h>
#include <zmk/studio/custom.h>
#include <zmk/studio/rpc.h>
#if IS_ENABLED(CONFIG_USB_DEVICE_STACK) // ZMK builds src/usb.c on the same condition
#include <zmk/usb.h>
#endif

LOG_MODULE_DECLARE(zmk, CONFIG_ZMK_LOG_LEVEL);

// Bytes ZMK's frame adds around our payload: SOF + EOF (2);
// studio.Response.notification tag + length (2); studio.Notification.custom,
// field 100, tag (2) + length (1); custom.Notification.custom_notification
// tag + length (2); CustomNotification.subsystem_index tag + value (2);
// CustomNotification.payload tag + length (2). None of these can be a framing
// byte that needs escaping: the tags are wire type 0 or 2, and the lengths and
// the subsystem index stay below 0x80. Only the payload can need escaping.
#define MONITOR_FRAME_ENVELOPE 13
// Headroom on top of the computed frame, for whatever the count above misses.
#define MONITOR_TX_SLACK 8
// How long notifications may go on being dropped, with none sent in between,
// before the monitor switches itself off.
#define MONITOR_GIVE_UP_MS 1000
// How long a reader that looks alive (DTR high, bus awake) may take to make
// room in the TX ring before a notification is dropped. Once this thread
// sleeps, ZMK's USB work queue moves the ring into the USB stack within a
// millisecond or two, so a reader that is really there needs far less. The
// cost falls on a reader that holds the port without reading: this much per
// notification, a few per key, until MONITOR_GIVE_UP_MS of drops switches the
// monitor off. 15 ms keeps that a sluggish second instead of a hang.
#define MONITOR_ROOM_WAIT_MS 15
// ZMK's FRAMING_SOF / FRAMING_ESC / FRAMING_EOF (app/src/studio/msg_framing.h,
// not on the include path). A payload byte in this range goes out as ESC + byte.
#define MONITOR_FRAMING_FIRST 0xAB
#define MONITOR_FRAMING_LAST 0xAD

// One notification, encoded once up front, so that the room check measures
// exactly the bytes that are sent.
struct monitor_payload {
    uint8_t buf[zmk_monitor_Notification_size];
    size_t len;
};

// Writes the pre-encoded notification as the custom notification payload. ZMK
// may call it twice (a sizing pass, then the real one); both write the same
// bytes. raise_zmk_studio_custom_notification() runs it synchronously, so the
// caller's stack variable stays valid (see zmk/studio/custom.h).
static bool write_payload(pb_ostream_t *stream, const pb_field_t *field, void *const *arg) {
    const struct monitor_payload *payload = *arg;
    return pb_encode_tag_for_field(stream, field) &&
           pb_encode_string(stream, payload->buf, payload->len);
}

static uint8_t find_subsystem_index(const char *identifier) {
    extern struct zmk_rpc_custom_subsystem _zmk_rpc_custom_subsystem_list_start[];
    extern struct zmk_rpc_custom_subsystem _zmk_rpc_custom_subsystem_list_end[];

    uint8_t index = 0;
    for (struct zmk_rpc_custom_subsystem *subsys = _zmk_rpc_custom_subsystem_list_start;
         subsys < _zmk_rpc_custom_subsystem_list_end; subsys++) {
        if (strcmp(subsys->identifier, identifier) == 0) {
            return index;
        }
        index++;
    }
    return 0; // Default to first subsystem if not found
}

#define MONITOR_HAS_STUDIO_UART                                                                    \
    (DT_HAS_CHOSEN(zmk_studio_rpc_uart) && IS_ENABLED(CONFIG_ZMK_STUDIO_TRANSPORT_UART))

#if MONITOR_HAS_STUDIO_UART
static const struct device *const studio_uart = DEVICE_DT_GET(DT_CHOSEN(zmk_studio_rpc_uart));
#endif

// The host end of the link, as far as this side can tell.
enum monitor_reader {
    READER_UNKNOWN, // BLE transport, or DTR unreadable: (b) decides, without waiting
    READER_ALIVE,   // the bus is awake and the port is open (DTR high)
    READER_ASLEEP,  // (c) the bus is suspended
    READER_GONE,    // (a) unplugged, or the port is closed (DTR low)
};

static enum monitor_reader monitor_reader(void) {
    if (zmk_endpoints_selected().transport != ZMK_TRANSPORT_USB) {
        return READER_UNKNOWN; // frames go out over BLE; USB says nothing about that reader
    }
#if IS_ENABLED(CONFIG_USB_DEVICE_STACK)
    switch (zmk_usb_get_status()) {
    case USB_DC_SUSPEND:
        return READER_ASLEEP;
    case USB_DC_DISCONNECTED:
    case USB_DC_UNKNOWN:
        return READER_GONE;
    default:
        break;
    }
#endif
#if MONITOR_HAS_STUDIO_UART
    uint32_t dtr = 0;
    if (uart_line_ctrl_get(studio_uart, UART_LINE_CTRL_DTR, &dtr) < 0) {
        return READER_UNKNOWN;
    }
    return dtr ? READER_ALIVE : READER_GONE;
#else
    return READER_UNKNOWN;
#endif
}

// (b) above: room for `need` bytes in ZMK's TX ring, waiting for it only when
// `wait`. Each 1 ms sleep lets ZMK's USB work queue drain the ring.
static bool room_for(size_t need, bool wait) {
    struct ring_buf *tx = zmk_rpc_get_tx_buf();
    for (int slept = 0; ring_buf_space_get(tx) < need; slept++) {
        if (!wait || slept >= MONITOR_ROOM_WAIT_MS) {
            return false;
        }
        k_sleep(K_MSEC(1));
    }
    return true;
}

// When the current run of drops began; -1 while notifications are getting out.
// Two event threads racing here only blur the timing.
static int64_t dropping_since = -1;

static void monitor_off(const char *why) {
    rt_monitor_set(false);
    dropping_since = -1;
    LOG_INF("monitor: switched off, %s", why);
}

static void send_notification(zmk_monitor_Notification *notification) {
    enum monitor_reader reader = monitor_reader();
    if (reader == READER_GONE) {
        monitor_off("the USB host is gone (unplugged, or the Studio port closed)");
        return;
    }
    if (reader == READER_ASLEEP) {
        return; // (c): not a drop; the host will be back
    }

    struct monitor_payload payload;
    pb_ostream_t out = pb_ostream_from_buffer(payload.buf, sizeof(payload.buf));
    if (!pb_encode(&out, zmk_monitor_Notification_fields, notification)) {
        LOG_WRN("monitor: failed to encode notification");
        return;
    }
    payload.len = out.bytes_written;

    size_t frame = MONITOR_FRAME_ENVELOPE + payload.len;
    for (size_t i = 0; i < payload.len; i++) {
        if (payload.buf[i] >= MONITOR_FRAMING_FIRST && payload.buf[i] <= MONITOR_FRAMING_LAST) {
            frame++;
        }
    }
    if (!room_for(frame + MONITOR_TX_SLACK, reader == READER_ALIVE)) {
        int64_t now = k_uptime_get();
        if (dropping_since < 0) {
            dropping_since = now;
        } else if (now - dropping_since >= MONITOR_GIVE_UP_MS) {
            monitor_off("nothing has left the Studio TX buffer for a while");
        }
        return;
    }
    dropping_since = -1;

    raise_zmk_studio_custom_notification((struct zmk_studio_custom_notification){
        .subsystem_index = find_subsystem_index("zmk__monitor"),
        .encode_payload = {.funcs.encode = write_payload, .arg = &payload}});
}

// The whole layer state, never a delta: a client that joins mid-stream (or
// misses a frame) is corrected by the next event.
static void send_layer_state(void) {
    zmk_monitor_Notification notification = zmk_monitor_Notification_init_zero;
    notification.which_type = zmk_monitor_Notification_layers_tag;
    notification.type.layers.mask = (uint32_t)zmk_keymap_layer_state();
    notification.type.layers.highest = (uint32_t)zmk_keymap_highest_layer_active();
    send_notification(&notification);
}

static int monitor_position_cb(const zmk_event_t *eh) {
    const struct zmk_position_state_changed *ev = as_zmk_position_state_changed(eh);
    if (!ev || !rt_monitor_enabled()) {
        return ZMK_EV_EVENT_BUBBLE;
    }

    zmk_monitor_Notification notification = zmk_monitor_Notification_init_zero;
    notification.which_type = zmk_monitor_Notification_key_tag;
    notification.type.key.position = ev->position;
    notification.type.key.pressed = ev->state;
    notification.type.key.source = ev->source;
    send_notification(&notification);

    return ZMK_EV_EVENT_BUBBLE;
}

static int monitor_layer_cb(const zmk_event_t *eh) {
    const struct zmk_layer_state_changed *ev = as_zmk_layer_state_changed(eh);
    if (!ev || !rt_monitor_enabled()) {
        return ZMK_EV_EVENT_BUBBLE;
    }

    // ZMK updates the layer mask before raising the event, so reading it here
    // already includes this change; and because every notification carries the
    // whole state, a stale read would be corrected by the next event anyway.
    send_layer_state();

    return ZMK_EV_EVENT_BUBBLE;
}

static int monitor_keycode_cb(const zmk_event_t *eh) {
    const struct zmk_keycode_state_changed *ev = as_zmk_keycode_state_changed(eh);
    if (!ev || !rt_monitor_enabled()) {
        return ZMK_EV_EVENT_BUBBLE;
    }

    zmk_monitor_Notification notification = zmk_monitor_Notification_init_zero;
    notification.which_type = zmk_monitor_Notification_keycode_tag;
    notification.type.keycode.usage_page = ev->usage_page;
    notification.type.keycode.keycode = ev->keycode;
    notification.type.keycode.pressed = ev->state;
    notification.type.keycode.modifiers =
        (uint32_t)(ev->implicit_modifiers | ev->explicit_modifiers);
    send_notification(&notification);

    return ZMK_EV_EVENT_BUBBLE;
}

ZMK_LISTENER(monitor_position_listener, monitor_position_cb);
ZMK_SUBSCRIPTION(monitor_position_listener, zmk_position_state_changed);

ZMK_LISTENER(monitor_layer_listener, monitor_layer_cb);
ZMK_SUBSCRIPTION(monitor_layer_listener, zmk_layer_state_changed);

ZMK_LISTENER(monitor_keycode_listener, monitor_keycode_cb);
ZMK_SUBSCRIPTION(monitor_keycode_listener, zmk_keycode_state_changed);
