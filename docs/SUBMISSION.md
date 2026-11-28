# DoraHacks submission (fill the blanks)

- **Name:** Tollgate
- **Track:** Agent Payments & A2A Settlement (HSP)
- **One-liner:** Pay-per-call between AI agents over HSP, with spending rules the agent can't break, enforced off-chain and on HSK Chain.
- **What it does:** A buyer agent hits a seller agent's API, gets HTTP 402 with signed terms, checks them against hard rules and an on-chain AgentSpendPolicy, asks Claude if the purchase is worth it, then creates an HSP Payment Mandate, verifies and signs the EIP-3009 authorization, and pays through the HSP Gateway. The seller releases live tokenized-RWA analytics only after HSP confirms settlement. The owner controls the agent by chat from a live dashboard.
- **HSP usage:** HSP Agentic Payment (official server): the payment agent turns the receiving agent's signed terms into a Cart Mandate (`create_order`), verifies HSP's stored order and the EIP-3009 typed data before signing, finalizes the Payment Mandate and submits it to HSP's Gateway, which executes on-chain; the receiving agent verifies via `query_payment` + the on-chain transfer. A merchant-API client (HMAC, ES256K Cart Mandates, webhooks) is also included.
- **HSK Chain mainnet contract:** `AgentSpendPolicy` at `0x…` (explorer link)
- **Example mainnet payment tx:** `0x…`
- **Security highlights:** see SECURITY.md (13 threats → defences; 66 automated tests incl. fuzz, plus an end-to-end dress rehearsal; attack demo)
- **Demo video:** …
- **Repo:** …
- **Team / in-person in Seoul Dec 5:** …
