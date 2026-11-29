/*
 * Le récapitulatif du matin : chaque jour vers 7 h 10 (heure de Paris), un e-mail à la boutique avec
 * l'essentiel du tableau de bord de la veille (ventes, œuvres créées avec et sans compte, comptes créés
 * et leurs adresses, à préparer, santé du site). Même allure que les autres e-mails (emails.js).
 * Fonctions pures (testées par collage/tests/commande.spec.js) ; l'envoi est dans recapitulatif/index.ts.
 *
 * Une fois par jour au plus, et seulement entre 7 h et 8 h à Paris : la tâche planifiée de la base
 * (pg_cron) appelle la fonction à 5 h 10 et 6 h 10 UTC (7 h 10 en été comme en hiver), et un appel
 * venu d'ailleurs ne peut ni en envoyer un second, ni en envoyer en pleine nuit.
 */
import { page, para, btn, C, esc, eur, SANS, SERIF, SITE } from './emails.js';

// la date et l'heure à Paris : { day: '2026-11-29', hour: 7 }
export function parisNow(now = new Date()) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const parisDay = (iso) => parisNow(new Date(iso)).day;
export const RECAP_HOUR = 7;
// à envoyer maintenant ? (entre 7 h et 8 h à Paris, et pas déjà parti aujourd'hui) ; last : le dernier envoi { at }
export function recapDue(last, now = new Date()) {
  const p = parisNow(now);
  if (p.hour !== RECAP_HOUR) return false;
  return !(last && last.at && parisDay(last.at) === p.day);
}

const n = (v) => new Intl.NumberFormat('fr-FR').format(Number(v) || 0);
const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'Europe/Paris' });
const at = (rows, day) => (Array.isArray(rows) ? rows.find((r) => r && r.d === day) : null) || {};
// une adresse e-mail masquée, pour l'e-mail du matin (RGPD : une boîte de réception se transfère, se
// partage, s'archive) : les deux premières lettres, puis le domaine — « ca•••@gmail.com » ; l'adresse
// entière reste dans le tableau de bord, réservé à l'administrateur avec la double authentification
export function maskEmail(email) {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(email || '').trim());
  if (!m) return '(adresse masquée)';
  return `${m[1].slice(0, Math.min(2, Math.max(1, m[1].length - 1)))}•••@${m[2]}`;
}
const plural = (v, one, many) => `${n(v)} ${Number(v) > 1 ? many : one}`;

// les chiffres de la veille, tirés du tableau de bord (admin_dashboard) ; now : le matin de l'envoi
export function recapOf(d, now = new Date()) {
  const today = parisNow(now).day;
  const y = new Date(`${today}T12:00:00Z`); y.setUTCDate(y.getUTCDate() - 1);
  const day = y.toISOString().slice(0, 10);
  const v = (d && d.ventes) || {}, a = (d && d.activite) || {}, u = a.usage || null, s = (d && d.sante) || {};
  const comptes = (a.derniers || []).filter((c) => c && c.at && parisDay(c.at) === day);
  const yday = (rows) => (Array.isArray(rows) ? rows : []).filter((x) => x && x.at && parisDay(x.at) === day);
  const vy = at(v.byDay, day), uy = u ? at(u.byDay, day) : {};
  const nt = s.nettoyage && s.nettoyage.at && parisDay(s.nettoyage.at) === day ? s.nettoyage.message : null;
  return {
    day,
    ventes: { cents: Number(vy.cents) || 0, n: vy.n == null ? null : Number(vy.n) || 0, d7: v.d7 || { cents: 0, n: 0 } },
    equipe: yday(v.equipe).map((l) => ({ who: l.actor || '', what: l.action || '', ref: l.ref || '' })),
    panier: u ? (uy.panier == null ? null : Number(uy.panier) || 0) : null,
    erreursHier: yday(s.erreurs).map((e) => ({ fn: e.fn || '', message: e.message || '' })),
    emailsHier: yday(s.emails).map((e) => ({ what: e.what || '', ref: e.ref || '' })),
    nettoyage: nt,
    aPreparer: (v.aPreparer || []).map((o) => ({ ref: o.ref, express: o.delivery === 'express', at: o.paid_at })),
    oeuvres: u ? { sans: Number(at(u.byDay, day).sans) || 0, avec: Number(at(u.byDay, day).avec) || 0, sans7: Number(u.sans && u.sans.d7) || 0, avec7: Number(u.avec && u.avec.d7) || 0 } : null,
    enregistrees: Number(at(a.byDay, day).oeuvres) || 0,
    comptes: { n: Number(at(a.byDay, day).comptes) || 0, total: Number(a.comptes && a.comptes.total) || 0, liste: comptes.map((c) => ({ email: maskEmail(c.email), via: c.via === 'google' ? 'Google' : 'E-mail', confirme: !!c.confirme })) },
    parcours: (u && u.parcours) || [],
    erreurs: Number(s.erreurs24) || 0,
    emails: (s.emails || []).length,
  };
}

