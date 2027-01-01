"""Alur utama melalui API dan ingest, terhadap PostGIS sungguhan. Nomor T mengacu ke 07_TESTING_ROADMAP."""
import json
from datetime import timedelta
from uuid import uuid4

import pytest
from geopy_free import geodesic_m
from sqlalchemy import func, select, text, update

from app.models import (Alert, AuditLog, Device, DeviceCommand, DeviceConfig, Hotspot, OutboxEvent, SensorReading,
                        Site, TelemetryPacket, now)
from app.modules import commands, risk
from app.modules.gis import fixture_hotspots, import_hotspots, sync_site
from app.worker import check_offline, handle


def send(db, kind, device="node-01", mode="simulation", site="demo", **body):
    body = {"schema_version": 1, "message_id": uuid4().hex, "device_code": device,
            "observed_at": now().isoformat(), "time_quality": "SYNCED", **body}
    result = handle(db, f"firepeat/v1/{mode}/{site}/{device}/{kind}", json.dumps(body).encode())
    db.commit()
    return result


def telemetry(db, device="node-01", soil=60, flame=False, **extra):
    def num(s, c, v):
        return {"sensor_code": s, "channel_code": c, "value_num": v, "quality": "VALID"}
    return send(db, "telemetry", device, readings=[
        num("soil-1", "index", soil), num("mq-1", "index", 8), num("dht-1", "temperature", 30),
        num("dht-1", "humidity", 75),
        {"sensor_code": "flame-1", "channel_code": "detected", "value_bool": flame, "quality": "VALID"}], **extra)


def device_of(client, code="node-01"):
    return next(d for d in client.get(f"{client.base}/devices").json()["items"] if d["device_code"] == code)


def key():
    return {"Idempotency-Key": uuid4().hex}


def latest_command(db, device_id, kind):
    db.expire_all()
    return db.scalar(select(DeviceCommand).where(DeviceCommand.device_id == device_id,
                     DeviceCommand.command_type == kind).order_by(DeviceCommand.created_at.desc()))


def test_t01_roles_sites_and_csrf(admin, operator, viewer):
    d = device_of(viewer)
    pump = next(a for a in d["actuators"] if a["kind"] == "PUMP")
    body = {"command_type": "PUMP_STOP", "actuator_id": pump["id"], "reason": "uji akses"}
    assert viewer.post(f"{viewer.base}/devices/{d['id']}/commands", json=body, headers=key()).status_code == 403
    assert viewer.post(f"{viewer.base}/devices/{d['id']}/configs", json={}).status_code == 403
    assert operator.get(f"{operator.base}/audit").status_code == 403
    assert admin.get(f"/api/v1/sites/{uuid4()}/overview").status_code == 404
    assert admin.get(f"{admin.live}/devices/{d['id']}").status_code == 404  # perangkat milik site lain
    assert admin.post(f"{admin.base}/gis/hotspots/sync", headers={"X-Firepeat-Client": ""}).status_code == 403
    viewer.cookies.clear()
    assert viewer.get(f"{viewer.base}/overview").status_code == 401
    assert "password" not in admin.get(f"{admin.base}/members").text


def test_login_rate_limit(viewer):
    codes = [viewer.post("/api/v1/auth/login", json={"email": "x@y.z", "password": "salah"}).status_code
             for _ in range(9)]
    assert codes[0] == 401 and codes[-1] == 429


def test_last_admin_kept(admin):
    me = admin.get("/api/v1/auth/me").json()["id"]
    r = admin.patch(f"{admin.base}/members/{me}", json={"role": "VIEWER"})
    assert r.json()["error"]["code"] == "LAST_ADMIN"


def test_t02_duplicate_message(db):
    before = db.scalar(select(func.count()).select_from(SensorReading))
    assert [telemetry(db, message_id="dup-1") for _ in range(3)] == ["accepted", "duplicate", "duplicate"]
    assert db.scalar(select(func.count()).select_from(TelemetryPacket).where(TelemetryPacket.message_id == "dup-1")) == 1
    assert db.scalar(select(func.count()).select_from(SensorReading)) == before + 5


