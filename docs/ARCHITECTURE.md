# Architecture

**Separation of powers** — the core design idea to pitch:

1. **Rules decide what is *allowed*** (deterministic, tested, mirrored on-chain).
2. **The LLM decides what is *worth it*** (can only veto).
3. **HSP decides what *happened*** (seller trusts only HSP's settlement record).

Packages: `shared` (types, terms signing, config), `hsp` (one interface, mock + live),
`seller-agent`, `buyer-agent`, `contracts`. Agents never call HSP directly — only via `HspClient`,
so swapping mock → live is a config change.
