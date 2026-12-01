/*
 * Mes commandes (commandes.html), hors de l'atelier : la liste des commandes du compte et, pour chacune,
 * son détail dans une fenêtre (frise d'avancement, œuvres dans leur cadre, prix, livraison, adresse,
 * suivi du colis, annulation tant qu'elle est payée).
 *
 * Le compte : le même que celui de l'atelier (session Supabase du stockage local), par le module des
 * comptes que compte.js charge (SiteAccount.account). Le visuel des œuvres et le lien de suivi viennent
 * du module partagé avec le serveur et les e-mails (supabase/functions/_shared/commande.js, publié à la
 * racine du site sous le nom commande-partage.js).
 *
 * Le fichier HD acheté seul : téléchargé ici, au format choisi (JPEG, PNG, PDF). Il est fait dans ce
 * navigateur par l'atelier, ouvert dans un cadre invisible (atelier/?mon-fichier-hd=…, voir clientHD dans
 * app.js), depuis l'œuvre commandée ; le premier téléchargement est noté par le serveur (la commande ne
 * s'annule plus ; une commande de fichiers HD seulement n'a pas de suivi de livraison et passe « livrée »).
 *
 * Adresses : commandes.html#AG-… ouvre cette commande (lien des e-mails) ; ?commande=AG-… est le retour
 * de la page de paiement (merci, la commande apparaît dès que Stripe a prévenu le serveur, et les œuvres
 * payées quittent le panier de cet appareil).
 */
const V = new URL(import.meta.url).search; // (la version du site, pour le cache : ?v=…)
const { framePlan, framePixels, trackingUrl } = await import(`./commande-partage.js${V}`);

const $ = (id) => document.getElementById(id);
const t = (s) => (window.SiteI18n ? window.SiteI18n.t(s) : s);
const tf = (s, ...vals) => t(s).replace(/\{(\d+)\}/g, (m, i) => (vals[i] !== undefined ? vals[i] : m));
const en = () => !!(window.SiteI18n && window.SiteI18n.lang === 'en');
const locale = () => (en() ? 'en-GB' : 'fr-FR');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const euros = (cents) => new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format((Number(cents) || 0) / 100);
const day = (iso) => new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
const safeData = (u) => (typeof u === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '');

const STATUS = {
  attente_paiement: 'Paiement en attente', payee: 'Payée', en_preparation: 'En préparation',
  expediee: 'Expédiée', livree: 'Livrée', annulee: 'Annulée',
};
const STEPS = [['payee', 'Confirmée'], ['en_preparation', 'En préparation'], ['expediee', 'Expédiée'], ['livree', 'Livrée']];
// une commande sans rien à livrer : fichiers HD et guides seulement (pas de frise de livraison)
const digitalOnly = (o) => (o.items || []).length > 0 && (o.items || []).every((it) => it.product === 'hd' || it.product === 'guide');
// le guide de découpe, envoyé avec la confirmation : la commande ne s'annule plus en ligne
// (le kit aussi : son guide de découpe part avec la confirmation)
// la pastille d'une commande : fichiers HD seuls, l'état du fichier (en préparation, prêt, téléchargé)
// plutôt que « Payée » ; sinon le statut de la commande
function pillLabel(o) {
  const hdOnly = digitalOnly(o) && (o.items || []).some((it) => it.product === 'hd');
  if (hdOnly && ['payee', 'livree'].includes(o.status)) {
    if (o.hd_downloaded_at) return t('Téléchargé');
    if (o.hd_requested_at && !o.hd_ready_at) return t('En préparation');
    return t('Prêt à télécharger');
  }
  return t(STATUS[o.status]);
}
const hasGuide = (o) => (o.items || []).some((it) => it.product === 'guide' || it.product === 'kit');
const HD_PAID = ['payee', 'en_preparation', 'expediee', 'livree'];
// (le délai du transporteur, après l'expédition ; la préparation, 5 jours ouvrés, vient avant)
const deliveryName = (o) => (o.delivery === 'express' ? t('Chronopost express, à domicile (24 h après l’expédition)') : t('Colissimo, à domicile (2 à 3 jours après l’expédition)'));
const subtotalOf = (o) => (o.subtotal_cents != null ? o.subtotal_cents : Number(o.total_cents || 0) - Number(o.shipping_cents || 0));
const addressLines = (o) => {
  const s = o.shipping || {}, a = s.address || {};
  return [s.name, a.line1, a.line2, [a.postal_code, a.city].filter(Boolean).join(' '), a.country === 'FR' ? 'France' : a.country].filter(Boolean);
};

