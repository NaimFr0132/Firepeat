#!/bin/sh
# Menghapus seluruh data FIREPEAT di komputer ini lalu mengisi ulang data demo.
set -e
cd "$(dirname "$0")/.."
if [ "$1" != "--ya" ]; then
  printf 'Semua data FIREPEAT akan dihapus, termasuk site LIVE. Ketik RESET untuk lanjut: '
  read -r answer
  [ "$answer" = RESET ] || { echo Dibatalkan; exit 1; }
fi
. scripts/db.sh
docker compose down
if [ -n "$DATABASE_URL" ]; then new_db firepeat; else docker volume rm -f firepeat_db; fi
docker volume rm -f firepeat_simstate firepeat_broker
docker compose up -d
