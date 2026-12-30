import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Config } from './config.js';
import type { Queryable } from './database.js';
import { HttpError } from './security.js';
import { verificationEmail, type VerificationPurpose as Purpose } from './verification-email.js';

export type SendVerification = (email: string, otp: string, purpose: Purpose, existingAccount?: boolean) => Promise<void>;

export function requireMail(sender: SendVerification | undefined): SendVerification {
  if (!sender) throw new HttpError(503, 'Dịch vụ gửi mã qua email chưa được cấu hình.');
  return sender;
}

export function smtpSender(config: NonNullable<Config['smtp']>): SendVerification {
  const transport = nodemailer.createTransport({
    host: config.host, port: config.port, secure: config.port === 465, requireTLS: true,
    auth: { user: config.user, pass: config.password },
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return async (email, otp, purpose, existingAccount) => {
    await transport.sendMail({
      from: config.from, to: { name: '', address: email }, ...verificationEmail(otp, purpose, existingAccount),
    });
  };
}

function digest(secret: string, email: string, purpose: Purpose, nonce: string, otp: string) {
  return createHmac('sha256', secret).update(JSON.stringify([email, purpose, nonce, otp])).digest('hex');
}

export async function requestVerification(db: Queryable, sender: SendVerification, secret: string, email: string, purpose: Purpose) {
  const otp = String(randomInt(1_000_000)).padStart(6, '0');
  const nonce = randomBytes(16).toString('hex');
  const hash = digest(secret, email, purpose, nonce, otp);
  await db.query('DELETE FROM email_otps WHERE expires_at <= now()');
  const issued = await db.query(`INSERT INTO email_otps(email,purpose,nonce,code_hash)
    VALUES ($1,$2,$3,$4)
    ON CONFLICT(email,purpose) DO UPDATE
      SET nonce=EXCLUDED.nonce, code_hash=EXCLUDED.code_hash, issued_at=now(),
          expires_at=now()+interval '15 minutes', attempts_remaining=5
    WHERE email_otps.issued_at <= now()-interval '60 seconds' RETURNING nonce`, [email, purpose, nonce, hash]);
  if (!issued.rows.length) return false;
  try { await sender(email, otp, purpose); }
  catch {
    await db.query('DELETE FROM email_otps WHERE email=$1 AND purpose=$2 AND nonce=$3', [email, purpose, nonce]);
    throw new HttpError(503, 'Chưa gửi được mã xác nhận. Vui lòng thử lại.');
  }
  return true;
}

// Call inside a transaction. A false result must commit so incorrect attempts remain counted.
export async function consumeVerification(tx: Queryable, secret: string, email: string, purpose: Purpose, otp: string) {
  const row = (await tx.query<{ nonce: string; code_hash: string; attempts_remaining: number }>(
    'SELECT nonce,code_hash,attempts_remaining FROM email_otps WHERE email=$1 AND purpose=$2 AND expires_at>now() FOR UPDATE',
    [email, purpose],
  )).rows[0];
  if (!row || row.attempts_remaining < 1) return false;
  const provided = digest(secret, email, purpose, row.nonce, otp);
  if (!timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(provided, 'hex'))) {
    await tx.query('UPDATE email_otps SET attempts_remaining=attempts_remaining-1 WHERE email=$1 AND purpose=$2', [email, purpose]);
    return false;
  }
  await tx.query('DELETE FROM email_otps WHERE email=$1 AND purpose=$2', [email, purpose]);
  return true;
}
