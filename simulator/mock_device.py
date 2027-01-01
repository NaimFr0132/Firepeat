"""Perangkat tiruan: meniru sensor, LCD, pompa, interlock lokal, dan ACK sebuah node."""
import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path

PUMP_MAX_SECONDS = 60
PUMP_COOLDOWN_SECONDS = 10
TARGETS = {
    "dry_soil": {"soil": 17, "temperature": 37.5, "humidity": 41, "smoke": 18},
    "flame_alert": {"soil": 12, "temperature": 46, "humidity": 29, "smoke": 76},
}
CHANNEL_VALUE = {"mq-1": "smoke", "soil-1": "soil"}


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


class MockDevice:
    def __init__(self, code: str, base: dict, config: dict, has_pump: bool, state_dir: Path | None = None,
                 clock=time.time):
        self.code, self.base, self.clock, self.has_pump = code, base, clock, has_pump
        self.values = dict(base)
        self.scenario = "normal"
        self.config, self.config_version = config, 1
        self.state_file = state_dir / f"{code}.json" if state_dir else None
        if self.state_file and self.state_file.exists():
            saved = json.loads(self.state_file.read_text())
            self.config, self.config_version = saved["config"], saved["version"]
        self.custom_until = 0.0
        self.pump, self.pump_mode = "OFF", "OFF"
        self.pump_until = self.cooldown_until = 0.0
        self.acks: dict[str, dict] = {}
        self.started = clock()
        self.boot, self.seq = f"boot{int(self.started)}", 0

    # ---------- pesan ----------
    def envelope(self, prefix: str, **extra) -> dict:
        self.seq += 1
        return {"schema_version": 1, "message_id": f"{prefix}-{self.boot}-{self.seq}", "device_code": self.code,
                "observed_at": iso(self.clock()), "time_quality": "SYNCED", "rssi_dbm": random.randint(-88, -62),
                **extra}

    def telemetry(self) -> dict:
        v = self.values
        cal = {"calibration_version": 1}

        def reading(sensor, channel, value, **extra):
            return {"sensor_code": sensor, "channel_code": channel, "value_num": round(value, 1),
                    "quality": "VALID", **extra}
        return self.envelope("tm", boot_id=self.boot, seq=self.seq, config_version=self.config_version, readings=[
            reading("mq-1", "index", v["smoke"], raw_value=round(v["smoke"] * 40.95), **cal),
            reading("dht-1", "temperature", v["temperature"]),
            reading("dht-1", "humidity", v["humidity"]),
            {"sensor_code": "flame-1", "channel_code": "detected", "value_bool": self.flame, "quality": "VALID"},
            reading("soil-1", "index", v["soil"], raw_value=round(3200 - v["soil"] * 19), **cal),
        ])

    def heartbeat(self) -> dict:
        return self.envelope("hb", config_version=self.config_version, firmware_version="simulator-0.1.0",
                             uptime_s=round(self.clock() - self.started))

    def reported(self) -> dict:
        lines, mode = self.display()
        actuators = [{"actuator_code": "lcd-1", "state": "ACTIVE", "mode": mode, "displayed_lines": lines}]
        if self.has_pump:
            actuators.append({"actuator_code": "pump-1", "state": self.pump, "mode": self.pump_mode,
                              "feedback": "RELAY_REPORTED"})
        return self.envelope("st", actuators=actuators)

    # ---------- keadaan ----------
    @property
    def flame(self) -> bool:
        return self.scenario == "flame_alert" and self.values["smoke"] > 45

    @property
    def muted(self) -> bool:
        return self.scenario == "offline"

    def rule_breached(self, rule: dict) -> bool:
        key = CHANNEL_VALUE.get(rule["sensor_code"], rule["channel_code"])
        if rule["direction"] == "TRUE":
            return self.flame
        value = self.values[key]
        return value >= rule["threshold"] if rule["direction"] == "HIGH" else value <= rule["threshold"]

    def display(self) -> tuple[list[str], str]:
        """Bahaya dan peringatan lokal selalu mengalahkan pesan khusus."""
        lcd = self.config["lcd"]
        if self.flame:
            return lcd["profiles"]["DANGER"], "AUTO"
        if any(self.rule_breached(r) for r in self.config["sensor_rules"]):
            return lcd["profiles"]["WARNING"], "AUTO"
        if lcd["mode"] == "CUSTOM" and self.clock() < self.custom_until:
            return lcd["custom_lines"], "CUSTOM"
        return lcd["profiles"]["NORMAL"], "AUTO"

    def step(self, dt: float):
        target = TARGETS.get(self.scenario, self.base)
        for key, value in self.values.items():
            goal = min(target[key] + 30, 85) if key == "soil" and self.pump == "ON" else target[key]
            moved = value + (goal - value) * min(dt / 12, 1) + random.gauss(0, 0.07)
            self.values[key] = min(max(moved, 0), 100)
        now = self.clock()
        if self.pump == "ON" and now >= self.pump_until:
            self.stop_pump()
        if self.pump_mode == "AUTO" and self.pump == "OFF" and now >= self.cooldown_until:
            soil = [r for r in self.config["sensor_rules"] if r["sensor_code"] == "soil-1"]
            if any(self.rule_breached(r) for r in soil):
                self.pump, self.pump_until = "ON", now + 20

    def stop_pump(self):
        if self.pump == "ON":
            self.cooldown_until = self.clock() + PUMP_COOLDOWN_SECONDS
        self.pump = "OFF"

    # ---------- perintah ----------
    def handle(self, command: dict) -> dict:
        known = self.acks.get(command["command_id"])
        if known:  # pengiriman ulang QoS 1: ulangi ACK, jangan jalankan lagi
            return known
        status, reason = self.execute(command)
        ack = self.envelope("ack", command_id=command["command_id"], status=status, reason_code=reason,
                            applied_config_version=self.config_version)
        self.acks[command["command_id"]] = ack
        if len(self.acks) > 200:
            self.acks.pop(next(iter(self.acks)))
        return ack

    def execute(self, command: dict) -> tuple[str, str | None]:
        kind, payload, now = command["command_type"], command.get("payload") or {}, self.clock()
        if kind == "PUMP_STOP" and self.has_pump:  # STOP tidak pernah ditolak karena waktu
            self.stop_pump()
            return "APPLIED", None
        if datetime.fromisoformat(command["expires_at"]).timestamp() <= now:
            return "REJECTED", "EXPIRED"
        if kind == "APPLY_CONFIG":
            if payload["config_version"] <= self.config_version:
                return "REJECTED", "STALE_VERSION"
            self.config, self.config_version = payload["settings"], payload["config_version"]
            self.custom_until = now + self.config["lcd"]["custom_expire_seconds"]
            if self.state_file:
                temporary = self.state_file.with_suffix(".tmp")
                temporary.write_text(json.dumps({"config": self.config, "version": self.config_version}))
                temporary.replace(self.state_file)
            return "APPLIED", None
        if kind == "SIM_SCENARIO":
            self.scenario = payload["scenario"]
            return "APPLIED", None
        if kind == "PUMP_SET_MODE" and self.has_pump:
            self.stop_pump()
            self.pump_mode = payload["mode"]
            return "APPLIED", None
        if kind == "PUMP_START" and self.has_pump:
            if self.pump_mode != "MANUAL" or now < self.cooldown_until or self.pump != "OFF":
                return "REJECTED", "INTERLOCK"
            if not 0 < payload.get("duration_seconds", 0) <= PUMP_MAX_SECONDS:
                return "REJECTED", "INVALID_DURATION"
            self.pump, self.pump_until = "ON", now + payload["duration_seconds"]
            return "APPLIED", None
        return "REJECTED", "UNSUPPORTED"
