// Users' Anthropic API keys at rest: AES-256-GCM under a server secret
// (ASSISTANT_KEY_SECRET, 32 random bytes in base64), with the owner's id as
// additional data so a ciphertext only opens for the account it was made
// for. WebCrypto only, so it runs in Deno and in the app's tests alike.

export const KEY_PATTERN = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

function toB64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(text: string) {
  const chars = atob(text);
  const out = new Uint8Array(chars.length);
  for (let i = 0; i < chars.length; i++) out[i] = chars.charCodeAt(i);
  return out;
}

async function importSecret(secretB64: string): Promise<CryptoKey> {
  const raw = fromB64(secretB64);
  if (raw.length !== 32) throw new Error("ASSISTANT_KEY_SECRET must be 32 bytes, base64-encoded.");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function keyHint(apiKey: string): string {
  return `…${apiKey.slice(-4)}`;
}

export async function sealKey(secretB64: string, ownerId: string, apiKey: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(ownerId) },
    await importSecret(secretB64),
    new TextEncoder().encode(apiKey)
  );
  const out = new Uint8Array(12 + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), 12);
  return toB64(out);
}

export async function openKey(secretB64: string, ownerId: string, ciphertext: string): Promise<string> {
  const bytes = fromB64(ciphertext);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode(ownerId) },
    await importSecret(secretB64),
    bytes.slice(12)
  );
  return new TextDecoder().decode(plain);
}
