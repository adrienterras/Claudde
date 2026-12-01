// Fonction « stripe-webhook » : Stripe y annonce les paiements. Paiement reçu : la commande passe
// « payée » (adresse de livraison et coordonnées gardées) et ses œuvres quittent le panier, marquées
// commandées (figées, gardées hors de la purge) ; page de paiement abandonnée : la commande aussi.
// Chaque notification est vérifiée (signature, secret STRIPE_WEBHOOK_SECRET) ; une notification reçue
// deux fois ne change rien de plus.
import { verifySignature, orderTrace, invoiceLink, refundOf } from '../_shared/commande.js';
import { customerEmail, customerAddress, shopEmail, shopAddress, send, visualsOf } from '../_shared/emails.js';
import { rest, thumbsOf, storageGet, storagePut } from '../_shared/supabase.js';
import { orderLog } from '../_shared/historique.js';
import { GUIDE_PRODUCTS, guidePath, guideAttachments, guideSourceOk, isPdf } from '../_shared/guides.js';
import { journal, journalFrom, errText } from '../_shared/journal.js';
import { hdIndexes, dispatchHD } from '../_shared/imprimerie.js';

journalFrom('stripe-webhook');

const SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') || '';
const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') || '';

// le mode de livraison choisi sur la page de paiement (domicile, express) : relu chez Stripe, avec le tarif
async function delivery(session: any) {
  try {
    const r = await fetch(`https://api.stripe.com/v1/checkout/sessions/${session.id}?expand[]=shipping_cost.shipping_rate`, { headers: { Authorization: `Bearer ${STRIPE_KEY}` } });
    if (!r.ok) return null;
    const s = await r.json();
    const rate = s.shipping_cost && s.shipping_cost.shipping_rate;
    return (rate && rate.metadata && rate.metadata.mode) || null;
  } catch (e) { return null; }
}

// le lien de la facture Stripe de la session (faite après le paiement : invoice_creation), ou null ; jamais
// bloquant pour la confirmation de commande
async function invoiceOf(session: any): Promise<string | null> {
  try {
    const id = typeof session.invoice === 'string' ? session.invoice : session.invoice && session.invoice.id;
    if (!id || !STRIPE_KEY) return null;
    const r = await fetch(`https://api.stripe.com/v1/invoices/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${STRIPE_KEY}` }, signal: AbortSignal.timeout(10000) });
    return r.ok ? invoiceLink(await r.json()) : null;
  } catch (e) { console.error('facture', e); return null; }
}
// la dernière étape du paiement, notée à l'historique : une notification renvoyée par Stripe après une
// erreur en cours de route reprend la suite (paniers, guides, fichier HD, e-mails) si elle manque
const CONFIRMED = 'e-mail de confirmation envoyé au client';
async function paid(session: any) {
  const id = session.metadata && session.metadata.order_id;
  if (!id) return;
  const [order] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [];
  if (!order) return; // (inconnue)
  if (order.status !== 'attente_paiement') {
    // (déjà payée par cette même session : la suite est reprise seulement si elle n'a pas abouti, et pas
    // pendant qu'une première notification la fait encore, dans les 2 premières minutes)
    if (order.status !== 'payee' || !order.paid_at || Date.now() - Date.parse(order.paid_at) < 120e3) return;
    if ((session.payment_intent || null) !== (order.payment_intent || null)) return;
    const done = await rest('GET', `order_log?order_id=eq.${id}&action=eq.${encodeURIComponent(CONFIRMED)}&select=id&limit=1`);
    if (done && done.length) return;
    await journal('erreur', 'paiement : la suite reprise après une erreur (paniers, guides, fichier HD, e-mails)', order.ref);
    return afterPayment(session, order, order.paid_at);
  }
  const at = new Date().toISOString();
  const shipping = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details || null;
  const won = await rest('PATCH', `orders?id=eq.${id}&status=eq.attente_paiement`, {
    status: 'payee', paid_at: at, payment_intent: session.payment_intent || null,
    total_cents: session.amount_total ?? order.total_cents,
    shipping, customer: session.customer_details || null,
    shipping_cents: session.shipping_cost ? session.shipping_cost.amount_total : order.shipping_cents,
    delivery: session.shipping_cost ? await delivery(session) : null,
  }, 'return=representation');
  // (une notification reçue deux fois, en même temps : seule la première passe, la seconde s'arrête là)
  if (!won || !won.length) return;
  await orderLog(id, null, 'payée', 'le client');
  await afterPayment(session, order, at);
}
async function afterPayment(session: any, order: any, at: string) {
  const id = order.id;
  // les œuvres commandées : hors du panier, figées, avec la trace de la commande
  const guides: { index: number, bytes: Uint8Array | null }[] = [];
  for (const [index, it] of (order.items || []).entries()) {
    const [row] = (await rest('GET', `compositions?id=eq.${it.compId}&user_id=eq.${order.user_id}&select=id,name,meta`)) || [];
    if (!row) continue;
    // le guide de découpe (articles Guide et Kit) : rangé avec la commande, pour l'e-mail et pour l'équipe
    if (GUIDE_PRODUCTS.includes(it.product) && row.meta && guideSourceOk(row.meta.guide, order.user_id)) {
      try {
        let bytes = await storageGet('drawings', row.meta.guide);
        if (bytes && !isPdf(bytes)) { await journal('erreur', 'guide de découpe : le fichier n’est pas un PDF', order.ref); bytes = null; }
        if (bytes) await storagePut('impressions', guidePath(order.id, index), bytes, 'application/pdf');
        guides.push({ index, bytes });
      } catch (e) { console.error('guide', e); await journal('erreur', `guide de découpe : ${errText(e)}`, order.ref); }
    }
    const meta = Object.assign({}, row.meta);
    delete meta.cart;
    meta.ordered = true;
    meta.order = orderTrace(it, order, at, order.consent);
    await rest('PATCH', `compositions?id=eq.${row.id}`, { meta, name: `${order.ref} · ${it.title}`.slice(0, 80) });
  }
  // le fichier HD acheté : sa préparation est lancée tout de suite (GitHub Actions, voir _shared/imprimerie.js) ;
  // sans jeton ou si GitHub refuse, le client peut le faire dans son navigateur depuis Mes commandes
  if (hdIndexes(order).length && !order.hd_requested_at) {
    try {
      if (await dispatchHD(id, Deno.env.get('GITHUB_TOKEN_ACTIONS') || '')) await rest('PATCH', `orders?id=eq.${id}`, { hd_requested_at: new Date().toISOString() });
    } catch (e) { console.error('fichier HD', e); await journal('erreur', `fichier HD : ${errText(e)}`, order.ref); }
  }
  // les guides attendus mais introuvables (œuvre effacée, fichier manquant ou illisible) : l'équipe est
  // prévenue, le client aussi (envoyé à part), et la commande n'est pas dite livrée
  const absent = (order.items || []).filter((it: any, i: number) => it && GUIDE_PRODUCTS.includes(it.product) && !guides.some((g) => g.index === i && g.bytes)).length;
  if (absent) await journal('erreur', `guide de découpe absent au paiement (${absent}) : à refaire depuis l’atelier (Outils de l’équipe) et à envoyer au client`, order.ref);
  // une commande de guides seulement : rien à préparer ni à expédier, le guide part avec la confirmation ;
  // elle est livrée tout de suite (et ne s'annule plus en ligne : voir commande-annuler)
  if (!absent && (order.items || []).length && (order.items || []).every((it: any) => it && it.product === 'guide')) {
    await rest('PATCH', `orders?id=eq.${id}&status=eq.payee`, { status: 'livree', updated_at: new Date().toISOString() });
    await orderLog(id, null, 'guide envoyé avec la confirmation : livrée', 'l’atelier');
  }
  // les e-mails : la confirmation au client, la nouvelle commande à la boutique (sans clé Resend : rien)
  const [saved] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [];
  if (saved) {
    const vis = visualsOf(saved, await thumbsOf(saved));
    // (les guides joints : sous la limite des pièces jointes ; un guide trop lourd est dit au client, et
    // signalé à l'équipe, qui l'envoie à part)
    const attached = guideAttachments(saved, guides);
    const missing = guides.filter((g) => g.bytes).length - attached.length;
    if (missing > 0) await journal('erreur', `guide de découpe trop lourd pour l’e-mail de confirmation (${missing}) : à envoyer à part`, saved.ref);
    const mail = customerEmail('payee', saved, vis, { invoice: await invoiceOf(session), guides: attached.length, guidesLater: missing + absent, guidesAbsent: absent > 0 });
    if (mail) mail.attachments = (mail.attachments || []).concat(attached);
    await send(customerAddress(saved), mail);
    await orderLog(id, null, CONFIRMED, 'l’atelier');
    await send(shopAddress(), shopEmail('nouvelle', saved, vis));
  }
}

