#!/usr/bin/env bash
# Switch .env between the testnet and mainnet profiles (policy contract on HSK Chain 133 vs 177).
# Payments stay on HSP's QA rail (Base Sepolia) either way; only the AgentSpendPolicy chain changes.
# Usage: npm run network -- testnet|mainnet     (keeps .env.testnet / .env.mainnet as the saved profiles)
set -euo pipefail
cd "$(dirname "$0")/.."
NET=${1:?testnet|mainnet}
cur=$(grep -E '^NETWORK=' .env | cut -d= -f2 | awk '{print $1}')
cp .env ".env.$cur"                                   # save the current profile (with any SPEND_POLICY_ADDRESS it has)
if [ ! -f ".env.$NET" ]; then
  [ "$NET" = mainnet ] || { echo "no .env.$NET"; exit 1; }
  sed -E -e 's|^NETWORK=[^ #]*|NETWORK=mainnet|' -e 's|^HSK_CHAIN_ID=[^ #]*|HSK_CHAIN_ID=177|' \
    -e 's|^HSK_RPC_URL=[^ #]*|HSK_RPC_URL=https://mainnet.hsk.xyz|' -e 's|^SPEND_POLICY_ADDRESS=[^ #]*|SPEND_POLICY_ADDRESS=|' \
    -e 's|^DECIDER=[^ #]*|DECIDER=llm|' .env > .env.mainnet
fi
cp ".env.$NET" .env
echo "now on $NET: chain $(grep -E '^HSK_CHAIN_ID=' .env | cut -d= -f2 | awk '{print $1}'), policy $(grep -E '^SPEND_POLICY_ADDRESS=' .env | cut -d= -f2 | awk '{print $1}')"
grep -qE '^ANTHROPIC_API_KEY=.' .env || [ "$NET" = testnet ] || echo "NOTE: mainnet requires ANTHROPIC_API_KEY (DECIDER=llm) in .env"
