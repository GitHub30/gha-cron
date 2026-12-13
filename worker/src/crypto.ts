const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8(s: string): Uint8Array {
  return encoder.encode(s);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function base64url(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? utf8(input) : input;
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlDecode(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return base64ToBytes(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomHex(bytes = 16): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret: string, usage: ("sign" | "verify")[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", utf8(secret), { name: "HMAC", hash: "SHA-256" }, false, usage);
}

export async function hmacSign(secret: string, data: string | Uint8Array): Promise<Uint8Array> {
  const key = await hmacKey(secret, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, typeof data === "string" ? utf8(data) : data);
  return new Uint8Array(sig);
}

/** Constant-time HMAC verification (crypto.subtle.verify). */
export async function hmacVerify(secret: string, data: Uint8Array | ArrayBuffer, signature: Uint8Array): Promise<boolean> {
  const key = await hmacKey(secret, ["verify"]);
  return crypto.subtle.verify("HMAC", key, signature, data);
}

/** Verifies GitHub's X-Hub-Signature-256 header. */
export async function verifyWebhookSignature(secret: string, body: ArrayBuffer, header: string | null): Promise<boolean> {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  const sig = hexToBytes(header.slice("sha256=".length));
  if (!sig || sig.length !== 32) return false;
  return hmacVerify(secret, body, sig);
}

/** Small signed token: base64url(json).base64url(hmac). Used for OAuth/setup state. */
export async function signToken(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = base64url(JSON.stringify(payload));
  const sig = base64url(await hmacSign(secret, body));
  return `${body}.${sig}`;
}

export async function verifyToken<T = Record<string, unknown>>(
  secret: string,
  token: string | null,
  maxAgeMs: number,
): Promise<T | null> {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  let sig: Uint8Array;
  try {
    sig = base64urlDecode(token.slice(dot + 1));
  } catch {
    return null;
  }
  if (!(await hmacVerify(secret, utf8(body), sig))) return null;
  try {
    const payload = JSON.parse(decoder.decode(base64urlDecode(body))) as T & { t?: number };
    if (typeof payload.t !== "number" || Date.now() - payload.t > maxAgeMs || payload.t - Date.now() > 60_000) return null;
    return payload;
  } catch {
    return null;
  }
}

// ---- RSA private key handling for the GitHub App JWT ----

function derLength(len: number): number[] {
  if (len < 0x80) return [len];
  const bytes: number[] = [];
  while (len > 0) {
    bytes.unshift(len & 0xff);
    len = Math.floor(len / 256);
  }
  return [0x80 | bytes.length, ...bytes];
}

function derTlv(tag: number, content: Uint8Array): Uint8Array {
  const len = derLength(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(content, 1 + len.length);
  return out;
}

/** Wraps a PKCS#1 RSAPrivateKey (what GitHub hands out) into PKCS#8 PrivateKeyInfo for WebCrypto. */
export function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array {
  const version = [0x02, 0x01, 0x00];
  // SEQUENCE { OID 1.2.840.113549.1.1.1 (rsaEncryption), NULL }
  const algorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const octet = derTlv(0x04, pkcs1);
  const inner = new Uint8Array(version.length + algorithm.length + octet.length);
  inner.set(version, 0);
  inner.set(algorithm, version.length);
  inner.set(octet, version.length + algorithm.length);
  return derTlv(0x30, inner);
}

export function pemToPkcs8(pem: string): Uint8Array {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const isPkcs1 = /-----BEGIN RSA PRIVATE KEY-----/.test(normalized);
  const isPkcs8 = /-----BEGIN PRIVATE KEY-----/.test(normalized);
  if (!isPkcs1 && !isPkcs8) throw new Error("GitHub App private key must be a PEM (BEGIN RSA PRIVATE KEY or BEGIN PRIVATE KEY)");
  const b64 = normalized.replace(/-----(BEGIN|END)[^-]+-----/g, "").replace(/\s+/g, "");
  const der = base64ToBytes(b64);
  return isPkcs1 ? pkcs1ToPkcs8(der) : der;
}

const keyCache = new Map<string, Promise<CryptoKey>>();

export function importRsaSigningKey(pem: string): Promise<CryptoKey> {
  let p = keyCache.get(pem);
  if (!p) {
    p = crypto.subtle.importKey("pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    p.catch(() => keyCache.delete(pem));
    keyCache.set(pem, p);
  }
  return p;
}

export async function signRs256Jwt(pem: string, payload: Record<string, unknown>): Promise<string> {
  const key = await importRsaSigningKey(pem);
  const data = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, utf8(data));
  return `${data}.${base64url(new Uint8Array(sig))}`;
}
