"""Jembatan MQTT dan tugas berkala. Menerima pesan perangkat, mengirim perintah, menilai risiko."""
import json
import logging
import queue
import threading
import time
from datetime import timedelta
from pathlib import Path

import paho.mqtt.client as mqtt
from pydantic import ValidationError
from sqlalchemy import case, delete, or_, select

from app.core import audit
from app.db import SessionLocal
from app.models import Actuator, Device, DeviceCommand, OutboxEvent, Site, now
from app.modules import commands, gis, risk, telemetry
from app.modules.alerts import open_alert
from app.settings import settings

logging.basicConfig(level=logging.INFO, format='{"t":"%(asctime)s","l":"%(levelname)s","n":"%(name)s","m":"%(message)s"}')
log = logging.getLogger("firepeat.worker")
MAX_PAYLOAD = 16_384
RESEND_AFTER = timedelta(seconds=4)
HANDLERS = {
    "telemetry": (telemetry.TelemetryIn, telemetry.ingest_telemetry),
    "heartbeat": (telemetry.HeartbeatIn, telemetry.ingest_heartbeat),
    "reported": (telemetry.ReportedIn, telemetry.ingest_reported),
    "ack": (commands.AckIn, commands.ingest_ack),
}
inbox: queue.Queue = queue.Queue(maxsize=5000)
counters = {"accepted": 0, "duplicate": 0, "rejected": 0}


def handle(db, topic: str, payload: bytes) -> str:
    parts = topic.split("/")
    if len(parts) != 6 or parts[5] not in HANDLERS or len(payload) > MAX_PAYLOAD:
        return "rejected"
    _, _, mode, site_code, device_code, kind = parts
    schema, ingest = HANDLERS[kind]
    try:
        message = schema.model_validate_json(payload)
    except ValidationError as error:
        log.warning("pesan %s ditolak: %s kesalahan", topic, error.error_count())
        return "rejected"
    if message.device_code != device_code:
        return "rejected"
    device = telemetry.find_device(db, mode.upper(), site_code, device_code)
    return ingest(db, device, message) if device else "rejected"


def topic_for(site: Site, device: Device) -> str:
    return f"firepeat/v1/{site.data_mode.lower()}/{site.code}/{device.device_code}/command"


def dispatch(db, client: mqtt.Client):
    if not client.is_connected():
        return
    due = or_(DeviceCommand.status == "QUEUED",
              (DeviceCommand.status == "SENT") & (DeviceCommand.sent_at < now() - RESEND_AFTER))
    rows = db.execute(
        select(DeviceCommand, Device, Site, Actuator.actuator_code)
        .join(Device, Device.id == DeviceCommand.device_id).join(Site, Site.id == Device.site_id)
        .outerjoin(Actuator, Actuator.id == DeviceCommand.actuator_id)
        .where(due, DeviceCommand.expires_at > now())
        .order_by(case((DeviceCommand.command_type == "PUMP_STOP", 0), else_=1), DeviceCommand.created_at)
        .limit(50).with_for_update(of=DeviceCommand, skip_locked=True)).all()
    for command, device, site, actuator_code in rows:
        if command.command_type == "SIM_SCENARIO" and site.data_mode != "SIMULATION":
            commands.set_status(db, site.id, command, "FAILED", reason="LIVE_SITE")
            continue
        info = client.publish(topic_for(site, device), json.dumps({
            "schema_version": 1, "command_id": str(command.id), "idempotency_key": command.idempotency_key,
            "command_type": command.command_type, "actuator_code": actuator_code,
            "issued_at": command.created_at.isoformat(), "expires_at": command.expires_at.isoformat(),
            "payload": command.payload}), qos=1)
        if info.rc == mqtt.MQTT_ERR_SUCCESS:
            command.sent_at = now()
            if command.status == "QUEUED":
                commands.set_status(db, site.id, command, "SENT")


def check_offline(db):
    for device in db.scalars(select(Device).where(Device.active, Device.last_seen_at.is_not(None))):
        if telemetry.connection(device, telemetry.applied_settings(db, device)) != "ONLINE":
            open_alert(db, device.site_id, "DEVICE_OFFLINE", "WARNING", f"offline:{device.id}",
                       f"{device.name} tidak mengirim kabar melewati batas waktu.", device_id=device.id)


def evaluate_risk(db):
    for site in db.scalars(select(Site).where(Site.active)):
        risk.evaluate_site(db, site)


def prune_events(db):
    db.execute(delete(OutboxEvent).where(OutboxEvent.created_at < now() - timedelta(hours=1)))


def on_message(client, userdata, message):
    try:
        inbox.put_nowait((message.topic, message.payload))
    except queue.Full:
        log.error("antrean penuh, pesan dibuang")


def on_connect(client, userdata, flags, reason, properties):
    log.info("broker: %s", reason)
    if not reason.is_failure:
        client.subscribe([(f"firepeat/v1/+/+/+/{kind}", 1) for kind in HANDLERS])


def in_transaction(name: str, work):
    try:
        with SessionLocal.begin() as db:
            return work(db)
    except Exception:
        log.exception("%s gagal", name)


def poll_firms():
    # Panggilan HTTP FIRMS tidak boleh menunda telemetri atau perintah pompa.
    while True:
        try:
            with SessionLocal() as db:
                ids = db.scalars(select(Site.id).where(Site.active, Site.data_mode == "LIVE")).all()
            for site_id in ids:
                try:
                    with SessionLocal.begin() as db:
                        site = db.get(Site, site_id)
                        if site and site.active and site.data_mode == "LIVE":
                            result = gis.sync_site(db, site)
                            audit(db, site_id, None, "HOTSPOT_SYNC", site, **result)
                except Exception as error:
                    log.warning("Sinkronisasi FIRMS site %s gagal (%s)", site_id, type(error).__name__)
        except Exception as error:
            log.warning("Daftar site FIRMS gagal dimuat (%s)", type(error).__name__)
        time.sleep(900)


def main():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="firepeat-worker")
    client.username_pw_set(settings.mqtt_username, settings.mqtt_password)
    client.on_connect, client.on_message = on_connect, on_message
    client.connect_async(settings.mqtt_host, settings.mqtt_port)
    client.loop_start()
    if settings.firms_auto_sync and settings.firms_map_key:
        threading.Thread(target=poll_firms, name="firms", daemon=True).start()
    jobs = [("dispatch", 0.3, lambda db: dispatch(db, client)), ("expire", 1, commands.expire_commands),
            ("offline", 3, check_offline), ("risk", 3, evaluate_risk), ("prune", 600, prune_events)]
    due = {name: 0.0 for name, _, _ in jobs}
    report_at = time.monotonic() + 60
    while True:
        try:
            topic, payload = inbox.get(timeout=0.1)
            result = in_transaction("ingest", lambda db: handle(db, topic, payload)) or "rejected"
            counters[result] += 1
        except queue.Empty:
            pass
        moment = time.monotonic()
        for name, every, work in jobs:
            if moment >= due[name]:
                in_transaction(name, work)
                due[name] = time.monotonic() + every
        Path("/tmp/worker-alive").touch()
        if moment > report_at:
            log.info("telemetry %s", counters)
            report_at = moment + 60


if __name__ == "__main__":
    main()
