"""Validasi dan penyimpanan pesan perangkat, status koneksi, bacaan terbaru, dan histori."""
import logging
import math
from datetime import datetime, timedelta, timezone
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import ApiError, Ctx, Viewer, age_seconds, emit
from app.models import (Actuator, Device, DeviceConfig, Hotspot, Sensor, SensorChannel, SensorReading, Site,
                        TelemetryPacket, now)
from app.modules.alerts import ACTIVE, open_alert

router = APIRouter(prefix="/sites/{site_id}/devices/{device_id}/readings")
log = logging.getLogger("firepeat.telemetry")

RANGES = {"SMOKE_INDEX": (0, 100), "TEMPERATURE": (-40, 80), "AIR_HUMIDITY": (0, 100),
          "SOIL_MOISTURE_INDEX": (0, 100), "FLAME_INDEX": (0, 100)}
LABELS = {"SMOKE_INDEX": "Indeks asap", "TEMPERATURE": "Suhu", "AIR_HUMIDITY": "Kelembapan udara",
          "SOIL_MOISTURE_INDEX": "Kelembapan tanah", "FLAME_INDEX": "Indeks api", "FLAME_DETECTED": "Indikasi api"}
DEFAULT_INTERVALS = {"report_interval_seconds": 5, "heartbeat_interval_seconds": 5}


class ReadingIn(BaseModel):
    sensor_code: str = Field(max_length=40)
    channel_code: str = Field(max_length=40)
    value_num: float | None = Field(default=None, allow_inf_nan=False)
    value_bool: bool | None = None
    raw_value: float | None = Field(default=None, allow_inf_nan=False)
    quality: Literal["VALID", "WARMUP", "INVALID", "MISSING", "STALE"]
    calibration_version: int | None = None


class MessageIn(BaseModel):
    schema_version: Literal[1]
    message_id: str = Field(min_length=1, max_length=80)
    device_code: str
    observed_at: datetime | None = None
    time_quality: Literal["SYNCED", "UNSYNCED"] = "UNSYNCED"
    rssi_dbm: int | None = None


class TelemetryIn(MessageIn):
    boot_id: str = Field(default="", max_length=40)
    seq: int = 0
    config_version: int | None = None
    readings: list[ReadingIn] = Field(min_length=1, max_length=32)


class HeartbeatIn(MessageIn):
    firmware_version: str = Field(max_length=40)
    uptime_s: float = 0
    config_version: int | None = None


class ActuatorState(BaseModel):
    actuator_code: str
    state: Literal["ON", "OFF", "FAULT", "UNKNOWN", "ACTIVE"]
    mode: Literal["OFF", "MANUAL", "AUTO", "CUSTOM"]
    feedback: str | None = None
    fault: str | None = None
    displayed_lines: list[str] | None = None


class ReportedIn(MessageIn):
    actuators: list[ActuatorState] = Field(max_length=16)


def event_time(msg: MessageIn) -> tuple[datetime, str]:
    """Waktu perangkat dipakai hanya bila tersinkron dan masuk akal; selain itu waktu terima server."""
    received = now()
    observed = msg.observed_at
    if msg.time_quality == "SYNCED" and observed and observed.tzinfo and observed <= received + timedelta(seconds=30):
        return observed, "SYNCED"
    return received, "SERVER_ESTIMATE"


def find_device(db: Session, mode: str, site_code: str, device_code: str) -> Device | None:
    return db.scalar(select(Device).join(Site).where(
        Site.data_mode == mode, Site.code == site_code, Device.device_code == device_code,
        Device.active, Site.active))


def applied_settings(db: Session, device: Device) -> dict:
    if device.applied_config_version is None:
        return DEFAULT_INTERVALS
    return db.scalar(select(DeviceConfig.settings).where(
        DeviceConfig.device_id == device.id,
        DeviceConfig.version == device.applied_config_version)) or DEFAULT_INTERVALS


def mark_seen(db: Session, device: Device, rssi: int | None):
    was_offline = connection(device, applied_settings(db, device)) != "ONLINE"
    device.last_seen_at = now()
    if rssi is not None:
        device.rssi_dbm = rssi
    if was_offline:
        emit(db, device.site_id, "device.status_changed", device.id)


