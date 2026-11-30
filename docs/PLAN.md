# Remaining plan (deadline **Dec 3, 2026 13:00 KST**, submit by Dec 2)

Done on Nov 24: full mock-mode build, dashboard + chat, on-chain policy (tested on local chain), attack demo, docs.

Done on Nov 25: live HSP client rewritten against the official docs (`docs/HSP_NOTES.md`), testnet token checked,
`.env` + fresh wallets + merchant key generated. **Step-by-step for the rest: `docs/HANDOFF.md`.**

| When | Task |
|---|---|
| Nov 25 | Get HSP merchant access + docs; faucet tokens; check token name/version/decimals |
| Nov 26 | `HSP_MODE=live` on testnet; fix `live.ts` TODOs; first real purchase with explorer link |
| Nov 27 | ✅ (done Nov 25: `0x0f28C2116e2df76f017C9319752D1C2F10b18aC7`) Deploy + configure AgentSpendPolicy on testnet; run with `SPEND_POLICY_ADDRESS` set |
| Nov 28 | ✅ VPS tunnel (fixed IP 162.35.99.74); full agentic dress rehearsal passes; go-live/hsp-check/network scripts; mainnet deploy tested on fork. Waiting: allowlist, ANTHROPIC_API_KEY, mainnet HSK |
| Nov 30 | ✅ Allowlisted; **first live HSP payment** (0.05 USDC, `payment-safe`) + policy spend recorded on HSK mainnet (docs/LIVE_RUNS.md); dashboard fixes; new video |
| Nov 29-30 | **Mainnet** deploy + verify; tiny mainnet purchase; record backup video |
| Dec 1-2 | Push to GitHub, fill SUBMISSION.md, submit on DoraHacks |
