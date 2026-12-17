import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export const secret = () => randomBytes(32).toString("hex");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + "." + (await derive(password, salt)).toString("hex");
}
export async function matches(password: string, hash?: string) {
  const [salt, stored] = (hash ?? "0".repeat(32) + "." + "0".repeat(128)).split(
    ".",
  );
  return (
    timingSafeEqual(await derive(password, salt), Buffer.from(stored, "hex")) &&
    !!hash
  );
}
