# zmkrt ui — frontend source

Vite + React 18 + TypeScript + Tailwind v4 source for the `zmkrt ui` single-page app.

The build output goes to `../zmk_runtime_cli/ui/static/` and **is committed**, so
`pipx install ./cli` works on machines without node.

## Requirements

node 24 (pinned in `.node-version`, picked up by mise) and pnpm.

## Development

```bash
pnpm install
pnpm dev                    # Vite dev server on :5173, proxies /api -> 127.0.0.1:8760
```

Run the Python server alongside it so the proxy has something to talk to:

```bash
cd .. && .venv/bin/zmkrt ui --no-open
```

The server holds the keyboard's USB serial port, so no other `zmkrt` command can run
while it is up.

### Without a keyboard: `pnpm dev:demo`

```bash
pnpm dev:demo               # Vite in --mode demo: /api/* answered from demo/roba.json
```

No Python server and no keyboard. `demo/mock.ts` (a Vite plugin, loaded only in
this mode and never part of the build) serves a fixed roBa: 43 keys on the real
physical layout, the 13 layers, combos, conditional layers and the encoder.
`/api/events` replays a short script every 2.5 s (Q, hold SPACE → NUM, …) and
honours `?types=`. Every mutating route answers `ok: false`: the demo never
writes anything. `DEMO_UNAVAILABLE=1 pnpm dev:demo` plays firmware without
`zmk__monitor` (`event: unavailable`), to see the fallbacks.

| File | Role |
|---|---|
| `demo/roba.json` | the fixture; regenerate with `demo/make_fixture.py` (a `zmkrt snapshot` file run through the server's own labelling + roBa.dtsi) |
| `demo/mock.ts` | the `/api/*` stand-in. It is not the server: the pytest suite proves the real routes |
| `demo/shoot.mjs` | screenshots of the demo through the installed Chrome (DevTools protocol, nothing installed): `node demo/shoot.mjs http://127.0.0.1:5173/ <dir> <prefix>` writes the keymap screen (DEFAULT, NUM, the inspector), the 小窓 and the 小窓 after a layer change (it fails if the window does not follow); `TABS=1` adds the other three screens |

The roBa's case and its physical layout come from its PCBs (kumamuk-git/roBa, `pcb/v2`, GPL-3.0;
the `.kicad_pcb` files are not in the repo, their paths are arguments):
`python3 -I demo/kicad_layout.py <roba_L.kicad_pcb> <roba_R.kicad_pcb> <roBa.dtsi> <out-dir> --ts src/caseOutline.ts`
reads the switch footprints and the Edge.Cuts outline (lines and arcs), and writes the firmware's
`keys = … ;` block and a copy of the dtsi with it pasted in (which `make_fixture.py` takes to
rebuild `demo/roba.json`), plus `src/caseOutline.ts`: each half's outline, the case's 2.5 mm wall,
and the right half's trackball bay closed with a straight line across its mouth. Run on the dtsi
it wrote, it writes the same `keys` block, dtsi and `src/caseOutline.ts` again.

`node demo/photo-fit.mjs fit` rebuilds `src/caseTrackball.ts` from a photo of the real board (both
halves from straight above; the photo is not in the repo, the points read off it are in the
script): each half gets its own similarity fit from its unrotated key centres to the firmware
layout's (the residuals are printed), and the right half's carries the ball into layout units.
`view <photo> …` shows a crop with a pixel grid and those points, for reading or fixing them;
`overlay <demo-url> <photo> <out-dir>` lays the case the running demo draws (its paths and stroke,
as drawn) over the photo, per half, with the firmware's key cells and the ball.

`node demo/silhouette-vs-photo.mjs <url> <photo> <out.png> [degrees]` puts the right half's case
beside a photo of the real board (`docs/screenshots/2026-11-26-conductor-style/silhouette-vs-photo.png`).

`pnpm exec vite preview --mode demo` serves the *built* bundle (`static/`) with the
same demo API — the way to check the build, whose CSS reaches the 小窓 as a
`<link>` rather than as Vite's inline styles.

## Build

```bash
pnpm build                  # tsc --noEmit && vite build -> ../zmk_runtime_cli/ui/static/
```

