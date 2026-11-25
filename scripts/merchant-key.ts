/**
 * HSP merchant key helper.
 *   npm run merchant-key            -> new secp256k1 key: prints HSP_MERCHANT_PRIVATE_KEY line + public key PEM
 *   npm run merchant-key -- --from-env   -> prints the public key PEM for HSP_MERCHANT_PRIVATE_KEY in .env
 * Send ONLY the PEM public key to HashKey for merchant registration. Never share the private key.
 */
import { createPublicKey, randomBytes } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1";

const fromEnv = process.argv.includes("--from-env");
let hex = fromEnv ? process.env.HSP_MERCHANT_PRIVATE_KEY ?? "" : "0x" + Buffer.from(secp256k1.utils.randomPrivateKey?.() ?? randomBytes(32)).toString("hex");
if (!/^0x[0-9a-fA-F]{64}$/.test(hex)) { console.error("HSP_MERCHANT_PRIVATE_KEY missing or not 0x + 64 hex"); process.exit(1); }
const pub = secp256k1.getPublicKey(hex.slice(2), false); // 04 || X || Y
const jwk = { kty: "EC", crv: "secp256k1", x: Buffer.from(pub.slice(1, 33)).toString("base64url"), y: Buffer.from(pub.slice(33)).toString("base64url") };
const pem = createPublicKey({ key: jwk, format: "jwk" }).export({ type: "spki", format: "pem" });
if (!fromEnv) console.log(`# put this in .env (keep it secret):\nHSP_MERCHANT_PRIVATE_KEY=${hex}\n`);
console.log("# public key for HSP merchant registration:\n" + pem);
