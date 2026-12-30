// SpaceBot - Worker Cloudflare : API publique (lecture, commentaires, j'aime, partage),
// API admin (publication, suppression), medias servis depuis Telegram, pages de partage (Open Graph).
import {
  HttpError, json, fail, now, rateLimit, ipHash, cleanText, safeUrl, extractTags, parseLinkLine, escapeHtml, safeEqual,
} from './util.js';
import { checkPassword, makeToken, isAdmin, requireAdmin } from './auth.js';
import {
  tg, storeUpload, storeCover, resolveFilePath, downloadUrl, typeFromPath, fromPhotoResult, fromVideoResult, MAX_VIDEO, MAX_DOC,
} from './telegram.js';

const MAX_BODY = 4000;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname;
    try {
      if (p.startsWith('/api/')) return await api(request, env, ctx, url, p);
      if (p.startsWith('/media/')) return await media(request, env, ctx, url, p);
      if (p.startsWith('/p/')) return await postPage(request, env, url, p);
      if (p === '/sitemap.xml') return await sitemap(env, url);
      return env.ASSETS.fetch(request);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message);
      console.error('Erreur', e && e.stack ? e.stack : e);
      return fail(500, 'Erreur du serveur.');
    }
  },
};

// ---------------------------------------------------------------- serialisation

function pubPost(r, liked = false) {
  return {
    id: r.id,
    body: r.body,
    category: r.category,
    title: r.title || null,
    app: r.category === 'apk' ? appName(r) : null,
    link_url: r.link_url || null,
    link_label: r.link_label || null,
    media: r.media_type
      ? {
          type: r.media_type,
          url: `/media/${r.id}`,
          thumb: r.media_thumb_id ? `/media/${r.id}/thumb` : null,
          w: r.media_w || null,
          h: r.media_h || null,
          size: r.media_size || null,
          duration: r.media_duration || null,
        }
      : null,
    pinned: !!r.pinned,
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    liked,
    created_at: r.created_at,
  };
}

// Notification push (OneSignal, gratuit) envoyee a tous les abonnes a chaque NOUVELLE publication.
// Variables : ONESIGNAL_APP_ID (texte) et ONESIGNAL_API_KEY (secret). Sans elles, rien n'est envoye.
async function notifyNewPost(env, request, row) {
  if (!env.ONESIGNAL_APP_ID || !env.ONESIGNAL_API_KEY) return;
  try {
    const base = (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
    const site = env.SITE_NAME || 'SpaceBot';
    const title = row.category === 'apk' ? 'Application : ' + appName(row)
      : row.category === 'tuto' ? 'Nouveau tuto' + (row.title ? ' : ' + row.title : '')
      : site;
    const text = String(row.body || '').replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 140)
      || (row.media_type === 'video' ? 'Nouvelle vidéo' : row.media_type === 'photo' ? 'Nouvelle photo' : 'Nouvelle publication');
    const payload = {
      app_id: env.ONESIGNAL_APP_ID,
      target_channel: 'push',
      included_segments: ['Total Subscriptions'],
      headings: { en: title, fr: title },
      contents: { en: text, fr: text },
      url: `${base}/#/post/${row.id}`,
      chrome_web_icon: `${base}/icon-192.png`,
      priority: 10,
      ttl: 259200,
    };
    if (row.media_thumb_id) payload.chrome_web_image = `${base}/media/${row.id}/thumb`;
    const r = await fetch('https://api.onesignal.com/notifications?c=push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Key ' + env.ONESIGNAL_API_KEY },
      body: JSON.stringify(payload),
    });
    if (!r.ok) console.error('OneSignal', r.status, (await r.text()).slice(0, 300));
  } catch (e) {
    console.error('OneSignal', e && e.message);
  }
}

// Nom d'application : titre saisi par l'admin, sinon deduit de la premiere ligne de la legende.
function appName(r) {
  const t = cleanText(r.title || '', 60).replace(/\n/g, ' ').trim();
  if (t) return t;
  const first = String(r.body || '').split('\n').map((s) => s.trim()).find(Boolean) || '';
  let s = first
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/\b(mise\s+à\s+jour|mise\s+a\s+jour|nouvelle\s+version|update|version|maj)\b/gi, ' ')
    .replace(/\bv?\d+(?:\.\d+){1,3}\b.*$/i, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  s = s.split(/\s+/).slice(0, 4).join(' ').slice(0, 40).trim();
  return s || 'Application';
}
const appKey = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, '-') || 'application';

