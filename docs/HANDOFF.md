# Runbook: what's left (updated Nov 30, 2026)

> **Nov 30: Steps 1-4 are DONE.** HashKey allowlisted the VPS IP; `npm run go-live` made a live HSP payment and recorded it on the HSK mainnet policy (docs/LIVE_RUNS.md). Remaining: Step 5 (submit). The sections below are kept as a runbook for repeating it.

Deadline **Dec 3, 2026 13:00 KST** (09:30 IST). Submit by Dec 2. Demo Day Dec 5, Seoul.

## Status

| Piece | State |
|---|---|
| Code, tests | `npm run check` green: typecheck, 56 TS + 10 Foundry tests (incl. fuzz), 0 vulns. `scripts/smoke.sh`: all attacks refused |
| Full payment flow | **Rehearsed end to end** (`npm run rehearse`): real buyer + seller code, HSP stand-in, anvil forks of Base Sepolia + HSK testnet. USDC moves, on-chain check, recordSpend, data delivered, replay refused |
| HSP access | Calls leave from the VPS **162.35.99.74** (SSH tunnel). **Allowlisted, working** (live payment Nov 30) |
| Policy contract | HSK testnet `0x0f28C2116e2df76f017C9319752D1C2F10b18aC7`. Mainnet deploy tested on a fork (same address there) |
| Funds | Buyer: 20 USDC Base Sepolia, 0.1 HSK testnet. Mainnet: nothing yet |
| Claude | `ANTHROPIC_API_KEY` set in `.env` (required for mainnet; rotate after the hackathon) |

## Step 1: get allowlisted (you)

Send to @w3frances / @noah4126 on Telegram:

> Hi @w3frances @noah4126! Team "Tollgate" (Agent Payments & A2A Settlement / HSP track). Please add our egress IP
> **162.35.99.74** to the HSP QA allowlist for https://mcp-qa.hashkeymerchant.com/ . (It replaces our earlier
> 103.167.186.28 submission, which was a dynamic home IP.) Thank you!

Check any time: `npm run hsp-tunnel && npm run hsp-check` → `ACCESS OK` + each tool's live arguments + `READY`.

## Step 2: first real payment (testnet policy), one command

```bash
npm run go-live            # tunnel -> access/schema check -> balances -> RWA Lens, seller, buyer -> buy rwa/discounts
```
It prints the Base Sepolia payment tx and the HSK Chain policy tx and appends them to `docs/LIVE_RUNS.md`.
Dashboard stays up at http://localhost:8788; `npm run stop` stops everything.

If it fails: every HSP request/reply is in `data/hsp-trace.jsonl` and the live tool schemas in `data/hsp-tools.json`.
The client already copes with: snake/camel/aliased argument names (and says loudly if one can't be mapped), JSON-string
vs object arguments, SSE replies, `{code,msg,data}` envelopes, expiring quotes (re-prepare + re-sign, max 3, never after
submit), a submit that times out (keeps polling, never resubmits), `payment-timeout` (keeps polling), payments that settle
after 10 min (saved, redeemed on the next run).

## Step 3: Claude (you: paste a key)

`.env`: `ANTHROPIC_API_KEY=sk-ant-...`, `DECIDER=llm`. Rehearse in the dashboard: "find RWA discounts",
"cap me at 0.2/day", "pause".

## Step 4: mainnet policy contract (needed for prizes)

Payments stay on HSP's QA rail (Base Sepolia); the AgentSpendPolicy moves to HSK Chain **mainnet** (177).
Measured on a mainnet fork at the current 500 gwei: deploy + configure **0.32 HSK**, each purchase's `recordSpend`
**0.039 HSK**.

1. Send mainnet HSK: **0.5 HSK → deployer `0x314811943A31147F93Ee10c9A1678BF3997fDe5F`**,
   **0.3 HSK → buyer `0x67066fdc94718121c8A84d4a83016fA146055240`** (gas for ~7 purchases).
2. Then:
```bash
npm run network -- mainnet          # saves .env as .env.testnet, switches to the mainnet profile
scripts/deploy-policy.sh mainnet    # deploys + configures + verifies source on hashkey.blockscout.com, writes the address
npm run go-live                     # a purchase recorded on mainnet
```
`npm run network -- testnet` switches back.

## Step 5: submit

1. GitHub: create an empty repo, then `git remote add origin <url> && git push -u origin master`.
2. Fill `docs/SUBMISSION.md` from `docs/LIVE_RUNS.md` (contract, payment tx, policy tx), video link, repo, team.
3. Re-record the demo (`docs/DEMO.md`) in agentic mode; backup mock video is `media/tollgate-demo.mp4`.

**Before pushing:** `git status` must not show `.env*` (except `.env.example`) or `merchant_public_key.pem`.

## Known issue

`testnet-explorer.hsk.xyz` (the official HSK testnet explorer) does not resolve as of Nov 28, from here or the VPS,
so HSK-testnet policy-tx links don't open right now. The mainnet explorer `hashkey.blockscout.com` works. Re-check
before submitting; the mainnet links are the ones that matter.

## Reference

- Wallets: buyer `0x6706…5240`, seller/payTo `0xb5A7…895F`, deployer `0x3148…fDe5F` (foundry keystore
  `tollgate-deployer`, password in `~/.foundry/tollgate-deployer.pass`).
- Tunnel: `.env` `HSP_PROXY=socks5://127.0.0.1:1080`, `HSP_TUNNEL_HOST=root@162.35.99.74`. The VPS is a live cPanel
  web/mail server: nothing is installed on it; it only forwards the SSH tunnel.
- RWA Lens (`../rwa-lens`) supplies the data; go-live starts it on port 8080 (its own `.env` says 8787 = our seller).
- Merchant REST API path (`HSP_MODE=live`) is an alternative to the agentic server: see `docs/HSP_NOTES.md`, `docs/DEPLOY.md`.
