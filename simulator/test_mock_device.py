import json
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from mock_device import MockDevice

DATA = Path(__file__).resolve().parent.parent / "data" / "demo"
CONFIG = json.loads((DATA / "default_config.json").read_text(encoding="utf8"))
BASE = {"soil": 64, "temperature": 29, "humidity": 78, "smoke": 7}


class Clock:
    now = 1_800_000_000.0

    def __call__(self):
        return self.now


def make():
    clock = Clock()
    return MockDevice("node-01", BASE, json.loads(json.dumps(CONFIG)), True, clock=clock), clock


def cmd(clock, kind, ttl=10, **payload):
    return {"command_id": uuid4().hex, "command_type": kind, "payload": payload,
            "expires_at": datetime.fromtimestamp(clock.now + ttl, timezone.utc).isoformat()}


def test_t21_pump_safety():
    d, clock = make()
    assert d.handle(cmd(clock, "PUMP_START", duration_seconds=10))["reason_code"] == "INTERLOCK"  # mode OFF
    d.handle(cmd(clock, "PUMP_SET_MODE", mode="MANUAL"))
    assert d.handle(cmd(clock, "PUMP_START", ttl=-1, duration_seconds=10))["reason_code"] == "EXPIRED"
    assert d.handle(cmd(clock, "PUMP_START", duration_seconds=999))["reason_code"] == "INVALID_DURATION"
    start = cmd(clock, "PUMP_START", duration_seconds=10)
    first = d.handle(start)
    assert first["status"] == "APPLIED" and d.pump == "ON"
    clock.now += 11
    d.step(0.2)
    assert d.pump == "OFF"  # batas waktu lokal
    assert d.handle(start) is first and d.pump == "OFF"  # replay tidak menyalakan lagi
    assert d.handle(cmd(clock, "PUMP_START", duration_seconds=5))["reason_code"] == "INTERLOCK"  # jeda
    assert d.handle(cmd(clock, "PUMP_STOP", ttl=-60))["status"] == "APPLIED"


def test_t09_local_warning_beats_custom_text():
    d, clock = make()
    conf = json.loads(json.dumps(CONFIG))
    conf["lcd"].update(mode="CUSTOM", custom_lines=["HALO", "IPITEX"])
    assert d.handle(cmd(clock, "APPLY_CONFIG", config_version=2, settings=conf))["applied_config_version"] == 2
    assert d.display() == (["HALO", "IPITEX"], "CUSTOM")
    d.values["soil"] = 5
    assert d.display()[0][0] == "WARNING"
    d.values["soil"] = 64
    clock.now += 61
    assert d.display()[0][0] == "FIREPEAT ONLINE"
    assert d.handle(cmd(clock, "APPLY_CONFIG", config_version=1, settings=conf))["reason_code"] == "STALE_VERSION"