def test_t03_bad_payloads(db):
    assert send(db, "telemetry", readings=[
        {"sensor_code": "hantu", "channel_code": "x", "value_num": 1, "quality": "VALID"}]) == "rejected"
    assert handle(db, "firepeat/v1/simulation/demo/node-01/telemetry", b"{rusak") == "rejected"
    assert send(db, "telemetry", mode="live", readings=[]) == "rejected"
    assert telemetry(db, message_id="range-1", soil=140) == "accepted"
    row = db.scalar(select(SensorReading).join(TelemetryPacket).where(
        TelemetryPacket.message_id == "range-1", SensorReading.quality == "INVALID"))
    assert row.value_num is None


def test_old_packet_does_not_replace_latest(db, viewer):
    telemetry(db, soil=61)
    telemetry(db, soil=11, observed_at=(now() - timedelta(minutes=10)).isoformat())
    d = device_of(viewer)
    readings = viewer.get(f"{viewer.base}/devices/{d['id']}/readings/latest").json()["readings"]
    assert next(r for r in readings if r["metric"] == "SOIL_MOISTURE_INDEX")["value"] == 61


def test_t04_history(viewer):
    d = device_of(viewer)
    channel = d["sensors"][0]["channels"][0]
    r = viewer.get(f"{viewer.base}/devices/{d['id']}/readings", params={"channel_id": channel["id"], "hours": 24})
    points = r.json()["points"]
    assert 200 < len(points) < 260 and sum(p["count"] for p in points) > 1000
    assert viewer.get(f"{viewer.base}/devices/{d['id']}/readings",
                      params={"channel_id": str(uuid4())}).status_code == 404


def test_t05_offline(db, viewer):
    telemetry(db, "node-03")
    assert device_of(viewer, "node-03")["connection"] == "ONLINE"
    device = db.scalar(select(Device).where(Device.device_code == "node-03"))
    device.last_seen_at = now() - timedelta(minutes=5)
    db.commit()
    check_offline(db)
    check_offline(db)
    db.commit()
    assert device_of(viewer, "node-03")["connection"] == "OFFLINE"
    assert db.scalar(select(func.count()).select_from(Alert).where(Alert.dedup_key == f"offline:{device.id}")) == 1


def test_t06_t10_config_lifecycle(db, admin):
    d = device_of(admin)
    url = f"{admin.base}/devices/{d['id']}/configs"
    current = admin.get(url).json()
    conf = current["items"][0]["settings"]
    base = current["desired_version"]

    def draft(settings, base_version):
        return admin.post(url, json={"base_version": base_version, "settings": settings})

    # T07 dan T08: ditolak sebelum mencapai perangkat
    bad = json.loads(json.dumps(conf))
    bad["sensor_rules"][0]["threshold"] = 400
    assert draft(bad, base).json()["error"]["code"] == "INVALID_CONFIG"
    bad = json.loads(json.dumps(conf))
    next(r for r in bad["sensor_rules"] if r["direction"] == "TRUE")["threshold"] = 5
    assert draft(bad, base).status_code == 422
    for line in ("INI LEBIH DARI 16 KARAKTER", "SUHU 30°"):
        bad = json.loads(json.dumps(conf))
        bad["lcd"]["profiles"]["NORMAL"][0] = line
        assert draft(bad, base).status_code == 422
    assert draft(conf, base + 5).status_code == 409

    # Diterbitkan: tetap PENDING sampai ACK dengan versi yang cocok
    made = draft({**conf, "report_interval_seconds": 7}, base).json()
    assert admin.post(f"{url}/{made['config_id']}/publish").status_code == 202
    command = latest_command(db, d["id"], "APPLY_CONFIG")
    assert command.payload["settings"]["sensor_rules"][0]["sensor_code"]
    assert send(db, "ack", command_id=str(command.id), status="APPLIED", applied_config_version=base) == "rejected"
    assert send(db, "ack", "node-02", command_id=str(command.id), status="APPLIED",
                applied_config_version=made["version"]) == "rejected"
    assert admin.get(url).json()["applied_version"] == base
    assert send(db, "ack", command_id=str(command.id), status="APPLIED",
                applied_config_version=made["version"]) == "accepted"
    assert admin.get(url).json()["applied_version"] == made["version"]

    # Tanpa ACK: kedaluwarsa, versi terpasang tidak berubah, ACK terlambat hanya dicatat
    second = draft(conf, made["version"]).json()
    admin.post(f"{url}/{second['config_id']}/publish")
    command = latest_command(db, d["id"], "APPLY_CONFIG")
    command.expires_at = now() - timedelta(seconds=1)
    db.commit()
    commands.expire_commands(db)
    db.commit()
    assert send(db, "ack", command_id=str(command.id), status="APPLIED",
                applied_config_version=second["version"]) == "duplicate"
    state = admin.get(url).json()
    assert state["applied_version"] == made["version"] and state["items"][0]["status"] == "FAILED"


