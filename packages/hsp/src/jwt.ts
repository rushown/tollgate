import { createHash } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1";
import type { Hex } from "viem";

/**
 * ES256K JWT (ECDSA over secp256k1, SHA-256, raw r||s signature) — the format public
 * HSP integrations use to sign Cart Mandates with the merchant key.
 */
const b64url = (b: Buffer | Uint8Array | string) => Buffer.from(b).toString("base64url");

export function signEs256kJwt(payload: Record<string, unknown>, privateKey: Hex, kid?: string): string {
  const header = { alg: "ES256K", typ: "JWT", ...(kid ? { kid } : {}) };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const digest = createHash("sha256").update(input).digest();
  const sig = secp256k1.sign(digest, privateKey.slice(2), { lowS: true });
  return `${input}.${b64url(sig.toCompactRawBytes())}`;
}

export function verifyEs256kJwt(jwt: string, publicKey: Uint8Array): boolean {
  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) return false;
  const digest = createHash("sha256").update(`${h}.${p}`).digest();
  return secp256k1.verify(Buffer.from(s, "base64url"), digest, publicKey);
}
