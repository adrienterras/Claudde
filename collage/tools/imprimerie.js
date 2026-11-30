#!/usr/bin/env node
/*
 * L'imprimerie : fait les fichiers HD (JPEG, PNG, PDF à 300 dpi) d'une commande « Fichier HD » et les range
 * avec elle (bucket privé « fichiers-hd », <commande>/<n° de l'article>.<format>). Lancé par la tâche
 * GitHub « Fichier HD » (.github/workflows/fichier-hd.yml), elle-même lancée au paiement par le serveur
 * (supabase/functions/_shared/imprimerie.js).
 *
 * L'atelier (ce dossier, servi par tests/serve.js) s'ouvre dans Chromium sans écran (?imprimerie=1) ; il
 * relit l'œuvre commandée et fait chaque fichier (window.AtelierImprimerie, voir js/app.js), téléchargé ici.
 * Les demandes de la page au serveur Supabase passent par cet outil, qui y met la clé serveur : la clé ne
 * va jamais dans la page. Enfin la fonction « fichier-hd » est prévenue : elle constate que tout est là et
 * écrit au client.
 *
 *   COMMANDE=<id> SUPABASE_ACCESS_TOKEN=<jeton> node tools/imprimerie.js
 *   (SUPABASE_ACCESS_TOKEN sert à lire la clé serveur du projet ; ou directement SUPABASE_SERVICE_KEY)
 *   FORCER=1 : refait les fichiers déjà là
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const FORMATS = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
const BUCKET = 'fichiers-hd';
const PORT = Number(process.env.PORT || 8797);
const id = String(process.env.COMMANDE || '').trim();
const say = (m) => console.log(m);
const summary = (m) => { try { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${m}\n`); } catch (e) { /* ignoré */ } };

const cfg = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
// (SUPABASE_URL_ESSAI : un faux serveur local, pour essayer l'outil sans le vrai projet)
const SUPA = process.env.SUPABASE_URL_ESSAI || (/supabaseUrl: '(https:\/\/[a-z0-9]+\.supabase\.co)'/.exec(cfg) || [])[1];
const ANON = (/supabaseAnonKey: '([^']+)'/.exec(cfg) || [])[1];
const REF = ((SUPA && /https:\/\/([a-z0-9]+)\.supabase\.co/.exec(SUPA)) || [])[1];

let KEY = '';
const headers = (extra) => Object.assign({ apikey: KEY }, KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}, extra || {});

async function serviceKey() {
  if (process.env.SUPABASE_SERVICE_KEY) return process.env.SUPABASE_SERVICE_KEY;
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('ni SUPABASE_SERVICE_KEY ni SUPABASE_ACCESS_TOKEN');
  // (les clés en clair d'abord ; un jeton qui n'a pas ce droit lit au moins l'ancienne clé service_role)
  let keys = null, status = 0;
  for (const q of ['?reveal=true', '']) {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys${q}`, { headers: { Authorization: `Bearer ${token}` } });
    status = r.status;
    if (r.ok) { keys = await r.json(); break; }
  }
  const ok = (x) => x && typeof x.api_key === 'string' && x.api_key.length > 20 && !/[*•]/.test(x.api_key);
  const k = (keys || []).find((x) => x.type === 'secret' && ok(x)) || (keys || []).find((x) => x.name === 'service_role' && ok(x));
  if (!k) throw new Error(`clé serveur illisible avec SUPABASE_ACCESS_TOKEN (${status}) : ajoutez la clé secrète du projet (Supabase → Project Settings → API Keys) dans les secrets de l'environnement « production » de GitHub, sous le nom SUPABASE_SERVICE_KEY`);
  return k.api_key;
}
async function rest(method, p, body) {
  const r = await fetch(`${SUPA}/rest/v1/${p}`, { method, headers: headers({ 'Content-Type': 'application/json', Prefer: 'return=representation' }), body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`base de données (${r.status}) : ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
async function listFiles() {
  const r = await fetch(`${SUPA}/storage/v1/object/list/${BUCKET}`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefix: `${id}/`, limit: 200, offset: 0 }) });
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
  return new Set(((await r.json()) || []).filter((f) => f && f.id).map((f) => f.name));
}
async function upload(name, file, type) {
  const r = await fetch(`${SUPA}/storage/v1/object/${BUCKET}/${id}/${name}`, { method: 'POST', headers: headers({ 'Content-Type': type, 'x-upsert': 'true', 'Cache-Control': '3600' }), body: fs.readFileSync(file) });
  if (!r.ok) throw new Error(`envoi de ${name} refusé (${r.status}) : ${(await r.text()).slice(0, 200)}`);
}
function serve() {
  const child = spawn(process.execPath, [path.join(ROOT, 'tests', 'serve.js'), String(PORT)], { stdio: 'ignore' });
  return { child, ready: (async () => { for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://localhost:${PORT}/index.html`)).ok) return; } catch (e) { /* pas encore */ } await new Promise((r) => setTimeout(r, 200)); } throw new Error('serveur local muet'); })() };
}