def test_t11_t12_hotspots(db, viewer):
    site = db.scalar(select(Site).where(Site.code == "demo"))
    assert import_hotspots(db, site, fixture_hotspots()) == 0
    spots = [f["properties"] for f in viewer.get(f"{viewer.base}/gis/layers").json()["hotspots"]["features"]]
    assert len(spots) == 4 and sum(s["stale"] for s in spots) == 1
    assert all(s["source"] == "FIXTURE" for s in spots)
    assert sync_site(db, site) == {"received": 4, "added": 0}
    db.execute(update(Hotspot).where(Hotspot.site_id == site.id).values(verification_status="DISMISSED"))
    assert sync_site(db, site)["added"] == 4
    db.rollback()


def test_virtual_watch_without_polygon(db, monkeypatch):
    import httpx
    from app.core import point
    from app.modules import gis

    site = Site(code="watch-test", data_mode="LIVE", name="Uji radius")
    db.add(site)
    db.flush()
    db.add(Device(site_id=site.id, name="Node uji", device_code="uji", location=point(111, -7)))
    db.flush()
    t = now() - timedelta(minutes=10)

    def firms(url, **kwargs):
        west, south, east, north = map(float, url.split("/")[-2].split(","))
        assert west < 110.96 < 111.04 < east and south < -7.04 < -6.96 < north
        data = "latitude,longitude,acq_date,acq_time,satellite,confidence,frp\n"
        # Titik kedua di dalam kotak tetapi di luar lingkaran 5 km.
        for lat in [-7, -7.04]:
            data += f"{lat},111.04,{t:%Y-%m-%d},{t:%H%M},N,n,4.5\n"
        return httpx.Response(200, text=data, request=httpx.Request("GET", url))

    monkeypatch.setattr(gis.settings, "firms_map_key", "test")
    monkeypatch.setattr(gis.httpx, "get", firms)
    assert gis.sync_site(db, site) == {"received": 2, "added": 1}
    assert gis.sync_site(db, site)["added"] == 0
    alert = db.scalars(select(Alert).where(Alert.site_id == site.id)).one()
    assert "Node uji" in alert.description and alert.hotspot_id
    db.rollback()


def test_live_directions(db, monkeypatch, operator, viewer):
    from app.core import Ctx, point
    from app.models import MonitoringPost
    from app.modules import gis

    site = db.scalar(select(Site).where(Site.code == "live-01"))
    post = MonitoringPost(site_id=site.id, name="Test", code="uji", location=point(111, -7))
    db.add(post)
    db.flush()
    db.refresh(post)
    body = gis.DirectionsIn(post_id=post.id, longitude=111.02, latitude=-7)
    payload = body.model_dump(mode="json")
    assert viewer.post(f"{viewer.live}/gis/directions", json=payload).status_code == 403
    assert operator.post(f"{operator.base}/gis/directions", json=payload).status_code == 404
    assert operator.post(f"{operator.live}/gis/directions", json={**payload, "latitude": 99}).status_code == 422
    ctx = Ctx(db=db, site=site, user=None, role="OPERATOR")
    monkeypatch.setattr(gis, "osrm_route", lambda start, end: ([start, [111.019, -7]], 2300, 280))
    result = gis.directions(body, ctx)
    assert result["seconds"] == 280 and result["line"][-1] != [111.02, -7]
    monkeypatch.setattr(gis, "osrm_route", lambda start, end: ([start, [112, -7]], 2300, 280))
    assert gis.directions(body, ctx) is None
    db.rollback()


