"""Konfigurasi perangkat berversi: DRAFT, PENDING, lalu APPLIED hanya oleh ACK yang cocok."""
from datetime import timedelta
from typing import Literal
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select

from app.core import Admin, ApiError, Ctx, Viewer, row_dict
from app.models import AppUser, Device, DeviceCommand, DeviceConfig, Sensor, SensorChannel, now
from app.modules.telemetry import LABELS, RANGES

router = APIRouter(prefix="/sites/{site_id}/devices/{device_id}/configs")
CONFIG_TTL = timedelta(seconds=60)


class Rule(BaseModel):
    channel_id: UUID
    direction: Literal["HIGH", "LOW", "TRUE"]
    threshold: float | None = Field(default=None, allow_inf_nan=False)
    hysteresis: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    dwell_seconds: int = Field(ge=0, le=600)


Lines = list[str]


class Profiles(BaseModel):
    NORMAL: Lines
    WARNING: Lines
    DANGER: Lines
    OFFLINE: Lines


class Lcd(BaseModel):
    mode: Literal["AUTO", "CUSTOM"]
    profiles: Profiles
    custom_lines: Lines
    custom_expire_seconds: int = Field(ge=10, le=3600)


class ConfigSettings(BaseModel):
    report_interval_seconds: int = Field(ge=2, le=3600)  # DHT22 tidak boleh dibaca lebih cepat dari 2 detik
    heartbeat_interval_seconds: int = Field(ge=5, le=3600)
    sensor_rules: list[Rule] = Field(max_length=32)
    lcd: Lcd

    @field_validator("sensor_rules")
    @classmethod
    def unique_channels(cls, rules):
        if len({r.channel_id for r in rules}) != len(rules):
            raise ValueError("Satu kanal hanya boleh memiliki satu aturan")
        return rules


class DraftIn(BaseModel):
    base_version: int = Field(ge=0)
    settings: ConfigSettings


def check_capabilities(conf: ConfigSettings, channels: dict[UUID, SensorChannel], lcd: dict | None):
    def fail(message: str, field: str):
        raise ApiError(422, "INVALID_CONFIG", message, {"field": field})

    for rule in conf.sensor_rules:
        channel, field = channels.get(rule.channel_id), f"rule:{rule.channel_id}"
        if not channel:
            fail("Aturan merujuk kanal yang bukan milik perangkat ini", field)
        name = LABELS[channel.metric]
        if channel.value_type == "BOOLEAN":
            if rule.direction != "TRUE" or rule.threshold is not None or rule.hysteresis is not None:
                fail(f"{name} hanya memiliki keluaran ya atau tidak, tanpa ambang angka", field)
            continue
        low, high = RANGES[channel.metric]
        if rule.direction == "TRUE" or rule.threshold is None:
            fail(f"{name} membutuhkan ambang angka", field)
        if not low <= rule.threshold <= high:
            fail(f"Ambang {name} harus {low} sampai {high}", field)
        if (rule.hysteresis or 0) > (high - low) / 4:
            fail(f"Histeresis {name} maksimal {(high - low) / 4:g}", field)
    if lcd:
        named = {**conf.lcd.profiles.model_dump(), "CUSTOM": conf.lcd.custom_lines}
        for name, lines in named.items():
            if len(lines) != lcd["rows"]:
                fail(f"Pesan {name} harus {lcd['rows']} baris", f"lcd:{name}")
            for line in lines:
                if len(line) > lcd["columns"]:
                    fail(f"Pesan {name} melebihi {lcd['columns']} karakter per baris", f"lcd:{name}")
                if not all(32 <= ord(ch) <= 126 for ch in line):
                    fail(f"Pesan {name} memuat karakter yang tidak didukung LCD", f"lcd:{name}")


def device_channels(ctx: Ctx, device: Device) -> dict[UUID, SensorChannel]:
    return {c.id: c for c in ctx.db.scalars(select(SensorChannel).join(Sensor).where(
        Sensor.device_id == device.id, Sensor.active, SensorChannel.active))}


def desired_version(db, device_id: UUID) -> int:
    return db.scalar(select(func.max(DeviceConfig.version)).where(
        DeviceConfig.device_id == device_id, DeviceConfig.status != "DRAFT")) or 0


