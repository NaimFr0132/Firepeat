from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter
from pydantic import BaseModel, Field
from shapely.geometry import MultiPolygon, shape
from shapely.errors import ShapelyError
from sqlalchemy import delete, select, update

from app.core import Admin, ApiError, Ctx, Viewer, point, row_dict
from app.models import (AccessPoint, Actuator, Alert, Device, DeviceCommand, DeviceConfig, Hotspot, MonitoringPost,
                        Sensor, SensorChannel, TelemetryPacket, Zone)
from app.modules.config import desired_version
from app.modules.telemetry import applied_settings, connection
from app.settings import settings

router = APIRouter(prefix="/sites/{site_id}")
Code = Field(pattern=r"^[a-z0-9][a-z0-9-]{1,38}$")  # aman untuk topik MQTT
CHANNELS = {
    "MQ2": [("index", "SMOKE_INDEX", "percent_relative", "NUMERIC")],
    "DHT22": [("temperature", "TEMPERATURE", "degC", "NUMERIC"),
              ("humidity", "AIR_HUMIDITY", "percent_rh", "NUMERIC")],
    "FLAME": [("detected", "FLAME_DETECTED", "bool", "BOOLEAN")],
    "SOIL_MOISTURE": [("index", "SOIL_MOISTURE_INDEX", "percent_relative", "NUMERIC")],
}


def taken(ctx: Ctx, query, label: str):
    if ctx.db.scalar(query):
        raise ApiError(409, "CODE_EXISTS", f"Kode {label} sudah dipakai")


def retire(row):
    """Hapus dari tampilan tetapi simpan barisnya untuk riwayat; kodenya dilepas agar bisa dipakai lagi."""
    row.active, row.code = False, f"{row.code}~{uuid4().hex[:8]}"


class ZoneIn(BaseModel):
    code: str = Code
    name: str = Field(min_length=2, max_length=80)
    boundary: dict
    source: str = Field(min_length=2, max_length=200)


class ActivePatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    active: bool | None = None


class PostIn(BaseModel):
    code: str = Code
    name: str = Field(min_length=2, max_length=80)
    longitude: float = Field(ge=-180, le=180)
    latitude: float = Field(ge=-90, le=90)
    description: str = Field(default="", max_length=500)


class DeviceIn(BaseModel):
    device_code: str = Code
    name: str = Field(min_length=2, max_length=80)
    zone_id: UUID | None = None
    longitude: float | None = Field(default=None, ge=-180, le=180)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    lcd_columns: Literal[16, 20] = 16
    lcd_rows: Literal[2, 4] = 2


class DevicePatch(ActivePatch):
    zone_id: UUID | None = None
    longitude: float | None = Field(default=None, ge=-180, le=180)
    latitude: float | None = Field(default=None, ge=-90, le=90)


class SensorIn(BaseModel):
    sensor_code: str = Code
    model: Literal["MQ2", "DHT22", "FLAME", "SOIL_MOISTURE"]
    label: str = Field(min_length=2, max_length=80)


class CalibrationIn(BaseModel):
    channel_id: UUID
    raw_low: float = Field(ge=0, le=4095)
    raw_high: float = Field(ge=0, le=4095)
    note: str = Field(min_length=3, max_length=300)


class SensorPatch(BaseModel):
    label: str | None = Field(default=None, min_length=2, max_length=80)
    active: bool | None = None
    calibration: CalibrationIn | None = None


class ActuatorIn(BaseModel):
    actuator_code: str = Code
    kind: Literal["PUMP", "LCD"]


def patch(row, body: BaseModel, *fields: str) -> dict:
    changed = {k: v for k, v in body.model_dump(include=set(fields), exclude_none=True).items()}
    for key, value in changed.items():
        setattr(row, key, value)
    return {k: str(v) for k, v in changed.items()}


@router.get("/zones")
def list_zones(ctx: Ctx = Viewer):
    rows = ctx.db.scalars(select(Zone).where(Zone.site_id == ctx.site.id, Zone.active).order_by(Zone.code))
    return {"items": [row_dict(z) for z in rows], "next_cursor": None}


@router.post("/zones", status_code=201)
def create_zone(body: ZoneIn, ctx: Ctx = Admin):
    try:
        geometry = shape(body.boundary)
        if geometry.geom_type == "Polygon":
            geometry = MultiPolygon([geometry])
        minx, miny, maxx, maxy = geometry.bounds
        ok = (geometry.geom_type == "MultiPolygon" and geometry.is_valid and geometry.area > 0
              and -180 <= minx and maxx <= 180 and -90 <= miny and maxy <= 90)
    except (ShapelyError, ValueError, TypeError, KeyError, IndexError, AttributeError):
        ok = False
    if not ok:
        raise ApiError(422, "INVALID_GEOMETRY", "Batas zona harus Polygon atau MultiPolygon GeoJSON WGS84 yang sah")
    taken(ctx, select(Zone.id).where(Zone.site_id == ctx.site.id, Zone.code == body.code), "zona")
    zone = Zone(site_id=ctx.site.id, code=body.code, name=body.name, source=body.source,
                boundary=f"SRID=4326;{geometry.wkt}")
    ctx.db.add(zone)
    ctx.audit("ZONE_CREATED", zone, code=zone.code)
    ctx.db.commit()
    ctx.db.refresh(zone)
    return row_dict(zone)


