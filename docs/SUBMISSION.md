# DoraHacks submission (fill the blanks)

- **Name:** Tollgate
- **Track:** Agent Payments & A2A Settlement (HSP)
- **One-liner:** Pay-per-call between AI agents over HSP, with spending rules the agent can't break, enforced off-chain and on HSK Chain.
- **What it does:** A buyer agent hits a seller agent's API, gets HTTP 402 with signed terms, checks them against hard rules and an on-chain AgentSpendPolicy, asks Claude if the purchase is worth it, then creates an HSP Payment Mandate, verifies and signs the EIP-3009 authorization, and pays through the HSP Gateway. The seller releases live tokenized-RWA analytics only after HSP confirms settlement. The owner controls the agent by chat from a live dashboard.
- **HSP usage:** merchant Cart Mandates (ES256K), Gateway order creation, payer EIP-3009 signature, HMAC-verified settlement webhooks.
- **HSK Chain mainnet contract:** `AgentSpendPolicy` at `0x…` (explorer link)
- **Example mainnet payment tx:** `0x…`
- **Security highlights:** see SECURITY.md (13 threats → defences; 53 automated tests incl. fuzz; attack demo)
- **Demo video:** …
- **Repo:** …
- **Team / in-person in Seoul Dec 5:** …
