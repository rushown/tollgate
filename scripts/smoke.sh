#!/usr/bin/env bash
# End-to-end smoke test in mock mode with throwaway keys. No funds, no LLM calls.
# Usage: scripts/smoke.sh [workdir]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
W=${1:-$(mktemp -d)}; mkdir -p "$W"
key() { cast wallet new --json | python3 -c 'import json,sys;print(json.load(sys.stdin)[0]["private_key"])'; }
SK=$(key); SA=$(cast wallet address "$SK"); BK=$(key)
cat > "$W/.env" <<ENV
NETWORK=testnet
HSK_RPC_URL=https://testnet.hsk.xyz
HSK_CHAIN_ID=133
SETTLEMENT_ASSET=0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6
ASSET_DECIMALS=6
HSP_MODE=mock
DATA_DIR=$W/data
EVENT_LOG=$W/data/events.jsonl
SELLER_PORT=18787
SELLER_PRIVATE_KEY=$SK
SELLER_PAYTO=$SA
SELLER_PRICE=0.05
RWA_LENS_URL=${RWA_LENS_URL:-http://localhost:18080}
BUYER_PORT=18788
BUYER_PRIVATE_KEY=$BK
BUYER_ALLOWED_SELLERS=http://localhost:18787,http://localhost:8790
BUYER_ALLOWED_PAYTO=$SA
BUYER_MAX_PER_TX=0.10
BUYER_MAX_PER_DAY=0.17
BUYER_ADMIN_TOKEN=smoke-test-admin-token-123
DECIDER=rules
ENV
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
run() { (cd "$ROOT/$1" && exec node --env-file="$W/.env" --import tsx "$2") >"$W/$(basename "$1").log" 2>&1 & PIDS+=($!); }
cli() { (cd "$ROOT/apps/buyer-agent" && node --env-file="$W/.env" --import tsx src/agent.ts "$@") 2>/dev/null | python3 -c 'import json,sys; t=sys.stdin.read(); i=t.rfind("\n{\n"); print(json.dumps(json.loads(t[i+1:] if i>=0 else t))[:300])' || true; }
run apps/seller-agent src/server.ts
run apps/buyer-agent src/server.ts
(cd "$ROOT" && exec node --env-file="$W/.env" --import tsx scripts/evil-seller.ts) >"$W/evil.log" 2>&1 & PIDS+=($!)
sleep 4
echo "== 1. evil: terms signed by attacker, payTo swapped";      cli --seller http://localhost:8790 rwa/swap
echo "== 2. evil: HSP proxy asks to sign transfer to attacker";   cli --seller http://localhost:8790 rwa/bait
echo "== 3. happy path (pays 0.05, gets RWA data)";               cli rwa/discounts
echo "== 4. second purchase";                                     cli rwa/top
echo "== 5. over daily cap 0.17 (0.05 reserved by step 2) -> refused"; cli rwa/overview
echo "== 5b. restart seller; buyer state persists (still capped)"; kill "${PIDS[0]}"; sleep 1; run apps/seller-agent src/server.ts; sleep 3; cli rwa/overview
echo "== 6. replay a used paymentId";                           PID=$(grep '"settled"' "$W/data/events.jsonl" | head -1 | python3 -c 'import json,sys;print(json.load(sys.stdin)["paymentId"])'); T=$(curl -s localhost:18787/api/rwa/top | python3 -c 'import json,sys;print(json.load(sys.stdin)["payment"]["terms"]["termsId"])'); curl -s -H "x-payment-id: $PID" -H "x-terms-id: $T" localhost:18787/api/rwa/top; echo
echo "== 7. forged paymentId";                                  curl -s -H "x-payment-id: mock_p_forged" -H "x-terms-id: $T" localhost:18787/api/rwa/top; echo
echo "== 8. buyer edits price before mandate -> seller refuses"; curl -s localhost:18787/api/rwa/top > "$W/q.json"; python3 -c "import json;d=json.load(open('$W/q.json'))['payment']['terms'];d['amount']='1';print(json.dumps({'terms':d,'payer':'0x'+'11'*20}))" | curl -s -X POST -H 'content-type: application/json' -d @- localhost:18787/hsp/mandates; echo
echo "== 9. dashboard + auth";                                  curl -s -o /dev/null -w "GET / -> %{http_code}\n" localhost:18788/; curl -s -o /dev/null -w "POST /api/chat no token -> %{http_code}\n" -X POST localhost:18788/api/chat -d '{}'; curl -s localhost:18788/api/status | head -c 200; echo
echo "== logs in $W"