async function main() {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) throw new Error('identifiant de commande invalide');
  if (!SUPA || !ANON) throw new Error('projet Supabase introuvable dans config.js');
  KEY = await serviceKey();
  if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${KEY}`);
  const [order] = (await rest('GET', `orders?id=eq.${id}&select=id,ref,status,items`)) || [];
  if (!order) throw new Error('commande inconnue');
  if (!['payee', 'en_preparation', 'expediee', 'livree'].includes(order.status)) { say(`${order.ref} : ${order.status}, rien à faire`); return; }
  const have = process.env.FORCER === '1' ? new Set() : await listFiles();
  const todo = (order.items || []).map((it, index) => ({ it, index, formats: Object.keys(FORMATS).filter((f) => !have.has(`${index}.${f}`)) }))
    .filter((x) => x.it && x.it.product === 'hd' && x.it.compId && x.formats.length);
  if (!todo.length) say(`${order.ref} : tous les fichiers sont déjà là`);
  else {
    const srv = serve();
    let browser = null;
    try {
      await srv.ready;
      browser = await chromium.launch();
      // (l'essai local : la règle de sécurité de la page n'ouvre que le vrai serveur Supabase)
      const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 }, locale: 'fr-FR', bypassCSP: !!process.env.SUPABASE_URL_ESSAI });
      // la page : la configuration publique du projet (sans mesure d'audience) ; ses demandes au serveur
      // Supabase, avec la clé serveur ajoutée ici (jamais dans la page)
      await ctx.route('**/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: `window.ATELIER_CONFIG = { supabaseUrl: ${JSON.stringify(SUPA)}, supabaseAnonKey: ${JSON.stringify(ANON)} };` }));
      await ctx.route(`${SUPA}/**`, async (route) => {
        const h = Object.assign({}, route.request().headers());
        delete h.authorization; delete h.apikey;
        const response = await route.fetch({ headers: Object.assign(h, headers(), { 'user-agent': 'atelier-gribouille-imprimerie' }) });
        await route.fulfill({ response });
      });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => say(`(page) ${e.message}`));
      const downloads = [];
      page.on('download', (d) => downloads.push(d));
      await page.goto(`http://localhost:${PORT}/index.html?imprimerie=1`);
      await page.waitForFunction(() => window.AtelierImprimerie && window.Account && window.Account.enabled, null, { timeout: 60000 });
      for (const { it, index, formats } of todo) {
        downloads.length = 0;
        const t0 = Date.now();
        const made = await page.evaluate(([c, item, f, ref]) => window.AtelierImprimerie(c, item, f, ref), [it.compId, it, formats, order.ref]);
        for (let i = 0; i < 600 && downloads.length < made.length; i++) await new Promise((r) => setTimeout(r, 100));
        if (downloads.length < made.length) throw new Error('fichiers non reçus');
        for (const m of made) {
          if (m.dpi < 290) throw new Error(`${m.format} : ${m.dpi} dpi seulement`);
          const d = downloads.find((x) => x.suggestedFilename() === m.name);
          if (!d) throw new Error(`${m.name} non reçu`);
          await upload(`${index}.${m.format}`, await d.path(), FORMATS[m.format]);
          say(`${order.ref} article ${index + 1} : ${m.format.toUpperCase()} ${m.dpi} dpi, ${(m.size / 1048576).toFixed(1)} Mo`);
          summary(`- ${order.ref}, article ${index + 1} : ${m.format.toUpperCase()}, ${m.dpi} dpi, ${(m.size / 1048576).toFixed(1)} Mo`);
        }
        say(`(article ${index + 1} : ${Math.round((Date.now() - t0) / 1000)} s)`);
      }
    } finally {
      if (browser) await browser.close().catch(() => {});
      srv.child.kill();
    }
  }
  // la fonction « fichier-hd » constate que tout est là et écrit au client (une seule fois)
  const r = await fetch(`${SUPA}/functions/v1/fichier-hd`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: 'pret' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ready) throw new Error(`la fonction fichier-hd ne voit pas les fichiers (${r.status})`);
  say(`${order.ref} : fichier HD prêt, client prévenu`);
}

main().catch(async (e) => {
  console.error(e);
  summary(`Échec : ${(e && e.message) || e}`);
  // (dans le journal du site : le tableau de bord le montre)
  try { if (KEY) await rest('POST', 'site_events', { kind: 'erreur', fn: 'fichier-hd', message: `préparation du fichier HD : ${String((e && e.message) || e).slice(0, 250)}`, ref: null }); } catch (err) { /* ignoré */ }
  process.exit(1);
});