@router.patch("/zones/{zone_id}")
def update_zone(zone_id: UUID, body: ActivePatch, ctx: Ctx = Admin):
    zone = ctx.get(Zone, zone_id, "Zona")
    ctx.audit("ZONE_UPDATED", zone, **patch(zone, body, "name", "active"))
    ctx.db.commit()
    return row_dict(zone)


@router.delete("/zones/{zone_id}", status_code=204)
def delete_zone(zone_id: UUID, ctx: Ctx = Admin):
    zone = ctx.get(Zone, zone_id, "Zona")
    ctx.audit("ZONE_DELETED", zone, name=zone.name)
    retire(zone)
    for model in (Device, AccessPoint, Hotspot):
        ctx.db.execute(update(model).where(model.zone_id == zone.id).values(zone_id=None))
    ctx.emit("zone.deleted", zone.id)
    ctx.db.commit()


@router.get("/posts")
def list_posts(ctx: Ctx = Viewer):
    rows = ctx.db.scalars(select(MonitoringPost).where(
        MonitoringPost.site_id == ctx.site.id, MonitoringPost.active).order_by(MonitoringPost.code))
    return {"items": [row_dict(p) for p in rows], "next_cursor": None}


@router.post("/posts", status_code=201)
def create_post(body: PostIn, ctx: Ctx = Admin):
    taken(ctx, select(MonitoringPost.id).where(MonitoringPost.site_id == ctx.site.id,
                                               MonitoringPost.code == body.code), "pos")
    row = MonitoringPost(site_id=ctx.site.id, code=body.code, name=body.name, description=body.description,
                         location=point(body.longitude, body.latitude))
    ctx.db.add(row)
    ctx.audit("POST_CREATED", row, code=row.code)
    ctx.db.commit()
    ctx.db.refresh(row)
    return row_dict(row)


@router.patch("/posts/{post_id}")
def update_post(post_id: UUID, body: ActivePatch, ctx: Ctx = Admin):
    row = ctx.get(MonitoringPost, post_id, "Pos")
    ctx.audit("POST_UPDATED", row, **patch(row, body, "name", "active"))
    ctx.db.commit()
    return row_dict(row)


@router.delete("/posts/{post_id}", status_code=204)
def delete_post(post_id: UUID, ctx: Ctx = Admin):
    row = ctx.get(MonitoringPost, post_id, "Pos")
    ctx.audit("POST_DELETED", row, name=row.name)
    retire(row)
    ctx.emit("post.deleted", row.id)
    ctx.db.commit()


def device_dict(ctx: Ctx, d: Device) -> dict:
    conf = applied_settings(ctx.db, d)
    return {**row_dict(d), "connection": connection(d, conf),
            "desired_config_version": desired_version(ctx.db, d.id),
            "pump_max_seconds": settings.pump_max_seconds,
            "sensors": [{**row_dict(s), "channels": [row_dict(c) for c in s.channels]} for s in d.sensors],
            "actuators": [row_dict(a) for a in d.actuators]}


@router.get("/devices")
def list_devices(ctx: Ctx = Viewer):
    rows = ctx.db.scalars(select(Device).where(Device.site_id == ctx.site.id).order_by(Device.device_code))
    return {"items": [device_dict(ctx, d) for d in rows], "next_cursor": None}


@router.get("/devices/{device_id}")
def get_device(device_id: UUID, ctx: Ctx = Viewer):
    return device_dict(ctx, ctx.get(Device, device_id, "Perangkat"))


def location_of(body) -> str | None:
    if (body.longitude is None) != (body.latitude is None):
        raise ApiError(422, "INVALID_LOCATION", "Isi bujur dan lintang bersamaan")
    return None if body.longitude is None else point(body.longitude, body.latitude)


@router.post("/devices", status_code=201)
def create_device(body: DeviceIn, ctx: Ctx = Admin):
    if body.zone_id:
        ctx.get(Zone, body.zone_id, "Zona")
    taken(ctx, select(Device.id).where(Device.site_id == ctx.site.id,
                                       Device.device_code == body.device_code), "perangkat")
    row = Device(site_id=ctx.site.id, device_code=body.device_code, name=body.name, zone_id=body.zone_id,
                 location=location_of(body),
                 capabilities={"lcd": {"columns": body.lcd_columns, "rows": body.lcd_rows}})
    ctx.db.add(row)
    ctx.audit("DEVICE_CREATED", row, code=row.device_code)
    ctx.db.commit()
    ctx.db.refresh(row)
    return device_dict(ctx, row)


