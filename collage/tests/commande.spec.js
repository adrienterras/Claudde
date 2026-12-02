// Commandes payées (Stripe) : le calcul côté serveur (supabase/functions/_shared/commande.js) — prix
// recalculés, livraison, session de paiement, signature des notifications.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const MOD = pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'commande.js')).href;
const load = () => import(MOD);
const MAILS = pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'emails.js')).href;
const cart = (o) => Object.assign({ product: 'print', finish: 'cadre', size: '50x70', qty: 1, W: 50, H: 70, frame: 'bois-noir', mat: true }, o);

test.describe('Commandes : calcul côté serveur', () => {
  test('le catalogue du serveur est celui de l’atelier (prix des tirages, fichier, guide, kit)', async () => {
    const m = await load();
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
    const grab = (re) => { const x = re.exec(src); expect(x, String(re)).not.toBeNull(); return Function(`return (${x[1]});`)(); };
    expect(m.PRICES).toEqual(grab(/const PRICES = (\{[\s\S]*?\n {2}\});/));
    expect(m.KIT_BASE).toBe(grab(/const KIT_BASE = (\d+);/));
    expect(m.KIT_OPTIONS).toEqual(grab(/const KIT_OPTIONS = (\{[^}]*\});/));
    expect(m.KIT_CANVAS).toEqual(grab(/const KIT_CANVAS = (\[[^;]*\]);/));
    // la livraison affichée dans le panier est celle que le serveur fait payer
    expect(m.SHIPPING).toEqual(grab(/const SHIPPING = (\{[\s\S]*?\n {2}\});/));
    for (const mode of ['domicile', 'express']) {
      expect(Object.keys(m.SHIPPING[mode].papier)).toEqual(Object.keys(m.PRICES.print.papier));
      expect(Object.keys(m.SHIPPING[mode].cadre)).toEqual(Object.keys(m.PRICES.print.cadre));
    }
  });

  test('un remboursement fait dans Stripe : en entier, la commande est annulée ; en partie, noté ; déjà annulée par le site, rien', async () => {
    const m = await import(MOD);
    const paid = { status: 'expediee' };
    expect(m.refundOf(paid, { amount: 15890, amount_refunded: 15890, refunded: true })).toEqual({ status: 'annulee', line: 'remboursée en entier depuis Stripe (158,90 €)' });
    expect(m.refundOf(paid, { amount: 15890, amount_refunded: 2000, refunded: false })).toEqual({ status: null, line: 'remboursement partiel depuis Stripe : 20,00 € sur 158,90 €' });
    expect(m.refundOf({ status: 'annulee' }, { amount: 100, amount_refunded: 100, refunded: true })).toBe(null);
    expect(m.refundOf({ status: 'attente_paiement' }, { amount: 100, amount_refunded: 100, refunded: true })).toBe(null);
    expect(m.refundOf(paid, { amount: 100, amount_refunded: 0 })).toBe(null);
    expect(m.refundOf(null, { amount: 100, amount_refunded: 100 })).toBe(null);
  });

  test('la page Tarifs publie les frais de livraison du catalogue (Colissimo et Chronopost, papier et encadré) et les délais', async () => {
    const m = await import(MOD);
    const html = require('fs').readFileSync(path.join(__dirname, '..', '..', 'landing', 'tarifs.html'), 'utf8');
    const eur = (v) => `${v.toFixed(2).replace('.', ',')} €`;
    for (const mode of ['domicile', 'express']) {
      const t = html.split(`data-mode="${mode}"`)[1].split('</table>')[0];
      const rows = [...t.matchAll(/<tr><td>([^<]+)<\/td><td class="p">([^<]+)<\/td><td class="p">([^<]+)<\/td><\/tr>/g)];
      expect(rows.map((r) => r[1])).toEqual(Object.keys(m.SIZES).map((k) => `${m.SIZES[k][0]} × ${m.SIZES[k][1]} cm`));
      rows.forEach((r, i) => {
        const size = Object.keys(m.SIZES)[i];
        expect([r[2], r[3]], `${mode} ${size}`).toEqual([eur(m.SHIPPING[mode].papier[size]), eur(m.SHIPPING[mode].cadre[size])]);
      });
    }
    expect(html).toContain(`plus ${m.SHIPPING.extra} € par tableau supplémentaire`);
    expect(html).toContain(`préparé en ${m.PREP_DAYS} jours ouvrés`);
    expect(html).toContain(`soit ${m.PREP_DAYS + m.DELIVERY.domicile.min} à ${m.PREP_DAYS + m.DELIVERY.domicile.max} jours ouvrés en tout`);
    expect(html).toContain(`soit ${m.PREP_DAYS + m.DELIVERY.express.max} jours ouvrés en tout`);
  });

  test('chaque article est vérifié, son prix recalculé ; la livraison : le plus cher à expédier, plus 5 € par article imprimé de plus', async () => {
    const m = await load();
    expect(m.normalizeItem(cart({ size: '99x99' }))).toBeNull();
    expect(m.normalizeItem(cart({ finish: 'toile' }))).toBeNull();
    expect(m.normalizeItem(cart({ product: 'constructor' }))).toBeNull();
    expect(m.normalizeItem(cart({ W: 2 }))).toBeNull();
    expect(m.normalizeItem(cart({ qty: 500 })).qty).toBe(20);
    expect(m.normalizeItem({ product: 'kit', qty: 3, W: 80, H: 80 }).qty).toBe(1);
    // le prix stocké dans le panier n'est jamais lu
    const items = m.orderItems([
      { id: 'a', name: 'Lou', meta: { cart: cart({ unit: 1, qty: 2 }) } },
      { id: 'b', name: 'Zoé', meta: { cart: { product: 'print', finish: 'papier', size: '21x30', qty: 1, W: 21, H: 30, margin: true } } },
      { id: 'c', name: 'Kit', meta: { cart: { product: 'kit', W: 80, H: 80, kit: { toile: true, colle: false, pinceau: true } } } },
      { id: 'd', name: 'HD', meta: { cart: { product: 'hd', size: '30x40', W: 30, H: 40 } } },
      { id: 'e', name: 'Faux', meta: { cart: cart({ size: '1x1' }) } },
      { id: 'f', name: 'Pas au panier', meta: {} },
    ]);
    expect(items.map((it) => [it.compId, it.unit, it.qty])).toEqual([['a', 129, 2], ['b', 39, 1], ['c', 45 + 45 + 6, 1], ['d', 29, 1]]);
    expect(items[0].label).toBe('Tableau encadré 50 × 70 cm, cadre bois noir, avec passe-partout (impression 40 × 50 cm)');
    expect(items[1].label).toBe('Affiche 21 × 30 cm, bordure blanche de 3 cm');
    const t = m.totals(items);
    // tirages : 2 × 50 × 70 encadré (24,90 €) et une affiche (9,90 €) → 24,90 + 2 × 5 ; le kit a sa livraison comprise
    expect(t.shipping).toBe(3490);
    expect(t.subtotal).toBe((129 * 2 + 39 + 96 + 29) * 100);
    expect(t.total).toBe(t.subtotal + 3490);
    expect(m.shippingCents(m.orderItems([{ id: 'x', name: 'x', meta: { cart: { product: 'hd', W: 30, H: 40 } } }]))).toBe(0);
    // deux modes : Colissimo (standard) d'abord, puis Chronopost express (34,90 € + 2 × 5 €)
    expect(m.deliveryOptions(items)).toEqual([{ mode: 'domicile', cents: 3490 }, { mode: 'express', cents: 4490 }]);
    expect(m.SHIPPING.relais).toBeUndefined();
    // un kit seul : livraison comprise, à domicile ; rien à livrer : aucun mode
    expect(m.deliveryOptions([items[2]])).toEqual([{ mode: 'domicile', cents: 0 }]);
    expect(m.deliveryOptions([items[3]])).toEqual([]);
  });

  test('le guide de découpe d’une commande : articles concernés, chemin, nom, pièces jointes sous la limite', async () => {
    const g = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'guides.js')).href);
    const order = { id: 'o-1', ref: 'AG-261128-X1', items: [{ product: 'print' }, { product: 'guide' }, { product: 'kit' }] };
    expect(g.guideItems(order).map((x) => x.index)).toEqual([1, 2]);
    expect(g.guidePath('o-1', 2)).toBe('o-1/guide-2.pdf');
    expect(g.guideFileName(order, 1)).toBe('guide-de-creation-AG-261128-X1-2.pdf');
    expect(g.guideFileName({ ref: 'AG-1', items: [{ product: 'guide' }] }, 0)).toBe('guide-de-creation-AG-1.pdf');
    const small = new Uint8Array([37, 80, 68, 70]);
    const att = g.guideAttachments(order, [{ index: 1, bytes: small }, { index: 2, bytes: null }, { index: 2, bytes: new Uint8Array(g.MAX_ATTACH + 1) }]);
    expect(att).toHaveLength(1);
    expect(att[0]).toEqual({ filename: 'guide-de-creation-AG-261128-X1-2.pdf', content: 'JVBERg==', content_type: 'application/pdf' });
  });

  test('sécurité : le guide d’un article ne vient que de son dossier ; un chemin du stockage ne sort jamais du stockage', async () => {
    const g = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'guides.js')).href);
    const s = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'supabase.js')).href);
    const uid = '0b6e1c2a-3f4d-4e5f-8a9b-0c1d2e3f4a5b', art = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    expect(g.guideSourceOk(`${uid}/${art}/guide.pdf`, uid)).toBe(true);
    // (une fiche du compte, écrite par le navigateur, peut contenir n'importe quel chemin)
    for (const bad of [`${uid}/../../../../../rest/v1/orders`, `${uid}/${art}/../../x/guide.pdf`, `${uid}/${art}/guide.pdf/..`, `autre/${art}/guide.pdf`,
      `${uid}/${art}/d0.png`, `${uid}/${art}/guide.pdf?x=1`, `${uid}//guide.pdf`, null, 42]) expect(g.guideSourceOk(bad, uid), String(bad)).toBe(false);
    expect(g.guideSourceOk(`${uid}/${art}/guide.pdf`, '.*')).toBe(false);
    expect(g.isPdf(new TextEncoder().encode('%PDF-1.7 …'))).toBe(true);
    expect(g.isPdf(new TextEncoder().encode('[{"ref":"AG-1"}]'))).toBe(false);
    expect(g.isPdf(null)).toBe(false);
    // les fonctions du stockage refusent « .. », « . » et les segments vides
    expect(s.safePath('u/a b/é.pdf')).toBe('u/a%20b/%C3%A9.pdf');
    for (const bad of ['u/../../rest/v1/orders', 'u/./x', 'u//x', '/u/x', 'u/x/', '..', 'u/a\\b', 'u/a\nb', '', null]) expect(() => s.safePath(bad), String(bad)).toThrow('chemin de fichier refusé');
    await expect(s.storageGet('drawings', `${uid}/../../../../../rest/v1/orders`)).rejects.toThrow('chemin de fichier refusé');
  });

  test('fichier HD préparé d’avance : les articles HD, les trois formats prêts, le lancement de la tâche GitHub, les e-mails', async () => {
    const h = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'imprimerie.js')).href);
    const e = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'emails.js')).href);
    const order = { id: '11111111-1111-4111-8111-111111111111', ref: 'AG-261130-HDHD', items: [{ product: 'print', title: 'A', label: 'Affiche', qty: 1, unit: 39 }, { product: 'hd', title: 'B', label: 'Fichier HD 50 × 70 cm', qty: 1, unit: 29 }], total_cents: 6800, subtotal_cents: 6800 };
    expect(h.hdIndexes(order)).toEqual([1]);
    expect(h.hdPath(order.id, 1, 'png')).toBe(`${order.id}/1.png`);
    expect(h.hdReady(order, ['1.jpg', '1.png'])).toBe(false);
    expect(h.hdReady(order, ['1.jpg', '1.png', '1.pdf', '0.jpg'])).toBe(true);
    expect(h.hdReady({ items: [{ product: 'print' }] }, ['0.jpg', '0.png', '0.pdf'])).toBe(false);
    // sans jeton : rien n'est lancé ; avec : la tâche « Fichier HD » de la branche publiée, pour cette commande
    expect(await h.dispatchHD(order.id, '')).toBe(false);
    const calls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => { calls.push([url, init]); return new Response(null, { status: 204 }); };
    try { expect(await h.dispatchHD(order.id, 'jeton')).toBe(true); } finally { globalThis.fetch = realFetch; }
    expect(calls[0][0]).toBe('https://api.github.com/repos/adrienterras/Claudde/actions/workflows/fichier-hd.yml/dispatches');
    expect(JSON.parse(calls[0][1].body)).toEqual({ ref: 'claude/children-drawings-art-app-kr5f77', inputs: { commande: order.id } });
    expect(calls[0][1].headers.Authorization).toBe('Bearer jeton');
    await expect(h.dispatchHD('pas-une-commande', 'jeton')).rejects.toThrow('commande inconnue');
    // les e-mails : confirmation d'un fichier HD seul, en préparation ; puis « Votre fichier HD est prêt »
    const hdOnly = Object.assign({}, order, { items: [order.items[1]], total_cents: 2900, hd_requested_at: '2026-11-30T10:00:00Z' });
    const c = e.customerEmail('payee', hdOnly, null, {});
    expect(c.text).toContain('Votre fichier HD est en préparation');
    expect(c.text).not.toContain('Nous allons imprimer');
    expect(c.html).not.toContain('Adresse de livraison');
    const ready = e.customerEmail('fichier_hd', hdOnly, null, {});
    expect(ready.subject).toBe('Votre fichier HD est prêt (AG-261130-HDHD)');
    expect(ready.text).toContain('JPEG, PNG ou PDF');
    expect(ready.html).toContain('Télécharger mon fichier HD');
    expect(ready.html).toContain('commandes.html#AG-261130-HDHD');
    // un guide trop lourd pour être joint : l'e-mail le dit (pas « joint ») ; annuler : depuis Mes commandes
    const guideOrder = Object.assign({}, order, { items: [{ product: 'guide', title: 'G', label: 'Guide DIY', qty: 1, unit: 29 }], total_cents: 2900 });
    const heavy = e.customerEmail('payee', guideOrder, null, { guides: 0, guidesLater: 1 });
    expect(heavy.text).toContain('trop lourd pour cet e-mail');
    expect(heavy.text).not.toContain('est joint');
    expect(e.customerEmail('payee', guideOrder, null, { guides: 1 }).text).toContain('est joint à cet e-mail');
    // un guide introuvable au paiement : envoyé à part, sans parler de poids
    const gone = e.customerEmail('payee', guideOrder, null, { guides: 0, guidesLater: 1, guidesAbsent: true });
    expect(gone.text).toContain('n’a pas pu être joint à cet e-mail : nous vous l’envoyons à part');
    expect(gone.text).not.toContain('trop lourd');
    // un kit : son guide part avec la confirmation, la commande ne s'annule plus en ligne
    const kitOrder = Object.assign({}, order, { items: [{ product: 'kit', title: 'K', label: 'Kit DIY', qty: 1, unit: 45 }], total_cents: 4500 });
    expect(e.customerEmail('payee', kitOrder, null, { guides: 1 }).text).toContain('ne s’annule donc plus en ligne');
    expect(e.customerEmail('payee', kitOrder, null, { guides: 0, guidesLater: 1 }).text).not.toContain('avec cet e-mail : la commande');
    expect(e.customerEmail('payee', order, null, {}).text).toContain('depuis Mes commandes');
    // le libellé du fichier HD dit la bordure blanche choisie
    const c2 = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'commande.js')).href);
    expect(c2.itemLabel({ product: 'hd', size: '50x70', W: 50, H: 70, margin: true })).toBe('Fichier HD 50 × 70 cm, bordure blanche de 3 cm');
    expect(c2.itemLabel({ product: 'hd', size: '50x70', W: 50, H: 70 })).toBe('Fichier HD 50 × 70 cm');
    // (sans préparation d'avance : téléchargé dans Mes commandes, fait dans le navigateur)
    expect(e.customerEmail('payee', Object.assign({}, hdOnly, { hd_requested_at: null }), null, {}).text).toContain('Votre fichier HD est prêt : téléchargez-le depuis Mes commandes');
  });

  test('récapitulatif du matin : 7 h 10 à Paris, une fois par jour ; les chiffres de la veille ; adresses masquées', async () => {
    const r = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'recap.js')).href);
    // l'heure de Paris : en hiver, 6 h 10 UTC = 7 h 10 (envoi) et 5 h 10 UTC = 6 h 10 (rien) ; en été, l'inverse
    expect(r.recapDue(null, new Date('2026-11-30T06:10:00Z'))).toBe(true);
    expect(r.recapDue(null, new Date('2026-11-30T05:10:00Z'))).toBe(false);
    expect(r.recapDue(null, new Date('2026-07-01T05:10:00Z'))).toBe(true);
    expect(r.recapDue(null, new Date('2026-07-01T06:10:00Z'))).toBe(false);
    // déjà parti ce matin : pas un second ; parti la veille : oui
    expect(r.recapDue({ at: '2026-11-30T06:10:05Z' }, new Date('2026-11-30T06:40:00Z'))).toBe(false);
    expect(r.recapDue({ at: '2026-11-29T06:10:05Z' }, new Date('2026-11-30T06:10:00Z'))).toBe(true);
    // adresses masquées
    expect(r.maskEmail('camille.martin@exemple.fr')).toBe('ca•••@exemple.fr');
    expect(r.maskEmail('jo@gmail.com')).toBe('j•••@gmail.com');
    expect(r.maskEmail('')).toBe('(adresse masquée)');
    // les chiffres de la veille (29 novembre), envoyés le 30 au matin
    const Y = '2026-11-29', T = '2026-11-30';
    const d = {
      ventes: { byDay: [{ d: Y, cents: 25800, n: 2 }, { d: T, cents: 999, n: 1 }], d7: { cents: 61700, n: 5 }, aPreparer: [{ ref: 'AG-261129-K7P2', delivery: 'express' }],
        equipe: [{ at: '2026-11-29T10:00:00Z', actor: 'Anastasia', action: 'passée « Expédiée »', ref: 'AG-261127-PREP' }, { at: '2026-11-28T10:00:00Z', actor: 'Léa', action: 'avant-hier', ref: 'AG-X' }] },
      activite: { comptes: { total: 47 }, byDay: [{ d: Y, comptes: 2, oeuvres: 4 }],
        derniers: [{ email: 'camille.martin@exemple.fr', at: '2026-11-29T08:00:00Z', via: 'google', confirme: true }, { email: 'ancien@exemple.fr', at: '2026-11-27T08:00:00Z', via: 'email', confirme: true }],
        usage: { sans: { d7: 31 }, avec: { d7: 9 }, byDay: [{ d: Y, sans: 7, avec: 2, panier: 3 }], parcours: [{ label: 'Comptes créés', n: 18 }] } },
      sante: { erreurs24: 1, erreurs: [{ at: '2026-11-29T22:00:00Z', fn: 'commande', message: 'boom' }], emails: [] },
    };
    const x = r.recapOf(d, new Date('2026-11-30T06:10:00Z'), { deploys: [
      { n: 745, status: 'success', title: 'Court…', full: 'Œuvres créées sans compte : comptées par la base', detail: '- un point', at: '2026-11-29T19:00:00Z' },
      { n: 746, status: 'success', title: 'Aujourd’hui', full: 'Aujourd’hui', detail: '', at: '2026-11-30T05:00:00Z' }] });
    // les mises en ligne de la veille seulement, avec leur titre entier et leur détail
    expect(x.deploys).toEqual([{ n: 745, status: 'success', title: 'Œuvres créées sans compte : comptées par la base', detail: '- un point', at: '2026-11-29T19:00:00Z', commits: [{ title: 'Œuvres créées sans compte : comptées par la base', detail: '- un point' }] }]);
    expect(x.day).toBe(Y);
    expect(x.ventes).toMatchObject({ cents: 25800, n: 2, d7: { cents: 61700, n: 5 } });
    expect(x.oeuvres).toMatchObject({ sans: 7, avec: 2, sans7: 31, avec7: 9 });
    expect(x.panier).toBe(3);
    expect(x.comptes.liste).toEqual([{ email: 'ca•••@exemple.fr', via: 'Google', confirme: true }]);
    expect(x.equipe.map((l) => l.ref)).toEqual(['AG-261127-PREP']);
    expect(x.erreursHier).toEqual([{ fn: 'commande', message: 'boom', at: '2026-11-29T22:00:00Z' }]);
    const mail = r.recapEmail(x);
    expect(mail.subject).toBe('Récapitulatif du 29 novembre');
    // l'accueil, en tête : du texte comme du HTML (avant le titre), et de l'aperçu dans la messagerie
    expect(mail.text.split('\n')[0]).toBe('Bonjour les ☀️☀️☀️ !');
    expect(mail.html.indexOf('Bonjour les ☀️☀️☀️\u00a0!')).toBeGreaterThan(-1);
    expect(mail.html.indexOf('Bonjour les ☀️☀️☀️\u00a0!')).toBeLessThan(mail.html.indexOf('Votre journée du', mail.html.indexOf('<body')));
    expect(mail.from).toBe('Atelier Gribouille <activite@ateliergribouille.art>');
    // les destinataires : l'équipe, ou la liste RECAP_TO (adresses séparées par des virgules)
    expect(r.recapRecipients('')).toEqual(['adrien@ateliergribouille.art', 'stan@ateliergribouille.art', 'anastasia@ateliergribouille.art']);
    expect(r.recapRecipients(' a@b.fr, pas-une-adresse ,c@d.fr')).toEqual(['a@b.fr', 'c@d.fr']);
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain('ca•••@exemple.fr');
      expect(part).not.toContain('camille.martin');
      expect(part).toContain('AG-261129-K7P2');
    }
    expect(mail.html).toContain('dimanche 29 novembre');
    expect(mail.html).toContain('Œuvres créées sans compte : comptées par la base');
    expect(mail.text).toContain('Œuvres créées : 9 (7 sans compte, 2 avec)');
    // toujours en clair, même quand la messagerie est en mode sombre
    expect(mail.html).toContain('color-scheme" content="light only"');
    // (sans les compteurs : un mot, pas d'erreur)
    expect(r.recapEmail(r.recapOf({}, new Date('2026-11-30T06:10:00Z'))).text).toContain('pas encore en place');
    // la recherche Google : absente sans la Search Console ; la veille, 7 et 28 jours, les recherches
    expect(r.recapOf({}, new Date('2026-11-30T06:10:00Z')).recherche).toBeNull();
    expect(mail.text).not.toContain('RECHERCHE GOOGLE');
    const byDay = Array.from({ length: 28 }, (_, i) => ({ d: new Date(Date.parse('2026-11-02T12:00:00Z') + i * 864e5).toISOString().slice(0, 10), clicks: i % 3, impressions: 40 }));
    const gsc = { d28: { clicks: 27, impressions: 1120, position: 14.64 }, prev: { clicks: 18 }, byDay, queries: [{ x: 'tableau dessins enfants', clicks: 6, impressions: 280 }, { x: '<b>x</b>', clicks: 1, impressions: 9 }] };
    const g = r.recapOf({}, new Date('2026-11-30T06:10:00Z'), { recherche: gsc }).recherche;
    expect(g.hier).toEqual({ clicks: byDay.find((x) => x.d === '2026-11-29').clicks, impressions: 40 });
    expect(g.d7.impressions).toBe(280);
    expect(g.evolution).toBe(50);
    const gm = r.recapEmail(r.recapOf({}, new Date('2026-11-30T06:10:00Z'), { recherche: gsc }));
    expect(gm.text).toContain('RECHERCHE GOOGLE');
    expect(gm.text).toContain('28 jours : 27 clics (+50 % par rapport aux 28 jours d’avant), position moyenne 14,6');
    expect(gm.html).toContain('Clics depuis Google hier');
    expect(gm.html).toContain('«&nbsp;tableau dessins enfants&nbsp;»');
    expect(gm.html).toContain('&lt;b&gt;x&lt;/b&gt;'); // (une recherche est du texte, jamais du code)
    // la Search Console n'a pas répondu : un mot à la place
    expect(r.recapEmail(r.recapOf({}, new Date('2026-11-30T06:10:00Z'), { recherche: { error: 'Recherche Google indisponible (403).' } })).text).toContain('Recherche Google indisponible (403).');
  });

  test('nettoyage du stockage : une fois par jour, par lots, au journal ; un effacement refusé s’arrête et se dit', async () => {
    const n = await import(pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'nettoyage.js')).href);
    const now = Date.parse('2026-11-28T20:00:00Z');
    expect(n.cleanupDue(null, now)).toBe(true);
    expect(n.cleanupDue({ at: '2026-11-28T08:00:00Z' }, now)).toBe(false);
    expect(n.cleanupDue({ at: '2026-11-27T19:00:00Z' }, now)).toBe(true);
    expect(n.sizeText(310 * 1024 ** 2)).toBe('310 Mo');
    expect(n.sizeText(1.2 * 1024 ** 3)).toBe('1,2 Go');
    const rows = Array.from({ length: 230 }, (_, i) => ({ name: `u/w/${i}.jpg`, size: 1024 ** 2 }));
    const calls = [], removed = [], logged = [];
    const rest = async (m, p, b) => { calls.push([m, p, b]); return rows; };
    const res = await n.cleanStorage({ rest, remove: async (bucket, paths) => { removed.push([bucket, paths.length]); }, journal: async (k, m) => { logged.push([k, m]); } });
    expect(calls[0]).toEqual(['POST', 'rpc/storage_unused', { p_days: 7, p_limit: 2000 }]);
    expect(removed).toEqual([['drawings', 100], ['drawings', 100], ['drawings', 30]]);
    expect(res.n).toBe(230);
    expect(logged).toEqual([['nettoyage', '230 fichiers inutilisés effacés (230 Mo libérés)']]);
    // rien à effacer : on le note quand même (sinon il repasserait à chaque ouverture)
    logged.length = 0;
    await n.cleanStorage({ rest: async () => [], remove: async () => { throw new Error('jamais'); }, journal: async (k, m) => { logged.push([k, m]); } });
    expect(logged).toEqual([['nettoyage', 'aucun fichier inutilisé']]);
    // un effacement refusé : l'erreur remonte (le tableau de bord l'inscrit au journal), rien n'est annoncé
    logged.length = 0;
    await expect(n.cleanStorage({ rest, remove: async () => { throw new Error('stockage (403)'); }, journal: async (k, m) => { logged.push([k, m]); } })).rejects.toThrow('403');
    expect(logged).toEqual([]);
  });

  test('la session de paiement : montants en centimes, adresse en France, livraison, retour sur le site', async () => {
    const m = await load();
    const items = m.orderItems([{ id: 'a', name: 'Lou', meta: { cart: cart({ qty: 2 }) } }, { id: 'd', name: 'HD', meta: { cart: { product: 'hd', W: 30, H: 40 } } }]);
    const p = new Map(m.checkoutParams({ order: { id: 'o-1', ref: 'AG-261125-AB12' }, items, email: 'lou@example.org', origin: 'https://evil.example' }));
    expect(p.get('mode')).toBe('payment');
    // le fichier HD : un seul exemplaire, même si le panier en demande plusieurs
    expect(m.orderItems([{ id: 'h', name: 'HD', meta: { cart: { product: 'hd', W: 30, H: 40, size: '30x40', qty: 5 } } }])[0].qty).toBe(1);
    expect(p.get('customer_email')).toBe('lou@example.org');
    expect(p.get('metadata[order_id]')).toBe('o-1');
    // la facture : faite par Stripe après le paiement, avec la référence de la commande
    expect(p.get('invoice_creation[enabled]')).toBe('true');
    expect(p.get('invoice_creation[invoice_data][custom_fields][0][value]')).toBe('AG-261125-AB12');
    expect(p.get('invoice_creation[invoice_data][metadata][order_id]')).toBe('o-1');
    expect(p.get('invoice_creation[invoice_data][description]')).toBe('Commande AG-261125-AB12 — Atelier Gribouille');
    // le lien de la facture : chez Stripe seulement, le PDF d'abord
    expect(m.invoiceLink({ invoice_pdf: 'https://pay.stripe.com/invoice/acct/x/pdf', hosted_invoice_url: 'https://invoice.stripe.com/i/acct/x' })).toBe('https://pay.stripe.com/invoice/acct/x/pdf');
    expect(m.invoiceLink({ invoice_pdf: null, hosted_invoice_url: 'https://invoice.stripe.com/i/acct/x' })).toBe('https://invoice.stripe.com/i/acct/x');
    expect(m.invoiceLink({ invoice_pdf: 'https://evil.example/stripe.com/x.pdf' })).toBeNull();
    expect(m.invoiceLink({ invoice_pdf: 'https://stripe.com.evil.example/x.pdf' })).toBeNull();
    expect(m.invoiceLink({ invoice_pdf: 'http://pay.stripe.com/x.pdf' })).toBeNull();
    expect(m.invoiceLink('in_123')).toBeNull(); // (la facture non dépliée)
    expect(m.INVOICE_STATUSES).not.toContain('attente_paiement');
    expect(p.get('line_items[0][price_data][unit_amount]')).toBe('12900');
    expect(p.get('line_items[0][quantity]')).toBe('2');
    expect(p.get('line_items[1][price_data][unit_amount]')).toBe('2900');
    expect(p.get('shipping_address_collection[allowed_countries][0]')).toBe('FR');
    expect(p.has('shipping_address_collection[allowed_countries][1]')).toBe(false); // (la France seulement)
    expect(p.get('custom_text[shipping_address][message]')).toBe('Livraison en France métropolitaine uniquement (Corse comprise).');
    expect(p.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]')).toBe('2990');
    expect(p.get('shipping_options[0][shipping_rate_data][metadata][mode]')).toBe('domicile');
    expect(p.get('shipping_options[0][shipping_rate_data][display_name]')).toBe('Colissimo, à domicile');
    expect(p.get('shipping_options[0][shipping_rate_data][delivery_estimate][maximum][value]')).toBe('8'); // (5 jours ouvrés de préparation + 2 à 3)
    // express : 34,90 € (50 × 70 encadré) + 5 €, en 24 h
    expect(p.get('shipping_options[1][shipping_rate_data][fixed_amount][amount]')).toBe('3990');
    expect(p.get('shipping_options[1][shipping_rate_data][metadata][mode]')).toBe('express');
    expect(p.get('shipping_options[1][shipping_rate_data][display_name]')).toBe('Chronopost express, à domicile (24 h après l’expédition)');
    expect(p.get('shipping_options[1][shipping_rate_data][delivery_estimate][minimum][value]')).toBe('6'); // (5 + 1)
    expect(p.has('shipping_options[2][shipping_rate_data][type]')).toBe(false);
    // une page de paiement abandonnée expire au bout de 31 minutes
    const at = new Map(m.checkoutParams({ order: { id: 'o', ref: 'R' }, items, now: 1795600000000 })).get('expires_at');
    expect(at).toBe(String(1795600000 + 31 * 60));
    // le récapitulatif écrit au-dessus du bouton Payer (Stripe replie le détail sur téléphone)
    expect(p.get('custom_text[submit][message]')).toBe('Votre commande : Lou — Tableau encadré 50 × 70 cm, cadre bois noir, avec passe-partout (impression 40 × 50 cm) × 2 : 258,00 € · HD — Fichier HD : 29,00 € · Livraison : Colissimo 29,90 € ou Chronopost express 39,90 € · Total : 316,90 € avec Colissimo');
    const many = m.orderItems(Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, name: `Œuvre numéro ${i} avec un titre assez long`, meta: { cart: cart() } })));
    expect(m.summary(many).length).toBeLessThanOrEqual(1200);
    expect(m.summary(many)).toMatch(/et \d+ autre\(s\) article\(s\) · Livraison : Colissimo .* · Total : /);
    // une origine inconnue revient sur le site
    expect(p.get('success_url')).toBe('https://ateliergribouille.art/commandes.html?commande=AG-261125-AB12'); // (la page Mes commandes du site)
    expect(p.get('cancel_url')).toBe('https://ateliergribouille.art/atelier/?panier');
    // sans rien à livrer : pas d'adresse demandée
    const digital = new Map(m.checkoutParams({ order: { id: 'o-2', ref: 'R' }, items: [items[1]], origin: 'https://ateliergribouille.pages.dev' }));
    expect(digital.has('shipping_address_collection[allowed_countries][0]')).toBe(false);
    expect(digital.get('success_url')).toBe('https://ateliergribouille.pages.dev/commandes.html?commande=R');
    expect(m.formBody([['a[b]', 'é & x']])).toBe('a%5Bb%5D=%C3%A9%20%26%20x');
    expect(m.orderRef(new Date('2026-11-25T10:00:00Z'), () => 0.5)).toMatch(/^AG-261125-[0-9A-Z]{4}$/);
  });

  test('une notification Stripe n’est acceptée qu’avec la bonne signature, récente', async () => {
    const m = await load();
    const secret = 'whsec_test_secret', body = '{"id":"evt_1","type":"checkout.session.completed"}', t = 1795600000;
    const sig = crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
    expect(await m.verifySignature(body, `t=${t},v1=${sig}`, secret, t + 10)).toBe(true);
    expect(await m.verifySignature(body, `t=${t},v0=abc,v1=${sig}`, secret, t)).toBe(true);
    expect(await m.verifySignature(body + ' ', `t=${t},v1=${sig}`, secret, t)).toBe(false);
    expect(await m.verifySignature(body, `t=${t},v1=${sig}`, 'whsec_autre', t)).toBe(false);
    expect(await m.verifySignature(body, `t=${t},v1=${sig}`, secret, t + 600)).toBe(false);
    expect(await m.verifySignature(body, '', secret, t)).toBe(false);
  });

  test('les e-mails des commandes : un par étape, sujets courts, lien de suivi selon le transporteur ; sans clé Resend, rien ne part', async () => {
    const e = await import(MAILS);
    const order = { ref: 'AG-261125-AB12', total_cents: 4890, shipping_cents: 990, delivery: 'domicile', items: [{ title: 'Courtepointe', label: 'Affiche 21 × 30 cm', qty: 1, unit: 39 }], customer: { name: 'Camille Martin', email: 'camille@example.org', phone: '+33600000000' }, shipping: { name: 'Camille Martin', address: { line1: '3 rue des Lilas', postal_code: '75011', city: 'Paris', country: 'FR' } } };
    const subjects = ['payee', 'en_preparation', 'expediee', 'livree', 'annulee'].map((st) => e.customerEmail(st, order).subject);
    expect(subjects).toEqual(['Commande AG-261125-AB12 confirmée', 'Commande AG-261125-AB12 en préparation', 'Commande AG-261125-AB12 expédiée', 'Commande AG-261125-AB12 livrée', 'Commande AG-261125-AB12 annulée']);
    subjects.forEach((x) => expect(x.length).toBeLessThan(60));
    const paid = e.customerEmail('payee', order);
    expect(paid.text).toContain('Bonjour Camille,');
    expect(paid.text).toContain('Courtepointe — Affiche 21 × 30 cm');
    expect(paid.text).toContain('Total : 48,90 € (dont 9,90 € de livraison)');
    expect(paid.html).toContain('https://ateliergribouille.art/commandes.html#AG-261125-AB12'); // (la page Mes commandes, sur cette commande)
    expect(paid.text).toContain('https://ateliergribouille.art/commandes.html#AG-261125-AB12');
    expect(e.shopEmail('nouvelle', order).html).toContain(`https://ateliergribouille.art/gestion-commandes.html#${order.ref}`); // (la page Gestion des commandes, sur cette commande)
    // l'accord du client pour montrer l'œuvre, dans l'e-mail de la boutique
    expect(e.shopEmail('nouvelle', Object.assign({}, order, { consent: true })).text).toContain('Partage de l’œuvre : accepté');
    expect(e.shopEmail('nouvelle', Object.assign({}, order, { consent: false })).text).toContain('Partage de l’œuvre : refusé');
    // la facture dans la confirmation : le lien Stripe, sinon Mes commandes ; un lien d'ailleurs jamais
    const inv = 'https://invoice.stripe.com/i/acct_1/test_x?s=ap';
    expect(e.customerEmail('payee', order, null, { invoice: inv }).html).toContain(inv);
    expect(e.customerEmail('payee', order, null, { invoice: inv }).text).toContain(`Votre facture : ${inv}`);
    expect(e.customerEmail('payee', order, null, { invoice: 'https://evil.example/f.pdf' }).html).not.toContain('evil.example');
    expect(e.customerEmail('payee', order, null).text).toContain('Votre facture est disponible dans Mes commandes');
    expect(e.customerEmail('expediee', order, null, { invoice: inv }).html).not.toContain(inv);
    // le guide de découpe joint (commandes Originaux) : la phrase, et le kit qui part par la poste
    expect(e.customerEmail('payee', order, null, { guides: 1 }).text).toContain('Votre guide de découpe est joint à cet e-mail');
    expect(e.customerEmail('payee', Object.assign({}, order, { items: [{ product: 'kit' }] }), null, { guides: 1 }).text).toContain('Votre kit vous sera expédié');
    expect(e.customerEmail('payee', order, null).text).not.toContain('guide de découpe');
    expect(e.guideEmail(order, 1).subject).toBe(`Votre guide de découpe (commande ${order.ref})`);
    // expédiée : le lien de suivi du transporteur
    const sent = e.customerEmail('expediee', Object.assign({}, order, { carrier: 'Colissimo', tracking: '6A12345678901' }));
    expect(sent.html).toContain('https://www.laposte.fr/outils/suivre-vos-envois?code=6A12345678901');
    expect(e.trackingUrl('Chronopost', 'XY 1')).toBe('https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=XY%201');
    expect(e.trackingUrl('Autre', '')).toBeNull();
    // les textes du client sont échappés dans le HTML
    expect(e.customerEmail('payee', Object.assign({}, order, { items: [{ title: '<b>x</b>', label: 'y', qty: 1 }] })).html).toContain('&lt;b&gt;x&lt;/b&gt;');
    // la boutique : nouvelle commande, avec le client et l'adresse
    const shop = e.shopEmail('nouvelle', Object.assign({}, order, { delivery: 'express' }));
    expect(shop.subject).toBe('Nouvelle commande AG-261125-AB12');
    expect(shop.text).toContain('Camille Martin · camille@example.org · +33600000000');
    expect(shop.text).toContain('EXPRESS (Chronopost 24 h) : Camille Martin, 3 rue des Lilas, 75011 Paris, France');
    // le gabarit : la frise d'avancement, le logo, le récapitulatif avec les prix, l'adresse
    expect(paid.html).toContain('https://ateliergribouille.art/img/logo-mark-80.png');
    expect(paid.html).toContain('Confirmée');
    expect(paid.html).toContain('Total TTC');
    expect(paid.html).toContain('Adresse de livraison');
    expect(paid.html).toContain('Merci pour votre commande\u00a0!');
    // le visuel de l'œuvre : la vignette jointe au message (image intégrée, jamais mise en ligne)
    const withVis = Object.assign({}, order, { items: [Object.assign({}, order.items[0], { compId: 'c1' })] });
    const vis = e.visualsOf(withVis, { c1: 'data:image/jpeg;base64,QUJD', autre: 'data:image/jpeg;base64,REVG' });
    expect(vis.attachments).toEqual([{ filename: 'oeuvre-1.jpg', content: 'QUJD', content_id: 'oeuvre-1' }]);
    const mail = e.customerEmail('payee', withVis, vis);
    expect(mail.html).toContain('src="cid:oeuvre-1"');
    expect(mail.attachments).toHaveLength(1);
    expect(e.shopEmail('nouvelle', withVis, vis).html).toContain('cid:oeuvre-1');
    // sans vignette (ou une adresse au lieu d'une image) : pas de visuel, pas de pièce jointe
    expect(e.visualsOf(withVis, { c1: 'https://exemple.org/x.jpg' }).attachments).toEqual([]);
    expect(e.customerEmail('payee', withVis).html).not.toContain('cid:');
    expect(e.shopEmail('annulee', order).subject).toBe('Annulation AG-261125-AB12');
    // sans clé : rien ne part, sans erreur
    expect(await e.send('x@example.org', paid, () => undefined)).toBe(false);
    expect(e.customerAddress({ email: 'compte@example.org' })).toBe('compte@example.org');
    expect(e.customerAddress(order)).toBe('camille@example.org');
  });
  test('le visuel d’un article commandé (Mes commandes, e-mails) : le cadre, le passe-partout ou la bordure, aux proportions réelles ; un seul calcul, partagé', async () => {
    const m = await load();
    const e = await import(MAILS);
    // les mesures sont celles de l'atelier (tirages, bordure, cadres)
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
    const frames = Function(`return (${/const PRINT_FRAMES = (\[[\s\S]*?\n {2}\]);/.exec(src)[1]});`)();
    expect(Object.fromEntries(frames.map((f) => [f.key, { print: f.print, mat: f.mat }]))).toEqual(m.PRINT_FRAMES);
    expect(frames.map((f) => [f.key, [f.w, f.h]])).toEqual(Object.entries(m.SIZES));
    expect(Number(/const MARGIN_CM = ([\d.]+);/.exec(src)[1])).toBe(m.MARGIN_CM);
    // encadré avec passe-partout (paysage) : le cadre 70 × 50, la fenêtre 50 × 40 au centre
    const plan = m.framePlan(m.normalizeItem(cart({ W: 70, H: 50 })));
    expect(plan).toEqual({ framed: true, mat: true, rgb: [38, 36, 34], profile: 1.5, outerW: 70, outerH: 50, artW: 50, artH: 40, padX: 10, padY: 5 });
    // affiche avec bordure blanche : la feuille, l'œuvre 3 cm en retrait ; fichier HD : l'œuvre seule
    expect(m.framePlan(m.normalizeItem({ product: 'print', finish: 'papier', size: '30x40', margin: true, W: 30, H: 40 }))).toMatchObject({ framed: false, outerW: 30, outerH: 40, artW: 24, artH: 34, padX: 3, padY: 3 });
    expect(m.framePlan(m.normalizeItem({ product: 'hd', size: '30x40', W: 30, H: 40 }))).toBeNull();
    // l'e-mail : la teinte du cadre autour de l'œuvre, l'image à sa largeur seule (jamais étirée)
    const html = e.framedHtml(m.normalizeItem(cart({ W: 70, H: 50 })), 'cid:oeuvre-1', 260);
    expect(html).toContain('background:#262422');
    expect(html).toMatch(/<img src="cid:oeuvre-1" width="\d+"[^>]*height:auto/);
    expect(html).not.toMatch(/<img[^>]*height="/);
    expect(e.framedHtml({ product: 'print', finish: 'papier', size: '30x40', W: 30, H: 40 }, 'cid:x', 60)).not.toContain('#262422');
    const order = { ref: 'AG-1', total_cents: 13890, shipping_cents: 990, items: [Object.assign(m.normalizeItem(cart({ frame: 'bois-clair' })), { compId: 'c1', title: 'Lou', label: 'x', unit: 129 })] };
    expect(e.customerEmail('payee', order, e.visualsOf(order, { c1: 'data:image/jpeg;base64,QUJD' })).html).toContain('background:#d4b892');
    // la page Mes commandes du site se sert du même module (publié sous le nom commande-partage.js)
    const build = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'preparer-site.sh'), 'utf8');
    expect(build).toContain('cp supabase/functions/_shared/commande.js _site/commande-partage.js');
    expect(fs.readFileSync(path.join(__dirname, '..', '..', 'landing', 'commandes.js'), 'utf8')).toMatch(/import\(`\.\/commande-partage\.js/);
    expect(m.trackingUrl('Chronopost', 'XY1')).toMatch(/chronopost\.fr.*XY1/);
    expect(e.trackingUrl).toBe(m.trackingUrl);
  });
});

// Partager une œuvre (supabase/functions/_shared/partage.js) : la copie reçue
test.describe('Partage : la copie reçue, côté serveur', () => {
  const MOD_P = pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'partage.js')).href;
  test('les fichiers vont dans le dossier de la personne, sous le même nom ; la fiche ne garde rien de l’original (lien, commande, panier)', async () => {
    const p = await import(MOD_P);
    const meta = {
      v: 3, n: 2, work: true, frozen: true, share: { token: 'x'.repeat(24), expires: '2099-01-01' }, order: { ref: 'AG' }, fromWork: 'w0',
      drawings: [
        { name: 'a', file: 'own/w1/k1.jpg', pieceEdits: [null, { mask: 'own/w1/m.png' }], saved: { page: { data: 'own/w1/s1-page.jpg' }, atlases: [{ data: 'own/w1/s1-a0.png' }] } },
        { name: 'b', file: 'own/w1/k1.jpg' }, // (deux sujets d'une même feuille : un seul fichier)
        { name: 'c', file: 'own/old/k1.jpg' }, // (même nom dans un autre dossier : renommé)
      ],
    };
    const { copies, meta: out } = p.receivedCopy(meta, 'own', 'me', 'NEW', 'tok', new Date('2026-11-26T10:00:00Z'));
    expect(copies).toEqual([
      ['own/w1/k1.jpg', 'me/NEW/k1.jpg'], ['own/w1/m.png', 'me/NEW/m.png'], ['own/w1/s1-page.jpg', 'me/NEW/s1-page.jpg'],
      ['own/w1/s1-a0.png', 'me/NEW/s1-a0.png'], ['own/old/k1.jpg', 'me/NEW/2-k1.jpg'],
    ]);
    expect(out.drawings.map((d) => d.file)).toEqual(['me/NEW/k1.jpg', 'me/NEW/k1.jpg', 'me/NEW/2-k1.jpg']);
    expect(out.drawings[0].pieceEdits[1].mask).toBe('me/NEW/m.png');
    expect(out.drawings[0].saved.atlases[0].data).toBe('me/NEW/s1-a0.png');
    expect(out).toMatchObject({ work: true, sharedFrom: 'tok', date: '2026-11-26T10:00:00.000Z', v: 3 });
    ['share', 'order', 'fromWork', 'frozen'].forEach((k) => expect(out[k]).toBeUndefined());
    expect(meta.drawings[0].file).toBe('own/w1/k1.jpg'); // (l'original n'est pas touché)
    // le lien : valable 7 jours au plus, désactivable
    expect(p.shareValid({ token: 'a'.repeat(22), expires: new Date(Date.now() + 1e6).toISOString() })).toBe(true);
    expect(p.shareValid({ token: 'a'.repeat(22), expires: new Date(Date.now() - 1).toISOString() })).toBe(false);
    expect(p.shareValid({ token: 'a'.repeat(22), expires: '2099-01-01', revoked: true })).toBe(false);
    expect(p.shareValid({ token: 'a/b', expires: '2099-01-01' })).toBe(false);
    // jamais plus de 7 jours devant lui : une date lointaine écrite à la main ne fait pas un lien sans fin
    expect(p.shareValid({ token: 'a'.repeat(22), expires: '2099-01-01' })).toBe(false);
    expect(p.shareValid({ token: 'a'.repeat(22), expires: new Date(Date.now() + 6.5 * 864e5).toISOString() })).toBe(true);
    expect(p.shareValid({ token: 'a'.repeat(22), expires: new Date(Date.now() + 20 * 864e5).toISOString() })).toBe(false);
    // le jeton d'un nouveau lien : tiré par le serveur, 24 caractères sûrs dans une adresse, jamais deux fois le même
    const s1 = p.newShare(), s2 = p.newShare();
    expect(s1.token).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(s1.token).not.toBe(s2.token);
    expect(p.shareValid(s1)).toBe(true);
    expect(Math.round((new Date(s1.expires) - new Date(s1.at)) / 864e5)).toBe(7);
    expect(p.shareReusable(s1)).toBe(true);
    expect(p.shareReusable({ token: s1.token, expires: new Date(Date.now() + 3600e3).toISOString() })).toBe(false); // (moins d'un jour : un nouveau lien)
  });
});

test.describe('Tableau de bord : les sources extérieures, côté serveur', () => {
  const TAB = pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'tableau.js')).href;
  test('mode du paiement, mises en ligne GitHub, audience Umami (deux formes de réponse), 30 jours à l’heure de Paris', async () => {
    const t = await import(TAB);
    expect(t.stripeMode('sk_live_abc')).toBe('live');
    expect(t.stripeMode('rk_test_abc')).toBe('test');
    expect(t.stripeMode('')).toBeNull();
    expect(t.stripeMode('pk_live_abc')).toBeNull(); // (une clé publique n'est pas la clé du serveur)
    const runs = { workflow_runs: [
      { run_number: 713, display_title: 'Tests : plus de réimport\nsuite', status: 'completed', conclusion: 'success', updated_at: '2026-11-27T12:25:23Z',
        head_commit: { message: 'Tests : plus de réimport, et un titre bien plus long que ce qui tient dans la ligne du tableau de bord\n\n- un point\n- un autre point\n\nCo-Authored-By: Quelqu’un <x@example.org>\nClaude-Session: https://example.org/s' } },
      { run_number: 714, display_title: 'En cours', status: 'in_progress', conclusion: null, run_started_at: '2026-11-27T13:00:00Z' },
      { run_number: 712, display_title: 'Raté', status: 'completed', conclusion: 'failure' },
    ] };
    expect(t.deploysOf(runs)).toEqual([
      { n: 713, title: 'Tests : plus de réimport', full: 'Tests : plus de réimport, et un titre bien plus long que ce qui tient dans la ligne du tableau de bord', detail: '- un point\n- un autre point', status: 'success', at: '2026-11-27T12:25:23Z', sha: null, base: null },
      { n: 714, title: 'En cours', full: 'En cours', detail: '', status: 'in_progress', at: '2026-11-27T13:00:00Z', sha: null, base: null },
      { n: 712, title: 'Raté', full: 'Raté', detail: '', status: 'failure', at: null, sha: null, base: null },
    ]);
    expect(t.deploysOf(null)).toEqual([]);
    // les mises en ligne montrées : toutes celles du jour (heure de Paris), au moins les 5 dernières
    const day = (n, at) => ({ n, at });
    const now = new Date('2026-11-30T23:30:00Z'); // (le 1er décembre à Paris)
    const many = [...Array(8)].map((_, i) => day(100 - i, `2026-11-30T23:${String(20 - i).padStart(2, '0')}:00Z`)).concat([day(90, '2026-11-30T22:30:00Z'), day(89, '2026-11-30T20:00:00Z'), day(88, null)]);
    expect(t.deploysToday(many, now).map((d) => d.n)).toEqual([100, 99, 98, 97, 96, 95, 94, 93]);
    expect(t.deploysToday(many.slice(8), now).map((d) => d.n)).toEqual([90, 89, 88]); // (aucune aujourd'hui : les dernières)
    expect(t.deploysToday(null, now)).toEqual([]);
    // tous les enregistrements d'une mise en ligne : depuis la dernière réussie (une annulée ne compte pas)
    const chain = { workflow_runs: [
      { run_number: 766, display_title: 'C', status: 'in_progress', head_sha: 'ccc', head_commit: { message: 'C' } },
      { run_number: 765, display_title: 'B', status: 'completed', conclusion: 'cancelled', head_sha: 'bbb', head_commit: { message: 'B' } },
      { run_number: 764, display_title: 'A', status: 'completed', conclusion: 'success', head_sha: 'aaa', head_commit: { message: 'A' } },
    ] };
    const list = t.deploysOf(chain);
    expect(list.map((d) => d.base)).toEqual(['aaa', 'aaa', null]);
    const asked = [];
    const full = await t.withCommits(list, async (base, head) => {
      asked.push(`${base}...${head}`);
      return { commits: head === 'ccc' ? [{ commit: { message: 'B : le premier\n\ndétail de B\n\nCo-Authored-By: X <x@y>' } }, { commit: { message: 'C : le second' } }] : [] };
    });
    expect(asked).toEqual(['aaa...ccc', 'aaa...bbb']);
    expect(full[0].commits).toEqual([{ title: 'C : le second', detail: '' }, { title: 'B : le premier', detail: 'détail de B' }]);
    expect(full[1].commits).toEqual([{ title: 'B', detail: '' }]); // (comparaison vide : le dernier enregistrement)
    expect(full[2].commits).toEqual([{ title: 'A', detail: '' }]); // (pas de base : idem)
    expect((await t.withCommits([list[0]], async () => { throw new Error('GitHub'); }))[0].commits).toEqual([{ title: 'C', detail: '' }]);
    // la clé de lecture refusée (permission « Actions » seule) : la comparaison est refaite sans clé
    const calls = [];
    const fakeFetch = async (url, o) => { calls.push([url, !!o.headers.Authorization]); return o.headers.Authorization ? { ok: false, status: 403 } : { ok: true, json: async () => ({ commits: [] }) }; };
    expect(await t.githubCompare('aaa', 'ccc', { Accept: 'x', Authorization: 'Bearer k' }, fakeFetch)).toEqual({ commits: [] });
    expect(calls).toEqual([['https://api.github.com/repos/adrienterras/Claudde/compare/aaa...ccc', true], ['https://api.github.com/repos/adrienterras/Claudde/compare/aaa...ccc', false]]);
    await expect(t.githubCompare('a', 'b', { Authorization: 'Bearer k' }, async () => ({ ok: false, status: 500 }))).rejects.toThrow('500');
    // les jours : 30, du plus ancien à aujourd'hui, à l'heure de Paris (23 h 30 UTC = le lendemain à Paris)
    const days = t.lastDays(new Date('2026-11-27T23:30:00Z'));
    expect(days).toHaveLength(30);
    expect(days[29]).toBe('2026-11-28');
    expect(days[0]).toBe('2026-10-30');
    // Umami : valeurs simples ou { value } ; visiteurs par jour depuis « sessions »
    const a = t.audienceOf({
      stats7: { visitors: { value: 612 }, pageviews: { value: 2140 } }, stats30: { visitors: 2380, pageviews: 8710 },
      series: { sessions: [{ x: `${days[29]} 00:00:00`, y: 41 }, { x: `${days[0]} 00:00:00`, y: 7 }] },
      pages: [{ x: '/', y: 3120 }, { x: '/atelier/', y: 2480 }], sources: [{ x: null, y: 12 }], pays: [{ x: 'FR', y: 2010 }],
    }, days);
    expect(a.d7).toEqual({ visitors: 612, pageviews: 2140 });
    expect(a.d30).toEqual({ visitors: 2380, pageviews: 8710 });
    expect(a.byDay).toHaveLength(30);
    expect(a.byDay[29]).toEqual({ d: days[29], visitors: 41 });
    expect(a.byDay[0].visitors).toBe(7);
    expect(a.byDay[10].visitors).toBe(0);
    expect(a.pages).toEqual([{ x: '/', n: 3120 }, { x: '/atelier/', n: 2480 }]);
    expect(a.sources).toEqual([{ x: '', n: 12 }]);
    expect(a.pays).toEqual([{ x: 'FR', n: 2010 }]);
  });

  const GSC = pathToFileURL(path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'recherche.js')).href;
  test('Search Console : jeton signé par la clé du compte de service, 28 jours comparés aux 28 d’avant, recherches, pages, appareils ; erreurs lisibles', async () => {
    const g = await import(GSC);
    const now = Date.parse('2026-12-02T10:00:00Z');
    // la clé : le fichier JSON de Google, tel quel ; incomplète, refusée
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const json = JSON.stringify({ type: 'service_account', client_email: 'tableau-de-bord@atelier-gribouille.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
    expect(g.serviceAccountOf('pas du json')).toBeNull();
    expect(g.serviceAccountOf('{"client_email":"x"}')).toBeNull();
    const sa = g.serviceAccountOf(json);
    expect(sa.email).toBe('tableau-de-bord@atelier-gribouille.iam.gserviceaccount.com');
    // le jeton : une assertion RS256 vérifiable avec la clé publique, lecture seule
    let sent = null;
    const token = await g.googleToken(sa, async (url, o) => { sent = { url, body: o.body }; return { ok: true, json: async () => ({ access_token: 'ya29.jeton' }) }; }, now);
    expect(token).toBe('ya29.jeton');
    expect(sent.url).toBe('https://oauth2.googleapis.com/token');
    const assertion = new URLSearchParams(sent.body).get('assertion');
    const [h, pl, sig] = assertion.split('.');
    const claims = JSON.parse(Buffer.from(pl, 'base64url').toString());
    expect(claims).toMatchObject({ iss: sa.email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', exp: claims.iat + 3600 });
    expect(crypto.verify('sha256', Buffer.from(`${h}.${pl}`), publicKey, Buffer.from(sig, 'base64url'))).toBe(true);
    // les jours : 56 lus, jusqu'à la veille ; 28 montrés
    expect(g.periodOf(now)).toEqual({ start: '2026-10-07', end: '2026-12-01' });
    const q = g.queriesOf(now);
    expect(q.byDate).toMatchObject({ startDate: '2026-10-07', endDate: '2026-12-01', dimensions: ['date'], dataState: 'all' });
    expect(q.queries).toMatchObject({ startDate: '2026-11-04', dimensions: ['query'] });
    const res = g.searchOf({
      byDate: { rows: [
        { keys: ['2026-10-10'], clicks: 2, impressions: 100, position: 20 },
        { keys: ['2026-11-20'], clicks: 3, impressions: 100, position: 10 },
        { keys: ['2026-11-30'], clicks: 1, impressions: 300, position: 6 },
      ] },
      queries: { rows: [{ keys: ['dessins enfants tableau'], clicks: 3, impressions: 120, position: 7.24 }] },
      pages: { rows: [{ keys: ['https://ateliergribouille.art/idees-dessins-enfants.html'], clicks: 2, impressions: 80, position: 9 }] },
      devices: { rows: [{ keys: ['MOBILE'], clicks: 3, impressions: 300 }, { keys: ['DESKTOP'], clicks: 1, impressions: 100 }] },
    }, now);
    expect(res.from).toBe('2026-11-04');
    expect(res.to).toBe('2026-12-01');
    expect(res.d28).toEqual({ clicks: 4, impressions: 400, ctr: 0.01, position: 7 }); // (position pondérée par les impressions)
    expect(res.prev).toEqual({ clicks: 2, impressions: 100, ctr: 0.02, position: 20 });
    expect(res.byDay).toHaveLength(28);
    expect(res.byDay[27]).toEqual({ d: '2026-12-01', clicks: 0, impressions: 0 });
    expect(res.byDay.find((d) => d.d === '2026-11-30')).toEqual({ d: '2026-11-30', clicks: 1, impressions: 300 });
    expect(res.queries).toEqual([{ x: 'dessins enfants tableau', clicks: 3, impressions: 120, position: 7.2 }]);
    expect(res.pages[0].x).toBe('/idees-dessins-enfants.html');
    expect(res.devices.map((d) => d.x)).toEqual(['Téléphone', 'Ordinateur']);
    // tout, avec un faux Google : sans clé, un message ; accès refusé, l'adresse du compte à ajouter
    expect((await g.searchConsole(() => '', null, now)).error).toContain('GSC_SERVICE_ACCOUNT');
    const env = (k) => (k === 'GSC_SERVICE_ACCOUNT' ? json : '');
    const asked = [];
    const google = (status) => async (url, o) => {
      if (url.includes('oauth2')) return { ok: true, json: async () => ({ access_token: 't' }) };
      asked.push([url, JSON.parse(o.body).dimensions[0], o.headers.Authorization]);
      return { ok: status === 200, status, json: async () => ({ rows: [] }) };
    };
    const ok = await g.searchConsole(env, google(200), now);
    expect(ok.d28.clicks).toBe(0);
    expect(asked.map((a) => a[1]).sort()).toEqual(['date', 'device', 'page', 'query']);
    expect(asked[0][0]).toBe('https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Aateliergribouille.art/searchAnalytics/query');
    expect(asked[0][2]).toBe('Bearer t');
    await expect(g.searchConsole(env, google(403), now)).rejects.toThrow('tableau-de-bord@atelier-gribouille.iam.gserviceaccount.com');
  });
});