@router.get("")
def list_configs(device_id: UUID, ctx: Ctx = Viewer):
    device = ctx.get(Device, device_id, "Perangkat")
    rows = ctx.db.execute(select(DeviceConfig, AppUser.display_name).outerjoin(AppUser).where(
        DeviceConfig.device_id == device.id).order_by(DeviceConfig.version.desc()).limit(50))
    return {"desired_version": desired_version(ctx.db, device.id),
            "applied_version": device.applied_config_version,
            "items": [{**row_dict(c), "author": name or "Sistem"} for c, name in rows], "next_cursor": None}


@router.post("", status_code=201)
def create_draft(device_id: UUID, body: DraftIn, ctx: Ctx = Admin):
    device = ctx.get(Device, device_id, "Perangkat")
    ctx.db.refresh(device, with_for_update=True)
    if body.base_version != desired_version(ctx.db, device.id):
        raise ApiError(409, "CONFIG_VERSION_CONFLICT",
                       "Konfigurasi sudah diubah pengguna lain. Muat ulang lalu ulangi perubahan Anda")
    check_capabilities(body.settings, device_channels(ctx, device), device.capabilities.get("lcd"))
    top = ctx.db.scalar(select(func.max(DeviceConfig.version)).where(DeviceConfig.device_id == device.id)) or 0
    conf = DeviceConfig(device_id=device.id, version=top + 1, base_version=body.base_version,
                        settings=body.settings.model_dump(mode="json"), created_by=ctx.user.id)
    ctx.db.add(conf)
    ctx.audit("CONFIG_DRAFTED", conf, version=conf.version)
    ctx.db.commit()
    return {"config_id": conf.id, "version": conf.version, "status": conf.status}


@router.post("/{config_id}/publish", status_code=202)
def publish(device_id: UUID, config_id: UUID, ctx: Ctx = Admin):
    device = ctx.get(Device, device_id, "Perangkat")
    ctx.db.refresh(device, with_for_update=True)
    conf = ctx.db.get(DeviceConfig, config_id)
    if not conf or conf.device_id != device.id:
        raise ApiError(404, "NOT_FOUND", "Konfigurasi tidak ditemukan")
    if conf.status != "DRAFT":
        raise ApiError(409, "INVALID_STATE", f"Konfigurasi sudah berstatus {conf.status}")
    if conf.base_version != desired_version(ctx.db, device.id):
        raise ApiError(409, "CONFIG_VERSION_CONFLICT", "Draf ini dibuat dari versi lama")
    channels = device_channels(ctx, device)
    parsed = ConfigSettings.model_validate(conf.settings)
    check_capabilities(parsed, channels, device.capabilities.get("lcd"))
    for old in ctx.db.scalars(select(DeviceConfig).where(
            DeviceConfig.device_id == device.id, DeviceConfig.status == "PENDING")):
        old.status, old.error_reason = "SUPERSEDED", "Digantikan versi yang lebih baru"
    for command in ctx.db.scalars(select(DeviceCommand).where(
            DeviceCommand.device_id == device.id, DeviceCommand.command_type == "APPLY_CONFIG",
            DeviceCommand.status.in_(("QUEUED", "SENT")))):
        command.status, command.error_reason = "FAILED", "SUPERSEDED"
    conf.status = "PENDING"
    codes = {s.id: s.sensor_code for s in ctx.db.scalars(select(Sensor).where(Sensor.device_id == device.id))}
    wire = parsed.model_dump(mode="json")
    for rule in wire["sensor_rules"]:  # perangkat mengenal kode, bukan UUID
        channel = channels[UUID(rule.pop("channel_id"))]
        rule.update(sensor_code=codes[channel.sensor_id], channel_code=channel.channel_code)
    wire["calibrations"] = [{"sensor_code": codes[c.sensor_id], "channel_code": c.channel_code, **c.calibration}
                            for c in channels.values() if c.calibration]
    command = DeviceCommand(device_id=device.id, config_id=conf.id, requested_by=ctx.user.id,
                            command_type="APPLY_CONFIG", idempotency_key=f"config-{conf.version}",
                            payload={"config_version": conf.version, "settings": wire},
                            expires_at=now() + CONFIG_TTL)
    ctx.db.add(command)
    ctx.audit("CONFIG_PUBLISHED", conf, version=conf.version)
    ctx.emit("config.updated", device.id, version=conf.version, status="PENDING")
    ctx.db.commit()
    return {"config_id": conf.id, "version": conf.version, "status": conf.status, "command_id": command.id}
