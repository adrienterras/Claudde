// Fonction « commande-annuler » : annule une commande et la rembourse (Stripe).
// - le client, pour sa propre commande, tant qu'elle est « payée » (pas encore en préparation : les
//   œuvres sont personnalisées, une fois lancées elles ne s'annulent plus) et que le fichier HD acheté
//   n'a pas été téléchargé (hd_downloaded_at) ;
// - l'administrateur (double authentification), tant qu'elle n'est pas expédiée.
// Le statut passe d'abord à « annulée » (une seule fois, même si deux demandes se croisent), puis le
// remboursement part ; s'il échoue, la commande revient à son statut. E-mails : client et boutique.
import { ORIGINS } from '../_shared/commande.js';
import { customerEmail, customerAddress, shopEmail, shopAddress, send, visualsOf } from '../_shared/emails.js';
import { rest, userOf, staffOf, replier, thumbsOf } from '../_shared/supabase.js';
import { journal, journalFrom, errText } from '../_shared/journal.js';
import { orderLog, cancelLine } from '../_shared/historique.js';

journalFrom('commande-annuler');

const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') || '';

Deno.serve(async (req) => {
  const { cors, reply } = replier(req, ORIGINS);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'méthode non permise' });
  try {
    const user = await userOf(req);
    if (!user) return reply(401, { error: 'connexion requise' });
    const admin = await staffOf(req); // (l'administrateur ou l'équipe, rôle « tableau » : jusqu'à l'expédition)
    const body = await req.json().catch(() => ({}));
    const id = String(body.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply(400, { error: 'commande inconnue' });
    const [order] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [];
    if (!order || (!admin && order.user_id !== user.id)) return reply(404, { error: 'commande inconnue' });
    // le fichier HD acheté déjà téléchargé : contenu numérique fourni, le client n'annule plus (l'équipe, si)
    // le guide de découpe : envoyé au client avec la confirmation, il ne se rend pas ; la commande ne
    // s'annule plus en ligne (l'équipe, si)
    if (!admin && (order.items || []).some((it: any) => it && (it.product === 'guide' || it.product === 'kit'))) return reply(409, { error: 'le guide de découpe de cette commande vous a déjà été envoyé : elle ne peut plus être annulée en ligne, écrivez-nous à contact@ateliergribouille.art' });
    if (!admin && order.hd_downloaded_at) return reply(409, { error: 'le fichier HD de cette commande a déjà été téléchargé : elle ne peut plus être annulée en ligne, écrivez-nous à contact@ateliergribouille.art' });
    const allowed = admin ? ['payee', 'en_preparation'] : ['payee'];
    if (!allowed.includes(order.status)) {
      return reply(409, { error: order.status === 'annulee' ? 'commande déjà annulée' : 'cette commande est déjà en préparation : elle ne peut plus être annulée en ligne, écrivez-nous à contact@ateliergribouille.art' });
    }
    // (le statut d'abord, à condition qu'il n'ait pas changé entre-temps)
    const at = new Date().toISOString();
    // (le client : seulement si le fichier HD n'a pas été téléchargé entre-temps)
    const done = await rest('PATCH', `orders?id=eq.${id}&status=eq.${order.status}${admin ? '' : '&hd_downloaded_at=is.null'}`, { status: 'annulee', updated_at: at }, 'return=representation');
    if (!done || !done.length) return reply(409, { error: 'la commande vient de changer : rechargez la page' });
    // le remboursement, entier
    if (order.payment_intent) {
      // (Stripe injoignable, ou réponse illisible : la commande revient à son statut, rien n'est perdu ;
      // un nouvel essai réutilise la même clé d'idempotence, jamais deux remboursements)
      let r: Response | null = null, refund: any = null, failure = '';
      try {
        r = await fetch('https://api.stripe.com/v1/refunds', {
          method: 'POST',
          headers: { Authorization: `Bearer ${STRIPE_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `refund-${id}` },
          body: `payment_intent=${encodeURIComponent(order.payment_intent)}&metadata[order_id]=${encodeURIComponent(id)}&metadata[ref]=${encodeURIComponent(order.ref)}`,
          signal: AbortSignal.timeout(20000),
        });
        refund = await r.json();
        if (!r.ok) failure = `Stripe refuse le remboursement : ${(refund && refund.error && refund.error.message) || r.status}`;
      } catch (e) {
        failure = `Stripe ne répond pas : ${errText(e)}`;
      }
      if (failure) {
        await rest('PATCH', `orders?id=eq.${id}&status=eq.annulee`, { status: order.status, updated_at: new Date().toISOString() }).catch((e: unknown) => console.error(e));
        console.error('Stripe', failure);
        await journal('erreur', failure, order.ref);
        return reply(502, { error: 'le remboursement n’a pas pu être fait : la commande n’est pas annulée, réessayez dans un instant' });
      }
      await rest('PATCH', `orders?id=eq.${id}`, { refund: refund.id, cancelled_at: at });
    } else {
      await rest('PATCH', `orders?id=eq.${id}`, { cancelled_at: at });
    }
    const [saved] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [done[0]];
    // l'historique : l'équipe sous son nom ; le client, comme « le client »
    await orderLog(id, admin || user, cancelLine(order, !!order.payment_intent), admin && order.user_id !== admin.id ? '' : 'le client');
    const vis = visualsOf(saved, await thumbsOf(saved));
    await send(customerAddress(saved), customerEmail('annulee', saved, vis));
    if (!admin) await send(shopAddress(), shopEmail('annulee', saved, vis));
    return reply(200, { order: saved });
  } catch (e) {
    console.error(e);
    await journal('erreur', errText(e));
    return reply(500, { error: 'l’annulation n’a pas abouti : réessayez dans un instant' });
  }
});
