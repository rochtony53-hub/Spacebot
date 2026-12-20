// Declare le webhook Telegram (a lancer une fois apres le deploiement).
// Usage : BOT_TOKEN=... WEBHOOK_SECRET=... SITE_URL=https://spacebot.xxx.workers.dev node scripts/set-webhook.mjs
const { BOT_TOKEN, WEBHOOK_SECRET, SITE_URL } = process.env;
if (!BOT_TOKEN || !WEBHOOK_SECRET || !SITE_URL) {
  console.error('Variables requises : BOT_TOKEN, WEBHOOK_SECRET, SITE_URL');
  process.exit(1);
}
const url = SITE_URL.replace(/\/+$/, '') + '/api/telegram/webhook';
const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/setWebhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ url, secret_token: WEBHOOK_SECRET, allowed_updates: ['message'], drop_pending_updates: true }),
});
const d = await r.json();
console.log(d.ok ? `Webhook actif : ${url}` : 'Echec : ' + d.description);
process.exit(d.ok ? 0 : 1);
