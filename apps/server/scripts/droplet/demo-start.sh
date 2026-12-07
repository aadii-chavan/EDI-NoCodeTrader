#!/usr/bin/env bash
# Runs on the droplet for `npm run demo`. Reads the API token from stdin
# (never from the command line), loads /etc/nct/env (read only: this script
# never edits it, DRY_RUN or DHAN_ENV), and starts the API server in the
# background, logging to ~/server.log.
#
# Exit codes: 10 not deployed, 11 no /etc/nct/env, 12 no token,
# 20 a live run needs attention, 21 a live run is in progress on the running
# server, 22 the server exited at once.
set -u
. "$(dirname "$0")/server-pid.sh"

IFS= read -r NCT_API_TOKEN || true
[ -n "${NCT_API_TOKEN:-}" ] || { echo "No API token on stdin."; exit 12; }
[ -f "$SERVER/src/index.ts" ] && [ -d "$SERVER/node_modules" -o -d "$APP/node_modules" ] || {
  echo "~/nocodetrader is not deployed on the droplet: run npm run demo -- --deploy"
  exit 10
}
[ -r /etc/nct/env ] || { echo "/etc/nct/env is missing or not readable by $(id -un)."; exit 11; }

set -a
. /etc/nct/env
set +a
# After /etc/nct/env, so this run's token (and the tunnel's port) win.
export NCT_API_TOKEN
export PORT=8787
export NODE_OPTIONS=--max-old-space-size=900

cd "$SERVER" || exit 10
running=""
[ -n "$(server_pid)" ] && running="--server-running"
node --import tsx scripts/live-runs.ts --gate start $running || exit $?

stop_server
nohup node --import tsx src/index.ts > "$LOG" 2>&1 < /dev/null &
pid=$!
echo "$pid" > "$PIDF"
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then
  rm -f "$PIDF"
  echo "The server exited at once. Last lines of ~/server.log:"
  tail -n 20 "$LOG"
  exit 22
fi
echo "Server started (pid $pid), logging to ~/server.log."
