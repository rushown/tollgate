#!/usr/bin/env bash
# Opens a local SOCKS5 tunnel so HSP calls leave from a server with a fixed, allowlisted IP.
# Usage: HSP_TUNNEL_HOST=root@1.2.3.4 scripts/hsp-tunnel.sh   (then set HSP_PROXY=socks5://127.0.0.1:1080)
set -euo pipefail
[ -f .env ] && HSP_TUNNEL_HOST="${HSP_TUNNEL_HOST:-$(grep -E '^HSP_TUNNEL_HOST=' .env | cut -d= -f2 | awk '{print $1}')}"
: "${HSP_TUNNEL_HOST:?set HSP_TUNNEL_HOST=user@server}"
PORT="${HSP_TUNNEL_PORT:-1080}"
if curl -s --max-time 5 --socks5-hostname "127.0.0.1:$PORT" -o /dev/null https://api.ipify.org; then
  echo "tunnel already up on 127.0.0.1:$PORT (exit IP $(curl -s --max-time 5 --socks5-hostname 127.0.0.1:$PORT https://api.ipify.org))"; exit 0
fi
ssh -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -f -N -D "127.0.0.1:$PORT" "$HSP_TUNNEL_HOST"
echo "tunnel up on 127.0.0.1:$PORT, exit IP $(curl -s --max-time 10 --socks5-hostname 127.0.0.1:$PORT https://api.ipify.org)"
