"""Mengisi site SIMULATION, site LIVE kosong, dan tiga akun demo. Aman dijalankan ulang."""
import json
import math
import os
import random
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

from shapely.geometry import shape
from sqlalchemy import insert, select

from app.core import hasher, point
from app.db import SessionLocal
from app.models import (AccessPoint, Actuator, AppUser, Device, DeviceConfig, MonitoringPost, Sensor,
                        SensorChannel, SensorReading, Site, TelemetryPacket, UserSiteRole, Zone, now)
from app.modules.inventory import CHANNELS
from app.settings import settings

DATA = Path(settings.demo_data_dir)
SENSORS = [("mq-1", "MQ2", "Asap MQ-2"), ("dht-1", "DHT22", "Udara DHT22"),
           ("flame-1", "FLAME", "Sensor api"), ("soil-1", "SOIL_MOISTURE", "Tanah")]
VALUE = {"SMOKE_INDEX": "smoke", "TEMPERATURE": "temperature", "AIR_HUMIDITY": "humidity",
         "SOIL_MOISTURE_INDEX": "soil"}


def load(name):
    return json.loads((DATA / name).read_text(encoding="utf8"))


def features(name):
    return [(f["properties"], f["geometry"]) for f in load(name)["features"]]


def ewkt(geometry):
    return f"SRID=4326;{shape(geometry).wkt}"


def seed_history(db, device, channels, base):
    """24 jam per menit, lalu satu jam terakhir per 10 detik, dengan siklus siang malam sederhana."""
    end, rng = now(), random.Random(device.device_code)
    ages = [*range(86400, 3600, -60), *range(3600, 20, -10)]
    packets, readings = [], []
    for i, age in enumerate(ages):
        at = end - timedelta(seconds=age)
        day = math.sin((at.hour + at.minute / 60 + 7 - 9) / 24 * 2 * math.pi)  # puncak sekitar 15.00 WIB
        fade = min(age / 1800, 1)  # menyatu dengan nilai awal simulator
        shift = {"soil": -3 * day, "temperature": 3 * day, "humidity": -9 * day, "smoke": 1.5 * day}
        packet_id = uuid4()
        packets.append({"id": packet_id, "device_id": device.id, "message_id": f"seed-{i}", "observed_at": at,
                        "received_at": at, "raw_meta": {"time_quality": "SYNCED", "seeded": True}})
        for channel in channels:
            row = {"id": uuid4(), "packet_id": packet_id, "channel_id": channel.id, "quality": "VALID",
                   "observed_at": at, "value_num": None, "value_bool": None}
            if channel.value_type == "BOOLEAN":
                row["value_bool"] = False
            else:
                key = VALUE[channel.metric]
                row["value_num"] = round(base[key] + shift[key] * fade + rng.gauss(0, 0.4), 1)
            readings.append(row)
    db.execute(insert(TelemetryPacket), packets)
    db.execute(insert(SensorReading), readings)


def main():
    password = os.environ.get("DEMO_PASSWORD", "")
    if len(password) < 10:
        raise SystemExit("DEMO_PASSWORD minimal 10 karakter")
    with SessionLocal.begin() as db:
        if db.scalar(select(Site.id).where(Site.code == "demo")):
            print("Data demo sudah ada")
            return
        demo = Site(code="demo", name="Maket Demo", data_mode="SIMULATION")
        live = Site(code="live-01", name="Lokasi Lapangan", data_mode="LIVE")
        users = [AppUser(email=f"{role.lower()}@firepeat.local", display_name=name,
                         password_hash=hasher.hash(password))
                 for role, name in (("ADMIN", "Admin Demo"), ("OPERATOR", "Operator Demo"), ("VIEWER", "Viewer Demo"))]
        db.add_all([demo, live, *users])
        db.flush()
        for user, role in zip(users, ("ADMIN", "OPERATOR", "VIEWER")):
            db.add_all([UserSiteRole(user_id=user.id, site_id=s.id, role=role) for s in (demo, live)])

        zones = {}
        for props, geometry in features("zones.geojson"):
            zones[props["code"]] = Zone(site_id=demo.id, source="Contoh demo di lereng Gunung Lawu, bukan batas gambut resmi", source_date=now(),
                                        boundary=ewkt(geometry), **props)
        db.add_all(zones.values())
        db.flush()
        for props, geometry in features("posts.geojson"):
            db.add(MonitoringPost(site_id=demo.id, location=ewkt(geometry), **props))
        for props, geometry in features("access_points.geojson"):
            reviewed = props["status"] != "UNVERIFIED"
            db.add(AccessPoint(site_id=demo.id, zone_id=zones[props["zone"]].id, name=props["name"],
                               location=ewkt(geometry), verification_status=props["status"],
                               verified_by=users[1].id if reviewed else None, verified_at=now() if reviewed else None,
                               expires_at=now() + timedelta(days=30) if props["status"] == "VERIFIED" else None,
                               note="Status contoh untuk demo"))

        defaults = load("default_config.json")
        defaults.pop("note")
        places = [("zona-a", 111.138, -7.617), ("zona-b", 111.145, -7.641), ("zona-c", 111.171, -7.655)]
        for (code, base), (zone, lon, lat) in zip(load("nodes.json").items(), places):
            device = Device(site_id=demo.id, zone_id=zones[zone].id, device_code=code,
                            name=f"Node {code[-2:]}", location=point(lon, lat), applied_config_version=1,
                            capabilities={"lcd": {"columns": 16, "rows": 2}})
            db.add(device)
            db.flush()
            channels = {}
            for sensor_code, model, label in SENSORS:
                sensor = Sensor(device_id=device.id, sensor_code=sensor_code, model=model, label=label)
                sensor.channels = [SensorChannel(
                    channel_code=c, metric=m, unit=u, value_type=v,
                    calibration={"version": 1, "raw_low": 3200, "raw_high": 1300, "note": "Nilai simulasi"}
                    if m == "SOIL_MOISTURE_INDEX" else
                    {"version": 1, "raw_low": 0, "raw_high": 4095, "note": "Nilai simulasi"}
                    if m == "SMOKE_INDEX" else {}) for c, m, u, v in CHANNELS[model]]
                db.add(sensor)
                channels.update({(sensor_code, c.channel_code): c for c in sensor.channels})
            db.add(Actuator(device_id=device.id, actuator_code="lcd-1", kind="LCD", runtime_mode="AUTO"))
            if code != "node-03":
                db.add(Actuator(device_id=device.id, actuator_code="pump-1", kind="PUMP"))
            db.flush()
            conf = json.loads(json.dumps(defaults))
            for rule in conf["sensor_rules"]:
                rule["channel_id"] = str(channels[rule.pop("sensor_code"), rule.pop("channel_code")].id)
            db.add(DeviceConfig(device_id=device.id, version=1, base_version=0, settings=conf, status="APPLIED",
                                acknowledged_at=now()))
            seed_history(db, device, channels.values(), base)
    print("Data demo dibuat")


if __name__ == "__main__":
    main()
