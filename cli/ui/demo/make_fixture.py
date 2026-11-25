"""Write the demo fixture (ui/demo/roba.json) that `pnpm dev:demo` serves.

Development only: nothing here is imported by `zmkrt ui`. The point is a
board that looks like the real roBa without a keyboard on the USB port, so the
fixture is built from the real thing wherever the real thing can be read:

- the bindings come from a `zmkrt snapshot` file (a serialized Keymap), run
  through the server's own labelling (`state._keymap_with_labels`), so every
  cap says what `zmkrt ui` would say;
- the physical layout is read from the shield's devicetree (roBa.dtsi).

What a snapshot does not hold is written by hand below and checked against
config/roBa.keymap: the behaviour table (a snapshot has ids, not names — the
ids were matched by position, e.g. DEFAULT pos 37 is `&lt_to_layer_0` = 35)
and the feature documents (combos, conditional layers, hold-tap, encoder).

Usage (from cli/):
    .venv/bin/python ui/demo/make_fixture.py \
        keymap-snapshot-20260915-003955.bin \
        ../../zmk-config-roBa/boards/shields/roBa/roBa.dtsi > ui/demo/roba.json
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import zmk_runtime_cli.proto  # noqa: F401  sets sys.path
import keymap_pb2

from zmk_runtime_cli import macro_dsl, rip_client
from zmk_runtime_cli.holdtap_client import FLAVORS
from zmk_runtime_cli.ui import features as F
from zmk_runtime_cli.ui import labels
from zmk_runtime_cli.ui.native_client import keymap_to_dict
from zmk_runtime_cli.ui.state import (_keymap_with_labels, keycode_table,
                                      reverse_keycodes)

HID = {"name": "Key", "type": "hid_usage", "keyboard_max": 255, "consumer_max": 1024}
LAYER = {"name": "Layer", "type": "layer_id"}


def _meta(p1=(), p2=()):
    return [{"param1": list(p1), "param2": list(p2)}]


def _consts(*pairs):
    return [{"name": n, "type": "constant", "value": v} for n, v in pairs]


#: id -> (display_name, metadata). Ids are the ones in the snapshot.
BEHAVIORS = {
    1: ("Bluetooth", _meta(_consts(("Clear", 0), ("Next", 1), ("Prev", 2), ("Select", 3),
                                   ("Clear All", 4), ("Disconnect", 5)))),
    2: ("rt_macro", _meta([{"name": "Slot", "type": "range", "min": 0, "max": 15}])),
    3: ("Studio Unlock", _meta()),
    4: ("BT_H_FOLD", _meta()),
    5: ("BT_J_MAC", _meta()),
    6: ("BT_K_WIN", _meta()),
    8: ("Key Press", _meta([HID])),
    9: ("Transparent", _meta()),
    10: ("Bootloader", _meta()),
    20: ("Momentary Layer", _meta([LAYER])),
    24: ("Mouse Key Press", _meta(_consts(("MB1", 1), ("MB2", 2), ("MB3", 4), ("MB4", 8),
                                          ("MB5", 16)))),
    26: ("Layer-Tap", _meta([LAYER], [HID])),
    29: ("LAYER_TAP_TO_ANDROID", _meta([LAYER], [HID])),
    30: ("Mod-Tap", _meta([dict(HID, name="Hold")], [dict(HID, name="Tap")])),
    32: ("LAYER_TAP_TO_APPLE", _meta([LAYER], [HID])),
    35: ("LAYER_TAP_TO_0", _meta([LAYER], [HID])),
    36: ("None", _meta()),
}

_ATTRS = re.compile(
    r"&key_physical_attrs\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\(-?\d+\)|-?\d+)\s+(\d+)\s+(\d+)")


def layout_from_dtsi(text: str) -> dict:
    keys = []
    for pos, m in enumerate(_ATTRS.finditer(text)):
        w, h, x, y, r, rx, ry = (int(g.strip("()")) for g in m.groups())
        keys.append({"pos": pos, "x": x, "y": y, "w": w, "h": h, "r": r, "rx": rx, "ry": ry})
    return {"name": "Default", "keys": keys}


def _kp(name: str) -> dict:
    return {"behavior_id": 8, "param1": keycode_table()[name], "param2": 0}


def features_doc(layers_by_index: dict[int, str], behaviors: list[dict]) -> dict:
    by_id = {b["id"]: b for b in behaviors}
    rev = reverse_keycodes(keycode_table())

    def label(b: dict) -> dict:
        return dict(b, label=F.binding_label(dict(b), by_id, layers_by_index, rev))

    table = keycode_table()
    redo_win = {"behavior_id": 8, "param1": (0x01 | 0x02) << 24 | table["Z"], "param2": 0}
    redo_apple = {"behavior_id": 8, "param1": (0x08 | 0x02) << 24 | table["Z"], "param2": 0}
    combo_src = [  # (key positions, devicetree binding, layers) — config/roBa.keymap
        ([11, 10], _kp("TAB"), []),
        ([0, 1], _kp("ESC"), []),
        ([9, 8], _kp("BSPC"), []),
        ([20, 21], _kp("DEL"), []),
        ([22, 23, 24], redo_win, [0, 6, 2, 10]),
        ([22, 23, 24], redo_apple, [1, 9]),
        ([28, 42, 9], {"behavior_id": 10, "param1": 0, "param2": 0}, []),
    ]
    combos = []
    for i, (positions, dt, layers) in enumerate(combo_src):
        dt = label(dt)
        combos.append({
            "index": i, "key_positions": positions,
            "binding": label({"behavior_id": 0, "param1": 0, "param2": 0}),
            "timeout_ms": 50, "require_prior_idle_ms": -1, "layers": layers,
            "slow_release": False, "found": True, "dt_binding": dt, "effective": dict(dt),
        })

    vol = {"cw": dict(label(_kp("C_VOL_DN")), tap_ms=20),
           "ccw": dict(label(_kp("C_VOL_UP")), tap_ms=20)}
    encoder_layers = [{"layer": n, **json.loads(json.dumps(vol))} for n in (0, 1, 2, 5)]

    # Read back from the device on 2026-09-13 (.zmkrt-backup.jsonl, the
    # `before` of each ui_*_set): hold-tap slot 0 (the other two are declared
    # the same way in roBa.keymap), the one trackball processor, and slot 7's
    # two macro steps while it held them — put in slot 0 so the macro page
    # opens on something. The slot count is 8: slot 7 exists.
    holdtap = {"tapping_term_ms": 200, "quick_tap_ms": -1, "require_prior_idle_ms": -1,
               "flavor": "hold-preferred", "flavor_index": 0, "found": True}
    left = keycode_table()["LEFT"]
    macro = [{"type": 1, "keycode": left, "wait_ms": 50, "tap_ms": 0},
             {"type": 2, "keycode": left, "wait_ms": 0, "tap_ms": 0}]
    for step in macro:
        step["label"] = labels.keycode_text(step["keycode"], rev)
    mouse = {"id": 0, "name": "mouse", "scale_multiplier": 1, "scale_divisor": 1,
             "rotation_degrees": 0, "temp_layer_enabled": False, "temp_layer_layer": 0,
             "temp_layer_activation_delay_ms": 100, "temp_layer_deactivation_delay_ms": 500,
             "active_layers": 0, "axis_snap_mode": 0, "axis_snap_threshold": 100,
             "axis_snap_timeout_ms": 1000, "xy_to_scroll_enabled": False,
             "xy_swap_enabled": False, "x_invert": False, "y_invert": False}
    return {
        "macros": {"available": True, "max_steps": macro_dsl.MAX_STEPS,
                   "slots": [{"slot": s, "steps": macro if s == 0 else []} for s in range(8)]},
        "holdtaps": {"available": True, "flavors": list(FLAVORS), "slots": [
            dict(holdtap, slot=s, behavior_id=bid) for s, bid in enumerate((35, 32, 29))]},
        "condlayers": {"available": True, "entries": [
            {"index": 0, "if_layers": [1, 6], "then_layer": 9, "found": True},
            {"index": 1, "if_layers": [2, 6], "then_layer": 10, "found": True},
            {"index": 2, "if_layers": [2, 5], "then_layer": 11, "found": True},
        ]},
        "combos": {"available": True, "entries": combos},
        "encoder": {"available": True, "sensors": [{"index": 0, "name": "encoder"}],
                    "bindings": [{"sensor": 0, "layers": encoder_layers}]},
        "trackball": {"available": True, "processors": [mouse], "fields": rip_client.FIELD_UI},
    }


def main(snapshot: str, dtsi: str) -> dict:
    km = keymap_pb2.Keymap()
    km.ParseFromString(Path(snapshot).read_bytes())
    behaviors = [{"id": i, "display_name": n, "metadata": m}
                 for i, (n, m) in sorted(BEHAVIORS.items())]
    keymap = _keymap_with_labels(km, behaviors)
    layout = layout_from_dtsi(Path(dtsi).read_text())
    unknown = sorted({b["behavior_id"] for layer in keymap_to_dict(km)["layers"]
                      for b in layer["bindings"]} - set(BEHAVIORS))
    if unknown:
        raise SystemExit(f"behaviour ids with no entry in BEHAVIORS: {unknown}")
    layers_by_index = {layer["index"]: layer["name"] for layer in keymap["layers"]}
    return {
        "state": {
            "device": {"name": "roBa", "lock_state": "UNLOCKED", "serial_port": "(demo)"},
            "layout": layout, "keymap": keymap, "behaviors": behaviors,
            "keycodes": keycode_table(), "backup_log_path": "(demo)",
        },
        "features": features_doc(layers_by_index, behaviors),
        "ui_meta": {"version": 1, "groups": [
            {"id": "windows", "name": "Windows", "color": "violet", "layers": [0]},
            {"id": "apple", "name": "Apple", "color": "sky", "layers": [1, 9]},
            {"id": "android", "name": "Android", "color": "emerald", "layers": [2, 10, 11]},
        ]},
    }


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    json.dump(main(sys.argv[1], sys.argv[2]), sys.stdout, ensure_ascii=False, indent=1)
    sys.stdout.write("\n")
