// Haven — client-side encryption
//
// Every record that touches storage is encrypted with AES-256-GCM using a key
// derived from the user's passphrase via PBKDF2-SHA256 (600,000 iterations —
// OWASP's 2023+ recommendation for PBKDF2-SHA256). The passphrase itself is
// never stored. Only a random salt and an encrypted "verifier" blob (used to
// confirm the passphrase on unlock) are kept in localStorage — both are
// useless without the passphrase.
//
// SECURITY_PARAMS below is read by the scheduled security-review task: bump
// PBKDF2_ITERATIONS upward over time as hardware gets faster, never downward.
const Haven_Crypto = (() => {
  const SECURITY_PARAMS = {
    PBKDF2_ITERATIONS: 600000,
    HASH: 'SHA-256',
    KEY_LENGTH: 256,
    LAST_REVIEWED: '2026-08-01',
  };

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function toB64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function fromB64(str) {
    const bin = atob(str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  async function deriveKey(passphrase, saltB64) {
    const salt = fromB64(saltB64);
    const keyMaterial = await crypto.subtle.importKey(
      'raw', enc.encode(passphrase), { name: 'PBKDF2' }, false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: SECURITY_PARAMS.PBKDF2_ITERATIONS, hash: SECURITY_PARAMS.HASH },
      keyMaterial,
      { name: 'AES-GCM', length: SECURITY_PARAMS.KEY_LENGTH },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function randomSaltB64() {
    return toB64(crypto.getRandomValues(new Uint8Array(16)).buffer);
  }

  async function encrypt(key, plainObj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = enc.encode(JSON.stringify(plainObj));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return { iv: toB64(iv.buffer), data: toB64(ciphertext) };
  }

  async function decrypt(key, payload) {
    const iv = new Uint8Array(fromB64(payload.iv));
    const data = fromB64(payload.data);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return JSON.parse(dec.decode(plainBuf));
  }

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (crypto.getRandomValues(new Uint8Array(1))[0]) % 16;
      const v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  return { SECURITY_PARAMS, deriveKey, randomSaltB64, encrypt, decrypt, toB64, fromB64, uuid };
})();
