"""Logika murni: aturan, dwell, risiko, rute, FIRMS."""
from datetime import timedelta

import pytest

from app.models import now
from app.modules.gis import NoRoute, fixture_route, parse_firms
from app.modules.risk import score_zone
from app.modules.telemetry import breaches, dwell_met

HIGH = {"direction": "HIGH", "threshold": 60, "hysteresis": 5, "dwell_seconds": 10}


def series(*values, step=5):
    t = now()
    return t, [(t - timedelta(seconds=i * step), v) for i, v in enumerate(values)]


def test_hysteresis_only_relaxes_release():
    assert not breaches(HIGH, 57)
    assert breaches(HIGH, 57, relaxed=True)
    assert breaches({"direction": "LOW", "threshold": 25, "hysteresis": 5}, 25)
    assert not breaches({"direction": "TRUE"}, False)


def test_dwell():
    t, h = series(65, 64, 63)
    assert dwell_met(HIGH, h, t)
    t, h = series(65, 64)
    assert not dwell_met(HIGH, h, t)
    t, h = series(65, None, 63, 66)  # data hilang memutus rangkaian
    assert not dwell_met(HIGH, h, t)
    t, h = series(65, 57, 63)  # masih di dalam histeresis
    assert dwell_met(HIGH, h, t)


def reading(metric, value, quality="VALID"):
    return {"metric": metric, "value": value, "quality": quality}


def test_risk_levels_and_unknown():
    wet = [reading("SOIL_MOISTURE_INDEX", 80), reading("SMOKE_INDEX", 3), reading("TEMPERATURE", 25),
           reading("AIR_HUMIDITY", 90)]
    assert score_zone(wet)["level"] == "LOW"
    dry = [reading("SOIL_MOISTURE_INDEX", 5), reading("SMOKE_INDEX", 90), reading("TEMPERATURE", 50),
           reading("AIR_HUMIDITY", 20)]
    assert score_zone(dry) ["score"] == 100
    result = score_zone(dry[:3] + [reading("AIR_HUMIDITY", 20, "STALE")])
    assert result["level"] == "UNKNOWN" and result["score"] is None
    assert result["explanation"]["missing"] == ["AIR_HUMIDITY"]


def test_fixture_route():
    roads = [{"geometry": {"coordinates": [[0, 0], [0.01, 0], [0.02, 0]]}, "properties": {"speed_kmh": 36}},
             {"geometry": {"coordinates": [[0.05, 0.05], [0.06, 0.05]]}, "properties": {"speed_kmh": 36}}]
    line, distance, duration = fixture_route((0, 0.001), (0.02, 0), roads)
    assert line == [[0, 0], [0.01, 0], [0.02, 0]]
    assert distance == pytest.approx(2226, abs=5) and duration == pytest.approx(distance / 10)
    with pytest.raises(NoRoute):
        fixture_route((0, 0), (0.06, 0.05), roads)
    with pytest.raises(NoRoute):
        fixture_route((0, 0), (0.02, 0.03), roads)


def test_parse_firms_skips_bad_rows():
    text = ("latitude,longitude,acq_date,acq_time,satellite,confidence,frp\n"
            "-2.3,113.9,2026-12-20,612,N,n,4.5\nrusak,113.9,2026-12-20,612,N,n,4.5\n")
    rows = parse_firms(text, "FIRMS_VIIRS")
    assert len(rows) == 1 and rows[0]["observed_at"].hour == 6
    with pytest.raises(ValueError):
        parse_firms("Invalid MAP_KEY", "FIRMS_VIIRS")
