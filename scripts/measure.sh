#!/bin/sh
cd "$(dirname "$0")/.."
. ./.env
MSYS_NO_PATHCONV=1 docker compose exec -T -e MQTT_SIM_PASSWORD="$MQTT_SIM_PASSWORD" api python -m scripts.measure
