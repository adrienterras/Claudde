// Fonction « fichier-hd » : le fichier HD acheté seul, préparé d'avance (voir _shared/imprimerie.js).
// - { id, action: 'pret' } : appelée par la tâche GitHub une fois les fichiers rangés ; sans compte, elle ne
//   fait que constater : si tous les fichiers de la commande sont dans le stockage et que ce n'est pas
//   déjà fait, la commande est notée prête (hd_ready_at) et le client reçoit l'e-mail « Votre fichier HD
//   est prêt ». Rien d'autre ne peut en sortir.
// - { id, action: 'relancer' } : le client (sa commande) ou l'équipe relance la préparation, si elle n'est
//   pas prête et n'a pas été lancée dans les 10 dernières minutes.
// - { id, action: 'renvoyer' } : l'équipe renvoie au client l'e-mail « Votre fichier HD est prêt ».
// - { id, action: 'fichiers' } : le client (sa commande payée) : les formats prêts de chaque article.
// - { id, action: 'telecharger', index, format, name } : le client : le téléchargement noté d'abord (la
//   commande ne s'annule plus en ligne ; fichiers HD et guides seuls : livrée), puis un lien signé de
//   10 minutes. Le stockage « fichiers-hd » n'est lisible directement que par l'équipe : aucun fichier
//   ne sort sans que le téléchargement soit noté.
import { ORIGINS } from '../_shared/commande.js';
import { customerEmail, customerAddress, send, visualsOf } from '../_shared/emails.js';
import { rest, userOf, staffOf, replier, thumbsOf, storageList, storageSign } from '../_shared/supabase.js';
import { journal, journalFrom, errText } from '../_shared/journal.js';
import { orderLog } from '../_shared/historique.js';
import { HD_BUCKET, HD_FORMATS, HD_RETRY_MS, hdIndexes, hdPath, hdReady, dispatchHD } from '../_shared/imprimerie.js';

journalFrom('fichier-hd');
const PAID = ['payee', 'en_preparation', 'expediee', 'livree'];

