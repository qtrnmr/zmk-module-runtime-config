"""GET /api/events: the practice-mode SSE stream."""
import http.client
import json
import queue
import threading
import time

import pytest

from zmk_runtime_cli.ui import server as SV


class StubSession:
    """A session whose stream is a queue the test feeds by hand."""

    def __init__(self, available=True, layers=None):
        self.available = available
        self.layers = layers or {"type": "layers", "mask": 1, "highest": 0, "ids": [0]}
        self.q: queue.Queue = queue.Queue()
        self.lock_ = threading.RLock()
        self.enabled = 0
        self.disabled = 0
        self.clients = 0
        self.closed = threading.Event()

    lock = property(lambda self: self.lock_)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def ensure_monitor_index(self):
        return self.available

    def monitor_open(self):
        self.clients += 1
        if self.clients == 1:
            self.enabled += 1
        return self.q, self.layers

    def monitor_close(self, q):
        assert q is self.q
        self.clients -= 1
        if self.clients == 0:
            self.disabled += 1
        self.closed.set()


@pytest.fixture
def srv(tmp_path):
    static = tmp_path / "static"
    static.mkdir()

    def start(session):
        httpd = SV.make_server(session, "127.0.0.1", 0, static)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        started.append(httpd)
        return httpd.server_address[1]

    started: list = []
    yield start
    for httpd in started:
        httpd.shutdown()


def _open_stream(port):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", "/api/events")
    return c, c.getresponse()


def _read_event(resp, timeout=5.0):
    """One `event:`/`data:` pair, skipping keep-alive comments."""
    name = None
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        line = resp.readline().decode()
        if not line:
            raise AssertionError("stream ended")
        line = line.strip()
        if line.startswith("event: "):
            name = line[len("event: "):]
        elif line.startswith("data: ") and name is not None:
            return name, json.loads(line[len("data: "):])
    raise AssertionError("timed out waiting for an event")


def test_headers_and_first_event_is_the_layer_state(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open_stream(port)
    try:
        assert resp.status == 200
        assert resp.getheader("Content-Type") == "text/event-stream; charset=utf-8"
        assert resp.getheader("Cache-Control") == "no-cache"
        assert _read_event(resp) == ("layers", sess.layers)
        assert sess.enabled == 1
    finally:
        c.close()


def test_events_are_forwarded_in_order_under_their_own_names(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open_stream(port)
    try:
        _read_event(resp)  # the initial layers
        sess.q.put({"type": "key", "position": 12, "pressed": True, "source": 255})
        sess.q.put({"type": "keycode", "usage_page": 7, "keycode": 4,
                    "pressed": True, "modifiers": 0})
        name, data = _read_event(resp)
        assert (name, data["position"]) == ("key", 12)
        name, data = _read_event(resp)
        assert (name, data["keycode"]) == ("keycode", 4)
    finally:
        c.close()


def test_a_quiet_stream_sends_keep_alive_comments(srv, monkeypatch):
    monkeypatch.setattr(SV, "KEEPALIVE_SECONDS", 0.05)
    sess = StubSession()
    port = srv(sess)
    c, resp = _open_stream(port)
    try:
        _read_event(resp)
        end = time.monotonic() + 5
        while time.monotonic() < end:
            if resp.readline().decode().startswith(": keep-alive"):
                break
        else:
            raise AssertionError("no keep-alive arrived")
    finally:
        c.close()


def test_firmware_without_the_subsystem_gets_one_unavailable_event(srv):
    sess = StubSession(available=False)
    port = srv(sess)
    c, resp = _open_stream(port)
    try:
        name, data = _read_event(resp)
        assert name == "unavailable"
        assert "zmk__monitor" in data["error"]
        assert resp.read().strip() == b""  # and the stream ends, not left hanging
        assert sess.enabled == 0
    finally:
        c.close()


def test_the_stream_is_disabled_again_when_the_browser_goes_away(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open_stream(port)
    _read_event(resp)
    assert sess.enabled == 1
    resp.close()   # the socket only really closes when the response file does
    c.close()
    # the write only fails on the next event, so keep the firmware "talking"
    end = time.monotonic() + 5
    while time.monotonic() < end and not sess.closed.is_set():
        sess.q.put({"type": "key", "position": 1, "pressed": True, "source": 255})
        time.sleep(0.02)
    assert sess.closed.is_set()
    assert sess.disabled == 1


def test_a_second_client_does_not_enable_twice(srv):
    sess = StubSession()
    port = srv(sess)
    c1, r1 = _open_stream(port)
    c2, r2 = _open_stream(port)
    try:
        _read_event(r1)
        _read_event(r2)
        assert sess.enabled == 1
        assert sess.clients == 2
    finally:
        c1.close()
        c2.close()


# ---- ?types= : the 小窓 asks for layers only ------------------------------
def _open(port, path):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", path)
    return c, c.getresponse()


def test_types_layers_drops_keys_and_keycodes(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, "/api/events?types=layers")
    try:
        assert _read_event(resp) == ("layers", sess.layers)
        sess.q.put({"type": "key", "position": 12, "pressed": True, "source": 255})
        sess.q.put({"type": "keycode", "usage_page": 7, "keycode": 4,
                    "pressed": True, "modifiers": 0})
        sess.q.put({"type": "layers", "mask": 17, "highest": 4, "ids": [0, 4]})
        # the key and the keycode went first; what arrives next must be the layers
        name, data = _read_event(resp)
        assert (name, data["mask"]) == ("layers", 17)
    finally:
        c.close()


def test_without_types_the_same_events_all_arrive(srv):
    """The pair of the test above: same input, no filter, the key comes first."""
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, "/api/events")
    try:
        _read_event(resp)
        sess.q.put({"type": "key", "position": 12, "pressed": True, "source": 255})
        sess.q.put({"type": "layers", "mask": 17, "highest": 4, "ids": [0, 4]})
        assert _read_event(resp)[0] == "key"
    finally:
        c.close()


def test_types_key_alone_gets_no_initial_layer_state(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, "/api/events?types=key")
    try:
        sess.q.put({"type": "key", "position": 3, "pressed": True, "source": 255})
        assert _read_event(resp)[0] == "key"
    finally:
        c.close()


@pytest.mark.parametrize("query", ["types=layers,mouse", "types=", "types=,"])
def test_an_unknown_or_empty_type_is_a_400_and_enables_nothing(srv, query):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, f"/api/events?{query}")
    try:
        assert resp.status == 400
        assert "types" in json.loads(resp.read())["error"]
        assert sess.enabled == 0 and sess.clients == 0
    finally:
        c.close()


def test_a_layers_only_stream_notices_the_closed_window_while_keys_flow(srv):
    """Every key is dropped, so no write ever fails: the socket poll is what
    lets the firmware stream be switched off again."""
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, "/api/events?types=layers")
    _read_event(resp)
    resp.close()
    c.close()
    end = time.monotonic() + 5
    while time.monotonic() < end and not sess.closed.is_set():
        sess.q.put({"type": "key", "position": 1, "pressed": True, "source": 255})
        time.sleep(0.02)
    assert sess.closed.is_set()
    assert sess.disabled == 1


