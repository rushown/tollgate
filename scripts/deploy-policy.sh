#!/usr/bin/env bash
# Deploy + configure AgentSpendPolicy and write SPEND_POLICY_ADDRESS into .env.
# Usage: scripts/deploy-policy.sh testnet|mainnet
# Deployer: foundry keystore "tollgate-deployer" (password in ~/.foundry/tollgate-deployer.pass). It must hold HSK for gas.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=${1:-testnet}
ACCOUNT=${DEPLOYER_ACCOUNT:-tollgate-deployer}
PASS=${DEPLOYER_PASSWORD_FILE:-$HOME/.foundry/tollgate-deployer.pass}
ENV_FILE=${ENV_FILE:-.env}
get() { grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- | sed 's/[[:space:]]*#.*//; s/[[:space:]]*$//'; }
if [ "$NET" = mainnet ]; then RPC=https://mainnet.hsk.xyz; WANT=177; else RPC=$(get HSK_RPC_URL); WANT=133; fi
RPC=${RPC_OVERRIDE:-$RPC}
[ "$(cast chain-id --rpc-url "$RPC")" = "$WANT" ] || { echo "RPC $RPC is not chain $WANT"; exit 1; }
OWNER=$(cast wallet address --account "$ACCOUNT" --password-file "$PASS")
AGENT=$(cast wallet address "$(get BUYER_PRIVATE_KEY)")
PAYEE=$(get SELLER_PAYTO)
DEC=$(get ASSET_DECIMALS); DEC=${DEC:-6}
to_units() { python3 -c "from decimal import Decimal as D;print(int(D('$1')*10**$DEC))"; }
MAX_TX=$(to_units "$(get BUYER_MAX_PER_TX)"); MAX_DAY=$(to_units "$(get BUYER_MAX_PER_DAY)")
BAL=$(cast balance "$OWNER" --rpc-url "$RPC")
echo "network=$NET owner=$OWNER balance=$BAL wei agent=$AGENT payee=$PAYEE perTx=$MAX_TX perDay=$MAX_DAY"
[ "$BAL" != 0 ] || { echo "deployer has no HSK for gas: fund $OWNER"; exit 1; }
cd contracts
OUT=$(POLICY_OWNER=$OWNER HSK_RPC_URL=$RPC forge script script/Deploy.s.sol --rpc-url "$RPC" --broadcast \
  --account "$ACCOUNT" --password-file "$PASS" --sender "$OWNER" 2>&1) || { echo "$OUT"; exit 1; }
POLICY=$(echo "$OUT" | grep -oE "AgentSpendPolicy: 0x[0-9a-fA-F]{40}" | awk '{print $2}')
[ -n "$POLICY" ] || { echo "$OUT"; exit 1; }
echo "AgentSpendPolicy deployed at $POLICY"
POLICY=$POLICY AGENT=$AGENT PAYEE=$PAYEE MAX_PER_TX=$MAX_TX MAX_PER_DAY=$MAX_DAY HSK_RPC_URL=$RPC \
  forge script script/Setup.s.sol --rpc-url "$RPC" --broadcast --account "$ACCOUNT" --password-file "$PASS" --sender "$OWNER" >/dev/null
# Publish the source on the explorer so judges can read it (best effort; never fails the deploy).
if [ "$NET" = mainnet ]; then VURL=https://hashkey.blockscout.com/api/; else VURL=https://testnet-explorer.hsk.xyz/api/; fi
if [ -z "${RPC_OVERRIDE:-}" ]; then
  timeout 180 forge verify-contract "$POLICY" src/AgentSpendPolicy.sol:AgentSpendPolicy --chain-id "$WANT" --verifier blockscout \
    --verifier-url "$VURL" --constructor-args "$(cast abi-encode 'constructor(address)' "$OWNER")" --watch >/dev/null 2>&1 \
    && echo "source verified on ${VURL%/api/}" || echo "WARNING: explorer verification failed; retry later (see docs/DEPLOY.md)"
fi
cd ..
sed -i "s|^SPEND_POLICY_ADDRESS=[^ #]*|SPEND_POLICY_ADDRESS=$POLICY|" "$ENV_FILE"
echo "configured: canSpend(agent, payee, 1 unit) = $(cast call "$POLICY" 'canSpend(address,address,uint256)(bool,bytes4)' "$AGENT" "$PAYEE" 1 --rpc-url "$RPC" 2>/dev/null || echo '?')"
echo "SPEND_POLICY_ADDRESS=$POLICY written to $ENV_FILE"