def test_t13_t16_routes(db, admin, operator):
    layers = operator.get(f"{operator.base}/gis/layers").json()
    spot = next(f for f in layers["hotspots"]["features"] if f["properties"]["fingerprint"] == "fx-001")
    access = {f["properties"]["name"][:7]: f["properties"]["id"] for f in layers["access_points"]["features"]}
    found = operator.get(f"{operator.base}/hotspots/{spot['properties']['id']}/post-candidates").json()["candidates"]
    assert [c["straight_distance_m"] for c in found] == sorted(c["straight_distance_m"] for c in found)
    expected = geodesic_m(found[0]["location"]["coordinates"], spot["geometry"]["coordinates"])
    assert found[0]["straight_distance_m"] == pytest.approx(expected, rel=0.0005)

    def route(name):
        return operator.post(f"{operator.base}/routes", json={
            "hotspot_id": spot["properties"]["id"], "post_id": found[0]["post_id"],
            "access_point_id": access.get(name)}).json()

    ok = route("Akses B")
    assert ok["status"] == "ROAD_ROUTE_OK" and ok["route_geometry"]["type"] == "LineString"
    assert ok["route_distance_m"] > 0 and ok["duration_s"] > 0 and ok["provider"] == "FIXTURE_NETWORK"
    for name, status in (("Akses C", "NO_ACCESS"), ("Akses E", "NO_ACCESS"), ("Akses D", "NO_ROUTE"), ("-", "NO_ACCESS")):
        r = route(name)
        assert r["status"] == status and r["route_distance_m"] is None and r["straight_distance_m"] > 0

    # T15: memindahkan titik membatalkan verifikasi
    moved = admin.patch(f"{admin.base}/access-points/{access['Akses B']}",
                        json={"longitude": 111.1295, "latitude": -7.6408}).json()
    assert moved["verification_status"] == "UNVERIFIED" and route("Akses B")["status"] == "NO_ACCESS"
    operator.post(f"{operator.base}/access-points/{access['Akses B']}/verify",
                  json={"status": "VERIFIED", "note": "Diperiksa ulang"})
    assert route("Akses B")["status"] == "ROAD_ROUTE_OK"
    db.execute(text("UPDATE access_point SET expires_at = now() - interval '1 minute' WHERE id = :i"),
               {"i": access["Akses B"]})
    db.commit()
    assert route("Akses B")["status"] == "NO_ACCESS"


def test_t17_risk_unknown_when_stale(db, viewer):
    site = db.scalar(select(Site).where(Site.code == "demo"))
    telemetry(db, "node-01", soil=70)
    risk.evaluate_site(db, site)
    db.commit()
    zones = {z["zone_code"]: z["assessment"] for z in viewer.get(f"{viewer.base}/risk").json()["items"]}
    assert zones["zona-a"]["level"] == "LOW" and zones["zona-a"]["rule_version"] == "baseline-0.1"
    assert zones["zona-b"]["level"] == "UNKNOWN" and zones["zona-b"]["score"] is None


def test_t19_flame_alert_lifecycle(db, operator):
    for seconds in (6, 3, 0):
        telemetry(db, "node-02", flame=True, observed_at=(now() - timedelta(seconds=seconds)).isoformat())
    flames = [a for a in operator.get(f"{operator.base}/alerts").json()["items"] if a["type"] == "FLAME_INDICATION"]
    assert len(flames) == 1 and flames[0]["severity"] == "CRITICAL"
    url = f"{operator.base}/alerts/{flames[0]['id']}"
    assert operator.post(f"{url}/acknowledge", json={"note": ""}).json()["status"] == "ACKNOWLEDGED"
    assert operator.post(f"{url}/acknowledge", json={"note": ""}).status_code == 409
    assert operator.post(f"{url}/resolve", json={"note": ""}).status_code == 422
    assert operator.post(f"{url}/resolve", json={"note": "Hanya uji sensor"}).json()["status"] == "RESOLVED"


