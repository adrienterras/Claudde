# Mesure d'audience

Le site et l'application utilisent **Umami** (offre Umami Cloud « Hobby », gratuite) : sans
cookie, sans identifiant personnel, exempté de bandeau de consentement par la CNIL. Le code est en
place ; il reste à créer le compte et à coller l'identifiant du site dans `collage/config.js`.

## Mise en place (10 minutes)

1. Créer un compte gratuit sur <https://cloud.umami.is/signup> (offre Hobby : 100 000 événements
   par mois, 3 sites, un an d'historique, largement suffisant pour démarrer).
2. « Add website » : nom *Atelier Gribouille*, domaine `ateliergribouille.art`.
3. Ouvrir le site créé → **Edit** → **Tracking code** : copier la valeur de `data-website-id`
   (une suite du type `3f2a…-…`). Ne pas copier le `<script>` : la page envoie elle-même les données (voir plus bas).
4. Dans `collage/config.js`, coller cet identifiant dans `analytics.websiteId`, puis pousser.
   Le même réglage sert à la page d'accueil (`landing/index.html` charge `atelier/config.js`).
5. Ouvrir le site : la visite apparaît dans le tableau de bord en temps réel.

Si Umami propose une autre région d'hébergement (`eu.umami.is`), choisir celle-ci et reporter
l'adresse dans `analytics.host`.

## Sans script tiers (16 novembre 2026)

Aucun script d'Umami n'est chargé : `collage/js/analytics.js` envoie lui-même la visite et les
événements à l'adresse de collecte d'Umami Cloud (`https://gateway.umami.is/api/send`, réglable par
`analytics.endpoint`), avec le chemin de la page sans « ?… », la provenance réduite à son site, la
taille d'écran et la langue. Un script chargé depuis Umami tournerait avec les droits de la page, dont
la session du compte. Si Umami change d'adresse de collecte : la mettre dans `analytics.endpoint` et
dans `connect-src` des six pages. Après une publication, vérifier que les visites arrivent dans le
tableau de bord (temps réel).

## Ce qui est mesuré

- Page d'accueil et application : visites, pages vues, sources, pays, appareils (agrégés).
- Dans l'application, des compteurs d'usage, jamais de contenu : `Import` (nombre de fichiers,
  plafonné à 50), `Exemple`, `Proposition` (style), `Export` (type et qualité), `Sauvegarde`,
  `Inscription` (via e-mail ou Google), `Panier`, `Commande`, et `Œuvre créée sans compte` /
  `Œuvre créée avec compte` (une fois par œuvre neuve, ni l'exemple ni une copie). Ils apparaissent
  dans l'onglet **Events** d'Umami, avec leurs propriétés.
- Ces deux compteurs, et les ajouts au panier, sont aussi comptés par la base du site (fonction
  `count_usage`, table `usage_daily` : un nombre par jour, rien d'autre), car l'offre gratuite
  d'Umami ne donne pas accès à ses chiffres par API. Le tableau de bord du site (rubrique Activité)
  en tire « Œuvres créées dans l'atelier » (sans et avec compte, 7 et 30 jours, par jour) et un
  parcours sur 30 jours (œuvres créées sans compte, comptes créés, ajouts au panier, commandes
  payées) : des totaux, sans suivre personne. Une œuvre faite sans compte reste dans le navigateur
  du visiteur : elle n'est jamais envoyée ni vue.
- Rien n'est envoyé à Umami depuis `localhost`, les tests ni l'artefact de démonstration.

## Désactiver ou changer d'outil

- Vider `analytics.websiteId` dans `collage/config.js` : plus rien n'est envoyé, ni depuis
  l'accueil ni depuis l'application.
- Plausible (payant, hébergé en Europe) est aussi pris en charge :
  `analytics: { provider: 'plausible', domain: 'ateliergribouille.art' }`.
- Pensez à mettre à jour la section « Mesure d'audience » de `collage/confidentialite.html`.
