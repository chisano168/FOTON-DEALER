import { hash, verify } from '@node-rs/argon2';
import crypto from 'node:crypto';

// Argon2id (algorithm 2) with OWASP-recommended parameters
const OPTS = { algorithm: 2 as const, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashSecret = (plain: string) => hash(plain, OPTS);
export async function verifySecret(hashStr: string, plain: string) {
  try {
    return await verify(hashStr, plain);
  } catch {
    return false;
  }
}
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

// Constant-cost dummy verification to avoid user-enumeration timing differences
let dummyHash: Promise<string> | null = null;
export async function dummyVerify(plain: string) {
  dummyHash ??= hashSecret('dummy-password-for-timing');
  await verifySecret(await dummyHash, plain);
  return false;
}

export function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 10) return 'Password must be at least 10 characters';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers';
  return null;
}
