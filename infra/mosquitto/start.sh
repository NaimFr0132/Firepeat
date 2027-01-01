#!/bin/sh
set -e
mkdir -p /mosquitto/run
rm -f /mosquitto/run/passwd
mosquitto_passwd -b -c /mosquitto/run/passwd worker "$MQTT_PASSWORD"
mosquitto_passwd -b /mosquitto/run/passwd simulator "$MQTT_SIM_PASSWORD"
# MQTT_DEVICES="node-01:sandi1,node-02:sandi2", nama akun = kode perangkat di site LIVE
echo "$MQTT_DEVICES" | tr ',' '\n' | while IFS=: read -r name password; do
  case "$name" in ""|worker|simulator) continue ;; esac
  [ -n "$password" ] && mosquitto_passwd -b /mosquitto/run/passwd "$name" "$password"
done
cp /config/acl /mosquitto/run/acl
chown -R mosquitto:mosquitto /mosquitto/run
chmod 0700 /mosquitto/run/passwd /mosquitto/run/acl
exec mosquitto -c /config/mosquitto.conf
