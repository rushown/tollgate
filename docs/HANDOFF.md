# What's left: step-by-step (written Nov 25, 2026)

Deadline: **Dec 3, 2026 13:00 KST**. Submit by Dec 2.

## Already done

- Code complete, `npm run check` green (typecheck, 43 TS tests, 10 Foundry tests incl. fuzz, `npm audit` 0 vulns).
- `scripts/smoke.sh` passes all attack scenarios in mock mode.
- HSP live client rewritten against the **official docs** (see `docs/HSP_NOTES.md`).
- Testnet USDC token checked on-chain: `USD Coin`, version `2`, 6 decimals (matches `.env`).
- `.env` created (not committed) with **fresh testnet wallets**:
  - buyer: `0x67066fdc94718121c8A84d4a83016fA146055240`
  - seller / payTo: `0xb5A725E63d02B159B481D05DF8e99F0c993E895F`
  - HSP merchant key + `merchant_public_key.pem` (public key to send HashKey; not committed)
  - `DECIDER=rules` until you add `ANTHROPIC_API_KEY` (then set `DECIDER=llm`)
- Seller and buyer both start with this `.env` (mock mode).
- **Deployer wallet** `0x314811943A31147F93Ee10c9A1678BF3997fDe5F` (foundry keystore `tollgate-deployer`, password in
  `~/.foundry/tollgate-deployer.pass`). Fund it with testnet HSK, then `scripts/deploy-policy.sh testnet` deploys +
  configures AgentSpendPolicy and writes `SPEND_POLICY_ADDRESS` into `.env` (tested on a local chain).
- **Backup demo video**: `media/tollgate-demo.mp4` (65 s, mock mode, captions; not committed, upload it directly).
- HSP QA gateway answers this machine with **HTTP 403 (Cloudflare)**: ask HashKey to allowlist your IP.

## 0. Current setup (Nov 25 evening)

- `.env` is in **`HSP_MODE=agentic`**: payments via HashKey's official HSP Agentic Payment server, settled in Base
  Sepolia USDC; spending policy on HSK testnet. `.env.mock` = the old mock-mode config (for demos without network).
- Buyer funded: 20 USDC on Base Sepolia, 0.1 HSK on HSK testnet.
- IP `103.167.186.28` submitted on the QA Access sheet; waiting for allowlisting (server answers 403 until then).
- **Fixed IP via VPS (Nov 28):** home IP is dynamic, so HSP calls now leave from the VPS `162.35.99.74` through an SSH
  SOCKS tunnel (nothing installed on the VPS). `.env`: `HSP_PROXY=socks5://127.0.0.1:1080`, `HSP_TUNNEL_HOST=root@162.35.99.74`.
  Before running seller/buyer: `npm run hsp-tunnel`, then `npm run hsp-check` (prints the exit IP and ACCESS OK / NO ACCESS).
  Ask HashKey to allowlist **162.35.99.74**.
- When allowlisted: `npm run seller`, `npm run buyer`, then `npm run buyer:cli -- rwa/discounts "find discounts"`.
  The result has `explorer` (Base Sepolia USDC transfer) and `policyTx` (HSK Chain recordSpend). Put both in SUBMISSION.md.

## 1. (Only if NOT using the official server) HSP merchant access

1. Register as a merchant (HashFans HSP page / hackathon organisers). They need the PEM in `merchant_public_key.pem`,
   an org name, an admin email, and chain/token rows: `hashkey-testnet 133 USDC 0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`
   and `hashkey 177 USDC 0x054ed45810DbBAb8B27668922D110669c9D88D0a`.
2. Ask them at the same time: (a) how to get **test USDC on chain 133**, (b) to allowlist your IP for
   `merchant-qa.hashkeymerchant.com`, (c) whether agents should use `/api/v1/payment/pay-mandate`.
3. When you get `app_key` / `app_secret`, put them in `.env` as `HSP_APP_KEY` / `HSP_APP_SECRET`.

## 2. Testnet funds

- Faucet (hackathon "Testnet Faucet & Tokens" tab): send **HSK** to the buyer `0x6706…5240` (gas for `recordSpend`)
  and to your deployer wallet.
- Test USDC to the buyer (see step 1.2a). Check: `cast call 0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6 "balanceOf(address)(uint256)" 0x67066fdc94718121c8A84d4a83016fA146055240 --rpc-url https://testnet.hsk.xyz`

## 3. Deploy AgentSpendPolicy to testnet: DONE (Nov 25)

Deployed + configured on HSK testnet (chain 133) at
[`0x0f28C2116e2df76f017C9319752D1C2F10b18aC7`](https://testnet-explorer.hsk.xyz/address/0x0f28C2116e2df76f017C9319752D1C2F10b18aC7)
(deploy tx `0x42a071e4…7f7f5`). Owner = deployer; buyer limits 0.10/tx, 1.00/day; payee = seller.
`SPEND_POLICY_ADDRESS` is already in `.env`. To redeploy:

Send faucet HSK to the deployer `0x314811943A31147F93Ee10c9A1678BF3997fDe5F`, then:
```bash
scripts/deploy-policy.sh testnet      # deploys, sets limits + payee for the buyer, writes SPEND_POLICY_ADDRESS to .env
```

## 4. First live testnet purchase

```bash
cloudflared tunnel --url http://localhost:8787     # copy the https URL
# .env: HSP_MODE=live, SELLER_PUBLIC_URL=<tunnel url>; in the HSP console set webhook URL = <tunnel url>/webhooks/hsp
npm run seller
npm run buyer
npm run buyer:cli -- rwa/discounts "find arbitrage leads"
```
- If it prints `HSP pay-mandate refused (...) order can still be paid at https://...`: open that link, pay with the
  buyer wallet, and the seller picks it up. Note the error code; see `docs/HSP_NOTES.md`.
- If the order call itself fails with `10002`: the credentials or the HMAC don't match; check the app key/secret.
  With `10001`: the cart was rejected; the message says which field.
- Save the explorer link for the submission.

## 5. Claude

`.env`: `ANTHROPIC_API_KEY=...`, `DECIDER=llm`. Rehearse in the dashboard (http://localhost:8788): "find RWA
discounts", "cap me at 0.2/day", "pause".

## 6. Mainnet (needed for prizes)

`.env`: `NETWORK=mainnet`, `HSK_CHAIN_ID=177`, `HSK_RPC_URL=https://mainnet.hsk.xyz`,
`SETTLEMENT_ASSET=0x054ed45810DbBAb8B27668922D110669c9D88D0a`, `HSP_BASE_URL=https://hsp.hashkey.com`.
**Check the token's EIP-712 name first:** `cast call 0x054ed45810DbBAb8B27668922D110669c9D88D0a "name()(string)" --rpc-url https://mainnet.hsk.xyz`
(another team reports `Bridged USDC`): set `TOKEN_NAME` to exactly that. Use **new** wallets with tiny amounts.
Fund the deployer with a little mainnet HSK, run `scripts/deploy-policy.sh mainnet`, verify on the explorer, then do one small purchase.

## 7. Submit

1. Create an empty GitHub repo, then `git remote add origin <url> && git push -u origin master`.
2. Fill the blanks in `docs/SUBMISSION.md` (contract address, tx hash, video, repo, team).
3. Record the demo video (`docs/DEMO.md`) and submit on DoraHacks.

## Before you push: safety check

`git status` must NOT show `.env` or `merchant_public_key.pem` (both are gitignored). Never paste private keys anywhere.
