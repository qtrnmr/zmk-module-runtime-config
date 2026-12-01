"""The fonts in ui/static/assets are redistributed with this repo, and the SIL
Open Font License lets that happen only with the licence alongside (OFL 1.1,
condition 2). `pnpm build` copies cli/ui/public/licenses/ into
ui/static/licenses/; this pins that every bundled family has its text there.

What this does not see: a font that is not a .woff/.woff2 file in
ui/static/assets, or a family whose file name does not start with the
@fontsource package name (e.g. `inter-latin-400-normal-*.woff2` -> `inter`).
"""
from pathlib import Path

STATIC = Path(__file__).resolve().parents[1] / "zmk_runtime_cli" / "ui" / "static"


def _families() -> set[str]:
    fonts = [p for p in (STATIC / "assets").iterdir() if p.suffix in {".woff", ".woff2"}]
    return {p.name.split("-latin")[0] for p in fonts}


def _squash(name: str) -> str:
    return name.lower().replace("-", "").replace("_", "")


def test_the_build_bundles_fonts():
    # Without this the check below would pass on an empty assets folder.
    assert _families() == {"inter", "jetbrains-mono"}


def test_every_bundled_font_ships_with_its_licence():
    licences = list((STATIC / "licenses").glob("*.txt"))
    for family in _families():
        match = [p for p in licences if _squash(family) in _squash(p.name)]
        assert match, f"no licence for the bundled font {family!r} in ui/static/licenses/"
        assert "SIL Open Font License" in match[0].read_text(encoding="utf-8")