@router.patch("/devices/{device_id}")
def update_device(device_id: UUID, body: DevicePatch, ctx: Ctx = Admin):
    row = ctx.get(Device, device_id, "Perangkat")
    if body.zone_id:
        ctx.get(Zone, body.zone_id, "Zona")
    if location := location_of(body):
        row.location = location
    ctx.audit("DEVICE_UPDATED", row, **patch(row, body, "name", "active", "zone_id"), moved=bool(location))
    ctx.emit("device.status_changed", row.id)
    ctx.db.commit()
    ctx.db.refresh(row)
    return device_dict(ctx, row)


@router.delete("/devices/{device_id}", status_code=204)
def delete_device(device_id: UUID, ctx: Ctx = Admin):
    row = ctx.get(Device, device_id, "Perangkat")
    if any(ctx.db.scalar(select(m.id).where(m.device_id == row.id).limit(1))
           for m in (TelemetryPacket, DeviceCommand, Alert)):
        raise ApiError(409, "DEVICE_HAS_HISTORY",
                       "Node ini sudah punya riwayat data. Pakai Nonaktifkan node agar riwayatnya tetap tersimpan")
    ctx.audit("DEVICE_DELETED", row, name=row.name)
    sensors = select(Sensor.id).where(Sensor.device_id == row.id)
    ctx.db.execute(delete(SensorChannel).where(SensorChannel.sensor_id.in_(sensors)))
    for model in (Sensor, Actuator, DeviceConfig):
        ctx.db.execute(delete(model).where(model.device_id == row.id))
    ctx.db.execute(delete(Device).where(Device.id == row.id))
    ctx.emit("device.deleted", row.id)
    ctx.db.commit()


@router.get("/devices/{device_id}/sensors")
def list_sensors(device_id: UUID, ctx: Ctx = Viewer):
    return {"items": device_dict(ctx, ctx.get(Device, device_id, "Perangkat"))["sensors"], "next_cursor": None}


@router.post("/devices/{device_id}/sensors", status_code=201)
def create_sensor(device_id: UUID, body: SensorIn, ctx: Ctx = Admin):
    device = ctx.get(Device, device_id, "Perangkat")
    taken(ctx, select(Sensor.id).where(Sensor.device_id == device.id, Sensor.sensor_code == body.sensor_code),
          "sensor")
    row = Sensor(device_id=device.id, **body.model_dump())
    row.channels = [SensorChannel(channel_code=c, metric=m, unit=u, value_type=v)
                    for c, m, u, v in CHANNELS[body.model]]
    ctx.db.add(row)
    ctx.audit("SENSOR_CREATED", row, code=row.sensor_code, model=row.model)
    ctx.db.commit()
    return {**row_dict(row), "channels": [row_dict(c) for c in row.channels]}


@router.patch("/devices/{device_id}/sensors/{sensor_id}")
def update_sensor(device_id: UUID, sensor_id: UUID, body: SensorPatch, ctx: Ctx = Admin):
    device = ctx.get(Device, device_id, "Perangkat")
    row = ctx.db.get(Sensor, sensor_id)
    if not row or row.device_id != device.id:
        raise ApiError(404, "NOT_FOUND", "Sensor tidak ditemukan")
    details = patch(row, body, "label", "active")
    if cal := body.calibration:
        channel = next((c for c in row.channels if c.id == cal.channel_id), None)
        if not channel or channel.unit != "percent_relative":
            raise ApiError(422, "NOT_CALIBRATABLE", "Kanal ini tidak memakai kalibrasi ADC")
        if cal.raw_low == cal.raw_high:
            raise ApiError(422, "INVALID_CALIBRATION", "Dua titik acuan harus berbeda")
        version = channel.calibration.get("version", 0) + 1
        channel.calibration = {"version": version, "raw_low": cal.raw_low, "raw_high": cal.raw_high,
                               "note": cal.note, "author": ctx.user.display_name}
        details["calibration_version"] = version
    ctx.audit("SENSOR_UPDATED", row, **details)
    ctx.db.commit()
    return {**row_dict(row), "channels": [row_dict(c) for c in row.channels]}


@router.get("/devices/{device_id}/actuators")
def list_actuators(device_id: UUID, ctx: Ctx = Viewer):
    return {"items": device_dict(ctx, ctx.get(Device, device_id, "Perangkat"))["actuators"], "next_cursor": None}


@router.post("/devices/{device_id}/actuators", status_code=201)
def create_actuator(device_id: UUID, body: ActuatorIn, ctx: Ctx = Admin):
    device = ctx.get(Device, device_id, "Perangkat")
    taken(ctx, select(Actuator.id).where(Actuator.device_id == device.id,
                                         Actuator.actuator_code == body.actuator_code), "aktuator")
    row = Actuator(device_id=device.id, runtime_mode="AUTO" if body.kind == "LCD" else "OFF", **body.model_dump())
    ctx.db.add(row)
    ctx.audit("ACTUATOR_CREATED", row, code=row.actuator_code)
    ctx.db.commit()
    return row_dict(row)
