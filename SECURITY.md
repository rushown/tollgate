# Security model

An autonomous agent holds a wallet. It must be **impossible for a malicious seller, a compromised proxy, a prompt
injection or a bug to make it overspend or pay the wrong party.**

**Separation of powers:** rules decide what is *allowed* (deterministic, tested, mirrored on-chain). The LLM decides
what is *worth it* and can only veto. HSP and the chain decide what *happened*.

| Threat | Defence | Where |
|---|---|---|
| Seller swaps `payTo` / asset / chain | Allowlists checked before signing | `buyer-agent/src/policy.ts` |
| Compromised HSP proxy asks to sign something else | Typed data must be EIP-3009 `TransferWithAuthorization` with exact `to`, `value`, token, chain, sane validity | `shared/src/eip3009.ts` |
| Forged / tampered terms | Terms EIP-191-signed by seller; signer must be trusted | `shared/src/terms.ts` |
| Buyer tampers price/recipient | Seller creates mandates only for terms it issued, byte-for-byte | `seller-agent/src/server.ts` |
| Prompt injection (seller text, chat) | LLM can only veto; seller text marked untrusted; fail closed on error/refusal; chat can only *lower* limits | `decide.ts`, `chat.ts`, `core.ts` |
| Overspending | Per-tx + daily caps off-chain **and** on-chain; budget reserved before signing; purchases serialized | `core.ts`, `AgentSpendPolicy.sol` |
| Restart resets caps | Atomic persistent state (tmp+rename, 0600) | `shared/src/store.ts` |
| Replay | Seller: consumed paymentIds + single-use termsId. Buyer: seen termsIds. Chain: `recorded[paymentRef]` | |
| Fake "I paid" | Seller trusts only HSP's record (live: HMAC-verified webhook); checks payTo/amount/asset/chain/termsId | `verify.ts` |
| Fake settlement | Buyer verifies the ERC-20 `Transfer` log in the tx receipt | `buyer-agent/src/onchain.ts` |
| Forged webhooks | HMAC-SHA256 `t=..,v1=..`, 5-minute window, constant-time compare | `hsp/src/webhook.ts` |
| Runaway agent | Dashboard pause + on-chain `setPaused` kill switch; two-step ownership | |
| Unauthorized control | Admin token (constant-time) on chat/buy/pause; servers bind 127.0.0.1; CSP + security headers; XSS-escaped dashboard | `buyer-agent/src/server.ts` |
| Secret leakage | Keys only in `.env` (gitignored); config errors print field names only; HSP errors don't echo bodies | `shared/src/config.ts` |
| Mock in production | `HSP_MODE=mock`, `DECIDER=rules` refused on mainnet; NETWORK/chainId must agree | `shared/src/config.ts` |
| Rounding | All amounts `bigint` base units | |
| Vulnerable deps | `npm audit --omit=dev`: 0 vulnerabilities | |

## Known limits
- Run **one** buyer process that spends at a time. Purchases are serialized inside a process, not across processes.
- A failed payment after signing still counts against today's budget (fail-safe, not fail-open).
- HSP live endpoint details are from a public integration; confirm against official docs (`live.ts`).
- Not audited. Use hackathon-only wallets with minimal funds.
