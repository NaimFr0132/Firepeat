from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import case, select
from sqlalchemy.orm import Session

from app.core import ApiError, Ctx, Operator, Viewer, emit, row_dict
from app.models import Actuator, Alert, AlertEvent, AppUser, Device, Hotspot, now

router = APIRouter(prefix="/sites/{site_id}/alerts")
ACTIVE = ("OPEN", "ACKNOWLEDGED")
REOPEN_AFTER = timedelta(seconds=60)
SEVERITY = ("INFO", "WARNING", "HIGH", "CRITICAL")
# Alert aktif diurutkan dari yang paling gawat, riwayat selesai menurut waktu.
URGENT_FIRST = (case((Alert.status == "RESOLVED", -1), *[(Alert.severity == s, i) for i, s in enumerate(SEVERITY)],
                     else_=0).desc(), Alert.opened_at.desc())


def open_alert(db: Session, site_id: UUID, type_: str, severity: str, dedup_key: str, description: str, **refs):
    """Satu alert aktif per dedup_key. Kejadian yang masih berlangsung dibuka lagi 60 detik setelah ditutup."""
    latest = db.scalar(select(Alert).where(Alert.site_id == site_id, Alert.dedup_key == dedup_key)
                       .order_by(Alert.opened_at.desc()).limit(1).with_for_update())
    if latest and latest.status in ACTIVE:
        if SEVERITY.index(severity) > SEVERITY.index(latest.severity):
            db.add(AlertEvent(alert_id=latest.id, event_type="UPDATED",
                              note=f"Tingkat naik dari {latest.severity} ke {severity}"))
            latest.severity, latest.description = severity, description
            emit(db, site_id, "alert.updated", latest.id)
        return latest
    if latest and latest.resolved_at and now() - latest.resolved_at < REOPEN_AFTER:
        return latest
    alert = Alert(site_id=site_id, type=type_, severity=severity, dedup_key=dedup_key,
                  description=description, **refs)
    db.add(alert)
    db.flush()
    db.add(AlertEvent(alert_id=alert.id, event_type="OPENED", note=description))
    emit(db, site_id, "alert.updated", alert.id)
    return alert


def recovered(db: Session, site_id: UUID) -> set[UUID]:
    """Alert belum selesai yang pemicunya terbukti sudah normal. Ragu, misalnya data usang, dianggap masih berlangsung."""
    from app.modules.gis import burning  # modul ini mengimpor alerts, jadi baru dimuat saat dipakai
    from app.modules.risk import latest_risk
    from app.modules.telemetry import applied_settings, breaches, connection, latest_readings
    rows = db.execute(select(Alert, Hotspot).outerjoin(Hotspot, Hotspot.id == Alert.hotspot_id).where(
        Alert.site_id == site_id, Alert.status.in_(ACTIVE))).all()
    if not rows:
        return set()
    devices = {d.id: d for d in db.scalars(select(Device).where(Device.site_id == site_id))}
    configs = {id_: applied_settings(db, d) for id_, d in devices.items()}
    rules = {r["channel_id"]: r for c in configs.values() for r in c.get("sensor_rules", [])}
    readings = {str(r["channel_id"]): r for r in latest_readings(db, site_id, configs)}
    risks = {str(k): r.level for k, r in latest_risk(db, site_id).items()}
    pumps = {str(k): s for k, s in db.execute(select(Actuator.id, Actuator.reported_state).join(Device).where(
        Device.site_id == site_id))}

    def normal(channel: str) -> bool:
        reading, rule = readings.get(channel), rules.get(channel)
        return bool(reading and rule and reading["quality"] == "VALID" and not breaches(rule, reading["value"], relaxed=True))

    done = set()
    for alert, spot in rows:
        source = alert.dedup_key.split(":")[-1]
        device = devices.get(alert.device_id)
        if (alert.type == "RISK" and risks.get(source) in ("LOW", "MODERATE")
                or alert.type == "SENSOR_THRESHOLD" and normal(source)
                or alert.type == "DEVICE_OFFLINE" and device and connection(device, configs[device.id]) == "ONLINE"
                or alert.type == "PUMP_FAULT" and pumps.get(source) in ("ON", "OFF")
                or alert.type == "HOTSPOT" and spot and not burning(spot)
                # Sensor api yang diam tidak membuktikan api padam, kecuali titiknya memang sudah ditutup.
                or alert.type == "FLAME_INDICATION" and spot and not burning(spot) and normal(source)):
            done.add(alert.id)
    return done


