// Test de bout en bout du Worker (D1 + Telegram simules).
import worker from '../src/index.js';
import { makeEnv, installTelegramMock, ctx } from './mock-env.mjs';

let total = 0, fails = 0;
const check = (name, ok, extra = '') => { total++; if (!ok) { fails++; console.log('ECHEC:', name, extra); } };
const env = makeEnv();
const tgm = installTelegramMock();
const call = (path, init = {}) => worker.fetch(new Request('https://spacebot.test' + path, init), env, ctx);
const jcall = async (path, init = {}) => { const r = await call(path, init); let d = null; try { d = await r.clone().json(); } catch {} return { r, d }; };
const post = (path, body, headers = {}) => jcall(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

// ---- public : vide au depart
let { d } = await jcall('/api/posts');
check('fil vide', d.posts.length === 0 && d.next === null);
check('config', (await jcall('/api/config')).d.name === 'SpaceBot');

// ---- visiteur ne peut PAS publier
let r = await jcall('/api/admin/posts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'pirate' }) });
check('publier sans jeton = 401', r.r.status === 401);
r = await jcall('/api/admin/posts', { method: 'POST', headers: { Authorization: 'Bearer abc.def', 'Content-Type': 'application/json' }, body: '{}' });
check('faux jeton = 401', r.r.status === 401);
r = await jcall('/api/admin/posts/1', { method: 'DELETE' });
check('supprimer sans jeton = 401', r.r.status === 401);

// ---- connexion admin
r = await post('/api/admin/login', { password: 'mauvais' });
check('mauvais mot de passe = 401', r.r.status === 401);
r = await post('/api/admin/login', { password: 'secret-admin' });
check('bon mot de passe = jeton', r.r.status === 200 && r.d.token.includes('.'));
const H = { Authorization: 'Bearer ' + r.d.token };
check('/me admin', (await jcall('/api/admin/me', { headers: H })).d.admin === true);
check('/me visiteur', (await jcall('/api/admin/me')).d.admin === false);
const tampered = r.d.token.split('.')[0] + '.' + 'A'.repeat(43);
check('jeton falsifie refuse', (await jcall('/api/admin/me', { headers: { Authorization: 'Bearer ' + tampered } })).d.admin === false);

// ---- publication texte avec lien APK
r = await post('/api/admin/posts', { body: 'Nouveau lien APK #AFree #apk\nTelechargez : https://exemple.com/a.apk', category: 'apk', link_url: 'https://exemple.com/a.apk', link_label: "Lien APK", pinned: true }, H);
check('publication texte', r.r.status === 201 && r.d.post.id === 1 && r.d.post.pinned && r.d.post.link_url);
r = await post('/api/admin/posts', { body: 'x', link_url: 'javascript:alert(1)' }, H);
check('lien javascript: refuse', r.r.status === 400);
r = await post('/api/admin/posts', { body: '' }, H);
check('publication vide refusee', r.r.status === 400);

// ---- publication photo (multipart -> Telegram simule)
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
let fd = new FormData();
fd.append('body', 'Photo test #SpaceBot');
fd.append('file', new File([png], 'a.png', { type: 'image/png' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('publication photo', r.r.status === 201 && r.d.post.media && r.d.post.media.type === 'photo' && r.d.post.media.thumb, JSON.stringify(r.d));
const photoId = r.d.post.id;
let mr = await call(`/media/${photoId}`);
check('media photo servi', mr.status === 200 && (await mr.arrayBuffer()).byteLength === png.length && /image/.test(mr.headers.get('Content-Type')));
mr = await call(`/media/${photoId}/thumb`);
check('miniature servie', mr.status === 200);

// ---- video + Range
const vid = new Uint8Array(1000).map((_, i) => i % 256);
fd = new FormData();
fd.append('body', 'Video test');
fd.append('file', new File([vid], 'v.mp4', { type: 'video/mp4' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('publication video', r.r.status === 201 && r.d.post.media.type === 'video' && r.d.post.media.duration === 3);
const vidId = r.d.post.id;
mr = await call(`/media/${vidId}`, { headers: { Range: 'bytes=10-19' } });
const rb = new Uint8Array(await mr.arrayBuffer());
check('Range 206', mr.status === 206 && rb.length === 10 && rb[0] === 10 && mr.headers.get('Content-Range') === 'bytes 10-19/1000');
mr = await call(`/media/${vidId}`, { headers: { Range: 'bytes=990-' } });
check('Range ouvert', mr.status === 206 && (await mr.arrayBuffer()).byteLength === 10);
mr = await call(`/media/${vidId}`, { headers: { Range: 'bytes=5000-6000' } });
check('Range hors limites = 416', mr.status === 416);
check('Accept-Ranges', (await call(`/media/${vidId}`)).headers.get('Accept-Ranges') === 'bytes');

// ---- limites de taille et formats
fd = new FormData();
fd.append('file', new File([new Uint8Array(21 * 1024 * 1024)], 'gros.mp4', { type: 'video/mp4' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('video > 20 Mo refusee', r.r.status === 413);
fd = new FormData();
fd.append('file', new File([new Uint8Array(10)], 'x.exe', { type: 'application/x-msdownload' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('format inconnu refuse', r.r.status === 415);
check('media inexistant = 404', (await call('/media/9999')).status === 404);

// ---- lecture : epingle en premier, filtres, pagination
({ d } = await jcall('/api/posts'));
check('epingle en premier', d.posts[0].id === 1 && d.posts[0].pinned);
check('ordre recent -> ancien', d.posts[1].id > d.posts[2].id);
check('filtre photo', (await jcall('/api/posts?type=photo')).d.posts.every((p) => p.media && p.media.type === 'photo'));
check('filtre video', (await jcall('/api/posts?type=video')).d.posts.length === 1);
check('filtre apk', (await jcall('/api/posts?type=apk')).d.posts.length === 1);
check('recherche', (await jcall('/api/posts?q=test')).d.posts.length === 2);
check('recherche avec % et _ litteraux', (await jcall('/api/posts?q=' + encodeURIComponent('%_'))).d.posts.length === 0);
check('tag', (await jcall('/api/posts?tag=spacebot')).d.posts.length === 1);
for (let i = 0; i < 12; i++) await post('/api/admin/posts', { body: 'Publication numero ' + i }, H);
({ d } = await jcall('/api/posts?limit=5'));
check('page 1 (epingle + 5)', d.posts.length === 6 && d.next);
const seen = new Set(d.posts.map((p) => p.id));
let cur = d.next, pages = 0, dup = false;
while (cur && pages < 10) { const x = (await jcall(`/api/posts?limit=5&cursor=${cur}`)).d; x.posts.forEach((p) => { if (seen.has(p.id)) dup = true; seen.add(p.id); }); cur = x.next; pages++; }
check('pagination complete sans doublon', !dup && seen.size === 15, `${seen.size}`);

// ---- commentaires (sans compte)
r = await post('/api/posts/2/comments', { author: 'Rakoto', body: 'Super photo !' });
check('commentaire visiteur', r.r.status === 201 && r.d.comment.author === 'Rakoto');
r = await post('/api/posts/2/comments', { author: 'Bot', body: 'visitez http://spam.com', website: '' });
check('lien interdit dans commentaire', r.r.status === 400);
r = await post('/api/posts/2/comments', { author: 'Bot', body: 'salut', website: 'http://x' });
check('honeypot : silencieux mais non enregistre', r.r.status === 200 && (await jcall('/api/posts/2/comments')).d.comments.length === 1);
r = await post('/api/posts/2/comments', { author: 'Rabe', body: '<script>alert(1)</script>' });
check('HTML stocke tel quel (echappe a l\'affichage)', r.r.status === 201 && r.d.comment.body.includes('<script>'));
r = await post('/api/posts/9999/comments', { author: 'Rabe', body: 'ok' });
check('commentaire sur post inexistant', r.r.status === 404);
check('compteur de commentaires', (await jcall('/api/posts/2')).d.post.comments === 2);
for (let i = 0; i < 4; i++) r = await post('/api/posts/2/comments', { author: 'Spam' + i, body: 'msg ' + i });
check('limite 5 commentaires / minute', r.r.status === 429);

// ---- j'aime
const V = 'voter-abcdef123456';
r = await post('/api/posts/2/like', { voter: V });
check('j\'aime', r.d.liked === true && r.d.likes === 1);
r = await post('/api/posts/2/like', { voter: V });
check('re-appui = retire', r.d.liked === false && r.d.likes === 0);
await post('/api/posts/2/like', { voter: V });
check('etat aime renvoye au meme visiteur', (await jcall('/api/posts/2', { headers: { 'X-Voter': V } })).d.post.liked === true);
check('pas aime pour un autre visiteur', (await jcall('/api/posts/2', { headers: { 'X-Voter': 'autre-visiteur-99' } })).d.post.liked === false);
check('identifiant invalide', (await post('/api/posts/2/like', { voter: '!!' })).r.status === 400);

// ---- partage / tendances / nouveautes
check('partage compte', (await post('/api/posts/2/share', {})).d.shares === 1);
const t = (await jcall('/api/trending')).d;
check('tendances : hashtags', t.tags.some((x) => x.tag === 'apk') && t.tags.some((x) => x.tag === 'afree'));
check('populaires', t.popular[0].id === 2);
check('nouveautes', (await jcall('/api/new?since=3')).d.count === 12);

// ---- page de partage Open Graph
let pg = await call('/p/1');
let html = await pg.text();
check('OG title', pg.status === 200 && html.includes('og:title') && html.includes('Nouveau lien APK'));
pg = await call(`/p/${photoId}`); html = await pg.text();
check('OG image photo', html.includes(`content="https://spacebot.test/media/${photoId}"`));
pg = await call(`/p/${vidId}`); html = await pg.text();
check('OG image video = miniature', html.includes(`/media/${vidId}/thumb`));
pg = await call('/p/99999');
check('post absent : 404 + page', pg.status === 404 && (await pg.text()).includes('<title>'));
check('sitemap', (await (await call('/sitemap.xml')).text()).includes('/p/1'));
check('statique servi', (await call('/')).status === 200);

// ---- commentaire : suppression admin
const cid = (await jcall('/api/posts/2/comments')).d.comments[0].id;
check('suppression commentaire sans jeton', (await jcall('/api/admin/comments/' + cid, { method: 'DELETE' })).r.status === 401);
await jcall('/api/admin/comments/' + cid, { method: 'DELETE', headers: H });
check('commentaire supprime + compteur', (await jcall('/api/posts/2')).d.post.comments === 3);
r = await post('/api/posts/3/comments', { author: '', body: 'sans pseudo' }, { 'CF-Connecting-IP': '9.9.9.9' });
check('sans pseudo : user + chiffres', r.r.status === 201 && /^user\d{4}$/.test(r.d.comment.author));
await jcall('/api/admin/comments/' + r.d.comment.id, { method: 'DELETE', headers: H });

// ---- edition + suppression post
r = await jcall('/api/admin/posts/2', { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'Modifie', pinned: true }) });
check('edition', r.d.post.body === 'Modifie' && r.d.post.pinned);
r = await jcall('/api/admin/posts/2', { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'Modifie 2', category: 'apk', link_url: 'https://exemple.com/a.apk', link_label: 'Telecharger', pinned: false }) });
check('edition : lien + categorie', r.d.post.link_url === 'https://exemple.com/a.apk' && r.d.post.category === 'apk' && !r.d.post.pinned);
r = await jcall('/api/admin/posts/2', { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ link_url: '', link_label: '', category: 'info' }) });
check('edition : lien efface', !r.d.post.link_url && r.d.post.category === 'info' && r.d.post.body === 'Modifie 2');
r = await jcall('/api/admin/posts/2', { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ link_url: 'javascript:alert(1)' }) });
check('edition : lien invalide refuse', r.r.status === 400);
check('edition sans jeton refusee', (await jcall('/api/admin/posts/2', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{}' })).r.status === 401);
await jcall('/api/admin/posts/2', { method: 'DELETE', headers: H });
check('suppression post', (await jcall('/api/posts/2')).r.status === 404 && (await jcall('/api/posts/2/comments')).d.comments.length === 0);

// ---- bot Telegram : publication depuis le chat
const hook = (update, secret = 'hook-secret') => jcall('/api/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify(update) });
check('webhook : mauvais secret', (await hook({}, 'x')).r.status === 401);
const before = (await jcall('/api/posts?limit=20')).d.posts.length;
await hook({ message: { chat: { id: 999 }, from: { id: 999 }, text: 'Je suis un intrus' } });
check('webhook : non-admin ignore', (await jcall('/api/posts?limit=20')).d.posts.length === before);
await hook({ message: { chat: { id: 999 }, from: { id: 999 }, text: '/start' } });
check('webhook : /start donne l\'ID', tgm.sent.at(-1).text.includes('999'));
await hook({ message: { chat: { id: 555 }, from: { id: 555 }, message_id: 7, caption: 'Depuis Telegram #apk\nlien: https://exemple.com/b.apk | Telecharger', photo: [{ file_id: 'P_small_xxxxxxxxxxxxxxxxxxxx', width: 90, height: 90 }, { file_id: 'P_big_xxxxxxxxxxxxxxxxxxxxxx', width: 1280, height: 720, file_size: 5000 }] } });
const tp = (await jcall('/api/posts?limit=20')).d.posts.find((p) => p.body.startsWith('Depuis Telegram'));
check('webhook : photo publiee', tp && tp.category === 'apk' && tp.link_url === 'https://exemple.com/b.apk' && tp.link_label === 'Telecharger' && tp.media.type === 'photo');
check('webhook : reponse avec lien', tgm.sent.at(-1).text.includes('/p/'));
await hook({ message: { chat: { id: 555 }, from: { id: 555 }, video: { file_id: 'V_xxxxxxxxxxxxxxxxxxxxxxxxx', width: 1, height: 1, duration: 1, file_size: 50 * 1024 * 1024 } } });
check('webhook : video trop lourde refusee', /trop lourd/i.test(tgm.sent.at(-1).text));

// ---- tutoriels, applications (APK groupes par nom), miniature de video
const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
fd = new FormData();
fd.append('body', 'Comment installer AFree'); fd.append('category', 'tuto'); fd.append('title', 'Installer AFree');
fd.append('file', new File([vid], 't.mp4', { type: 'video/mp4' }));
fd.append('cover', new File([jpg], 'c.jpg', { type: 'image/jpeg' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('tuto video + miniature personnalisee', r.r.status === 201 && r.d.post.category === 'tuto' && r.d.post.title === 'Installer AFree' && r.d.post.media.thumb);
const tutoId = r.d.post.id;
mr = await call(`/media/${tutoId}/thumb`);
const tb = new Uint8Array(await mr.arrayBuffer());
check('miniature personnalisee servie', mr.status === 200 && tb.length === jpg.length && tb[0] === 0xff);
r = await jcall('/api/posts?type=tuto');
check('filtre tuto', r.d.posts.length === 1 && r.d.posts[0].id === tutoId);
fd = new FormData(); fd.append('body', 'x'); fd.append('file', new File([vid], 't.mp4', { type: 'video/mp4' })); fd.append('cover', new File([png], 'c.gif', { type: 'image/gif' }));
r = await jcall('/api/admin/posts', { method: 'POST', headers: H, body: fd });
check('miniature de mauvais format refusee', r.r.status === 415);
// changer la miniature d'une video existante
fd = new FormData(); fd.append('cover', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9, 9, 9])], 'n.jpg', { type: 'image/jpeg' }));
r = await jcall(`/api/admin/posts/${tutoId}`, { method: 'PATCH', headers: H, body: fd });
mr = await call(`/media/${tutoId}/thumb`);
check('miniature modifiee', r.r.status === 200 && (await mr.arrayBuffer()).byteLength === 6 && r.d.post.body === 'Comment installer AFree' && r.d.post.title === 'Installer AFree');
for (const [b, t, l] of [['AFree 1.6.0 est dispo #apk', '', 'https://e.com/1.apk'], ['Mise a jour AFree 1.7.0', 'AFree', 'https://e.com/2.apk'], ['One Space v2.0', 'One Space', 'https://e.com/3.apk']]) {
  r = await post('/api/admin/posts', { body: b, category: 'apk', title: t, link_url: l, link_label: 'APK' }, H);
}
r = await jcall('/api/apps');
const names = r.d.apps.map((a) => a.name + ':' + a.count);
check('apps groupees par nom', r.d.apps.some((a) => a.name === 'AFree' && a.count >= 2) && r.d.apps.some((a) => a.name === 'One Space' && a.count === 1), names.join(','));
const af = r.d.apps.find((a) => a.name === 'AFree');
check('app : derniere version en tete', af.latest.link_url === 'https://e.com/2.apk' && af.updates === af.count - 1);
r = await jcall('/api/apps/' + af.key);
check('detail app : versions recentes d abord', r.r.status === 200 && r.d.posts[0].link_url === 'https://e.com/2.apk' && r.d.posts.length === af.count);
check('app inconnue = 404', (await jcall('/api/apps/nexiste-pas')).r.status === 404);
r = await jcall(`/api/admin/posts/${tutoId}`, { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '' }) });
check('titre efface', r.d.post.title === null);
await hook({ message: { chat: { id: 555 }, from: { id: 555 }, message_id: 8, text: 'Premier cours #tuto\ntitre: Cours 1' } });
const tt = (await jcall('/api/posts?type=tuto')).d.posts.find((p) => p.body.startsWith('Premier cours'));
check('webhook : #tuto + titre:', tt && tt.category === 'tuto' && tt.title === 'Cours 1' && !/titre:/.test(tt.body));
await hook({ message: { chat: { id: 555 }, from: { id: 555 }, message_id: 9, text: 'AFree 1.8 #apk\napp: AFree\nlien: https://e.com/9.apk | APK' } });
check('webhook : app: regroupe', (await jcall('/api/apps')).d.apps.find((a) => a.name === 'AFree').count === af.count + 1);

// ---- notifications push (OneSignal)
check('config : push vide sans variable', (await jcall('/api/config')).d.push === '');
r = await post('/api/admin/posts', { body: 'Sans push' }, H); await ctx.flush();
check('aucune requete push sans variables', tgm.pushes.length === 0);
env.ONESIGNAL_APP_ID = 'app-123'; env.ONESIGNAL_API_KEY = 'cle-secrete';
check('config : app id expose, jamais la cle', (await jcall('/api/config')).d.push === 'app-123' && !JSON.stringify((await jcall('/api/config')).d).includes('cle-secrete'));
r = await post('/api/admin/posts', { body: 'Nouvelle version AFree https://x.com/a.apk', category: 'apk', title: 'AFree', link_url: 'https://x.com/a.apk' }, H); await ctx.flush();
const pu = tgm.pushes[0];
check('push envoye a la creation', tgm.pushes.length === 1 && pu.body.app_id === 'app-123' && pu.headers.Authorization === 'Key cle-secrete' && pu.body.headings.en === 'Application : AFree' && pu.body.url.endsWith('/#/post/' + r.d.post.id) && !/https?:/.test(pu.body.contents.en));
await jcall(`/api/admin/posts/${r.d.post.id}`, { method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'modifie' }) }); await ctx.flush();
check('pas de push a la modification', tgm.pushes.length === 1);
await hook({ message: { chat: { id: 555 }, from: { id: 555 }, message_id: 20, text: 'Cours #tuto\ntitre: Cours push' } }); await ctx.flush();
check('push aussi depuis Telegram', tgm.pushes.length === 2 && tgm.pushes[1].body.headings.en === 'Nouveau tuto : Cours push');
delete env.ONESIGNAL_APP_ID; delete env.ONESIGNAL_API_KEY;

tgm.restore();
console.log(`E2E Worker : ${total} verifications, ${fails} echec(s)`);
process.exit(fails ? 1 : 0);
