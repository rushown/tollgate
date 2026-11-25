# HSP integration notes

## Default path: HSP Agentic Payment (`HSP_MODE=agentic`, `packages/hsp/src/agentic.ts`)

HashKey's official server for hackathon teams: `https://mcp-qa.hashkeymerchant.com/` (MCP over HTTP, testnets,
**IP allowlist** via the "HSP Agentic Payment — QA Access Request" sheet). HSP holds the merchant keys; the buyer
(payment agent) signs an EIP-3009 authorization and HSP's Gateway broadcasts it (payer needs no gas).

Flow: `create_order` → `get_order` (must match our order: pay_to, token, chain, payment_request_id) →
`prepare_payment` → buyer checks the typed data (recipient, token, chain, payer, amount ≤ price + `BUYER_MAX_FEE_BPS`,
validity) and that the x402 payload carries the same authorization → sign → `finalize_payment` → `submit_payment`
(once, never resent) → `query_payment`. The seller then checks with `query_payment` itself that the payment is for
*its* terms (`payment_request_id` = `TG-` + termsId), checks the USDC `Transfer` on-chain, and refuses a reused tx.

Tool names and reply shapes follow real replies from the live server published by another team
(swiftbotlabs/hsk-meter `hsp_qa/fixtures`); argument names are mapped onto the live `tools/list` schema at runtime.
Payments settle in **Base Sepolia USDC** (`0x036CbD53…CF7e`, domain "USDC"/"2"): HashKey testnet USDC isn't
obtainable. The AgentSpendPolicy contract stays on HSK Chain.

## Alternative: merchant REST API (`HSP_MODE=live`)


Source of truth: the official HashKey Merchant docs, <https://hashkey-merchant.github.io/en/index.html>
(the Markdown sources are in the public repo `hashkey-merchant/hashkey-merchant.github.io`, `docs/en/*.md`).

## Implemented from the official docs (`packages/hsp/src/live.ts`)

| Item | Docs | Code | Tested |
|---|---|---|---|
| Base URLs | QA (testnet) `https://merchant-qa.hashkeymerchant.com`; production (mainnet) `https://hsp.hashkey.com` | `HSP_BASE_URL` | — |
| Request auth | `X-App-Key`, `X-Signature`, `X-Timestamp`, `X-Nonce`; `HMAC-SHA256(app_secret, "METHOD\nPATH\nQUERY\nsha256(canonicalJSON(body))\nts\nnonce")` | `signRequest` | docs' message examples + the docs' own openssl pipeline |
| Canonical JSON | recursively sorted keys, compact | `canonicalJson` | both docs examples, byte for byte |
| Create order | `POST /api/v1/merchant/orders` `{cart_mandate:{contents, merchant_authorization}}` | `createMandate` | fake gateway e2e test |
| Cart contents | x402 v2 `method_data` (network, chain_id, contract_address, pay_to, coin), USD `details.total` = sum of `display_items` | `buildCartContents` | schema + amount rule |
| Merchant JWT | ES256K, `{iss, sub, aud:"HashkeyMerchant", iat, exp, jti, cart_hash}`, `cart_hash = sha256(canonicalJSON(contents))` | `createMandate` | signature verified with the merchant public key |
| Payment status | `GET /api/v1/merchant/payments?cart_mandate_id=…`; statuses `payment-included/safe/finalized/failed` | `getPayment`, `mapHspPayment` | status mapping; never "settled" without a tx hash |
| Webhook | `X-Signature: t=…,v1=…`, `HMAC(app_secret, t + "." + rawBody)`, ±300 s; payload fields `cart_mandate_id`, `status`, `to_pay_address`, `token_address`, `chain`, `product_amount`, `tx_signature` | `verifyHspWebhook`, seller `/webhooks/hsp` | signature tests; idempotent (never downgrades a settled payment) |
| Network names | `hashkey-testnet` (133), `hashkey` (177) | `NETWORK_NAMES` | — |
| Tokens | testnet USDC `0x8FE3cB71…53c6` (EIP-3009, 6 dec, domain "USD Coin"/"2" — checked on-chain); mainnet USDC `0x054ed45810DbBAb8B27668922D110669c9D88D0a` | `.env` | on-chain `name()/version()/decimals()` |

Settlement threshold is `HSP_SETTLE_AT` (default `payment-included`, which the docs call "often sufficient" for small
amounts). The buyer still verifies the USDC `Transfer` log on-chain itself.

## NOT in the official docs (risk)

**How an agent (not a browser) submits the payer's signature.** The docs only name `/api/v1/payment/pay-mandate`
in a diagram. `executeMandate` / `buildPaymentMandate` use the hosted checkout's wire format as reverse-engineered
and published by another hackathon team (swiftbotlabs/hsk-meter, `HSP_STATUS.md`): `{flow_id, payment_mandate:
{payment_mandate_contents, user_authorization}}`. Unverified against a live gateway.

If the gateway refuses it, the error message includes the order's `payment_url`: open it in a browser with the buyer
wallet and pay there. `getPayment` polls the merchant API, so the seller still releases the data once HSP reports it.

Other open points:
- The gateway may quote a token amount slightly different from the USD price (`usd_amount_rate`). The buyer signs exactly
  the seller's quoted amount. If the gateway refuses with 30001/30043, that's the likely reason.
- JWT audience: docs say `HashkeyMerchant`; some SDKs send `HashKeyMerchant`. We send the documented one.

## Known blockers reported by other teams (check these first)

1. **HashKey testnet USDC may be impossible to get.** It is owner-minted; the faucet gives only HSK. Ask in the
   hackathon Discord/Telegram for test USDC on chain 133, or ask the HSP team to support another testnet.
2. **Cloudflare blocks** `merchant-qa.hashkeymerchant.com` for some networks; you may need your IP allowlisted.
3. **Merchant credentials** are issued manually after registration (`npm run merchant-key` prints the public key PEM
   to send them). Allow time.
4. HashKey also runs an official "HSP Agentic Payment" MCP server (`mcp-qa.hashkeymerchant.com`, IP-allowlisted) for
   agents — ask the organisers whether judges prefer that rail.
