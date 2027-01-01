from datetime import datetime, timezone
from uuid import UUID, uuid4

from geoalchemy2 import Geography, Geometry
from sqlalchemy import (
    BigInteger, CheckConstraint, DateTime, ForeignKey, Index, String, UniqueConstraint, text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def now() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    type_annotation_map = {datetime: DateTime(timezone=True), dict: JSONB, list: JSONB}


def pk():
    return mapped_column(primary_key=True, default=uuid4)


def fk(target: str, **kw):
    return mapped_column(ForeignKey(target), **kw)


def one_of(column: str, *values: str):
    listed = ",".join(f"'{v}'" for v in values)
    return CheckConstraint(f"{column} IN ({listed})", name=f"ck_{column}")


Point = Geography("POINT", srid=4326)


class Site(Base):
    __tablename__ = "site"
    id: Mapped[UUID] = pk()
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str]
    data_mode: Mapped[str]
    timezone: Mapped[str] = mapped_column(default="Asia/Jakarta")
    active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(default=now)
    __table_args__ = (one_of("data_mode", "LIVE", "SIMULATION"),)


class AppUser(Base):
    __tablename__ = "app_user"
    id: Mapped[UUID] = pk()
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    display_name: Mapped[str]
    active: Mapped[bool] = mapped_column(default=True)
    created_at: Mapped[datetime] = mapped_column(default=now)


class UserSession(Base):
    __tablename__ = "user_session"
    token_hash: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[UUID] = fk("app_user.id")
    expires_at: Mapped[datetime]


class UserSiteRole(Base):
    __tablename__ = "user_site_role"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("app_user.id"), primary_key=True)
    site_id: Mapped[UUID] = mapped_column(ForeignKey("site.id"), primary_key=True)
    role: Mapped[str]
    __table_args__ = (one_of("role", "VIEWER", "OPERATOR", "ADMIN"),)


class Zone(Base):
    __tablename__ = "zone"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    code: Mapped[str]
    name: Mapped[str]
    boundary: Mapped[object] = mapped_column(Geometry("MULTIPOLYGON", srid=4326))
    source: Mapped[str]
    source_date: Mapped[datetime | None]
    active: Mapped[bool] = mapped_column(default=True)
    __table_args__ = (UniqueConstraint("site_id", "code"),
                      CheckConstraint("ST_IsValid(boundary)", name="ck_zone_valid"))


class MonitoringPost(Base):
    __tablename__ = "monitoring_post"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    code: Mapped[str]
    name: Mapped[str]
    location: Mapped[object] = mapped_column(Point)
    description: Mapped[str] = mapped_column(default="")
    active: Mapped[bool] = mapped_column(default=True)
    __table_args__ = (UniqueConstraint("site_id", "code"),)


class Device(Base):
    __tablename__ = "device"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    zone_id: Mapped[UUID | None] = fk("zone.id")
    post_id: Mapped[UUID | None] = fk("monitoring_post.id")
    device_code: Mapped[str]
    name: Mapped[str]
    kind: Mapped[str] = mapped_column(default="NODE")
    location: Mapped[object | None] = mapped_column(Point, nullable=True)
    firmware_version: Mapped[str | None]
    capabilities: Mapped[dict] = mapped_column(default=dict)
    last_seen_at: Mapped[datetime | None]
    rssi_dbm: Mapped[int | None]
    applied_config_version: Mapped[int | None]
    active: Mapped[bool] = mapped_column(default=True)
    sensors: Mapped[list["Sensor"]] = relationship(order_by="Sensor.sensor_code")
    actuators: Mapped[list["Actuator"]] = relationship(order_by="Actuator.actuator_code")
    __table_args__ = (UniqueConstraint("site_id", "device_code"), one_of("kind", "NODE", "GATEWAY"))


class Sensor(Base):
    __tablename__ = "sensor"
    id: Mapped[UUID] = pk()
    device_id: Mapped[UUID] = fk("device.id")
    sensor_code: Mapped[str]
    model: Mapped[str]
    label: Mapped[str]
    active: Mapped[bool] = mapped_column(default=True)
    channels: Mapped[list["SensorChannel"]] = relationship(order_by="SensorChannel.channel_code")
    __table_args__ = (UniqueConstraint("device_id", "sensor_code"),
                      one_of("model", "MQ2", "DHT22", "FLAME", "SOIL_MOISTURE"))


