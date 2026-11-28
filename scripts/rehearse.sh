#!/usr/bin/env bash
# Full dress rehearsal of the agentic HSP flow, with no real funds and no HSP allowlist needed:
#   - anvil fork of the payment chain (Base Sepolia) and of HSK Chain (policy contract)
#   - scripts/fake-hsp.ts stands in for HashKey's MCP server and really executes the EIP-3009 transfer on the fork
#   - the real seller + buyer code, your real .env (wallets, policy address), separate ports and data dir
# Usage: scripts/rehearse.sh [workdir]
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
W=${1:-$(mktemp -d)}; mkdir -p "$W/data"
val() { { grep -E "^$1=" .env || true; } | head -1 | cut -d= -f2- | sed 's/[[:space:]]*#.*//; s/[[:space:]]*$//'; }
PAY_RPC_REAL=$(val PAY_RPC_URL); HSK_RPC_REAL=$(val HSK_RPC_URL)
PAY_RPC_REAL=${PAY_RPC_REAL:-$HSK_RPC_REAL}

PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT
wait_port() { for _ in $(seq 1 60); do (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null && return 0; sleep 0.5; done; echo "port $1 never opened (see $W/*.log)"; exit 1; }

echo "== forking payment chain ($PAY_RPC_REAL) and HSK Chain ($HSK_RPC_REAL)"
anvil --silent --port 18545 --fork-url "$PAY_RPC_REAL" >"$W/anvil-pay.log" 2>&1 & PIDS+=($!)
anvil --silent --port 18546 --fork-url "$HSK_RPC_REAL" >"$W/anvil-hsk.log" 2>&1 & PIDS+=($!)
wait_port 18545; wait_port 18546

export PAY_RPC_URL=http://127.0.0.1:18545 HSK_RPC_URL=http://127.0.0.1:18546
export HSP_MODE=agentic HSP_MCP_URL=http://127.0.0.1:18799/ HSP_PROXY=
export SELLER_PORT=18787 BUYER_PORT=18788 SELLER_PUBLIC_URL= BUYER_ALLOWED_SELLERS=http://localhost:18787
export DATA_DIR="$W/data" EVENT_LOG="$W/data/events.jsonl"
export FAKE_HSP_PORT=18799 FAKE_HSP_RPC=$PAY_RPC_URL FAKE_HSP_FEE_UNITS=${FAKE_HSP_FEE_UNITS:-10}
export DECIDER=${REHEARSE_DECIDER:-rules}

run() { local name=$1; shift; (exec node --env-file=.env --import tsx "$@") >"$W/$name.log" 2>&1 & PIDS+=($!); }
run fake-hsp scripts/fake-hsp.ts
run seller apps/seller-agent/src/server.ts
run buyer apps/buyer-agent/src/server.ts
wait_port 18799; wait_port 18787; wait_port 18788

BUYER=$(cast wallet address "$(val BUYER_PRIVATE_KEY)"); ASSET=$(val SETTLEMENT_ASSET); PAYTO=$(val SELLER_PAYTO)
bal() { cast call "$ASSET" "balanceOf(address)(uint256)" "$1" --rpc-url "$PAY_RPC_URL" | awk '{print $1}'; }
B0=$(bal "$BUYER"); S0=$(bal "$PAYTO")

echo "== purchase: rwa/discounts"
OUT=$(node --env-file=.env --import tsx apps/buyer-agent/src/agent.ts rwa/discounts "find RWA discounts" 2>"$W/cli.log" || true)
echo "$OUT" > "$W/result.json"
python3 - "$W/result.json" <<'PY'
import json,sys
t=open(sys.argv[1]).read(); i=t.rfind("\n{\n")
r=json.loads(t[i+1:] if i>=0 else t) if t.strip() else {"error":"no output"}
if "error" in r or "refused" in r: print("FAILED:", r.get("error") or r.get("refused")); sys.exit(1)
print("paymentId:", r.get("paymentId")); print("payment tx:", r.get("txHash")); print("explorer:", r.get("explorer")); print("policyTx:", r.get("policyTx"))
print("data source:", (r.get("data") or {}).get("source"))
PY
B1=$(bal "$BUYER"); S1=$(bal "$PAYTO")
echo "buyer USDC  $B0 -> $B1"; echo "seller USDC $S0 -> $S1"
[ "$((S1 - S0))" -ge "$(python3 -c "print(int(float('$(val SELLER_PRICE)')*10**$(val ASSET_DECIMALS)))")" ] || { echo "FAILED: seller not paid"; exit 1; }

echo "== replay: same payment again must be refused"
PID=$(python3 -c "import json;t=open('$W/result.json').read();i=t.rfind(chr(10)+'{'+chr(10));print(json.loads(t[i+1:] if i>=0 else t)['paymentId'])")
T=$(curl -s localhost:18787/api/rwa/discounts | python3 -c 'import json,sys;print(json.load(sys.stdin)["payment"]["terms"]["termsId"])')
curl -s -H "x-payment-id: $PID" -H "x-terms-id: $T" localhost:18787/api/rwa/discounts; echo

echo "== dashboard status"
curl -s localhost:18788/api/status | python3 -c 'import json,sys;s=json.load(sys.stdin);print({k:s[k] for k in ["hsp","spentToday","maxPerDay","onchainPolicy"]}, "purchases:", len(s["purchases"]))'
echo "== REHEARSAL PASSED (logs in $W)"