def ingest_telemetry(db: Session, device: Device, msg: TelemetryIn) -> str:
    observed, quality = event_time(msg)
    channels = {(s.sensor_code, c.channel_code): c for c, s in db.execute(
        select(SensorChannel, Sensor).join(Sensor).where(
            Sensor.device_id == device.id, Sensor.active, SensorChannel.active))}
    known = [(channels[key], r) for r in msg.readings
             if (key := (r.sensor_code, r.channel_code)) in channels]
    unknown = [f"{r.sensor_code}/{r.channel_code}" for r in msg.readings
               if (r.sensor_code, r.channel_code) not in channels]
    if not known:
        return "rejected"
    packet_id = db.scalar(insert(TelemetryPacket).values(
        device_id=device.id, message_id=msg.message_id, observed_at=observed,
        raw_meta={"boot_id": msg.boot_id, "seq": msg.seq, "time_quality": quality,
                  "config_version": msg.config_version, "rssi_dbm": msg.rssi_dbm,
                  "rejected_channels": unknown},
    ).on_conflict_do_nothing(index_elements=["device_id", "message_id"]).returning(TelemetryPacket.id))
    if packet_id is None:
        return "duplicate"
    stored: dict[UUID, SensorReading] = {}
    for channel, r in known:
        if channel.id not in stored:
            stored[channel.id] = check_reading(channel, r, packet_id, observed)
    db.add_all(stored.values())
    mark_seen(db, device, msg.rssi_dbm)
    db.flush()
    if (now() - observed).total_seconds() < 60:  # paket tertunda tidak boleh memicu alert baru
        evaluate_rules(db, device, stored)
    emit(db, device.site_id, "telemetry.updated", device.id, has_new_readings=True)
    return "accepted"


def check_reading(channel: SensorChannel, r: ReadingIn, packet_id: UUID, observed: datetime) -> SensorReading:
    num, flag, quality = r.value_num, r.value_bool, r.quality
    if channel.value_type == "NUMERIC":
        flag = None
        low, high = RANGES[channel.metric]
        ok = num is not None and low <= num <= high
    else:
        num = None
        ok = flag is not None
    if not ok:
        num = flag = None
        if quality != "MISSING":
            quality = "INVALID"
    return SensorReading(packet_id=packet_id, channel_id=channel.id, value_num=num, value_bool=flag,
                         raw_value=r.raw_value, quality=quality, observed_at=observed,
                         calibration_version=r.calibration_version)


def breaches(rule: dict, value, relaxed: bool = False) -> bool:
    """relaxed=True memakai batas histeresis: kondisi dianggap selesai hanya setelah melewatinya."""
    if rule["direction"] == "TRUE":
        return value is True
    margin = (rule.get("hysteresis") or 0) if relaxed else 0
    if rule["direction"] == "HIGH":
        return value >= rule["threshold"] - margin
    return value <= rule["threshold"] + margin


def dwell_met(rule: dict, history: list[tuple[datetime, object]], at: datetime) -> bool:
    """history: (waktu, nilai) menurun. Benar bila pelanggaran tanpa putus sudah selama dwell."""
    if not history or not breaches(rule, history[0][1]):
        return False
    start = history[0][0]
    for observed, value in history:
        if value is None or not breaches(rule, value, relaxed=True):
            break
        start = observed
    return (at - start).total_seconds() >= rule["dwell_seconds"]


def scenario_fire(db: Session, device: Device, just_ended: bool = False) -> Hotspot | None:
    """Titik skenario yang menyala. just_ended menyertakan yang baru ditutup, sebab laporan api terakhir bisa tiba sesudahnya."""
    open_ = Hotspot.verification_status != "DISMISSED"
    if just_ended:
        open_ |= Hotspot.verified_at > now() - timedelta(seconds=30)
    return db.scalar(select(Hotspot).where(
        Hotspot.site_id == device.site_id, Hotspot.fingerprint.startswith(f"scenario:{device.id}:"),
        open_).order_by(Hotspot.observed_at.desc()).limit(1))