def test_scenario_fire_point(db, operator):
    device = device_of(operator, "node-03")
    here = next(f["geometry"]["coordinates"] for f in operator.get(f"{operator.base}/gis/layers").json()["devices"]["features"]
                if f["properties"]["id"] == device["id"])

    def run(scenario):
        assert operator.post(f"{operator.base}/simulation/scenario", headers=key(),
                             json={"device_id": device["id"], "scenario": scenario}).status_code == 202

    def fires():
        known = {f["properties"]["id"] for f in before}
        return [f for f in operator.get(f"{operator.base}/gis/layers").json()["hotspots"]["features"]
                if f["properties"]["id"] not in known]

    before = operator.get(f"{operator.base}/gis/layers").json()["hotspots"]["features"]
    run("dry_soil")
    assert fires() == []
    run("flame_alert")
    run("flame_alert")  # diulang tidak menggandakan titik
    (fire,) = fires()
    assert fire["properties"]["active"] and 1000 < geodesic_m(here, fire["geometry"]["coordinates"]) < 5000
    for seconds in (6, 3, 0):
        telemetry(db, "node-03", flame=True, observed_at=(now() - timedelta(seconds=seconds)).isoformat())
    linked = [a for a in operator.get(f"{operator.base}/alerts").json()["items"] if a["hotspot_id"] == fire["properties"]["id"]]
    assert {a["type"] for a in linked} == {"HOTSPOT", "FLAME_INDICATION"}

    def on_overview():
        return [a["type"] for a in operator.get(f"{operator.base}/overview").json()["alerts"]["fires"]
                if a["hotspot_id"] == fire["properties"]["id"]]

    assert on_overview() == ["HOTSPOT"]  # satu kejadian, satu baris
    zone = next(z for z in operator.get(f"{operator.base}/overview").json()["zones"] if z["code"] == "zona-c")
    soil = next(r for r in zone["readings"] if r["metric"] == "SOIL_MOISTURE_INDEX")
    assert soil["limit"] == {"direction": "LOW", "threshold": 25}
    run("normal")
    assert fires() == [] and on_overview() == []
    flame = next(a for a in operator.get(f"{operator.base}/alerts").json()["items"]
                 if a["type"] == "FLAME_INDICATION" and a["hotspot_id"] == fire["properties"]["id"])
    assert not flame["recovered"]  # sensor masih melapor api
    telemetry(db, "node-03", flame=False)
    before_ = operator.get(f"{operator.base}/overview").json()["alerts"]
    assert next(a for a in operator.get(f"{operator.base}/alerts").json()["items"] if a["id"] == flame["id"])["recovered"]
    assert before_["recovered"] >= 1 and flame["id"] not in [a["id"] for a in before_["fires"] + before_["recent"]]
    status = {a["type"]: a["status"] for a in operator.get(f"{operator.base}/alerts").json()["items"]
              if a["hotspot_id"] == fire["properties"]["id"]}
    assert status == {"HOTSPOT": "RESOLVED", "FLAME_INDICATION": "OPEN"}
    # Skenario dihentikan tepat sebelum laporan api terakhir tiba: alertnya tetap bertaut, jadi ikut pulih.
    device = device_of(operator, "node-01")
    run("flame_alert")
    spot, = fires()
    run("normal")
    for seconds in (6, 3, 0):
        telemetry(db, "node-01", flame=True, observed_at=(now() - timedelta(seconds=seconds)).isoformat())
    telemetry(db, "node-01", flame=False)
    late = [a for a in operator.get(f"{operator.base}/alerts").json()["items"] if a["type"] == "FLAME_INDICATION" and a["hotspot_id"] == spot["properties"]["id"]]
    assert len(late) == 1 and late[0]["recovered"]
    # Menyelesaikan alert titik api mengakhiri skenarionya juga, sehingga titiknya hilang dari peta.
    run("flame_alert")
    spot, = fires()
    alert = next(a for a in operator.get(f"{operator.base}/alerts").json()["items"] if a["type"] == "HOTSPOT" and a["hotspot_id"] == spot["properties"]["id"])
    assert operator.post(f"{operator.base}/alerts/{alert['id']}/resolve", json={"note": "Api padam"}).status_code == 200
    assert fires() == []
    last = operator.get(f"{operator.base}/devices/{device['id']}/commands").json()["items"][0]
    assert last["payload"] == {"scenario": "normal"}


