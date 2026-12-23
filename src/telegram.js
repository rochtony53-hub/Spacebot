// Stockage des photos / videos dans Telegram (bot + canal prive) et relecture a la demande.
import { HttpError } from './util.js';

export const MAX_VIDEO = 20 * 1024 * 1024; // limite de l'API Bot de Telegram pour RELIRE un fichier (getFile)
export const MAX_PHOTO = 10 * 1024 * 1024; // limite de sendPhoto ; au-dela : envoi comme document
export const MAX_DOC = 20 * 1024 * 1024;

const base = (env) => `https://api.telegram.org/bot${env.BOT_TOKEN}`;

export async function tg(env, method, body) {
  if (!env.BOT_TOKEN) throw new HttpError(503, 'Le bot Telegram n’est pas configuré (BOT_TOKEN manquant).');
  const init = { method: 'POST' };
  if (body instanceof FormData) init.body = body;
  else if (body) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  const r = await fetch(`${base(env)}/${method}`, init);
  let data = null;
  try {
    data = await r.json();
  } catch {
    /* reponse non JSON */
  }
  if (!r.ok || !data || !data.ok) {
    const msg = (data && data.description) || `HTTP ${r.status}`;
    throw new HttpError(502, `Telegram : ${msg}`);
  }
  return data.result;
}

function chatId(env) {
  if (!env.STORAGE_CHAT_ID || /REMPLACER/.test(env.STORAGE_CHAT_ID)) {
    throw new HttpError(503, 'STORAGE_CHAT_ID n’est pas configuré (canal Telegram de stockage).');
  }
  return env.STORAGE_CHAT_ID;
}

/** Choisit la taille moyenne (>= 640 px de large si possible) d'une photo Telegram pour le fil. */
function pickPhotoSizes(sizes) {
  const list = [...sizes].sort((a, b) => (a.width || 0) - (b.width || 0));
  const big = list[list.length - 1];
  const mid = list.find((s) => (s.width || 0) >= 640) || big;
  return { big, mid };
}

export function fromPhotoResult(res) {
  const { big, mid } = pickPhotoSizes(res.photo || []);
  return {
    media_type: 'photo',
    media_file_id: big.file_id,
    media_thumb_id: mid.file_id === big.file_id ? null : mid.file_id,
    media_mime: 'image/jpeg',
    media_w: big.width || null,
    media_h: big.height || null,
    media_size: big.file_size || null,
    media_duration: null,
    tg_message_id: res.message_id || null,
  };
}

export function fromVideoResult(res) {
  const v = res.video || res.animation || res.document || {};
  const th = v.thumbnail || v.thumb || null;
  return {
    media_type: 'video',
    media_file_id: v.file_id,
    media_thumb_id: th ? th.file_id : null,
    media_mime: v.mime_type || 'video/mp4',
    media_w: v.width || null,
    media_h: v.height || null,
    media_size: v.file_size || null,
    media_duration: v.duration || null,
    tg_message_id: res.message_id || null,
  };
}

function fromDocImage(res) {
  const d = res.document || {};
  const th = d.thumbnail || d.thumb || null;
  return {
    media_type: 'photo',
    media_file_id: d.file_id,
    media_thumb_id: th ? th.file_id : null,
    media_mime: d.mime_type || 'image/jpeg',
    media_w: th ? th.width || null : null,
    media_h: th ? th.height || null : null,
    media_size: d.file_size || null,
    media_duration: null,
    tg_message_id: res.message_id || null,
  };
}

/** Miniature (couverture) d'une video : photo envoyee au canal, on garde la taille moyenne. */
export async function storeCover(env, file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type || '')) throw new HttpError(415, 'La miniature doit être une image JPG, PNG ou WebP.');
  if (file.size > 5 * 1024 * 1024) throw new HttpError(413, 'Miniature trop lourde (5 Mo maximum).');
  const fd = new FormData();
  fd.append('chat_id', chatId(env));
  fd.append('photo', file, file.name || 'cover.jpg');
  const m = fromPhotoResult(await tg(env, 'sendPhoto', fd));
  return m.media_thumb_id || m.media_file_id;
}

/** Envoie un fichier (File du formulaire) dans le canal de stockage et retourne les champs media pour D1. */
export async function storeUpload(env, file, caption = '') {
  const type = file.type || '';
  const cid = chatId(env);
  const fd = new FormData();
  fd.append('chat_id', cid);
  if (caption) fd.append('caption', caption.slice(0, 900));
  if (type.startsWith('image/')) {
    if (file.size > MAX_DOC) throw new HttpError(413, 'Image trop lourde (20 Mo maximum).');
    if (file.size <= MAX_PHOTO && /^image\/(jpeg|png|webp)$/.test(type)) {
      fd.append('photo', file, file.name || 'photo.jpg');
      return fromPhotoResult(await tg(env, 'sendPhoto', fd));
    }
    fd.append('document', file, file.name || 'image');
    fd.append('disable_content_type_detection', 'true');
    return fromDocImage(await tg(env, 'sendDocument', fd));
  }
  if (type.startsWith('video/')) {
    if (file.size > MAX_VIDEO) {
      throw new HttpError(413, 'Vidéo trop lourde : 20 Mo maximum (limite de lecture de l’API Telegram). Compressez-la d’abord.');
    }
    fd.append('video', file, file.name || 'video.mp4');
    fd.append('supports_streaming', 'true');
    return fromVideoResult(await tg(env, 'sendVideo', fd));
  }
  throw new HttpError(415, 'Format non pris en charge (image ou vidéo uniquement).');
}

// ---- Relecture ----
const pathCache = new Map(); // file_id -> { path, exp } (par isolate)

export async function resolveFilePath(env, fileId) {
  const hit = pathCache.get(fileId);
  const t = Date.now();
  if (hit && hit.exp > t) return hit.path;
  const res = await tg(env, 'getFile', { file_id: fileId });
  if (!res.file_path) throw new HttpError(404, 'Fichier introuvable sur Telegram.');
  if (pathCache.size > 500) pathCache.clear();
  pathCache.set(fileId, { path: res.file_path, exp: t + 45 * 60 * 1000 });
  return res.file_path;
}

export function downloadUrl(env, path) {
  return `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${path}`;
}

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', m4v: 'video/mp4' };

export function typeFromPath(path, fallback) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return TYPES[ext] || fallback || 'application/octet-stream';
}
