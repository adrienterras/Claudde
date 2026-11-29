// Fonction « recapitulatif » : l'e-mail du matin à la boutique (voir _shared/recap.js). Appelée par la
// tâche planifiée de la base (pg_cron, voir schema.sql) ; sans compte ni jeton : elle n'envoie qu'à
// l'adresse de la boutique, une fois par jour au plus, entre 7 h et 8 h à Paris. Rien n'est renvoyé à
// l'appelant que « envoyé » ou « rien à faire ».
import { rest } from '../_shared/supabase.js';
import { send, shopAddress } from '../_shared/emails.js';
import { recapDue, recapOf, recapEmail } from '../_shared/recap.js';
import { journal, journalFrom, errText } from '../_shared/journal.js';

journalFrom('recapitulatif');
const env = (k: string) => Deno.env.get(k) || '';

Deno.serve(async (req) => {
  if (req.method !== 'POST' && req.method !== 'GET') return new Response('méthode non permise', { status: 405 });
  try {
    const last = ((await rest('GET', 'site_events?kind=eq.recap&select=at&order=at.desc&limit=1')) || [])[0] || null;
    if (!recapDue(last)) return Response.json({ ok: true, sent: false });
    // (noté avant l'envoi : deux appels rapprochés n'envoient pas deux e-mails)
    await rest('POST', 'site_events', { kind: 'recap', fn: 'recapitulatif', message: 'récapitulatif du matin' }, 'return=minimal');
    const d = await rest('POST', 'rpc/admin_dashboard', {});
    const mail = recapEmail(recapOf(d || {}));
    const ok = await send(env('RECAP_TO') || shopAddress(), mail);
    return Response.json({ ok: true, sent: ok });
  } catch (e) {
    console.error(e);
    await journal('erreur', `récapitulatif du matin : ${errText(e)}`);
    return Response.json({ ok: false }, { status: 500 });
  }
});