def test_t20_t22_pump(db, operator):
    telemetry(db, "node-02")
    d = device_of(operator, "node-02")
    pump = next(a for a in d["actuators"] if a["kind"] == "PUMP")
    url = f"{operator.base}/devices/{d['id']}/commands"

    def order(kind, headers=None, **extra):
        return operator.post(url, headers=headers or key(), json={
            "command_type": kind, "actuator_id": pump["id"], "reason": "uji pompa", **extra})

    assert order("PUMP_START", duration_seconds=10).json()["error"]["code"] == "PUMP_NOT_READY"
    state = {"actuator_code": "pump-1", "state": "OFF", "mode": "MANUAL"}
    send(db, "reported", "node-02", actuators=[state])
    assert order("PUMP_START", duration_seconds=9999).status_code == 422
    header = key()
    first, again = (order("PUMP_START", header, duration_seconds=10).json() for _ in range(2))
    assert first["id"] == again["id"] and first["status"] == "QUEUED"
    assert device_of(operator, "node-02")["actuators"][1]["reported_state"] == "OFF"  # diminta, belum terjadi
    stop = order("PUMP_STOP").json()
    db.expire_all()
    assert db.scalar(select(DeviceCommand.status).where(DeviceCommand.id == first["id"])) == "FAILED"
    assert send(db, "ack", "node-02", command_id=stop["id"], status="APPLIED") == "accepted"
    r = operator.post(f"{operator.live}/simulation/scenario", headers=key(),
                      json={"device_id": d["id"], "scenario": "normal"})
    assert r.json()["error"]["code"] == "LIVE_SITE"


def test_device_without_location(admin):
    r = admin.post(f"{admin.base}/devices", json={"device_code": "tanpa-lokasi", "name": "Tanpa Lokasi"})
    assert r.status_code == 201, r.text
    codes = [f["properties"]["id"] for f in admin.get(f"{admin.base}/gis/layers").json()["devices"]["features"]]
    assert r.json()["id"] not in codes


def test_urgent_alerts_first(db, operator):
    for seconds in (30, 15, 0):
        telemetry(db, "node-01", soil=17.8, flame=True,
                  observed_at=(now() - timedelta(seconds=seconds)).isoformat())
    items = operator.get(f"{operator.base}/alerts").json()["items"]
    active = [a["severity"] for a in items if a["status"] != "RESOLVED"]
    rank = ["CRITICAL", "HIGH", "WARNING", "INFO"]
    assert {"CRITICAL", "WARNING"} <= set(active) and active == sorted(active, key=rank.index)
    assert any("batas 25 (terbaca 17,8)." in a["description"] for a in items)


def test_t23_audit(db, admin):
    text_ = admin.get(f"{admin.base}/audit").text
    assert "COMMAND_PUMP_STOP" in text_ and "password" not in text_.lower()
    assert db.scalar(select(func.count()).select_from(AuditLog)) > 5
    assert db.scalar(select(func.count()).select_from(OutboxEvent)) > 5


def test_t24_csv(viewer):
    r = viewer.get(f"{viewer.base}/reports/readings.csv", params={
        "from": (now() - timedelta(hours=1)).isoformat(), "to": now().isoformat()})
    lines = r.text.splitlines()
    assert lines[0].startswith("observed_at_utc") and len(lines) > 1000 and "SIMULATION" in lines[1]


def test_reading_channel_must_match_device(db):
    """Trigger basis data menolak bacaan yang memakai kanal perangkat lain."""
    with pytest.raises(Exception, match="channel"):
        db.execute(text("""
            INSERT INTO sensor_reading (id, packet_id, channel_id, value_num, quality, observed_at)
            SELECT gen_random_uuid(), p.id, c.id, 1, 'VALID', now() FROM telemetry_packet p
            JOIN device d ON d.id = p.device_id AND d.device_code = 'node-01', sensor_channel c
            JOIN sensor s ON s.id = c.sensor_id JOIN device o ON o.id = s.device_id AND o.device_code = 'node-02'
            LIMIT 1"""))


