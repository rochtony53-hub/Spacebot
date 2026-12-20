// Utilitaires communs : reponses JSON, erreurs, hachage, limitation de debit.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export function fail(status, message) {
  return json({ error: message }, status);
}

const enc = new TextEncoder();

export function b64u(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

/** Comparaison a temps constant de deux chaines (via leurs empreintes SHA-256). */
export async function safeEqual(a, b) {
  const [x, y] = await Promise.all([sha256Hex('a:' + a), sha256Hex('a:' + b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
}

export async function ipHash(env, request) {
  return (await sha256Hex((env.SESSION_SECRET || 'spacebot') + '|' + clientIp(request))).slice(0, 24);
}

/** Limite de debit simple dans D1 : `limit` appels par fenetre de `windowSec` secondes. */
export async function rateLimit(env, key, limit, windowSec, message = 'Trop de requêtes, réessayez dans un instant.') {
  const t = now();
  const row = await env.DB.prepare('SELECT n, reset_at FROM rate WHERE key = ?').bind(key).first();
  if (!row || row.reset_at <= t) {
    await env.DB.prepare(
      'INSERT INTO rate (key, n, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET n = 1, reset_at = excluded.reset_at'
    ).bind(key, t + windowSec).run();
    if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM rate WHERE reset_at <= ?').bind(t).run();
    return;
  }
  if (row.n >= limit) throw new HttpError(429, message);
  await env.DB.prepare('UPDATE rate SET n = n + 1 WHERE key = ?').bind(key).run();
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Nettoie un texte saisi : retire les caracteres de controle, normalise les retours a la ligne. */
export function cleanText(s, max) {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, max);
}

/** URL http(s) valide ou null. */
export function safeUrl(u) {
  if (!u) return null;
  try {
    const x = new URL(String(u).trim());
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return null;
    return x.toString().slice(0, 600);
  } catch {
    return null;
  }
}

export function extractTags(body) {
  const out = [];
  const re = /(^|[\s(])#([\p{L}\p{N}_]{2,32})/gu;
  let m;
  while ((m = re.exec(body))) out.push(m[2].toLowerCase());
  return out;
}

/** Ligne finale "lien: https://... | Libelle" (utilisee par le bot Telegram). */
export function parseLinkLine(text) {
  const lines = String(text || '').split('\n');
  const last = (lines[lines.length - 1] || '').trim();
  const m = /^(?:lien|link)\s*:\s*(https?:\/\/\S+)\s*(?:\|\s*(.{1,60}))?$/i.exec(last);
  if (!m) return { body: String(text || ''), link_url: null, link_label: null };
  lines.pop();
  return { body: lines.join('\n').trim(), link_url: safeUrl(m[1]), link_label: m[2] ? m[2].trim() : null };
}
