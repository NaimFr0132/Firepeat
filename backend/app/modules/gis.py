"""Layer peta, hotspot, titik akses, dan rencana rute."""
import csv
import hashlib
import heapq
import io
import json
import logging
import math
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter
from geoalchemy2 import Geography, Geometry
from pydantic import BaseModel, Field
from sqlalchemy import cast, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core import (Admin, ApiError, Ctx, Operator, Viewer, age_seconds, emit, geojson, point, row_dict)
from app.models import Alert, AlertEvent, AccessPoint, Device, Hotspot, MonitoringPost, RoutePlan, Site, Zone, now
from app.modules.alerts import ACTIVE, open_alert
from app.modules.risk import latest_risk
from app.modules.telemetry import applied_settings, connection, scenario_fire
from app.settings import settings

router = APIRouter(prefix="/sites/{site_id}")
log = logging.getLogger("firepeat.gis")
HOTSPOT_STALE_HOURS = 24
WATCH_M = 5000
ROUTE_TTL = timedelta(minutes=10)
Lon = Field(ge=-180, le=180)
Lat = Field(ge=-90, le=90)


# ---------- hotspot ----------

def hotspot_dict(h: Hotspot) -> dict:
    return {**row_dict(h), "stale": age_seconds(h.observed_at) > HOTSPOT_STALE_HOURS * 3600}


def burning(h: Hotspot) -> bool:
    return age_seconds(h.observed_at) <= HOTSPOT_STALE_HOURS * 3600 and h.verification_status != "DISMISSED"


def import_hotspots(db: Session, site: Site, rows: list[dict]) -> int:
    added = 0
    for row in rows:
        location = point(row["lon"], row["lat"])
        zone = db.scalar(select(Zone).where(Zone.site_id == site.id, Zone.active, func.ST_Covers(
            Zone.boundary, func.ST_GeomFromEWKT(location))).limit(1))
        at = cast(func.ST_GeomFromEWKT(location), Geography)
        distance = func.ST_Distance(Device.location, at)
        nearest = db.execute(select(Device.name, distance).where(
            Device.site_id == site.id, Device.active, Device.location.is_not(None),
            func.ST_DWithin(Device.location, at, WATCH_M)).order_by(distance).limit(1)).first()
        # Kotak permintaan FIRMS juga mencakup ruang di antara zona yang terpisah.
        if site.data_mode == "LIVE" and not zone and not nearest:
            continue
        new_id = db.scalar(insert(Hotspot).values(
            site_id=site.id, zone_id=zone.id if zone else None, fingerprint=row["fingerprint"], source=row["source"],
            location=location, observed_at=row["observed_at"], confidence_raw=row["confidence"],
            frp_mw=row["frp"]).on_conflict_do_nothing().returning(Hotspot.id))
        if new_id:
            added += 1
            emit(db, site.id, "hotspot.updated", new_id)
            if 0 <= (now() - row["observed_at"]).total_seconds() < HOTSPOT_STALE_HOURS * 3600:
                area = f"zona pantau 5 km {nearest[0]} ({nearest[1]:.0f} m dari alat)" if nearest else (zone.name if zone else "luar zona")
                open_alert(db, site.id, "HOTSPOT", "WARNING", f"hotspot:{new_id}",
                           f"Anomali termal di {area}. "
                           "Belum diverifikasi petugas.", hotspot_id=new_id)
    return added


def start_fire(db: Session, device: Device):
    """Skenario api: satu titik simulasi di zona virtual alat, sekitar 150 m dari jalan agar rute bisa dihitung."""
    if device.location is None or scenario_fire(db, device):
        return
    here = geojson(device.location)["coordinates"]
    roads = json.loads((Path(settings.demo_data_dir) / "basemap.geojson").read_text(encoding="utf8"))["features"]
    near = [c for f in roads if f["properties"]["kind"] == "road" for c in f["geometry"]["coordinates"]
            if 1000 < meters(here, c) < WATCH_M - 500]
    lon, lat = random.choice(near) if near else (here[0] + 0.015, here[1])
    lon, lat = round(lon + 0.001, 5), round(lat + 0.001, 5)
    spot = Hotspot(site_id=device.site_id, fingerprint=f"scenario:{device.id}:{now().isoformat()}", source="FIXTURE",
                   location=point(lon, lat), observed_at=now())
    db.add(spot)
    db.flush()
    away = f"{meters(here, (lon, lat)) / 1000:.1f}".replace(".", ",")
    open_alert(db, device.site_id, "HOTSPOT", "CRITICAL", f"hotspot:{spot.id}",
               f"Titik api simulasi {away} km dari {device.name}, di dalam zona virtual 5 km.",
               hotspot_id=spot.id, device_id=device.id)
    emit(db, device.site_id, "hotspot.updated", spot.id)


