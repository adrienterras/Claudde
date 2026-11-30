// Le fichier HD acheté seul, fabriqué d'avance (« l'imprimerie ») : au paiement, le serveur lance la tâche
// « Fichier HD » de GitHub Actions (.github/workflows/fichier-hd.yml), qui ouvre l'atelier dans un vrai
// navigateur, fait les fichiers (JPEG, PNG, PDF à 300 dpi) depuis l'œuvre commandée et les range dans le
// bucket privé « fichiers-hd » (<commande>/<n° de l'article>.<format>) ; le client les télécharge dans Mes
// commandes. Partagé par la fonction de paiement (stripe-webhook) et la fonction « fichier-hd ».
import { GITHUB_REPO, GITHUB_BRANCH } from './tableau.js';

export const HD_BUCKET = 'fichiers-hd';
export const HD_FORMATS = ['jpg', 'png', 'pdf'];
export const HD_WORKFLOW = 'fichier-hd.yml';
// (une préparation lancée il y a moins de 10 minutes : on ne la relance pas)
export const HD_RETRY_MS = 10 * 60e3;

// les articles « Fichier HD » d'une commande (leurs numéros)
export const hdIndexes = (order) => ((order && order.items) || []).map((it, i) => (it && it.product === 'hd' ? i : -1)).filter((i) => i >= 0);
export const hdPath = (orderId, index, format) => `${orderId}/${index}.${format}`;
// tous les fichiers de tous les articles HD sont là (names : les fichiers du dossier de la commande)
export function hdReady(order, names) {
  const have = new Set(names || []);
  const idx = hdIndexes(order);
  return idx.length > 0 && idx.every((i) => HD_FORMATS.every((f) => have.has(`${i}.${f}`)));
}

// lance la tâche « Fichier HD » pour cette commande (jeton GitHub au seul droit « Actions » sur le dépôt :
// secret GITHUB_TOKEN_ACTIONS) ; false sans jeton, une erreur si GitHub refuse
export async function dispatchHD(orderId, token) {
  if (!token) return false;
  if (!/^[0-9a-f-]{36}$/.test(String(orderId))) throw new Error('commande inconnue');
  const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${HD_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'atelier-gribouille-imprimerie', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: GITHUB_BRANCH, inputs: { commande: orderId } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`GitHub refuse de lancer le fichier HD : ${r.status} ${(await r.text()).slice(0, 200)}`);
  return true;
}
