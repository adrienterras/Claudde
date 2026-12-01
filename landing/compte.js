/*
 * Le compte dans l'en-tête du site (accueil, Tarifs, Idées, Photographier, À propos).
 *
 * Toujours une pastille ronde, entourée : la photo du compte (ou son initiale) une fois connecté,
 * sinon l'icône de profil.
 * - Non connecté : la pastille ouvre, sur la page même, la fenêtre de connexion (Google, e-mail et mot
 *   de passe, création de compte, lien par e-mail, mot de passe oublié). On reste sur la page, sauf à la
 *   création d'un compte : retour à l'accueil, où un bandeau dit la suite (confirmer son e-mail) ; le
 *   lien de confirmation mène aussi à l'accueil. (Dans l'atelier, on reste où l'on crée.)
 * - Connecté : la pastille ouvre un petit menu, « L'atelier », « Mon compte » (l'atelier, tiroir du compte ouvert en
 *   grand), « Mes commandes » (la page commandes.html du site), « Mon panier » et « Se déconnecter ».
 *
 * L'atelier (même origine) garde la session Supabase dans le stockage local (« sb-<projet>-auth-token ») :
 * à l'arrivée, on y lit seulement si quelqu'un est connecté, sans rien charger. Le client Supabase et le
 * module des comptes de l'atelier (atelier/js/account.js) ne se chargent qu'au besoin : connexion,
 * déconnexion, ou retour d'une connexion Google ou d'un lien reçu par e-mail (?code=…). La session est
 * la même que celle de l'atelier. Chargé avant i18n.js : les textes de la page sont traduits avec le
 * reste ; ceux créés ensuite passent par SiteI18n.t.
 */