def evaluate_rules(db: Session, device: Device, stored: dict[UUID, SensorReading]):
    for rule in applied_settings(db, device).get("sensor_rules", []):
        reading = stored.get(UUID(rule["channel_id"]))
        if not reading or reading.quality != "VALID":
            continue
        rows = db.execute(
            select(SensorReading.observed_at, SensorReading.value_num, SensorReading.value_bool,
                   SensorReading.quality)
            .where(SensorReading.channel_id == reading.channel_id,
                   SensorReading.observed_at <= reading.observed_at,
                   SensorReading.observed_at >= reading.observed_at - timedelta(seconds=rule["dwell_seconds"] + 60))
            .order_by(SensorReading.observed_at.desc()).limit(400)).all()
        history = [(r.observed_at, None if r.quality != "VALID" else
                    r.value_bool if r.value_num is None else r.value_num) for r in rows]
        if not dwell_met(rule, history, reading.observed_at):
            continue
        channel = db.get(SensorChannel, reading.channel_id)
        if channel.metric == "FLAME_DETECTED":
            alert = open_alert(db, device.site_id, "FLAME_INDICATION", "CRITICAL", f"flame:{channel.id}",
                       f"Sensor api di {device.name} aktif. Perlu ditinjau, bukan konfirmasi kebakaran.",
                       device_id=device.id)
            spot = scenario_fire(db, device, just_ended=True)
            if spot and alert.status in ACTIVE:
                alert.hotspot_id = spot.id
        else:
            sign = "di atas" if rule["direction"] == "HIGH" else "di bawah"
            open_alert(db, device.site_id, "SENSOR_THRESHOLD", "WARNING", f"threshold:{channel.id}",
                       f"{LABELS[channel.metric]} di {device.name} {sign} batas "
                       f"{rule['threshold']:g} (terbaca {reading.value_num:.1f})".replace(".", ",") + ".", device_id=device.id)


def ingest_heartbeat(db: Session, device: Device, msg: HeartbeatIn) -> str:
    device.firmware_version = msg.firmware_version
    mark_seen(db, device, msg.rssi_dbm)
    return "accepted"


def ingest_reported(db: Session, device: Device, msg: ReportedIn) -> str:
    observed, _ = event_time(msg)
    by_code = {a.actuator_code: a for a in db.scalars(select(Actuator).where(
        Actuator.device_id == device.id).with_for_update())}
    changed = False
    for item in msg.actuators:
        actuator = by_code.get(item.actuator_code)
        if not actuator or (actuator.reported_at and observed < actuator.reported_at):
            continue
        details = item.model_dump(include={"feedback", "fault", "displayed_lines"}, exclude_none=True)
        changed |= (actuator.reported_state, actuator.runtime_mode, actuator.reported_details) != (
            item.state, item.mode, details)
        actuator.reported_state, actuator.runtime_mode = item.state, item.mode
        actuator.reported_details, actuator.reported_at = details, observed
        if actuator.kind == "PUMP" and item.state == "FAULT":
            open_alert(db, device.site_id, "PUMP_FAULT", "HIGH", f"pump:{actuator.id}",
                       f"Pompa {actuator.actuator_code} di {device.name} melaporkan gangguan: "
                       f"{item.fault or 'tanpa keterangan'}.", device_id=device.id)
    mark_seen(db, device, msg.rssi_dbm)
    if changed:
        emit(db, device.site_id, "actuator.reported", device.id)
    return "accepted"


def connection(device: Device, settings_: dict) -> str:
    age = age_seconds(device.last_seen_at)
    if age is None:
        return "NEVER"
    limit = 3 * settings_.get("heartbeat_interval_seconds", 5) + 5
    return "ONLINE" if age <= limit else "STALE" if age <= 2 * limit else "OFFLINE"


LATEST_SQL = text("""
    SELECT d.id AS device_id, d.zone_id, s.id AS sensor_id, s.sensor_code, s.label AS sensor_label, s.model,
           c.id AS channel_id, c.channel_code, c.metric, c.unit, c.value_type,
           r.value_num, r.value_bool, r.raw_value, r.quality, r.observed_at, r.received_at
    FROM device d JOIN sensor s ON s.device_id = d.id AND s.active
    JOIN sensor_channel c ON c.sensor_id = s.id AND c.active
    LEFT JOIN LATERAL (
        SELECT x.*, p.received_at FROM sensor_reading x JOIN telemetry_packet p ON p.id = x.packet_id
        WHERE x.channel_id = c.id ORDER BY x.observed_at DESC LIMIT 1) r ON true
    WHERE d.site_id = :site_id AND d.active
    ORDER BY d.device_code, s.sensor_code, c.channel_code
""")


