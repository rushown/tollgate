# Deploy: testnet → mainnet

Prizes require **HSK Chain mainnet**. Do testnet first, the same way.

## 0. Wallets (never paste private keys on the command line)
```bash
cast wallet import deployer --interactive     # owner of AgentSpendPolicy (your safe wallet)
cast wallet new                               # buyer agent key -> BUYER_PRIVATE_KEY in .env
cast wallet new                               # seller key -> SELLER_PRIVATE_KEY; SELLER_PAYTO = its address (or yours)
```
Fund the buyer with a little HSK (gas for `recordSpend`) and a few USDC. Testnet: use the faucet in the hackathon's
"Testnet Faucet & Tokens" tab.

## 1. Verify token details (EIP-712 domain must match the token)
```bash
cast call $SETTLEMENT_ASSET "name()(string)"    --rpc-url $HSK_RPC_URL   # -> TOKEN_NAME
cast call $SETTLEMENT_ASSET "version()(string)" --rpc-url $HSK_RPC_URL   # -> TOKEN_VERSION
cast call $SETTLEMENT_ASSET "decimals()(uint8)" --rpc-url $HSK_RPC_URL   # -> ASSET_DECIMALS
```

## 2. Deploy + configure AgentSpendPolicy
```bash
cd contracts
POLICY_OWNER=$(cast wallet address --account deployer) \
  forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast --account deployer
# copy the printed address -> SPEND_POLICY_ADDRESS
POLICY=0x... AGENT=<buyer address> PAYEE=<SELLER_PAYTO> MAX_PER_TX=100000 MAX_PER_DAY=1000000 \
  forge script script/Setup.s.sol --rpc-url hsk_testnet --broadcast --account deployer
```
For mainnet use `--rpc-url hsk_mainnet` and set `NETWORK=mainnet`, `HSK_CHAIN_ID=177`, mainnet USDC address.
Verify the contract on the explorer (Blockscout) so judges can read it.

## 3. HSP live mode
1. Register as an HSP merchant (HashFans → HSP user manual) and get the app key, app secret and merchant signing key.
2. `.env`: `HSP_MODE=live`, `HSP_BASE_URL`, `HSP_APP_KEY`, `HSP_APP_SECRET`, `HSP_MERCHANT_PRIVATE_KEY`.
3. Expose the seller so HSP can deliver webhooks: `cloudflared tunnel --url http://localhost:8787`, then set
   `SELLER_PUBLIC_URL` to that URL and register `<url>/webhooks/hsp` in the HSP console.
4. `live.ts` follows the official docs; the only unverified part is the payer submit route (see `docs/HSP_NOTES.md`).

For HSP Agentic Payment (the default), the one-command path is in [HANDOFF.md](HANDOFF.md): `npm run network -- mainnet`,
`scripts/deploy-policy.sh mainnet` (also verifies the source on Blockscout), `npm run go-live`. Gas measured on a mainnet
fork at 500 gwei: deploy + configure 0.32 HSK, each `recordSpend` 0.039 HSK.

## 4. Pre-demo checklist
- [x] `npm run check` green
- [x] `npm run rehearse` green (full agentic flow on forks)
- [ ] One real testnet purchase with an explorer link (`npm run go-live`, after allowlisting)
- [ ] Mainnet contract deployed + verified; address in README and SUBMISSION
- [ ] Mainnet purchase (tiny amount) recorded on-chain
- [ ] Backup demo video recorded
