"""Menulis OpenAPI dan skema MQTT dari kode, supaya kontrak tidak menyimpang dari implementasi."""
import json
import sys
from pathlib import Path

from app.main import app
from app.modules.commands import AckIn
from app.modules.telemetry import HeartbeatIn, ReportedIn, TelemetryIn

root = Path(sys.argv[1])
(root / "mqtt").mkdir(parents=True, exist_ok=True)


def write(path, data):
    path.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n", encoding="utf8", newline="\n")


write(root / "openapi.json", app.openapi())
for name, model in {"telemetry": TelemetryIn, "heartbeat": HeartbeatIn, "reported": ReportedIn, "ack": AckIn}.items():
    write(root / "mqtt" / f"{name}.schema.json", model.model_json_schema())
