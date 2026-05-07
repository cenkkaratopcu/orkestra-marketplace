import crypto from 'node:crypto';

import { loadConfig } from './config.js';

/**
 * Per-user Cursor API key'leri uretildikleri makinede AES-256-GCM ile sifrelenip
 * DB'de tutulur. ENV'deki USER_KEY_ENCRYPTION_KEY 32 byte (64 hex) olmali.
 */

const ALGO = 'aes-256-gcm' as const;
const IV_LEN = 12;
const TAG_LEN = 16;

function getKey(): Buffer {
  const cfg = loadConfig();
  return Buffer.from(cfg.USER_KEY_ENCRYPTION_KEY, 'hex');
}

export function encryptSecret(plaintext: string): string {
  const key = getKey();
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

export function decryptSecret(encoded: string): string {
  const key = getKey();
  const buf = Buffer.from(encoded, 'base64');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const data = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}