def end_fire(db: Session, device: Device):
    spot = scenario_fire(db, device)
    if not spot:
        return
    spot.verification_status, spot.verification_note = "DISMISSED", "Skenario selesai"
    spot.verified_at = now()
    for alert in db.scalars(select(Alert).where(Alert.hotspot_id == spot.id, Alert.type == "HOTSPOT",
                                                Alert.status.in_(ACTIVE))):
        alert.status, alert.resolved_at = "RESOLVED", now()
        db.add(AlertEvent(alert_id=alert.id, event_type="RESOLVED", note="Skenario selesai"))
        emit(db, device.site_id, "alert.updated", alert.id)
    emit(db, device.site_id, "hotspot.updated", spot.id)


def parse_firms(text: str, source: str) -> list[dict]:
    """CSV FIRMS area API. Baris tanpa koordinat atau waktu yang sah dilewati."""
    reader = csv.DictReader(io.StringIO(text))
    if "latitude" not in (reader.fieldnames or []):
        raise ValueError("format CSV FIRMS tidak dikenali")
    rows = []
    for r in reader:
        try:
            observed = datetime.strptime(f"{r['acq_date']} {r['acq_time'].zfill(4)}", "%Y-%m-%d %H%M")
            lat, lon, frp = float(r["latitude"]), float(r["longitude"]), float(r["frp"] or 0)
        except (ValueError, KeyError):
            continue
        key = f"{r.get('satellite')}|{r['acq_date']}|{r['acq_time']}|{lat:.4f}|{lon:.4f}"
        rows.append({"lat": lat, "lon": lon, "frp": frp, "confidence": r.get("confidence"), "source": source,
                     "observed_at": observed.replace(tzinfo=timezone.utc),
                     "fingerprint": hashlib.sha1(key.encode()).hexdigest()})
    return rows


def fixture_hotspots() -> list[dict]:
    data = json.loads((Path(settings.demo_data_dir) / "hotspots_fixture.geojson").read_text(encoding="utf8"))
    return [{"lon": f["geometry"]["coordinates"][0], "lat": f["geometry"]["coordinates"][1],
             "fingerprint": f["properties"]["id"], "source": "FIXTURE",
             "confidence": f["properties"]["confidence"], "frp": f["properties"]["frp_mw"],
             "observed_at": now() - timedelta(hours=f["properties"]["hours_ago"])} for f in data["features"]]


def sync_site(db: Session, site: Site) -> dict:
    if site.data_mode == "SIMULATION":
        rows = fixture_hotspots()
        shown = db.scalar(select(Hotspot.id).where(
            Hotspot.site_id == site.id, Hotspot.source == "FIXTURE", ~Hotspot.fingerprint.startswith("scenario:"),
            Hotspot.verification_status != "DISMISSED").limit(1))
        if shown:
            return {"received": len(rows), "added": 0}
        # Contoh lama sudah selesai dan tetap tercatat, jadi muatan ulang memakai penanda baru.
        for row in rows:
            row["fingerprint"] += f":{now().isoformat()}"
    else:
        if not settings.firms_map_key:
            raise ApiError(503, "FIRMS_NOT_CONFIGURED", "Kunci NASA FIRMS belum diatur di server")
        # Cadangan 50 m untuk hampiran poligon buffer, seleksi akhir tetap ST_DWithin 5 km.
        areas = select(Zone.boundary.label("shape")).where(Zone.site_id == site.id, Zone.active).union_all(
            select(cast(func.ST_Buffer(Device.location, WATCH_M + 50), Geometry)).where(
                Device.site_id == site.id, Device.active, Device.location.is_not(None))).subquery()
        box = db.scalar(select(func.ST_Extent(areas.c.shape)))
        if not box:
            raise ApiError(409, "NO_ZONES", "Tambahkan zona atau lokasi perangkat sebelum mengambil data hotspot")
        area = box[4:-1].replace(" ", ",")
        try:
            response = httpx.get(f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{settings.firms_map_key}"
                                 f"/VIIRS_SNPP_NRT/{area}/2", timeout=20)
            response.raise_for_status()
            rows = parse_firms(response.text, "FIRMS_VIIRS")
        except (httpx.HTTPError, ValueError) as error:
            log.warning("FIRMS gagal: %s", type(error).__name__)  # URL memuat kunci, jangan dicatat
            raise ApiError(503, "FIRMS_UNAVAILABLE",
                           "Layanan NASA FIRMS tidak merespons. Data terakhir tetap ditampilkan") from None
    return {"received": len(rows), "added": import_hotspots(db, site, rows)}


