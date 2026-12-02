/*
 * Tableau de bord de l'administrateur (tableau-de-bord.html) : l'état du site d'un coup d'œil.
 *
 * - À surveiller : ce qui demande une action (commandes à préparer, erreurs, e-mails non partis,
 *   mise en ligne échouée, paiement encore en mode test).
 * - Ventes : chiffre d'affaires du jour, de 7 et 30 jours, par jour, commandes par statut, à préparer.
 * - Activité : comptes, œuvres, partages, stockage.
 * - Audience : visiteurs et pages vues (Umami), pages, provenance, pays.
 * - Recherche Google (Search Console) : clics, impressions, taux de clic, position ; recherches, pages, appareils.
 * - Santé technique : mises en ligne (GitHub), erreurs des fonctions serveur, e-mails, services.
 *
 * Les chiffres viennent de la fonction serveur « tableau-de-bord », réservée au compte administrateur
 * avec la double authentification (le serveur le vérifie) ; la page ne fait que les afficher.
 * Tout ce qui vient du serveur est échappé (esc) avant d'entrer dans la page.
 */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => new Intl.NumberFormat('fr-FR').format(Number(n) || 0);
const euros = (cents, round) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: round ? 0 : 2, minimumFractionDigits: round ? 0 : 2 }).format((Number(cents) || 0) / 100);
const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');
const dayShort = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
// « il y a 3 h », « hier à 18 h 02 », « 24 nov. à 09 h 10 »
function when(iso) {
  const d = new Date(iso), now = new Date(), min = Math.round((now - d) / 60000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  if (min < 6 * 60) return `il y a ${Math.round(min / 60)} h`;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return `aujourd’hui à ${hm(iso)}`;
  if (d.toDateString() === y.toDateString()) return `hier à ${hm(iso)}`;
  return `${dayShort(iso)} à ${hm(iso)}`;
}
const bytes = (b) => { b = Number(b) || 0; if (b < 1e6) return `${num(Math.round(b / 1e3))} Ko`; if (b < 1e9) return `${(b / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} Mo`; return `${(b / 1e9).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Go`; };
const plural = (n, one, many) => `${num(n)} ${Number(n) > 1 ? many : one}`;
const pill = (kind, text) => `<span class="tb-pill ${kind}">${esc(text)}</span>`;

const STATUS = [
  ['attente_paiement', 'Paiement en attente'], ['payee', 'Payées'], ['en_preparation', 'En préparation'],
  ['expediee', 'Expédiées'], ['livree', 'Livrées'], ['annulee', 'Annulées'],
];
const LIVRAISON = { express: 'Chronopost express', domicile: 'Colissimo, domicile' };
const DEPLOY = { success: ['ok', 'Réussie'], failure: ['bad', 'Échouée'], cancelled: ['info', 'Remplacée'], in_progress: ['run', 'En cours'], queued: ['run', 'En attente'] };
const COUNTRY = { FR: 'France', BE: 'Belgique', CH: 'Suisse', CA: 'Canada', LU: 'Luxembourg', US: 'États-Unis', GB: 'Royaume-Uni', DE: 'Allemagne', ES: 'Espagne', IT: 'Italie', NL: 'Pays-Bas', MA: 'Maroc' };

// barres d'une valeur par jour : une seule série, la valeur et le jour au toucher
function bars(days, key, label, kind) {
  const fmt = kind === 'eur' ? (c) => euros(c, true) : num;
  const vals = days.map((d) => Number(d[key]) || 0), max = Math.max(1, ...vals), n = vals.length;
  const W = 300, H = 90, gap = 2, bw = (W - gap * (n - 1)) / n;
  const rects = vals.map((v, i) => {
    const h = v ? Math.max(3, (v / max) * (H - 4)) : 2;
    return `<rect class="bar${v ? '' : ' zero'}" data-i="${i}" x="${(i * (bw + gap)).toFixed(2)}" y="${(H - h).toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="${Math.min(2, bw / 2).toFixed(2)}"></rect>`;
  }).join('');
  const total = vals.reduce((a, b) => a + b, 0);
  return `<div class="tb-chart" data-vals="${esc(JSON.stringify(vals))}" data-days="${esc(JSON.stringify(days.map((d) => d.d)))}" data-fmt="${kind === 'eur' ? 'eur' : 'n'}">
    <div class="tb-chart-head"><span>${esc(label)}</span><span>max <b>${esc(fmt(max === 1 && !vals.some((v) => v) ? 0 : max))}</b> · total <b>${esc(fmt(total))}</b></span></div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(`${label}, ${n} jours, total ${fmt(total)}`)}">${rects}<line class="base" x1="0" x2="${W}" y1="${H}" y2="${H}"></line></svg>
    <div class="axis"><span>${esc(dayShort(days[0].d))}</span><span>${esc(dayShort(days[n - 1].d))}</span></div>
  </div>`;
}
// barres empilées (deux séries ou plus, une couleur chacune, une légende) : le total par jour, et le
// détail de chaque série au toucher ; series : [[clé, nom, classe de couleur]]
function stacked(days, series, label) {
  const totals = days.map((d) => series.reduce((a, [k]) => a + (Number(d[k]) || 0), 0));
  const max = Math.max(1, ...totals), n = days.length;
  const W = 300, H = 90, gap = 2, bw = (W - gap * (n - 1)) / n;
  const rects = days.map((d, i) => {
    const x = (i * (bw + gap)).toFixed(2);
    if (!totals[i]) return `<rect class="bar zero" data-i="${i}" x="${x}" y="${H - 2}" width="${bw.toFixed(2)}" height="2"></rect>`;
    let y = H;
    // (de bas en haut ; 1 unité d'écart entre deux couches, comme entre deux barres)
    return `<g data-i="${i}">${series.map(([k, , cls], j) => {
      const v = Number(d[k]) || 0; if (!v) return '';
      const h = Math.max(2, (v / max) * (H - 4)) - (j ? 1 : 0);
      y -= h + (j ? 1 : 0);
      return `<rect class="bar ${cls}" x="${x}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}"></rect>`;
    }).join('')}</g>`;
  }).join('');
  const total = totals.reduce((a, b) => a + b, 0);
  const parts = days.map((d) => series.map(([k]) => Number(d[k]) || 0));
  const legend = series.map(([k, name, cls]) => `<span><i class="sw ${cls}"></i>${esc(name)} <b>${num(days.reduce((a, d) => a + (Number(d[k]) || 0), 0))}</b></span>`).join('');
  return `<div class="tb-chart" data-vals="${esc(JSON.stringify(totals))}" data-days="${esc(JSON.stringify(days.map((d) => d.d)))}" data-fmt="n" data-parts="${esc(JSON.stringify(parts))}" data-names="${esc(JSON.stringify(series.map((s) => s[1])))}">
    <div class="tb-chart-head"><span>${esc(label)}</span><span>max <b>${esc(num(totals.some((v) => v) ? max : 0))}</b> · total <b>${esc(num(total))}</b></span></div>
    <div class="tb-legend">${legend}</div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(`${label}, ${n} jours : ${series.map(([k, name]) => `${name} ${days.reduce((a, d) => a + (Number(d[k]) || 0), 0)}`).join(', ')}`)}">${rects}<line class="base" x1="0" x2="${W}" y1="${H}" y2="${H}"></line></svg>
    <div class="axis"><span>${esc(dayShort(days[0].d))}</span><span>${esc(dayShort(days[n - 1].d))}</span></div>
  </div>`;
}
// la valeur d'une barre au toucher (ou au survol)
function wireCharts(root) {
  root.querySelectorAll('.tb-chart').forEach((c) => {
    const svg = c.querySelector('svg'), vals = JSON.parse(c.dataset.vals), days = JSON.parse(c.dataset.days);
    const fmt = c.dataset.fmt === 'eur' ? (v) => euros(v, true) : num;
    let tip = null, hl = null;
    const show = (e) => {
      const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(vals.length - 1, Math.floor(((e.clientX - r.left) / r.width) * vals.length)));
      if (!tip) { tip = document.createElement('div'); tip.className = 'tb-tip'; c.appendChild(tip); }
      const parts = c.dataset.parts ? JSON.parse(c.dataset.parts)[i] : null, names = c.dataset.names ? JSON.parse(c.dataset.names) : [];
      tip.textContent = parts ? `${dayShort(days[i])} : ${names.map((nm, j) => `${nm.toLowerCase()} ${fmt(parts[j])}`).join(' · ')}` : `${dayShort(days[i])} : ${fmt(vals[i])}`;
      const cr = c.getBoundingClientRect(), x = r.left - cr.left + ((i + 0.5) / vals.length) * r.width;
      tip.style.left = `${Math.max(50, Math.min(cr.width - 50, x))}px`;
      tip.style.top = `${r.top - cr.top - 4}px`;
      if (hl) hl.classList.remove('hl');
      hl = svg.querySelector(`[data-i="${i}"]`); if (hl) hl.classList.add('hl');
    };
    const hide = () => { if (tip) { tip.remove(); tip = null; } if (hl) { hl.classList.remove('hl'); hl = null; } };
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerdown', show);
    svg.addEventListener('pointerleave', hide);
  });
}
const tile = (label, value, sub, up) => `<div class="tb-tile"><span>${esc(label)}</span><b>${esc(value)}</b>${sub ? `<small${up ? ' class="up"' : ''}>${esc(sub)}</small>` : ''}</div>`;
function rank(items, fmtX) {
  if (!items || !items.length) return '<ul class="tb-list"><li class="empty">Rien pour l’instant.</li></ul>';
  const max = Math.max(...items.map((i) => Number(i.n) || 0), 1);
  return `<ul class="tb-list tb-rank">${items.slice(0, 6).map((i) => `<li><i style="width:${Math.round(((Number(i.n) || 0) / max) * 100)}%"></i><span>${esc(fmtX ? fmtX(i.x) : i.x)}</span><span class="num">${num(i.n)}</span></li>`).join('')}</ul>`;
}