async function apkGroups(env) {
  const { results } = await env.DB.prepare("SELECT * FROM posts WHERE category = 'apk' ORDER BY id DESC LIMIT 300").all();
  const groups = new Map();
  for (const r of results) {
    const name = appName(r);
    const key = appKey(name);
    if (!groups.has(key)) groups.set(key, { key, name, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()];
}

async function listApps(env) {
  const groups = await apkGroups(env);
  return json({
    apps: groups.map((g) => ({
      key: g.key, name: g.name, count: g.rows.length, updates: g.rows.length - 1,
      latest: pubPost(g.rows[0]),
    })),
  });
}

async function appDetail(request, env, key) {
  const g = (await apkGroups(env)).find((x) => x.key === key);
  if (!g) throw new HttpError(404, 'Application introuvable.');
  const rows = g.rows.slice(0, 30);
  const liked = await likedSet(env, request, rows.map((r) => r.id));
  return json({ app: { key: g.key, name: g.name, count: g.rows.length }, posts: rows.map((r) => pubPost(r, liked.has(r.id))) });
}

function pubComment(r) {
  return { id: r.id, post_id: r.post_id, author: r.author, body: r.body, created_at: r.created_at };
}

function intParam(v, def, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, n));
}

async function likedSet(env, request, ids) {
  const voter = validVoter(request.headers.get('X-Voter'));
  if (!voter || !ids.length) return new Set();
  const q = `SELECT post_id FROM likes WHERE voter = ? AND post_id IN (${ids.map(() => '?').join(',')})`;
  const { results } = await env.DB.prepare(q).bind(voter, ...ids).all();
  return new Set(results.map((x) => x.post_id));
}

function validVoter(v) {
  return v && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null;
}

// ---------------------------------------------------------------- API