@router.post("/gis/hotspots/sync")
def sync_hotspots(ctx: Ctx = Admin):
    result = sync_site(ctx.db, ctx.site)
    ctx.audit("HOTSPOT_SYNC", ctx.site, **result)
    ctx.db.commit()
    return result


class HotspotReview(BaseModel):
    status: Literal["UNVERIFIED", "CONFIRMED", "DISMISSED"]
    note: str = Field(min_length=3, max_length=500)


@router.get("/hotspots/{hotspot_id}")
def get_hotspot(hotspot_id: UUID, ctx: Ctx = Viewer):
    return hotspot_dict(ctx.get(Hotspot, hotspot_id, "Hotspot"))


@router.patch("/hotspots/{hotspot_id}/verification")
def review_hotspot(hotspot_id: UUID, body: HotspotReview, ctx: Ctx = Operator):
    spot = ctx.get(Hotspot, hotspot_id, "Hotspot")
    ctx.audit("HOTSPOT_REVIEWED", spot, before=spot.verification_status, after=body.status, note=body.note)
    spot.verification_status, spot.verification_note = body.status, body.note
    spot.verified_by, spot.verified_at = ctx.user.id, now()
    ctx.emit("hotspot.updated", spot.id)
    ctx.db.commit()
    return hotspot_dict(spot)


# ---------- layer ----------

def feature(geometry, **properties):
    return {"type": "Feature", "geometry": geometry, "properties": properties}


def collection(features):
    return {"type": "FeatureCollection", "features": list(features)}


def access_dict(a: AccessPoint) -> dict:
    expired = a.verification_status == "VERIFIED" and a.expires_at <= now()
    return {**row_dict(a), "usable": a.verification_status == "VERIFIED" and not expired, "expired": expired}


@router.get("/gis/layers")
def layers(ctx: Ctx = Viewer):
    # shortcut: seluruh layer dikirim sekaligus, tambahkan filter bbox bila fitur sudah ribuan
    db, sid = ctx.db, ctx.site.id
    risks = latest_risk(db, sid)
    basemap = collection([])
    if ctx.site.data_mode == "SIMULATION":
        basemap = json.loads((Path(settings.demo_data_dir) / "basemap.geojson").read_text(encoding="utf8"))
    zones = db.scalars(select(Zone).where(Zone.site_id == sid, Zone.active).order_by(Zone.code))
    posts = db.scalars(select(MonitoringPost).where(MonitoringPost.site_id == sid, MonitoringPost.active))
    devices = db.scalars(select(Device).where(Device.site_id == sid, Device.active, Device.location.is_not(None)))
    # Titik simulasi yang sudah selesai tetap tercatat, tetapi tidak digambar lagi.
    ended = (Hotspot.source == "FIXTURE") & (Hotspot.verification_status == "DISMISSED")
    spots = db.scalars(select(Hotspot).where(Hotspot.site_id == sid, ~ended)
                       .order_by(Hotspot.observed_at.desc()).limit(1000))
    access = db.scalars(select(AccessPoint).where(AccessPoint.site_id == sid).order_by(AccessPoint.name))

    alerts = db.scalars(select(Alert).where(Alert.site_id == sid, Alert.status.in_(ACTIVE))).all()
    alerted = {a.hotspot_id for a in alerts if a.hotspot_id}
    # Tanpa titik terpisah, lokasi api yang diketahui adalah sekitar alat yang melapor.
    flames = {a.device_id for a in alerts if a.type == "FLAME_INDICATION" and not a.hotspot_id}

    def fire(h: Hotspot) -> dict:
        return {**hotspot_dict(h), "active": h.id in alerted and burning(h)}

    def flat(d: dict, key: str):
        geometry = d.pop(key)
        return feature(geometry, **d)

    return {
        "data_mode": ctx.site.data_mode, "generated_at": now(), "basemap": basemap,
        "zones": collection(flat({**row_dict(z), "level": risks[z.id].level if z.id in risks else "UNKNOWN",
                                  "score": risks[z.id].score if z.id in risks else None}, "boundary")
                            for z in zones),
        "posts": collection(flat(row_dict(p), "location") for p in posts),
        "devices": collection(feature(geojson(d.location), id=d.id, name=d.name, device_code=d.device_code,
                                      connection=connection(d, applied_settings(db, d)),
                                      last_seen_at=d.last_seen_at, flame=d.id in flames) for d in devices),
        "hotspots": collection(flat(fire(h), "location") for h in spots),
        "access_points": collection(flat(access_dict(a), "location") for a in access),
    }