class SensorChannel(Base):
    __tablename__ = "sensor_channel"
    id: Mapped[UUID] = pk()
    sensor_id: Mapped[UUID] = fk("sensor.id")
    channel_code: Mapped[str]
    metric: Mapped[str]
    unit: Mapped[str]
    value_type: Mapped[str]
    calibration: Mapped[dict] = mapped_column(default=dict)
    active: Mapped[bool] = mapped_column(default=True)
    __table_args__ = (UniqueConstraint("sensor_id", "channel_code"),
                      one_of("value_type", "NUMERIC", "BOOLEAN"))


class DeviceConfig(Base):
    __tablename__ = "device_config"
    id: Mapped[UUID] = pk()
    device_id: Mapped[UUID] = fk("device.id")
    version: Mapped[int]
    base_version: Mapped[int]
    settings: Mapped[dict]
    status: Mapped[str] = mapped_column(default="DRAFT")
    created_by: Mapped[UUID | None] = fk("app_user.id")
    created_at: Mapped[datetime] = mapped_column(default=now)
    acknowledged_at: Mapped[datetime | None]
    error_reason: Mapped[str | None]
    __table_args__ = (UniqueConstraint("device_id", "version"),
                      one_of("status", "DRAFT", "PENDING", "APPLIED", "FAILED", "SUPERSEDED"))


class Actuator(Base):
    __tablename__ = "actuator"
    id: Mapped[UUID] = pk()
    device_id: Mapped[UUID] = fk("device.id")
    actuator_code: Mapped[str]
    kind: Mapped[str]
    runtime_mode: Mapped[str] = mapped_column(default="OFF")
    reported_state: Mapped[str] = mapped_column(default="UNKNOWN")
    reported_details: Mapped[dict] = mapped_column(default=dict)
    reported_at: Mapped[datetime | None]
    active: Mapped[bool] = mapped_column(default=True)
    __table_args__ = (UniqueConstraint("device_id", "actuator_code"), one_of("kind", "PUMP", "LCD"),
                      one_of("runtime_mode", "OFF", "MANUAL", "AUTO", "CUSTOM"),
                      one_of("reported_state", "ON", "OFF", "FAULT", "UNKNOWN", "ACTIVE"))


class AccessPoint(Base):
    __tablename__ = "access_point"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    zone_id: Mapped[UUID | None] = fk("zone.id")
    name: Mapped[str]
    location: Mapped[object] = mapped_column(Point)
    verification_status: Mapped[str] = mapped_column(default="UNVERIFIED")
    verified_by: Mapped[UUID | None] = fk("app_user.id")
    verified_at: Mapped[datetime | None]
    expires_at: Mapped[datetime | None]
    note: Mapped[str] = mapped_column(default="")
    __table_args__ = (
        one_of("verification_status", "UNVERIFIED", "VERIFIED", "BLOCKED"),
        CheckConstraint(
            "verification_status <> 'VERIFIED' OR "
            "(verified_by IS NOT NULL AND verified_at IS NOT NULL AND expires_at IS NOT NULL)",
            name="ck_verified_complete"),
    )


class TelemetryPacket(Base):
    __tablename__ = "telemetry_packet"
    id: Mapped[UUID] = pk()
    device_id: Mapped[UUID] = fk("device.id")
    message_id: Mapped[str] = mapped_column(String(80))
    observed_at: Mapped[datetime]
    received_at: Mapped[datetime] = mapped_column(default=now)
    raw_meta: Mapped[dict]
    __table_args__ = (UniqueConstraint("device_id", "message_id"),
                      Index("ix_packet_device_time", "device_id", text("observed_at DESC")))


class SensorReading(Base):
    __tablename__ = "sensor_reading"
    id: Mapped[UUID] = pk()
    packet_id: Mapped[UUID] = fk("telemetry_packet.id")
    channel_id: Mapped[UUID] = fk("sensor_channel.id")
    value_num: Mapped[float | None]
    value_bool: Mapped[bool | None]
    raw_value: Mapped[float | None]
    quality: Mapped[str]
    observed_at: Mapped[datetime]
    calibration_version: Mapped[int | None]
    __table_args__ = (
        UniqueConstraint("packet_id", "channel_id"),
        one_of("quality", "VALID", "WARMUP", "INVALID", "MISSING", "STALE"),
        CheckConstraint("quality <> 'VALID' OR num_nonnulls(value_num, value_bool) = 1",
                        name="ck_one_value"),
        Index("ix_reading_channel_time", "channel_id", text("observed_at DESC")),
    )


