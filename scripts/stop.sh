#!/usr/bin/env bash
# Stops what `npm run go-live` started (seller, buyer, RWA Lens) and the HSP tunnel.
cd "$(dirname "$0")/.."
for f in data/logs/*.pid; do [ -f "$f" ] || continue; pid=$(cat "$f"); kill $(pstree -p "$pid" 2>/dev/null | grep -o '([0-9]\+)' | tr -d '()' | grep -v "^$pid$") 2>/dev/null; kill "$pid" 2>/dev/null && echo "stopped $(basename "$f" .pid) ($pid)"; rm -f "$f"; done
pkill -f "[s]sh .*-D 127.0.0.1:${HSP_TUNNEL_PORT:-1080}" && echo "tunnel closed" || true
