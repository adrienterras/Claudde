// Le tableau de bord de l'administrateur : ce qui vient d'ailleurs que de la base (mises en ligne sur
// GitHub, audience sur Umami, mode du paiement Stripe), mis en forme pour tableau-de-bord.js. Fonctions
// pures (testées par tests/commande.spec.js) ; les appels réseau sont dans tableau-de-bord/index.ts.

export const GITHUB_REPO = 'adrienterras/Claudde';
export const GITHUB_BRANCH = 'claude/children-drawings-art-app-kr5f77';
export const UMAMI_API = 'https://api.umami.is/v1';
export const UMAMI_SITE = '8428c303-3200-487c-b30c-964e4f569442'; // (identifiant public du site, comme dans config.js)

// le paiement : vrais paiements (live), essais (test), ou pas de clé
export function stripeMode(key) {
  const k = String(key || '');
  if (/^(sk|rk)_live_/.test(k)) return 'live';
  if (/^(sk|rk)_test_/.test(k)) return 'test';
  return null;
}

// le détail d'une mise en ligne : le message du commit, sans son titre ni les lignes de signature
// (Co-Authored-By, Claude-Session…), 1 500 caractères au plus
export function deployDetail(message) {
  const lines = String(message || '').replace(/\r/g, '').split('\n').slice(1)
    .filter((l) => !/^[A-Za-z-]+: /.test(l.trim()) || /^- /.test(l.trim()));
  // (les lignes coupées à la main dans le message sont recollées : un paragraphe, ou un point « - », par ligne)
  const out = [];
  let blank = true;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { blank = true; continue; }
    if (blank || /^- /.test(l) || !out.length) out.push(l); else out[out.length - 1] += ` ${l}`;
    blank = false;
  }
  return out.join('\n').slice(0, 1500);
}
// les mises en ligne : la réponse de l'API GitHub (runs d'un workflow) → [{ n, title, full, detail, status, at }]
export function deploysOf(json, limit = 5) {
  const runs = (json && Array.isArray(json.workflow_runs)) ? json.workflow_runs : [];
  return runs.slice(0, limit).map((r) => ({
    n: Number(r.run_number) || null,
    title: String(r.display_title || '').split('\n')[0].slice(0, 90),
    full: String((r.head_commit && r.head_commit.message) || r.display_title || '').split('\n')[0].slice(0, 200),
    detail: deployDetail(r.head_commit && r.head_commit.message),
    status: r.status === 'completed' ? String(r.conclusion || 'failure') : String(r.status || 'queued'),
    at: r.updated_at || r.run_started_at || r.created_at || null,
    sha: typeof r.head_sha === 'string' ? r.head_sha : null,
    // (le dernier état publié avant elle : la tête de la mise en ligne réussie précédente)
    base: baseOf(runs, runs.indexOf(r)),
  }));
}
function baseOf(runs, i) {
  const head = runs[i] && runs[i].head_sha;
  for (let j = i + 1; j < runs.length; j++) {
    const r = runs[j];
    if (r && r.status === 'completed' && r.conclusion === 'success' && r.head_sha && r.head_sha !== head) return r.head_sha;
  }
  return null;
}
// les enregistrements d'une mise en ligne : la comparaison GitHub (base...tête) → [{ title, detail }], du plus
// récent au plus ancien, 20 au plus
export function commitsOf(json, limit = 20) {
  const list = (json && Array.isArray(json.commits)) ? json.commits : [];
  return list.slice(-limit).reverse().map((c) => {
    const msg = String((c && c.commit && c.commit.message) || '');
    return { title: msg.split('\n')[0].slice(0, 200), detail: deployDetail(msg) };
  }).filter((c) => c.title);
}
// la comparaison GitHub (base...tête) d'une mise en ligne. La clé de lecture n'a souvent que la permission
// « Actions » : refusée (403/404), la comparaison est refaite sans clé (le dépôt est public).
export async function githubCompare(base, head, headers, fetchFn = fetch) {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/compare/${base}...${head}`;
  const get = async (h) => {
    const r = await fetchFn(url, { headers: h, signal: AbortSignal.timeout(8000) });
    if (!r.ok) { const e = new Error(`api.github.com : ${r.status}`); e.status = r.status; throw e; }
    return r.json();
  };
  try { return await get(headers); } catch (e) {
    if (!headers.Authorization || (e.status !== 401 && e.status !== 403 && e.status !== 404)) throw e;
    const anon = Object.assign({}, headers); delete anon.Authorization;
    return get(anon);
  }
}
// chaque mise en ligne avec tous ses enregistrements (compare : (base, tête) → la réponse de GitHub) ; sans
// base ou en cas d'erreur, son seul dernier enregistrement
export async function withCommits(list, compare) {
  return Promise.all((list || []).map(async (d) => {
    const own = [{ title: d.full || d.title, detail: d.detail }];
    if (!d.base || !d.sha) return Object.assign({}, d, { commits: own });
    try {
      const c = commitsOf(await compare(d.base, d.sha));
      return Object.assign({}, d, { commits: c.length ? c : own });
    } catch (e) { return Object.assign({}, d, { commits: own }); }
  }));
}

// les mises en ligne montrées : toutes celles du jour (heure de Paris), et au moins les « min » dernières
// (la liste, de la plus récente à la plus ancienne)
export function deploysToday(list, now = new Date(), min = 5) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = fmt.format(now);
  return (list || []).filter((d, i) => i < min || (d && d.at && !Number.isNaN(Date.parse(d.at)) && fmt.format(new Date(d.at)) === today));
}

// les 30 jours du tableau (à l'heure de Paris), du plus ancien à aujourd'hui : « 2026-11-27 »
export function lastDays(now = new Date(), n = 30) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(fmt.format(new Date(now.getTime() - i * 864e5)));
  return [...new Set(out)];
}
// une valeur Umami : un nombre, ou { value } selon la version de l'API
const val = (x) => Number(x && typeof x === 'object' ? x.value : x) || 0;
// un classement Umami ([{ x, y }]) → [{ x, n }], 6 au plus
export const rankOf = (rows) => (Array.isArray(rows) ? rows : []).slice(0, 6).map((r) => ({ x: String(r.x == null ? '' : r.x).slice(0, 120), n: val(r.y) }));

// l'audience : les réponses de l'API Umami → { d7, d30, byDay, pages, sources, pays }
export function audienceOf({ stats7, stats30, series, pages, sources, pays }, days) {
  const perDay = new Map();
  const visits = (series && (series.sessions || series.visitors)) || [];
  for (const p of visits) perDay.set(String(p.x || '').slice(0, 10), val(p.y));
  return {
    d7: { visitors: val(stats7 && stats7.visitors), pageviews: val(stats7 && stats7.pageviews) },
    d30: { visitors: val(stats30 && stats30.visitors), pageviews: val(stats30 && stats30.pageviews) },
    byDay: days.map((d) => ({ d, visitors: perDay.get(d) || 0 })),
    pages: rankOf(pages), sources: rankOf(sources), pays: rankOf(pays),
  };
}