def latest_readings(db: Session, site_id: UUID, settings_by_device: dict[UUID, dict]) -> list[dict]:
    out = []
    for row in db.execute(LATEST_SQL, {"site_id": site_id}).mappings():
        item = dict(row)
        item["value"] = item.pop("value_num") if item["value_type"] == "NUMERIC" else item["value_bool"]
        item.pop("value_num", None)
        item.pop("value_bool", None)
        interval = settings_by_device.get(item["device_id"], {}).get("report_interval_seconds", 5)
        if item["quality"] is None:
            item["quality"] = "MISSING"
        elif item["quality"] == "VALID" and age_seconds(item["observed_at"]) > 3 * interval + 5:
            item["quality"] = "STALE"
        out.append(item)
    return out


@router.get("")
def history(device_id: UUID, channel_id: UUID, from_: datetime | None = Query(None, alias="from"),
            to: datetime | None = None, hours: float = 1, ctx: Ctx = Viewer):
    device = ctx.get(Device, device_id, "Perangkat")
    channel = ctx.db.scalar(select(SensorChannel).join(Sensor).where(
        SensorChannel.id == channel_id, Sensor.device_id == device.id))
    if not channel:
        raise ApiError(404, "NOT_FOUND", "Kanal tidak ditemukan")
    end = to or now()
    start = from_ or end - timedelta(hours=min(max(hours, 0.05), 24 * 31))
    if start.tzinfo is None or end.tzinfo is None or start >= end or end - start > timedelta(days=31):
        raise ApiError(422, "INVALID_RANGE", "Rentang waktu maksimal 31 hari dan harus memiliki zona waktu")
    # Ember tidak lebih kecil dari interval data agar jeda normal tidak tampak sebagai data hilang.
    interval = applied_settings(ctx.db, device).get("report_interval_seconds", 5)
    bucket = max(math.ceil((end - start).total_seconds() / 240), interval * 2, 10)
    origin = datetime.fromtimestamp(start.timestamp() // bucket * bucket, timezone.utc)
    rows = ctx.db.execute(text("""
        SELECT date_bin(make_interval(secs => :bucket), observed_at, :origin) AS t,
               min(value_num) AS min, avg(coalesce(value_num, value_bool::int)) AS avg, max(value_num) AS max,
               bool_or(value_bool) AS any_true, count(*) AS n
        FROM sensor_reading WHERE channel_id = :channel AND quality = 'VALID'
          AND observed_at >= :start AND observed_at <= :end GROUP BY 1
    """), {"bucket": bucket, "origin": origin, "channel": channel.id, "start": start, "end": end}).mappings()
    found = {r["t"]: r for r in rows}
    points, t = [], origin
    while t <= end:
        r = found.get(t)
        points.append({"t": t, "min": r and r["min"], "avg": r and (
            float(r["any_true"]) if channel.value_type == "BOOLEAN" else r["avg"]),
            "max": r and r["max"], "count": r["n"] if r else 0})
        t += timedelta(seconds=bucket)
    return {"channel_id": channel.id, "metric": channel.metric, "unit": channel.unit, "from": start, "to": end,
            "bucket_seconds": bucket, "data_mode": ctx.site.data_mode, "points": points}


@router.get("/latest")
def latest(device_id: UUID, ctx: Ctx = Viewer):
    device = ctx.get(Device, device_id, "Perangkat")
    conf = applied_settings(ctx.db, device)
    return {"device_id": device.id, "site_id": ctx.site.id, "data_mode": ctx.site.data_mode,
            "connection": connection(device, conf), "last_seen_at": device.last_seen_at,
            "applied_config_version": device.applied_config_version,
            "readings": [r for r in latest_readings(ctx.db, ctx.site.id, {device.id: conf})
                         if r["device_id"] == device.id]}
