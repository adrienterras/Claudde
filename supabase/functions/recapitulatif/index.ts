// Fonction « recapitulatif » : l'e-mail du matin à l'équipe (voir _shared/recap.js). Appelée par la
// tâche planifiée de la base (pg_cron, voir schema.sql) ; sans compte ni jeton : elle n'envoie qu'aux
// adresses de l'équipe, une fois par jour au plus, entre 7 h et 8 h à Paris. Rien n'est renvoyé à
// l'appelant que « envoyé » ou « rien à faire ».
import { rest } from '../_shared/supabase.js';
import { send } from '../_shared/emails.js';
import { recapDue, recapOf, recapEmail, recapRecipients } from '../_shared/recap.js';
import { journal, journalFrom, errText } from '../_shared/journal.js';
import { lastCleanup } from '../_shared/nettoyage.js';
import { deploysOf, withCommits, githubCompare, GITHUB_REPO, GITHUB_BRANCH } from '../_shared/tableau.js';
import { searchConsole } from '../_shared/recherche.js';

journalFrom('recapitulatif');
const env = (k: string) => Deno.env.get(k) || '';

// les mises en ligne récentes (GitHub, assez pour couvrir la veille) ; une panne n'empêche pas l'e-mail
async function deploys() {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'atelier-gribouille-recap', 'X-GitHub-Api-Version': '2022-11-28' };
  const token = env('GITHUB_TOKEN_LECTURE');
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/pages.yml/runs?per_page=40&branch=${encodeURIComponent(GITHUB_BRANCH)}`, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`api.github.com : ${r.status}`);
  // (chacune avec tous les enregistrements qu'elle publie ; seules celles de la veille sont dans l'e-mail)
  const list = deploysOf(await r.json(), 40);
  const since = Date.now() - 2 * 864e5;
  const recent = list.filter((d) => d.at && Date.parse(d.at) > since);
  return withCommits(recent, (base: string, head: string) => githubCompare(base, head, headers));
}

Deno.serve(async (req) => {
  if (req.method !== 'POST' && req.method !== 'GET') return new Response('méthode non permise', { status: 405 });
  try {
    const last = ((await rest('GET', 'site_events?kind=eq.recap&select=at&order=at.desc&limit=1')) || [])[0] || null;
    if (!recapDue(last)) return Response.json({ ok: true, sent: false });
    // (noté avant l'envoi : deux appels rapprochés n'envoient pas deux e-mails)
    await rest('POST', 'site_events', { kind: 'recap', fn: 'recapitulatif', message: 'récapitulatif du matin' }, 'return=minimal');
    const [d, runs, nettoyage, recherche] = await Promise.all([
      rest('POST', 'rpc/admin_dashboard', {}),
      deploys().then((list) => ({ list }), (e) => ({ error: errText(e) })),
      lastCleanup(rest).catch(() => null),
      // (la recherche Google, si la Search Console est branchée ; une panne n'empêche pas l'e-mail)
      env('GSC_SERVICE_ACCOUNT') ? searchConsole(env).catch((e) => ({ error: `Recherche Google indisponible (${errText(e)}).` })) : Promise.resolve(null),
    ]);
    const mail = recapEmail(recapOf(d || {}, new Date(), { deploys: (runs as any).list || [], deployError: (runs as any).error || null, nettoyage, recherche }));
    if (env('RECAP_FROM')) mail.from = env('RECAP_FROM');
    const ok = await send(recapRecipients(env('RECAP_TO')), mail);
    return Response.json({ ok: true, sent: ok });
  } catch (e) {
    console.error(e);
    await journal('erreur', `récapitulatif du matin : ${errText(e)}`);
    return Response.json({ ok: false }, { status: 500 });
  }
});