class Hotspot(Base):
    __tablename__ = "hotspot"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    zone_id: Mapped[UUID | None] = fk("zone.id")
    fingerprint: Mapped[str]
    source: Mapped[str]
    location: Mapped[object] = mapped_column(Point)
    observed_at: Mapped[datetime]
    ingested_at: Mapped[datetime] = mapped_column(default=now)
    confidence_raw: Mapped[str | None]
    frp_mw: Mapped[float | None]
    verification_status: Mapped[str] = mapped_column(default="UNVERIFIED")
    verification_note: Mapped[str | None]
    verified_by: Mapped[UUID | None] = fk("app_user.id")
    verified_at: Mapped[datetime | None]
    __table_args__ = (UniqueConstraint("site_id", "source", "fingerprint"),
                      one_of("source", "FIRMS_MODIS", "FIRMS_VIIRS", "FIXTURE"),
                      one_of("verification_status", "UNVERIFIED", "CONFIRMED", "DISMISSED"),
                      Index("ix_hotspot_site_time", "site_id", text("observed_at DESC")))


class ModelVersion(Base):
    __tablename__ = "model_version"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    version: Mapped[str]
    method: Mapped[str]
    dataset_ref: Mapped[str]
    feature_schema: Mapped[dict] = mapped_column(default=dict)
    metrics: Mapped[dict] = mapped_column(default=dict)
    artifact_uri: Mapped[str | None]
    status: Mapped[str]
    created_at: Mapped[datetime] = mapped_column(default=now)
    __table_args__ = (UniqueConstraint("site_id", "version"),
                      one_of("status", "EXPERIMENTAL", "VALIDATED", "RETIRED"))


class RiskAssessment(Base):
    __tablename__ = "risk_assessment"
    id: Mapped[UUID] = pk()
    zone_id: Mapped[UUID] = fk("zone.id")
    model_version_id: Mapped[UUID | None] = fk("model_version.id")
    method: Mapped[str]
    rule_version: Mapped[str | None]
    score: Mapped[float | None]
    level: Mapped[str]
    assessed_at: Mapped[datetime] = mapped_column(default=now)
    horizon_minutes: Mapped[int | None]
    explanation: Mapped[dict]
    __table_args__ = (
        one_of("level", "LOW", "MODERATE", "HIGH", "CRITICAL", "UNKNOWN"),
        CheckConstraint("(method = 'BASELINE' AND rule_version IS NOT NULL) OR "
                        "(method = 'ML' AND model_version_id IS NOT NULL AND horizon_minutes > 0)",
                        name="ck_method"),
        CheckConstraint("(level = 'UNKNOWN') = (score IS NULL)", name="ck_unknown_score"),
        Index("ix_risk_zone_time", "zone_id", text("assessed_at DESC")),
    )


class Alert(Base):
    __tablename__ = "alert"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    device_id: Mapped[UUID | None] = fk("device.id")
    hotspot_id: Mapped[UUID | None] = fk("hotspot.id")
    risk_assessment_id: Mapped[UUID | None] = fk("risk_assessment.id")
    type: Mapped[str]
    severity: Mapped[str]
    status: Mapped[str] = mapped_column(default="OPEN")
    dedup_key: Mapped[str]
    description: Mapped[str]
    opened_at: Mapped[datetime] = mapped_column(default=now)
    resolved_at: Mapped[datetime | None]
    __table_args__ = (
        one_of("type", "SENSOR_THRESHOLD", "FLAME_INDICATION", "HOTSPOT", "RISK", "DEVICE_OFFLINE", "PUMP_FAULT"),
        one_of("severity", "INFO", "WARNING", "HIGH", "CRITICAL"),
        one_of("status", "OPEN", "ACKNOWLEDGED", "RESOLVED"),
        Index("ix_alert_site_status", "site_id", "status", text("opened_at DESC")),
        Index("uq_alert_active", "site_id", "dedup_key", unique=True,
              postgresql_where=text("status IN ('OPEN','ACKNOWLEDGED')")),
    )