async function api(request, env, ctx, url, p) {
  const method = request.method;
  let m;

  // ---- public ----
  if (p === '/api/config' && method === 'GET') {
    return json({
      name: env.SITE_NAME || 'SpaceBot',
      tagline: env.SITE_TAGLINE || '',
      telegram: env.CONTACT_TELEGRAM || '',
      whatsapp: env.CONTACT_WHATSAPP || '',
      push: env.ONESIGNAL_APP_ID || '',
      max_video_mb: Math.round(MAX_VIDEO / 1048576),
    });
  }

  if (p === '/api/posts' && method === 'GET') return listPosts(request, env, url);

  if ((m = /^\/api\/posts\/(\d+)$/.exec(p)) && method === 'GET') {
    const row = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(+m[1]).first();
    if (!row) throw new HttpError(404, 'Publication introuvable.');
    const liked = await likedSet(env, request, [row.id]);
    return json({ post: pubPost(row, liked.has(row.id)) });
  }

  if ((m = /^\/api\/posts\/(\d+)\/comments$/.exec(p))) {
    if (method === 'GET') return listComments(env, +m[1], url);
    if (method === 'POST') return addComment(request, env, +m[1]);
  }

  if ((m = /^\/api\/posts\/(\d+)\/like$/.exec(p)) && method === 'POST') return toggleLike(request, env, +m[1]);

  if ((m = /^\/api\/posts\/(\d+)\/share$/.exec(p)) && method === 'POST') {
    await rateLimit(env, 's:' + (await ipHash(env, request)), 30, 60);
    await env.DB.prepare('UPDATE posts SET shares = shares + 1 WHERE id = ?').bind(+m[1]).run();
    const row = await env.DB.prepare('SELECT shares FROM posts WHERE id = ?').bind(+m[1]).first();
    return json({ shares: row ? row.shares : 0 });
  }

  if (p === '/api/apps' && method === 'GET') return listApps(env);
  if ((m = /^\/api\/apps\/([^/]+)$/.exec(p)) && method === 'GET') return appDetail(request, env, decodeURIComponent(m[1]));

  if (p === '/api/trending' && method === 'GET') return trending(env);

  if (p === '/api/new' && method === 'GET') {
    const since = intParam(url.searchParams.get('since'), 0, 0, 1e12);
    const c = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(id),0) AS last FROM posts WHERE id > ?').bind(since).first();
    return json({ count: c.n, last: c.last });
  }

  // ---- admin ----
  if (p === '/api/admin/login' && method === 'POST') {
    const ip = await ipHash(env, request);
    await rateLimit(env, 'login:' + ip, 6, 600, 'Trop de tentatives. Réessayez dans 10 minutes.');
    let body = {};
    try {
      body = await request.json();
    } catch {
      /* corps vide */
    }
    if (!(await checkPassword(env, body.password))) throw new HttpError(401, 'Mot de passe incorrect.');
    return json({ token: await makeToken(env) });
  }

  if (p === '/api/admin/me' && method === 'GET') return json({ admin: await isAdmin(env, request) });

  if (p === '/api/admin/posts' && method === 'POST') {
    await requireAdmin(env, request);
    return createPost(request, env, ctx);
  }

  if ((m = /^\/api\/admin\/posts\/(\d+)$/.exec(p))) {
    await requireAdmin(env, request);
    if (method === 'PATCH') return editPost(request, env, +m[1]);
    if (method === 'DELETE') {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM comments WHERE post_id = ?').bind(+m[1]),
        env.DB.prepare('DELETE FROM likes WHERE post_id = ?').bind(+m[1]),
        env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(+m[1]),
      ]);
      return json({ ok: true });
    }
  }

  if ((m = /^\/api\/admin\/comments\/(\d+)$/.exec(p)) && method === 'DELETE') {
    await requireAdmin(env, request);
    const c = await env.DB.prepare('SELECT post_id FROM comments WHERE id = ?').bind(+m[1]).first();
    if (c) {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(+m[1]),
        env.DB.prepare('UPDATE posts SET comments = MAX(comments - 1, 0) WHERE id = ?').bind(c.post_id),
      ]);
    }
    return json({ ok: true });
  }

  // ---- Telegram (publier depuis le bot) ----
  if ((m = /^\/api\/telegram\/webhook$/.exec(p)) && method === 'POST') return telegramWebhook(request, env, ctx);

  throw new HttpError(404, 'Route inconnue.');
}