// le visuel d'un article, tel qu'il sera livré : l'œuvre dans son cadre, ou sur sa feuille ; size : son
// plus grand côté en px (la vignette garde ses proportions : seule sa largeur est donnée)
function visual(it, src, size) {
  const plan = framePlan(it), px = framePixels(plan, size);
  const rgb = (c, k = 1) => `rgb(${c.map((v) => Math.max(0, Math.min(255, Math.round(v * k)))).join(', ')})`;
  const box = document.createElement('span');
  box.className = 'o-vis';
  const img = new Image();
  img.alt = '';
  img.src = src;
  img.style.width = `${px.img}px`;
  if (plan && plan.mat) img.classList.add('mat');
  if (!plan) { box.style.padding = `${Math.max(2, Math.round(size / 24))}px`; box.appendChild(img); return box; }
  const white = document.createElement('span');
  white.className = 'o-vis-white';
  white.style.padding = `${px.padY}px ${px.padX}px`;
  white.appendChild(img);
  if (plan.framed) {
    const light = plan.rgb[0] > 235;
    box.style.padding = `${px.frame}px`;
    box.style.background = rgb(plan.rgb);
    box.style.borderColor = light ? '#d8d3c8' : rgb(plan.rgb, 0.78);
    white.style.borderColor = light ? '#ece8df' : rgb(plan.rgb, 0.7);
  } else white.classList.add('sheet');
  box.appendChild(white);
  return box;
}

// ---------- l'état de la page ----------
let A = null;
let orders = [];
const thumbs = new Map(); // (les vignettes déjà lues, le temps de la page)
const returnRef = (/[?&]commande=([A-Z0-9-]{4,40})\b/.exec(location.search) || [])[1] || null;

function status(msg, err) {
  const el = $('o-status');
  el.textContent = msg || '';
  el.hidden = !msg;
  el.classList.toggle('err', !!err);
}
function show(part) {
  $('o-loading').hidden = part !== 'loading';
  $('o-signin').hidden = part !== 'signin';
  $('o-empty').hidden = part !== 'empty';
  $('o-list').hidden = part !== 'list';
}

async function load() {
  const rows = (await A.orders.list()).filter((o) => STATUS[o.status]);
  const missing = [...new Set(rows.flatMap((o) => (o.items || []).map((it) => String(it.compId || ''))).filter((id) => id && !thumbs.has(id)))];
  if (missing.length && A.orders.thumbs) {
    try { const got = await A.orders.thumbs(missing); missing.forEach((id) => thumbs.set(id, safeData(got[id]))); } catch (e) { console.error(e); }
  }
  orders = rows;
  renderList();
  return rows;
}

