// Accès à la base depuis une fonction Supabase (Deno), avec la clé serveur : l'API REST (PostgREST) et
// l'API d'authentification, sans bibliothèque. La clé serveur ne quitte jamais la fonction.
const env = (k) => (globalThis.Deno ? Deno.env.get(k) : undefined) || '';

export const SUPABASE_URL = env('SUPABASE_URL');
// clé serveur : la nouvelle (sb_secret_…, liste JSON fournie aux fonctions) d'abord ; l'ancienne
// (service_role, un JWT) seulement à défaut. Les anciennes clés peuvent alors être désactivées dans
// Supabase (Settings → API Keys → Legacy API keys) sans arrêter les fonctions.
const SECRET_KEY = (() => {
  try { const k = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}'); return k.default || Object.values(k)[0] || ''; } catch (e) { return ''; }
})();
export const SERVICE_KEY = SECRET_KEY || env('SUPABASE_SERVICE_ROLE_KEY');
// (pour le tableau de bord : quelle clé sert)
export const SERVICE_KEY_KIND = SECRET_KEY ? 'secret' : SERVICE_KEY ? 'legacy' : '';

const serverHeaders = (extra) => Object.assign(
  { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
  SERVICE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SERVICE_KEY}` } : {},
  extra || {},
);

export async function rest(method, path, body, prefer) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: serverHeaders(prefer ? { Prefer: prefer } : null), body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`base de données (${r.status}) : ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// le chemin d'un fichier du stockage, pour une adresse : jamais « .. » ni « . » ni segment vide. Un chemin
// venu d'une fiche du compte (écrite par le navigateur) et contenant « .. » sortirait sinon du stockage
// (l'adresse est normalisée avant l'envoi) vers n'importe quelle API Supabase, avec la clé serveur
export function safePath(path) {
  const parts = typeof path === 'string' ? path.split('/') : [];
  if (!parts.length || parts.some((p) => !p || p === '.' || p === '..' || /[\\\u0000-\u001f]/.test(p))) throw new Error('chemin de fichier refusé');
  return parts.map(encodeURIComponent).join('/');
}
// un fichier du stockage, avec la clé serveur : lu (octets, ou null s'il manque) et écrit (remplacé)
export async function storageGet(bucket, path) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${safePath(path)}`, { headers: serverHeaders() });
  if (r.status === 404 || r.status === 400) return null;
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
  return new Uint8Array(await r.arrayBuffer());
}
export async function storagePut(bucket, path, bytes, type) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${safePath(path)}`, {
    method: 'POST', headers: serverHeaders({ 'Content-Type': type, 'x-upsert': 'true' }), body: bytes,
  });
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
}

// le compte qui appelle (jeton de session envoyé par l'atelier), ou null
export async function userOf(req) {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token || token === SERVICE_KEY) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

// le compte qui appelle, s'il a l'un de ces rôles (écrits par le serveur dans app_metadata) et s'est
// connecté avec la double authentification (niveau aal2 du jeton, comme public.is_admin()) ; sinon null
async function withRole(req, roles) {
  const u = await userOf(req);
  if (!u || !(u.app_metadata && roles.includes(u.app_metadata.atelier_role))) return null;
  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    return claims.aal === 'aal2' ? u : null;
  } catch (e) { return null; }
}
// l'administrateur (tous les pouvoirs)
export const adminOf = (req) => withRole(req, ['admin']);
// l'équipe : l'administrateur, ou un compte au rôle « tableau » — le tableau de bord et la gestion des
// commandes (statuts, suivi, annulation et remboursement), jamais les autres œuvres des clients
export const staffOf = (req) => withRole(req, ['admin', 'tableau']);
export const dashboardOf = staffOf;

// la réponse JSON d'une fonction appelée par l'atelier, avec les en-têtes CORS du site
export function replier(req, origins) {
  const origin = req.headers.get('Origin') || '';
  const cors = {
    'Access-Control-Allow-Origin': origins.includes(origin) ? origin : origins[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  return { cors, reply: (status, data) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } }) };
}

// les vignettes des œuvres d'une commande (pour le visuel des e-mails) : { [compId]: data URL }
export async function thumbsOf(order) {
  const ids = [...new Set((order.items || []).map((it) => it.compId).filter((x) => /^[0-9a-f-]{36}$/.test(String(x))))];
  if (!ids.length) return {};
  try {
    const rows = (await rest('GET', `compositions?id=in.(${ids.join(',')})&select=id,thumb`)) || [];
    return Object.fromEntries(rows.filter((r) => r.thumb).map((r) => [r.id, r.thumb]));
  } catch (e) { console.error(e); return {}; }
}

// un compte (nom, e-mail) par l'API d'administration de l'authentification, ou null
export async function authUser(id) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: serverHeaders() });
  if (!r.ok) return null;
  return r.json();
}

// copier un fichier du stockage, sur le serveur (rien ne transite) ; déjà là : rien à faire
export async function storageCopy(bucket, from, to) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/copy`, {
    method: 'POST', headers: serverHeaders(), body: JSON.stringify({ bucketId: bucket, sourceKey: from, destinationKey: to }),
  });
  if (r.ok) return;
  const text = await r.text();
  if (/already exists|Duplicate/i.test(text)) return;
  throw new Error(`stockage (${r.status}) : ${text.slice(0, 200)}`);
}

// effacer des fichiers du stockage, ou une erreur (le nettoyage : un échec doit se voir)
export async function storageDelete(bucket, paths) {
  if (!paths.length) return;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: serverHeaders(), body: JSON.stringify({ prefixes: paths }) });
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
}
// effacer des fichiers du stockage (une copie abandonnée)
export async function storageRemove(bucket, paths) {
  if (!paths.length) return;
  await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}`, { method: 'DELETE', headers: serverHeaders(), body: JSON.stringify({ prefixes: paths }) }).catch(() => {});
}
// un lien de téléchargement signé (valable « seconds » secondes), avec la clé serveur ; name : le nom du fichier
// enregistré par le navigateur
export async function storageSign(bucket, path, seconds, name) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${safePath(path)}`, {
    method: 'POST', headers: serverHeaders(), body: JSON.stringify({ expiresIn: seconds }),
  });
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  const signed = String((j && (j.signedURL || j.signedUrl)) || '');
  if (!signed) throw new Error('stockage : lien non signé');
  const url = /^https?:/.test(signed) ? signed : `${SUPABASE_URL}/storage/v1${signed.startsWith('/') ? '' : '/'}${signed}`;
  return name ? `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(name)}` : url;
}
// les noms des fichiers d'un dossier du stockage (sans les sous-dossiers), avec la clé serveur
export async function storageList(bucket, folder) {
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${bucket}`, {
    method: 'POST', headers: serverHeaders(), body: JSON.stringify({ prefix: `${folder}/`, limit: 200, offset: 0 }),
  });
  if (!r.ok) throw new Error(`stockage (${r.status}) : ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) || []).filter((f) => f && f.id).map((f) => f.name);
}
