// Shared crypto for the sign-up form, the dashboard and the key ceremony.
// Runs unchanged in browsers and in Node 20+ (Web Crypto in both).
//
// Sealing (form): a fresh AES-256-GCM key encrypts {name, email}; the study's
// RSA-OAEP-3072 public key encrypts that AES key. The server stores the result
// and cannot open it.
//
// Unlocking (dashboard): one passphrase, two independent PBKDF2 derivations.
//   auth salt -> a 64-hex token the server checks against a stored hash
//   wrap salt -> the AES key that unwraps the RSA private key
// So the server can verify a researcher without ever being able to decrypt.

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
export const PBKDF2_ITER = 600000;
const AUTH_SALT = 'cardiosimple-study/auth/v1';
const WRAP_SALT = 'cardiosimple-study/wrap/v1';

export function b64(bytes) {
  let s = '';
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s);
}
export function unb64(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

const normalize = (p) => String(p).trim().toLowerCase();

async function pbkdf2Bits(passphrase, salt) {
  const base = await subtle.importKey('raw', enc.encode(normalize(passphrase)), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: PBKDF2_ITER }, base, 256));
}

export async function deriveAuthToken(passphrase) {
  const bits = await pbkdf2Bits(passphrase, AUTH_SALT);
  return [...bits].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export async function deriveWrapKey(passphrase) {
  const bits = await pbkdf2Bits(passphrase, WRAP_SALT);
  return subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function seal(publicJwk, obj) {
  const pub = await subtle.importKey('jwk', { ...publicJwk, ext: true },
    { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const aesRaw = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const aes = await subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, aes, enc.encode(JSON.stringify(obj)));
  const ek = await subtle.encrypt({ name: 'RSA-OAEP' }, pub, aesRaw);
  aesRaw.fill(0);
  return { v: 1, ek: b64(ek), iv: b64(iv), ct: b64(ct) };
}

export async function unwrapPrivateKey(passphrase, wrapped) {
  const key = await deriveWrapKey(passphrase);
  const pkcs8 = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(wrapped.iv) }, key, unb64(wrapped.ct));
  return subtle.importKey('pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
}

export async function open(privateKey, sealed) {
  const s = typeof sealed === 'string' ? JSON.parse(sealed) : sealed;
  const aesRaw = await subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, unb64(s.ek));
  const aes = await subtle.importKey('raw', aesRaw, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) }, aes, unb64(s.ct));
  return JSON.parse(dec.decode(pt));
}
