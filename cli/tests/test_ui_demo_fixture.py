"""ui/demo/roba.json: the fixed roBa that `pnpm dev:demo` serves.

Development data, but a screenshot taken from it is only worth comparing if it
still looks like the real keyboard — so the shape is pinned here.
"""
import json
from pathlib import Path

FIXTURE = Path(__file__).resolve().parents[1] / "ui" / "demo" / "roba.json"

LAYERS = ["DEFAULT", "APPLE", "ANDROID", "FUNCTION", "NUM", "ARROW", "MOUSE", "SCROLL",
          "SETTING", "APPLE_MOUSE", "ANDROID_MOUSE", "ANDROID_ARROW", "BOOT"]


def _doc():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def test_the_board_is_the_roba_one():
    state = _doc()["state"]
    # decor.ts keys the encoder and the trackball off "<layout name>:<key count>".
    assert (state["layout"]["name"], len(state["layout"]["keys"])) == ("Default", 43)
    assert [l["name"] for l in state["keymap"]["layers"]] == LAYERS
    assert all(len(l["bindings"]) == 43 for l in state["keymap"]["layers"])


def test_every_binding_has_a_known_behaviour():
    state = _doc()["state"]
    unknown = [(l["name"], b["pos"]) for l in state["keymap"]["layers"]
               for b in l["bindings"] if b["label"]["behavior"] == "?"]
    assert unknown == []


def test_no_path_from_the_machine_it_was_made_on():
    text = FIXTURE.read_text(encoding="utf-8")
    assert "/Users/" not in text and "/Volumes/" not in text and "/home/" not in text
