"""serve(): the keyboard's monitor is switched off at start and at every exit.

A keyboard left streaming to a closed port stops taking keys (2026-12-01, older
firmware), so `zmkrt ui` sends zmk__monitor `disable` when it starts (a previous
run may have died with 練習モード open) and when it ends by Ctrl-C, `kill` or a
closed terminal — before the port closes. Neither may stop the server.

The real DeviceSession runs against FakeKeyboard, which answers every request
and logs what reached it, so the order "disable, then the port closes" is
checked on the port itself.
"""
import signal
import time

import pytest
import serial

import zmk_runtime_cli.proto  # noqa: F401  sets sys.path
import studio_pb2
import custom_pb2
from zmk_runtime_cli.framing import decode_frame, encode_frame
from zmk_runtime_cli.proto.zmk.monitor import monitor_pb2 as mon_pb2
from zmk_runtime_cli.ui import server as SV
from zmk_runtime_cli.ui import session as session_mod


class FakeKeyboard:
    """A port that answers each request it is written. `log` gets the monitor
    requests by name ("disable", ...) and "close" when the port is closed."""
    timeout = 0.1

    def __init__(self, log: list, has_monitor=True, broken=False, on_request=None):
        self.log = log
        self.has_monitor = has_monitor
        self.broken = broken
        self.on_request = on_request
        self._out = bytearray()

    def write(self, b):
        if self.broken:
            raise serial.SerialException("device reports readiness to read but returned no data")
        req = studio_pb2.Request()
        req.ParseFromString(decode_frame(bytes(b)))
        resp = studio_pb2.Response()
        resp.request_response.request_id = req.request_id
        kind = req.custom.WhichOneof("request_type")
        if kind == "list_custom_subsystems":
            listing = custom_pb2.ListCustomSubsystemResponse()
            names = ["cormoran_rip"] + (["zmk__monitor"] if self.has_monitor else [])
            for i, name in enumerate(names):
                sub = listing.subsystems.add()
                sub.identifier, sub.index = name, i
            resp.request_response.custom.list_custom_subsystems.CopyFrom(listing)
        elif kind == "call":
            m = mon_pb2.Request()
            m.ParseFromString(req.custom.call.payload)
            self.log.append(m.WhichOneof("request_type"))
            if self.on_request is not None:
                self.on_request(self.log)
            ok = mon_pb2.Response()
            ok.ok.ok = True
            resp.request_response.custom.call.payload = ok.SerializeToString()
        else:
            raise AssertionError(f"unexpected request {req}")
        self._out += encode_frame(resp.SerializeToString())
        return len(b)

    def flush(self):
        pass

    def read(self, n=1):
        out = bytes(self._out[:n])
        del self._out[:n]
        return out

    def close(self):
        self.log.append("close")


class FakeHttpd:
    """Stands in for the HTTP server; serve_forever() runs `stop(session)`,
    which must end it the way a user would (Ctrl-C, kill, closing the
    terminal)."""
    server_address = ("127.0.0.1", 0)

    def __init__(self, log: list, stop, session):
        self.log = log
        self.stop = stop
        self.session = session

    def serve_forever(self):
        self.log.append("serving")
        self.stop(self.session)
        raise AssertionError("serve_forever was not interrupted")

    def server_close(self):
        pass


@pytest.fixture
def run(monkeypatch, tmp_path):
    """run(stop, **keyboard) -> the log, after serve() has returned."""
    def _run(stop, **keyboard):
        log: list = []
        monkeypatch.setattr(session_mod.serial, "Serial",
                            lambda *a, **k: FakeKeyboard(log, **keyboard))
        monkeypatch.setattr(SV, "_snapshot",
                            lambda session: {"path": str(tmp_path / "snap.bin"), "bytes": 0})
        monkeypatch.setattr(SV, "append_backup", lambda entry: None)
        monkeypatch.setattr(SV, "make_server",
                            lambda session, *a, **k: FakeHttpd(log, stop, session))
        try:
            SV.serve(port="/dev/fake-roBa", open_browser=False)
        except KeyboardInterrupt:  # pytest would abort the whole run on it
            pytest.fail(f"serve() let a KeyboardInterrupt out; log={log}")
        return log
    before = {sig: signal.getsignal(sig) for sig in SV.EXIT_SIGNALS}
    yield _run
    for sig, handler in before.items():   # never leave a test's handler behind
        signal.signal(sig, handler)


def ctrl_c(_session):
    raise KeyboardInterrupt


def with_a_page_open(stop):
    """As at the accident: a page is streaming, so the monitor is on and the
    mux reader thread owns the port when the server is told to stop."""
    def _stop(session):
        session.monitor_open()
        stop(session)
    return _stop


def deliver(sig):
    """Send `sig` to ourselves, as the shell / `kill` / a closing terminal
    would. Refuses when nothing is installed for it, so a missing handler
    fails the test instead of killing the test run."""
    def stop(_session):
        if not callable(signal.getsignal(sig)):
            raise AssertionError(f"no handler for {signal.Signals(sig).name}")
        signal.raise_signal(sig)
        time.sleep(1)  # the handler raises before this returns
    return stop


def test_start_switches_the_monitor_off_before_serving(run):
    log = run(ctrl_c)
    assert log.index("disable") < log.index("serving")


@pytest.mark.parametrize("sig", ["SIGINT", "SIGTERM", "SIGHUP"])
def test_every_exit_switches_the_monitor_off_before_the_port_closes(run, sig):
    log = run(deliver(getattr(signal, sig)))
    after = log[log.index("serving") + 1:]
    assert after == ["disable", "close"]


@pytest.mark.parametrize("sig", ["SIGINT", "SIGTERM", "SIGHUP"])
def test_with_a_page_open_too(run, sig):
    log = run(with_a_page_open(deliver(getattr(signal, sig))))
    after = log[log.index("serving") + 1:]
    assert after == ["enable", "get_layers", "disable", "close"]


@pytest.mark.parametrize("sig", ["SIGTERM", "SIGHUP"])
def test_the_same_signal_again_during_clean_up_does_not_cut_it_short(run, sig):
    """Closing a terminal can deliver SIGHUP twice; the second one lands while
    the exit-time disable is on its way."""
    signum = getattr(signal, sig)

    def again(log):
        if "serving" in log and log[-1] == "disable":
            if signal.getsignal(signum) == signal.SIG_DFL:
                # Delivering it would end the test run, not fail the test.
                log.append(f"{sig} would end the process here")
            else:
                signal.raise_signal(signum)

    log = run(deliver(signum), on_request=again)
    assert log[log.index("serving") + 1:] == ["disable", "close"]


def test_firmware_without_the_monitor_is_sent_no_disable(run, capsys):
    log = run(ctrl_c, has_monitor=False)
    assert "disable" not in log
    assert log[-1] == "close"
    assert "could not switch" not in capsys.readouterr().out


def test_a_failed_disable_stops_neither_start_nor_exit(run, capsys):
    log = run(ctrl_c, broken=True)
    assert log == ["serving", "close"]
    lines = [l for l in capsys.readouterr().out.splitlines() if "monitor off" in l]
    assert lines == [
        "[ui] could not switch the keyboard's monitor off at start: SerialException: "
        "device reports readiness to read but returned no data",
        "[ui] could not switch the keyboard's monitor off at exit: SerialException: "
        "device reports readiness to read but returned no data",
    ]


def test_the_signal_handlers_are_put_back(run):
    before = {sig: signal.getsignal(sig) for sig in SV.EXIT_SIGNALS}
    run(ctrl_c)
    assert {sig: signal.getsignal(sig) for sig in SV.EXIT_SIGNALS} == before
