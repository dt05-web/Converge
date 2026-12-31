import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const developmentOtpKey = randomBytes(32).toString('base64url');

export interface Config {
  livekit?: { url: string; apiKey: string; apiSecret: string };
  production: boolean;
  host: string;
  port: number;
  publicOrigin: string;
  databaseUrl?: string;
  dataDir: string;
  assetDir?: string;
  trustProxy: boolean;
  sessionDays: number;
  leaseSeconds: number;
  iceServers: unknown[];
  turnUrls: string[];
  turnSecret?: string;
  turnTtl: number;
  logger: boolean;
  authRegisterLimit: number;
  otpHmacSecret: string;
  smtp?: { host: string; port: number; user: string; password: string; from: string };
  mergeAI?: { provider: 'moc1'; python: string } | { provider: 'openai'; apiKey: string; model: string };
  semanticShadow?: boolean;
  semanticV3?: {enabled:boolean;python:string};
}

function positive(value: string | undefined, fallback: number, name: string): number {
  const result = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(result) || result < 1) throw new Error(`${name} must be a positive integer`);
  return result;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  if (production && !env.DATABASE_URL) throw new Error('Production requires DATABASE_URL; embedded PostgreSQL is development-only');
  if (production && !env.PUBLIC_ORIGIN) throw new Error('Production requires PUBLIC_ORIGIN');
  const url = new URL(env.PUBLIC_ORIGIN ?? 'http://localhost:3000');
  const publicOrigin = url.origin;
  if (production && !publicOrigin.startsWith('https://')) throw new Error('PUBLIC_ORIGIN must use HTTPS in production');
  if (production && (url.username || url.password || url.pathname !== '/' || url.search || url.hash)) {
    throw new Error('PUBLIC_ORIGIN must contain only an HTTPS scheme, hostname and optional port');
  }
  if (production && env.DATABASE_URL) {
    let database: URL;
    let password: string;
    try {
      database = new URL(env.DATABASE_URL);
      password = decodeURIComponent(database.password);
    } catch { throw new Error('Invalid production DATABASE_URL'); }
    if (!['postgresql:', 'postgres:'].includes(database.protocol)) throw new Error('DATABASE_URL must use PostgreSQL');
    // Other PostgreSQL authentication methods can supply credentials outside the URL.
    for (const value of [password, ...database.searchParams.getAll('password')]) {
      if (value && (value.length < 16 || /^(?:change[-_]?me|replace[-_]?me|your[-_]?password|example[-_]?password)/i.test(value))) {
        throw new Error('Generate a strong PostgreSQL password for production');
      }
    }
  }
  const iceServers: unknown = JSON.parse(env.RTC_ICE_SERVERS_JSON ?? '[]');
  if (!Array.isArray(iceServers)) throw new Error('RTC_ICE_SERVERS_JSON must be an array');
  let authRegisterLimit=8;
  if(!production && ['localhost','127.0.0.1'].includes(new URL(publicOrigin).hostname) && env.DEV_AUTH_REGISTER_LIMIT!==undefined) {
    authRegisterLimit=Math.min(100,positive(env.DEV_AUTH_REGISTER_LIMIT,8,'DEV_AUTH_REGISTER_LIMIT'));
  }
  let mergeAI: Config['mergeAI'];
  if (env.MERGE_AI_ENABLED === '1') {
    const model = env.MERGE_AI_MODEL?.trim();
    const apiKey = env.OPENAI_API_KEY?.trim();
    const provider = env.MERGE_AI_PROVIDER?.trim() || (apiKey || model ? 'openai' : 'moc1');
    if (provider === 'moc1') {
      mergeAI = { provider, python: env.MERGE_AI_PYTHON?.trim() || (process.platform === 'win32' ? 'python' : 'python3') };
    } else if (provider === 'openai') {
      if (!apiKey || !model) throw new Error('Merge AI requires OPENAI_API_KEY and MERGE_AI_MODEL');
      mergeAI = { provider, apiKey, model };
    } else {
      throw new Error('MERGE_AI_PROVIDER must be moc1 or openai');
    }
  }
  let smtp: Config['smtp'];
  if ([env.SMTP_HOST, env.SMTP_USER, env.SMTP_PASSWORD, env.SMTP_FROM].some(Boolean)) {
    if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.SMTP_FROM) {
      throw new Error('Set SMTP_HOST, SMTP_USER, SMTP_PASSWORD and SMTP_FROM together');
    }
    smtp = { host: env.SMTP_HOST, port: positive(env.SMTP_PORT, 587, 'SMTP_PORT'), user: env.SMTP_USER, password: env.SMTP_PASSWORD, from: env.SMTP_FROM };
  }
  const otpHmacSecret = env.OTP_HMAC_SECRET?.trim() || (production ? '' : developmentOtpKey);
  if (Buffer.byteLength(otpHmacSecret) < 32) throw new Error('Set OTP_HMAC_SECRET to a randomly generated secret of at least 32 bytes');
  let livekit: Config['livekit'];
  if (env.LIVEKIT_URL || env.LIVEKIT_API_KEY || env.LIVEKIT_API_SECRET) {
    const { LIVEKIT_URL: url, LIVEKIT_API_KEY: apiKey, LIVEKIT_API_SECRET: apiSecret } = env;
    if (!url || !apiKey || !apiSecret || apiSecret.length < 32) throw Error('Incomplete LiveKit configuration');
    const endpoint = new URL(url);
    if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
        (endpoint.protocol !== 'wss:' && !(endpoint.protocol === 'ws:' && !production &&
          ['localhost', '127.0.0.1'].includes(endpoint.hostname)))) throw Error('Invalid LiveKit endpoint');
    livekit = { url, apiKey, apiSecret };
  }
  return {
    livekit,
    production,
    otpHmacSecret,
    host: env.HOST ?? '127.0.0.1',
    port: positive(env.PORT, 3388, 'PORT'),
    publicOrigin,
    databaseUrl: env.DATABASE_URL,
    dataDir: env.PGLITE_DATA_DIR ?? resolve(process.cwd(), '.data', 'postgres'),
    assetDir: env.ASSET_DATA_DIR ? resolve(env.ASSET_DATA_DIR) : undefined,
    trustProxy: env.TRUST_PROXY === 'true',
    sessionDays: positive(env.SESSION_DAYS, 7, 'SESSION_DAYS'),
    leaseSeconds: positive(env.P2P_LEASE_SECONDS, 120, 'P2P_LEASE_SECONDS'),
    iceServers,
    turnUrls: (env.TURN_URLS ?? '').split(',').map(v => v.trim()).filter(Boolean),
    turnSecret: env.TURN_SHARED_SECRET,
    turnTtl: positive(env.TURN_TTL_SECONDS, 600, 'TURN_TTL_SECONDS'),
    logger: env.LOG_LEVEL !== 'silent',
    authRegisterLimit,
    smtp,
    mergeAI,
    semanticShadow: env.ARSM_SEMANTIC_SHADOW === '1',
    semanticV3: env.ARSM3_RUNTIME_ENABLED === '1' ? {enabled:true,python:env.ARSM3_PYTHON?.trim()||env.MERGE_AI_PYTHON?.trim()||(process.platform==='win32'?'python':'python3')} : undefined,
  };
}
