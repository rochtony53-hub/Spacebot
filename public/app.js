/* SpaceBot - front public, calque sur l'interface Instagram (mode clair).
   Visiteurs : voir, aimer, commenter, partager. Aucun compte. Aucun outil de publication.
   Admin (mot de passe, /#admin) : barre de navigation + creation de publications. */
(() => {
  'use strict';

  // ------------------------------------------------------------ utilitaires
  const $ = (s, r = document) => r.querySelector(s);
  const store = {
    get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };
  const SVGNS = 'http://www.w3.org/2000/svg';
  function ic(name, cls = '') {
    const s = document.createElementNS(SVGNS, 'svg');
    s.setAttribute('class', 'ic ' + cls);
    s.setAttribute('aria-hidden', 'true');
    const u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '#i-' + name);
    s.appendChild(u);
    return s;
  }
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };
  const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' M' : n >= 1e4 ? Math.round(n / 1e3) + ' k' : n >= 1000 ? (n / 1e3).toFixed(1).replace('.0', '') + ' k' : String(n));
  const plural = (n, a, b) => (n > 1 ? b : a);
  function secs(ts) { return Math.max(0, Math.floor(Date.now() / 1000) - ts); }
  function agoShort(ts) {
    const s = secs(ts);
    if (s < 60) return 'maintenant';
    const m = Math.floor(s / 60); if (m < 60) return m + ' min';
    const hr = Math.floor(m / 60); if (hr < 24) return hr + ' h';
    const d = Math.floor(hr / 24); if (d < 7) return d + ' j';
    if (d < 30) return Math.floor(d / 7) + ' sem';
    return new Date(ts * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: d > 330 ? 'numeric' : undefined });
  }
  function agoLong(ts) {
    const s = secs(ts);
    if (s < 60) return "à l'instant";
    const m = Math.floor(s / 60); if (m < 60) return `il y a ${m} minute${plural(m, '', 's')}`;
    const hr = Math.floor(m / 60); if (hr < 24) return `il y a ${hr} heure${plural(hr, '', 's')}`;
    const d = Math.floor(hr / 24); if (d < 7) return `il y a ${d} jour${plural(d, '', 's')}`;
    return new Date(ts * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  const dur = (sec) => { sec = Math.round(sec || 0); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
  const sizeMb = (b) => (b / 1048576).toFixed(b > 1e7 ? 0 : 1) + ' Mo';
  const COLORS = ['#a855f7', '#ec4899', '#f97316', '#10b981', '#3b82f6', '#ef4444', '#14b8a6', '#8b5cf6'];
  const colorOf = (s) => { let x = 0; for (const c of s) x = (x * 31 + c.charCodeAt(0)) >>> 0; return COLORS[x % COLORS.length]; };

  let toastT;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; }, 2600);
  }

  // texte -> noeuds : liens http(s) cliquables + #hashtags (jamais d'innerHTML)
  const TOKEN = /(https?:\/\/[^\s<>"']+)|(#[\p{L}\p{N}_]{2,32})/gu;
  function linkify(text) {
    const out = [];
    let last = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      if (m[1]) {
        let url = m[1], tail = '';
        const t = /[.,;:!?)\]}]+$/.exec(url);
        if (t) { tail = t[0]; url = url.slice(0, -tail.length); }
        let label = url.replace(/^https?:\/\//, '');
        if (label.length > 40) label = label.slice(0, 38) + '...';
        out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc', text: label }));
        if (tail) out.push(tail);
      } else {
        const tag = m[2].slice(1).toLowerCase();
        const go1 = () => { closeAll(); go('#/tag/' + encodeURIComponent(tag)); };
        out.push(h('span', { class: 'tag', role: 'link', tabindex: '0', text: m[2], onclick: go1, onkeydown: (e) => { if (e.key === 'Enter') go1(); } }));
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  // ------------------------------------------------------------ etat / API
  const state = {
    cfg: {}, admin: false, token: store.get('sb_admin') || '',
    voter: store.get('sb_voter'), saved: new Set(), pseudo: '',
    posts: new Map(), view: null, cursor: null, loading: false, done: false, gen: 0,
  };
  if (!state.voter) {
    const a = new Uint8Array(12);
    if (crypto.getRandomValues) crypto.getRandomValues(a); else a.forEach((_, i) => (a[i] = Math.random() * 256));
    state.voter = Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
    store.set('sb_voter', state.voter);
  }
  try { state.saved = new Set(JSON.parse(store.get('sb_saved', '[]'))); } catch { /* ignore */ }

  async function api(path, opt = {}) {
    const headers = { 'X-Voter': state.voter, ...(opt.headers || {}) };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    let body = opt.body;
    if (body && !(body instanceof FormData) && typeof body !== 'string') { body = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    let r;
    try { r = await fetch(path, { method: opt.method || 'GET', headers, body }); }
    catch { throw new Error('Pas de connexion. Vérifiez votre internet.'); }
    let d = null;
    try { d = await r.json(); } catch { /* ignore */ }
    if (!r.ok) {
      if (r.status === 401 && state.admin && path.startsWith('/api/admin')) adminOut(true);
      throw new Error((d && d.error) || 'Erreur ' + r.status);
    }
    return d;
  }

  // ------------------------------------------------------------ contacts (liens externes uniquement)
  function contacts() {
    const out = [], c = state.cfg;
    if (c.whatsapp) out.push({ label: 'WhatsApp', icon: 'whatsapp', href: /^https?:/i.test(c.whatsapp) ? c.whatsapp : 'https://wa.me/' + c.whatsapp.replace(/\D/g, '') });
    if (c.telegram) out.push({ label: 'Telegram', icon: 'telegram', href: /^https?:/i.test(c.telegram) ? c.telegram : 'https://t.me/' + c.telegram.replace(/^@/, '').replace(/^(https?:\/\/)?(t\.me\/)?/i, '').replace(/^\/+/, '') });
    return out;
  }
  // ------------------------------------------------------------ PWA : installer l'application
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; renderTop(); });
  window.addEventListener('appinstalled', () => { deferredInstall = null; store.set('sb_installed', String(Date.now())); renderTop(); toast('SpaceBot est installée'); });
  async function installApp() {
    if (deferredInstall) {
      const ev = deferredInstall; deferredInstall = null;
      try { await ev.prompt(); const r = await ev.userChoice; if (r && r.outcome === 'accepted') store.set('sb_installed', String(Date.now())); } catch { /* ignore */ }
      renderTop(); return;
    }
    const steps = isIOS()
      ? ["Touchez le bouton Partager (carré avec une flèche) en bas de Safari.", "Choisissez « Sur l'écran d'accueil ».", "Touchez « Ajouter »."]
      : ["Ouvrez le menu du navigateur (les trois points en haut à droite).", "Touchez « Installer l'application » ou « Ajouter à l'écran d'accueil ».", "Confirmez avec « Installer »."];
    const box = h('div', { class: 'dlg pad', role: 'dialog', 'aria-modal': 'true', 'aria-label': "Installer l'application" },
      h('div', { style: 'text-align:center;margin-bottom:10px' }, h('img', { src: '/icon-96.png', width: '60', height: '60', alt: '' })),
      h('h3', { text: "Installer l'application" }), h('p', { class: 's', text: 'SpaceBot s\'ouvre comme une application, sans barre de navigateur. Déjà installée ? Ouvrez SpaceBot depuis votre écran d\'accueil.' }),
      h('ol', { class: 'steps' }, steps.map((t) => h('li', { text: t }))),
      h('button', { class: 'btn', onclick: () => close() }, 'Compris'));
    const close = openLayer(h('div', { class: 'scrim' }, box));
  }
  if ('serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });

  function renderTop() {
    const box = $('#topActions'); clear(box);
    if (!isStandalone()) {
      box.append(h('button', { class: 'install', type: 'button', 'aria-label': "Installer l'application", onclick: installApp },
        h('span', { class: 'dl-dot' }, ic('arrow-down', 'bob')), h('span', { class: 'full', text: "Installer l'application" }), h('span', { class: 'short', text: 'Installer' })));
    }
    if (pushVisible()) {
      box.append(h('button', { class: 'ibtn bell', type: 'button', 'aria-label': 'Activer les notifications', title: 'Activer les notifications', onclick: enablePush }, ic('bell')));
    }
    for (const c of contacts()) {
      box.append(h('a', { class: 'ibtn', href: c.href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Nous écrire sur ' + c.label, title: c.label }, ic(c.icon)));
    }
    if (state.admin) box.append(h('button', { class: 'ibtn', 'aria-label': 'Se déconnecter', title: 'Se déconnecter', onclick: () => adminOut() }, ic('logout')));
  }


  // ------------------------------------------------------------ notifications push (OneSignal, gratuit)
  const push = { os: null, on: false, perm: 'default', ready: null, done: () => {} };
  push.ready = new Promise((res) => { push.done = res; });
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // visible si OneSignal est configure, que le navigateur sait faire du push (ou iPhone : il faut d'abord installer l'application) et que l'abonnement n'est pas actif
  const pushVisible = () => !!state.cfg.push && !state.admin && !push.on && push.perm !== 'denied' && (pushSupported() || (isIOS() && !isStandalone()));
  function syncPush() {
    try {
      const os = push.os;
      push.perm = (typeof Notification !== 'undefined' && Notification.permission) || 'default';
      push.on = !!(os && os.User.PushSubscription.optedIn && push.perm === 'granted');
    } catch { /* ignore */ }
    renderTop();
  }
  function initPush() {
    if (!state.cfg.push || state.admin || !pushSupported()) { syncPush(); return; }
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async (OneSignal) => {
      try {
        await OneSignal.init({
          appId: state.cfg.push,
          serviceWorkerPath: 'push/onesignal/OneSignalSDKWorker.js',
          serviceWorkerParam: { scope: '/push/onesignal/' },
          notifyButton: { enable: false },
          allowLocalhostAsSecureOrigin: true,
        });
        push.os = OneSignal;
        push.done();
        OneSignal.User.PushSubscription.addEventListener('change', syncPush);
        syncPush();
        setTimeout(pushBanner, 15000);
      } catch { /* ignore */ }
    });
    const s = document.createElement('script');
    s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'; s.defer = true;
    s.onerror = () => { push.os = null; };
    document.head.append(s);
    syncPush();
  }
  async function enablePush() {
    if (!pushSupported()) {
      const box = h('div', { class: 'dlg pad', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Notifications' },
        h('h3', { text: 'Activer les notifications' }),
        h('p', { class: 's', text: "Sur iPhone, installez d'abord SpaceBot : touchez Partager puis « Sur l'écran d'accueil ». Ouvrez ensuite l'application et touchez la cloche." }),
        h('button', { class: 'btn', onclick: () => close() }, 'Compris'));
      const close = openLayer(h('div', { class: 'scrim' }, box));
      return;
    }
    if (!push.os) {
      toast('Chargement des notifications...');
      await Promise.race([push.ready, new Promise((r) => setTimeout(r, 8000))]);
    }
    if (!push.os) return toast('Notifications indisponibles pour le moment. Vérifiez la connexion puis réessayez.', true);
    try {
      await push.os.Notifications.requestPermission();
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        await push.os.User.PushSubscription.optIn();
        toast('Notifications activées');
      } else {
        toast('Notifications bloquées : autorisez-les dans les réglages du navigateur.', true);
      }
    } catch { toast("Activation impossible pour le moment.", true); }
    syncPush();
    const pb = $('#pushbar'); if (pb) pb.remove();
  }
  function pushBanner() {
    if (!pushVisible() || !push.os || $('#pushbar') || Date.now() - (+store.get('sb_push_no', 0)) < 14 * 864e5) return;
    const bar = h('div', { id: 'pushbar', class: 'pushbar', role: 'region', 'aria-label': 'Notifications' },
      h('span', { class: 'pb-i' }, ic('bell')),
      h('span', { class: 'pb-t', text: 'Recevez une notification à chaque nouvelle publication.' }),
      h('button', { type: 'button', class: 'pb-y', onclick: enablePush }, 'Activer'),
      h('button', { type: 'button', class: 'pb-n', 'aria-label': 'Plus tard', onclick: () => { store.set('sb_push_no', String(Date.now())); bar.remove(); } }, ic('x', 'sm')));
    document.body.append(bar);
  }

  // ------------------------------------------------------------ navigation (admin uniquement)
  const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
  function renderFbar() {
    const fb = $('#fbar'); clear(fb);
    fb.hidden = state.admin;
    if (state.admin) return;
    const cur = state.view ? state.view.key : '';
    const items = [['tuto', 'Vidéo tuto', 'tuto', '#/tuto'], ['apps', 'Application', 'apps', '#/apps']];
    for (const [key, label, icon, hash] of items) {
      const on = cur === key || (key === 'apps' && cur === 'app');
      fb.append(h('button', { type: 'button', class: on ? 'on' : '', 'aria-current': on ? 'page' : false, onclick: () => go(on && cur === key ? '#/' : hash) }, ic(icon), h('span', { text: label })));
    }
  }
  function renderAdminNav() {
    const side = $('#side'), bn = $('#bottomnav');
    document.body.classList.toggle('is-admin', state.admin);
    renderFbar();
    side.hidden = !state.admin; bn.hidden = !state.admin;
    clear(side); clear(bn);
    if (!state.admin) return;
    const cur = state.view ? state.view.key : '';
    const items = [['home', 'Accueil', 'home', '#/'], ['photo', 'Photos', 'image', '#/photos'], ['video', 'Vidéos', 'video', '#/videos'], ['tuto', 'Tuto', 'tuto', '#/tuto'], ['apk', 'APK', 'download', '#/apk']];
    side.append(h('div', { class: 'nav-tag', text: 'Espace administrateur' }));
    for (const [key, label, icon, hash] of items) side.append(h('button', { class: 'nav-item' + (cur === key ? ' on' : ''), onclick: () => go(hash) }, ic(icon), label));
    side.append(h('button', { class: 'nav-item', onclick: openCreate }, ic('plus'), 'Créer'));
    side.append(h('div', { class: 'nav-sp' }));
    side.append(h('button', { class: 'nav-item', onclick: () => adminOut() }, ic('logout'), 'Se déconnecter'));
    const mob = [['home', 'Accueil', 'home', '#/'], ['photo', 'Photos', 'image', '#/photos'], ['create', 'Créer', 'plus'], ['video', 'Vidéos', 'video', '#/videos'], ['tuto', 'Tuto', 'tuto', '#/tuto'], ['apk', 'APK', 'download', '#/apk']];
    for (const [key, label, icon, hash] of mob) {
      bn.append(h('button', { class: cur === key ? 'on' : '', 'aria-label': label, onclick: () => (key === 'create' ? openCreate() : go(hash)) }, ic(icon)));
    }
  }

  function parseRoute() {
    const hs = location.hash.replace(/^#\/?/, '');
    const [a, ...rest] = hs.split('/');
    const arg = decodeURIComponent(rest.join('/') || '');
    switch (a) {
      case 'photos': return { key: 'photo', type: 'photo', title: 'Photos', back: !state.admin };
      case 'videos': return { key: 'video', type: 'video', title: 'Vidéos', back: !state.admin };
      case 'apk': return { key: 'apk', type: 'apk', title: 'APK et applications', back: !state.admin };
      case 'tuto': return { key: 'tuto', type: 'tuto', title: 'Vidéo tuto', back: true };
      case 'apps': return { key: 'apps', title: 'Application', back: true };
      case 'app': return { key: 'app', arg, title: 'Application', back: true };
      case 'tag': return { key: 'tag', tag: arg, title: '#' + arg, back: true };
      case 'post': return { key: 'post', id: +arg || 0, title: 'Publication', back: true };
      default: return { key: 'home' };
    }
  }

  function skeletons(n = 2) {
    return Array.from({ length: n }, () => h('div', { class: 'sk-post' },
      h('div', { style: 'display:flex;gap:10px;align-items:center;margin-bottom:10px;padding:0 12px' }, h('div', { class: 'sk', style: 'width:38px;height:38px;border-radius:50%' }), h('div', { class: 'sk', style: 'height:12px;width:120px' })),
      h('div', { class: 'sk', style: 'height:280px;border-radius:0' }),
      h('div', { class: 'sk', style: 'height:12px;width:60%;margin:14px 12px 0' })));
  }

  let routeGen = 0, io;
  function route() {
    closeAll();
    state.posts.forEach((q) => { if (q._subs) q._subs.clear(); });
    const wantLogin = location.hash === '#admin';
    if (wantLogin) history.replaceState(null, '', '#/');
    const v = parseRoute();
    state.view = v; state.gen = ++routeGen;
    state.cursor = null; state.done = false; state.loading = false;
    renderAdminNav();
    const feed = $('#feed'); clear(feed);
    window.scrollTo(0, 0);
    document.title = (v.title ? v.title + ' | ' : '') + (state.cfg.name || 'SpaceBot');
    if (v.back) {
      feed.append(h('div', { class: 'view-head' },
        h('button', { class: 'ibtn', 'aria-label': 'Retour', onclick: () => (history.length > 1 && document.referrer.startsWith(location.origin) ? history.back() : go('#/')) }, ic('back')),
        h('h1', { text: v.title })));
    }
    if (wantLogin) openLogin();
    if (v.key === 'post') return loadSingle(v.id);
    if (v.key === 'apps') return loadApps();
    if (v.key === 'app') return loadApp(v.arg);
    feed.append(h('div', { id: 'list' }), h('div', { id: 'sentinel', style: 'height:1px' }));
    if (io) io.disconnect();
    if ('IntersectionObserver' in window) { io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: '700px' }); io.observe($('#sentinel')); }
    loadMore();
  }

  async function loadMore() {
    if (state.loading || state.done) return;
    const v = state.view, gen = state.gen, list = $('#list');
    if (!list) return;
    state.loading = true;
    const sk = skeletons(state.cursor ? 1 : 2);
    list.append(...sk);
    try {
      const p = new URLSearchParams({ limit: '8' });
      if (state.cursor) p.set('cursor', state.cursor);
      if (v.type) p.set('type', v.type);
      if (v.tag) p.set('tag', v.tag);
      const d = await api('/api/posts?' + p);
      if (gen !== state.gen) return;
      sk.forEach((n) => n.remove());
      for (const post of d.posts) { state.posts.set(post.id, post); list.append(postCard(post)); }
      state.cursor = d.next;
      if (!d.next) {
        state.done = true;
        if (!list.children.length) list.append(emptyBox());
        else list.append(h('div', { class: 'uptodate' }, ic('check-circle'), h('b', { text: 'Vous êtes à jour' }), 'Vous avez vu toutes les publications.'));
      }
    } catch (e) {
      if (gen !== state.gen) return;
      sk.forEach((n) => n.remove());
      const box = h('div', { class: 'empty' }, h('h3', { text: 'Chargement impossible' }), h('p', { text: e.message }),
        h('button', { class: 'btn', onclick: () => { box.remove(); loadMore(); } }, ic('refresh', 'sm'), 'Réessayer'));
      list.append(box);
    } finally {
      if (gen === state.gen) { state.loading = false; const s = $('#sentinel'); if (s && io && !state.done) { io.unobserve(s); io.observe(s); } }
    }
  }
  // ------------------------------------------------------------ pages "Application" (APK regroupes par nom)
  const appTile = (name, p, big) => {
    const m = p && p.media;
    const src = m ? (m.type === 'photo' ? (m.thumb || m.url) : m.thumb) : null;
    const t = h('span', { class: 'app-ic' + (big ? ' big' : ''), style: src ? false : `background:${colorOf(name)}` });
    if (src) t.append(h('img', { src, alt: '', loading: 'lazy' })); else t.textContent = name.trim()[0] ? name.trim()[0].toUpperCase() : 'A';
    return t;
  };
  // Lien de telechargement d'application : categorie APK, ou ancienne publication dont le lien/le libelle/la legende le montre
  function isDownloadLink(p) {
    if (!p || !p.link_url) return false;
    if (p.category === 'apk') return true;
    return /\.apk(\?|#|$)|mediafire\.com|apkpure|apkmirror|mega\.nz|drive\.google\.com\/file|play\.google\.com/i.test(p.link_url)
      || /apk|télécharg|telecharg|download|install/i.test(p.link_label || '')
      || /#apk\b/i.test(p.body || '');
  }
  const dlBtn = (p, cls) => (p && p.link_url
    ? h('a', { class: 'app-dl ' + (cls || ''), href: p.link_url, target: '_blank', rel: 'noopener noreferrer nofollow', onclick: (e) => e.stopPropagation() }, ic('download', 'sm'), cls === 'lg' ? "Télécharger l'application" : 'Télécharger')
    : null);
  async function loadApps() {
    const gen = state.gen, feed = $('#feed');
    const box = h('div', { class: 'apps' }, ...skeletons(1));
    feed.append(box);
    try {
      const d = await api('/api/apps');
      if (gen !== state.gen) return;
      clear(box);
      if (!d.apps.length) { box.append(h('div', { class: 'empty' }, h('img', { src: '/icon-96.png', alt: '' }), h('h3', { text: 'Aucune application' }), h('p', { text: 'Les applications publiées par SpaceBot apparaîtront ici.' }))); return; }
      for (const a of d.apps) {
        const l = a.latest;
        const row = h('div', { class: 'app-row', role: 'link', tabindex: '0', onclick: () => go('#/app/' + encodeURIComponent(a.key)), onkeydown: (e) => { if (e.key === 'Enter') go('#/app/' + encodeURIComponent(a.key)); } },
          appTile(a.name, l),
          h('div', { class: 'app-meta' },
            h('b', { text: a.name }),
            h('span', { text: 'Mise à jour ' + agoShort(l.created_at) + (a.count > 1 ? ' · ' + a.count + ' versions' : '') })),
          dlBtn(l) || ic('chevron'));
        box.append(row);
      }
    } catch (e) {
      if (gen !== state.gen) return;
      clear(box); box.append(h('div', { class: 'empty' }, h('h3', { text: 'Chargement impossible' }), h('p', { text: e.message })));
    }
  }
  async function loadApp(key) {
    const gen = state.gen, feed = $('#feed');
    const box = h('div', { class: 'app-page' }, ...skeletons(1));
    feed.append(box);
    try {
      const d = await api('/api/apps/' + encodeURIComponent(key));
      if (gen !== state.gen) return;
      clear(box);
      document.title = d.app.name + ' | ' + (state.cfg.name || 'SpaceBot');
      const first = d.posts[0];
      box.append(h('div', { class: 'app-hero' }, appTile(d.app.name, first, true),
        h('div', { class: 'app-meta' }, h('h2', { text: d.app.name }), h('span', { text: d.app.count + ' version' + plural(d.app.count, '', 's') }), h('span', { text: 'Mise à jour ' + agoShort(first.created_at) })),
        dlBtn(first, 'lg')));
      d.posts.forEach((p, i) => {
        state.posts.set(p.id, p);
        box.append(h('div', { class: 'ver-tag' + (i === 0 ? ' new' : '') }, ic(i === 0 ? 'check-circle' : 'refresh', 'sm'), i === 0 ? 'Dernière version' : 'Ancienne version'), postCard(p));
      });
    } catch (e) {
      if (gen !== state.gen) return;
      clear(box); box.append(h('div', { class: 'empty' }, h('h3', { text: 'Application introuvable' }), h('p', { text: e.message }),
        h('button', { class: 'btn', onclick: () => go('#/apps') }, 'Voir les applications')));
    }
  }
  const emptyBox = () => h('div', { class: 'empty' }, h('img', { src: '/icon-96.png', alt: '' }), h('h3', { text: 'Aucune publication' }), h('p', { text: 'Revenez bientôt pour de nouvelles publications.' }));

  async function loadSingle(id) {
    const feed = $('#feed'), gen = state.gen;
    const sk = skeletons(1); feed.append(...sk);
    try {
      const d = await api('/api/posts/' + id);
      if (gen !== state.gen) return;
      sk.forEach((n) => n.remove());
      state.posts.set(d.post.id, d.post);
      feed.append(postCard(d.post, true));
      document.title = (d.post.body.slice(0, 50) || 'Publication') + ' | ' + (state.cfg.name || 'SpaceBot');
    } catch (e) {
      if (gen !== state.gen) return;
      sk.forEach((n) => n.remove());
      feed.append(h('div', { class: 'empty' }, h('h3', { text: 'Publication introuvable' }), h('p', { text: e.message }), h('a', { class: 'btn', href: '#/' }, 'Accueil')));
    }
  }

  // ------------------------------------------------------------ carte publication (flux)
  const ring = (size) => h('span', { class: 'ring', style: size ? `width:${size}px;height:${size}px` : false }, h('img', { src: '/icon-96.png', alt: '' }));

  function postCard(p, open = false) {
    p._subs = p._subs || new Set();
    const card = h('article', { class: 'post', 'data-id': p.id });
    card._subs = p._subs;

    card.append(h('div', { class: 'post-head' },
      ring(),
      h('div', { class: 'who' },
        h('div', { class: 'who-line' }, h('b', { text: 'SpaceBot' }), ic('verified', 'vf'), h('span', { class: 'dot', text: '•' }), h('span', { class: 'when', text: agoShort(p.created_at), title: new Date(p.created_at * 1000).toLocaleString('fr-FR') })),
        p.pinned ? h('div', { class: 'sub' }, ic('pin'), 'Publication épinglée') : null),
      h('button', { class: 'kebab', 'aria-label': 'Plus d\'options', onclick: () => openPostMenu(p, card) }, ic('more'))));

    if (p.title && p.category !== 'info') {
      card.append(h('div', { class: 'ptitle' }, ic(p.category === 'tuto' ? 'tuto' : 'apps', 'sm'), h('span', { text: p.title })));
    }

    // legende au-dessus du media (comme Facebook), "Voir plus" si longue
    if (p.body) {
      const cap = h('div', { class: 'cap' }, linkify(p.body));
      card.append(cap);
      const long = !open && (p.body.length > 180 || (p.body.match(/\n/g) || []).length >= 4);
      if (long) {
        cap.classList.add('clamp', 'hasmore');
        const more = h('button', { class: 'more', type: 'button', text: 'Voir plus' });
        more.onclick = () => {
          const open2 = cap.classList.toggle('clamp');
          more.textContent = open2 ? 'Voir plus' : 'Voir moins';
          more.setAttribute('aria-expanded', String(!open2));
        };
        card.append(more);
      }
    }

    if (p.media) card.append(mediaEl(p, () => { if (!p.liked) doLike(p); }));

    if (p.link_url) {
      const isDl = isDownloadLink(p);
      const lbl = isDl ? "Télécharger l'application" : (p.link_label || 'Ouvrir le lien');
      card.append(h('div', { class: 'cta-wrap' }, h('a', { class: 'cta', href: p.link_url, target: '_blank', rel: 'noopener noreferrer nofollow' }, ic(isDl ? 'download' : 'link'), h('span', { text: lbl }), ic('chevron'))));
    }

    const likeN = h('span', { class: 'cnt' });
    const cmtN = h('span', { class: 'cnt' });
    const likeBtn = h('button', { class: 'abtn n', 'aria-label': "J'aime", onclick: () => doLike(p) }, ic('heart'), likeN);
    const cmtBtn = h('button', { class: 'abtn n', 'aria-label': 'Commenter', onclick: () => openComments(p, card, true) }, ic('comment'), cmtN);
    const saveBtn = h('button', { class: 'abtn', 'aria-label': 'Enregistrer', onclick: () => doSave(p) }, ic('bookmark'));
    card.append(h('div', { class: 'row-actions' },
      likeBtn, cmtBtn,
      h('button', { class: 'abtn', 'aria-label': 'Partager', onclick: () => openShare(p) }, ic('send')),
      h('span', { class: 'sp' }), saveBtn));

    const viewAll = h('button', { class: 'viewall', onclick: () => openComments(p, card, false) });
    card.append(viewAll);
    card.append(h('time', { class: 'when-long', text: agoLong(p.created_at), datetime: new Date(p.created_at * 1000).toISOString() }));
    const inp = h('input', { type: 'text', placeholder: 'Ajouter un commentaire...', readonly: true, 'aria-label': 'Ajouter un commentaire', onfocus: (e) => { e.target.blur(); openComments(p, card, true); }, onclick: () => openComments(p, card, true) });
    card.append(h('div', { class: 'addc' }, inp));

    const refresh = () => {
      likeBtn.classList.toggle('liked', !!p.liked);
      likeBtn.setAttribute('aria-pressed', String(!!p.liked));
      saveBtn.classList.toggle('saved', state.saved.has(p.id));
      likeN.textContent = p.likes > 0 ? fmt(p.likes) : '';
      cmtN.textContent = p.comments > 0 ? fmt(p.comments) : '';
      likeBtn.setAttribute('aria-label', `J'aime, ${p.likes}`);
      cmtBtn.setAttribute('aria-label', `Commenter, ${p.comments} commentaire${plural(p.comments, '', 's')}`);
      viewAll.hidden = p.comments <= 0;
      viewAll.textContent = p.comments > 0 ? `Voir ${p.comments > 1 ? 'les ' + fmt(p.comments) + ' commentaires' : 'le commentaire'}` : '';
    };
    refresh();
    p._subs.add(refresh);
    return card;
  }
  const notify = (p) => p._subs && p._subs.forEach((f) => f());

  function mediaEl(p, onDouble) {
    const m = p.media;
    const burst = ic('heart', 'burst');
    let last = 0;
    const tapper = (single) => (e) => {
      if (e.target.closest && e.target.closest('video[controls]') && e.target.tagName === 'VIDEO') {
        const r = e.target.getBoundingClientRect(); if (e.clientY > r.bottom - 48) return; // barre de controle
      }
      const t = Date.now();
      if (t - last < 320) { last = 0; onDouble(); burst.classList.remove('go'); void burst.getBoundingClientRect(); burst.classList.add('go'); }
      else { last = t; single && single(); }
    };
    if (m.type === 'photo') {
      const img = h('img', { src: m.url, loading: 'lazy', decoding: 'async', alt: (p.body || 'Photo SpaceBot').slice(0, 100) });
      if (m.w && m.h) { img.width = m.w; img.height = m.h; }
      img.addEventListener('error', () => { img.replaceWith(h('div', { class: 'empty', style: 'color:#fff;padding:60px 16px', text: 'Image indisponible' })); });
      const box = h('div', { class: 'media photo', onclick: tapper() }, img, burst);
      return box;
    }
    const box = h('div', { class: 'media video', style: `aspect-ratio:${m.w && m.h ? m.w + '/' + m.h : '16/9'};max-height:80vh` });
    if (m.thumb) {
      const ti = h('img', { src: m.thumb, class: 'vthumb', loading: 'lazy', alt: '' });
      // le cadre suit le format reel de la miniature : image entiere, centree, sans rognage
      ti.addEventListener('load', () => { if (ti.naturalWidth && ti.naturalHeight) box.style.aspectRatio = ti.naturalWidth + '/' + ti.naturalHeight; });
      box.append(ti);
    }
    const play = h('div', { class: 'play' }, h('span', {}, ic('play')));
    box.append(play, burst);
    if (m.duration) box.append(h('span', { class: 'dur', text: dur(m.duration) }));
    let started = false;
    const start = () => {
      if (started) return; started = true;
      const v = h('video', { controls: true, playsinline: true, autoplay: true, preload: 'auto', src: m.url });
      if (m.thumb) v.setAttribute('poster', m.thumb);
      v.addEventListener('error', () => toast('Lecture impossible. Réessayez plus tard.', true));
      box.replaceChildren(v, burst);
      box.style.cursor = 'default';
      v.play().catch(() => {});
    };
    box.setAttribute('role', 'button'); box.setAttribute('tabindex', '0'); box.setAttribute('aria-label', 'Lire la vidéo');
    box.addEventListener('click', tapper(start));
    box.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(); } });
    return box;
  }

  // ------------------------------------------------------------ actions : J'aime / enregistrer
  async function doLike(p) {
    const was = p.liked;
    p.liked = !was; p.likes = Math.max(0, p.likes + (was ? -1 : 1)); notify(p);
    const btns = document.querySelectorAll(`[data-id="${p.id}"] .row-actions .abtn:first-child`);
    btns.forEach((b) => { b.classList.remove('pop'); void b.offsetWidth; if (p.liked) b.classList.add('pop'); });
    try {
      const d = await api(`/api/posts/${p.id}/like`, { method: 'POST', body: { voter: state.voter } });
      p.liked = d.liked; p.likes = d.likes; notify(p);
    } catch (e) {
      p.liked = was; p.likes = Math.max(0, p.likes + (was ? 1 : -1)); notify(p); toast(e.message, true);
    }
  }
  function doSave(p) {
    if (state.saved.has(p.id)) { state.saved.delete(p.id); toast('Retirée de vos enregistrements'); }
    else { state.saved.add(p.id); toast('Enregistrée sur cet appareil'); }
    store.set('sb_saved', JSON.stringify([...state.saved].slice(-300)));
    notify(p);
  }

  // ------------------------------------------------------------ couches (feuilles / dialogues)
  const layers = [];
  function openLayer(scrim, opts = {}) {
    const prev = document.activeElement;
    const onKey = (e) => { if (e.key === 'Escape' && layers[layers.length - 1] === entry) close(); };
    const entry = { scrim };
    function close() {
      if (!entry.open) return; entry.open = false;
      document.removeEventListener('keydown', onKey);
      scrim.remove(); const i = layers.indexOf(entry); if (i >= 0) layers.splice(i, 1);
      if (!layers.length) document.body.style.overflow = '';
      opts.onclose && opts.onclose();
      if (prev && prev.focus && document.body.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch { /* ignore */ } }
    }
    entry.open = true; entry.close = close;
    scrim.addEventListener('mousedown', (e) => { if (e.target === scrim) close(); });
    document.addEventListener('keydown', onKey);
    $('#layer').append(scrim); layers.push(entry);
    document.body.style.overflow = 'hidden';
    return close;
  }
  function closeAll() { while (layers.length) layers[layers.length - 1].close(); }

  // pseudo : si le visiteur n'en choisit pas, on lui donne "user" + 4 chiffres (ancien pseudo reinitialise une fois)
  const newGuest = () => 'user' + String(Math.floor(1000 + Math.random() * 9000));
  try { if (!store.get('sb_pv2')) { store.del('sb_pseudo'); store.set('sb_pv2', '1'); } } catch { /* ignore */ }
  state.pseudo = store.get('sb_pseudo') || '';
  // pseudo (aucun compte : un simple nom a afficher)
  function askPseudo() {
    return new Promise((resolve) => {
      let done = false;
      const inp = h('input', { class: 'field', type: 'text', maxlength: '30', placeholder: 'Laissez vide pour user1234', value: state.pseudo, 'aria-label': 'Pseudo', autocomplete: 'nickname' });
      const err = h('div', { class: 'err', style: 'min-height:18px;text-align:center' });
      const form = h('form', { class: 'dlg pad', role: 'dialog', 'aria-modal': 'true' },
        h('h3', { text: 'Votre pseudo' }), h('p', { class: 's', text: 'Pas de compte à créer. Ce nom s\'affiche avec vos commentaires.' }), inp, err,
        h('button', { class: 'btn', type: 'submit' }, 'Continuer'),
        h('button', { class: 'btn sec', type: 'button', style: 'margin-top:8px', onclick: () => close() }, 'Annuler'));
      const scrim = h('div', { class: 'scrim', style: 'z-index:150' }, form);
      const close = openLayer(scrim, { onclose: () => { if (!done) resolve(null); } });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const v = inp.value.trim().replace(/\s+/g, ' ');
        if (v.length === 1) { err.textContent = '2 caractères minimum (ou laissez vide).'; return; }
        state.pseudo = v ? v.slice(0, 30) : newGuest(); store.set('sb_pseudo', state.pseudo); done = true; resolve(state.pseudo); close();
      });
      setTimeout(() => inp.focus(), 40);
    });
  }

  // ------------------------------------------------------------ commentaires (feuille Instagram)
  function openComments(p, card, focus) {
    const wide = !!p.media;
    const list = h('div');
    const body = h('div', { class: 'sheet-body' }, list);
    const sum = h('div', { class: 'sheet-sum only-wide' });
    const err = h('div', { class: 'cerr', hidden: true });
    const av = h('button', { class: 'av', type: 'button', 'aria-label': 'Changer de pseudo', title: 'Changer de pseudo' });
    const paintAv = () => { av.textContent = state.pseudo ? state.pseudo[0].toUpperCase() : ''; av.style.background = state.pseudo ? colorOf(state.pseudo) : '#c7c7c7'; if (!state.pseudo) av.replaceChildren(ic('user', 'sm')); };
    paintAv();
    av.onclick = async () => { await askPseudo(); paintAv(); };
    const ta = h('textarea', { rows: '1', maxlength: '500', placeholder: 'Ajouter un commentaire...', 'aria-label': 'Commentaire' });
    const hp = h('input', { class: 'hp', type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
    const send = h('button', { class: 'post-btn', type: 'submit', disabled: true }, 'Publier');
    const foot = h('form', { class: 'sheet-foot', novalidate: true }, av, ta, hp, send);
    ta.addEventListener('input', () => { send.disabled = !ta.value.trim(); ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 96) + 'px'; err.hidden = true; });
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); foot.requestSubmit(); } });

    const closeBtn = h('button', { class: 'ibtn close', 'aria-label': 'Fermer', onclick: () => close() }, ic('x'));
    const title = h('span', { text: 'Commentaires' });
    const col = h('div', { class: 'col' },
      h('div', { class: 'sheet-grab' }),
      h('div', { class: 'sheet-head' }, title, closeBtn),
      body, sum, err, foot);
    const sheet = h('div', { class: 'sheet' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Commentaires' });
    if (wide) {
      const m = p.media;
      const side = h('div', { class: 'side-media' }, m.type === 'photo'
        ? h('img', { src: m.url, alt: '' })
        : h('video', { src: m.url, controls: true, playsinline: true, preload: 'metadata', poster: m.thumb || false }));
      sheet.append(side);
    }
    sheet.append(col);
    const scrim = h('div', { class: 'scrim bottom' }, sheet);
    const close = openLayer(scrim, { onclose: () => { p._subs.delete(paint); const v = sheet.querySelector('video'); if (v) v.pause(); } });

    // resume (PC) : actions + J'aime + date
    const like = h('button', { class: 'abtn', 'aria-label': "J'aime", onclick: () => doLike(p) }, ic('heart'));
    const sv = h('button', { class: 'abtn', 'aria-label': 'Enregistrer', onclick: () => doSave(p) }, ic('bookmark'));
    const lk = h('div', { class: 'likes' });
    sum.append(h('div', { class: 'row-actions' }, like, h('button', { class: 'abtn', 'aria-label': 'Partager', onclick: () => openShare(p) }, ic('send')), h('span', { class: 'sp' }), sv), lk, h('span', { class: 'when-long', style: 'padding-left:0', text: agoLong(p.created_at) }));
    function paint() {
      like.classList.toggle('liked', !!p.liked); sv.classList.toggle('saved', state.saved.has(p.id));
      lk.textContent = p.likes > 0 ? `${fmt(p.likes)} J'aime` : 'Soyez le premier à aimer';
      title.textContent = p.comments > 0 ? `Commentaires (${fmt(p.comments)})` : 'Commentaires';
    }
    paint(); p._subs.add(paint);

    // legende en tete
    if (p.body) list.append(h('div', { class: 'cm' }, h('div', { class: 'av ig' }, h('img', { src: '/icon-96.png', alt: '' })),
      h('div', { class: 'tx' }, h('div', { class: 'line' }, h('b', { text: 'SpaceBot' }), linkify(p.body)), h('div', { class: 'meta' }, agoShort(p.created_at)))));
    const items = h('div'); list.append(items);
    const more = h('button', { class: 'loadmore', 'aria-label': 'Charger plus de commentaires', hidden: true }, ic('plus-sm', 'sm'));
    items.before(more);
    let first = 0;
    const addItem = (c, top) => { const el = cmEl(c, p, items); top ? items.prepend(el) : items.append(el); };
    async function load(before) {
      try {
        const d = await api(`/api/posts/${p.id}/comments?limit=15` + (before ? '&before=' + before : ''));
        if (before) d.comments.slice().reverse().forEach((c) => addItem(c, true)); else d.comments.forEach((c) => addItem(c));
        if (d.comments.length) first = d.comments[0].id;
        more.hidden = !d.has_more;
        if (!before && !d.comments.length && !p.body) items.append(h('div', { class: 'nocm' }, h('b', { text: 'Aucun commentaire' }), 'Lancez la conversation.'));
        if (!before) body.scrollTop = body.scrollHeight;
      } catch (e) { items.append(h('div', { class: 'err', text: e.message })); }
    }
    more.onclick = () => load(first);
    load(0);

    foot.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = ta.value.trim(); if (!text) return;
      if (!state.pseudo) { state.pseudo = newGuest(); store.set('sb_pseudo', state.pseudo); paintAv(); }
      send.disabled = true; err.hidden = true;
      try {
        const d = await api(`/api/posts/${p.id}/comments`, { method: 'POST', body: { author: state.pseudo, body: text, website: hp.value } });
        if (d.comment) {
          const empty = items.querySelector('.nocm'); if (empty) empty.remove();
          addItem(d.comment); p.comments += 1; notify(p);
          body.scrollTop = body.scrollHeight;
        }
        ta.value = ''; ta.style.height = 'auto';
      } catch (e) { err.textContent = e.message; err.hidden = false; send.disabled = false; }
    });
    if (focus) setTimeout(() => ta.focus({ preventScroll: true }), 120);
  }

  function cmEl(c, p, items) {
    const el = h('div', { class: 'cm' },
      h('div', { class: 'av', style: 'background:' + colorOf(c.author), text: c.author.slice(0, 1).toUpperCase() }),
      h('div', { class: 'tx' }, h('div', { class: 'line' }, h('b', { text: c.author }), c.body),
        h('div', { class: 'meta' }, agoShort(c.created_at),
          state.admin ? h('button', { onclick: async () => {
            if (!confirm('Supprimer ce commentaire ?')) return;
            try { await api('/api/admin/comments/' + c.id, { method: 'DELETE' }); el.remove(); p.comments = Math.max(0, p.comments - 1); notify(p); } catch (e) { toast(e.message, true); }
          } }, 'Supprimer') : null)));
    return el;
  }

  // ------------------------------------------------------------ partage (feuille Instagram)
  const shareUrl = (p) => location.origin + '/p/' + p.id;
  async function countShare(p) { try { const d = await api(`/api/posts/${p.id}/share`, { method: 'POST' }); p.shares = d.shares; } catch { /* ignore */ } }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch {
      const x = h('textarea', { style: 'position:fixed;opacity:0' }); x.value = t; document.body.append(x); x.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch { /* ignore */ } x.remove(); return ok;
    }
  }
  function openShare(p) {
    const url = shareUrl(p), text = (p.body || 'Publication SpaceBot').slice(0, 120), e = encodeURIComponent;
    const item = (cls, icon, label, o) => (o.href
      ? h('a', { href: o.href, target: '_blank', rel: 'noopener noreferrer', onclick: () => { countShare(p); close(); } }, h('span', { class: 'c ' + cls }, ic(icon)), label)
      : h('button', { onclick: o.fn }, h('span', { class: 'c ' + cls }, ic(icon)), label));
    const row = h('div', { class: 'share-row' },
      item('wa', 'whatsapp', 'WhatsApp', { href: `https://wa.me/?text=${e(text + ' ' + url)}` }),
      item('fb', 'facebook', 'Facebook', { href: `https://www.facebook.com/sharer/sharer.php?u=${e(url)}` }),
      item('tg', 'send', 'Telegram', { href: `https://t.me/share/url?url=${e(url)}&text=${e(text)}` }),
      item('', 'copy', 'Copier le lien', { fn: async () => { const ok = await copyText(url); toast(ok ? 'Lien copié' : url); countShare(p); close(); } }));
    if (navigator.share) row.append(item('', 'more', 'Plus', { fn: () => { navigator.share({ title: 'SpaceBot', text, url }).then(() => countShare(p)).catch(() => {}); close(); } }));
    const sheet = h('div', { class: 'sheet short', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Partager' },
      h('div', { class: 'sheet-grab' }),
      h('div', { class: 'sheet-head' }, 'Partager', h('button', { class: 'ibtn close', 'aria-label': 'Fermer', onclick: () => close() }, ic('x'))),
      h('div', { class: 'sheet-body' }, row, h('div', { class: 'share-link', text: url })));
    const close = openLayer(h('div', { class: 'scrim bottom' }, sheet));
  }

  // ------------------------------------------------------------ menu "..." d'une publication
  function openPostMenu(p, card) {
    const btn = (label, fn, cls) => h('button', { class: cls || '', onclick: () => { close(); fn && fn(); } }, label);
    const items = [];
    if (state.admin) {
      items.push(btn('Modifier', () => openEdit(p), 'bold'));
      items.push(btn('Supprimer', async () => {
        if (!confirm('Supprimer définitivement cette publication ?')) return;
        try { await api('/api/admin/posts/' + p.id, { method: 'DELETE' }); card.remove(); toast('Publication supprimée'); } catch (e) { toast(e.message, true); }
      }, 'red'));
      items.push(btn(p.pinned ? 'Désépingler' : 'Épingler au début', async () => {
        try { await api('/api/admin/posts/' + p.id, { method: 'PATCH', body: { pinned: !p.pinned } }); toast(p.pinned ? 'Désépinglée' : 'Épinglée'); route(); } catch (e) { toast(e.message, true); }
      }, 'bold'));
    }
    items.push(btn('Partager', () => openShare(p)));
    items.push(btn('Copier le lien', async () => { const ok = await copyText(shareUrl(p)); toast(ok ? 'Lien copié' : shareUrl(p)); }));
    items.push(btn('Annuler'));
    const dlg = h('div', { class: 'dlg dlg-list', role: 'dialog', 'aria-modal': 'true', style: 'width:min(400px,100%)' }, items);
    const close = openLayer(h('div', { class: 'scrim' }, dlg));
  }


  // ------------------------------------------------------------ admin : type de publication + miniature
  function catPicker(initCat, initTitle, onPick) {
    let cat = initCat || 'info';
    const title = h('input', { class: 'field', type: 'text', maxlength: '60', 'aria-label': 'Nom ou titre' });
    title.value = initTitle || '';
    const hint = h('div', { class: 'hint', text: 'Même nom = même application : les anciennes publications deviennent des mises à jour.' });
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Type de publication' });
    const defs = [['info', 'Publication', 'image'], ['apk', 'APK', 'download'], ['tuto', 'Vidéo tuto', 'tuto']];
    const btns = defs.map(([k, l, i]) => { const b = h('button', { type: 'button', role: 'radio' }, ic(i, 'sm'), h('span', { text: l })); b.dataset.k = k; b.onclick = () => set(k); seg.append(b); return b; });
    function set(k) {
      cat = k;
      btns.forEach((b) => { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
      title.hidden = k === 'info'; hint.hidden = k !== 'apk';
      title.placeholder = k === 'apk' ? "Nom de l'application (ex. AFree)" : 'Titre du tutoriel (facultatif)';
      if (onPick) onPick(k);
    }
    set(cat);
    return { el: h('div', { class: 'cat' }, seg, title, hint), get cat() { return cat; }, get title() { return cat === 'info' ? '' : title.value.trim(); } };
  }

  // image de couverture d'une video : on capture une image de la video, ou l'admin en envoie une (le clic ouvre directement le choix du fichier)
  function coverBox(initialUrl) {
    let file = null, blobUrl = '', chosen = false;
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true });
    const img = h('img', { alt: '' });
    const lbl = h('span', { class: 'cv-l' });
    const box = h('button', { type: 'button', class: 'cover', 'aria-label': 'Choisir la miniature de la vidéo', onclick: () => input.click() }, img, lbl, h('span', { class: 'cv-i' }, ic('image', 'sm')));
    const wrap = h('div', { class: 'cover-wrap' }, h('div', { class: 'cv-t', text: 'Miniature de la vidéo' }), box, input, h('div', { class: 'hint', text: "Touchez la miniature pour envoyer votre propre image (JPG, PNG ou WebP, 5 Mo max). Sinon, une image de la vidéo est utilisée." }));
    const paint = (u) => { img.hidden = !u; if (u) img.src = u; box.classList.toggle('empty', !u); lbl.textContent = u ? 'Changer la miniature' : 'Ajouter une miniature'; };
    const keep = (f) => { if (blobUrl) URL.revokeObjectURL(blobUrl); file = f; blobUrl = f ? URL.createObjectURL(f) : ''; paint(blobUrl || initialUrl || ''); };
    input.addEventListener('change', () => {
      const f = input.files[0]; input.value = '';
      if (!f) return;
      if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast('Image JPG, PNG ou WebP uniquement.', true);
      if (f.size > 5 * 1048576) return toast('Miniature trop lourde (5 Mo maximum).', true);
      chosen = true; keep(f);
    });
    paint(initialUrl || '');
    return {
      el: wrap, get file() { return file; },
      auto(f) { if (!chosen) keep(f); },
      reset() { chosen = false; keep(null); },
      destroy() { if (blobUrl) URL.revokeObjectURL(blobUrl); },
    };
  }

  function captureFrame(videoFile) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(videoFile);
      const v = document.createElement('video');
      let done = false;
      const end = (f) => { if (done) return; done = true; URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); resolve(f); };
      const timer = setTimeout(() => end(null), 8000);
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      v.addEventListener('error', () => { clearTimeout(timer); end(null); });
      v.addEventListener('loadedmetadata', () => { try { v.currentTime = Math.min(1, (v.duration || 2) * 0.1); } catch { end(null); } });
      v.addEventListener('seeked', () => {
        try {
          const w = v.videoWidth, hh = v.videoHeight;
          if (!w || !hh) throw new Error('vide');
          const k = Math.min(1, 960 / w), c = document.createElement('canvas');
          c.width = Math.round(w * k); c.height = Math.round(hh * k);
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          c.toBlob((b) => { clearTimeout(timer); end(b ? new File([b], 'miniature.jpg', { type: 'image/jpeg' }) : null); }, 'image/jpeg', 0.85);
        } catch { clearTimeout(timer); end(null); }
      });
    });
  }

  // ------------------------------------------------------------ admin : connexion / deconnexion / creation
  function openLogin() {
    if (state.admin) return toast('Déjà connecté');
    const pw = h('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: 'Mot de passe administrateur', 'aria-label': 'Mot de passe' });
    const err = h('div', { class: 'err', style: 'min-height:18px;text-align:center;margin-bottom:6px' });
    const btn = h('button', { class: 'btn', type: 'submit' }, ic('lock', 'sm'), 'Connexion');
    const form = h('form', { class: 'dlg pad', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Connexion administrateur' },
      h('div', { style: 'text-align:center;margin-bottom:10px' }, h('img', { src: '/icon-96.png', width: '56', height: '56', alt: '' })),
      h('h3', { text: 'Espace administrateur' }), h('p', { class: 's', text: 'Réservé à la publication de contenus.' }), pw, err, btn,
      h('button', { class: 'btn sec', type: 'button', style: 'margin-top:8px', onclick: () => close() }, 'Annuler'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = ''; btn.disabled = true;
      try {
        const d = await api('/api/admin/login', { method: 'POST', body: { password: pw.value } });
        state.token = d.token; state.admin = true; store.set('sb_admin', d.token);
        close(); toast('Connecté'); renderTop(); route();
      } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
    });
    const close = openLayer(h('div', { class: 'scrim' }, form));
    setTimeout(() => pw.focus(), 40);
  }
  function adminOut(expired) {
    state.token = ''; state.admin = false; store.del('sb_admin');
    toast(expired ? 'Session expirée. Reconnectez-vous.' : 'Déconnecté', !!expired);
    renderTop(); route();
  }


  // ------------------------------------------------------------ admin : modifier une publication
  function openEdit(p) {
    if (!state.admin) return;
    let pin = !!p.pinned, busy = false;
    const cap = h('textarea', { class: 'field', maxlength: '4000', 'aria-label': 'Légende' });
    cap.value = p.body || '';
    const lurl = h('input', { class: 'field', type: 'url', inputmode: 'url', placeholder: 'Lien du bouton (https://...)', 'aria-label': 'Lien' });
    lurl.value = p.link_url || '';
    const llbl = h('input', { class: 'field', type: 'text', maxlength: '60', placeholder: 'Texte du bouton', 'aria-label': 'Texte du bouton' });
    llbl.value = p.link_label || '';
    const pick = catPicker(p.category, p.title, (k) => { if (k === 'apk' && !llbl.value) llbl.value = 'Lien APK'; });
    const isVideo = !!(p.media && p.media.type === 'video');
    const cover = isVideo ? coverBox(p.media.thumb || '') : null;
    const sw = (label, icon, get, set) => {
      const b = h('button', { type: 'button', class: 'sw', role: 'switch', 'aria-checked': String(get()), 'aria-label': label });
      b.onclick = () => { const v = !get(); set(v); b.setAttribute('aria-checked', String(v)); };
      return h('div', { class: 'switch' }, h('span', { class: 't' }, ic(icon, 'sm'), label), b);
    };
    const err = h('div', { class: 'err' });
    const save = h('button', { class: 'post-btn', type: 'submit' }, 'Enregistrer');
    const form = h('form', { class: 'create', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Modifier la publication', novalidate: true },
      h('div', { class: 'create-head' }, h('button', { type: 'button', class: 'ibtn', 'aria-label': 'Fermer', onclick: () => close() }, ic('x')), h('span', { text: 'Modifier la publication' }), save),
      h('div', { class: 'create-body' }, cover && cover.el, pick.el, cap,
        h('div', { class: 'two' }, lurl, llbl),
        sw('Épingler en haut', 'pin', () => pin, (v) => { pin = v; }),
        err, h('div', { class: 'hint', text: p.media ? 'La photo ou la vidéo ne peut pas être changée : supprimez puis republiez.' : '' })));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); if (busy) return; err.textContent = '';
      const fields = { body: cap.value.trim(), category: pick.cat, title: pick.title, pinned: pin, link_url: lurl.value.trim(), link_label: lurl.value.trim() ? llbl.value.trim() : '' };
      let body = fields;
      if (cover && cover.file) {
        body = new FormData();
        for (const [k, v] of Object.entries(fields)) body.append(k, typeof v === 'boolean' ? (v ? '1' : '0') : v);
        body.append('cover', cover.file, cover.file.name);
      }
      busy = true; save.disabled = true;
      try {
        const d = await api('/api/admin/posts/' + p.id, { method: 'PATCH', body });
        state.posts.set(d.post.id, d.post);
        close(); toast('Publication modifiée'); route();
      } catch (e) {
        err.textContent = e.message;
      } finally { busy = false; save.disabled = false; }
    });
    const close = openLayer(h('div', { class: 'scrim sheetish' }, form), { onclose: () => cover && cover.destroy() });
    setTimeout(() => cap.focus(), 40);
  }

  function openCreate() {
    if (!state.admin) return;
    let file = null, previewUrl = '', pin = false, busy = false, capGen = 0;
    const lim = state.cfg.max_video_mb || 20;
    const fileIn = h('input', { type: 'file', accept: 'image/*,video/*', hidden: true });
    const drop = h('div', { class: 'drop', role: 'button', tabindex: '0', onclick: () => fileIn.click(), onkeydown: (e) => { if (e.key === 'Enter') fileIn.click(); } },
      h('div', {}, ic('image'), h('div', { style: 'font-weight:600;font-size:16px', text: 'Ajouter une photo ou une vidéo' }), h('small', { text: `Photo jusqu'à 10 Mo, vidéo jusqu'à ${lim} Mo` }),
        h('span', { class: 'btn', style: 'margin-top:12px' }, 'Choisir un fichier')));
    const prev = h('div', { class: 'preview', hidden: true });
    const cap = h('textarea', { class: 'field', maxlength: '4000', placeholder: 'Écrivez une légende... (les liens https:// et les #hashtags sont cliquables)', 'aria-label': 'Légende' });
    const lurl = h('input', { class: 'field', type: 'url', inputmode: 'url', placeholder: 'Lien du bouton (https://...)', 'aria-label': 'Lien' });
    const llbl = h('input', { class: 'field', type: 'text', maxlength: '60', placeholder: 'Texte du bouton', 'aria-label': 'Texte du bouton' });
    const pick = catPicker('info', '', (k) => { if (k === 'apk' && !llbl.value) llbl.value = 'Lien APK'; });
    const cover = coverBox('');
    cover.el.hidden = true;
    const sw = (label, icon, get, set) => {
      const b = h('button', { type: 'button', class: 'sw', role: 'switch', 'aria-checked': 'false', 'aria-label': label });
      b.onclick = () => { const v = !get(); set(v); b.setAttribute('aria-checked', String(v)); };
      return h('div', { class: 'switch' }, h('span', { class: 't' }, ic(icon, 'sm'), label), b);
    };
    const err = h('div', { class: 'err' });
    const prog = h('div', { class: 'prog', hidden: true }, h('i'));
    const share = h('button', { class: 'post-btn', type: 'submit' }, 'Partager');
    const close0 = () => close();

    function setFile(f) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      file = null; previewUrl = ''; clear(prev); prev.hidden = true; drop.hidden = false; err.textContent = '';
      capGen++; cover.reset(); cover.el.hidden = true;
      if (!f) return;
      if (f.type.startsWith('video/') && f.size > lim * 1048576) { err.textContent = `Vidéo trop lourde (${sizeMb(f.size)}). Maximum ${lim} Mo (limite Telegram).`; return; }
      if (f.type.startsWith('image/') && f.size > 10 * 1048576) { err.textContent = `Photo trop lourde (${sizeMb(f.size)}). Maximum 10 Mo.`; return; }
      file = f; previewUrl = URL.createObjectURL(f);
      prev.append(f.type.startsWith('video/') ? h('video', { src: previewUrl, controls: true, muted: true, playsinline: true }) : h('img', { src: previewUrl, alt: '' }),
        h('button', { type: 'button', 'aria-label': 'Retirer', onclick: () => { setFile(null); fileIn.value = ''; } }, ic('x', 'sm')));
      prev.hidden = false; drop.hidden = true;
      if (f.type.startsWith('video/')) {
        cover.el.hidden = false;
        const g = capGen;
        captureFrame(f).then((img) => { if (img && g === capGen) cover.auto(img); });
      }
    }
    fileIn.addEventListener('change', () => setFile(fileIn.files[0] || null));

    const form = h('form', { class: 'create', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Créer une publication', novalidate: true },
      h('div', { class: 'create-head' }, h('button', { type: 'button', class: 'ibtn', 'aria-label': 'Fermer', onclick: close0 }, ic('x')), h('span', { text: 'Nouvelle publication' }), share),
      h('div', { class: 'create-body' }, drop, prev, fileIn, cover.el, pick.el, cap,
        h('div', { class: 'two' }, lurl, llbl),
        sw('Épingler en haut', 'pin', () => pin, (v) => { pin = v; }),
        prog, err, h('div', { class: 'hint', text: 'Photos et vidéos sont stockées par le bot Telegram.' })));
    form.addEventListener('submit', (ev) => {
      ev.preventDefault(); if (busy) return; err.textContent = '';
      const text = cap.value.trim();
      if (!text && !file) { err.textContent = 'Ajoutez une photo, une vidéo ou une légende.'; return; }
      const fd = new FormData();
      fd.append('body', text); fd.append('category', pick.cat); fd.append('title', pick.title); fd.append('pinned', pin ? '1' : '0');
      if (lurl.value.trim()) { fd.append('link_url', lurl.value.trim()); fd.append('link_label', llbl.value.trim()); }
      if (file) fd.append('file', file, file.name);
      if (file && file.type.startsWith('video/') && cover.file) fd.append('cover', cover.file, cover.file.name);
      busy = true; share.disabled = true; prog.hidden = !file; prog.firstChild.style.width = '0';
      const x = new XMLHttpRequest();
      x.open('POST', '/api/admin/posts');
      x.setRequestHeader('Authorization', 'Bearer ' + state.token);
      x.upload.onprogress = (e) => { if (e.lengthComputable) prog.firstChild.style.width = Math.round((e.loaded / e.total) * 100) + '%'; };
      const fail = (m) => { busy = false; share.disabled = false; prog.hidden = true; err.textContent = m; };
      x.onerror = () => fail('Pas de connexion.');
      x.onload = () => {
        let d = {}; try { d = JSON.parse(x.responseText); } catch { /* ignore */ }
        if (x.status === 401) { close(); return adminOut(true); }
        if (x.status >= 300) return fail(d.error || 'Erreur ' + x.status);
        close(); toast('Publication partagée'); if (parseRoute().key !== 'home') go('#/'); else route();
      };
      x.send(fd);
    });
    const close = openLayer(h('div', { class: 'scrim sheetish' }, form), { onclose: () => { if (previewUrl) URL.revokeObjectURL(previewUrl); cover.destroy(); } });
  }

  // ------------------------------------------------------------ demarrage
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const upd = () => {
      const kb = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb', (kb > 120 ? kb : 0) + 'px');
    };
    vv.addEventListener('resize', upd); vv.addEventListener('scroll', upd); upd();
  }

  async function init() {
    const m = /^\/p\/(\d+)/.exec(location.pathname);
    if (m) history.replaceState(null, '', '/#/post/' + m[1]);
    window.addEventListener('hashchange', route);
    const [cfg, me] = await Promise.allSettled([api('/api/config'), state.token ? api('/api/admin/me') : Promise.resolve({ admin: false })]);
    if (cfg.status === 'fulfilled') state.cfg = cfg.value;
    state.admin = me.status === 'fulfilled' && !!me.value.admin;
    if (!state.admin && state.token && me.status === 'fulfilled') { state.token = ''; store.del('sb_admin'); }
    renderTop();
    route();
    initPush();
  }
  init();
})();
