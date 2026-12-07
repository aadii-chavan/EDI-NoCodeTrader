# Sourced by demo-start.sh and demo-stop.sh on the droplet.
# The demo's server is the one process recorded in $PIDF, and only if it is
# still `node --import tsx src/index.ts` running from $SERVER. Nothing else
# is ever signalled (no pkill, no killall).

APP="$HOME/nocodetrader"
SERVER="$APP/apps/server"
PIDF="$APP/.nct-server.pid"
LOG="$HOME/server.log"

# Prints the pid of the demo's server if it is running, else nothing.
server_pid() {
  [ -f "$PIDF" ] || return 0
  local pid args
  pid=$(cat "$PIDF" 2>/dev/null)
  case "$pid" in '' | *[!0-9]*) return 0 ;; esac
  args=$(ps -o args= -p "$pid" 2>/dev/null) || return 0
  case "$args" in *"node --import tsx src/index.ts"*) ;; *) return 0 ;; esac
  if [ -d "/proc/$pid" ] && [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" != "$SERVER" ]; then return 0; fi
  echo "$pid"
}

# Stops the demo's server (TERM, then KILL after 10 s), exactly that pid.
stop_server() {
  local pid i
  pid=$(server_pid)
  if [ -z "$pid" ]; then
    rm -f "$PIDF"
    return 0
  fi
  kill "$pid" 2>/dev/null
  for i in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.5
  done
  if kill -0 "$pid" 2>/dev/null; then kill -9 "$pid" 2>/dev/null; fi
  rm -f "$PIDF"
  echo "Stopped the previous server (pid $pid)."
}