// un remboursement fait directement dans Stripe (tableau de bord Stripe) : la commande le suit
async function refunded(charge: any) {
  const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent && charge.payment_intent.id;
  if (!pi || !/^pi_[A-Za-z0-9]+$/.test(pi)) return;
  const [order] = (await rest('GET', `orders?payment_intent=eq.${pi}&select=*`)) || [];
  const r = refundOf(order, charge);
  if (!r) return;
  if (!r.status) { await orderLog(order.id, null, r.line, 'Stripe'); return; }
  const won = await rest('PATCH', `orders?id=eq.${order.id}&status=eq.${order.status}`, { status: r.status, updated_at: new Date().toISOString() }, 'return=representation');
  if (!won || !won.length) return; // (changée entre-temps : annulée par le site, par exemple)
  await orderLog(order.id, null, r.line, 'Stripe');
  const saved = won[0];
  await send(customerAddress(saved), customerEmail('annulee', saved, visualsOf(saved, await thumbsOf(saved))));
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('méthode non permise', { status: 405 });
  const payload = await req.text();
  if (!(await verifySignature(payload, req.headers.get('Stripe-Signature'), SECRET))) return new Response('signature refusée', { status: 400 });
  try {
    const event = JSON.parse(payload);
    const session = event.data && event.data.object;
    if (event.type === 'checkout.session.completed' && session.payment_status === 'paid') await paid(session);
    else if (event.type === 'checkout.session.async_payment_succeeded') await paid(session);
    else if (event.type === 'charge.refunded') await refunded(session);
    else if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
      const id = session.metadata && session.metadata.order_id;
      if (id) await rest('PATCH', `orders?id=eq.${id}&status=eq.attente_paiement`, { status: 'abandonnee' });
    }
    return new Response(JSON.stringify({ received: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    await journal('erreur', errText(e));
    // (une erreur : Stripe renverra la notification plus tard)
    return new Response('erreur', { status: 500 });
  }
});
