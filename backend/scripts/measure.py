"""NFR-01 (latensi broker ke klien WebSocket) dan NFR-04 (beban 100 ribu bacaan). Sekitar satu menit."""
import json
import os
import threading
import time
import urllib.request
from uuid import uuid4

import paho.mqtt.client as mqtt
from sqlalchemy import text
from websockets.sync.client import connect

from app.db import engine
from app.models import now

API = "localhost:8000/api/v1"


def p95(values):
    return sorted(values)[int(len(values) * 0.95) - 1]


def request(path, body=None, cookie=""):
    r = urllib.request.Request(f"http://{API}{path}", json.dumps(body).encode() if body else None,
                               {"Content-Type": "application/json", "X-Firepeat-Client": "web", "Cookie": cookie})
    return urllib.request.urlopen(r)


login = request("/auth/login", {"email": "viewer@firepeat.local", "password": os.environ["DEMO_PASSWORD"]})
cookie = login.headers["Set-Cookie"].split(";")[0]
site = next(s["id"] for s in json.load(login)["sites"] if s["code"] == "demo")

# Node sementara khusus pengukuran supaya event milik simulator tidak ikut terhitung.
with engine.begin() as c:
    device, sensor, channel = (str(uuid4()) for _ in range(3))
    c.execute(text("INSERT INTO device (id,site_id,device_code,name,kind,capabilities,active) VALUES (:d,:s,'ukur','Node Ukur','NODE','{}',true)"), {"d": device, "s": site})
    c.execute(text("INSERT INTO sensor (id,device_id,sensor_code,model,label,active) VALUES (:n,:d,'soil-1','SOIL_MOISTURE','Ukur',true)"), {"n": sensor, "d": device})
    c.execute(text("INSERT INTO sensor_channel (id,sensor_id,channel_code,metric,unit,value_type,calibration,active) VALUES (:c,:n,'index','SOIL_MOISTURE_INDEX','percent_relative','NUMERIC','{}',true)"), {"c": channel, "n": sensor})
try:
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.username_pw_set("simulator", os.environ["MQTT_SIM_PASSWORD"])
    client.connect("broker")
    client.loop_start()
    sent, latency, got = [], [], threading.Event()

    def listen():
        with connect(f"ws://{API}/ws?site_id={site}", additional_headers={"Cookie": cookie}) as ws:
            got.set()
            while len(latency) < 120:
                event = json.loads(ws.recv(timeout=15))
                if event["resource_id"] == device and event["event_type"] == "telemetry.updated":
                    latency.append(time.monotonic() - sent[len(latency)])

    listener = threading.Thread(target=listen, daemon=True)
    listener.start()
    got.wait(10)
    for i in range(120):
        body = {"schema_version": 1, "message_id": f"m{i}", "device_code": "ukur", "observed_at": now().isoformat(),
                "time_quality": "SYNCED", "readings": [{"sensor_code": "soil-1", "channel_code": "index", "value_num": 50, "quality": "VALID"}]}
        sent.append(time.monotonic())
        client.publish("firepeat/v1/simulation/demo/ukur/telemetry", json.dumps(body), qos=1)
        time.sleep(0.25)
    listener.join(15)
    print(f"NFR-01 {len(latency)}/120 event diterima, p95 {p95(latency):.3f} s, maks {max(latency):.3f} s (target 5 s)")

    with engine.begin() as c:
        c.execute(text("""WITH p AS (INSERT INTO telemetry_packet (id,device_id,message_id,observed_at,received_at,raw_meta)
            SELECT gen_random_uuid(), :d, 'beban-'||g, now()-g*interval '20 s', now(), '{}' FROM generate_series(1,100000) g RETURNING id, observed_at) SELECT count(*) FROM p"""), {"d": device})
        c.execute(text("""INSERT INTO sensor_reading (id,packet_id,channel_id,value_num,quality,observed_at)
            SELECT gen_random_uuid(), id, :c, 50, 'VALID', observed_at FROM telemetry_packet WHERE device_id=:d AND message_id LIKE 'beban-%'"""), {"d": device, "c": channel})
        total = c.scalar(text("SELECT count(*) FROM sensor_reading"))
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as c:
        c.execute(text("ANALYZE sensor_reading"))
    for name, path in (("ringkasan", "/overview"), ("histori 7 hari", f"/devices/{device}/readings?channel_id={channel}&hours=168")):
        times = []
        for _ in range(100):
            start = time.monotonic()
            request(f"/sites/{site}{path}", cookie=cookie).read()
            times.append(time.monotonic() - start)
        print(f"NFR-04 {name}: {total} bacaan, p95 {p95(times):.3f} s (target 1 s)")
finally:
    client.loop_stop()
    with engine.begin() as c:
        for sql in ("DELETE FROM sensor_reading WHERE channel_id=:c", "DELETE FROM telemetry_packet WHERE device_id=:d",
                    "DELETE FROM alert_event WHERE alert_id IN (SELECT id FROM alert WHERE device_id=:d)", "DELETE FROM alert WHERE device_id=:d",
                    "DELETE FROM sensor_channel WHERE id=:c", "DELETE FROM sensor WHERE id=:n", "DELETE FROM device WHERE id=:d"):
            c.execute(text(sql), {k: v for k, v in {"c": channel, "d": device, "n": sensor}.items() if f":{k}" in sql})
