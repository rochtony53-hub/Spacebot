// Apercu local SANS compte Cloudflare ni Telegram : Worker reel + D1 (SQLite memoire) + Telegram simule.
// Lancer : npm run preview   puis ouvrir http://localhost:8787   (mot de passe admin : demo)
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import worker from '../src/index.js';
import { makeEnv, installTelegramMock, ctx } from './mock-env.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const seed = (f) => readFileSync(join(HERE, 'seed', f));
const PORT = +process.env.PORT || 8787;

installTelegramMock({ videoThumb: seed('frame.jpg') });
const env = makeEnv({ ADMIN_PASSWORD: 'demo', ONESIGNAL_APP_ID: process.env.PUSH_ID || '' });
const base = `http://localhost:${PORT}`;
const call = (path, init) => worker.fetch(new Request(base + path, init), env, ctx);

async function adminToken() {
  const r = await call('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'demo' }) });
  return (await r.json()).token;
}
async function publish(tok, fields, file) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (file) fd.append('file', new Blob([file.bytes], { type: file.type }), file.name);
  const r = await call('/api/admin/posts', { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: fd });
  if (!r.ok) throw new Error('seed: ' + (await r.text()));
  return (await r.json()).post;
}
async function comment(id, author, body) {
  await call(`/api/posts/${id}/comments`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '9.9.9.' + id }, body: JSON.stringify({ author, body }) });
}

const tok = await adminToken();
await publish(tok, { body: 'Bienvenue sur SpaceBot, la communauté connectée.\nPartage, découvre et échange autour des applications et de la tech.\n\n#SpaceBot #TechMadagascar', pinned: '1' });
await publish(tok, { body: 'Vidéo de démonstration : le tableau de bord SpaceBot.\n#SpaceBot #Demo' }, { bytes: seed('clip.mp4'), type: 'video/mp4', name: 'demo.mp4' });
await publish(tok, { body: 'Nouvelle galerie : nébuleuses et planètes.\nPlus d\'infos sur https://example.com/galerie #Photos #Espace' }, { bytes: seed('space2.jpg'), type: 'image/jpeg', name: 'space2.jpg' });
await publish(tok, { body: 'Notes de version SpaceBot 2.0 : une interface plus rapide, des commentaires instantanés et un partage simplifié.\nCorrections :\n- chargement plus rapide sur 2G et 3G\n- lecture des vidéos améliorée\n- meilleure stabilité du site\n\nMerci à toute la communauté pour vos retours, continuez à commenter et à partager les publications autour de vous. #SpaceBot #Version2' }, { bytes: seed('space2.jpg'), type: 'image/jpeg', name: 'long.jpg' });
const apk = await publish(tok, { body: 'AFree 1.6.0 APK est disponible !\nNouvelle version avec de meilleures performances et corrections.\n\nTéléchargez-le maintenant. #AFree #APKGratuit', category: 'apk', link_url: 'https://example.com/afree-1.6.0.apk', link_label: 'Lien APK' }, { bytes: seed('space1.jpg'), type: 'image/jpeg', name: 'space1.jpg' });
await publish(tok, { body: 'AFree 1.5.0 : première version publique.', category: 'apk', title: 'AFree', link_url: 'https://example.com/afree-1.5.apk', link_label: 'Télécharger' });
await publish(tok, { body: 'One Space 2.0 est disponible.', category: 'apk', title: 'One Space', link_url: 'https://example.com/onespace.apk', link_label: 'Télécharger' });
await publish(tok, { body: 'Installer AFree pas à pas : activez les sources inconnues, ouvrez le fichier APK puis suivez les étapes.\n#Tuto', category: 'tuto', title: 'Installer AFree' }, { bytes: seed('clip.mp4'), type: 'video/mp4', name: 'tuto.mp4' });
await comment(apk.id, 'Rakoto', 'Merci pour la mise à jour, ça marche très bien !');
await comment(apk.id, 'Lalaina', 'Super travail, continuez comme ça.');
for (let i = 0; i < 3; i++) await call(`/api/posts/${apk.id}/like`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voter: 'demo-voter-' + i + '-xxxx' }) });

http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await worker.fetch(new Request(base + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }), env, ctx);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { console.error(e); res.writeHead(500); res.end('erreur'); }
}).listen(PORT, () => console.log(`SpaceBot apercu : ${base}   (admin : demo)`));