def test_delete_zone_post_access_and_device(db, admin, operator):
    ring = [[111.2, -7.5], [111.21, -7.5], [111.21, -7.49], [111.2, -7.5]]
    zone_body = {"code": "uji-hapus", "name": "Zona Uji", "source": "uji",
                 "boundary": {"type": "Polygon", "coordinates": [ring]}}
    zone = admin.post(f"{admin.base}/zones", json=zone_body).json()
    spot = {"longitude": 111.205, "latitude": -7.497}
    access = admin.post(f"{admin.base}/access-points", json={"name": "Akses Uji", "zone_id": zone["id"], **spot}).json()
    post = admin.post(f"{admin.base}/posts", json={"code": "pos-uji", "name": "Pos Uji", **spot}).json()
    node = admin.post(f"{admin.base}/devices",
                      json={"device_code": "node-uji", "name": "Node Uji", "zone_id": zone["id"]}).json()
    admin.post(f"{admin.base}/devices/{node['id']}/sensors",
               json={"model": "DHT22", "sensor_code": "dht-1", "label": "Udara"})
    paths = [f"zones/{zone['id']}", f"access-points/{access['id']}", f"posts/{post['id']}", f"devices/{node['id']}"]
    for path in paths:
        assert operator.delete(f"{operator.base}/{path}").status_code == 403
        assert admin.delete(f"{admin.live}/{path}").status_code == 404  # milik site lain

    assert admin.delete(f"{admin.base}/{paths[0]}").status_code == 204
    assert device_of(admin, "node-uji")["zone_id"] is None
    assert admin.post(f"{admin.base}/zones", json=zone_body).status_code == 201  # kode bisa dipakai lagi
    again = next(z for z in admin.get(f"{admin.base}/zones").json()["items"] if z["code"] == "uji-hapus")
    assert again["id"] != zone["id"] and admin.delete(f"{admin.base}/zones/{again['id']}").status_code == 204

    hotspot = admin.get(f"{admin.base}/gis/layers").json()["hotspots"]["features"][0]["properties"]["id"]
    plan = operator.post(f"{operator.base}/routes", json={
        "hotspot_id": hotspot, "post_id": post["id"], "access_point_id": access["id"]}).json()
    for path in paths[1:]:
        assert admin.delete(f"{admin.base}/{path}").status_code == 204, path
    assert operator.get(f"{operator.base}/routes/{plan['id']}").json()["access_point_id"] is None
    layers = json.dumps(admin.get(f"{admin.base}/gis/layers").json())
    assert not any(name in layers for name in ("Zona Uji", "Akses Uji", "Pos Uji", "Node Uji"))

    telemetry(db, "node-02")
    used = device_of(admin, "node-02")
    r = admin.delete(f"{admin.base}/devices/{used['id']}")
    assert r.status_code == 409 and r.json()["error"]["code"] == "DEVICE_HAS_HISTORY"


def test_remove_member(admin, operator):
    from conftest import login
    body = {"email": "baru@firepeat.local", "display_name": "Orang Baru", "password": "sandi-orang-baru", "role": "VIEWER"}
    made = admin.post(f"{admin.base}/members", json=body).json()
    path = f"members/{made['id']}"
    assert operator.delete(f"{operator.base}/{path}").status_code == 403
    guest = login("viewer")
    guest_login = {"email": body["email"], "password": body["password"]}
    assert guest.post("/api/v1/auth/login", json=guest_login).status_code == 200
    assert admin.delete(f"{admin.base}/{path}").status_code == 204
    assert guest.get("/api/v1/auth/me").status_code == 401  # sesi yang terbuka ikut mati
    assert guest.post("/api/v1/auth/login", json=guest_login).status_code == 401
    assert admin.post(f"{admin.base}/members", json=body).json()["existing"] is False
    me = admin.get("/api/v1/auth/me").json()["id"]
    assert admin.delete(f"{admin.base}/members/{me}").json()["error"]["code"] == "SELF_REMOVE"

    # Akun yang masih punya site lain hanya kehilangan akses di site ini, dan dapat ditambahkan lagi.
    member = next(m for m in admin.get(f"{admin.base}/members").json()["items"] if m["email"].startswith("operator@"))
    assert admin.delete(f"{admin.base}/members/{member['id']}").status_code == 204
    assert operator.get(f"{operator.base}/overview").status_code == 404
    assert operator.get(f"{operator.live}/overview").status_code == 200
    back = admin.post(f"{admin.base}/members", json={**body, "email": member["email"], "role": "OPERATOR"}).json()
    assert back["existing"] is True and back["id"] == member["id"] and back["display_name"] == member["display_name"]
    assert operator.get(f"{operator.base}/overview").status_code == 200
