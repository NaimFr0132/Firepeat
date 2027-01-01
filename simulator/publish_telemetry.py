"""Menjalankan node tiruan di broker. Hanya memakai topik simulation."""
import json
import logging
import os
import time
from pathlib import Path

import paho.mqtt.client as mqtt

from mock_device import MockDevice

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
SITE = os.environ.get("SIM_SITE", "demo")
DATA = Path(os.environ.get("DEMO_DATA_DIR", "/data/demo"))
STATE = Path(os.environ.get("SIM_STATE_DIR", "/state"))


def main():
    config = json.loads((DATA / "default_config.json").read_text(encoding="utf8"))
    nodes = json.loads((DATA / "nodes.json").read_text(encoding="utf8"))
    STATE.mkdir(parents=True, exist_ok=True)
    devices = {code: MockDevice(code, base, config, has_pump=code != "node-03", state_dir=STATE)
               for code, base in nodes.items()}
    inbox: list[tuple[str, dict]] = []
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="firepeat-simulator")
    client.username_pw_set("simulator", os.environ["MQTT_SIM_PASSWORD"])
    client.on_connect = lambda c, *_: c.subscribe(f"firepeat/v1/simulation/{SITE}/+/command", qos=1)

    def on_message(_, __, message):
        try:
            inbox.append((message.topic.split("/")[4], json.loads(message.payload)))
        except ValueError:
            logging.warning("perintah tidak terbaca")

    client.on_message = on_message
    client.connect_async(os.environ.get("MQTT_HOST", "broker"), 1883)
    client.loop_start()

    def publish(device, kind, body):
        client.publish(f"firepeat/v1/simulation/{SITE}/{device.code}/{kind}", json.dumps(body), qos=1)

    due = {(code, kind): 0.0 for code in devices for kind in ("telemetry", "heartbeat")}
    shown: dict[str, tuple] = {}
    last = time.monotonic()
    while True:
        time.sleep(0.2)
        moment = time.monotonic()
        dt, last = moment - last, moment
        while inbox:
            code, command = inbox.pop(0)
            device = devices.get(code)
            # Node "offline" hanya mendengar perintah skenario, supaya demo bisa dipulihkan.
            if device and (not device.muted or command["command_type"] == "SIM_SCENARIO"):
                ack = device.handle(command)
                logging.info("%s %s -> %s %s", code, command["command_type"], ack["status"], ack["reason_code"])
                publish(device, "ack", ack)
        for code, device in devices.items():
            device.step(dt)
            if device.muted or not client.is_connected():
                continue
            if moment >= due[code, "telemetry"]:
                publish(device, "telemetry", device.telemetry())
                due[code, "telemetry"] = moment + device.config["report_interval_seconds"]
            state = (device.pump, device.pump_mode, *map(str, device.display()))
            if moment >= due[code, "heartbeat"]:
                publish(device, "heartbeat", device.heartbeat())
                due[code, "heartbeat"] = moment + device.config["heartbeat_interval_seconds"]
                shown.pop(code, None)
            if shown.get(code) != state:
                publish(device, "reported", device.reported())
                shown[code] = state


if __name__ == "__main__":
    main()
