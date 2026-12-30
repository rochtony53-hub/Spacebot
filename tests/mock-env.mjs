// Environnement local simule : D1 (SQLite en memoire), Telegram (stockage en memoire), ASSETS (dossier public).
// Sert au test automatique ET a l'apercu local sans compte Cloudflare (npm run preview).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; this.args = []; }
  bind(...a) { const s = new Stmt(this.db, this.sql); s.args = a; return s; }
  _run() { return this.db.prepare(this.sql); }
  async first() { const r = this._run().get(...this.args); return r ? { ...r } : null; }
  async all() { return { results: this._run().all(...this.args).map((r) => ({ ...r })) }; }
  async run() {
    const i = this._run().run(...this.args);
    return { meta: { last_row_id: Number(i.lastInsertRowid), changes: Number(i.changes) } };
  }
}

class D1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Stmt(this.db, sql); }
  async batch(list) {
    this.db.exec('BEGIN');
    try {
      const out = [];
      for (const s of list) out.push(await s.run());
      this.db.exec('COMMIT');
      return out;
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };

function assets() {
  return {
    async fetch(req) {
      let p = new URL(req.url).pathname;
      if (p === '/') p = '/index.html';
      const f = join(ROOT, 'public', p);
      if (!f.startsWith(join(ROOT, 'public')) || !existsSync(f) || !statSync(f).isFile()) return new Response('Not found', { status: 404 });
      return new Response(readFileSync(f), { headers: { 'Content-Type': MIME[extname(f)] || 'application/octet-stream' } });
    },
  };
}

export function makeEnv(over = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(join(ROOT, 'migrations/0001_init.sql'), 'utf8'));
  db.exec(readFileSync(join(ROOT, 'migrations/0002_title_tuto.sql'), 'utf8'));
  return {
    DB: new D1(db), ASSETS: assets(),
    SITE_NAME: 'SpaceBot', SITE_TAGLINE: 'Partager - Découvrir - Échanger',
    BOT_TOKEN: 'TEST:TOKEN', STORAGE_CHAT_ID: '-1001', ADMIN_TELEGRAM_ID: '555',
    ADMIN_PASSWORD: 'secret-admin', SESSION_SECRET: 'session-secret', WEBHOOK_SECRET: 'hook-secret',
    CONTACT_TELEGRAM: 'spacebot_demo', CONTACT_WHATSAPP: 'https://wa.me/261340000000',
    ...over,
  };
}

/** Remplace fetch pour api.telegram.org. Retourne { files, sent }. */
export function installTelegramMock(opts = {}) {
  const files = new Map();   // file_id -> { bytes, type, path }
  const sent = [];           // sendMessage enregistres
  const pushes = [];         // requetes OneSignal enregistrees
  let n = 0;
  const realFetch = globalThis.fetch;
  const ok = (result) => new Response(JSON.stringify({ ok: true, result }), { headers: { 'Content-Type': 'application/json' } });

  async function store(file, kind) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = (file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg').replace('quicktime', 'mov');
    const id = (kind) => { n++; const fid = `${kind}_ID_${n}_xxxxxxxxxxxxxxxxxxxx`; files.set(fid, { bytes, type: file.type, path: `${kind}s/file_${n}.${ext}` }); return fid; };
    return { id, bytes };
  }

  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.startsWith('https://api.onesignal.com/')) {
      pushes.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ id: 'x', recipients: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (!url.startsWith('https://api.telegram.org/')) return realFetch(input, init);
    const u = new URL(url);
    const m = /^\/bot[^/]+\/(\w+)$/.exec(u.pathname);
    if (m) {
      const method = m[1];
      let body = init.body;
      if (method === 'sendPhoto' && body instanceof FormData) {
        const { id } = await store(body.get('photo'), 'photo');
        const f = id('photo');
        const sizes = [{ file_id: f, width: 320, height: 240, file_size: 100 }, { file_id: f, width: 800, height: 600, file_size: 200 }, { file_id: f, width: 1280, height: 960, file_size: 300 }];
        // une seule piece stockee ; ids differents pour miniature
        const f2 = (() => { const e = files.get(f); n++; const k = `photo_ID_${n}_thumb_xxxxxxxxxxxx`; files.set(k, { ...e, path: `photos/thumb_${n}.jpg` }); return k; })();
        sizes[1].file_id = f2;
        return ok({ message_id: 100 + n, photo: sizes });
      }
      if (method === 'sendVideo' && body instanceof FormData) {
        const { id } = await store(body.get('video'), 'video');
        const f = id('video');
        n++; const th = `thumb_ID_${n}_xxxxxxxxxxxxxxxxxx`;
        files.set(th, { bytes: opts.videoThumb || new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), type: 'image/jpeg', path: `thumbnails/file_${n}.jpg` });
        return ok({ message_id: 100 + n, video: { file_id: f, width: 640, height: 360, duration: 3, mime_type: 'video/mp4', file_size: files.get(f).bytes.length, thumbnail: { file_id: th, width: 320, height: 180 } } });
      }
      if (method === 'sendDocument' && body instanceof FormData) {
        const { id } = await store(body.get('document'), 'document');
        const f = id('document');
        return ok({ message_id: 100 + n, document: { file_id: f, mime_type: body.get('document').type, file_size: files.get(f).bytes.length } });
      }
      if (method === 'getFile') {
        const e = files.get(JSON.parse(body).file_id);
        return e ? ok({ file_path: e.path }) : new Response(JSON.stringify({ ok: false, description: 'file not found' }), { status: 400 });
      }
      if (method === 'sendMessage') { sent.push(JSON.parse(body)); return ok({ message_id: 1 }); }
      return ok({});
    }
    const fm = /^\/file\/bot[^/]+\/(.+)$/.exec(u.pathname);
    if (fm) {
      for (const e of files.values()) if (e.path === fm[1]) return new Response(e.bytes, { headers: { 'Content-Type': e.type } });
      return new Response('nf', { status: 404 });
    }
    return new Response('?', { status: 404 });
  };
  return { files, sent, pushes, restore: () => { globalThis.fetch = realFetch; } };
}

export const ctx = { pending: [], waitUntil(p) { this.pending.push(Promise.resolve(p)); }, async flush() { await Promise.all(this.pending.splice(0)); }, passThroughOnException() {} };