**Commit the regenerated `zmk_runtime_cli/ui/static/` together with the source change.**
A build with no source change must produce no diff.

## Test

```bash
pnpm test                   # vitest: geometry (layout maths), prettyKeycode and
                            # macroFormat (label display), params (modifier bits)
```

## Layout of the source

| File | Role |
|---|---|
| `src/api.ts` | typed fetch wrappers for every `/api/...` route; throws `ApiError` |
| `src/types.ts` | the shape of `GET /api/state` and `GET /api/features`, the tab list, `layerLabel()` |
| `src/macroFormat.ts` | macro step preview line and client-side keycode naming |
| `src/geometry.ts` | Studio layout units (1/100 key, 1/100 degree) -> px boxes + bounds |
| `src/prettyKeycode.ts` | canonical ZMK keycode name -> key-cap text |
| `src/components/Keyboard.tsx` | the SVG keyboard on the device's real physical layout |
| `src/components/BindingForm.tsx` | behaviour picker + metadata-driven parameter forms (shared) |
| `src/components/KeyEditor.tsx` | the keymap tab's editor: current binding + `BindingForm` |
| `src/components/LayerSidebar.tsx` | layer list, rename, reorder, add/remove/restore |
| `src/index.css` | the studio theme (see below) and the board's tokens: caps, plates, the hold badge, the layer-key accent — one set for the board and the 小窓 |
| `src/pcbCase.ts` | the case drawn from a PCB's outline (decor.ts `pcb`, the roBa's): closed loops of lines and arcs as SVG paths, each filled and grown by the wall with a round-joined stroke of the same colour |
| `src/silhouette.ts` | the case outline for any other layout, generated from the physical layout (grow, close, bridge the bay, round). The halves meet on the line between them |
| `src/silhouette.fixture.ts` | the roBa layout as it was before it was measured: a known split board the generated-outline tests keep using |
| `src/caseOutline.ts` | generated by `demo/kicad_layout.py` from the roBa's PCBs (Edge.Cuts; kumamuk-git/roBa, GPL-3.0): each half's outline, the wall, the closed trackball bay, in layout units |
| `src/caseTrackball.ts` | generated by `demo/photo-fit.mjs`: the roBa's trackball (centre, radius) read off a photo, in layout units |
| `src/components/BoardTabs.tsx` | the card under the board: コンボ / レイヤー切替キー tabs, with counts |
| `src/pip.ts` | 小窓 (Document Picture-in-Picture): which layer it draws (the practice-mode reducer), copying the page's styles into it, the API's types |
| `src/components/KeymapPip.tsx` | the window (`usePipWindow`) and what is drawn in it, fed by `/api/events?types=layers` — keystrokes never reach it |
| `src/components/MiniBoard.tsx` | the board with legends only, sized by its viewBox |
| `src/panels/*.tsx` | one panel per feature tab (macro, hold-tap, condlayer, combo, encoder, trackball); `ui.tsx` holds the shared shell and form primitives |

## The studio theme

The whole UI and the 小窓 use a light theme after conductor studio (warm-grey
page, white cards, white caps on grey plates, layer keys in orange, hold
actions as a purple badge). Fonts: Inter and JetBrains Mono (OFL), bundled
from `@fontsource` — latin only, nothing fetched at run time. Their licences
are in `public/licenses/` and end up in `static/licenses/` with the build: the
OFL allows redistribution only with the licence, and
`tests/test_ui_static_fonts.py` fails when a bundled family has none.

`index.html` puts `data-theme="studio"` on `<html>` (KeymapPip on its own
root: the 小窓 is a document of its own). Inside it `index.css` turns
Tailwind's zinc scale over (`bg-zinc-950` is the page, `bg-zinc-900` a card,
`text-zinc-100` the ink) and darkens the light accents, so components follow
without class changes. Every colour that is not a Tailwind class is a token
in the same block — the caps and plates (`--cap`, `--plate` …), what lights a
cap (`--pressed`, `--lit`, `--combo-line`), floating panels (`.pop` =
`--shadow-pop`) and the dialog veil (`.veil`): a component writes no hex.