# ---------- titik akses ----------

class AccessIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    longitude: float = Lon
    latitude: float = Lat
    zone_id: UUID | None = None
    note: str = Field(default="", max_length=500)


class AccessPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    longitude: float | None = Lon
    latitude: float | None = Lat


class VerifyIn(BaseModel):
    status: Literal["UNVERIFIED", "VERIFIED", "BLOCKED"]
    note: str = Field(min_length=3, max_length=500)
    valid_days: int = Field(default=7, ge=1, le=30)


@router.get("/access-points")
def list_access(ctx: Ctx = Viewer):
    rows = ctx.db.scalars(select(AccessPoint).where(AccessPoint.site_id == ctx.site.id).order_by(AccessPoint.name))
    return {"items": [access_dict(a) for a in rows], "next_cursor": None}


@router.post("/access-points", status_code=201)
def create_access(body: AccessIn, ctx: Ctx = Admin):
    if body.zone_id:
        ctx.get(Zone, body.zone_id, "Zona")
    row = AccessPoint(site_id=ctx.site.id, zone_id=body.zone_id, name=body.name, note=body.note,
                      location=point(body.longitude, body.latitude))
    ctx.db.add(row)
    ctx.audit("ACCESS_CREATED", row, name=row.name)
    ctx.db.commit()
    ctx.db.refresh(row)
    return access_dict(row)


@router.patch("/access-points/{access_id}")
def update_access(access_id: UUID, body: AccessPatch, ctx: Ctx = Admin):
    row = ctx.get(AccessPoint, access_id, "Titik akses")
    if (body.longitude is None) != (body.latitude is None):
        raise ApiError(422, "INVALID_LOCATION", "Isi bujur dan lintang bersamaan")
    if body.name:
        row.name = body.name
    if body.longitude is not None:
        row.location = point(body.longitude, body.latitude)
        # Lokasi berubah berarti hasil pemeriksaan lama tidak berlaku.
        row.verification_status, row.verified_by, row.verified_at, row.expires_at = "UNVERIFIED", None, None, None
    ctx.audit("ACCESS_UPDATED", row, moved=body.longitude is not None)
    ctx.emit("route.updated", row.id)
    ctx.db.commit()
    ctx.db.refresh(row)
    return access_dict(row)


@router.delete("/access-points/{access_id}", status_code=204)
def delete_access(access_id: UUID, ctx: Ctx = Admin):
    row = ctx.get(AccessPoint, access_id, "Titik akses")
    ctx.audit("ACCESS_DELETED", row, name=row.name)
    # Rute lama tetap tercatat, tetapi langsung kedaluwarsa karena tujuannya sudah tidak ada.
    ctx.db.execute(update(RoutePlan).where(RoutePlan.access_point_id == row.id)
                   .values(access_point_id=None, expires_at=now()))
    ctx.db.delete(row)
    ctx.emit("route.updated", row.id)
    ctx.db.commit()


@router.post("/access-points/{access_id}/verify")
def verify_access(access_id: UUID, body: VerifyIn, ctx: Ctx = Operator):
    row = ctx.get(AccessPoint, access_id, "Titik akses")
    before = row.verification_status
    row.verification_status, row.note = body.status, body.note
    row.verified_by, row.verified_at = ctx.user.id, now()
    row.expires_at = now() + timedelta(days=body.valid_days) if body.status == "VERIFIED" else None
    ctx.audit("ACCESS_VERIFICATION", row, before=before, after=body.status, note=body.note)
    ctx.emit("route.updated", row.id)
    ctx.db.commit()
    return access_dict(row)


