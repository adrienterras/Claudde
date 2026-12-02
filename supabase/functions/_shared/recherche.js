// La recherche Google (Search Console) dans le tableau de bord : clics, impressions, taux de clic et
// position moyenne sur 28 jours (comparés aux 28 d'avant), par jour, les recherches, les pages et les
// appareils. Lecture seule, par un compte de service Google ajouté à la Search Console avec
// l'autorisation « Restreint » ; sa clé JSON est dans les secrets Supabase (GSC_SERVICE_ACCOUNT),
// jamais ailleurs (voir docs/TABLEAU-DE-BORD.md). Fonctions testées par tests/commande.spec.js.

export const GSC_SITE = 'sc-domain:ateliergribouille.art';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

const b64url = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const enc = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

// la clé du compte de service (le fichier JSON de Google, tel quel) → { email, key } ; null si illisible
export function serviceAccountOf(raw) {
  try {
    const sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!sa || typeof sa.client_email !== 'string' || typeof sa.private_key !== 'string') return null;
    return { email: sa.client_email, key: sa.private_key };
  } catch (e) { return null; }
}

// le jeton d'accès Google (une heure) : une assertion signée par la clé du compte de service (RS256)
export async function googleToken(sa, fetchFn = fetch, now = Date.now()) {
  const pem = sa.key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: sa.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const r = await fetchFn(TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${b64url(sig)}`,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`clé du compte de service refusée par Google (${r.status})`);
  const j = await r.json();
  if (!j || !j.access_token) throw new Error('jeton Google absent');
  return j.access_token;
}

// « 2026-12-02 » : un jour, n jours avant (ou après) une date
export const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
// les 56 jours lus (deux fois 28), le dernier étant la veille
export function periodOf(now = Date.now()) {
  const end = isoDay(now - 864e5), start = isoDay(now - 56 * 864e5);
  return { start, end };
}

// les demandes faites à la Search Console (le corps de chaque requête searchAnalytics/query)
export function queriesOf(now = Date.now()) {
  const { start, end } = periodOf(now);
  const from28 = isoDay(now - 28 * 864e5);
  const base = { endDate: end, dataState: 'all', type: 'web' };
  return {
    byDate: Object.assign({ startDate: start, dimensions: ['date'], rowLimit: 100 }, base),
    queries: Object.assign({ startDate: from28, dimensions: ['query'], rowLimit: 8 }, base),
    pages: Object.assign({ startDate: from28, dimensions: ['page'], rowLimit: 6 }, base),
    devices: Object.assign({ startDate: from28, dimensions: ['device'], rowLimit: 5 }, base),
  };
}

const n = (x) => Number(x) || 0;
// des lignes de la Search Console → { clicks, impressions, ctr, position } (position pondérée par les impressions)
export function totalOf(rows) {
  let clicks = 0, impressions = 0, pos = 0;
  for (const r of rows || []) { clicks += n(r.clicks); impressions += n(r.impressions); pos += n(r.position) * n(r.impressions); }
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: impressions ? pos / impressions : null };
}
const pathOf = (url) => { try { const u = new URL(url); return (u.pathname + u.search) || '/'; } catch (e) { return String(url || ''); } };
const DEVICE = { MOBILE: 'Téléphone', DESKTOP: 'Ordinateur', TABLET: 'Tablette' };
const rowsOf = (j) => (j && Array.isArray(j.rows) ? j.rows : []);

// les réponses de la Search Console → ce que montre le tableau de bord
export function searchOf({ byDate, queries, pages, devices }, now = Date.now()) {
  const { start, end } = periodOf(now);
  const from28 = isoDay(now - 28 * 864e5);
  const perDay = new Map(rowsOf(byDate).map((r) => [String((r.keys || [])[0] || ''), r]));
  const days = [];
  for (let t = Date.parse(`${start}T12:00:00Z`); isoDay(t) <= end; t += 864e5) days.push(isoDay(t));
  const cur = days.filter((d) => d >= from28), prev = days.filter((d) => d < from28);
  const pick = (list) => list.map((d) => perDay.get(d)).filter(Boolean);
  const line = (r, x) => ({ x, clicks: n(r.clicks), impressions: n(r.impressions), position: r.position == null ? null : Math.round(n(r.position) * 10) / 10 });
  return {
    from: from28, to: end,
    d28: totalOf(pick(cur)), prev: totalOf(pick(prev)),
    byDay: cur.map((d) => ({ d, clicks: n(perDay.get(d) && perDay.get(d).clicks), impressions: n(perDay.get(d) && perDay.get(d).impressions) })),
    queries: rowsOf(queries).slice(0, 8).map((r) => line(r, String((r.keys || [])[0] || '').slice(0, 120))),
    pages: rowsOf(pages).slice(0, 6).map((r) => line(r, pathOf((r.keys || [])[0]).slice(0, 120))),
    devices: rowsOf(devices).slice(0, 5).map((r) => line(r, DEVICE[(r.keys || [])[0]] || String((r.keys || [])[0] || ''))),
  };
}

// tout : le jeton, les quatre lectures, la mise en forme. env : (nom) → valeur des secrets
export async function searchConsole(env, fetchFn = fetch, now = Date.now()) {
  const raw = env('GSC_SERVICE_ACCOUNT');
  if (!raw) return { error: 'Recherche Google non branchée : ajoutez le secret GSC_SERVICE_ACCOUNT dans Supabase (voir docs/TABLEAU-DE-BORD.md).' };
  const sa = serviceAccountOf(raw);
  if (!sa) return { error: 'Recherche Google : le secret GSC_SERVICE_ACCOUNT n’est pas une clé JSON de compte de service complète.' };
  const token = await googleToken(sa, fetchFn, now);
  const site = env('GSC_SITE') || GSC_SITE;
  const url = `https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
  const ask = async (body) => {
    const r = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    if (r.status === 403) throw new Error(`accès refusé : ajoutez ${sa.email} dans Search Console → Paramètres → Utilisateurs et autorisations (autorisation « Restreint »)`);
    if (!r.ok) throw new Error(`searchconsole.googleapis.com : ${r.status}`);
    return r.json();
  };
  const q = queriesOf(now);
  const [byDate, queries, pages, devices] = await Promise.all([ask(q.byDate), ask(q.queries), ask(q.pages), ask(q.devices)]);
  return searchOf({ byDate, queries, pages, devices }, now);
}
