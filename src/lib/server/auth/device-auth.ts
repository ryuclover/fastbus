import { createPublicKey, randomBytes, randomUUID, verify } from "node:crypto";
import { z } from "zod";
import { db, transaction } from "../db/database";
import { digest, emailIndex, hashPassword, seal } from "./crypto";
import { HttpError } from "../http";

/**
 * Login pela extensão do navegador. A extensão guarda uma chave privada que nunca sai dela
 * (não exportável) e prova quem é assinando um desafio. O servidor só conhece a chave pública.
 */
const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const devicePublicKey = z
  .object({
    kty: z.literal("EC"),
    crv: z.literal("P-256"),
    x: coordinate,
    y: coordinate,
  })
  .strict();
export type DevicePublicKey = z.infer<typeof devicePublicKey>;

export const CHALLENGE_MS = 2 * 60_000;
export const REQUEST_SKEW_MS = 60_000;
const LOGIN_PREFIX = "fastbus-device-login-v1:";
const REQUEST_PREFIX = "fastbus-device-request-v1:";

export const keyHash = (key: DevicePublicKey) => digest(`${key.x}.${key.y}`);

export function signatureIsValid(
  key: DevicePublicKey,
  message: string,
  signature: string,
) {
  try {
    const bytes = Buffer.from(signature, "base64url");
    if (bytes.length !== 64) return false;
    return verify(
      "sha256",
      Buffer.from(message),
      {
        key: createPublicKey({
          key: { kty: key.kty, crv: key.crv, x: key.x, y: key.y },
          format: "jwk",
        }),
        dsaEncoding: "ieee-p1363",
      },
      bytes,
    );
  } catch {
    return false;
  }
}

export async function issueChallenge() {
  const nonce = randomBytes(24).toString("base64url");
  const expiresAt = Date.now() + CHALLENGE_MS;
  await db()
    .prepare("DELETE FROM device_challenges WHERE expires_at<=?")
    .run(Date.now());
  await db()
    .prepare("INSERT INTO device_challenges(nonce,expires_at) VALUES (?,?)")
    .run(nonce, expiresAt);
  return { nonce, expiresAt };
}

export const loginProof = z
  .object({
    nonce: z.string().regex(/^[A-Za-z0-9_-]{32}$/),
    publicKey: devicePublicKey,
    signature: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  })
  .strict();
export type LoginProof = z.infer<typeof loginProof>;

/** Valid only once: the challenge is consumed even if the rest of the login fails. */
async function consumeChallenge(nonce: string) {
  const used = await db()
    .prepare("DELETE FROM device_challenges WHERE nonce=? AND expires_at>?")
    .run(nonce, Date.now());
  return used.changes === 1;
}

export type DeviceLogin = {
  userId: string;
  created: boolean;
  linked: boolean;
};

/**
 * Proves the key, then returns the account that owns this device. With a signed-in account
 * (`current`) the device is attached to it; otherwise the device's own account is used, and
 * created on first use when registration is open.
 */
export async function loginWithDevice(
  proof: LoginProof,
  options: { current?: string; allowCreate: boolean },
): Promise<DeviceLogin> {
  if (
    !signatureIsValid(
      proof.publicKey,
      LOGIN_PREFIX + proof.nonce,
      proof.signature,
    ) ||
    !(await consumeChallenge(proof.nonce))
  )
    throw new HttpError(401, "Não foi possível validar a extensão.");
  const hash = keyHash(proof.publicKey);
  const existing = (await db()
    .prepare("SELECT id,user_id FROM devices WHERE key_hash=?")
    .get(hash)) as { id: string; user_id: string } | undefined;
  const current = options.current;
  if (current) {
    if (existing?.user_id === current)
      return { userId: current, created: false, linked: false };
    return transaction(async () => {
      if (existing) {
        await db()
          .prepare("UPDATE devices SET user_id=?,last_seen_at=? WHERE id=?")
          .run(current, Date.now(), existing.id);
        // The account that only existed for this browser is empty now: drop it.
        await db()
          .prepare(
            "DELETE FROM users WHERE id=? AND NOT EXISTS (SELECT 1 FROM devices WHERE user_id=users.id) AND NOT EXISTS (SELECT 1 FROM monitors WHERE user_id=users.id)",
          )
          .run(existing.user_id);
      } else
        await db()
          .prepare(
            "INSERT INTO devices(id,user_id,key_hash,public_key,created_at,last_seen_at) VALUES (?,?,?,?,?,?)",
          )
          .run(
            randomUUID(),
            current,
            hash,
            JSON.stringify(proof.publicKey),
            Date.now(),
            Date.now(),
          );
      return { userId: current, created: false, linked: true };
    });
  }
  if (existing) {
    await db()
      .prepare("UPDATE devices SET last_seen_at=? WHERE id=?")
      .run(Date.now(), existing.id);
    return { userId: existing.user_id, created: false, linked: false };
  }
  if (!options.allowCreate)
    throw new HttpError(
      403,
      "Novos cadastros estão desativados neste servidor.",
    );
  const userId = randomUUID();
  const password = await hashPassword(randomBytes(32).toString("hex"));
  await transaction(async () => {
    await db()
      .prepare(
        "INSERT INTO users(id,email_hash,profile,password,created_at) VALUES (?,?,?,?,?)",
      )
      .run(
        userId,
        emailIndex(`dispositivo:${hash}`),
        seal({ name: "Viajante", email: "", device: true }, userId),
        password,
        Date.now(),
      );
    await db()
      .prepare(
        "INSERT INTO devices(id,user_id,key_hash,public_key,created_at,last_seen_at) VALUES (?,?,?,?,?,?)",
      )
      .run(
        randomUUID(),
        userId,
        hash,
        JSON.stringify(proof.publicKey),
        Date.now(),
        Date.now(),
      );
  });
  return { userId, created: true, linked: false };
}

/** Requests from the extension itself (no cookie): signed with the device key, valid for a minute. */
export async function authenticateDevice(
  request: Request,
): Promise<{ userId: string; deviceId: string }> {
  const keyId = request.headers.get("x-fastbus-key") ?? "";
  const stamp = request.headers.get("x-fastbus-ts") ?? "";
  const signature = request.headers.get("x-fastbus-sig") ?? "";
  const time = Number(stamp);
  if (
    !/^[a-f0-9]{64}$/.test(keyId) ||
    !Number.isSafeInteger(time) ||
    Math.abs(Date.now() - time) > REQUEST_SKEW_MS
  )
    throw new HttpError(401, "Extensão não reconhecida.");
  const device = (await db()
    .prepare("SELECT id,user_id,public_key FROM devices WHERE key_hash=?")
    .get(keyId)) as
    { id: string; user_id: string; public_key: string } | undefined;
  const url = new URL(request.url);
  const message = `${REQUEST_PREFIX}${request.method}:${url.pathname}${url.search}:${stamp}`;
  if (
    !device ||
    !signatureIsValid(
      devicePublicKey.parse(JSON.parse(device.public_key)),
      message,
      signature,
    )
  )
    throw new HttpError(401, "Extensão não reconhecida.");
  await db()
    .prepare("UPDATE devices SET last_seen_at=? WHERE id=?")
    .run(Date.now(), device.id);
  return { userId: device.user_id, deviceId: device.id };
}
