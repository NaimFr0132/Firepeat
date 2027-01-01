#!/bin/sh
# Memakai basis data terpisah firepeat_test, data demo tidak tersentuh.
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
run() { docker compose run --rm --no-deps -T -u root -v ./backend:/srv/work -v ./simulator:/sim:ro -v ./data:/data -w "$1" migrate python -m pytest -q -p no:cacheprovider -W ignore; }
run /srv/work & a=$!
run /sim & b=$!
wait $a; x=$?; wait $b; y=$?
exit $((x + y))
