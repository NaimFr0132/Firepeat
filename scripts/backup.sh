#!/bin/sh
set -e
cd "$(dirname "$0")/.."
. scripts/db.sh
mkdir -p backups
file="backups/firepeat-$(date +%Y%m%d-%H%M%S).dump"
pg pg_dump -Fc firepeat > "$file.tmp"
mv "$file.tmp" "$file"
echo "$file"