// ---------- l'e-mail ----------
const label = (t) => `<span style="font-family:${SANS};font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:${C.muted};">${esc(t)}</span>`;
const section = (title) => `<tr><td style="padding:18px 0 8px;border-top:1px solid ${C.line};">${label(title)}</td></tr>`;
// deux tuiles côte à côte : [titre, valeur, sous-titre]
function tiles(list) {
  const cell = ([t, val, sub, color]) => `<td width="50%" valign="top" style="padding:0 6px 12px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.soft};border-radius:12px;"><tr><td style="padding:12px 14px;">
    <div style="font-family:${SANS};font-size:12px;color:${C.ink2};">${color ? `<span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:${color};margin-right:6px;"></span>` : ''}${esc(t)}</div>
    <div style="font-family:${SERIF};font-size:26px;line-height:1.2;color:${C.ink};padding-top:2px;">${esc(val)}</div>
    ${sub ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};">${esc(sub)}</div>` : ''}
  </td></tr></table></td>`;
  const rows = [];
  for (let i = 0; i < list.length; i += 2) rows.push(`<tr>${cell(list[i])}${list[i + 1] ? cell(list[i + 1]) : '<td width="50%"></td>'}</tr>`);
  return `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.join('')}</table></td></tr>`;
}
// une liste : [gauche, droite]
function list(rows, empty) {
  if (!rows.length) return `<tr><td style="font-family:${SANS};font-size:14px;color:${C.muted};padding:0 0 8px;">${esc(empty)}</td></tr>`;
  return `<tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([l, r]) => `<tr><td style="font-family:${SANS};font-size:14px;color:${C.ink};padding:7px 0;border-bottom:1px solid ${C.line};overflow-wrap:anywhere;">${l}</td><td align="right" style="font-family:${SANS};font-size:13px;color:${C.ink2};padding:7px 0 7px 10px;border-bottom:1px solid ${C.line};white-space:nowrap;">${r}</td></tr>`).join('')}</table></td></tr>`;
}

export function recapEmail(r) {
  const watch = [];
  if (r.aPreparer.length) watch.push(`${plural(r.aPreparer.length, 'commande', 'commandes')} à préparer${r.aPreparer.some((o) => o.express) ? ', dont express' : ''}`);
  if (r.erreurs) watch.push(`${plural(r.erreurs, 'erreur serveur', 'erreurs serveur')} en 24 h`);
  if (r.emails) watch.push(`${plural(r.emails, 'e-mail non parti', 'e-mails non partis')} en 7 jours`);
  const title = `Votre journée du ${dayLabel(r.day)}`;
  const creees = r.oeuvres ? r.oeuvres.sans + r.oeuvres.avec : null;
  // la journée en une ligne : œuvres créées → comptes → panier → commandes
  const journee = [
    ['Œuvres créées', creees], ['Comptes créés', r.comptes.n], ['Ajouts au panier', r.panier], ['Commandes payées', r.ventes.n],
  ].filter(([, v]) => v != null);
  const body = [
    watch.length
      ? `<tr><td style="padding:0 0 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbeee9;border-radius:12px;"><tr><td style="padding:12px 14px;font-family:${SANS};font-size:14px;line-height:1.55;color:${C.ink};">${label('À surveiller')}<br>${watch.map(esc).join('<br>')}</td></tr></table></td></tr>`
      : para('Rien à surveiller ce matin : pas de commande en attente, pas d’erreur.'),
    section('La journée d’hier'),
    `<tr><td style="padding:0 0 6px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${journee.map(([t, v]) => `<td align="center" valign="top" style="padding:4px 2px;"><div style="font-family:${SERIF};font-size:26px;line-height:1.1;color:${C.ink};">${n(v)}</div><div style="font-family:${SANS};font-size:11px;line-height:1.3;color:${C.muted};padding-top:3px;">${esc(t)}</div></td>`).join('')}</tr></table></td></tr>`,
    section('Ventes'),
    tiles([['Hier', eur(r.ventes.cents), r.ventes.n == null ? '' : plural(r.ventes.n, 'commande payée', 'commandes payées')], ['7 derniers jours', eur(r.ventes.d7.cents), plural(r.ventes.d7.n, 'commande', 'commandes')]]),
    r.aPreparer.length ? `<tr><td style="padding:0 0 4px;">${label('À préparer, la plus ancienne d’abord')}</td></tr>` : '',
    r.aPreparer.length ? list(r.aPreparer.slice(0, 8).map((o) => [esc(o.ref), o.express ? `<b style="color:${C.argile};">Express</b>` : 'Colissimo']), '') : '',
    r.equipe.length ? `<tr><td style="padding:12px 0 4px;">${label('L’équipe, hier')}</td></tr>` : '',
    r.equipe.length ? list(r.equipe.slice(0, 10).map((l) => [`${esc(l.ref)} <span style="color:${C.ink2};">${esc(l.what)}</span>`, esc(l.who)]), '') : '',
    section('Œuvres créées dans l’atelier'),
    r.oeuvres
      ? tiles([['Sans compte, hier', n(r.oeuvres.sans), `${n(r.oeuvres.sans7)} en 7 jours`, C.accent], ['Avec compte, hier', n(r.oeuvres.avec), `${n(r.oeuvres.avec7)} en 7 jours`, C.argile]])
      : para('Compteurs pas encore en place : exécutez la mise à jour du site (SQL).'),
    para(`${plural(r.enregistrees, 'œuvre enregistrée', 'œuvres enregistrées')} dans un compte hier.`),
    section(`Comptes créés hier : ${n(r.comptes.n)}`),
    list(r.comptes.liste.map((c) => [esc(c.email), `${c.via}${c.confirme ? '' : ' · non confirmée'}`]), 'Aucun nouveau compte hier.'),
    para(`<span style="font-size:13px;color:${C.muted};">${plural(r.comptes.total, 'compte', 'comptes')} en tout. Adresses masquées : elles sont en entier dans le tableau de bord.</span>`),
    (r.erreursHier.length || r.emailsHier.length || r.nettoyage) ? section('Santé du site, hier') : '',
    r.erreursHier.length ? list(r.erreursHier.slice(0, 6).map((e) => [esc(e.message), esc(e.fn)]), '') : '',
    r.emailsHier.length ? list(r.emailsHier.slice(0, 6).map((e) => [`E-mail non parti : ${esc(e.what)}`, esc(e.ref)]), '') : '',
    r.nettoyage ? para(`<span style="font-size:13px;">Nettoyage du stockage : ${esc(r.nettoyage)}</span>`) : '',
    r.parcours.length ? section('Parcours, 30 jours') : '',
    r.parcours.length ? list(r.parcours.map((p) => [esc(p.label), `<b style="color:${C.ink};">${n(p.n)}</b>`]), '') : '',
    `<tr><td style="padding:22px 0 0;">${btn(`${SITE}/tableau-de-bord.html`, 'Ouvrir le tableau de bord')}</td></tr>`,
  ].join('\n');
  const text = [
    title, '',
    watch.length ? `À surveiller : ${watch.join(' ; ')}` : 'Rien à surveiller ce matin.',
    `La journée d’hier : ${journee.map(([t, v]) => `${t.toLowerCase()} ${n(v)}`).join(' · ')}`,
    `Ventes : hier ${eur(r.ventes.cents)}${r.ventes.n == null ? '' : ` (${plural(r.ventes.n, 'commande payée', 'commandes payées')})`} ; 7 jours ${eur(r.ventes.d7.cents)} (${plural(r.ventes.d7.n, 'commande', 'commandes')})`,
    ...r.aPreparer.slice(0, 8).map((o) => `- ${o.ref}${o.express ? ' (express)' : ''}`),
    r.oeuvres ? `Œuvres créées hier : ${n(r.oeuvres.sans)} sans compte, ${n(r.oeuvres.avec)} avec compte (7 jours : ${n(r.oeuvres.sans7)} et ${n(r.oeuvres.avec7)})` : 'Compteurs d’œuvres pas encore en place.',
    `Œuvres enregistrées hier : ${n(r.enregistrees)}`,
    `Comptes créés hier : ${n(r.comptes.n)}`,
    ...r.comptes.liste.map((c) => `- ${c.email} (${c.via}${c.confirme ? '' : ', non confirmée'})`),
    ...(r.equipe.length ? ['L’équipe, hier :', ...r.equipe.map((l) => `- ${l.ref} ${l.what} (${l.who})`)] : []),
    ...r.erreursHier.map((e) => `Erreur : ${e.message} (${e.fn})`),
    ...r.emailsHier.map((e) => `E-mail non parti : ${e.what} ${e.ref}`),
    ...(r.nettoyage ? [`Nettoyage du stockage : ${r.nettoyage}`] : []),
    ...(r.parcours.length ? ['', 'Parcours, 30 jours :', ...r.parcours.map((p) => `- ${p.label} : ${n(p.n)}`)] : []),
    '', `Tableau de bord : ${SITE}/tableau-de-bord.html`,
  ].join('\n');
  return {
    subject: `Récapitulatif du ${shortDay(r.day)}`,
    html: page({ preheader: watch.length ? watch.join(' · ') : `Ventes hier : ${eur(r.ventes.cents)} · ${plural(r.comptes.n, 'nouveau compte', 'nouveaux comptes')}`, title, body, footnote: 'Chaque matin à 7 h 10, l’essentiel du tableau de bord de la veille.' }),
    text,
  };
}