class AlertEvent(Base):
    __tablename__ = "alert_event"
    id: Mapped[UUID] = pk()
    alert_id: Mapped[UUID] = mapped_column(ForeignKey("alert.id"), index=True)
    actor_id: Mapped[UUID | None] = fk("app_user.id")
    event_type: Mapped[str]
    note: Mapped[str] = mapped_column(default="")
    created_at: Mapped[datetime] = mapped_column(default=now)


class RoutePlan(Base):
    __tablename__ = "route_plan"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID] = fk("site.id")
    hotspot_id: Mapped[UUID] = fk("hotspot.id")
    post_id: Mapped[UUID] = fk("monitoring_post.id")
    access_point_id: Mapped[UUID | None] = fk("access_point.id")
    requested_by: Mapped[UUID | None] = fk("app_user.id")
    straight_distance_m: Mapped[float]
    route_distance_m: Mapped[float | None]
    duration_s: Mapped[float | None]
    route_geometry: Mapped[object | None] = mapped_column(Geometry("LINESTRING", srid=4326), nullable=True)
    access_to_hotspot_m: Mapped[float | None]
    provider: Mapped[str | None]
    profile: Mapped[str] = mapped_column(default="driving")
    status: Mapped[str]
    error_reason: Mapped[str | None]
    access_verified_at: Mapped[datetime | None]
    calculated_at: Mapped[datetime] = mapped_column(default=now)
    expires_at: Mapped[datetime]
    __table_args__ = (
        one_of("status", "ROAD_ROUTE_OK", "NO_ACCESS", "NO_ROUTE", "PROVIDER_ERROR", "EXPIRED"),
        CheckConstraint("status <> 'ROAD_ROUTE_OK' OR num_nulls(route_distance_m, duration_s, "
                        "route_geometry, access_verified_at) = 0", name="ck_route_complete"),
    )


class DeviceCommand(Base):
    __tablename__ = "device_command"
    id: Mapped[UUID] = pk()
    device_id: Mapped[UUID] = fk("device.id")
    actuator_id: Mapped[UUID | None] = fk("actuator.id")
    config_id: Mapped[UUID | None] = fk("device_config.id")
    requested_by: Mapped[UUID | None] = fk("app_user.id")
    command_type: Mapped[str]
    payload: Mapped[dict] = mapped_column(default=dict)
    reason: Mapped[str] = mapped_column(default="")
    status: Mapped[str] = mapped_column(default="QUEUED")
    idempotency_key: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(default=now)
    sent_at: Mapped[datetime | None]
    expires_at: Mapped[datetime]
    acknowledged_at: Mapped[datetime | None]
    error_reason: Mapped[str | None]
    __table_args__ = (
        UniqueConstraint("device_id", "idempotency_key"),
        one_of("command_type", "APPLY_CONFIG", "PUMP_START", "PUMP_STOP", "PUMP_SET_MODE", "SIM_SCENARIO"),
        one_of("status", "QUEUED", "SENT", "APPLIED", "REJECTED", "EXPIRED", "FAILED"),
        CheckConstraint("command_type <> 'APPLY_CONFIG' OR config_id IS NOT NULL", name="ck_config_target"),
        CheckConstraint("command_type NOT LIKE 'PUMP_%' OR actuator_id IS NOT NULL", name="ck_pump_target"),
        Index("ix_command_device_time", "device_id", text("created_at DESC")),
        Index("ix_command_active", "status", postgresql_where=text("status IN ('QUEUED','SENT')")),
    )


class CommandEvent(Base):
    __tablename__ = "command_event"
    id: Mapped[UUID] = pk()
    command_id: Mapped[UUID] = mapped_column(ForeignKey("device_command.id"), index=True)
    status: Mapped[str]
    details: Mapped[dict] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(default=now)


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[UUID] = pk()
    site_id: Mapped[UUID | None] = fk("site.id")
    actor_id: Mapped[UUID | None] = fk("app_user.id")
    action: Mapped[str]
    entity_type: Mapped[str]
    entity_id: Mapped[UUID | None]
    details: Mapped[dict] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(default=now)
    __table_args__ = (Index("ix_audit_site_time", "site_id", text("created_at DESC")),)


class OutboxEvent(Base):
    __tablename__ = "outbox_event"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    site_id: Mapped[UUID] = fk("site.id")
    event_type: Mapped[str]
    resource_id: Mapped[str]
    payload: Mapped[dict] = mapped_column(default=dict)
    created_at: Mapped[datetime] = mapped_column(default=now, index=True)
