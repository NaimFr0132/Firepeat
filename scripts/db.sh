# Dipakai skrip lain. DATABASE_URL terisi di .env berarti PostgreSQL laptop, kosong berarti container db.
. ./.env
if [ -n "$DATABASE_URL" ]; then
  PG_BIN="${PG_BIN:-/c/Program Files/PostgreSQL/18/bin}"
  pg() { tool=$1; shift; PGPASSWORD="$DB_PASSWORD" "$PG_BIN/$tool" -h localhost -U firepeat "$@"; }
  # PostGIS hanya bisa dipasang superuser, jadi basis data baru disalin dari template yang sudah memuatnya.
  TEMPLATE=firepeat_template
else
  pg() { tool=$1; shift; docker compose exec -T db "$tool" -U firepeat "$@"; }
  TEMPLATE=template0
fi
new_db() { pg dropdb --if-exists --force "$1"; pg createdb -T "$TEMPLATE" "$1"; }