(function () {
  'use strict';
  const me = document.currentScript;
  const V = ((me && /[?&]v=([^&#]+)/.exec(me.src)) || [])[1];
  const ver = V ? `?v=${V}` : '';
  const t = (s) => (window.SiteI18n ? window.SiteI18n.t(s) : s);
  const en = () => !!(window.SiteI18n && window.SiteI18n.lang === 'en');
  // tr() attendu par le module des comptes de l'atelier : ses clés ont la forme « … {0} … »
  function trFn(strs, ...vals) {
    const key = Array.isArray(strs) && strs.raw ? strs.reduce((a, s, i) => a + s + (i < vals.length ? `{${i}}` : ''), '') : String(strs);
    return t(key).replace(/\{(\d+)\}/g, (m, i) => (vals[i] !== undefined ? vals[i] : m));
  }

  function storedUser() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!/^sb-.*-auth-token$/.test(k)) continue;
        const s = JSON.parse(localStorage.getItem(k));
        if (s && s.user && (s.access_token || s.refresh_token)) return s.user;
      }
    } catch (e) { /* stockage inaccessible ou illisible : non connecté */ }
    return null;
  }
  // le nombre d'articles du panier, tel que l'atelier le garde sur cet appareil (copie du panier du compte)
  const cartCount = () => {
    try { const items = JSON.parse(localStorage.getItem('atelier-gribouille:panier') || '[]'); return Array.isArray(items) ? items.reduce((a, it) => a + (Number(it && it.qty) > 0 ? Math.round(Number(it.qty)) : 0), 0) : 0; } catch (e) { return 0; }
  };
  const nameOf = (u) => { const m = (u && u.user_metadata) || {}; return (m.name || m.full_name || (u && u.email ? u.email.split('@')[0] : '') || '').trim(); };
  // la photo du compte Google seulement (le seul hôte que la CSP ouvre aux images), sinon l'initiale
  const picOf = (u) => { const m = (u && u.user_metadata) || {}; const p = m.avatar_url || m.picture || ''; return typeof p === 'string' && /^https:\/\/lh3\.googleusercontent\.com\/[^"'\\()\s]+$/.test(p) ? p : ''; };

  const CSS = `
    .nav nav a.nav-account.round, .nav nav a.nav-account.round.on { width: 38px; height: 38px; padding: 0; gap: 0; justify-content: center; border: 1px solid var(--line); border-radius: 50%; background: var(--surface); color: var(--ink); font-weight: 600; flex: none; }
    .nav nav a.nav-account.round:hover { border-color: var(--accent); }
    .nav nav a.nav-account.round .acc-avatar { width: 30px; height: 30px; font-size: .78rem; }
    .nav nav a.nav-account.round svg { width: 19px; height: 19px; }
    .nav nav a.nav-account.round > span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .acc-pop { position: fixed; z-index: 60; min-width: 190px; padding: 6px; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 18px 40px -18px rgba(43, 42, 34, .45); display: grid; font-family: var(--f-body); }
    .acc-pop[hidden] { display: none; }
    .acc-pop .who { padding: 8px 10px 6px; font-size: .78rem; color: var(--muted); border-bottom: 1px solid var(--line); margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .acc-pop a, .acc-pop button { display: block; width: 100%; text-align: left; padding: 10px; border: 0; border-radius: 9px; background: none; font: inherit; font-size: .9rem; color: var(--ink); text-decoration: none; cursor: pointer; }
    .acc-pop a:hover, .acc-pop button:hover { background: var(--surface-2); }
    .acc-pop a:focus, .acc-pop button:focus { outline: none; }
    .acc-pop a:focus-visible, .acc-pop button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .acc-pop a.cart { display: flex; align-items: center; gap: 12px; }
    .acc-pop .cart-ico { position: relative; display: inline-grid; place-items: center; width: 22px; height: 22px; flex: none; }
    .acc-pop .cart-ico svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
    .acc-pop .cart-count { position: absolute; top: -6px; right: -8px; display: inline-grid; place-items: center; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 999px; background: var(--ink); color: var(--craie); font-size: .62rem; font-weight: 600; line-height: 1; }
    .acc-modal { position: fixed; inset: 0; z-index: 70; display: grid; place-items: center; padding: 16px; background: rgba(43, 42, 34, .45); overflow-y: auto; font-family: var(--f-body); }
    .acc-modal[hidden] { display: none; }
    .acc-modal .card { position: relative; width: min(420px, 100%); margin: auto; padding: 28px 24px 22px; background: var(--craie); border-radius: 22px; box-shadow: 0 30px 70px -30px rgba(0, 0, 0, .6); display: grid; gap: 12px; }
    .acc-modal h2 { margin: 0; font-family: var(--f-display); font-weight: 400; font-size: 1.7rem; line-height: 1.15; }
    .acc-modal .sub { margin: -4px 0 4px; color: var(--ink-2); font-size: .92rem; }
    .acc-modal .x { position: absolute; top: 10px; right: 12px; width: 36px; height: 36px; border: 0; border-radius: 50%; background: none; font-size: 1.5rem; line-height: 1; color: var(--ink-2); cursor: pointer; }
    .acc-modal .x:hover { background: var(--surface-2); }
    .acc-modal .btn { justify-content: center; width: 100%; }
    .acc-modal .google { background: var(--surface); border: 1px solid var(--line); color: var(--ink); }
    .acc-modal .google svg { width: 18px; height: 18px; }
    .acc-modal .or { display: flex; align-items: center; gap: 10px; margin: 2px 0; color: var(--muted); font-size: .8rem; }
    .acc-modal .or::before, .acc-modal .or::after { content: ''; flex: 1; border-top: 1px solid var(--line); }
    .acc-modal .tabs { display: grid; grid-template-columns: 1fr 1fr; padding: 3px; background: var(--surface-2); border-radius: 999px; }
    .acc-modal .tabs button { border: 0; border-radius: 999px; padding: 9px 6px; background: none; font: inherit; font-size: .84rem; color: var(--ink-2); cursor: pointer; }
    .acc-modal .tabs button.on { background: var(--craie); color: var(--ink); font-weight: 600; box-shadow: 0 2px 8px -4px rgba(0, 0, 0, .3); }
    .acc-modal form { display: grid; gap: 10px; }
    .acc-modal label { display: grid; gap: 5px; font-size: .84rem; font-weight: 600; color: var(--ink-2); }
    .acc-modal label[hidden] { display: none; }
    .acc-modal label small { font-weight: 400; color: var(--muted); }
    .acc-modal input { width: 100%; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); font: inherit; font-size: 16px; font-weight: 400; color: var(--ink); }
    .acc-modal input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    .acc-modal .pw { position: relative; display: block; }
    .acc-modal .pw input { padding-right: 48px; }
    .acc-modal .pw-eye { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 36px; height: 36px; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 0; }
    .acc-modal .pw-eye:hover { color: var(--ink); background: var(--surface-2); }
    .acc-modal .links { margin: 0; text-align: center; font-size: .82rem; color: var(--muted); }
    .acc-modal .links button { border: 0; background: none; padding: 2px; font: inherit; color: var(--ink-2); text-decoration: underline; cursor: pointer; }
    .acc-modal .status { margin: 0; font-size: .86rem; color: var(--accent); }
    .acc-modal .status.err { color: var(--argile); }
    .acc-modal .status:empty { display: none; }
    .acc-modal .legal { margin: 2px 0 0; font-size: .74rem; color: var(--muted); text-align: center; }
    #auth-captcha[hidden] { display: none; }
    .is-busy { position: relative; overflow: hidden; cursor: progress !important; }
    .is-busy:disabled { opacity: 1; }
    .is-busy::after { content: ''; position: absolute; left: 14%; right: 14%; bottom: 7px; height: 3px; border-radius: 3px; background: linear-gradient(90deg, transparent, currentColor, transparent) no-repeat; background-size: 45% 100%; opacity: .6; animation: btn-busy 1.2s ease-in-out infinite; pointer-events: none; }
    @keyframes btn-busy { from { background-position: -90% 0; } to { background-position: 190% 0; } }
    @media (prefers-reduced-motion: reduce) { .is-busy::after { animation-duration: 3s; } }
    .acc-notice .card { width: min(380px, 100%); padding: 34px 26px 24px; text-align: center; justify-items: center; gap: 14px; }
    .acc-notice .ico { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); }
    .acc-notice .ico svg { width: 30px; height: 30px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
    .acc-notice p { margin: 0; color: var(--ink-2); font-size: .98rem; line-height: 1.55; }
    .acc-notice p b { color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
    .acc-notice .hint { color: var(--muted); font-size: .84rem; }
    .acc-notice .btn { margin-top: 6px; }
  `;
  const CART_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.2l2.1 10.4a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6.4"/><circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/></svg>';
  const GOOGLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.7h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z" fill="#4285F4" stroke="none"/><path d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z" fill="#34A853" stroke="none"/><path d="M6.4 13.9A6 6 0 0 1 6.1 12c0-.7.1-1.3.3-1.9V7.5H3.1A10 10 0 0 0 2 12c0 1.6.4 3.1 1.1 4.5l3.3-2.6z" fill="#FBBC05" stroke="none"/><path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6 12 6z" fill="#EA4335" stroke="none"/></svg>';
  const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 10.6a3 3 0 0 0 4.2 4.2"/><path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1"/><path d="M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7c1.4 0 2.7-.3 3.8-.7"/></svg>';
  function addStyle() {
    if (document.getElementById('acc-style')) return;
    const st = document.createElement('style');
    st.id = 'acc-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const el = (tag, props, kids) => {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => { if (k === 'text') e.textContent = v; else if (k === 'class') e.className = v; else e.setAttribute(k, v); });
    (kids || []).forEach((c) => e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  };

  // ---------- Le module des comptes, chargé au besoin ----------
  let loading = null;
  const load = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error(t('Pas de connexion au service des comptes. Vérifiez votre réseau.')));
    document.body.appendChild(s);
  });
  function account() {
    if (window.Account && window.Account.enabled && window.Account.__site) return Promise.resolve(window.Account);
    if (!loading) {
      loading = (window.supabase ? Promise.resolve() : load(`atelier/vendor/supabase.js${ver}`))
        .then(() => { if (!window.tr) window.tr = trFn; return window.Account ? null : load(`atelier/js/account.js${ver}`); })
        .then(() => {
          const A = window.Account;
          if (!A || !A.enabled) throw new Error(t('Le service des comptes n’est pas disponible pour le moment.'));
          A.init();
          A.__site = true;
          A.onChange((u) => { user = u; render(); });
          return A;
        });
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  // Un bouton qui fait patienter : bloqué (pas de double clic), une petite barre animée en bas, et,
  // si donné, un texte qui dit ce qui se passe ; la fonction rendue le remet comme avant. (Les pages de
  // l'équipe s'en servent aussi : SiteAccount.busy.)
  function btnBusy(btn, label) {
    if (!btn) return () => {};
    addStyle();
    const html = btn.innerHTML, minW = btn.style.minWidth;
    if (label) { btn.style.minWidth = `${btn.offsetWidth}px`; btn.textContent = label; }
    btn.disabled = true;
    btn.classList.add('is-busy');
    btn.setAttribute('aria-busy', 'true');
    let over = false;
    return () => {
      if (over) return;
      over = true;
      btn.disabled = false;
      btn.classList.remove('is-busy');
      btn.removeAttribute('aria-busy');
      if (label) { btn.innerHTML = html; btn.style.minWidth = minW; }
    };
  }

  // ---------- La pastille et son menu ----------
  let user = storedUser();
  let pop = null;
  function render() {
    addStyle();
    document.querySelectorAll('a.nav-account').forEach((a) => {
      const icon = a.querySelector('svg'), label = a.querySelector('span');
      let av = a.querySelector('.acc-avatar');
      a.classList.add('round');
      if (user) {
        const n = nameOf(user), pic = picOf(user);
        if (!av) { av = el('i', { class: 'acc-avatar', 'aria-hidden': 'true' }); a.insertBefore(av, a.firstChild); }
        av.textContent = pic ? '' : (n.charAt(0) || '?').toUpperCase();
        av.style.backgroundImage = pic ? `url("${pic}")` : '';
        if (icon) icon.setAttribute('hidden', '');
        a.classList.add('on');
        a.href = 'atelier/?compte';
        a.setAttribute('aria-haspopup', 'menu');
        a.setAttribute('aria-expanded', pop && !pop.hidden ? 'true' : 'false');
        if (label) label.textContent = t('Mon compte');
        a.setAttribute('aria-label', t('Mon compte'));
        a.title = n ? `${t('Mon compte')} · ${n}` : t('Mon compte');
      } else {
        if (av) av.remove();
        if (icon) icon.removeAttribute('hidden');
        a.classList.remove('on');
        a.href = 'atelier/?connexion';
        a.removeAttribute('aria-haspopup');
        a.removeAttribute('aria-expanded');
        if (label) label.textContent = t('Se connecter');
        a.setAttribute('aria-label', t('Se connecter'));
        a.title = t('Se connecter');
        if (pop) pop.hidden = true;
      }
      if (!a.dataset.wired) {
        a.dataset.wired = '1';
        a.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          // (au clavier seulement, le curseur passe sur la première entrée du menu : e.detail vaut 0)
          if (user) togglePop(a, e.detail === 0); else openModal();
        });
      }
    });
  }
  function togglePop(a, keyboard) {
    if (!pop) {
      pop = el('div', { class: 'acc-pop', role: 'menu', hidden: '' });
      document.body.appendChild(pop);
      document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target)) closePop(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { closePop(); a.focus(); } });
      window.addEventListener('resize', closePop);
      window.addEventListener('scroll', closePop, { passive: true });
    }
    if (!pop.hidden) { closePop(); return; }
    pop.textContent = '';
    const n = nameOf(user);
    if (n || user.email) pop.appendChild(el('p', { class: 'who', text: user.email || n }));
    // l'atelier, tel quel (comme « Créer une œuvre »), puis le compte et le panier
    pop.appendChild(el('a', { role: 'menuitem', href: `atelier/${en() ? '?lang=en' : ''}`, target: '_blank', rel: 'noopener', text: t('L’atelier') }));
    pop.appendChild(el('a', { role: 'menuitem', href: `atelier/?compte${en() ? '&lang=en' : ''}`, target: '_blank', rel: 'noopener', text: t('Mon compte') }));
    // les commandes : leur page sur le site (statut, détail, suivi du colis), dans cet onglet
    pop.appendChild(el('a', { role: 'menuitem', href: `commandes.html${en() ? '?lang=en' : ''}`, text: t('Mes commandes') }));
    // l'administrateur : le tableau de bord du site (le serveur vérifie le rôle et la double authentification)
    // l'équipe (administrateur, rôle « tableau ») : la gestion des commandes et le tableau de bord du site
    if (user.app_metadata && ['admin', 'tableau'].includes(user.app_metadata.atelier_role)) {
      pop.appendChild(el('a', { role: 'menuitem', href: 'gestion-commandes.html', text: t('Gestion des commandes') }));
      pop.appendChild(el('a', { role: 'menuitem', href: 'tableau-de-bord.html', text: t('Tableau de bord') }));
    }
    // le panier, comme dans l'atelier : l'icône du chariot et le nombre d'articles ; il s'ouvre dans l'atelier
    const items = cartCount();
    const cart = el('a', { role: 'menuitem', class: 'cart', href: `atelier/?panier${en() ? '&lang=en' : ''}`, target: '_blank', rel: 'noopener', 'aria-label': items ? trFn`Mon panier : ${items} article(s)` : t('Mon panier') });
    // le texte, puis à droite le chariot avec le nombre d'articles dans son coin (comme dans l'atelier)
    cart.appendChild(el('span', { text: t('Mon panier') }));
    const ico = el('span', { class: 'cart-ico', 'aria-hidden': 'true' });
    ico.innerHTML = CART_ICON;
    if (items) ico.appendChild(el('b', { class: 'cart-count', text: String(items) }));
    cart.appendChild(ico);
    pop.appendChild(cart);
    const out = el('button', { type: 'button', role: 'menuitem', text: t('Se déconnecter') });
    out.addEventListener('click', () => {
      const idle = btnBusy(out, t('Déconnexion…'));
      account().then((A) => A.signOut()).then(() => { user = null; render(); closePop(); })
        .catch((e) => { idle(); out.textContent = (e && e.message) || t('Se déconnecter'); });
    });
    pop.appendChild(out);
    pop.querySelectorAll('a').forEach((x) => x.addEventListener('click', closePop));
    const r = a.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
    pop.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
    pop.hidden = false;
    a.setAttribute('aria-expanded', 'true');
    const first = pop.querySelector('[role="menuitem"]');
    if (first && keyboard) first.focus();
  }
  function closePop() {
    if (!pop || pop.hidden) return;
    pop.hidden = true;
    document.querySelectorAll('a.nav-account').forEach((a) => a.setAttribute('aria-expanded', 'false'));
  }

  // ---------- La fenêtre de connexion ----------
  let modal = null, mode = 'signin';
  function buildModal() {
    addStyle();
    const close = el('button', { type: 'button', class: 'x', 'aria-label': t('Fermer'), text: '×' });
    const google = el('button', { type: 'button', class: 'btn google' });
    google.innerHTML = GOOGLE;
    google.appendChild(el('span', { text: t('Continuer avec Google') }));
    const tabs = el('div', { class: 'tabs', role: 'tablist' }, [
      el('button', { type: 'button', 'data-mode': 'signin', role: 'tab', text: t('J’ai déjà un compte') }),
      el('button', { type: 'button', 'data-mode': 'signup', role: 'tab', text: t('Créer un compte') }),
    ]);
    const nameField = el('label', { hidden: '' }, [el('span', {}, [`${t('Prénom')} `, el('small', { text: t('(facultatif)') })]), el('input', { id: 'accm-name', type: 'text', autocomplete: 'name', maxlength: '60' })]);
    const emailField = el('label', {}, [t('E-mail'), el('input', { id: 'accm-email', type: 'email', autocomplete: 'email', inputmode: 'email', required: '' })]);
    // (l'œil : afficher ou masquer le mot de passe, comme dans l'atelier)
    const eye = el('button', { type: 'button', class: 'pw-eye', 'aria-label': t('Afficher le mot de passe') });
    eye.innerHTML = EYE;
    const pwInput = el('input', { id: 'accm-password', type: 'password', autocomplete: 'current-password', required: '' });
    eye.onclick = () => {
      const show = pwInput.type === 'password';
      pwInput.type = show ? 'text' : 'password';
      eye.innerHTML = show ? EYE_OFF : EYE;
      eye.setAttribute('aria-label', show ? t('Masquer le mot de passe') : t('Afficher le mot de passe'));
    };
    const pwField = el('label', {}, [t('Mot de passe'), el('span', { class: 'pw' }, [pwInput, eye])]);
    const submit = el('button', { type: 'submit', class: 'btn btn-primary', id: 'accm-submit' });
    const forgot = el('button', { type: 'button', id: 'accm-forgot', text: t('Mot de passe oublié ?') });
    const magic = el('button', { type: 'button', id: 'accm-magic', text: t('Lien de connexion par e-mail') });
    const form = el('form', { novalidate: '' }, [nameField, emailField, pwField, el('div', { id: 'auth-captcha', hidden: '' }), submit, el('p', { class: 'links' }, [forgot, ' · ', magic])]);
    const status = el('p', { class: 'status', role: 'status' });
    const legal = el('p', { class: 'legal' }, [`${t('En continuant, vous acceptez notre')} `, el('a', { href: 'confidentialite.html', target: '_blank', rel: 'noopener', text: t('politique de confidentialité') }), '.']);
    const card = el('div', { class: 'card' }, [close, el('h2', { id: 'accm-title', text: t('Bienvenue à l’atelier') }), el('p', { class: 'sub', text: t('Retrouvez vos œuvres sur tous vos appareils.') }), google, el('p', { class: 'or', text: t('ou') }), tabs, form, status, legal]);
    modal = el('div', { class: 'acc-modal', id: 'acc-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'accm-title', hidden: '' }, [card]);
    document.body.appendChild(modal);

    const say = (msg, err) => { status.textContent = msg || ''; status.classList.toggle('err', !!err); };
    const setMode = (m) => {
      mode = m;
      tabs.querySelectorAll('button').forEach((b) => { b.classList.toggle('on', b.dataset.mode === m); b.setAttribute('aria-selected', b.dataset.mode === m ? 'true' : 'false'); });
      nameField.hidden = m !== 'signup';
      submit.textContent = m === 'signup' ? t('Créer mon compte') : t('Se connecter');
      form.querySelector('#accm-password').setAttribute('autocomplete', m === 'signup' ? 'new-password' : 'current-password');
      say('');
    };
    setMode('signin');
    // une demande à la fois ; le message dit où l'on en est
    const busy = (fn, okMsg, hit) => {
      const btns = card.querySelectorAll('button');
      const idle = btnBusy(hit || null);
      btns.forEach((b) => { b.disabled = true; });
      say(t('Un instant…'));
      return Promise.resolve().then(fn)
        .then((r) => { if (okMsg !== null) say(typeof okMsg === 'function' ? okMsg(r) : okMsg || ''); return r; })
        .catch((e) => { say((e && e.message) || String(e), true); })
        .finally(() => { idle(); btns.forEach((b) => { b.disabled = false; }); });
    };
    const email = () => form.querySelector('#accm-email').value.trim();
    close.onclick = closeModal;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal && !modal.hidden) closeModal(); });
    tabs.querySelectorAll('button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    google.onclick = () => busy(() => account().then((A) => A.signInWith('google')), null, google);
    form.onsubmit = (e) => {
      e.preventDefault();
      const em = email(), pw = form.querySelector('#accm-password').value, nm = form.querySelector('#accm-name').value.trim();
      if (!em || !pw) { say(t('Indiquez votre e-mail et votre mot de passe.'), true); return; }
      if (mode === 'signup') {
        busy(() => account().then((A) => {
          const r = A.checkPassword(pw, { email: em, name: nm });
          if (!r.ok) throw new Error(trFn`Mot de passe trop faible : ${r.problems.join(' ; ')}.`);
          // (le lien de confirmation ramène sur Mes commandes si l'inscription s'y est faite ; ?bienvenue : la
          // page dit, au retour, que l'adresse est confirmée)
          return A.signUpEmail(em, pw, nm, `${location.origin}/${isOrders() ? 'commandes.html' : ''}?${WELCOME}`);
        }).then((r) => {
          if (window.Atelier && window.Atelier.track) window.Atelier.track('Inscription', { via: 'email' });
          const confirm = !!(r && r.needsConfirm);
          const msg = confirm ? trFn`Compte créé : confirmez votre e-mail avec le lien envoyé à ${em}, puis connectez-vous.` : '';
          if (confirm) setMode('signin');
          // retour à l'accueil, où une fenêtre dit la suite (déjà sur l'accueil, ou sur Mes commandes : elle
          // remplace celle-ci, sur place)
          try { sessionStorage.setItem(NOTICE_KEY, JSON.stringify({ confirm, email: em, at: Date.now() })); } catch (e) { /* ignoré */ }
          if (isHome() || isOrders()) { closeModal(); showNotice(); } else location.assign('/');
          return msg;
        }), (m) => m, submit);
      } else {
        busy(() => account().then((A) => A.signInEmail(em, pw)).then(() => closeModal()), '', submit);
      }
    };
    forgot.onclick = () => {
      const em = email();
      if (!em) { say(t('Indiquez d’abord votre e-mail.'), true); return; }
      // (le nouveau mot de passe se choisit dans l'atelier, qui a le formulaire)
      busy(() => account().then((A) => A.resetPassword(em, `${location.origin}/atelier/`)), trFn`Si un compte existe pour ${em}, un lien pour choisir un nouveau mot de passe vient d’y être envoyé.`);
    };
    magic.onclick = () => {
      const em = email();
      if (!em) { say(t('Indiquez d’abord votre e-mail.'), true); return; }
      busy(() => account().then((A) => A.magicLink(em)), trFn`Si un compte existe pour ${em}, un lien de connexion vient d’y être envoyé : ouvrez-le sur cet appareil. Pas encore de compte ? Choisissez « Créer un compte ».`);
    };
  }
  let lastFocus = null;
  function openModal() {
    if (!modal) buildModal();
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    // le module se charge pendant qu'on remplit le formulaire
    account().catch(() => {});
    const first = modal.querySelector('#accm-email');
    if (first && window.matchMedia('(min-width: 601px)').matches) setTimeout(() => first.focus(), 30);
  }
  function closeModal() {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.documentElement.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  // le bandeau de l'accueil après la création d'un compte (laissé par la fenêtre, une seule fois)
  const NOTICE_KEY = 'atelier-gribouille:site-notice';
  const isHome = () => /^\/(index\.html)?$/.test(location.pathname);
  const isOrders = () => /\/commandes\.html$/.test(location.pathname);
  const MAIL_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M4 7.5l8 6 8-6"/></svg>';
  const HELLO_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
  const OK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.5 9.5"/></svg>';
  const WARN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.4v.1"/></svg>';
  // fixed : une fenêtre donnée (retour du lien de confirmation) ; sinon, celle laissée par l'inscription
  function showNotice(fixed) {
    let n = fixed && fixed.kind ? fixed : null;
    if (!n) {
      try { n = JSON.parse(sessionStorage.getItem(NOTICE_KEY) || 'null'); sessionStorage.removeItem(NOTICE_KEY); } catch (e) { /* ignoré */ }
      if (!n || !(Date.now() - n.at < 10 * 60e3)) return;
    }
    addStyle();
    const old = document.querySelector('.acc-notice');
    if (old) old.remove();
    const box = el('div', { class: 'acc-modal acc-notice', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'acc-notice-title' });
    const card = el('div', { class: 'card' });
    const ico = el('span', { class: 'ico' });
    const kind = n.kind || '';
    ico.innerHTML = kind === 'expired' ? WARN_ICON : kind ? OK_ICON : n.confirm ? MAIL_ICON : HELLO_ICON;
    const title = kind === 'expired' ? t('Ce lien n’est plus valable') : kind ? t('Adresse e-mail confirmée') : n.confirm ? t('Votre compte est créé') : t('Bienvenue à l’atelier !');
    const h = el('h2', { id: 'acc-notice-title', text: title });
    const p = el('p');
    if (kind === 'confirmed') p.textContent = t('Votre compte est activé et vous êtes connecté : vos œuvres vous suivent sur tous vos appareils.');
    else if (kind === 'signin') p.textContent = t('Votre compte est activé. Connectez-vous pour retrouver vos œuvres sur tous vos appareils.');
    else if (kind === 'expired') p.textContent = t('Le lien de confirmation ne sert qu’une fois et expire après 24 heures. Si votre adresse est déjà confirmée, connectez-vous ; sinon, créez à nouveau votre compte avec la même adresse pour recevoir un nouveau lien.');
    else if (n.confirm && typeof n.email === 'string' && n.email) {
      // (l'adresse en gras, insérée comme texte)
      const [before, after] = t('Pour l’activer, ouvrez le lien que nous venons d’envoyer à {0}, puis connectez-vous.').split('{0}');
      p.append(before || '', el('b', { text: n.email }), after || '');
    } else p.textContent = t('Votre compte est créé : vos œuvres vous suivent sur tous vos appareils.');
    const x = el('button', { type: 'button', class: 'x', 'aria-label': t('Fermer'), text: '×' });
    const login = kind === 'signin' || kind === 'expired';
    const ok = el('button', { type: 'button', class: 'btn btn-primary', text: login ? t('Se connecter') : t('C’est noté') });
    const shut = () => { box.remove(); document.documentElement.style.overflow = ''; document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') shut(); };
    x.onclick = shut;
    ok.onclick = () => { shut(); if (login) openModal(); };
    box.addEventListener('click', (e) => { if (e.target === box) shut(); });
    document.addEventListener('keydown', esc);
    card.append(x, ico, h, p);
    if (n.confirm && !kind) card.append(el('p', { class: 'hint', text: t('Rien reçu ? Regardez dans les courriers indésirables.') }));
    card.append(ok);
    box.append(card);
    document.body.appendChild(box);
    document.documentElement.style.overflow = 'hidden';
    setTimeout(() => ok.focus(), 30);
  }
  // Retour du lien de confirmation de l'inscription (?bienvenue, ajouté au lien par l'inscription) : la
  // page le dit. Session ouverte : « vous êtes connecté » ; lien ouvert dans un autre navigateur (la session
  // ne s'ouvre que là où l'on s'est inscrit, mais l'adresse est bien confirmée) : « connectez-vous » ;
  // lien déjà servi ou expiré : on l'explique. Le repère quitte l'adresse tout de suite.
  const WELCOME = 'bienvenue';
  function welcomeBack() {
    let u;
    try { u = new URL(location.href); } catch (e) { return; }
    if (!u.searchParams.has(WELCOME)) return;
    const hash = new URLSearchParams(u.hash.replace(/^#/, ''));
    const failed = u.searchParams.has('error_description') || hash.has('error_description') || u.searchParams.has('error') || hash.has('error');
    u.searchParams.delete(WELCOME);
    if (failed) {
      ['error', 'error_code', 'error_description'].forEach((k) => { u.searchParams.delete(k); hash.delete(k); });
      u.hash = hash.toString();
    }
    try { history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch (e) { /* ignoré */ }
    const show = (kind) => { if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => showNotice({ kind })); else showNotice({ kind }); };
    if (failed) { show('expired'); return; }
    const wait = () => account().then((A) => new Promise((res) => {
      if (A.user()) { res(A.user()); return; }
      A.onChange((usr) => res(usr));
      setTimeout(() => res(A.user()), 8000);
    }));
    const go = () => wait().then((usr) => show(usr ? 'confirmed' : 'signin'), () => show('signin'));
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', go); else go();
    return true;
  }
  render();
  const back = welcomeBack();
  if (isHome() && !back) {
    if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', showNotice); else showNotice();
  }
  // retour d'une connexion Google ou d'un lien reçu par e-mail : la session s'établit ici, sur la page
  // (après les autres scripts de la page : la configuration, atelier/config.js, est chargée ensuite)
  if (/[?&](code|error_description)=/.test(location.search) || /access_token=/.test(location.hash)) window.addEventListener('DOMContentLoaded', () => { account().catch(() => {}); });
  // connecté d'après l'appareil : la session est vérifiée auprès du serveur juste après le chargement
  // de la page (le module des comptes, comme l'atelier) ; une session qui n'est plus valable
  // (déconnexion ailleurs, jeton expiré) n'affiche plus la pastille : le site et l'atelier disent la même
  // chose. Sans jeton sur l'appareil, rien n'est chargé.
  else if (storedUser()) {
    const check = () => { account().catch(() => {}); };
    if (document.readyState === 'complete') setTimeout(check, 300);
    else window.addEventListener('load', () => setTimeout(check, 300));
  }
  // (account : le module des comptes de l'atelier, chargé au besoin — la page Mes commandes s'en sert)
  window.SiteAccount = { open: openModal, account, busy: btnBusy, render: () => { user = storedUser(); render(); } };
})();
