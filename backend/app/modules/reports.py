import csv
import io
from datetime import datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, text

from app.core import Admin, ApiError, Ctx, Viewer, row_dict
from app.db import SessionLocal
from app.models import Alert, AppUser, AuditLog, Device, Hotspot, Zone, now
from app.modules.alerts import URGENT_FIRST, recovered
from app.modules.gis import burning
from app.modules.inventory import device_dict
from app.modules.risk import latest_risk
from app.modules.telemetry import applied_settings, latest_readings

router = APIRouter(prefix="/sites/{site_id}")


@router.get("/overview")
def overview(ctx: Ctx = Viewer):
    db, sid = ctx.db, ctx.site.id
    rows = db.scalars(select(Device).where(Device.site_id == sid, Device.active).order_by(Device.device_code)).all()
    devices = [device_dict(ctx, d) for d in rows]
    configs = {d.id: applied_settings(db, d) for d in rows}
    limits = {r["channel_id"]: {"direction": r["direction"], "threshold": r["threshold"]}
              for c in configs.values() for r in c.get("sensor_rules", [])}
    readings = [{**r, "limit": limits.get(str(r["channel_id"]))} for r in latest_readings(db, sid, configs)]
    risks = latest_risk(db, sid)
    zones = []
    for zone in db.scalars(select(Zone).where(Zone.site_id == sid, Zone.active).order_by(Zone.code)):
        risk = risks.get(zone.id)
        zones.append({"id": zone.id, "code": zone.code, "name": zone.name,
                      "level": risk.level if risk else "UNKNOWN", "score": risk.score if risk else None,
                      "assessed_at": risk.assessed_at if risk else None,
                      "explanation": risk.explanation if risk else {"factors": [], "missing": []},
                      "readings": [r for r in readings if r["zone_id"] == zone.id]})
    # Satu kejadian api bisa membuka alert titik dan alert sensor; keterangan titik lebih lengkap.
    fires, others, counts, done = {}, [], {}, recovered(db, sid)
    for alert, spot in db.execute(select(Alert, Hotspot).outerjoin(Hotspot, Hotspot.id == Alert.hotspot_id).where(
            Alert.site_id == sid, Alert.status != "RESOLVED").order_by(*URGENT_FIRST)):
        if alert.id in done:
            continue
        counts[alert.severity] = counts.get(alert.severity, 0) + 1
        if burning(spot) if spot else alert.type == "FLAME_INDICATION":
            place = alert.hotspot_id or alert.device_id
            if place not in fires or alert.type == "HOTSPOT":
                fires[place] = alert
        else:
            others.append(alert)
    spots = dict(db.execute(select(Hotspot.verification_status, func.count()).where(
        Hotspot.site_id == sid).group_by(Hotspot.verification_status)).all())
    return {"site_id": sid, "data_mode": ctx.site.data_mode, "generated_at": now(), "zones": zones,
            "devices": devices, "alerts": {"active": counts, "fires": [row_dict(a) for a in fires.values()],
                                                     "recent": [row_dict(a) for a in others[:3]], "recovered": len(done)},
            "hotspots": spots,
            "last_telemetry_at": max((r["observed_at"] for r in readings if r["observed_at"]), default=None)}


COLUMNS = ["observed_at_utc", "received_at_utc", "site", "data_mode", "zone", "device", "sensor", "sensor_model",
           "metric", "value", "unit", "quality", "raw_value", "calibration_version", "time_quality"]


def safe_cell(value):
    """Cegah nama yang diawali tanda rumus dieksekusi oleh aplikasi spreadsheet."""
    return "'" + value if isinstance(value, str) and value[:1] in "=+-@\t\r" and value else value


@router.get("/reports/readings.csv")
def readings_csv(from_: datetime = Query(alias="from"), to: datetime = Query(), zone_id: UUID | None = None,
                 ctx: Ctx = Viewer):
    if from_.tzinfo is None or to.tzinfo is None or from_ >= to or to - from_ > timedelta(days=31):
        raise ApiError(422, "INVALID_RANGE", "Rentang waktu maksimal 31 hari dan harus memiliki zona waktu")
    if zone_id:
        ctx.get(Zone, zone_id, "Zona")
    query = text("""
        SELECT r.observed_at, p.received_at, st.code, st.data_mode, z.code, d.device_code, s.sensor_code, s.model,
               c.metric, coalesce(r.value_num::text, r.value_bool::text), c.unit, r.quality, r.raw_value,
               r.calibration_version, p.raw_meta->>'time_quality'
        FROM sensor_reading r JOIN telemetry_packet p ON p.id = r.packet_id
        JOIN sensor_channel c ON c.id = r.channel_id JOIN sensor s ON s.id = c.sensor_id
        JOIN device d ON d.id = s.device_id JOIN site st ON st.id = d.site_id LEFT JOIN zone z ON z.id = d.zone_id
        WHERE d.site_id = :site AND r.observed_at >= :start AND r.observed_at < :end
          AND (CAST(:zone AS uuid) IS NULL OR d.zone_id = :zone)
        ORDER BY r.observed_at, d.device_code, s.sensor_code
    """)
    params = {"site": ctx.site.id, "start": from_, "end": to, "zone": zone_id}

    def stream():
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(COLUMNS)
        with SessionLocal() as db:
            for row in db.execute(query.execution_options(yield_per=2000), params):
                writer.writerow([v.isoformat() if isinstance(v, datetime) else safe_cell(v) for v in row])
                if buffer.tell() > 65536:
                    yield buffer.getvalue()
                    buffer.seek(0)
                    buffer.truncate()
        yield buffer.getvalue()

    name = f"firepeat_{ctx.site.code}_{ctx.site.data_mode.lower()}_{from_:%Y%m%d}_{to:%Y%m%d}.csv"
    return StreamingResponse(stream(), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/audit")
def audit_log(before: datetime | None = None, ctx: Ctx = Admin):
    query = select(AuditLog, AppUser.display_name).outerjoin(AppUser).where(AuditLog.site_id == ctx.site.id)
    if before:
        query = query.where(AuditLog.created_at < before)
    items = [{**row_dict(a), "actor": name or "Sistem"}
             for a, name in ctx.db.execute(query.order_by(AuditLog.created_at.desc()).limit(20))]
    return {"items": items, "next_cursor": items[-1]["created_at"] if len(items) == 20 else None}
