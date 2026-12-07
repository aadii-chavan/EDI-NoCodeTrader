#!/usr/bin/env bash
# Runs on the droplet when `npm run demo` ends. Stops the demo's server,
# unless a live run is in progress (exit 21: then nothing is stopped).
set -u
. "$(dirname "$0")/server-pid.sh"

if [ -z "$(server_pid)" ]; then
  rm -f "$PIDF"
  echo "No demo server running."
  exit 0
fi
if [ -r /etc/nct/env ]; then
  set -a
  . /etc/nct/env
  set +a
fi
cd "$SERVER" || exit 10
node --import tsx scripts/live-runs.ts --gate stop || exit $?
stop_server