# ---------- rute ----------

class RouteIn(BaseModel):
    hotspot_id: UUID
    post_id: UUID
    access_point_id: UUID | None = None
    profile: Literal["driving"] = "driving"


class NoRoute(Exception):
    pass


class ProviderError(Exception):
    pass


def meters(a, b) -> float:
    lat = math.radians((a[1] + b[1]) / 2)
    return math.hypot((a[0] - b[0]) * 111_320 * math.cos(lat), (a[1] - b[1]) * 110_574)


def fixture_route(start, end, roads: list[dict]) -> tuple[list, float, float]:
    """Dijkstra di atas jaringan jalan contoh. Titik yang jauh dari jalan menghasilkan NoRoute."""
    graph: dict[tuple, list] = {}
    for road in roads:
        line = [tuple(c) for c in road["geometry"]["coordinates"]]
        speed = road["properties"]["speed_kmh"] / 3.6
        for a, b in zip(line, line[1:]):
            d = meters(a, b)
            graph.setdefault(a, []).append((b, d, d / speed))
            graph.setdefault(b, []).append((a, d, d / speed))
    if not graph:
        raise NoRoute("Tidak ada data jalan")
    source, target = (min(graph, key=lambda n: meters(n, p)) for p in (start, end))
    if max(meters(source, start), meters(target, end)) > 400:
        raise NoRoute("Titik terlalu jauh dari jaringan jalan")
    queue, seen = [(0.0, 0.0, source, None)], {}
    while queue:
        duration, distance, node, parent = heapq.heappop(queue)
        if node in seen:
            continue
        seen[node] = parent
        if node == target:
            path = [node]
            while (node := seen[node]) is not None:
                path.append(node)
            if len(path) < 2:
                raise NoRoute("Pos dan titik akses berada di simpul jalan yang sama")
            return [list(c) for c in reversed(path)], distance, duration
        for neighbor, d, t in graph[node]:
            if neighbor not in seen:
                heapq.heappush(queue, (duration + t, distance + d, neighbor, node))
    raise NoRoute("Jaringan jalan terputus")


def osrm_route(start, end) -> tuple[list, float, float]:
    if not settings.routing_base_url:
        raise ProviderError("Layanan rute belum diatur di server")
    try:
        data = httpx.get(f"{settings.routing_base_url.rstrip('/')}/route/v1/driving/"
                         f"{start[0]},{start[1]};{end[0]},{end[1]}",
                         params={"overview": "full", "geometries": "geojson"}, timeout=8).json()
        if data.get("code") in ("NoRoute", "NoSegment"):
            raise NoRoute("Tidak ada rute jalan")
        best = data["routes"][0]
        line, length, duration = best["geometry"]["coordinates"], best["distance"], best["duration"]
        if (len(line) < 2 or not all(-180 <= x <= 180 and -90 <= y <= 90 for x, y in line)
                or not all(math.isfinite(n) and n >= 0 for n in (length, duration))):
            raise ProviderError("Data rute tidak valid")
        return line, length, duration
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        raise ProviderError("Layanan rute tidak merespons") from None


class DirectionsIn(BaseModel):
    post_id: UUID
    longitude: float = Lon
    latitude: float = Lat


@router.post("/gis/directions")
def directions(body: DirectionsIn, ctx: Ctx = Operator):
    """Pratinjau jalan ke pin. Tidak mengubah status akses atau menyimpan pin sebagai hotspot."""
    post = ctx.get(MonitoringPost, body.post_id, "Pos")
    if not post.active:
        raise ApiError(409, "POST_INACTIVE", "Pos tidak aktif")
    if ctx.site.data_mode != "LIVE":
        raise ApiError(409, "SIMULATION", "Gunakan jaringan jalan contoh di peta simulasi")
    start = geojson(post.location)["coordinates"]
    end = (body.longitude, body.latitude)
    try:
        line, length, duration = osrm_route(start, end)
    except NoRoute:
        return None
    except ProviderError as error:
        raise ApiError(503, "ROUTING_UNAVAILABLE", str(error)) from None
    if length <= 0 or meters(start, line[0]) > 400 or meters(end, line[-1]) > WATCH_M:
        return None
    return {"line": line, "meters": length, "seconds": duration}


