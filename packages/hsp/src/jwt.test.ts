import { test } from "node:test";
import assert from "node:assert/strict";
import { secp256k1 } from "@noble/curves/secp256k1";
import { signEs256kJwt, verifyEs256kJwt } from "./jwt.js";

test("ES256K JWT round-trips and detects tampering", () => {
  const sk = ("0x" + "42".repeat(32)) as `0x${string}`;
  const pk = secp256k1.getPublicKey(sk.slice(2));
  const jwt = signEs256kJwt({ cart_mandate_id: "x", amount: "1" }, sk);
  assert.ok(verifyEs256kJwt(jwt, pk));
  const [h, , s] = jwt.split(".");
  const forged = `${h}.${Buffer.from(JSON.stringify({ cart_mandate_id: "x", amount: "999" })).toString("base64url")}.${s}`;
  assert.equal(verifyEs256kJwt(forged, pk), false);
});
