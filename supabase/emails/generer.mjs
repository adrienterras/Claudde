// Les modèles d'e-mail de Supabase (Authentication → Email Templates), avec la même présentation que tous les
// autres e-mails de l'atelier (supabase/functions/_shared/emails.js : logo, en-tête, couleurs, pied de page).
// Lancer : node supabase/emails/generer.mjs — écrit les quatre fichiers .html de ce dossier, à coller dans
// Supabase (l'onglet et l'objet sont rappelés en tête de chaque fichier).
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { page, para, btn, C, SANS } from '../functions/_shared/emails.js';

const URL = '{{ .ConfirmationURL }}';
const small = (html) => `<tr><td style="font-family:${SANS};font-size:13px;line-height:1.6;color:${C.muted};padding:0;">${html}</td></tr>`;
const fallback = `Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br><a href="${URL}" style="color:${C.muted};word-break:break-all;">${URL}</a>`;
const FOOT = 'Vous recevez cet e-mail parce qu’une action a été demandée sur ateliergribouille.art avec cette adresse. Si ce n’est pas vous, ignorez-le simplement.';

export const TEMPLATES = [
  {
    file: 'confirmation.html', tab: 'Confirm signup', name: 'Confirmation d’inscription',
    subject: 'Confirmez votre adresse pour Atelier Gribouille',
    title: 'Bienvenue à l’atelier !',
    text: 'Il ne reste qu’à confirmer votre adresse e-mail pour terminer la création de votre compte. Vos œuvres s’enregistreront ensuite d’elles-mêmes et vous les retrouverez sur tous vos appareils.',
    button: 'Confirmer mon adresse',
    note: 'Ce lien est valable 24 heures.',
  },
  {
    file: 'lien-magique.html', tab: 'Magic Link', name: 'Lien de connexion',
    subject: 'Votre lien de connexion à Atelier Gribouille',
    title: 'Votre lien de connexion',
    text: 'Un clic et vous êtes connecté à Atelier Gribouille, sans mot de passe.',
    button: 'Me connecter',
    note: 'Ce lien ne sert qu’une fois et expire dans une heure.',
  },
  {
    file: 'mot-de-passe.html', tab: 'Reset Password', name: 'Réinitialisation du mot de passe',
    subject: 'Choisir un nouveau mot de passe — Atelier Gribouille',
    title: 'Un nouveau mot de passe ?',
    text: 'Vous avez demandé à changer le mot de passe de votre compte Atelier Gribouille. Suivez le lien pour en choisir un nouveau.',
    button: 'Choisir un nouveau mot de passe',
    note: 'Ce lien expire dans une heure. Si vous n’avez rien demandé, votre mot de passe actuel reste valable.',
  },
  {
    file: 'changement-email.html', tab: 'Change Email Address', name: 'Changement d’adresse e-mail',
    subject: 'Confirmez votre nouvelle adresse — Atelier Gribouille',
    title: 'Nouvelle adresse e-mail',
    text: 'Vous avez demandé à passer le compte Atelier Gribouille de {{ .Email }} à {{ .NewEmail }}. Confirmez pour que le changement prenne effet.',
    button: 'Confirmer la nouvelle adresse',
    note: 'Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail : rien ne changera.',
  },
];

export const htmlOf = (t) => page({
  preheader: t.text,
  title: t.title,
  body: [para(t.text), `<tr><td style="padding:4px 0 22px;">${btn(URL, t.button)}</td></tr>`, small(`${t.note}<br>${fallback}`)].join('\n'),
  footnote: FOOT,
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const t of TEMPLATES) {
    const head = `<!-- Atelier Gribouille — modèle d'e-mail Supabase « ${t.name} ». À coller dans Supabase → Authentication → Email Templates → ${t.tab} (Body). Objet : « ${t.subject} ». Généré par generer.mjs : ne pas modifier à la main. -->\n`;
    writeFileSync(join(dir, t.file), head + htmlOf(t) + '\n');
  }
  console.log(`${TEMPLATES.length} modèles écrits`);
}
