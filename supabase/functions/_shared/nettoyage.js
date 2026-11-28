// Le nettoyage du stockage : les fichiers des dessins qu'aucune fiche n'utilise plus (fonction SQL
// storage_unused : ni œuvre, ni article du panier, ni commande, ni œuvre reçue, ni export ne cite leur
// chemin, et rien n'a bougé depuis CLEAN_MIN_DAYS jours) sont effacés avec l'API Storage, par lots ; le
// résultat va au journal (kind « nettoyage »), que le tableau de bord affiche. Une fois par jour au plus,
// lancé par l'ouverture du tableau de bord (rien à programmer). Les dépendances sont passées en paramètre
// (testable hors de Supabase).
export const CLEAN_BUCKET = 'drawings';
export const CLEAN_EVERY_MS = 24 * 3600e3;
export const CLEAN_MIN_DAYS = 7;
export const CLEAN_MAX = 2000;
export const CLEAN_BATCH = 100;

// le dernier nettoyage inscrit au journal (ou null)
export async function lastCleanup(rest) {
  const rows = await rest('GET', 'site_events?kind=eq.nettoyage&select=at,message&order=at.desc&limit=1');
  return (rows && rows[0]) || null;
}
export const cleanupDue = (last, now = Date.now()) => !last || !(now - new Date(last.at).getTime() < CLEAN_EVERY_MS);

export const sizeText = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go` : `${Math.round(bytes / 1024 ** 2)} Mo`);

// rest(method, path, body) ; remove(bucket, paths) : efface ou lève une erreur ; journal(kind, message)
export async function cleanStorage({ rest, remove, journal }) {
  const rows = (await rest('POST', 'rpc/storage_unused', { p_days: CLEAN_MIN_DAYS, p_limit: CLEAN_MAX })) || [];
  let n = 0, bytes = 0;
  for (let i = 0; i < rows.length; i += CLEAN_BATCH) {
    const batch = rows.slice(i, i + CLEAN_BATCH).filter((r) => r && typeof r.name === 'string' && r.name.includes('/'));
    if (!batch.length) continue;
    await remove(CLEAN_BUCKET, batch.map((r) => r.name));
    n += batch.length;
    bytes += batch.reduce((t, r) => t + (Number(r.size) || 0), 0);
  }
  const more = rows.length >= CLEAN_MAX ? ' ; la suite au prochain passage' : '';
  const message = n ? `${n} fichier${n > 1 ? 's' : ''} inutilisé${n > 1 ? 's' : ''} effacé${n > 1 ? 's' : ''} (${sizeText(bytes)} libérés)${more}` : 'aucun fichier inutilisé';
  await journal('nettoyage', message);
  return { n, bytes, message };
}