async function listPosts(request, env, url) {
  const sp = url.searchParams;
  const limit = intParam(sp.get('limit'), 8, 1, 20);
  const cursor = intParam(sp.get('cursor'), 0, 0, 1e12);
  const type = sp.get('type') || '';
  const q = cleanText(sp.get('q') || '', 60);
  const tag = (sp.get('tag') || '').toLowerCase().replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 32);
  const filtered = !!(type || q || tag);

  const where = [];
  const args = [];
  if (type === 'photo') where.push("media_type = 'photo'");
  else if (type === 'video') where.push("media_type = 'video'");
  else if (type === 'apk') where.push("category = 'apk'");
  else if (type === 'tuto') where.push("category = 'tuto'");
  else if (type === 'info') where.push("category = 'info'");
  if (q) {
    where.push("body LIKE ? ESCAPE '\\'");
    args.push('%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%');
  }
  if (tag) {
    where.push("lower(body) LIKE ? ESCAPE '\\'");
    args.push('%#' + tag + '%');
  }
  if (!filtered) where.push('pinned = 0');
  if (cursor) {
    where.push('id < ?');
    args.push(cursor);
  }
  const sql = `SELECT * FROM posts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
  const { results } = await env.DB.prepare(sql).bind(...args, limit + 1).all();
  const more = results.length > limit;
  let rows = more ? results.slice(0, limit) : results;

  if (!filtered && !cursor) {
    const pinned = await env.DB.prepare('SELECT * FROM posts WHERE pinned = 1 ORDER BY id DESC LIMIT 5').all();
    rows = [...pinned.results, ...rows];
  }
  const liked = await likedSet(env, request, rows.map((r) => r.id));
  const nonPinned = rows.filter((r) => !r.pinned || filtered);
  return json({
    posts: rows.map((r) => pubPost(r, liked.has(r.id))),
    next: more && nonPinned.length ? nonPinned[nonPinned.length - 1].id : null,
  });
}

async function listComments(env, postId, url) {
  const limit = intParam(url.searchParams.get('limit'), 10, 1, 50);
  const before = intParam(url.searchParams.get('before'), 0, 0, 1e12);
  const { results } = await env.DB.prepare(
    `SELECT * FROM comments WHERE post_id = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ?`
  ).bind(...(before ? [postId, before] : [postId]), limit + 1).all();
  const more = results.length > limit;
  const rows = (more ? results.slice(0, limit) : results).reverse();
  return json({ comments: rows.map(pubComment), has_more: more });
}

async function addComment(request, env, postId) {
  let b = {};
  try {
    b = await request.json();
  } catch {
    throw new HttpError(400, 'Requête invalide.');
  }
  if (b.website) return json({ ok: true }); // piege a robots : on fait semblant que c'est passe
  let author = cleanText(b.author, 30).replace(/\n/g, ' ');
  const body = cleanText(b.body, 500);
  if (author.length < 2) author = 'user' + (1000 + Math.floor(Math.random() * 9000)); // sans pseudo : user + chiffres
  if (!body) throw new HttpError(400, 'Écrivez un commentaire.');
  if (/https?:\/\/|www\.|\.(com|net|org|mg|xyz|ru|cn)\b/i.test(body)) {
    throw new HttpError(400, 'Les liens ne sont pas autorisés dans les commentaires.');
  }
  const ip = await ipHash(env, request);
  await rateLimit(env, 'c:' + ip, 5, 60, 'Doucement ! Attendez une minute avant de commenter à nouveau.');
  await rateLimit(env, 'cd:' + ip, 60, 86400, 'Limite de commentaires atteinte pour aujourd’hui.');
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(postId).first();
  if (!post) throw new HttpError(404, 'Publication introuvable.');
  const t = now();
  const res = await env.DB.prepare('INSERT INTO comments (post_id, author, body, ip_hash, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(postId, author, body, ip, t).run();
  await env.DB.prepare('UPDATE posts SET comments = comments + 1 WHERE id = ?').bind(postId).run();
  const id = res.meta && res.meta.last_row_id;
  return json({ comment: { id, post_id: postId, author, body, created_at: t } }, 201);
}

async function toggleLike(request, env, postId) {
  let b = {};
  try {
    b = await request.json();
  } catch {
    /* corps vide */
  }
  const voter = validVoter(b.voter);
  if (!voter) throw new HttpError(400, 'Identifiant invalide.');
  await rateLimit(env, 'l:' + (await ipHash(env, request)), 60, 60);
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ?').bind(postId).first();
  if (!post) throw new HttpError(404, 'Publication introuvable.');
  const had = await env.DB.prepare('SELECT 1 AS x FROM likes WHERE post_id = ? AND voter = ?').bind(postId, voter).first();
  if (had) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM likes WHERE post_id = ? AND voter = ?').bind(postId, voter),
      env.DB.prepare('UPDATE posts SET likes = MAX(likes - 1, 0) WHERE id = ?').bind(postId),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO likes (post_id, voter) VALUES (?, ?)').bind(postId, voter),
      env.DB.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').bind(postId),
    ]);
  }
  const row = await env.DB.prepare('SELECT likes FROM posts WHERE id = ?').bind(postId).first();
  return json({ liked: !had, likes: row.likes });
}

async function trending(env) {
  const { results } = await env.DB.prepare('SELECT body FROM posts ORDER BY id DESC LIMIT 300').all();
  const counts = new Map();
  for (const r of results) for (const t of new Set(extractTags(r.body))) counts.set(t, (counts.get(t) || 0) + 1);
  const tags = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tag, count]) => ({ tag, count }));
  const pop = await env.DB.prepare('SELECT * FROM posts ORDER BY (likes + comments * 2 + shares * 3) DESC, id DESC LIMIT 4').all();
  return json({ tags, popular: pop.results.map((r) => pubPost(r)) });
}

// ---------------------------------------------------------------- admin : publier / modifier

async function readPostInput(request) {
  const ct = request.headers.get('Content-Type') || '';
  if (ct.includes('multipart/form-data')) {
    const fd = await request.formData();
    const f = fd.get('file');
    return {
      body: fd.get('body'),
      category: fd.get('category'),
      link_url: fd.get('link_url'),
      link_label: fd.get('link_label'),
      pinned: fd.get('pinned'),
      title: fd.get('title'),
      file: f && typeof f === 'object' && f.size > 0 ? f : null,
      cover: (() => { const c = fd.get('cover'); return c && typeof c === 'object' && c.size > 0 ? c : null; })(),
    };
  }
  const j = await request.json().catch(() => ({}));
  return { ...j, file: null, cover: null };
}

function normalizeFields(inp) {
  const body = cleanText(inp.body, MAX_BODY);
  const link_url = inp.link_url ? safeUrl(inp.link_url) : null;
  if (inp.link_url && !link_url) throw new HttpError(400, 'Lien invalide (http:// ou https:// requis).');
  const link_label = inp.link_label ? cleanText(inp.link_label, 60).replace(/\n/g, ' ') : null;
  const category = inp.category === 'apk' ? 'apk' : inp.category === 'tuto' ? 'tuto' : 'info';
  const title = inp.title ? cleanText(inp.title, 60).replace(/\n/g, ' ').trim() || null : null;
  const pinned = inp.pinned === true || inp.pinned === '1' || inp.pinned === 'true' || inp.pinned === 1 ? 1 : 0;
  return { body, link_url, link_label, category, pinned, title };
}

const MEDIA_COLS = ['media_type', 'media_file_id', 'media_thumb_id', 'media_mime', 'media_w', 'media_h', 'media_size', 'media_duration', 'tg_message_id'];

async function insertPost(env, f, media) {
  const m = media || {};
  const t = now();
  const res = await env.DB.prepare(
    `INSERT INTO posts (body, category, link_url, link_label, pinned, title, ${MEDIA_COLS.join(', ')}, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ${MEDIA_COLS.map(() => '?').join(', ')}, ?)`
  ).bind(f.body, f.category, f.link_url, f.link_label, f.pinned, f.title, ...MEDIA_COLS.map((c) => m[c] ?? null), t).run();
  const id = res.meta.last_row_id;
  return env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
}

async function createPost(request, env, ctx) {
  const inp = await readPostInput(request);
  const f = normalizeFields(inp);
  if (!f.body && !inp.file) throw new HttpError(400, 'Écrivez un texte ou ajoutez une photo / vidéo.');
  const media = inp.file ? await storeUpload(env, inp.file, f.body.slice(0, 200)) : null;
  if (media && media.media_type === 'video' && inp.cover) media.media_thumb_id = await storeCover(env, inp.cover);
  const row = await insertPost(env, f, media);
  ctx.waitUntil(notifyNewPost(env, request, row));
  return json({ post: pubPost(row) }, 201);
}

async function editPost(request, env, id) {
  const inp = await readPostInput(request);
  const row = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'Publication introuvable.');
  const merged = {
    body: inp.body ?? row.body,
    category: inp.category ?? row.category,
    link_url: inp.link_url == null ? row.link_url : inp.link_url,
    link_label: inp.link_label == null ? row.link_label : inp.link_label,
    pinned: inp.pinned == null ? row.pinned : inp.pinned,
    title: inp.title === undefined || inp.title === null ? row.title : inp.title,
  };
  const f = normalizeFields(merged);
  if (!f.body && !row.media_type) throw new HttpError(400, 'La légende ne peut pas être vide sans photo ni vidéo.');
  await env.DB.prepare('UPDATE posts SET body = ?, category = ?, link_url = ?, link_label = ?, pinned = ?, title = ? WHERE id = ?')
    .bind(f.body, f.category, f.link_url, f.link_label, f.pinned, f.title, id).run();
  if (inp.cover && row.media_type === 'video') {
    const thumb = await storeCover(env, inp.cover);
    await env.DB.prepare('UPDATE posts SET media_thumb_id = ? WHERE id = ?').bind(thumb, id).run();
  }
  const out = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(id).first();
  return json({ post: pubPost(out) });
}

// ---------------------------------------------------------------- Telegram : publier depuis le bot

async function reply(env, chat, text) {
  try {
    await tg(env, 'sendMessage', { chat_id: chat, text, disable_web_page_preview: true });
  } catch (e) {
    console.error('sendMessage', e.message);
  }
}

async function telegramWebhook(request, env, ctx) {
  if (!env.WEBHOOK_SECRET) throw new HttpError(503, 'WEBHOOK_SECRET manquant.');
  const given = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!(await safeEqual(given, env.WEBHOOK_SECRET))) throw new HttpError(401, 'Non autorisé.');
  const update = await request.json().catch(() => null);
  const msg = update && (update.message || update.channel_post);
  if (!msg || !msg.chat) return json({ ok: true });

  const chat = msg.chat.id;
  const fromId = String((msg.from && msg.from.id) || chat);
  const text = (msg.text || msg.caption || '').trim();

  if (/^\/(start|id)\b/.test(text)) {
    await reply(env, chat, `SpaceBot\nVotre ID Telegram : ${fromId}\n(à mettre dans ADMIN_TELEGRAM_ID)`);
    return json({ ok: true });
  }
  if (String(env.ADMIN_TELEGRAM_ID) !== fromId) {
    return json({ ok: true }); // ignore tout sauf l'admin
  }
  if (/^\/(aide|help)\b/.test(text)) {
    await reply(env, chat,
      'Envoyez une photo ou une vidéo (20 Mo max) avec une légende : elle devient une publication.\n' +
      'Pour un bouton lien, mettez en DERNIÈRE ligne :\nlien: https://exemple.com/app.apk | Télécharger l’APK\n' +
      'Ajoutez #apk dans la légende pour la classer dans « Application », ou #tuto pour « Vidéo tuto ».\n' +
      'Ligne facultative « app: Nom » : nom de l’application (les mises à jour du même nom sont regroupées).');
    return json({ ok: true });
  }

  let media = null;
  try {
    if (msg.photo && msg.photo.length) media = fromPhotoResult(msg);
    else if (msg.video) media = fromVideoResult(msg);
    else if (msg.animation) media = fromVideoResult(msg);
    else if (msg.document && /^video\//.test(msg.document.mime_type || '')) media = fromVideoResult(msg);
    else if (msg.document && /^image\//.test(msg.document.mime_type || '')) {
      const d = msg.document;
      const th = d.thumbnail || d.thumb;
      media = {
        media_type: 'photo', media_file_id: d.file_id, media_thumb_id: th ? th.file_id : null, media_mime: d.mime_type,
        media_w: th ? th.width : null, media_h: th ? th.height : null, media_size: d.file_size || null,
        media_duration: null, tg_message_id: msg.message_id,
      };
    }
    if (media && media.media_size && media.media_size > MAX_VIDEO) {
      await reply(env, chat, 'Fichier trop lourd : 20 Mo maximum pour pouvoir être lu sur le site. Compressez-le puis renvoyez-le.');
      return json({ ok: true });
    }
    const parsed = parseLinkLine(text);
    // ligne facultative "app: Nom" ou "titre: Nom" => nom de l'application / titre du tuto
    let title = null;
    const bodyLines = parsed.body.split('\n').filter((ln) => {
      const mt = /^\s*(?:app|titre|title)\s*:\s*(.{1,60})\s*$/i.exec(ln);
      if (mt && !title) { title = mt[1]; return false; }
      return true;
    });
    const cleanBody = bodyLines.join('\n').trim();
    const f = normalizeFields({
      body: cleanBody, link_url: parsed.link_url, link_label: parsed.link_label, title,
      category: /(^|\s)#apk\b/i.test(cleanBody) ? 'apk' : /(^|\s)#tuto(riel)?\b/i.test(cleanBody) ? 'tuto' : 'info', pinned: 0,
    });
    if (!f.body && !media) {
      await reply(env, chat, 'Message vide : envoyez du texte, une photo ou une vidéo.');
      return json({ ok: true });
    }
    const row = await insertPost(env, f, media);
    ctx.waitUntil(notifyNewPost(env, request, row));
    const base = (env.SITE_URL || new URL(request.url).origin).replace(/\/$/, '');
    await reply(env, chat, `Publié : ${base}/p/${row.id}`);
  } catch (e) {
    console.error('webhook', e && e.message);
    await reply(env, chat, 'Échec de la publication : ' + ((e && e.message) || 'erreur'));
  }
  return json({ ok: true });
}

// ---------------------------------------------------------------- medias (lus depuis Telegram)

async function media(request, env, ctx, url, p) {
  const m = /^\/media\/(\d+)(\/thumb)?$/.exec(p);
  if (!m || (request.method !== 'GET' && request.method !== 'HEAD')) throw new HttpError(404, 'Introuvable.');
  const isThumb = !!m[2];
  const row = await env.DB.prepare('SELECT media_type, media_file_id, media_thumb_id, media_mime FROM posts WHERE id = ?').bind(+m[1]).first();
  const fileId = row && (isThumb ? row.media_thumb_id : row.media_file_id);
  if (!fileId) throw new HttpError(404, 'Média introuvable.');

  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`${url.origin}/__media/${m[1]}/${isThumb ? 't' : 'm'}/${fileId.slice(-20)}`);
  let res = cache ? await cache.match(key) : null;
  if (!res) {
    const path = await resolveFilePath(env, fileId);
    const up = await fetch(downloadUrl(env, path));
    if (!up.ok) throw new HttpError(502, 'Lecture du média impossible.');
    const type = typeFromPath(path, isThumb ? 'image/jpeg' : row.media_mime);
    const buf = await up.arrayBuffer();
    res = new Response(buf, {
      headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', 'Accept-Ranges': 'bytes' },
    });
    if (cache) ctx.waitUntil(cache.put(key, res.clone()));
  }

  const range = request.headers.get('Range');
  const headers = new Headers(res.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers });
  const rm = range && /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!rm) return new Response(res.body, { status: 200, headers });
  const buf = await res.arrayBuffer();
  const total = buf.byteLength;
  let start = rm[1] === '' ? Math.max(0, total - parseInt(rm[2], 10)) : parseInt(rm[1], 10);
  let end = rm[1] === '' || rm[2] === '' ? total - 1 : Math.min(parseInt(rm[2], 10), total - 1);
  if (!(start <= end) || start >= total) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(buf.slice(start, end + 1), { status: 206, headers });
}

// ---------------------------------------------------------------- pages de partage (Open Graph) + sitemap

async function postPage(request, env, url, p) {
  const m = /^\/p\/(\d+)\/?$/.exec(p);
  const shell = await env.ASSETS.fetch(new Request(new URL('/', url).toString(), { headers: request.headers }));
  let html = await shell.text();
  const base = (env.SITE_URL || url.origin).replace(/\/$/, '');
  const row = m ? await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(+m[1]).first() : null;
  const site = env.SITE_NAME || 'SpaceBot';
  let title = site;
  let desc = env.SITE_TAGLINE || 'Partager - Découvrir - Échanger';
  let image = `${base}/og-default.png`;
  if (row) {
    const plain = row.body.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    title = (plain.slice(0, 70) || (row.media_type === 'video' ? 'Nouvelle vidéo' : 'Nouvelle publication')) + ' | ' + site;
    desc = plain.slice(0, 200) || desc;
    if (row.media_type === 'photo') image = `${base}/media/${row.id}`;
    else if (row.media_thumb_id) image = `${base}/media/${row.id}/thumb`;
  }
  const meta = [
    ['og:type', 'article'], ['og:site_name', site], ['og:title', title], ['og:description', desc],
    ['og:url', `${base}${p}`], ['og:image', image], ['twitter:card', 'summary_large_image'],
  ].map(([k, v]) => `<meta property="${k}" content="${escapeHtml(v)}">`).join('\n  ');
  html = html.replace('<!--OG-->', meta + `\n  <meta name="description" content="${escapeHtml(desc)}">`)
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
  return new Response(html, {
    status: row ? 200 : 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60' },
  });
}

async function sitemap(env, url) {
  const base = (env.SITE_URL || url.origin).replace(/\/$/, '');
  const { results } = await env.DB.prepare('SELECT id, created_at FROM posts ORDER BY id DESC LIMIT 500').all();
  const items = results.map((r) => `<url><loc>${base}/p/${r.id}</loc><lastmod>${new Date(r.created_at * 1000).toISOString().slice(0, 10)}</lastmod></url>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/</loc></url>${items}</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' } });
}
