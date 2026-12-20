// Authentification admin : mot de passe -> jeton signe (HMAC-SHA256), valable 7 jours.
import { HttpError, b64u, b64uDecode, hmac, safeEqual, now } from './util.js';

const TTL = 7 * 24 * 3600;

function secretOf(env) {
  const s = env.SESSION_SECRET || env.ADMIN_PASSWORD;
  if (!s) throw new HttpError(503, "L'espace admin n'est pas configuré (ADMIN_PASSWORD manquant).");
  return s;
}

export async function checkPassword(env, password) {
  if (!env.ADMIN_PASSWORD) throw new HttpError(503, "L'espace admin n'est pas configuré (ADMIN_PASSWORD manquant).");
  return safeEqual(String(password || ''), String(env.ADMIN_PASSWORD));
}

export async function makeToken(env) {
  const payload = b64u(new TextEncoder().encode(JSON.stringify({ exp: now() + TTL, r: crypto.randomUUID().slice(0, 8) })));
  const sig = b64u(await hmac(secretOf(env), payload));
  return `${payload}.${sig}`;
}

export async function isAdmin(env, request) {
  const h = request.headers.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  let secret;
  try {
    secret = secretOf(env);
  } catch {
    return false;
  }
  const expected = b64u(await hmac(secret, payload));
  if (!(await safeEqual(sig, expected))) return false;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64uDecode(payload)));
    return typeof data.exp === 'number' && data.exp > now();
  } catch {
    return false;
  }
}

export async function requireAdmin(env, request) {
  if (!(await isAdmin(env, request))) throw new HttpError(401, 'Accès réservé à l’administrateur.');
}
