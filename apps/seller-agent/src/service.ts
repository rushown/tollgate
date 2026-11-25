/**
 * What the seller sells: paid access to RWA Lens analytics (../../../rwa-lens).
 * Calls RWA Lens' public read-only REST API, trims the result to what an agent needs,
 * and falls back to a clearly-labelled sample if RWA Lens isn't running.
 */
export interface Product { description: string; run: () => Promise<unknown> }

export function catalog(rwaLensUrl: string): Record<string, Product> {
  const get = async (path: string) => {
    const res = await fetch(rwaLensUrl + path, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`rwa-lens ${path} -> ${res.status}`);
    return res.json() as Promise<any>;
  };
  const pick = (r: any) => ({
    symbol: r.symbol, name: r.name, asset: r.assetSymbol, issuer: r.issuer ?? r.platform,
    price: r.price, premiumPct: r.premiumPct, score: r.score, signals: r.signals, volume24h: r.volume24h,
  });
  const safe = (fn: () => Promise<unknown>) => async () => {
    try { return { source: "rwa-lens (CoinMarketCap data)", ...(await fn() as object) }; }
    catch (e) { return { source: "sample (rwa-lens offline)", error: (e as Error).message }; }
  };
  return {
    "rwa/overview": { description: "Tokenized RWA market overview: total cap, share of crypto, off-peg count, biggest moves", run: safe(async () => ({ overview: await get("/api/overview") })) },
    "rwa/top": { description: "Top 15 tokenized RWA tokens by RWA Lens score (liquidity, momentum, value, size)", run: safe(async () => { const s = await get("/api/screener?sort=score&limit=15&tradableOnly=true"); return { at: s.at, rows: s.rows.map(pick) }; }) },
    "rwa/discounts": { description: "Tokenized RWAs trading at a DISCOUNT to sibling tokens tracking the same asset (arbitrage leads)", run: safe(async () => { const s = await get("/api/screener?signal=DISCOUNT&sort=premiumPct&dir=asc&limit=15"); return { at: s.at, rows: s.rows.map(pick) }; }) },
    "rwa/depegs": { description: "Tokens trading at a PREMIUM vs peers (possible de-peg / overpriced)", run: safe(async () => { const s = await get("/api/screener?signal=PREMIUM&sort=premiumPct&dir=desc&limit=15"); return { at: s.at, rows: s.rows.map(pick) }; }) },
  };
}
