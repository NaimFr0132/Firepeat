"""Siklus hidup perintah. HTTP 202 berarti diantrekan; hanya ACK perangkat yang membuatnya APPLIED."""
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import ApiError, Ctx, Operator, Viewer, audit, emit, row_dict
from app.models import Actuator, AppUser, CommandEvent, Device, DeviceCommand, DeviceConfig, now
from app.modules.gis import end_fire, start_fire
from app.modules.telemetry import MessageIn, applied_settings, connection
from app.settings import settings

router = APIRouter(prefix="/sites/{site_id}")
SCENARIOS = Literal["normal", "dry_soil", "flame_alert", "offline"]
LIVE_STATUSES = ("QUEUED", "SENT")


class CommandIn(BaseModel):
    command_type: Literal["PUMP_START", "PUMP_STOP", "PUMP_SET_MODE"]
    actuator_id: UUID
    reason: str = Field(min_length=3, max_length=300)
    mode: Literal["OFF", "MANUAL", "AUTO"] | None = None
    duration_seconds: int | None = Field(default=None, ge=1)


class ScenarioIn(BaseModel):
    device_id: UUID
    scenario: SCENARIOS


class AckIn(MessageIn):
    command_id: UUID
    status: Literal["APPLIED", "REJECTED"]
    applied_config_version: int | None = None
    reason_code: str | None = Field(default=None, max_length=60)


def command_dict(command: DeviceCommand, actor: str | None = None) -> dict:
    out = row_dict(command, "payload", "idempotency_key")
    out["requested_by_name"] = actor or "Sistem"
    if command.command_type != "APPLY_CONFIG":
        out["payload"] = command.payload
    return out


def set_status(db: Session, site_id: UUID, command: DeviceCommand, status: str, **details):
    command.status = status
    db.add(CommandEvent(command_id=command.id, status=status, details=details))
    emit(db, site_id, "command.updated", command.id, status=status)


def enqueue(ctx: Ctx, device: Device, key: str, **fields) -> DeviceCommand:
    command = DeviceCommand(device_id=device.id, requested_by=ctx.user.id, idempotency_key=key, **fields)
    ctx.db.add(command)
    ctx.db.flush()
    set_status(ctx.db, ctx.site.id, command, "QUEUED")
    ctx.audit(f"COMMAND_{command.command_type}", command, reason=command.reason, payload=command.payload)
    return command


@router.get("/devices/{device_id}/commands")
def list_commands(device_id: UUID, ctx: Ctx = Viewer):
    device = ctx.get(Device, device_id, "Perangkat")
    rows = ctx.db.execute(select(DeviceCommand, AppUser.display_name).outerjoin(AppUser).where(
        DeviceCommand.device_id == device.id).order_by(DeviceCommand.created_at.desc()).limit(50))
    return {"items": [command_dict(c, name) for c, name in rows], "next_cursor": None}


@router.get("/commands/{command_id}")
def get_command(command_id: UUID, ctx: Ctx = Viewer):
    command = ctx.db.get(DeviceCommand, command_id)
    if not command or ctx.db.get(Device, command.device_id).site_id != ctx.site.id:
        raise ApiError(404, "NOT_FOUND", "Perintah tidak ditemukan")
    events = ctx.db.scalars(select(CommandEvent).where(
        CommandEvent.command_id == command.id).order_by(CommandEvent.created_at))
    return {**command_dict(command), "events": [row_dict(e) for e in events]}


