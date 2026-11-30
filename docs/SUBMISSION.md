# DoraHacks submission (ready to paste; only the team line is yours to fill)

- **Name:** Tollgate
- **Track:** Agent Payments & A2A Settlement (HSP)
- **One-liner:** Pay-per-call between AI agents over HSP, with spending rules the agent can't break, enforced off-chain and on HSK Chain.
- **What it does:** A buyer agent hits a seller agent's API, gets HTTP 402 with signed terms, checks them against hard rules and an on-chain AgentSpendPolicy, asks Claude if the purchase is worth it, then creates an HSP Payment Mandate, verifies and signs the EIP-3009 authorization, and pays through the HSP Gateway. The seller releases live tokenized-RWA analytics only after HSP confirms settlement. The owner controls the agent by chat from a live dashboard.
- **HSP usage:** HSP Agentic Payment (official server): the payment agent turns the receiving agent's signed terms into a Cart Mandate (`create_order`), verifies HSP's stored order and the EIP-3009 typed data before signing, finalizes the Payment Mandate and submits it to HSP's Gateway, which executes on-chain; the receiving agent verifies via `query_payment` + the on-chain transfer. A merchant-API client (HMAC, ES256K Cart Mandates, webhooks) is also included.
- **HSK Chain mainnet contract:** `AgentSpendPolicy` at `0x0716c086Fa2fddE8B4D4B1aDb9A7cb24d7eD6b05` (chain 177): https://hsk.blockscout.com/address/0x0716c086Fa2fddE8B4D4B1aDb9A7cb24d7eD6b05
- **Live HSP payment (official HSP Agentic Payment server, QA rail on Base Sepolia, 0.05 USDC, status `payment-safe`):** https://sepolia.basescan.org/tx/0xdc6246628ec1bd81bc3fefccf9878def9d22be78d919b101964d7933ce960509
- **Spend recorded on HSK Chain mainnet by the policy contract:** https://hashkey.blockscout.com/tx/0x408276f64860588ef353438d974bd273864fc6b023ee335c60a7bf3d5e8d2004
- **Honest scope:** payments settle on HSP's QA rail (the one HashKey provides to hackathon teams), not real-money production HSP; the spend policy is on HSK mainnet. The institutional RFQ quotes are a mockup; only settlement is real.
- **Security highlights:** see SECURITY.md (13 threats → defences; 66 automated tests incl. fuzz, plus an end-to-end dress rehearsal; attack demo)
- **Demo video:** https://youtu.be/olgaSwmH0sk (to be replaced with the new cut, see below)
- **Repo:** https://github.com/rushown/tollgate
- **Team / in-person in Seoul Dec 5:** …