class NoteIn(BaseModel):
    note: str = Field(default="", max_length=500)


class ResolveIn(BaseModel):
    note: str = Field(min_length=3, max_length=500)


@router.get("")
def list_alerts(status: str | None = None, severity: str | None = None, ctx: Ctx = Viewer):
    query = select(Alert).where(Alert.site_id == ctx.site.id)
    if status:
        query = query.where(Alert.status == status)
    if severity:
        query = query.where(Alert.severity == severity)
    # shortcut: 100 alert terbaru tanpa cursor, tambahkan pagination bila riwayatnya perlu ditelusuri
    rows = ctx.db.scalars(query.order_by(*URGENT_FIRST).limit(100)).all()
    events: dict[UUID, list] = {}
    for event, name in ctx.db.execute(
            select(AlertEvent, AppUser.display_name).outerjoin(AppUser, AppUser.id == AlertEvent.actor_id)
            .where(AlertEvent.alert_id.in_([r.id for r in rows])).order_by(AlertEvent.created_at)):
        events.setdefault(event.alert_id, []).append(
            {"event_type": event.event_type, "note": event.note, "created_at": event.created_at,
             "actor": name or "Sistem"})
    done = recovered(ctx.db, ctx.site.id)
    return {"items": [{**row_dict(r), "recovered": r.id in done, "events": events.get(r.id, [])} for r in rows], "next_cursor": None}


def transition(ctx: Ctx, alert_id: UUID, allowed: tuple[str, ...], target: str, note: str):
    alert = ctx.get(Alert, alert_id, "Alert")
    ctx.db.refresh(alert, with_for_update=True)
    if alert.status not in allowed:
        raise ApiError(409, "INVALID_TRANSITION", f"Alert sudah berstatus {alert.status}")
    alert.status = target
    if target == "RESOLVED":
        alert.resolved_at = now()
    ctx.db.add(AlertEvent(alert_id=alert.id, actor_id=ctx.user.id, event_type=target, note=note))
    ctx.audit(f"ALERT_{target}", alert, note=note)
    ctx.emit("alert.updated", alert.id)
    ctx.db.commit()
    return row_dict(alert)


@router.post("/{alert_id}/acknowledge")
def acknowledge(alert_id: UUID, body: NoteIn, ctx: Ctx = Operator):
    return transition(ctx, alert_id, ("OPEN",), "ACKNOWLEDGED", body.note)


@router.post("/{alert_id}/resolve")
def resolve(alert_id: UUID, body: ResolveIn, ctx: Ctx = Operator):
    result = transition(ctx, alert_id, ACTIVE, "RESOLVED", body.note)
    alert = ctx.db.get(Alert, alert_id)
    if alert.type == "HOTSPOT" and alert.device_id:
        from app.modules.commands import enqueue  # modul ini mengimpor alerts secara tidak langsung
        from app.modules.gis import end_fire
        from app.modules.telemetry import scenario_fire
        device = ctx.db.get(Device, alert.device_id)
        spot = scenario_fire(ctx.db, device)
        if spot and spot.id == alert.hotspot_id:  # titik skenario tidak boleh tertinggal sesudah kebakarannya selesai
            enqueue(ctx, device, f"resolve-{alert.id}", command_type="SIM_SCENARIO", reason="Kebakaran simulasi diselesaikan",
                    payload={"scenario": "normal"}, expires_at=now() + timedelta(seconds=15))
            end_fire(ctx.db, device)
            ctx.db.commit()
    return result