def test_an_idle_stream_notices_the_closed_window_before_any_keep_alive(srv):
    sess = StubSession()
    port = srv(sess)
    c, resp = _open(port, "/api/events?types=layers")
    _read_event(resp)
    resp.close()
    c.close()
    # KEEPALIVE_SECONDS is 15: anything sooner than that is the poll
    assert sess.closed.wait(SV.POLL_SECONDS * 3 + 1)
    assert sess.disabled == 1


def test_no_cors_header_on_the_stream(srv):
    sess = StubSession()
    port = srv(sess)
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", "/api/events", headers={"Origin": "https://evil.example"})
    resp = c.getresponse()
    try:
        assert resp.status == 403
        assert not [h for h, _ in resp.getheaders() if h.lower().startswith("access-control-")]
    finally:
        c.close()


@pytest.mark.parametrize("headers", [
    {"Origin": "https://evil.example"},
    {"Origin": "http://localhost.evil.example"},
    {"Origin": "null"},
    {"Sec-Fetch-Site": "cross-site"},   # an EventSource from another site
])
def test_another_origin_cannot_switch_the_monitor_on(srv, headers):
    sess = StubSession()
    port = srv(sess)
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", "/api/events?types=layers", headers=headers)
    resp = c.getresponse()
    try:
        assert resp.status == 403
        assert sess.enabled == 0 and sess.clients == 0
    finally:
        c.close()


@pytest.mark.parametrize("headers", [
    {},
    {"Origin": "http://127.0.0.1:8760"},
    {"Origin": "http://localhost:5173", "Sec-Fetch-Site": "same-origin"},
    {"Sec-Fetch-Site": "same-origin"},
])
def test_our_own_page_or_no_headers_gets_the_stream(srv, headers):
    sess = StubSession()
    port = srv(sess)
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", "/api/events", headers=headers)
    resp = c.getresponse()
    try:
        assert resp.status == 200
        assert _read_event(resp) == ("layers", sess.layers)
        assert sess.enabled == 1
    finally:
        c.close()


def test_a_foreign_host_never_starts_the_stream(srv):
    sess = StubSession()
    port = srv(sess)
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", "/api/events", headers={"Host": f"rebind.evil.example:{port}"})
    resp = c.getresponse()
    try:
        assert resp.status == 403
        assert sess.enabled == 0 and sess.clients == 0
    finally:
        c.close()
