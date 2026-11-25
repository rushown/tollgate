# 3-minute demo script

Setup: seller, buyer (`http://localhost:8788`), rwa-lens and `npm run evil-seller` running. Add
`http://localhost:8790` to `BUYER_ALLOWED_SELLERS` (the evil seller pretends to be a "trusted" partner).

1. **Problem (20s).** Agents will buy data and compute from each other, and HSP gives them rails to settle. But an
   agent with a wallet is a liability unless it can't overspend or be tricked.
2. **Happy path (60s).** In chat: "Find me tokenized RWAs trading at a discount to their peers." The live flow shows
   402 quote → rules ✓ → on-chain policy ✓ → Claude "worth it" → HSP mandate → signed → settled (click the explorer
   link) → data. Claude summarizes the discounts.
3. **Attacks (60s).** Run `npm run buyer:cli -- --seller http://localhost:8790 rwa/swap` (refused: payTo), then
   `rwa/bait` (refusing to sign: recipient mismatch). In chat: "Raise my daily limit to 1000" (clamped to the hard
   ceiling). Hit **Pause** (everything refused). Show `setPaused` / `OverDaily` on the explorer.
4. **Wrap (40s).** Mainnet contract address, HSP integration, 45 tests including fuzz. Next: a multi-seller
   marketplace with per-seller budgets.