@router.post("/devices/{device_id}/commands", status_code=202)
def create_command(device_id: UUID, body: CommandIn,
                   idempotency_key: Annotated[str, Header(min_length=8, max_length=80)], ctx: Ctx = Operator):
    device = ctx.get(Device, device_id, "Perangkat")
    ctx.db.refresh(device, with_for_update=True)
    actuator = ctx.db.get(Actuator, body.actuator_id)
    if not actuator or actuator.device_id != device.id or actuator.kind != "PUMP" or not actuator.active:
        raise ApiError(404, "NOT_FOUND", "Pompa tidak ditemukan pada perangkat ini")
    existing = ctx.db.scalar(select(DeviceCommand).where(
        DeviceCommand.device_id == device.id, DeviceCommand.idempotency_key == idempotency_key))
    if existing:
        return command_dict(existing)
    payload, ttl = {}, 15
    if body.command_type == "PUMP_SET_MODE":
        if not body.mode:
            raise ApiError(422, "MODE_REQUIRED", "Pilih mode pompa")
        payload = {"mode": body.mode}
    elif body.command_type == "PUMP_START":
        if not body.duration_seconds or body.duration_seconds > settings.pump_max_seconds:
            raise ApiError(422, "INVALID_DURATION", f"Durasi harus 1 sampai {settings.pump_max_seconds} detik")
        if connection(device, applied_settings(ctx.db, device)) != "ONLINE":
            raise ApiError(409, "DEVICE_NOT_ONLINE", "Perangkat tidak online, pompa tidak dapat dinyalakan")
        if actuator.reported_state != "OFF":
            raise ApiError(409, "PUMP_NOT_READY", f"Pompa melaporkan status {actuator.reported_state}")
        if actuator.runtime_mode != "MANUAL":
            raise ApiError(409, "PUMP_NOT_MANUAL", "Pompa harus dalam mode MANUAL sebelum dinyalakan")
        payload, ttl = {"duration_seconds": body.duration_seconds}, 10
    else:
        # STOP mengalahkan START yang belum dikonfirmasi.
        for start in ctx.db.scalars(select(DeviceCommand).where(
                DeviceCommand.actuator_id == actuator.id, DeviceCommand.command_type == "PUMP_START",
                DeviceCommand.status.in_(LIVE_STATUSES))):
            start.error_reason = "CANCELLED_BY_STOP"
            set_status(ctx.db, ctx.site.id, start, "FAILED", reason="CANCELLED_BY_STOP")
    command = enqueue(ctx, device, idempotency_key, command_type=body.command_type, actuator_id=actuator.id,
                      reason=body.reason, payload=payload, expires_at=now() + timedelta(seconds=ttl))
    ctx.db.commit()
    return command_dict(command, ctx.user.display_name)


@router.post("/simulation/scenario", status_code=202)
def set_scenario(body: ScenarioIn, idempotency_key: Annotated[str, Header(min_length=8, max_length=80)],
                 ctx: Ctx = Operator):
    if ctx.site.data_mode != "SIMULATION":
        raise ApiError(409, "LIVE_SITE", "Skenario hanya tersedia pada site SIMULATION")
    device = ctx.get(Device, body.device_id, "Perangkat")
    command = enqueue(ctx, device, idempotency_key, command_type="SIM_SCENARIO", reason="Skenario demo",
                      payload={"scenario": body.scenario}, expires_at=now() + timedelta(seconds=15))
    (start_fire if body.scenario == "flame_alert" else end_fire)(ctx.db, device)
    ctx.db.commit()
    return command_dict(command, ctx.user.display_name)


def ingest_ack(db: Session, device: Device, msg: AckIn) -> str:
    db.refresh(device, with_for_update=True)
    command = db.scalar(select(DeviceCommand).where(
        DeviceCommand.id == msg.command_id, DeviceCommand.device_id == device.id).with_for_update())
    if not command:
        return "rejected"
    if command.status not in LIVE_STATUSES:
        # Hasil lama tidak ditulis ulang; ACK terlambat hanya dicatat.
        db.add(CommandEvent(command_id=command.id, status="LATE_ACK", details={"ack": msg.status}))
        return "duplicate"
    config = db.get(DeviceConfig, command.config_id) if command.config_id else None
    if config and msg.status == "APPLIED" and msg.applied_config_version != config.version:
        db.add(CommandEvent(command_id=command.id, status="ACK_MISMATCH",
                            details={"reported": msg.applied_config_version, "expected": config.version}))
        return "rejected"
    command.acknowledged_at = now()
    command.error_reason = msg.reason_code
    set_status(db, device.site_id, command, msg.status, reason=msg.reason_code)
    if config:
        if msg.status == "APPLIED":
            for old in db.scalars(select(DeviceConfig).where(
                    DeviceConfig.device_id == device.id, DeviceConfig.status == "APPLIED")):
                old.status = "SUPERSEDED"
            config.status, config.acknowledged_at = "APPLIED", now()
            device.applied_config_version = max(device.applied_config_version or 0, config.version)
        else:
            config.status, config.error_reason = "FAILED", msg.reason_code or "REJECTED"
        emit(db, device.site_id, "config.updated", device.id, version=config.version, status=config.status)
    audit(db, device.site_id, None, f"DEVICE_ACK_{msg.status}", command, reason=msg.reason_code)
    return "accepted"


def expire_commands(db: Session):
    for command, site_id in db.execute(select(DeviceCommand, Device.site_id).join(Device).where(
            DeviceCommand.status.in_(LIVE_STATUSES), DeviceCommand.expires_at < now())
            .with_for_update(of=DeviceCommand, skip_locked=True)):
        command.error_reason = "NO_ACK"
        set_status(db, site_id, command, "EXPIRED", reason="NO_ACK")
        if command.config_id:
            config = db.get(DeviceConfig, command.config_id)
            if config.status == "PENDING":
                config.status, config.error_reason = "FAILED", "NO_ACK"
                emit(db, site_id, "config.updated", command.device_id, version=config.version, status="FAILED")
