# zmk-runtime-cli

CLI for editing ZMK runtime-config features (macros, hold-tap, conditional layers, combos, trackball, encoder) over a custom Studio RPC, without reflashing.

## Requirements

Your keyboard must be flashed with firmware built using `zmk-module-runtime-config`. For trackball support (`zmkrt trackball`), enable the cormoran module `zmk-module-runtime-input-processor`. For encoder support (`zmkrt encoder`), enable `zmk-behavior-runtime-sensor-rotate`. Both are from the `cormoran` remote, pinned to tag `zmk-v0.3.0.0`.

## Install

From the `cli/` directory:

```bash
pipx install .
```

Or for development:

```bash
pip install -e .
```

### zmk-studio-api source-build caveat

The PyPI build of `zmk-studio-api` may lack serial/BLE support on some platforms (notably macOS). During development, a source build from the upstream repository was used. If you encounter connection issues, build and install `zmk-studio-api` from source instead of using the PyPI package.

## Usage

The `zmkrt` command provides the following command groups:

- `info` — Show device/lock/keymap summary
- `key` — Per-key get/set operations (`get <layer> <position>` ; `set <layer> <position> "<behavior>"`)
- `layer` — Layer management: `list` / `rename` / `add` / `remove` / `move` / `restore`
- `macro` — Runtime macro get/set: `get <slot>` ; `set <slot> "<dsl>"` (DSL steps separated by `|`, e.g. `"type hi | wait 200 | C-S-z"`)
- `holdtap` — Hold-tap timing: `list` / `get` / `set` / `reset`
- `condlayer` — Conditional-layer entries: `list` / `get` / `set` / `reset`
- `combo` — Combo management: `list` / `get` / `set` / `reset`
- `encoder` — Encoder bindings: `sensors` / `get` / `set` / `reset` / `behaviors` (requires `zmk-behavior-runtime-sensor-rotate`)
- `trackball` — Trackball config: `get` / `set` / `reset` (requires `zmk-module-runtime-input-processor`)
- `reset` — Reset all settings to devicetree defaults
- `snapshot [path]` — Save raw keymap bytes to a file (record-only; not a lock/unlock operation)
- `ui` — Open the browser UI (local HTTP server; see below)

### Browser UI

`zmkrt ui` starts a local server on http://127.0.0.1:8760 and opens your browser. The server holds the
USB serial port while running, so other `zmkrt` commands must wait until you stop it (Ctrl-C).
Every change is logged to `.zmkrt-backup.jsonl`; a keymap snapshot is written on start.

The keyboard drawing *is* the page. The icon rail on the left switches between four pages:

| Page | Edits |
|---|---|
| キーマップ | The board itself: key bindings, hold-tap timing, combos, the encoder, plus layer add/rename/move/remove/restore |
| マクロ | Macro slots: a step table (tap/press/release, keycode, wait, tap) and a DSL import |
| 条件レイヤー | if-layers / then-layer per entry |
| トラックボール | Every input-processor field (scale, rotation, invert, axis-snap, temp-layer) |

On the キーマップ page everything is edited on the board, through an inspector that slides in from
the right (`Esc` closes it):

- **Layer chips** above the board: click to switch, double-click to rename, drag to reorder, `×` to
  remove, `+` to add. A removed layer comes back as a dashed 復元 chip.
- **Click a key** → its binding form, the hold-tap timing when the key is a runtime hold-tap
  (`&mt` / `&lt` are stock behaviors and say so instead), and the same position on every other
  layer — click a row there to follow the key across layers.
- **Combos** are drawn as amber links between the keys they listen on, with a pill showing what the
  combo actually does. Click the pill to edit binding / timeout / prior-idle / active layers /
  slow-release. The コンボ表示 toggle at the right of the chip row hides them (remembered per browser).
- **The encoder knob** shows its `↻` / `↺` bindings for the current layer; click it to edit them.
- **The trackball** opens its page.
- The rail's `…` menu holds 変更履歴 / スナップショット / リセット… (and エンコーダ on a layout whose
  knob is not drawn).