function renderList() {
  const list = $('o-list');
  list.textContent = '';
  if (!orders.length) { show('empty'); return; }
  show('list');
  orders.forEach((o) => {
    const li = document.createElement('li');
    li.className = `o-card${returnRef && o.ref === returnRef ? ' o-new' : ''}`;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'o-item';
    b.dataset.ref = o.ref;
    const row = document.createElement('span');
    row.className = 'o-vis-row';
    const items = o.items || [];
    items.slice(0, 2).forEach((it) => { const src = thumbs.get(String(it.compId)); if (src) row.appendChild(visual(it, src, 64)); });
    if (items.length > 2) row.insertAdjacentHTML('beforeend', `<span class="o-more">+${items.length - 2}</span>`);
    const count = items.reduce((n, it) => n + (Number(it.qty) || 1), 0);
    const main = document.createElement('span');
    main.className = 'o-main';
    main.innerHTML = `<b>${esc(o.ref)}</b><span class="o-meta">${esc(day(o.paid_at || o.created_at))} · ${esc(count > 1 ? tf('{0} articles', count) : t('1 article'))}</span>`;
    const side = document.createElement('span');
    side.className = 'o-side';
    side.innerHTML = `<span class="o-pill s-${esc(o.status)}">${esc(pillLabel(o))}</span><span class="o-total">${esc(euros(o.total_cents))}</span><span class="o-see">${esc(t('Voir le détail'))} ›</span>`;
    b.append(row, main, side);
    b.addEventListener('click', () => openDetail(o.ref));
    li.appendChild(b);
    // le suivi du colis, dès qu'il y a un numéro : le transporteur, le numéro, le lien pour suivre
    if (o.tracking) {
      const url = trackingUrl(o.carrier, o.tracking);
      const p = document.createElement('p');
      p.className = 'o-track';
      p.innerHTML = `<span>${esc(t('Suivi du colis'))} : <b>${esc([o.carrier, o.tracking].filter(Boolean).join(' '))}</b></span>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(t('Suivre le colis'))} ›</a>` : ''}`;
      li.appendChild(p);
    }
    list.appendChild(li);
  });
}

// ---------- le détail d'une commande ----------
let lastFocus = null;
function openDetail(ref) {
  const o = orders.find((x) => x.ref === ref);
  if (!o) return;
  lastFocus = document.activeElement;
  fillDetail(o);
  if (hdIdx(o).length) hdRefresh(o).then(() => hdRefill(o.id));
  $('o-detail').hidden = false;
  document.documentElement.style.overflow = 'hidden';
  try { history.replaceState(history.state, '', `${location.pathname}${location.search}#${encodeURIComponent(o.ref)}`); } catch (e) { /* ignoré */ }
  setTimeout(() => $('od-close').focus(), 30);
}
function closeDetail() {
  if ($('o-detail').hidden) return;
  $('o-detail').hidden = true;
  document.documentElement.style.overflow = '';
  try { history.replaceState(history.state, '', `${location.pathname}${location.search}`); } catch (e) { /* ignoré */ }
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

function fillDetail(o) {
  const body = $('od-body');
  const cancelled = o.status === 'annulee', pending = o.status === 'attente_paiement';
  const step = STEPS.findIndex(([k]) => k === o.status);
  const parts = [];
  parts.push(`<p class="od-kicker">${esc(t('Commande'))}</p><h2 class="od-title" id="od-title">${esc(o.ref)}</h2><p class="od-date">${esc(tf('Passée le {0}', day(o.paid_at || o.created_at)))} · <span class="o-pill s-${esc(o.status)}">${esc(pillLabel(o))}</span></p>`);
  if (cancelled) {
    parts.push(`<p class="od-cancelled">${esc(o.cancelled_at ? tf('Commande annulée le {0}. Le remboursement est fait sur votre moyen de paiement (5 à 10 jours en général).', day(o.cancelled_at)) : t('Commande annulée. Le remboursement est fait sur votre moyen de paiement (5 à 10 jours en général).'))}</p>`);
  } else if (pending) {
    parts.push(`<p class="od-cancelled">${esc(t('Le paiement de cette commande n’est pas encore confirmé.'))}</p>`);
  } else if (!digitalOnly(o)) {
    parts.push(`<ol class="od-steps" aria-label="${esc(t('Avancement'))}">${STEPS.map(([k, label], i) => `<li class="${i <= step ? 'done' : ''}${i === step ? ' now' : ''}"${i === step ? ' aria-current="step"' : ''}><i></i>${esc(t(label))}</li>`).join('')}</ol>`);
  }
  parts.push(`<section class="od-sec"><h3>${esc(t('Vos œuvres'))}</h3><ul class="od-items" id="od-items"></ul>
    <div class="od-sum">
      <div><span>${esc(t('Œuvres'))}</span><span>${esc(euros(subtotalOf(o)))}</span></div>
      ${o.shipping_cents ? `<div><span>${esc(tf('Livraison · {0}', deliveryName(o)))}</span><span>${esc(euros(o.shipping_cents))}</span></div>` : ''}
      <div class="total"><span>${esc(t('Total TTC'))}</span><span>${esc(euros(o.total_cents))}</span></div>
    </div></section>`);
  const lines = addressLines(o);
  if (lines.length || o.shipping_cents) {
    parts.push(`<section class="od-sec"><h3>${esc(t('Livraison'))}</h3><p>${esc(deliveryName(o))}${lines.length ? `<br>${lines.map(esc).join('<br>')}` : ''}</p></section>`);
  }
  if (o.tracking) {
    const url = trackingUrl(o.carrier, o.tracking);
    const label = [o.carrier, o.tracking].filter(Boolean).join(' ');
    parts.push(`<section class="od-sec od-track"><h3>${esc(t('Suivi du colis'))}</h3><p>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(label)} ›</a>` : esc(label)}</p></section>`);
  }
  parts.push('<div class="od-actions" id="od-actions"></div>');
  body.innerHTML = parts.join('');
  // les œuvres : le visuel dans son cadre, le titre, l'article, le prix
  const ul = $('od-items');
  (o.items || []).forEach((it, i) => {
    const li = document.createElement('li');
    const v = document.createElement('span');
    v.className = 'od-vis';
    const src = thumbs.get(String(it.compId));
    if (src) v.appendChild(visual(it, src, window.matchMedia('(max-width: 480px)').matches ? 84 : 110));
    const txt = document.createElement('span');
    txt.innerHTML = `<b>${esc(it.title || '')}</b><small>${esc(it.label || '')}${Number(it.qty) > 1 ? ` · ${esc(tf('quantité {0}', it.qty))}` : ''}</small>`;
    const price = document.createElement('span');
    price.className = 'od-price';
    price.textContent = it.unit != null ? euros(Math.round(Number(it.unit) * 100) * (Number(it.qty) || 1)) : '';
    // recommander un tableau imprimé : l'œuvre telle quelle, rouverte dans l'atelier avec l'article déjà
    // choisi ; seuls la taille, l'encadrement, la bordure blanche et le passe-partout s'y changent
    if (it.product === 'print' && it.compId && !pending) {
      const q = new URLSearchParams({ recommander: String(it.compId), taille: it.size || '', finition: it.finish || '', cadre: it.frame || '', pp: it.mat ? '1' : '0', bord: it.margin ? '1' : '0' });
      const a = document.createElement('a');
      a.className = 'od-again';
      a.href = `atelier/?${q}`;
      a.textContent = t('Recommander');
      txt.appendChild(a);
    }
    li.append(v, txt, price);
    ul.appendChild(li);
    if (it.product === 'hd' && it.compId && HD_PAID.includes(o.status)) ul.appendChild(hdBox(o, i));
  });
  const actions = $('od-actions');
  // la facture (faite par Stripe après le paiement) : demandée au serveur au moment du clic
  if (!pending && o.status !== 'abandonnee') {
    const f = document.createElement('button');
    f.type = 'button';
    f.className = 'od-invoice';
    f.textContent = t('Télécharger la facture');
    f.onclick = async () => {
      f.disabled = true;
      f.textContent = t('Préparation de la facture…');
      const old = actions.querySelector('.od-invoice-err');
      if (old) old.remove();
      try {
        const { url } = await A.orders.invoice(o.id);
        if (!/^https:\/\/([a-z0-9-]+\.)*stripe\.com\//i.test(String(url || ''))) throw new Error(t('lien de facture invalide'));
        location.assign(url);
      } catch (e) {
        console.error(e);
        f.insertAdjacentHTML('afterend', `<p class="od-note od-invoice-err">${esc(tf('Facture indisponible : {0}', (e && e.message) || ''))}</p>`);
      }
      f.disabled = false;
      f.textContent = t('Télécharger la facture');
    };
    actions.appendChild(f);
  }
  // annuler, tant que la commande est payée (pas encore en préparation) : remboursée aussitôt
  if (o.status === 'payee' && !o.hd_downloaded_at && !hasGuide(o)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'od-cancel';
    b.textContent = t('Annuler la commande');
    let timer = 0;
    b.onclick = async () => {
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm');
        b.textContent = tf('Confirmer l’annulation (remboursement de {0})', euros(o.total_cents));
        timer = setTimeout(() => { b.classList.remove('confirm'); b.textContent = t('Annuler la commande'); }, 6000);
        return;
      }
      clearTimeout(timer);
      b.disabled = true;
      b.textContent = t('Annulation…');
      try {
        await A.orders.cancel(o.id);
        await load();
        const now = orders.find((x) => x.ref === o.ref);
        if (now) fillDetail(now);
        status(tf('Commande {0} annulée : le remboursement est en route vers votre moyen de paiement (5 à 10 jours en général).', o.ref));
      } catch (e) {
        console.error(e);
        b.disabled = false;
        b.classList.remove('confirm');
        b.textContent = t('Annuler la commande');
        actions.insertAdjacentHTML('beforeend', `<p class="od-note">${esc(tf('Annulation impossible : {0}', (e && e.message) || ''))}</p>`);
      }
    };
    actions.appendChild(b);
    // (fichier HD : tant qu'il n'est pas téléchargé ; tableau : tant qu'il n'est pas en préparation)
    const hdIn = hdIdx(o).length > 0, digital = digitalOnly(o);
    const rule = digital ? t('Possible tant que le fichier HD n’est pas téléchargé. Le remboursement est entier.')
      : hdIn ? t('Possible tant que la commande n’est pas en préparation et que le fichier HD n’est pas téléchargé. Le remboursement est entier.')
        : t('Possible tant que la commande n’est pas en préparation. Le remboursement est entier.');
    actions.insertAdjacentHTML('beforeend', `<p class="od-note">${esc(rule)}</p>`);
  } else if (!cancelled) {
    actions.insertAdjacentHTML('beforeend', `<p class="od-note">${esc(t('Une question ? Écrivez-nous à contact@ateliergribouille.art en indiquant la référence de la commande.'))}</p>`);
  }
}

// ---------- le fichier HD acheté : le télécharger au format choisi ----------
let hdJob = null; // { orderId, index, format, frame, pct, text, timer } : un fichier à la fois
let hdMsg = null; // { orderId, index, text, err } : le dernier message, gardé quand le détail se redessine
const HD_FORMATS = [['jpg', 'JPEG'], ['png', 'PNG'], ['pdf', 'PDF']];
// les fichiers préparés d'avance par le serveur (voir supabase/functions/_shared/imprimerie.js) :
// commande → { n° d'article: [formats] } ; relus à l'ouverture du détail, puis toutes les 15 s tant que
// la préparation est en cours et le détail ouvert
const hdFiles = new Map();
let hdPoll = 0;
const HD_WAIT_MS = 15 * 60e3; // (au-delà, la préparation automatique est considérée comme bloquée)
const hdIdx = (o) => (o.items || []).map((it, i) => (it.product === 'hd' && it.compId ? i : -1)).filter((i) => i >= 0);
const hdServerReady = (o, index) => { const f = (hdFiles.get(o.id) || {})[index] || []; return HD_FORMATS.every(([k]) => f.includes(k)); };
const hdPreparing = (o) => !!o.hd_requested_at && Date.now() - Date.parse(o.hd_requested_at) < HD_WAIT_MS;
async function hdRefresh(o) {
  if (!A || !A.orders.hdFiles || !hdIdx(o).length || !HD_PAID.includes(o.status)) return;
  try { hdFiles.set(o.id, await A.orders.hdFiles(o.id)); } catch (e) { console.error(e); }
  // (tout est prêt, ou plus rien à attendre : on arrête de relire)
  clearTimeout(hdPoll);
  const waiting = hdIdx(o).some((i) => !hdServerReady(o, i)) && hdPreparing(o);
  if (waiting) hdPoll = setTimeout(() => { if (!$('o-detail').hidden && $('od-title') && $('od-title').textContent === o.ref) hdRefresh(o).then(() => hdRefill(o.id)); }, 15000);
}
function hdBox(o, index) {
  const li = document.createElement('li');
  li.className = 'od-hd';
  const it = o.items[index];
  const ready = hdServerReady(o, index);
  const busy = hdJob && hdJob.orderId === o.id && hdJob.index === index;
  const size = (it.label || '').replace(/^Fichier HD\s*/i, '') || t('taille achetée');
  li.insertAdjacentHTML('beforeend', `<p class="od-hd-title">${esc(t('Votre fichier HD'))}</p>`);
  const formatButtons = (onPick) => {
    const btns = document.createElement('div');
    btns.className = 'od-hd-btns';
    btns.setAttribute('role', 'group');
    btns.setAttribute('aria-label', t('Format du fichier'));
    HD_FORMATS.forEach(([f, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'od-hd-btn';
      b.dataset.format = f;
      b.textContent = label;
      b.disabled = !!hdJob;
      b.onclick = () => onPick(f, b);
      btns.appendChild(b);
    });
    return btns;
  };
  const help = `<p class="od-hd-help">${esc(t('JPEG : le plus léger, pour partager ou faire imprimer. PNG : sans aucune compression. PDF : à l’échelle, pour un imprimeur.'))}</p>`;
  if (ready) {
    // prêt sur le serveur, en pleine définition : un lien de téléchargement par format
    li.insertAdjacentHTML('beforeend', `<p class="od-hd-text">${esc(tf('300 dpi, aux dimensions de votre œuvre ({0}). Choisissez le format :', size))}</p>`);
    li.appendChild(formatButtons((f, b) => hdServerDownload(o, index, f, b)));
    li.insertAdjacentHTML('beforeend', help);
  } else if (hdPreparing(o) && !busy) {
    li.insertAdjacentHTML('beforeend', `<p class="od-hd-text">${esc(t('Votre fichier HD est en préparation, en 300 dpi : en général quelques minutes. Nous vous écrivons dès qu’il est prêt ; vous pouvez aussi rester sur cette page.'))}</p>
      <span class="od-hd-bar wait" aria-hidden="true"><i></i></span>`);
  } else {
    // pas (encore) préparé par le serveur : le relancer, ou le faire dans ce navigateur
    if (o.hd_requested_at) {
      li.insertAdjacentHTML('beforeend', `<p class="od-hd-text">${esc(t('La préparation automatique prend plus de temps que prévu.'))}</p>`);
      const again = document.createElement('button');
      again.type = 'button';
      again.className = 'od-hd-again';
      again.textContent = t('Relancer la préparation');
      again.disabled = !!hdJob;
      again.onclick = async () => {
        const idle = window.SiteAccount && window.SiteAccount.busy ? window.SiteAccount.busy(again, t('Relance…')) : () => {};
        try {
          await A.orders.hdRequest(o.id);
          o.hd_requested_at = new Date().toISOString();
          hdMsg = null;
          await hdRefresh(o);
        } catch (e) {
          console.error(e);
          hdMsg = { orderId: o.id, index, text: tf('Relance impossible : {0}', (e && e.message) || ''), err: true };
        }
        idle();
        hdRefill(o.id);
      };
      li.appendChild(again);
      li.insertAdjacentHTML('beforeend', `<p class="od-hd-text">${esc(tf('Ou faites-le tout de suite sur cet appareil (de préférence un ordinateur), aux dimensions de votre œuvre ({0}) :', size))}</p>`);
    } else {
      li.insertAdjacentHTML('beforeend', `<p class="od-hd-text">${esc(tf('300 dpi, aux dimensions de votre œuvre ({0}). Choisissez le format :', size))}</p>`);
    }
    li.appendChild(formatButtons((f) => startHD(o, index, f)));
    li.insertAdjacentHTML('beforeend', help);
  }
  if (busy) {
    const bar = document.createElement('div');
    bar.className = 'od-hd-progress';
    bar.innerHTML = `<span class="od-hd-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(hdJob.pct)}"><i style="width:${Math.round(hdJob.pct)}%"></i></span><span class="od-hd-step">${esc(hdJob.text)}</span>`;
    li.appendChild(bar);
  }
  if (hdMsg && hdMsg.orderId === o.id && hdMsg.index === index) li.insertAdjacentHTML('beforeend', `<p class="od-hd-msg${hdMsg.err ? ' err' : ''}" role="status">${esc(hdMsg.text)}</p>`);
  if (!o.hd_downloaded_at && o.status === 'payee') li.insertAdjacentHTML('beforeend', `<p class="od-note">${esc(t('Une fois le fichier téléchargé, la commande ne peut plus être annulée.'))}</p>`);
  return li;
}
// le premier téléchargement noté par le serveur (la commande ne s'annule plus) ; une erreur n'empêche pas le fichier
async function hdNoteDownload(o) {
  try {
    const r = await A.orders.hdDownloaded(o.id);
    if (r) { o.hd_downloaded_at = r.hd_downloaded_at || o.hd_downloaded_at || new Date().toISOString(); if (r.status) o.status = r.status; }
  } catch (err) { console.error(err); }
}
async function hdServerDownload(o, index, format, b) {
  const idle = window.SiteAccount && window.SiteAccount.busy ? window.SiteAccount.busy(b, t('Préparation…')) : () => {};
  hdMsg = null;
  try {
    const it = o.items[index];
    const name = `${o.ref}-${String(it.title || 'oeuvre').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'oeuvre'}-HD.${format}`;
    // (le serveur note le téléchargement, puis donne le lien signé du stockage ; les essais, un fichier en data:)
    const r = await A.orders.hdFileUrl(o.id, index, format, name);
    const url = r && r.url;
    if (r && r.hd_downloaded_at) o.hd_downloaded_at = r.hd_downloaded_at;
    if (r && r.status) o.status = r.status;
    if (!/^https:\/\//.test(String(url || '')) && !/^data:(image\/(jpeg|png)|application\/pdf);base64,/.test(String(url || ''))) throw new Error(t('lien de téléchargement invalide'));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    hdMsg = { orderId: o.id, index, text: tf('Votre fichier HD est téléchargé ({0}). Vous pouvez le télécharger à nouveau ici, dans le format de votre choix.', (HD_FORMATS.find(([f]) => f === format) || [0, format])[1]) };
  } catch (e) {
    console.error(e);
    hdMsg = { orderId: o.id, index, text: tf('Téléchargement impossible : {0}', (e && e.message) || ''), err: true };
  }
  idle();
  hdRefill(o.id);
  renderList();
}
function hdRepaint() {
  if (!hdJob) return;
  const o = orders.find((x) => x.id === hdJob.orderId);
  if (o && !$('o-detail').hidden && $('od-title') && $('od-title').textContent === o.ref) {
    const bar = document.querySelector('.od-hd-progress');
    if (bar) {
      bar.querySelector('i').style.width = `${Math.round(hdJob.pct)}%`;
      bar.querySelector('.od-hd-bar').setAttribute('aria-valuenow', String(Math.round(hdJob.pct)));
      bar.querySelector('.od-hd-step').textContent = hdJob.text;
    } else fillDetail(o);
  }
}
function hdRefill(orderId) {
  const o = orders.find((x) => x.id === orderId);
  if (o && !$('o-detail').hidden && $('od-title') && $('od-title').textContent === o.ref) fillDetail(o);
}
// (sans nouvelles de l'atelier pendant 3 minutes : abandon, dit au client)
function hdWatch() {
  clearTimeout(hdJob.timer);
  hdJob.timer = setTimeout(() => hdEnd(t('Le fichier HD n’a pas pu être fait : l’atelier ne répond plus. Réessayez, de préférence depuis un ordinateur.'), true), 180000);
}
function hdGuard(e) { e.preventDefault(); e.returnValue = ''; }
function startHD(o, index, format) {
  if (hdJob) return;
  hdMsg = null;
  const frame = document.createElement('iframe');
  frame.className = 'od-backstage';
  frame.title = t('Préparation du fichier HD');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.src = `atelier/?mon-fichier-hd=${encodeURIComponent(o.id)}&article=${index}&format=${format}&coulisse=1${en() ? '&lang=en' : ''}`;
  hdJob = { orderId: o.id, index, format, frame, pct: 2, text: t('Ouverture de l’atelier…'), timer: 0 };
  document.body.appendChild(frame);
  window.addEventListener('beforeunload', hdGuard);
  hdWatch();
  hdRefill(o.id);
}
function hdEnd(text, err) {
  if (!hdJob) return;
  const { orderId, index, frame } = hdJob;
  clearTimeout(hdJob.timer);
  frame.remove();
  hdJob = null;
  window.removeEventListener('beforeunload', hdGuard);
  hdMsg = { orderId, index, text, err: !!err };
  hdRefill(orderId);
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
window.addEventListener('message', async (e) => {
  if (!hdJob || e.origin !== location.origin || e.source !== hdJob.frame.contentWindow) return;
  const m = e.data || {};
  if (m.atelier !== 'fichier-hd') return;
  if (m.kind === 'progress') {
    hdJob.pct = Math.max(hdJob.pct, Math.min(99, Number(m.pct) || 0));
    if (m.text) hdJob.text = String(m.text);
    hdWatch();
    hdRepaint();
  } else if (m.kind === 'done' && m.blob instanceof Blob) {
    const job = hdJob;
    const name = String(m.name || `fichier-hd.${job.format}`).replace(/[^A-Za-z0-9._-]/g, '-');
    // le premier téléchargement, noté par le serveur avant de donner le fichier
    const o = orders.find((x) => x.id === job.orderId);
    if (o) await hdNoteDownload(o);
    saveBlob(m.blob, name);
    const dpi = Number(m.dpi) || 0;
    hdEnd(dpi && dpi < 290
      ? tf('Votre fichier HD est téléchargé, à {0} dpi : cet appareil manque de mémoire pour 300 dpi. Pour la pleine définition, téléchargez-le depuis un ordinateur.', dpi)
      : tf('Votre fichier HD est téléchargé ({0}). Vous pouvez le télécharger à nouveau ici, dans le format de votre choix.', (HD_FORMATS.find(([f]) => f === job.format) || [0, job.format])[1]));
    renderList();
  } else if (m.kind === 'error') hdEnd(String(m.text || t('Le fichier HD n’a pas pu être fait.')), true);
});

$('od-close').addEventListener('click', closeDetail);
$('o-detail').addEventListener('click', (e) => { if (e.target === $('o-detail')) closeDetail(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDetail(); });
$('o-signin-btn').addEventListener('click', () => { if (window.SiteAccount) window.SiteAccount.open(); });

// ---------- retour de la page de paiement ----------
// la commande paraît dès que Stripe a prévenu le serveur ; les œuvres payées quittent alors le panier de
// cet appareil (le panier du compte, lui, est déjà vidé par le serveur)
function dropPaidFromCart(o) {
  try {
    const KEY = 'atelier-gribouille:panier';
    const ids = new Set((o.items || []).map((it) => `cloud:${it.compId}`));
    const cart = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(cart)) return;
    const left = cart.filter((it) => !ids.has(it && it.recId));
    if (left.length !== cart.length) localStorage.setItem(KEY, JSON.stringify(left));
  } catch (e) { /* stockage inaccessible */ }
}
async function afterPayment(ref) {
  status(tf('Merci ! Votre paiement est bien reçu (commande {0}). Vous suivez son avancement ici.', ref));
  for (const wait of [0, 2000, 4000, 8000, 15000, 30000]) {
    await new Promise((r) => setTimeout(r, wait));
    let rows = [];
    try { rows = await load(); } catch (e) { console.error(e); continue; }
    const o = rows.find((x) => x.ref === ref);
    if (o && o.status !== 'attente_paiement') { dropPaidFromCart(o); break; }
  }
  try { const url = new URL(location.href); url.searchParams.delete('commande'); history.replaceState(history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* ignoré */ }
}

// ---------- démarrage ----------
let started = false;
async function start(user) {
  if (!user) { started = false; orders = []; $('o-list').textContent = ''; closeDetail(); show('signin'); return; }
  if (started) return;
  started = true;
  show('loading');
  try {
    await load();
    const ref = decodeURIComponent((location.hash || '').slice(1));
    if (ref && orders.some((o) => o.ref === ref)) openDetail(ref);
    if (returnRef) afterPayment(returnRef);
  } catch (e) {
    console.error(e);
    show('none');
    status(tf('Vos commandes n’ont pas pu être chargées : {0}', (e && e.message) || ''), true);
    started = false;
  }
}
(async () => {
  try {
    A = await window.SiteAccount.account();
    let first = true;
    A.onChange((u) => { first = false; start(u); });
    // (si le module ne prévient pas tout de suite : l'état connu)
    setTimeout(() => { if (first) start(A.user()); }, 1500);
  } catch (e) {
    console.error(e);
    show('none');
    status((e && e.message) || t('Le service des comptes n’est pas disponible pour le moment.'), true);
  }
})();
