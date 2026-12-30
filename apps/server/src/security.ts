import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Database, Queryable } from './database.js';
import type { Config } from './config.js';

const passwordProfile = '65536,8,2';
const currentCost = { N: 65536, r: 8, p: 2, maxmem: 96 * 1024 * 1024 };
const legacyCost = { N: 16384, r: 8, p: 1 };
let activeDerivations = 0;
export const sessionCookie = 'converge_session';
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
export interface User { id: string; email: string; name: string }

export class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) { super(message); }
}

async function derive(password: string, salt: string, legacy = false): Promise<Buffer> {
  if (activeDerivations >= 4) throw new HttpError(429, 'Máy chủ đang xử lý đăng nhập. Vui lòng thử lại sau.');
  activeDerivations++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, legacy ? legacyCost : currentCost, (error, key) => error ? reject(error) : resolve(key));
    });
  } finally { activeDerivations--; }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `scrypt$${passwordProfile}$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, encoded?: string) {
  const fields = encoded?.split('$') ?? [];
  const legacy = fields.length === 3 && fields[0] === 'scrypt';
  const known = legacy || (fields.length === 4 && fields[0] === 'scrypt' && fields[1] === passwordProfile);
  const salt = fields.at(-2) ?? '';
  const digest = fields.at(-1) ?? '';
  const validEncoding = known && /^[a-f0-9]{32}$/.test(salt) && /^[a-f0-9]{128}$/.test(digest);
  const key = await derive(password, validEncoding ? salt : 'dummy-authentication-salt', validEncoding && legacy);
  const matches = timingSafeEqual(key, validEncoding ? Buffer.from(digest, 'hex') : Buffer.alloc(64));
  return { valid: validEncoding && matches, needsUpgrade: validEncoding && matches && legacy };
}

export function hashToken(token: string): string { return createHash('sha256').update(token).digest('hex'); }

/** Shared-NAT users receive independent budgets only after their opaque session is verified. */
export async function rateLimitKey(db:Queryable,request:FastifyRequest):Promise<string> {
  const path=request.routeOptions.url??request.url.split('?')[0]??'';
  const fallback=`ip:${request.ip}`;
  // Logging in or registering must never gain a new IP budget by supplying another valid account's cookie.
  if(path.startsWith('/api/auth/')) return fallback;
  const token=request.cookies[sessionCookie];
  if(!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return fallback;
  try {
    const session=(await db.query<{user_id:string}>('SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>now()',[hashToken(token)])).rows[0];
    if(session) return `user:${session.user_id}`;
  } catch {
    // Failure to verify a session never creates an authenticated rate-limit identity.
  }
  return fallback;
}

export async function createSession(db: Queryable, userId: string, config: Config) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionDays * 86_400_000);
  await db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [hashToken(token), userId, expires]);
  return { token, expires };
}

export function setSessionCookie(reply: FastifyReply, session: { token: string; expires: Date }, config: Config) {
  reply.setCookie(sessionCookie, session.token, { path: '/', httpOnly: true, secure: config.production, sameSite: 'lax', expires: session.expires });
}

export async function currentUser(db: Queryable, request: FastifyRequest): Promise<User> {
  const token = request.cookies[sessionCookie];
  if (!token) throw new HttpError(401, 'Vui lòng đăng nhập.');
  const result = await db.query<User>(
    'SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()', [hashToken(token)],
  );
  if (!result.rows[0]) throw new HttpError(401, 'Phiên đăng nhập đã hết hạn.');
  return result.rows[0];
}

export async function documentGrant(db:Queryable,documentId:string,userId:string){
  const grant=(await db.query<{role:Role;access_expires_at:Date|string|null}>('SELECT role,access_expires_at FROM document_members WHERE document_id=$1 AND user_id=$2 AND (access_expires_at IS NULL OR access_expires_at>now())',[documentId,userId])).rows[0];
  if(!grant)throw new HttpError(404,'Không tìm thấy tài liệu hoặc bạn không có quyền truy cập.');
  return {role:grant.role,expiresAt:grant.access_expires_at?new Date(grant.access_expires_at).getTime():Number.POSITIVE_INFINITY};
}
export async function documentRole(db: Queryable, documentId: string, userId: string): Promise<Role> {
  return (await documentGrant(db,documentId,userId)).role;
}
export async function documentPermissions(db:Queryable,id:string,userId:string){
  const grant=await documentGrant(db,id,userId);
  const policy=(await db.query<{allow_download:boolean;allow_print:boolean;allow_copy:boolean;editors_can_share:boolean}>('SELECT allow_download,allow_print,allow_copy,editors_can_share FROM documents WHERE id=$1',[id])).rows[0];
  if(!policy)throw new HttpError(404,'Không tìm thấy tài liệu.');
  const owner=grant.role==='owner';
  return {download:owner||policy.allow_download,print:owner||policy.allow_print,copy:owner||policy.allow_copy,share:owner||grant.role==='editor'&&policy.editors_can_share,expiresAt:Number.isFinite(grant.expiresAt)?new Date(grant.expiresAt).toISOString():null};
}

export function requireWrite(role: Role): void {
  if (role !== 'owner' && role !== 'editor') throw new HttpError(403, 'Bạn chỉ có quyền xem tài liệu.');
}

export function requireOwner(role: Role): void {
  if (role !== 'owner') throw new HttpError(403, 'Thao tác này yêu cầu quyền chủ tài liệu.');
}

export function checkOrigin(request: FastifyRequest, config: Config): void {
  const supplied = request.headers.origin;
  if (!supplied) throw new HttpError(403, 'Thiếu nguồn yêu cầu.');
  if (supplied === config.publicOrigin) return;
  if (config.production) throw new HttpError(403, 'Nguồn yêu cầu không được phép.');
  let origin: URL;
  try { origin = new URL(supplied); } catch { throw new HttpError(403, 'Nguồn yêu cầu không hợp lệ.'); }
  const expected = new URL(config.publicOrigin);
  if (supplied === origin.origin && ['localhost', '127.0.0.1'].includes(origin.hostname)
      && ['localhost', '127.0.0.1'].includes(expected.hostname) && origin.port === expected.port && origin.protocol === expected.protocol) return;
  throw new HttpError(403, 'Nguồn yêu cầu không được phép.');
}
