#!/usr/bin/env bash
# One command from "HashKey allowlisted us" to a real, recorded HSP payment:
#   tunnel -> access + schema check -> balances -> RWA Lens, seller, buyer -> one purchase -> links saved.
# Services keep running for the dashboard (http://localhost:8788). Stop them with: npm run stop
# Usage: npm run go-live [-- resource "goal"]      (default: rwa/discounts)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
RESOURCE=${1:-rwa/discounts}; GOAL=${2:-"Find tokenized RWAs trading at a discount to their peers"}
mkdir -p data/logs
# Environment wins over .env (same as node --env-file).
val() { if [ -n "${!1+x}" ]; then printf '%s' "${!1}"; else { grep -E "^$1=" .env || true; } | head -1 | cut -d= -f2- | sed 's/[[:space:]]*#.*//; s/[[:space:]]*$//'; fi; }
SPORT=$(val SELLER_PORT); SPORT=${SPORT:-8787}; BPORT=$(val BUYER_PORT); BPORT=${BPORT:-8788}
ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
die() { printf '  \033[31m✗ %s\033[0m\n' "$*"; exit 1; }
port_open() { (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null; }
wait_http() { for _ in $(seq 1 ${3:-60}); do curl -sf -o /dev/null --max-time 5 "$1" && return 0; sleep 1; done; die "$2 did not come up (see data/logs/)"; }

echo "== 1. config"
[ "$(val HSP_MODE)" = agentic ] || die "HSP_MODE must be agentic in .env"
NET=$(val NETWORK); PAY=$(val PAY_CHAIN_ID); HSK=$(val HSK_CHAIN_ID)
ok "network $NET, policy on HSK chain $HSK, payment on chain $PAY, policy $(val SPEND_POLICY_ADDRESS)"

echo "== 2. tunnel + HSP access"
if [ -n "$(val HSP_PROXY)" ]; then npm run -s hsp-tunnel >/dev/null || die "tunnel failed: ssh $(val HSP_TUNNEL_HOST)"; ok "tunnel up"; fi
if ! npm run -s hsp-check > data/logs/hsp-check.log 2>&1; then cat data/logs/hsp-check.log; die "HSP check failed (above)"; fi
grep -E "leaving from|ACCESS|chain" data/logs/hsp-check.log | sed 's/^/  /'

echo "== 3. balances"
BUYER=$(cast wallet address "$(val BUYER_PRIVATE_KEY)")
PAYRPC=$(val PAY_RPC_URL); HSKRPC=$(val HSK_RPC_URL); PAYRPC=${PAYRPC:-$HSKRPC}
USDC=$(cast call "$(val SETTLEMENT_ASSET)" "balanceOf(address)(uint256)" "$BUYER" --rpc-url "$PAYRPC" | awk '{print $1}')
NEED=$(python3 -c "print(int(float('$(val SELLER_PRICE)')*10**$(val ASSET_DECIMALS)*1.02))")
[ "$USDC" -ge "$NEED" ] || die "buyer $BUYER has $USDC USDC units on chain $PAY, needs $NEED"
ok "buyer USDC: $(python3 -c "print($USDC/10**$(val ASSET_DECIMALS))")"
GAS=$(cast balance "$BUYER" --rpc-url "$HSKRPC")
[ "$GAS" -gt 1000000000000000 ] || die "buyer needs a little HSK for recordSpend on chain $HSK (has $GAS wei)"
ok "buyer HSK gas: $(cast from-wei "$GAS")"

echo "== 4. services"
start() { local name=$1 port=$2; shift 2
  if port_open "$port"; then ok "$name already on :$port"; return; fi
  (HSP_TRACE="$ROOT/data/hsp-trace.jsonl" nohup "$@" > "data/logs/$name.log" 2>&1 & echo $! > "data/logs/$name.pid")
}
LENS=$(val RWA_LENS_URL); LENS=${LENS:-http://localhost:8080}
LENSPORT=$(python3 -c "from urllib.parse import urlparse as u;print(u('$LENS').port or 80)")
# RWA Lens' own .env says PORT=8787 (= our seller): start it on the port RWA_LENS_URL points at instead.
if [ -d ../rwa-lens ] && ! port_open "$LENSPORT"; then
  (cd ../rwa-lens && NODE_ENV=production env -u DATA_DIR -u EVENT_LOG PORT="$LENSPORT" nohup node_modules/.bin/tsx server/index.ts > "$ROOT/data/logs/rwa-lens.log" 2>&1 & echo $! > "$ROOT/data/logs/rwa-lens.pid")
fi
start seller "$SPORT" node --env-file=.env --import tsx apps/seller-agent/src/server.ts
start buyer "$BPORT" node --env-file=.env --import tsx apps/buyer-agent/src/server.ts
wait_http "http://localhost:$SPORT/health" seller
wait_http "http://localhost:$BPORT/api/status" buyer
if wait_http "$LENS/api/overview" "RWA Lens" 90 2>/dev/null; then ok "RWA Lens live data"; else echo "  ! RWA Lens not up: seller will serve its labelled sample data"; fi
ok "seller + buyer up; dashboard http://localhost:$BPORT"

echo "== 5. purchase: $RESOURCE (HSP trace -> data/hsp-trace.jsonl)"
OUT=$(HSP_TRACE="$ROOT/data/hsp-trace.jsonl" node --env-file=.env --import tsx apps/buyer-agent/src/agent.ts "$RESOURCE" "$GOAL" 2>data/logs/purchase.err || true)
printf '%s\n' "$OUT" > data/logs/purchase.out
python3 - data/logs/purchase.out "$NET" "$RESOURCE" <<'PY'
import json, sys, datetime
t = open(sys.argv[1]).read(); i = t.rfind("\n{\n")
try: r = json.loads(t[i+1:] if i >= 0 else t)
except Exception: print("  ✗ no result; see data/logs/purchase.out and purchase.err"); sys.exit(1)
if "pending" in r: print(f"  … {r['pending']} ({r['paymentId']}). Run go-live again later to redeem it."); sys.exit(1)
if "error" in r or "refused" in r or "declined" in r:
    print("  ✗", r.get("error") or r.get("refused") or r.get("declined")); print("    HSP request/reply log: data/hsp-trace.jsonl"); sys.exit(1)
print("  ✓ paid + delivered:", r.get("resource"), "| data:", (r.get("data") or {}).get("source"))
print("    payment tx:", r.get("explorer")); print("    policy tx: ", r.get("policyTx"))
row = f"| {datetime.datetime.now().strftime('%Y-%m-%d %H:%M')} | {sys.argv[2]} | {sys.argv[3]} | `{r.get('paymentId')}` | {r.get('explorer')} | {r.get('policyTx') or '-'} |\n"
path = "docs/LIVE_RUNS.md"
try: open(path).close()
except FileNotFoundError:
    open(path, "w").write("# Live HSP payments (written by `npm run go-live`)\n\n| When | Network | Resource | HSP payment id | Payment tx | Policy tx (HSK Chain) |\n|---|---|---|---|---|---|\n")
open(path, "a").write(row); print("    recorded in docs/LIVE_RUNS.md")
PY
echo "== done. Dashboard: http://localhost:$BPORT   Stop: npm run stop"
