import { loadEnv, BuyerEnv } from "@tollgate/shared";
import { createBuyer } from "./core.js";

const cfg = loadEnv(BuyerEnv);
const buyer = createBuyer(cfg);
// CLI: npm run buyer:cli -- [--seller URL] rwa/top "goal..."
const args = process.argv.slice(2);
const si = args.indexOf("--seller");
const seller = si >= 0 ? args.splice(si, 2)[1]! : cfg.BUYER_ALLOWED_SELLERS[0] ?? "http://localhost:8787";
const [resource = "rwa/overview", ...goal] = args;
const r = await buyer.buy(seller, resource, goal.join(" ") || "Brief me on the tokenized RWA market today");
console.log(JSON.stringify(r, null, 2));
process.exit("error" in (r as object) ? 1 : 0);