// ce qui demande une action, en premier
function watchRows(d) {
  const rows = [];
  const v = d.ventes || {}, s = d.sante || {}, todo = (v.aPreparer || []).length;
  if (todo) rows.push(['todo', 'À faire', plural(todo, 'commande à préparer', 'commandes à préparer'), `la plus ancienne payée ${when(v.aPreparer[0].paid_at)}`, '#tb-ventes']);
  const dep = (s.deploys || [])[0];
  if (dep) {
    const [k, w] = DEPLOY[dep.status] || ['info', dep.status];
    rows.push([k, w, `Dernière mise en ligne : ${dep.title}`, when(dep.at), '#tb-sante']);
  }
  if (s.erreurs24) rows.push(['bad', 'Erreur', plural(s.erreurs24, 'erreur serveur', 'erreurs serveur') + ' en 24 h', (s.erreurs || [])[0] ? `${s.erreurs[0].fn} · ${when(s.erreurs[0].at)}` : '', '#tb-sante']);
  if ((s.emails || []).length) rows.push(['bad', 'E-mail', plural(s.emails.length, 'e-mail non parti', 'e-mails non partis'), when(s.emails[0].at), '#tb-sante']);
  if (v.stripeMode === 'test') rows.push(['info', 'Test', 'Paiement en mode test', 'aucun vrai paiement n’est encaissé', '#tb-sante']);
  if (!rows.some((r) => r[0] === 'bad' || r[0] === 'todo')) rows.unshift(['ok', 'Tout va bien', 'Rien à traiter pour l’instant', '', '']);
  return `<div class="tb-watch">${rows.map(([k, w, text, sub, href]) => `<${href ? `a href="${href}"` : 'div'} class="tb-watch-row">${pill(k, w)}<span>${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${href ? '<span class="go" aria-hidden="true">›</span>' : '<span></span>'}</${href ? 'a' : 'div'}>`).join('')}</div>`;
}

function ventes(v, opts) {
  const st = v.statuts || {};
  const chips = STATUS.filter(([k]) => st[k]).map(([k, l]) => `<span class="tb-chip">${esc(l)} <b>${num(st[k])}</b></span>`).join('') || '<span class="tb-chip">Aucune commande</span>';
  const todo = v.aPreparer || [];
  // l'historique des commandes : les dernières actions de l'équipe (et les annulations), 30 jours
  const acts = v.equipe || [];
  const team = acts.length ? acts.slice(0, 10).map((x) => `<li><span><b>${esc(x.actor || 'l’équipe')}</b> · <a href="gestion-commandes.html#${encodeURIComponent(x.ref || '')}">${esc(x.ref || '')}</a></span><span class="num"></span><small>${esc(x.action || '')} · ${esc(when(x.at))}</small></li>`).join('') : '<li class="empty">Aucune action ces 30 derniers jours.</li>';
  const list = todo.length ? todo.slice(0, 8).map((o) => `<li><span><a href="gestion-commandes.html#${encodeURIComponent(o.ref || '')}"><b>${esc(o.ref)}</b></a> · ${esc(o.client || '')}</span><span class="num">${esc(euros(o.total_cents))}</span><small>payée ${esc(when(o.paid_at))} · ${esc(plural(o.articles, 'article', 'articles'))} · ${esc(LIVRAISON[o.delivery] || LIVRAISON.domicile)}</small></li>`).join('') : '<li class="empty">Aucune commande à préparer.</li>';
  return `<section class="tb-sec" id="tb-ventes" aria-labelledby="tb-h-ventes">
    <h2 id="tb-h-ventes">Ventes <small>commandes payées, remboursements déduits</small></h2>
    <div class="tb-tiles">
      ${tile('Aujourd’hui', euros(v.today.cents, true), plural(v.today.n, 'commande', 'commandes'))}
      ${tile('7 derniers jours', euros(v.d7.cents, true), plural(v.d7.n, 'commande', 'commandes'))}
      ${tile('30 derniers jours', euros(v.d30.cents, true), plural(v.d30.n, 'commande', 'commandes'))}
      ${tile('Panier moyen', v.d30.n ? euros(v.d30.cents / v.d30.n, true) : '—', 'sur 30 jours')}
    </div>
    ${bars(v.byDay, 'cents', 'Chiffre d’affaires par jour', 'eur')}
    <p class="tb-sub">Commandes par statut</p>
    <div class="tb-chips">${chips}</div>
    <p class="tb-sub">À préparer, la plus ancienne d’abord</p>
    <ul class="tb-list">${list}</ul>
    <p class="tb-sub">Dernières actions sur les commandes (qui a fait quoi)</p>
    <ul class="tb-list tb-team">${team}</ul>
    <a class="tb-more" href="gestion-commandes.html">Gestion des commandes ›</a>
  </section>`;
}

function activite(a) {
  return `<section class="tb-sec" id="tb-activite" aria-labelledby="tb-h-activite">
    <h2 id="tb-h-activite">Activité</h2>
    <div class="tb-tiles">
      ${tile('Comptes', num(a.comptes.total), `+${num(a.comptes.d7)} en 7 jours`, a.comptes.d7 > 0)}
      ${tile('Œuvres enregistrées', num(a.oeuvres.total), `+${num(a.oeuvres.d7)} en 7 jours`, a.oeuvres.d7 > 0)}
      ${tile('Liens de partage actifs', num(a.partages.actifs), `${plural(a.partages.recus7, 'œuvre reçue', 'œuvres reçues')} en 7 jours`)}
      ${tile('Stockage', bytes(a.stockage.bytes), plural(a.stockage.files, 'fichier', 'fichiers'))}
    </div>
    ${bars(a.byDay, 'comptes', 'Nouveaux comptes par jour')}
    ${derniers(a)}
    ${bars(a.byDay, 'oeuvres', 'Œuvres enregistrées par jour')}
    ${oeuvresAnonymes(a.usage)}
  </section>`;
}
// les comptes créés ces 30 derniers jours, avec leur adresse (administrateur seulement)
function derniers(a) {
  if (!a.adresses) return '';
  if (!Array.isArray(a.derniers)) return '<p class="tb-sub">Derniers comptes créés</p><ul class="tb-list"><li class="empty">Exécutez la mise à jour du site (SQL) pour voir les adresses des comptes créés.</li></ul>';
  const rows = a.derniers.map((u) => `<li><span>${esc(u.email || '(sans adresse)')}</span><span class="num">${u.via === 'google' ? 'Google' : 'E-mail'}${u.confirme ? '' : ' · non confirmée'}</span><small>${esc(when(u.at))}</small></li>`).join('')
    || '<li class="empty">Aucun compte créé ces 30 derniers jours.</li>';
  return `<p class="tb-sub">Derniers comptes créés, 30 jours${a.derniers.length >= 50 ? ' (les 50 plus récents)' : ''}</p><ul class="tb-list tb-accounts">${rows}</ul>`;
}

function audience(u) {
  if (!u || u.error) {
    return `<section class="tb-sec" id="tb-audience" aria-labelledby="tb-h-audience"><h2 id="tb-h-audience">Audience</h2>
      <p class="o-status">${esc((u && u.error) || 'Audience indisponible.')}</p></section>`;
  }
  return `<section class="tb-sec" id="tb-audience" aria-labelledby="tb-h-audience">
    <h2 id="tb-h-audience">Audience <small>Umami, sans cookie</small></h2>
    <div class="tb-tiles">
      ${tile('Visiteurs, 7 jours', num(u.d7.visitors), `${plural(u.d7.pageviews, 'page vue', 'pages vues')}`)}
      ${tile('Visiteurs, 30 jours', num(u.d30.visitors), `${plural(u.d30.pageviews, 'page vue', 'pages vues')}`)}
    </div>
    ${bars(u.byDay, 'visitors', 'Visiteurs par jour')}
    <div class="tb-cols">
      <div><p class="tb-sub">Pages les plus vues, 30 jours</p>${rank(u.pages)}</div>
      <div><p class="tb-sub">Provenance</p>${rank(u.sources, (x) => x || 'Accès direct')}</div>
      <div><p class="tb-sub">Pays</p>${rank(u.pays, (x) => COUNTRY[x] || x)}</div>
    </div>
  </section>`;
}

// la recherche Google (Search Console) : 28 jours comparés aux 28 d'avant ; Google publie ses chiffres
// avec 2 à 3 jours de retard (les derniers jours sont encore partiels)
const pct = (x) => `${(Number(x) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
function change(cur, prev, lowerIsBetter) {
  if (prev == null || cur == null) return { text: 'pas de période précédente', up: false };
  if (!prev) return { text: cur ? 'nouveau' : 'pas encore de données', up: !!cur };
  const r = (cur - prev) / prev, up = lowerIsBetter ? r < 0 : r > 0;
  if (Math.abs(r) < 0.005) return { text: 'stable sur 28 jours', up: false };
  return { text: `${r > 0 ? '+' : '−'}${Math.abs(Math.round(r * 100))} % sur 28 jours`, up };
}
function searchRows(items, empty) {
  if (!items || !items.length) return `<ul class="tb-list"><li class="empty">${esc(empty)}</li></ul>`;
  const max = Math.max(...items.map((i) => Number(i.impressions) || 0), 1);
  return `<ul class="tb-list tb-rank tb-search">${items.map((i) => `<li><i style="width:${Math.round(((Number(i.impressions) || 0) / max) * 100)}%"></i><span>${esc(i.x)}</span><span class="num">${esc(plural(i.clicks, 'clic', 'clics'))} · ${esc(num(i.impressions))} vues</span></li>`).join('')}</ul>`;
}
function recherche(g) {
  if (!g || g.error) {
    return `<section class="tb-sec" id="tb-recherche" aria-labelledby="tb-h-recherche"><h2 id="tb-h-recherche">Recherche Google</h2>
      <p class="o-status">${esc((g && g.error) || 'Recherche Google indisponible.')}</p></section>`;
  }
  const c = g.d28, p = g.prev;
  const cl = change(c.clicks, p.clicks), im = change(c.impressions, p.impressions);
  const one = (x) => (x == null ? '—' : x.toLocaleString('fr-FR', { maximumFractionDigits: 1 }));
  const posText = one(c.position);
  // (la position : plus elle est basse, mieux c'est ; comparée telle quelle à celle d'avant)
  const posSub = p.position == null ? 'pas de période précédente' : `${one(p.position)} les 28 jours d’avant`;
  const posUp = c.position != null && p.position != null && c.position < p.position;
  return `<section class="tb-sec" id="tb-recherche" aria-labelledby="tb-h-recherche">
    <h2 id="tb-h-recherche">Recherche Google <small>Search Console, 28 jours jusqu’au ${esc(dayShort(g.to))}</small></h2>
    <div class="tb-tiles">
      ${tile('Clics depuis Google', num(c.clicks), cl.text, cl.up)}
      ${tile('Impressions', num(c.impressions), im.text, im.up)}
      ${tile('Taux de clic', pct(c.ctr), `${pct(p.ctr)} les 28 jours d’avant`)}
      ${tile('Position moyenne', posText, posSub, posUp)}
    </div>
    ${bars(g.byDay, 'clicks', 'Clics depuis Google par jour')}
    <p class="tb-note">Google publie ses chiffres avec 2 à 3 jours de retard : les derniers jours sont encore partiels. Position : 1 = premier résultat.</p>
    <p class="tb-sub">Recherches qui mènent au site</p>${searchRows(g.queries, 'Aucune recherche ces 28 derniers jours.')}
    <div class="tb-cols tb-cols-wide">
      <div><p class="tb-sub">Pages trouvées sur Google</p>${searchRows(g.pages, 'Aucune page vue ces 28 derniers jours.')}</div>
      <div><p class="tb-sub">Appareils</p>${searchRows(g.devices, 'Rien pour l’instant.')}</div>
    </div>
  </section>`;
}

// les œuvres créées, avec ou sans compte, et le parcours sur 30 jours : des compteurs anonymes de la base
// (count_usage ; aucune œuvre ni personne n'est vue : sans compte, l'œuvre reste dans le navigateur)
function oeuvresAnonymes(o) {
  if (!o) return '<p class="tb-sub">Œuvres créées dans l’atelier</p><ul class="tb-list"><li class="empty">Exécutez la mise à jour du site (SQL) pour compter les œuvres créées avec et sans compte.</li></ul>';
  const steps = (o.parcours || []).map((p) => `<li><span>${esc(p.label)}</span><span class="num">${num(p.n)}</span></li>`).join('');
  return `<p class="tb-sub">Œuvres créées dans l’atelier <small>compteurs anonymes, sans les œuvres</small></p>
    <div class="tb-tiles">
      ${tile('Sans compte, 7 jours', num(o.sans.d7), `${num(o.sans.d30)} en 30 jours`)}
      ${tile('Avec compte, 7 jours', num(o.avec.d7), `${num(o.avec.d30)} en 30 jours`)}
    </div>
    ${o.byDay ? stacked(o.byDay, [['sans', 'Sans compte', 's1'], ['avec', 'Avec compte', 's2']], 'Œuvres créées par jour') : ''}
    <p class="tb-sub">Parcours, 30 jours <small>des totaux, pas de personnes suivies</small></p>
    <ul class="tb-list tb-funnel">${steps}</ul>`;
}

function sante(s, v) {
  // (chaque mise en ligne se déplie : son titre en entier et tout ce qu'elle contient)
  // (toutes celles du jour, et au moins les 5 dernières : choisies par la fonction tableau-de-bord)
  const deploys = (s.deploys || []).map((r) => {
    const [k, w] = DEPLOY[r.status] || ['info', r.status];
    // (une mise en ligne peut publier plusieurs enregistrements d'un coup : tous, dépliés)
    const commits = Array.isArray(r.commits) && r.commits.length ? r.commits : [{ title: r.full || r.title, detail: r.detail }];
    const more = commits.length > 1 ? ` <small>+ ${commits.length - 1} autre${commits.length > 2 ? 's' : ''}</small>` : '';
    const head = `<span>${pill(k, w)} n° ${esc(r.n)} · ${esc(r.title)}${more}</span><span class="num">${esc(when(r.at))}</span>`;
    const body = commits.map((c) => {
      const t = commits.length > 1 || (c.title && c.title !== r.title) ? `<p class="tb-deploy-title">${esc(c.title || '')}</p>` : '';
      return `${t}${c.detail ? `<p class="tb-deploy-text">${esc(c.detail)}</p>` : ''}`;
    }).join('');
    if (!body) return `<li>${head}</li>`;
    return `<li class="tb-deploy"><details><summary>${head}</summary><div class="tb-deploy-body">${body}</div></details></li>`;
  }).join('') || `<li class="empty">${esc(s.deployError ? `Mises en ligne illisibles (${s.deployError}).` : 'Aucune mise en ligne lue.')}</li>`;
  const errs = (s.erreurs || []).slice(0, 6).map((e) => `<li><span>${esc(e.message)}</span><span class="num">${esc(e.fn)}</span><small>${esc(when(e.at))}</small></li>`).join('') || '<li class="empty">Aucune erreur ces 7 derniers jours.</li>';
  const mails = (s.emails || []).slice(0, 6).map((e) => `<li><span>${esc(e.what)}</span><span class="num">${esc(e.ref || '')}</span><small>${esc(when(e.at))}${e.reason ? ` · ${esc(e.reason)}` : ''}</small></li>`).join('') || '<li class="empty">Tous les e-mails sont partis.</li>';
  const svc = s.services || {};
  // (une fois par jour : les fichiers qu'aucune œuvre, commande ni export n'utilise plus, inchangés depuis 7 jours)
  const nt = s.nettoyage;
  const clean = !nt ? '<span class="empty">Pas encore de nettoyage : il se fait à l’ouverture du tableau de bord, une fois par jour.</span>'
    : `<span>${esc(nt.message || '')}</span>${nt.at ? `<span class="num">${esc(when(nt.at))}</span>` : ''}`;
  const one = (label, st, okText, badText) => `<li><span>${esc(label)}</span><span>${st === true ? pill('ok', okText) : st === 'test' ? pill('info', 'Mode test') : pill('bad', badText)}</span></li>`;
  return `<section class="tb-sec" id="tb-sante" aria-labelledby="tb-h-sante">
    <h2 id="tb-h-sante">Santé technique</h2>
    <p class="tb-sub">Mises en ligne du jour (au moins les 5 dernières)</p>
    <ul class="tb-list">${deploys}</ul>
    <p class="tb-sub">Erreurs des fonctions serveur, 7 jours</p>
    <ul class="tb-list err">${errs}</ul>
    <p class="tb-sub">E-mails non partis</p>
    <ul class="tb-list">${mails}</ul>
    <p class="tb-sub">Nettoyage du stockage</p>
    <ul class="tb-list"><li>${clean}</li></ul>
    <p class="tb-sub">Services</p>
    <ul class="tb-list">
      <li><span>Clé serveur (Supabase)</span><span>${svc.cle === 'secret' ? pill('ok', 'Nouvelle clé') : svc.cle === 'legacy' ? pill('info', 'Ancienne clé') : pill('bad', 'Absente')}</span></li>
      ${one('Paiement (Stripe)', v.stripeMode === 'live' ? true : v.stripeMode === 'test' ? 'test' : false, 'En service', 'Non configuré')}
      ${one('E-mails (Resend)', svc.resend, 'En service', 'Clé manquante')}
      ${one('Audience (Umami)', svc.umami, 'Branchée', 'Clé manquante')}
      ${one('Recherche Google (Search Console)', svc.recherche, 'Branchée', 'Clé manquante')}
      ${one('Mises en ligne (GitHub)', svc.github, 'Branchées', 'Clé manquante')}
    </ul>
  </section>`;
}

export function render(d, opts) {
  const body = $('tb-body');
  body.innerHTML = `<section class="tb-sec" aria-labelledby="tb-h-watch"><h2 id="tb-h-watch">À surveiller${opts && opts.example ? '<span class="tb-example">Données d’exemple</span>' : ''}</h2>${watchRows(d)}</section>
    ${ventes(d.ventes, opts)}${activite(d.activite)}${audience(d.audience)}${recherche(d.recherche)}${sante(d.sante || {}, d.ventes || {})}`;
  body.hidden = false;
  $('tb-when').textContent = `Mis à jour ${when(d.at)}`;
  wireCharts(body);
}
window.TableauDeBord = { render };

// ---------- l'accès et le chargement (commun aux pages de l'équipe : equipe.js) ----------
const { staffPage } = await import(`./equipe.js${new URL(import.meta.url).search}`); // (même version que cette page)
staffPage({
  body: 'tb-body',
  what: 'le tableau de bord',
  async load(A) {
    const d = await A.dashboard();
    if (!d || !d.ventes) throw new Error('réponse inattendue du serveur');
    render(d, { admin: A.isAdmin() });
  },
});
