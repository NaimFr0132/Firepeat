"""Skor risiko baseline berbasis aturan. Bukan machine learning dan ambangnya belum dikalibrasi."""
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from app.core import Ctx, Viewer, emit, row_dict
from app.models import Device, ModelVersion, RiskAssessment, Site, Zone, now
from app.modules.alerts import open_alert
from app.modules.telemetry import applied_settings, latest_readings

router = APIRouter(prefix="/sites/{site_id}")
RULE_VERSION = "baseline-0.1"
# metric: (nilai aman, nilai terburuk, bobot)
FACTORS = {
    "SOIL_MOISTURE_INDEX": (60, 15, 0.35),
    "SMOKE_INDEX": (10, 70, 0.25),
    "TEMPERATURE": (28, 42, 0.20),
    "AIR_HUMIDITY": (75, 35, 0.20),
}
LEVELS = ((75, "CRITICAL"), (50, "HIGH"), (25, "MODERATE"), (0, "LOW"))


def score_zone(readings: list[dict]) -> dict:
    """Memakai bacaan terburuk per metrik. Bila satu metrik tidak punya data valid, hasilnya UNKNOWN."""
    factors, missing = [], []
    for metric, (safe, worst, weight) in FACTORS.items():
        values = [r["value"] for r in readings if r["metric"] == metric and r["quality"] == "VALID"]
        if not values:
            missing.append(metric)
            continue
        value = max(values) if worst > safe else min(values)
        severity = min(max((value - safe) / (worst - safe), 0), 1)
        factors.append({"metric": metric, "value": round(value, 1), "severity": round(severity, 3),
                        "weight": weight, "points": round(severity * weight * 100, 1)})
    factors.sort(key=lambda f: -f["points"])
    explanation = {"factors": factors, "missing": missing}
    if missing:
        return {"score": None, "level": "UNKNOWN", "explanation": explanation}
    score = round(sum(f["severity"] * f["weight"] for f in factors) * 100, 1)
    return {"score": score, "level": next(name for floor, name in LEVELS if score >= floor),
            "explanation": explanation}


def latest_risk(db: Session, site_id: UUID) -> dict[UUID, RiskAssessment]:
    return {r.zone_id: r for r in db.scalars(
        select(RiskAssessment).join(Zone).where(Zone.site_id == site_id)
        .ext(distinct_on(RiskAssessment.zone_id)).order_by(RiskAssessment.zone_id, RiskAssessment.assessed_at.desc()))}


def evaluate_site(db: Session, site: Site):
    devices = db.scalars(select(Device).where(Device.site_id == site.id, Device.active)).all()
    readings = latest_readings(db, site.id, {d.id: applied_settings(db, d) for d in devices})
    previous = latest_risk(db, site.id)
    for zone in db.scalars(select(Zone).where(Zone.site_id == site.id, Zone.active)):
        result = score_zone([r for r in readings if r["zone_id"] == zone.id])
        last = previous.get(zone.id)
        if last and last.level == result["level"] and (now() - last.assessed_at).total_seconds() < 10:
            continue
        # Zona tanpa data cukup dicatat sekali, bukan setiap siklus.
        if last and last.level == result["level"] == "UNKNOWN" and last.explanation == result["explanation"]:
            continue
        row = RiskAssessment(zone_id=zone.id, method="BASELINE", rule_version=RULE_VERSION, **result)
        db.add(row)
        db.flush()
        emit(db, site.id, "risk.updated", zone.id, level=row.level)
        if row.level in ("HIGH", "CRITICAL"):
            open_alert(db, site.id, "RISK", row.level, f"risk:{zone.id}",
                       f"Skor risiko {zone.name} mencapai {row.score:.0f} dari 100.",
                       risk_assessment_id=row.id)


@router.get("/risk")
def risk(zone_id: UUID | None = None, ctx: Ctx = Viewer):
    current = latest_risk(ctx.db, ctx.site.id)
    zones = ctx.db.scalars(select(Zone).where(Zone.site_id == ctx.site.id, Zone.active).order_by(Zone.code))
    items = []
    for zone in zones:
        if zone_id and zone.id != zone_id:
            continue
        row = current.get(zone.id)
        trend = ctx.db.execute(select(RiskAssessment.assessed_at, RiskAssessment.score).where(
            RiskAssessment.zone_id == zone.id).order_by(RiskAssessment.assessed_at.desc()).limit(180)).all()
        items.append({"zone_id": zone.id, "zone_code": zone.code, "zone_name": zone.name,
                      "assessment": row_dict(row) if row else None,
                      "trend": [{"t": t, "score": s} for t, s in reversed(trend)]})
    return {"rule_version": RULE_VERSION, "method": "BASELINE", "items": items, "next_cursor": None,
            "factors": [{"metric": m, "safe": s, "worst": w, "weight": weight}
                        for m, (s, w, weight) in FACTORS.items()]}


@router.get("/models")
def models(ctx: Ctx = Viewer):
    rows = ctx.db.scalars(select(ModelVersion).where(ModelVersion.site_id == ctx.site.id))
    return {"items": [row_dict(r, "artifact_uri") for r in rows], "next_cursor": None}
