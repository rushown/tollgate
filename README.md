# Tollgate: agents that pay agents, safely

**HSK Chain Horizon Hackathon · Track 2: Agent Payments & A2A Settlement (HSP)**

Tollgate lets an AI agent **buy data from another AI agent, per call, over HSP**, with an owner who can't be
out-spent, out-tricked or prompt-injected.

- The **seller agent** is an HSP merchant selling live tokenized-RWA analytics (from [RWA Lens](../rwa-lens)). Unpaid
  requests get **HTTP 402** with **signed payment terms**.
- The **buyer agent** checks those terms against **hard spending rules, enforced off-chain *and* by an on-chain
  `AgentSpendPolicy` contract on HSK Chain**. It then asks Claude whether the purchase is worth it, turns the terms
  into an **HSP Payment Mandate**, checks exactly what it's being asked to sign (EIP-3009), signs it, and pays through
  the **HSP Gateway**.
- The seller releases data only after HSP confirms settlement, and the buyer independently checks the token transfer
  on-chain.
- The owner talks to the agent ("find RWA discounts", "cap me at 0.2/day", "pause") from a live dashboard that
  streams every step.
- **Institutional RFQ** (`/rfq` on the buyer dashboard): request a quote, compare dealer quotes, accept the best,
  then **settle it for real through HSP on testnet**, behind the same on-chain spend policy. The RFQ and dealer
  quotes are a mockup (no HTP / institutional platform API is available for the hackathon, as the organizers
  confirmed); only the settlement leg is real, using a scaled-down demo amount on testnet.

```
 Buyer agent (Claude + wallet)        Seller agent (HSP merchant)          HSP Gateway / HSK Chain
 ─────────────────────────────        ───────────────────────────          ───────────────────────
 GET /api/rwa/discounts  ──────────▶  402 + SignedTerms (EIP-191)
 ① verify seller signature
 ② off-chain rules: allowlist, caps, expiry, replay
 ③ on-chain AgentSpendPolicy.canSpend
 ④ Claude: is it worth it? (veto only)
 POST /hsp/mandates      ──────────▶  Cart Mandate (ES256K JWT) ─────────▶ POST /api/v1/merchant/orders
 ⑤ assert typed data == approved terms (to, value, token, chain)
 sign EIP-3009 authorization ──────▶  execute ───────────────────────────▶ settles USDC on HSK Chain
                                      webhook (HMAC X-Signature) ◀─────── payment-included
 ⑥ verify Transfer log on-chain
 ⑦ AgentSpendPolicy.recordSpend (audit trail)
 GET + x-payment-id      ──────────▶  checkPayment(): payTo, amount, asset, chain, termsId, not reused
                          ◀──────────  200 + data
```

## Run it (mock HSP, no funds needed)

```bash
npm install && npm run contracts:setup
cp .env.example .env     # fill keys (cast wallet new), BUYER_ADMIN_TOKEN (openssl rand -hex 24), ANTHROPIC_API_KEY
(cd ../rwa-lens && npm run dev:api)     # data source (or leave it off: seller falls back to a labelled sample)
npm run seller                           # :8787 seller agent / HSP merchant
npm run buyer                            # :8788 dashboard + chat → open http://localhost:8788
npm run buyer:cli -- rwa/discounts "find arbitrage leads"   # one-shot purchase
```

`npm run check` runs typecheck, 56 TS tests, 10 Foundry tests (including a fuzz test) and `npm audit`.
`scripts/smoke.sh` runs the full flow end to end, including the attacks below.

## Run it on HSP Agentic Payment (HashKey's official server)

```bash
npm run rehearse     # dress rehearsal, no funds/allowlist: HSP stand-in + anvil forks of Base Sepolia and HSK Chain
npm run hsp-check    # can we reach HSP? prints the live tool schemas, checks our chain + token are supported
npm run go-live      # tunnel -> checks -> RWA Lens, seller, buyer -> one real purchase, links saved to docs/LIVE_RUNS.md
npm run stop
```
The server is IP-allowlisted: `HSP_PROXY` + `npm run hsp-tunnel` send only the HSP calls through a fixed-IP server.

## Institutional RFQ flow

Open `http://localhost:<BUYER_PORT>/rfq` (or "Institutional RFQ →" in the dashboard header).

| Step | What happens | Real or mock |
|---|---|---|
| 1. Request for quote | pick side, asset (HSK, BTC, ETH, tokenized T-Bill), quantity | mock |
| 2. Dealer quotes | three dealers quote, best price highlighted, 30 s expiry | mock |
| 3. Accept | owner accepts one quote | mock |
| 4. Settle | buyer agent runs the full payment path: signed terms → rules → on-chain `AgentSpendPolicy` → HSP mandate → settlement → on-chain check; explorer links shown | **real (HSP, testnet)** |

The trade notional is display-only; the testnet settlement pays the seller's per-call price (a few cents of USDC).

## What the smoke test proves

| # | Scenario | Result |
|---|---|---|
| 1 | Malicious seller signs terms paying an attacker | `refused: payTo not allowlisted` |
| 2 | HSP proxy asks the agent to sign a transfer to the attacker | `refusing to sign: recipient mismatch` |
| 3-4 | Normal purchases | paid, settled, live RWA data delivered |
| 5 | Over the daily cap | `refused: exceeds daily cap` |
| 5b | Restart, then retry | still capped (state persisted) |
| 6 | Redeem the same payment twice | `payment already used` |
| 7 | Made-up payment ID | `payment not found` |
| 8 | Buyer edits the price before creating the mandate | `terms not issued by this seller` |
| 9 | Chat/admin without token | `401` |

On-chain (local Anvil): `canSpend` refuses unknown payees (`PayeeNotAllowed`), the per-tx cap (`OverPerTx`) and the
daily cap (`OverDaily`), and `recordSpend` rejects replays.

## Layout

```
contracts/              AgentSpendPolicy.sol (caps, payee allowlist, kill switch, 2-step owner, audit events)
                        script/Deploy.s.sol, script/Setup.s.sol, test/ (incl. fuzz)
packages/shared/        env validation, signed PaymentTerms, EIP-3009 checks, HSK chain defs, persistent store
packages/hsp/           HspClient: MockHsp (real sig checks) · LiveHsp (merchant orders + ES256K Cart Mandate)
                        SellerHspProxy · webhook HMAC verification
apps/seller-agent/      402 quotes, payment verification, HSP merchant proxy, webhook, RWA Lens catalog
apps/buyer-agent/       policy.ts → onchain.ts → decide.ts (Claude) → core.ts (pay) · chat.ts · server.ts + dashboard
                        public/rfq.html (institutional RFQ mockup; settlement via HSP)
scripts/                smoke.sh (e2e), evil-seller.ts (attack demo), rehearse.sh + fake-hsp.ts (agentic dress
                        rehearsal), go-live.sh, hsp-check.ts, hsp-tunnel.sh, deploy-policy.sh, use-network.sh
scripts/video/          narrated demo video: Kokoro TTS + Playwright recording + ffmpeg (make.sh; see docs/VIDEO.md)
docs/                   DEPLOY.md (testnet → mainnet), DEMO.md, PLAN.md, SUBMISSION.md
```

## Going live
See **[docs/DEPLOY.md](docs/DEPLOY.md)** and the step-by-step **[docs/HANDOFF.md](docs/HANDOFF.md)**. The live HSP
client follows the official HashKey Merchant docs; what is and isn't confirmed is in [docs/HSP_NOTES.md](docs/HSP_NOTES.md).

Security model: **[SECURITY.md](SECURITY.md)**.