**練習モード** (the button right of 再読込, or `P`): the firmware streams what it is doing and the
board shows it live — pressed keys light up green, the displayed layer follows the highest active
one, and a strip above the board says what is being sent (`出力: Shift +`), which layers are on, and
a scrolling log of the last 30 events. Because the data comes from the keyboard and not the browser,
keys that send no HID at all — a `&mo` hold, a `&lt` hold, a BT key — show up too, and so does an
encoder turn (`↻ Vol-`). The mode is read-only: it only flips a RAM flag on the device, and editing
stays possible while it runs. It needs firmware built with `CONFIG_ZMK_RUNTIME_MONITOR`; older
firmware answers with a toast saying so. The monitor behind 練習モード and the 小窓 stops when the
server does: Ctrl-C, `kill` or closing the terminal switches it off before the port closes, and
the next start switches it off again in case a run died without doing so. The firmware also stops
it by itself once the port is closed or nothing reads it.

A feature whose custom RPC subsystem the keyboard does not ship says so instead of showing a form.
Counts that are fixed at build time — macro slots, hold-tap and conditional-layer slots, combo
key-positions — are read-only, with the reason shown.

For API users: `GET /api/events` is the practice-mode stream (Server-Sent Events, `layers` / `key` /
`keycode`, or one `unavailable` event on firmware without `zmk__monitor`). `GET /api/features` takes an optional `?only=macros,holdtaps,condlayers,combos,encoder,trackball`
to collect just those features (an unknown name is a 400). The UI uses it so one edit costs a couple
of serial round trips instead of the ~40 a full document takes.

**Who can talk to the server.** It binds 127.0.0.1 only and returns no CORS header, and every
request — the pages, the API, `/api/events` — goes through two checks first (403 otherwise):

- `Host` must be `127.0.0.1` or `localhost` (any port). This stops DNS rebinding: a page on an
  attacker's name re-pointed at 127.0.0.1.
- `Origin`, when sent, must be an http(s) origin on `127.0.0.1` or `localhost` (any port, so the
  Vite dev server and its proxy work), and `Sec-Fetch-Site` must not be `cross-site`. This stops a
  page on another site from writing to the keyboard with a preflight-free `text/plain` POST, or
  switching the firmware monitor on with an `EventSource` — things it could do before even though it
  could never read the answer.

Not protected: other processes on the same machine (anything that can reach 127.0.0.1 can send any
header it likes); clients that send neither `Origin` nor `Sec-Fetch-Site` (curl, scripts — let
through on purpose); pages served from another port of 127.0.0.1 / localhost (another local dev
server counts as "ours"); browsers too old to send `Sec-Fetch-Site`. A link to the UI clicked on
another website is refused too (`Sec-Fetch-Site: cross-site`) — open it by typing the URL or with
`zmkrt ui`.

```bash
zmkrt ui                 # open http://127.0.0.1:8760 in the browser
zmkrt ui --no-open       # start the server only (for `pnpm dev` in cli/ui)
zmkrt ui --http-port 9000
```

### Port detection

The CLI auto-detects the keyboard's USB serial port (e.g., `/dev/cu.usbmodem*` on macOS, `/dev/ttyACM*` on Linux). Use `--port <path>` to override.

### Examples

```bash
# Show device info
zmkrt info

# Get macro at slot 0
zmkrt macro get 0

# Set macro at slot 0 using DSL
zmkrt macro set 0 "type hello | wait 50 | C-c"

# Set a key binding (layer 0, position 1, behavior as one quoted arg)
zmkrt key set 0 1 "KP A"

# List hold-tap slots
zmkrt holdtap list

# Save a raw keymap snapshot (record-only)
zmkrt snapshot mykeymap.bin
```

## Development

Run tests:

```bash
pytest
```

## License

See the parent repository for license information.