Deno.serve(async (req) => {
  const { cors, reply } = replier(req, ORIGINS);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'méthode non permise' });
  let ref = '';
  try {
    const body = await req.json().catch(() => ({}));
    const id = String(body.id || '');
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply(400, { error: 'commande inconnue' });
    const [order] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [];
    if (!order || !hdIndexes(order).length || !PAID.includes(order.status)) return reply(404, { error: 'commande inconnue' });
    ref = order.ref;
    const ready = async () => hdReady(order, await storageList(HD_BUCKET, id));

    if (body.action === 'pret') {
      if (order.hd_ready_at) return reply(200, { ready: true });
      if (!(await ready())) return reply(200, { ready: false });
      // (une seule fois, même si deux appels se croisent)
      const won = await rest('PATCH', `orders?id=eq.${id}&hd_ready_at=is.null`, { hd_ready_at: new Date().toISOString() }, 'return=representation');
      if (!won || !won.length) return reply(200, { ready: true });
      await orderLog(id, null, 'fichier HD prêt (préparé automatiquement)', 'l’atelier');
      const saved = won[0];
      // (déjà téléchargé, fait dans le navigateur entre-temps : pas d'e-mail « prêt »)
      if (saved.hd_downloaded_at) return reply(200, { ready: true });
      await send(customerAddress(saved), customerEmail('fichier_hd', saved, visualsOf(saved, await thumbsOf(saved))));
      return reply(200, { ready: true });
    }

    // l'équipe renvoie au client l'e-mail « Votre fichier HD est prêt » (les fichiers sont là)
    if (body.action === 'renvoyer') {
      const staff = await staffOf(req);
      if (!staff) return reply(403, { error: 'réservé à l’équipe, connectée avec la double authentification' });
      if (!order.hd_ready_at && !(await ready())) return reply(409, { error: 'le fichier HD n’est pas encore prêt : relancez la préparation' });
      const ok = await send(customerAddress(order), customerEmail('fichier_hd', order, visualsOf(order, await thumbsOf(order))));
      // (un e-mail qui n'est pas parti n'est pas annoncé « renvoyé »)
      if (!ok) return reply(502, { error: 'l’e-mail n’a pas pu partir : réessayez dans un instant' });
      await orderLog(id, staff, 'e-mail « fichier HD prêt » renvoyé au client');
      return reply(200, { mailed: ok });
    }

    // le client : les formats prêts, puis le téléchargement (noté avant de donner le lien)
    if (body.action === 'fichiers' || body.action === 'telecharger') {
      const user = await userOf(req);
      if (!user) return reply(401, { error: 'connexion requise' });
      if (order.user_id !== user.id) return reply(404, { error: 'commande inconnue' });
      const names = await storageList(HD_BUCKET, id);
      if (body.action === 'fichiers') {
        const files: Record<string, string[]> = {};
        names.forEach((n: string) => { const m = /^(\d+)\.(jpg|png|pdf)$/.exec(n); if (m) (files[m[1]] = files[m[1]] || []).push(m[2]); });
        return reply(200, { files });
      }
      const index = Number(body.index);
      const format = String(body.format || '');
      if (!hdIndexes(order).includes(index) || !HD_FORMATS.includes(format)) return reply(400, { error: 'fichier inconnu' });
      const path = hdPath(id, index, format);
      if (!names.includes(path.split('/')[1])) return reply(409, { error: 'votre fichier HD n’est pas encore prêt : réessayez dans quelques minutes' });
      let saved = order;
      if (!order.hd_downloaded_at) {
        // (rien d'autre à livrer : fichiers HD et guides seulement ; une seule fois, et seulement si la
        // commande n'a pas changé entre-temps : une annulation qui se croise l'emporte)
        const only = (order.items || []).every((it: any) => it && (it.product === 'hd' || it.product === 'guide'));
        const status = only && order.status === 'payee' ? 'livree' : order.status;
        const at = new Date().toISOString();
        const won = await rest('PATCH', `orders?id=eq.${id}&status=eq.${order.status}&hd_downloaded_at=is.null`, { hd_downloaded_at: at, updated_at: at, status }, 'return=representation');
        if (won && won.length) {
          saved = won[0];
          await orderLog(id, user, status === 'livree' && order.status === 'payee' ? 'fichier HD téléchargé par le client : livrée' : 'fichier HD téléchargé par le client', 'le client');
        } else {
          const [now] = (await rest('GET', `orders?id=eq.${id}&select=*`)) || [];
          if (!now || !PAID.includes(now.status)) return reply(409, { error: 'cette commande a changé (annulée) : rechargez la page' });
          saved = now;
        }
      }
      const name = String(body.name || '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80) || `${order.ref}-HD.${format}`;
      const url = await storageSign(HD_BUCKET, path, 600, name);
      return reply(200, { url, status: saved.status, hd_downloaded_at: saved.hd_downloaded_at });
    }

    if (body.action === 'relancer') {
      const user = await userOf(req);
      if (!user) return reply(401, { error: 'connexion requise' });
      const staff = await staffOf(req);
      if (!staff && order.user_id !== user.id) return reply(404, { error: 'commande inconnue' });
      if (order.hd_ready_at || (await ready())) return reply(409, { error: 'votre fichier HD est déjà prêt : rechargez la page' });
      const last = order.hd_requested_at ? Date.parse(order.hd_requested_at) : 0;
      if (last && Date.now() - last < HD_RETRY_MS) return reply(429, { error: 'votre fichier HD est en préparation : patientez quelques minutes' });
      if (!(await dispatchHD(id, Deno.env.get('GITHUB_TOKEN_ACTIONS') || ''))) return reply(503, { error: 'la préparation automatique n’est pas disponible : faites le fichier sur cet appareil' });
      await rest('PATCH', `orders?id=eq.${id}`, { hd_requested_at: new Date().toISOString() });
      await orderLog(id, staff || user, 'fichier HD : préparation relancée', staff && order.user_id !== staff.id ? '' : 'le client');
      return reply(200, { requested: true });
    }
    return reply(400, { error: 'action inconnue' });
  } catch (e) {
    console.error(e);
    await journal('erreur', `fichier HD : ${errText(e)}`, ref || undefined);
    return reply(500, { error: 'le fichier HD n’a pas pu être préparé : réessayez dans un instant' });
  }
});
