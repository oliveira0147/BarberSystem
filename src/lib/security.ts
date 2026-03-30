import { pbkdf2Sync, randomBytes, timingSafeEqual } from "crypto";

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEYLEN = 32;
const PBKDF2_DIGEST = "sha256";

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(
    password,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  ).toString("hex");
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

export function verifyPassword(password: string, encoded: string): boolean {
  const parts = encoded.split("$");
  if (parts.length !== 4) return false;
  const [algo, iterationsRaw, salt, expectedHex] = parts;
  if (algo !== "pbkdf2_sha256") return false;

  const iterations = Number(iterationsRaw);
  if (!Number.isFinite(iterations) || iterations < 1) return false;
  if (!salt || !expectedHex) return false;

  const computedHex = pbkdf2Sync(
    password,
    salt,
    iterations,
    PBKDF2_KEYLEN,
    PBKDF2_DIGEST,
  ).toString("hex");

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const computedBuf = Buffer.from(computedHex, "hex");
  if (expectedBuf.length !== computedBuf.length) return false;
  return timingSafeEqual(expectedBuf, computedBuf);
}
