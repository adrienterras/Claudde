/*
 * Le récapitulatif du matin : chaque jour vers 7 h 10 (heure de Paris), un e-mail à la boutique avec tout
 * le tableau de bord de la veille : à surveiller, les chiffres clés, ventes, œuvres, comptes, mises en
 * ligne, santé du site, parcours. Pensé pour le téléphone (une colonne, de grands chiffres) et toujours en
 * clair, même quand la messagerie est en mode sombre (color-scheme « light only », voir emails.js).
 * Fonctions pures (testées par collage/tests/commande.spec.js) ; l'envoi est dans recapitulatif/index.ts.
 *
 * Une fois par jour au plus, et seulement entre 7 h et 8 h à Paris : la tâche planifiée de la base
 * (pg_cron) appelle la fonction à 5 h 10 et 6 h 10 UTC (7 h 10 en été comme en hiver), et un appel
 * venu d'ailleurs ne peut ni en envoyer un second, ni en envoyer en pleine nuit.
 */
import { page, C, esc, eur, SANS, SERIF, SITE } from './emails.js';

// la date et l'heure à Paris : { day: '2026-11-29', hour: 7 }
export function parisNow(now = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const parisDay = (iso) => parisNow(new Date(iso)).day;
export const RECAP_HOUR = 7;
export const RECAP_FROM = 'Atelier Gribouille <activite@ateliergribouille.art>';
// les destinataires : l'équipe (RECAP_TO, adresses séparées par des virgules, pour en changer)
export const RECAP_TO = ['adrien@ateliergribouille.art', 'stan@ateliergribouille.art', 'anastasia@ateliergribouille.art'];
export const recapRecipients = (value) => {
  const list = String(value || '').split(',').map((x) => x.trim()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  return list.length ? list : RECAP_TO;
};
// à envoyer maintenant ? (entre 7 h et 8 h à Paris, et pas déjà parti aujourd'hui) ; last : le dernier envoi { at }
export function recapDue(last, now = new Date()) {
  const p = parisNow(now);
  if (p.hour !== RECAP_HOUR) return false;
  return !(last && last.at && parisDay(last.at) === p.day);
}

// une adresse e-mail masquée, pour l'e-mail du matin (RGPD : une boîte de réception se transfère, se
// partage, s'archive) : les deux premières lettres, puis le domaine — « ca•••@gmail.com » ; l'adresse
// entière reste dans le tableau de bord, réservé à l'administrateur avec la double authentification
export function maskEmail(email) {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(email || '').trim());
  if (!m) return '(adresse masquée)';
  return `${m[1].slice(0, Math.min(2, Math.max(1, m[1].length - 1)))}•••@${m[2]}`;
}

const n = (v) => new Intl.NumberFormat('fr-FR').format(Number(v) || 0);
const euros = (c) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, minimumFractionDigits: 0 }).format((Number(c) || 0) / 100);
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
const hm = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', ' h ');
const at = (rows, day) => (Array.isArray(rows) ? rows.find((r) => r && r.d === day) : null) || {};
const plural = (v, one, many) => `${n(v)} ${Number(v) > 1 ? many : one}`;
const sizeOf = (b) => { b = Number(b) || 0; return b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} Go` : `${Math.round(b / 1e6)} Mo`; };
const STATUTS = [['attente_paiement', 'Paiement en attente'], ['payee', 'Payées'], ['en_preparation', 'En préparation'], ['expediee', 'Expédiées'], ['livree', 'Livrées'], ['annulee', 'Annulées']];
const DEPLOY = { success: 'Réussie', failure: 'Échouée', cancelled: 'Remplacée', in_progress: 'En cours', queued: 'En attente' };

// tout ce que dit le tableau de bord (admin_dashboard) sur la veille ; deploys : les mises en ligne
// (deploysOf), nettoyage : le dernier passage ; now : le matin de l'envoi
export function recapOf(d, now = new Date(), extra = {}) {
  const today = parisNow(now).day;
  const y = new Date(`${today}T12:00:00Z`); y.setUTCDate(y.getUTCDate() - 1);
  const day = y.toISOString().slice(0, 10);
  const v = (d && d.ventes) || {}, a = (d && d.activite) || {}, u = a.usage || null, s = (d && d.sante) || {};
  const yday = (rows) => (Array.isArray(rows) ? rows : []).filter((x) => x && x.at && parisDay(x.at) === day);
  const vy = at(v.byDay, day), uy = u ? at(u.byDay, day) : {}, ay = at(a.byDay, day);
  const nt = extra.nettoyage && extra.nettoyage.at && parisDay(extra.nettoyage.at) === day ? extra.nettoyage.message : null;
  const d30 = v.d30 || { cents: 0, n: 0 };
  return {
    day,
    ventes: {
      cents: Number(vy.cents) || 0, n: vy.n == null ? null : Number(vy.n) || 0,
      d7: v.d7 || { cents: 0, n: 0 }, d30, panierMoyen: d30.n ? Math.round(d30.cents / d30.n) : null,
      statuts: STATUTS.filter(([k]) => v.statuts && v.statuts[k]).map(([k, l]) => ({ label: l, n: Number(v.statuts[k]) || 0 })),
    },
    aPreparer: (v.aPreparer || []).map((o) => ({ ref: o.ref, express: o.delivery === 'express', client: o.client || '', articles: Number(o.articles) || 0 })),
    equipe: yday(v.equipe).map((l) => ({ who: l.actor || '', what: l.action || '', ref: l.ref || '', at: l.at })),
    oeuvres: u ? { sans: Number(uy.sans) || 0, avec: Number(uy.avec) || 0, sans7: Number(u.sans && u.sans.d7) || 0, avec7: Number(u.avec && u.avec.d7) || 0, sans30: Number(u.sans && u.sans.d30) || 0, avec30: Number(u.avec && u.avec.d30) || 0 } : null,
    panier: u ? (uy.panier == null ? null : Number(uy.panier) || 0) : null,
    enregistrees: { hier: Number(ay.oeuvres) || 0, d7: Number(a.oeuvres && a.oeuvres.d7) || 0, total: Number(a.oeuvres && a.oeuvres.total) || 0 },
    partages: { actifs: Number(a.partages && a.partages.actifs) || 0, recus7: Number(a.partages && a.partages.recus7) || 0 },
    stockage: { bytes: Number(a.stockage && a.stockage.bytes) || 0, files: Number(a.stockage && a.stockage.files) || 0 },
    comptes: {
      n: Number(ay.comptes) || 0, d7: Number(a.comptes && a.comptes.d7) || 0, total: Number(a.comptes && a.comptes.total) || 0,
      liste: (a.derniers || []).filter((c) => c && c.at && parisDay(c.at) === day).map((c) => ({ email: maskEmail(c.email), via: c.via === 'google' ? 'Google' : 'E-mail', confirme: !!c.confirme })),
    },
    deploys: (extra.deploys || []).filter((r) => r && r.at && parisDay(r.at) === day).map((r) => ({ n: r.n, status: r.status, title: r.full || r.title || '', detail: r.detail || '', at: r.at,
      // (tous les enregistrements publiés d'un coup ; sinon le seul dernier)
      commits: Array.isArray(r.commits) && r.commits.length ? r.commits.map((c) => ({ title: String(c.title || ''), detail: String(c.detail || '') })) : [{ title: r.full || r.title || '', detail: r.detail || '' }] })),
    deployError: extra.deployError || null,
    parcours: (u && u.parcours) || [],
    erreurs24: Number(s.erreurs24) || 0,
    erreursHier: yday(s.erreurs).map((e) => ({ fn: e.fn || '', message: e.message || '', at: e.at })),
    emailsHier: yday(s.emails).map((e) => ({ what: e.what || '', ref: e.ref || '' })),
    nettoyage: nt,
    recherche: searchRecap(extra.recherche, day),
  };
}

// la recherche Google (Search Console, voir recherche.js) : la veille (encore partielle : Google publie
// avec 2 à 3 jours de retard), 7 jours, 28 jours comparés aux 28 d'avant, les recherches les plus
// cliquées ; null si la Search Console n'est pas branchée, { error } si elle n'a pas répondu
export function searchRecap(g, day) {
  if (!g) return null;
  if (g.error) return { error: String(g.error) };
  const days = Array.isArray(g.byDay) ? g.byDay : [];
  const sum = (list, k) => list.reduce((a, x) => a + (Number(x && x[k]) || 0), 0);
  const last7 = days.slice(-7);
  const y = days.find((x) => x && x.d === day) || { clicks: 0, impressions: 0 };
  const c = g.d28 || {}, p = g.prev || {};
  return {
    hier: { clicks: Number(y.clicks) || 0, impressions: Number(y.impressions) || 0 },
    d7: { clicks: sum(last7, 'clicks'), impressions: sum(last7, 'impressions') },
    d28: { clicks: Number(c.clicks) || 0, impressions: Number(c.impressions) || 0, position: c.position == null ? null : Number(c.position) },
    evolution: p.clicks ? Math.round(((Number(c.clicks) || 0) - p.clicks) / p.clicks * 100) : null,
    recherches: (g.queries || []).slice(0, 3).map((q) => ({ x: String(q.x || ''), clicks: Number(q.clicks) || 0, impressions: Number(q.impressions) || 0 })),
  };
}

// ---------- l'e-mail (une colonne, lisible sur téléphone) ----------
const kicker = (t) => `<div style="font-family:${SANS};font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:${C.muted};">${esc(t)}</div>`;
// une rubrique : un titre, puis son contenu dans une carte crème
const block = (title, inner) => `<tr><td style="padding:22px 0 0;"><div style="font-family:${SERIF};font-size:20px;line-height:1.3;color:${C.ink};padding:0 0 10px;">${esc(title)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:14px;"><tr><td style="padding:6px 16px;">${inner}</td></tr></table></td></tr>`;
// une ligne de chiffre : libellé à gauche, valeur à droite, une note en dessous
const row = (labelHtml, valueHtml, note, last) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${last ? '' : `border-bottom:1px solid ${C.line};`}"><tr>
  <td style="font-family:${SANS};font-size:15px;line-height:1.45;color:${C.ink};padding:11px 0;">${labelHtml}${note ? `<div style="font-size:12px;color:${C.muted};padding-top:2px;">${note}</div>` : ''}</td>
  <td align="right" valign="top" style="font-family:${SANS};font-size:15px;line-height:1.45;color:${C.ink};font-weight:700;padding:11px 0 11px 12px;white-space:nowrap;">${valueHtml}</td></tr></table>`;
const rows = (list) => list.filter(Boolean).map((r, i, all) => row(r[0], r[1], r[2], i === all.length - 1)).join('');
const dot = (color) => `<span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${color};margin-right:7px;vertical-align:1px;"></span>`;
const pillHtml = (text, bg, fg) => `<span style="display:inline-block;font-family:${SANS};font-size:11px;font-weight:700;letter-spacing:.04em;background:${bg};color:${fg};padding:3px 8px;border-radius:999px;margin-right:6px;">${esc(text)}</span>`;
const empty = (t) => `<div style="font-family:${SANS};font-size:14px;color:${C.muted};padding:11px 0;">${esc(t)}</div>`;

// les quatre chiffres clés de la veille, en grand (deux par ligne)
function heroes(list) {
  const cell = ([label, value, note], right) => `<td width="50%" valign="top" style="padding:${right ? '0 0 10px 5px' : '0 5px 10px 0'};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:14px;"><tr><td style="padding:14px 14px 12px;">
    <div style="font-family:${SANS};font-size:12px;line-height:1.3;color:${C.ink2};">${esc(label)}</div>
    <div style="font-family:${SERIF};font-size:30px;line-height:1.15;color:${C.ink};padding-top:4px;white-space:nowrap;">${esc(value)}</div>
    <div style="font-family:${SANS};font-size:12px;line-height:1.3;color:${C.muted};padding-top:2px;">${esc(note)}</div></td></tr></table></td>`;
  const out = [];
  for (let i = 0; i < list.length; i += 2) out.push(`<tr>${cell(list[i])}${list[i + 1] ? cell(list[i + 1], true) : '<td width="50%"></td>'}</tr>`);
  return `<tr><td style="padding:8px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${out.join('')}</table></td></tr>`;
}

// l'accueil du récapitulatif, en tête de l'e-mail (et de son aperçu dans la messagerie)
const HELLO = 'Bonjour les ☀️☀️☀️ !';
export function recapEmail(r) {
  const creees = r.oeuvres ? r.oeuvres.sans + r.oeuvres.avec : null;
  const watch = [];
  if (r.aPreparer.length) watch.push(`${plural(r.aPreparer.length, 'commande', 'commandes')} à préparer${r.aPreparer.some((o) => o.express) ? ', dont express' : ''}`);
  if (r.erreurs24) watch.push(`${plural(r.erreurs24, 'erreur serveur', 'erreurs serveur')} en 24 h`);
  if (r.emailsHier.length) watch.push(`${plural(r.emailsHier.length, 'e-mail non parti', 'e-mails non partis')} hier`);
  if (r.deploys.some((x) => x.status === 'failure')) watch.push('une mise en ligne a échoué hier');
  const title = `Votre journée du ${dayLabel(r.day)}`;

  const surveiller = watch.length
    ? `<tr><td style="padding:16px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbeee9;border-radius:14px;"><tr><td style="padding:14px 16px;font-family:${SANS};font-size:15px;line-height:1.6;color:${C.ink};">${kicker('À surveiller')}${watch.map((w) => `<div style="padding-top:4px;">• ${esc(w)}</div>`).join('')}</td></tr></table></td></tr>`
    : `<tr><td style="padding:16px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e9f0ec;border-radius:14px;"><tr><td style="padding:14px 16px;font-family:${SANS};font-size:15px;line-height:1.5;color:${C.ink};">${kicker('À surveiller')}<div style="padding-top:4px;">Rien ce matin : pas de commande en attente, pas d’erreur.</div></td></tr></table></td></tr>`;

  const ventes = rows([
    ['Chiffre d’affaires hier', euros(r.ventes.cents), r.ventes.n == null ? '' : plural(r.ventes.n, 'commande payée', 'commandes payées')],
    ['7 derniers jours', euros(r.ventes.d7.cents), plural(r.ventes.d7.n, 'commande', 'commandes')],
    ['30 derniers jours', euros(r.ventes.d30.cents), plural(r.ventes.d30.n, 'commande', 'commandes')],
    r.ventes.panierMoyen != null ? ['Panier moyen, 30 jours', euros(r.ventes.panierMoyen), ''] : null,
    r.ventes.statuts.length ? ['Commandes par statut', '', esc(r.ventes.statuts.map((x) => `${x.label} ${n(x.n)}`).join(' · '))] : null,
  ]) + (r.aPreparer.length
    ? `<div style="padding:12px 0 2px;">${kicker('À préparer, la plus ancienne d’abord')}</div>${rows(r.aPreparer.slice(0, 10).map((o) => [esc(o.ref), o.express ? `<span style="color:${C.argile};">Express</span>` : `<span style="font-weight:400;color:${C.ink2};">Colissimo</span>`, esc([o.client, o.articles ? plural(o.articles, 'article', 'articles') : ''].filter(Boolean).join(' · '))]))}`
    : '') + (r.equipe.length
    ? `<div style="padding:12px 0 2px;">${kicker('L’équipe, hier')}</div>${rows(r.equipe.slice(0, 12).map((l) => [`${esc(l.ref)}`, `<span style="font-weight:400;color:${C.ink2};">${esc(hm(l.at))}</span>`, esc(`${l.what} · ${l.who}`)]))}`
    : '');

  const oeuvres = r.oeuvres
    ? rows([
      [`<b>Œuvres créées hier</b>`, n(creees), ''],
      [`${dot(C.accent)}Sans compte`, n(r.oeuvres.sans), `${n(r.oeuvres.sans7)} en 7 jours · ${n(r.oeuvres.sans30)} en 30 jours`],
      [`${dot(C.argile)}Avec un compte`, n(r.oeuvres.avec), `${n(r.oeuvres.avec7)} en 7 jours · ${n(r.oeuvres.avec30)} en 30 jours`],
      ['Enregistrées dans un compte hier', n(r.enregistrees.hier), `${n(r.enregistrees.d7)} en 7 jours · ${n(r.enregistrees.total)} en tout`],
      r.panier != null ? ['Ajouts au panier hier', n(r.panier), ''] : null,
      ['Liens de partage actifs', n(r.partages.actifs), `${plural(r.partages.recus7, 'œuvre reçue', 'œuvres reçues')} en 7 jours`],
    ])
    : empty('Compteurs pas encore en place : exécutez la mise à jour du site (SQL).');

  const comptes = rows([
    ['<b>Comptes créés hier</b>', n(r.comptes.n), `${n(r.comptes.d7)} en 7 jours · ${n(r.comptes.total)} en tout`],
    ...r.comptes.liste.map((c) => [esc(c.email), `<span style="font-weight:400;color:${C.ink2};">${esc(c.via)}</span>`, c.confirme ? '' : 'adresse non confirmée']),
  ]) + (r.comptes.liste.length ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};padding:0 0 10px;">Adresses masquées : elles sont en entier dans le tableau de bord.</div>` : '');

  const deploys = r.deploys.length
    ? r.deploys.map((x, i) => {
      const colors = x.status === 'success' ? ['#e3ede7', C.accent] : x.status === 'failure' ? ['#fbeee9', C.argile] : ['#efebe3', C.ink2];
      const text = (t) => (t ? `<div style="font-family:${SANS};font-size:13px;line-height:1.55;color:${C.ink2};padding-top:5px;">${t.split('\n').map((l) => esc(l)).join('<br>')}</div>` : '');
      const parts = x.commits.map((c, k) => `<div style="font-family:${SANS};font-size:15px;line-height:1.45;color:${C.ink};font-weight:700;padding-top:${k ? 12 : 6}px;">${esc(c.title)}</div>${text(c.detail)}`).join('');
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${i === r.deploys.length - 1 ? '' : `border-bottom:1px solid ${C.line};`}"><tr><td style="padding:12px 0;">
        <div>${pillHtml(DEPLOY[x.status] || x.status, colors[0], colors[1])}<span style="font-family:${SANS};font-size:12px;color:${C.muted};">n° ${esc(x.n)} · ${esc(hm(x.at))}</span></div>
        ${parts}</td></tr></table>`;
    }).join('')
    : empty(r.deployError ? `Mises en ligne illisibles (${r.deployError}).` : 'Aucune mise en ligne hier.');

  const sante = rows([
    ['Erreurs des fonctions serveur, hier', n(r.erreursHier.length), ''],
    ...r.erreursHier.slice(0, 6).map((e) => [`<span style="font-weight:400;font-size:13px;color:${C.ink2};">${esc(e.message)}</span>`, `<span style="font-weight:400;font-size:12px;color:${C.muted};">${esc(e.fn)}</span>`, '']),
    ['E-mails non partis, hier', n(r.emailsHier.length), esc(r.emailsHier.slice(0, 4).map((e) => `${e.what}${e.ref ? ` (${e.ref})` : ''}`).join(' · '))],
    ['Stockage', sizeOf(r.stockage.bytes), plural(r.stockage.files, 'fichier', 'fichiers')],
    r.nettoyage ? ['Nettoyage du stockage', '', esc(r.nettoyage)] : null,
  ]);

  const parcours = r.parcours.length ? rows(r.parcours.map((p) => [esc(p.label), n(p.n), ''])) : '';

  // la recherche Google : seulement si la Search Console est branchée
  const g = r.recherche;
  const evo = g && !g.error && g.evolution != null ? `${g.evolution > 0 ? '+' : g.evolution < 0 ? '−' : ''}${Math.abs(g.evolution)} % par rapport aux 28 jours d’avant` : '';
  const posTxt = g && !g.error && g.d28.position != null ? `position moyenne ${g.d28.position.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}` : '';
  const recherche = !g ? '' : g.error ? empty(g.error) : rows([
    ['<b>Clics depuis Google hier</b>', plural(g.hier.clicks, 'clic', 'clics'), `${plural(g.hier.impressions, 'impression', 'impressions')} · chiffres encore partiels (Google publie avec 2 à 3 jours de retard)`],
    ['7 derniers jours', plural(g.d7.clicks, 'clic', 'clics'), plural(g.d7.impressions, 'impression', 'impressions')],
    ['28 derniers jours', plural(g.d28.clicks, 'clic', 'clics'), esc([`${plural(g.d28.impressions, 'impression', 'impressions')}`, evo, posTxt].filter(Boolean).join(' · '))],
    ...g.recherches.map((q) => [`<span style="font-weight:400;">«&nbsp;${esc(q.x)}&nbsp;»</span>`, plural(q.clicks, 'clic', 'clics'), `${plural(q.impressions, 'vue', 'vues')} en 28 jours`]),
  ]);

  const body = [
    surveiller,
    `<tr><td style="padding:18px 0 0;">${kicker('Hier, en un coup d’œil')}</td></tr>`,
    heroes([
      ['Chiffre d’affaires', euros(r.ventes.cents), r.ventes.n == null ? '' : plural(r.ventes.n, 'commande payée', 'commandes payées')],
      ['Œuvres créées', creees == null ? '—' : n(creees), r.oeuvres ? `${n(r.oeuvres.sans)} sans compte · ${n(r.oeuvres.avec)} avec` : ''],
      ['Comptes créés', n(r.comptes.n), `${n(r.comptes.total)} en tout`],
      ['Mises en ligne', n(r.deploys.length), r.deploys.length ? `${n(r.deploys.filter((x) => x.status === 'success').length)} réussies` : 'aucune hier'],
    ]),
    block('Ventes', ventes),
    block('Œuvres', oeuvres),
    block('Comptes', comptes),
    block('Mises en ligne d’hier', deploys),
    recherche ? block('Recherche Google', recherche) : '',
    block('Santé du site', sante),
    parcours ? block('Parcours, 30 jours', parcours) : '',
    `<tr><td align="center" style="padding:26px 0 4px;"><a href="${SITE}/tableau-de-bord.html" style="display:inline-block;background:${C.ink};color:#ffffff;text-decoration:none;font-family:${SANS};font-size:15px;font-weight:600;padding:14px 28px;border-radius:999px;">Ouvrir le tableau de bord</a></td></tr>`,
  ].join('\n');

  const text = [
    HELLO, '', title, '',
    watch.length ? `À surveiller : ${watch.join(' ; ')}` : 'À surveiller : rien ce matin.',
    '', 'HIER, EN UN COUP D’ŒIL',
    `Chiffre d’affaires : ${euros(r.ventes.cents)}${r.ventes.n == null ? '' : ` (${plural(r.ventes.n, 'commande payée', 'commandes payées')})`}`,
    r.oeuvres ? `Œuvres créées : ${n(creees)} (${n(r.oeuvres.sans)} sans compte, ${n(r.oeuvres.avec)} avec)` : 'Œuvres créées : compteurs pas encore en place',
    `Comptes créés : ${n(r.comptes.n)} (${n(r.comptes.total)} en tout)`,
    `Mises en ligne : ${n(r.deploys.length)}`,
    '', 'VENTES',
    `7 jours : ${euros(r.ventes.d7.cents)} (${plural(r.ventes.d7.n, 'commande', 'commandes')}) ; 30 jours : ${euros(r.ventes.d30.cents)} (${plural(r.ventes.d30.n, 'commande', 'commandes')})`,
    ...(r.ventes.statuts.length ? [`Par statut : ${r.ventes.statuts.map((x) => `${x.label} ${n(x.n)}`).join(' · ')}`] : []),
    ...(r.aPreparer.length ? ['À préparer :', ...r.aPreparer.slice(0, 10).map((o) => `- ${o.ref}${o.express ? ' (express)' : ''}`)] : []),
    ...(r.equipe.length ? ['L’équipe, hier :', ...r.equipe.map((l) => `- ${l.ref} ${l.what} (${l.who})`)] : []),
    '', 'ŒUVRES',
    ...(r.oeuvres ? [`Sans compte : ${n(r.oeuvres.sans)} (7 jours : ${n(r.oeuvres.sans7)})`, `Avec un compte : ${n(r.oeuvres.avec)} (7 jours : ${n(r.oeuvres.avec7)})`] : []),
    `Enregistrées dans un compte hier : ${n(r.enregistrees.hier)} (${n(r.enregistrees.total)} en tout)`,
    ...(r.panier != null ? [`Ajouts au panier hier : ${n(r.panier)}`] : []),
    '', 'COMPTES',
    `Créés hier : ${n(r.comptes.n)}`, ...r.comptes.liste.map((c) => `- ${c.email} (${c.via}${c.confirme ? '' : ', non confirmée'})`),
    '', 'MISES EN LIGNE D’HIER',
    ...(r.deploys.length ? r.deploys.flatMap((x) => [`- n° ${x.n} · ${DEPLOY[x.status] || x.status}`, ...x.commits.flatMap((c) => [`  · ${c.title}`, ...(c.detail ? c.detail.split('\n').map((l) => `      ${l}`) : [])])]) : ['Aucune.']),
    ...(g ? ['', 'RECHERCHE GOOGLE', ...(g.error ? [g.error] : [
      `Clics hier : ${n(g.hier.clicks)} (${plural(g.hier.impressions, 'impression', 'impressions')}, chiffres encore partiels)`,
      `7 jours : ${plural(g.d7.clicks, 'clic', 'clics')} ; 28 jours : ${plural(g.d28.clicks, 'clic', 'clics')}${evo ? ` (${evo})` : ''}${posTxt ? `, ${posTxt}` : ''}`,
      ...g.recherches.map((q) => `- « ${q.x} » : ${plural(q.clicks, 'clic', 'clics')}, ${plural(q.impressions, 'vue', 'vues')}`),
    ])] : []),
    '', 'SANTÉ DU SITE',
    `Erreurs hier : ${n(r.erreursHier.length)}`, ...r.erreursHier.map((e) => `- ${e.message} (${e.fn})`),
    `E-mails non partis hier : ${n(r.emailsHier.length)}`,
    `Stockage : ${sizeOf(r.stockage.bytes)}, ${plural(r.stockage.files, 'fichier', 'fichiers')}`,
    ...(r.nettoyage ? [`Nettoyage : ${r.nettoyage}`] : []),
    ...(r.parcours.length ? ['', 'PARCOURS, 30 JOURS', ...r.parcours.map((p) => `- ${p.label} : ${n(p.n)}`)] : []),
    '', `Tableau de bord : ${SITE}/tableau-de-bord.html`,
  ].join('\n');
  return {
    // (l'expéditeur du récapitulatif : distinct des commandes, pour le trier à part dans la messagerie)
    from: RECAP_FROM,
    subject: `Récapitulatif du ${shortDay(r.day)}`,
    html: page({ compact: true, hello: HELLO, preheader: [HELLO, watch.length ? watch.join(' · ') : 'Rien à surveiller', `CA hier ${euros(r.ventes.cents)}`, creees == null ? '' : `${n(creees)} œuvres créées`].filter(Boolean).join(' · '), title, body, footnote: 'Chaque matin à 7 h 10, tout le tableau de bord de la veille.' }),
    text,
  };
}