def plan_dict(plan: RoutePlan, mode: str) -> dict:
    out = {**row_dict(plan), "data_mode": mode}
    if plan.status == "ROAD_ROUTE_OK" and plan.expires_at <= now():
        out["status"] = "EXPIRED"
    out["warning"] = "Estimasi perencanaan sampai titik akses. Bukan izin memasuki lokasi."
    return out


@router.get("/hotspots/{hotspot_id}/post-candidates")
def post_candidates(hotspot_id: UUID, ctx: Ctx = Viewer):
    spot = ctx.get(Hotspot, hotspot_id, "Hotspot")
    distance = func.ST_Distance(MonitoringPost.location, cast(spot.location, Geography))
    rows = ctx.db.execute(select(MonitoringPost, distance).where(
        MonitoringPost.site_id == ctx.site.id, MonitoringPost.active).order_by(distance).limit(10))
    return {"hotspot_id": spot.id, "verification_status": spot.verification_status,
            "candidates": [{"post_id": p.id, "name": p.name, "code": p.code, "location": geojson(p.location),
                            "straight_distance_m": round(d, 1), "route_status": "NOT_CALCULATED"}
                           for p, d in rows]}


@router.post("/routes", status_code=201)
def create_route(body: RouteIn, ctx: Ctx = Operator):
    db = ctx.db
    spot = ctx.get(Hotspot, body.hotspot_id, "Hotspot")
    post = ctx.get(MonitoringPost, body.post_id, "Pos")
    if not post.active:
        raise ApiError(409, "POST_INACTIVE", "Pos tidak aktif")
    access = ctx.get(AccessPoint, body.access_point_id, "Titik akses") if body.access_point_id else None

    def distance(a, b):
        return db.scalar(select(func.ST_Distance(cast(a, Geography), cast(b, Geography))))

    plan = RoutePlan(site_id=ctx.site.id, hotspot_id=spot.id, post_id=post.id, requested_by=ctx.user.id,
                     access_point_id=access.id if access else None, profile=body.profile,
                     straight_distance_m=distance(post.location, spot.location),
                     access_to_hotspot_m=distance(access.location, spot.location) if access else None,
                     expires_at=now() + ROUTE_TTL, status="NO_ACCESS")
    if not access or not access_dict(access)["usable"]:
        plan.error_reason = ("Belum ada titik akses yang dipilih" if not access else
                             "Akses ditandai terblokir" if access.verification_status == "BLOCKED" else
                             "Verifikasi akses sudah kedaluwarsa" if access.verification_status == "VERIFIED" else
                             "Akses belum diverifikasi petugas")
    else:
        start, end = geojson(post.location)["coordinates"], geojson(access.location)["coordinates"]
        simulated = ctx.site.data_mode == "SIMULATION"
        plan.provider = "FIXTURE_NETWORK" if simulated else "OSRM"
        try:
            if simulated:
                data = json.loads((Path(settings.demo_data_dir) / "basemap.geojson").read_text(encoding="utf8"))
                roads = [f for f in data["features"] if f["properties"]["kind"] == "road"]
                line, length, duration = fixture_route(start, end, roads)
            else:
                line, length, duration = osrm_route(start, end)
            plan.status, plan.route_distance_m, plan.duration_s = "ROAD_ROUTE_OK", length, duration
            plan.access_verified_at = access.verified_at
            plan.expires_at = min(plan.expires_at, access.expires_at)
            plan.route_geometry = "SRID=4326;LINESTRING(" + ",".join(f"{x} {y}" for x, y in line) + ")"
        except NoRoute as error:
            plan.status, plan.error_reason = "NO_ROUTE", str(error)
        except ProviderError as error:
            plan.status, plan.error_reason = "PROVIDER_ERROR", str(error)
    db.add(plan)
    ctx.audit("ROUTE_CALCULATED", plan, status=plan.status)
    ctx.emit("route.updated", plan.id)
    db.commit()
    db.refresh(plan)
    return plan_dict(plan, ctx.site.data_mode)


@router.get("/routes/{route_id}")
def get_route(route_id: UUID, ctx: Ctx = Viewer):
    return plan_dict(ctx.get(RoutePlan, route_id, "Rute"), ctx.site.data_mode)
