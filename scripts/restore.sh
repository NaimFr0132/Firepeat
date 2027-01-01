#!/bin/sh
# Pemakaian: restore.sh FILE [basis_data]. Bawaan menimpa basis data aplikasi.
set -e
cd "$(dirname "$0")/.."
[ -s "$1" ] || { echo "File cadangan tidak ditemukan"; exit 1; }
. scripts/db.sh
target="${2:-firepeat}"
if [ "$target" = firepeat ]; then
  printf 'Data saat ini akan ditimpa. Ketik PULIHKAN untuk lanjut: '
  read -r answer
  [ "$answer" = PULIHKAN ] || { echo Dibatalkan; exit 1; }
  docker compose stop api worker
fi
new_db "$target"
pg pg_restore -d "$target" --no-comments --exit-on-error < "$1"
[ "$target" != firepeat ] || docker compose start api worker
echo "Dipulihkan ke $target"
