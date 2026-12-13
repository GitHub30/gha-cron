import { createHmac, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base64urlDecode, pemToPkcs8, signRs256Jwt, signToken, verifyToken, verifyWebhookSignature } from "../src/crypto";
import { safeReturnTo, type Env } from "../src/env";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pkcs1Pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString(); // what GitHub hands out
const pkcs8Pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

describe("GitHub App JWT", () => {
  for (const [label, pem] of [
    ["PKCS#1", pkcs1Pem],
    ["PKCS#8", pkcs8Pem],
    ["PKCS#1 with escaped newlines", pkcs1Pem.replace(/\n/g, "\\n")],
  ] as const) {
    it(`signs RS256 with a ${label} key`, async () => {
      const jwt = await signRs256Jwt(pem, { iss: "123", iat: 1, exp: 2 });
      const [h, p, s] = jwt.split(".");
      expect(JSON.parse(new TextDecoder().decode(base64urlDecode(h)))).toEqual({ alg: "RS256", typ: "JWT" });
      expect(JSON.parse(new TextDecoder().decode(base64urlDecode(p)))).toEqual({ iss: "123", iat: 1, exp: 2 });
      const ok = verify("RSA-SHA256", Buffer.from(`${h}.${p}`), publicKey, Buffer.from(base64urlDecode(s)));
      expect(ok).toBe(true);
    });
  }
  it("wraps PKCS#1 into the same PKCS#8 DER node produces", () => {
    const der = privateKey.export({ type: "pkcs8", format: "der" });
    expect(Buffer.from(pemToPkcs8(pkcs1Pem)).equals(der)).toBe(true);
  });
});

describe("webhook signature", () => {
  it("accepts GitHub's X-Hub-Signature-256 and rejects others", async () => {
    const body = new TextEncoder().encode('{"zen":"Keep it logically awesome."}');
    const sig = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
    expect(await verifyWebhookSignature("s3cret", body.buffer as ArrayBuffer, sig)).toBe(true);
    expect(await verifyWebhookSignature("other", body.buffer as ArrayBuffer, sig)).toBe(false);
    expect(await verifyWebhookSignature("s3cret", body.buffer as ArrayBuffer, null)).toBe(false);
    expect(await verifyWebhookSignature("s3cret", body.buffer as ArrayBuffer, "sha256=zz")).toBe(false);
    expect(await verifyWebhookSignature("", body.buffer as ArrayBuffer, sig)).toBe(false);
  });
});

describe("signed state tokens", () => {
  it("round-trips and expires", async () => {
    const tok = await signToken("k", { t: Date.now(), r: "https://example.com/" });
    expect(await verifyToken<{ r: string }>("k", tok, 60_000)).toMatchObject({ r: "https://example.com/" });
    expect(await verifyToken("other", tok, 60_000)).toBeNull();
    // Change the second-to-last character: the last one may only carry unused padding bits.
    const tampered = tok.slice(0, -2) + (tok.at(-2) === "A" ? "B" : "A") + tok.slice(-1);
    expect(await verifyToken("k", tampered, 60_000)).toBeNull();
    const old = await signToken("k", { t: Date.now() - 120_000 });
    expect(await verifyToken("k", old, 60_000)).toBeNull();
  });
});

describe("safeReturnTo", () => {
  const env = { PAGES_URL: "https://octo.github.io/gha-cron/", ALLOWED_ORIGINS: "http://localhost:8000" } as Env;
  it("only allows the Pages site and ALLOWED_ORIGINS", () => {
    expect(safeReturnTo(env, "https://octo.github.io/gha-cron/?x=1#old")).toBe("https://octo.github.io/gha-cron/?x=1");
    expect(safeReturnTo(env, "http://localhost:8000/docs/")).toBe("http://localhost:8000/docs/");
    expect(safeReturnTo(env, "https://octo.github.io/other-site/")).toBe(env.PAGES_URL);
    expect(safeReturnTo(env, "https://evil.example/")).toBe(env.PAGES_URL);
    expect(safeReturnTo(env, "javascript:alert(1)")).toBe(env.PAGES_URL);
    expect(safeReturnTo(env, null)).toBe(env.PAGES_URL);
  });
});
