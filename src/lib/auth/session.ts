import {
  createHash,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'crypto';
import { cookies } from 'next/headers';
import { getAdminClient } from '@/lib/supabase/admin';
import { deserializeUserFromDb } from '@/lib/supabase/initial-seed';
import { AppUser } from '@/types/domain';

export const SESSION_COOKIE = 'primecell_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 12; // 12 horas
const HASH_PREFIX = 'scrypt$';

function getSecret(): string {
  const base =
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    '';
  if (!base) {
    throw new Error(
      'Defina SESSION_SECRET ou SUPABASE_SERVICE_ROLE_KEY para assinar as sessões.'
    );
  }
  return createHash('sha256').update(`primecell-session:${base}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function isPasswordHashed(stored: string): boolean {
  return stored.startsWith(HASH_PREFIX);
}

export function hashPassword(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(plain, salt, 32).toString('hex');
  return `${HASH_PREFIX}${salt}$${hash}`;
}

/** Aceita senha já protegida (scrypt) ou antiga em texto puro (migrada no próximo login). */
export function verifyPassword(stored: string, given: string): boolean {
  if (!stored || !given) return false;
  if (isPasswordHashed(stored)) {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const computed = scryptSync(given, salt, 32).toString('hex');
    return safeEqual(computed, hash);
  }
  return safeEqual(stored, given);
}

function sign(payload: string): string {
  return createHmac('sha256', getSecret()).update(payload).digest('base64url');
}

export function createSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS,
    })
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function readSessionToken(token?: string): string | null {
  if (!token) return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  if (!safeEqual(sign(payload), signature)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (typeof parsed.uid !== 'string') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now() / 1000) {
      return null;
    }
    return parsed.uid;
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string) {
  const store = await cookies();
  store.set(SESSION_COOKIE, createSessionToken(userId), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

/** Usuário da sessão atual (ativo), ou null. O campo password vem com o valor armazenado: nunca devolva ao cliente. */
export async function getSessionUser(): Promise<AppUser | null> {
  const store = await cookies();
  const userId = readSessionToken(store.get(SESSION_COOKIE)?.value);
  if (!userId) return null;
  const supabase = getAdminClient();
  const { data, error } = await supabase
    .from('app_users')
    .select('*')
    .eq('id', userId)
    .limit(1);
  if (error || !data || data.length === 0) return null;
  const user = deserializeUserFromDb(data[0] as Record<string, unknown>);
  return user.active === false ? null : user;
}

export function isAdmin(user: AppUser | null): boolean {
  return Boolean(user && user.roles.includes('admin'));
}
