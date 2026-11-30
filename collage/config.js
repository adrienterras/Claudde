// Réglages de l'instance (publics par nature : la clé « anon » de Supabase est faite pour le navigateur).
// Laisser vide pour désactiver les comptes utilisateurs : l'app fonctionne alors sans connexion,
// avec les sauvegardes locales uniquement. Voir docs/COMPTES.md pour la mise en place.
window.ATELIER_CONFIG = {
  supabaseUrl: 'https://yfrerlyndrpfgerkbkyr.supabase.co',
  supabaseAnonKey: 'sb_publishable_anEQj6_shvidtJSVg0WrTQ_NhznsQHi', // clé publique (publishable) du projet
  contactEmail: 'contact@ateliergribouille.art',
  // vérification anti-robot (Cloudflare Turnstile) : clé publique du widget ; la clé secrète va dans
  // Supabase → Authentication → Attack Protection. Voir docs/COMPTES.md
  captchaSiteKey: '0x4AAAAAAGaHQAjzAylM-xVM',
  // mesure d'audience sans cookies, Umami Cloud (gratuit) : coller l'identifiant du site (Website ID)
  // donné par Umami ; vide = désactivée. Voir docs/ANALYTIQUE.md
  analytics: { provider: 'umami', websiteId: '8428c303-3200-487c-b30c-964e4f569442', endpoint: 'https://gateway.umami.is/api/send' },
};
