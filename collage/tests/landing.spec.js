// Page d'accueil (landing/), servie telle qu'en ligne : une image dont le chargement échoue (réseau
// faible sur téléphone) est redemandée et finit par s'afficher.
const { test, expect } = require('@playwright/test');
const path = require('path');

const LANDING = path.join(__dirname, '..', '..', 'landing');

test('accueil : une image qui n’a pas pu se charger est redemandée', async ({ page }) => {
  let fails = 2; // les deux premières demandes de l'image Frise échouent
  const asked = [];
  await page.route('http://accueil.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/img/oeuvre-frise.jpg') { asked.push(url.search); if (fails-- > 0) return route.abort('connectionreset'); }
    if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname) });
  });
  await page.goto('http://accueil.test/');
  const frise = page.locator('img[src*="oeuvre-frise"]');
  await frise.scrollIntoViewIfNeeded();
  await expect.poll(() => frise.evaluate((i) => i.naturalWidth), { timeout: 15000 }).toBe(900);
  expect(asked.length).toBe(3);
  expect(asked.slice(1)).toEqual(['?r=1', '?r=2']);
});

// L'en-tête porte le compte : toujours une pastille ronde et entourée, l'icône de profil sans session ;
// la photo du compte (ou son initiale), sans le prénom, quand l'atelier (même origine) a une session
// Supabase dans le stockage local (compte.js).
test('accueil : la pastille du compte, ronde, l’icône sans session, la photo ou l’initiale avec', async ({ browser }) => {
  const serve = async (page) => page.route('http://accueil.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname) });
  });
  const round = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { w: Math.round(r.width), h: Math.round(r.height), radius: cs.borderTopLeftRadius, border: cs.borderTopStyle }; });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await serve(page);
  await page.goto('http://accueil.test/');
  const acc = page.locator('a.nav-account');
  await expect(acc).toBeVisible();
  await expect(acc).toHaveAttribute('aria-label', 'Se connecter');
  await expect(acc.locator('svg')).toBeVisible();
  await expect(acc.locator('span')).toHaveText('Se connecter'); // (pour les lecteurs d'écran ; invisible)
  expect(await acc.locator('span').evaluate((e) => e.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  expect(await round(acc)).toEqual({ w: 38, h: 38, radius: '50%', border: 'solid' });
  // tout l'en-tête tient sur un téléphone, sans défilement horizontal
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // en anglais : traduit avec le reste
  await page.goto('http://accueil.test/?lang=en');
  await expect(page.locator('a.nav-account')).toHaveAttribute('aria-label', 'Sign in');
  await ctx.close();
  // une session de l'atelier : l'initiale dans la pastille, sans le prénom
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page2 = await ctx2.newPage();
  await serve(page2);
  await page2.addInitScript(() => {
    localStorage.setItem('atelier-gribouille:lang', 'fr');
    localStorage.setItem('sb-fakeproj-auth-token', JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { email: 'lou@example.org', user_metadata: { name: 'Lou' } } }));
  });
  await page2.goto('http://accueil.test/');
  const acc2 = page2.locator('a.nav-account');
  await expect(acc2).toHaveClass(/on/);
  await expect(acc2).toHaveAttribute('aria-label', 'Mon compte');
  await expect(acc2.locator('.acc-avatar')).toHaveText('L');
  await expect(acc2.locator('.acc-avatar')).toBeVisible();
  await expect(acc2.locator('svg')).toBeHidden();
  expect(await acc2.locator('span').evaluate((e) => e.getBoundingClientRect().width)).toBeLessThanOrEqual(1); // (pas de prénom visible)
  expect(await round(acc2)).toEqual({ w: 38, h: 38, radius: '50%', border: 'solid' });
  // la pastille ouvre un menu : « L'atelier », « Mon compte » (l'atelier, panneau du compte), « Mes commandes » (la page du site), « Mon panier » et « Se déconnecter »
  await acc2.click();
  const pop = page2.locator('.acc-pop');
  await expect(pop).toBeVisible();
  await expect(pop.locator('[role="menuitem"]')).toHaveText(['L’atelier', 'Mon compte', 'Mes commandes', 'Mon panier', 'Se déconnecter']);
  // ouvert au doigt ou à la souris : aucune entrée ne prend le curseur (pas de contour)
  expect(await page2.evaluate(() => !!document.activeElement.closest('.acc-pop'))).toBe(false);
  expect(await pop.locator('a').first().getAttribute('href')).toBe('atelier/'); // « L'atelier », tel quel
  expect(await pop.locator('a').nth(1).getAttribute('href')).toBe('atelier/?compte');
  expect(await pop.locator('a').nth(2).getAttribute('href')).toBe('commandes.html'); // « Mes commandes » : leur page sur le site
  expect(await pop.locator('a').nth(2).getAttribute('target')).toBeNull(); // (dans cet onglet)
  // « Mon panier » : l'icône du chariot, pas de nombre sans article ; ouvre le panier dans l'atelier
  const cart = pop.locator('a.cart');
  expect(await cart.getAttribute('href')).toBe('atelier/?panier');
  await expect(cart.locator('svg')).toBeVisible();
  await expect(cart.locator('.cart-count')).toHaveCount(0);
  await page2.keyboard.press('Escape');
  // deux articles (quantités 2 et 1) dans le panier de l'atelier : « 3 »
  await page2.evaluate(() => localStorage.setItem('atelier-gribouille:panier', JSON.stringify([{ qty: 2 }, { qty: 1 }])));
  await acc2.click();
  await expect(pop.locator('a.cart .cart-count')).toHaveText('3');
  await expect(pop.locator('a.cart')).toHaveAttribute('aria-label', 'Mon panier : 3 article(s)');
  expect(page2.url()).toBe('http://accueil.test/');
  await page2.keyboard.press('Escape');
  await expect(pop).toBeHidden();
  await ctx2.close();
  // l'administrateur (rôle donné par le serveur) : « Tableau de bord » en plus, après « Mes commandes »
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageA = await ctxA.newPage();
  await serve(pageA);
  await pageA.addInitScript(() => {
    localStorage.setItem('atelier-gribouille:lang', 'fr');
    localStorage.setItem('sb-fakeproj-auth-token', JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { email: 'admin@example.org', app_metadata: { atelier_role: 'admin' }, user_metadata: { name: 'Admin' } } }));
  });
  await pageA.goto('http://accueil.test/');
  await pageA.locator('a.nav-account').click();
  await expect(pageA.locator('.acc-pop [role="menuitem"]')).toHaveText(['L’atelier', 'Mon compte', 'Mes commandes', 'Gestion des commandes', 'Tableau de bord', 'Mon panier', 'Se déconnecter']);
  expect(await pageA.locator('.acc-pop a').nth(3).getAttribute('href')).toBe('gestion-commandes.html');
  expect(await pageA.locator('.acc-pop a').nth(4).getAttribute('href')).toBe('tableau-de-bord.html');
  await ctxA.close();
  // avec une photo de compte (Google) : la photo, sans initiale ; l'en-tête tient sur un téléphone
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page3 = await ctx3.newPage();
  await serve(page3);
  await page3.addInitScript(() => {
    localStorage.setItem('atelier-gribouille:lang', 'fr');
    if (!localStorage.getItem('sb-fakeproj-auth-token')) localStorage.setItem('sb-fakeproj-auth-token', JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { email: 'lou@example.org', user_metadata: { name: 'Lou', avatar_url: 'https://lh3.googleusercontent.com/a/photo-de-lou=s96-c' } } }));
  });
  await page3.goto('http://accueil.test/');
  const av = page3.locator('a.nav-account .acc-avatar');
  await expect(av).toHaveText('');
  expect(await av.evaluate((e) => e.style.backgroundImage)).toContain('lh3.googleusercontent.com/a/photo-de-lou');
  // une adresse d'image qui n'est pas une photo de compte Google : refusée, l'initiale à la place
  await page3.evaluate(() => { const k = 'sb-fakeproj-auth-token'; const s = JSON.parse(localStorage.getItem(k)); s.user.user_metadata.avatar_url = 'https://evil.example/x.png"); background: red; ("'; localStorage.setItem(k, JSON.stringify(s)); });
  await page3.reload();
  await expect(page3.locator('a.nav-account .acc-avatar')).toHaveText('L');
  expect(await page3.locator('a.nav-account .acc-avatar').evaluate((e) => e.style.backgroundImage)).toBe('');
  expect(await page3.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await ctx3.close();
});

// Se connecter ou créer un compte depuis les pages du site : la fenêtre s'ouvre sur la page même, on y
// reste ; un compte créé ramène à l'accueil (faux service des comptes, vrai module de l'atelier, chargé
// au besoin).
test('site : connexion sans quitter la page, création de compte puis accueil ; menu du compte ; déconnexion', async ({ browser }) => {
  const FAKE = require('fs').readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const COLLAGE = path.join(__dirname, '..');
  for (const f of ['index.html', 'tarifs.html']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const loaded = [];
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/atelier/')) loaded.push(url.pathname);
      if (url.pathname === '/atelier/vendor/supabase.js') return route.fulfill({ contentType: 'text/javascript', body: FAKE });
      if (url.pathname === '/atelier/config.js') return route.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: 'https://fake.supabase.co', supabaseAnonKey: 'anon' };" });
      if (url.pathname === '/atelier/js/account.js') return route.fulfill({ path: path.join(COLLAGE, 'js', 'account.js') });
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
    });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
    const home = `http://accueil.test/${f === 'index.html' ? '' : f}`;
    await page.goto(home);
    // rien de chargé à l'arrivée : le service des comptes ne vient qu'au besoin
    expect(loaded.filter((p) => /supabase|account/.test(p))).toEqual([]);
    await page.locator('a.nav-account').click();
    const modal = page.locator('#acc-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('h2')).toHaveText('Bienvenue à l’atelier');
    expect(page.url(), f).toBe(home);
    // créer un compte : mot de passe trop faible refusé, puis accepté ; retour à l'accueil, connecté
    await modal.locator('[data-mode="signup"]').click();
    await page.fill('#accm-name', 'Camille');
    await page.fill('#accm-email', 'camille@example.org');
    // l'œil affiche puis masque le mot de passe
    await page.fill('#accm-password', 'faible');
    await expect(page.locator('#accm-password')).toHaveAttribute('type', 'password');
    await page.locator('#acc-modal .pw-eye').click();
    await expect(page.locator('#accm-password')).toHaveAttribute('type', 'text');
    await expect(page.locator('#acc-modal .pw-eye')).toHaveAttribute('aria-label', 'Masquer le mot de passe');
    await page.locator('#acc-modal .pw-eye').click();
    await expect(page.locator('#accm-password')).toHaveAttribute('type', 'password');
    await page.locator('#accm-submit').click();
    await expect(modal.locator('.status')).toContainText('Mot de passe trop faible');
    await page.fill('#accm-password', 'Rouge-Soleil-42');
    await page.locator('#accm-submit').click();
    // le compte créé : retour à l'accueil, un bandeau le dit (une seule fois)
    await expect(page).toHaveURL('http://accueil.test/');
    await expect(page.locator('.acc-notice h2')).toHaveText('Bienvenue à l’atelier !');
    await expect(page.locator('.acc-notice')).toContainText('Votre compte est créé');
    await page.locator('.acc-notice .btn').click();
    await expect(page.locator('.acc-notice')).toHaveCount(0);
    await page.goto(home);
    await expect(page.locator('.acc-notice')).toHaveCount(0);
    await expect(modal).toBeHidden();
    const acc = page.locator('a.nav-account');
    await expect(acc).toHaveClass(/on/);
    await expect(acc.locator('.acc-avatar')).toHaveText('C');
    // le menu : se déconnecter, sur la page
    await acc.click();
    await page.locator('.acc-pop button').click();
    await expect(acc).not.toHaveClass(/on/);
    await expect(acc).toHaveAttribute('aria-label', 'Se connecter');
    // se connecter : mauvais mot de passe, puis le bon
    await acc.click();
    await expect(modal).toBeVisible();
    await modal.locator('[data-mode="signin"]').click();
    await page.fill('#accm-email', 'camille@example.org');
    await page.fill('#accm-password', 'Mauvais-Mot-42');
    await page.locator('#accm-submit').click();
    await expect(modal.locator('.status')).toHaveText('E-mail ou mot de passe incorrect.');
    await page.fill('#accm-password', 'Rouge-Soleil-42');
    await page.locator('#accm-submit').click();
    await expect(modal).toBeHidden();
    await expect(acc.locator('.acc-avatar')).toHaveText('C');
    expect(page.url(), f).toBe(home);
    // Google : la connexion déléguée revient sur cette page-ci
    await acc.click();
    await page.locator('.acc-pop button').click();
    await acc.click();
    await modal.locator('.google').click();
    await expect.poll(() => page.evaluate(() => window.__fake.calls.filter((c) => c[0] === 'oauth').length)).toBe(1);
    expect(await page.evaluate(() => window.__fake.calls.find((c) => c[0] === 'oauth')[2])).toBe(`http://accueil.test/${f === 'index.html' ? '' : f}`);
    // mot de passe oublié : le lien ramène dans l'atelier, qui a le formulaire
    await page.fill('#accm-email', 'camille@example.org');
    await page.locator('#accm-forgot').click();
    await expect(modal.locator('.status')).toContainText('nouveau mot de passe');
    // Échap ferme la fenêtre
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    // en anglais
    await page.goto(`${home}?lang=en`);
    await page.locator('a.nav-account').click();
    await expect(page.locator('#acc-modal h2')).toHaveText('Welcome to the studio');
    await expect(page.locator('#accm-submit')).toHaveText('Sign in');
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1280, height: 800 } };
// Le choix de langue flotte en bas à droite de l'accueil et de la page Tarifs, sur téléphone comme sur ordinateur, et
// reste en place quand on défile ; il traduit la page.
test('accueil et Tarifs : le choix de langue flotte en bas à droite, sur téléphone et sur ordinateur', async ({ browser }) => {
  for (const [page0, opts] of [['index.html', PHONE], ['index.html', DESK], ['tarifs.html', PHONE], ['tarifs.html', DESK], ['idees-dessins-enfants.html', PHONE], ['photographier-les-dessins.html', DESK]]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? page0 : url.pathname) });
    });
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
    await page.goto('http://accueil.test/');
    const sw = page.locator('.lang-float');
    await expect(sw).toBeVisible();
    await expect(page.locator('header .lang-switch')).toHaveCount(0);
    const where = () => sw.evaluate((e) => { const r = e.getBoundingClientRect(); return { right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom) }; });
    expect(await where()).toEqual({ right: 16, bottom: 16 });
    await page.evaluate(() => window.scrollTo(0, 1500));
    expect(await where()).toEqual({ right: 16, bottom: 16 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(opts.viewport.width);
    await sw.locator('[data-lang="en"]').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await ctx.close();
  }
});

// Sur téléphone, l'accueil a un menu à trois traits : les sections de la page et les autres pages ;
// il se referme en choisissant un lien, par Échap ou en touchant ailleurs. Pas de menu sur ordinateur.
test('accueil : menu à trois traits sur téléphone, avec les sections et les pages du site', async ({ browser }) => {
  const serve = (page) => page.route('http://accueil.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname) });
  });
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await serve(page);
  await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
  await page.goto('http://accueil.test/');
  const burger = page.locator('#nav-burger');
  const menu = page.locator('#nav-menu');
  await expect(burger).toBeVisible();
  await expect(menu).toBeHidden();
  await burger.click();
  await expect(menu).toBeVisible();
  await expect(burger).toHaveAttribute('aria-expanded', 'true');
  expect(await menu.locator('a').allTextContents()).toEqual(['Comment ça marche', 'L’atelier', 'Tarifs', 'Guide pour photographier les dessins', 'Questions fréquentes', 'À propos', 'Contact']);
  const hrefs = await menu.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  // (plus de « Les styles », « Chez vous » ni « Idées » dans le menu)
  expect(hrefs).toEqual(['#comment', 'atelier/', 'tarifs.html', 'photographier-les-dessins.html', '#questions', 'a-propos.html', 'mailto:contact@ateliergribouille.art']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // un lien de section : on y va, le menu se referme
  await menu.locator('a[href="#questions"]').click();
  await expect(menu).toBeHidden();
  await expect(burger).toHaveAttribute('aria-expanded', 'false');
  // Échap, puis toucher ailleurs
  await burger.click();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await burger.click();
  await page.mouse.click(200, 700);
  await expect(menu).toBeHidden();
  // en anglais : traduit
  await page.goto('http://accueil.test/?lang=en');
  await page.locator('#nav-burger').click();
  await expect(page.locator('#nav-menu a').nth(3)).toHaveText('Guide to photographing drawings');
  await ctx.close();
  // sur ordinateur : le même menu (les sections quittent l'en-tête), en carte sous le bouton, à droite
  const ctx2 = await browser.newContext(DESK);
  const page2 = await ctx2.newPage();
  await serve(page2);
  await page2.goto('http://accueil.test/');
  await expect(page2.locator('#nav-burger')).toBeVisible();
  await expect(page2.locator('header .wrap > nav a[href="#comment"]')).toBeHidden();
  await page2.locator('#nav-burger').click();
  const menu2 = page2.locator('#nav-menu');
  await expect(menu2).toBeVisible();
  expect(await menu2.locator('a').allTextContents()).toEqual(['Comment ça marche', 'L’atelier', 'Tarifs', 'Guide pour photographier les dessins', 'Questions fréquentes', 'À propos', 'Contact']);
  const box = await menu2.boundingBox(), btn = await page2.locator('#nav-burger').boundingBox();
  expect(box.width).toBeLessThan(400);
  expect(Math.abs(box.x + box.width - (btn.x + btn.width))).toBeLessThan(4);
  await page2.keyboard.press('Escape');
  await expect(menu2).toBeHidden();
  await ctx2.close();
});

// Tarifs, Idées et Photographier ont l'en-tête de l'accueil (compte, menu à trois traits sur téléphone,
// choix de langue flottant) et, en haut, le bouton « Créer une œuvre » de l'accueil.
test('Tarifs, Idées, Photographier : l’en-tête de l’accueil et « Créer une œuvre » en haut', async ({ browser }) => {
  for (const f of ['tarifs.html', 'idees-dessins-enfants.html', 'photographier-les-dessins.html', 'a-propos.html']) {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: path.join(LANDING, url.pathname.slice(1)) });
    });
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
    await page.goto(`http://accueil.test/${f}`);
    await expect(page.locator('a.nav-account'), f).toHaveAttribute('aria-label', 'Se connecter');
    await expect(page.locator('.lang-float'), f).toBeVisible();
    await page.locator('#nav-burger').click();
    await expect(page.locator('#nav-menu a'), f).toHaveCount(7);
    await page.keyboard.press('Escape');
    const cta = page.locator('.page-cta a');
    await expect(cta, f).toHaveText('Créer une œuvre');
    expect(await cta.getAttribute('href')).toBe('atelier/?nouveau');
    // en haut : visible sans défiler, sous le titre
    const box = await cta.boundingBox(), h1 = await page.locator('h1').boundingBox();
    expect(box.y, f).toBeGreaterThan(h1.y);
    expect(box.y + box.height, f).toBeLessThan(844);
    expect(box.width, `${f} : pleine largeur sur téléphone`).toBeGreaterThan(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), f).toBeLessThanOrEqual(390);
    // en anglais aussi
    await page.goto(`http://accueil.test/${f}?lang=en`);
    await expect(page.locator('.page-cta a'), f).toHaveText('Create an artwork');
    await ctx.close();
  }
});

// La page Idées ne parle que de ce que fait l'atelier : ni calendrier, ni cartes, ni papier cadeau.
test('Idées : ni calendrier, ni cartes, ni papier cadeau ; cinq idées', async ({ page }) => {
  await page.goto(`file://${LANDING}/idees-dessins-enfants.html`);
  const text = (await page.locator('body').innerText()) + (await page.title());
  expect(text).not.toMatch(/calendrier|cartes? de vœux|papier cadeau|faire-part|imprimeur en ligne/i);
  await expect(page.locator('.idea')).toHaveCount(5);
  await expect(page.locator('.toc li')).toHaveCount(5);
  expect(await page.title()).toContain('5 idées');
});

// Tarifs, impressions : la livraison n'est pas comprise dans les prix (nulle part « incluse ») ; sous la
// grille, un visuel par taille, puis ses deux notes, côte à côte sur ordinateur (la même chambre, à la même échelle), qui défile de
// côté sur téléphone sans faire défiler la page.
test('Tarifs : livraison en supplément ; sous la grille, un visuel par taille, puis ses deux notes (côte à côte sur ordinateur)', async ({ browser }) => {
  for (const opts of [PHONE, DESK]) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    await page.goto(`file://${LANDING}/tarifs.html`);
    const text = await page.locator('body').innerText();
    expect(text).not.toMatch(/livraison[^.]*inclus|inclu[^.]*livraison/i);
    await expect(page.locator('#impressions > .wrap > p').first()).toHaveText('Prix TTC, hors frais de livraison.');
    // (aucun fichier HD n'est promis avec une commande : il se vend à part)
    expect(await page.locator('body').innerText()).not.toMatch(/fichier HD (offert|est inclus)|avec le fichier HD/i);
    const notes = page.locator('#impressions .sizes + .notes .note');
    await expect(notes).toHaveCount(2);
    await expect(notes.first()).toContainText('Avec ou sans passe-partout');
    if (opts === DESK) { // ordinateur : côte à côte, sur toute la largeur de la grille
      const [a, b, g] = await Promise.all([notes.nth(0).boundingBox(), notes.nth(1).boundingBox(), page.locator('#impressions table.grid-prices').boundingBox()]);
      expect(Math.abs(a.y - b.y)).toBeLessThan(2);
      expect(a.x - g.x).toBeLessThan(2);
      expect(g.x + g.width - (b.x + b.width)).toBeLessThan(2);
    }
    const figs = page.locator('#impressions table.grid-prices + .sizes figure');
    await expect(figs.locator('figcaption')).toHaveText(['21 × 30 cm', '30 × 40 cm', '40 × 50 cm', '50 × 70 cm', '70 × 100 cm']);
    for (const im of await figs.locator('img').all()) {
      await im.scrollIntoViewIfNeeded();
      await expect.poll(() => im.evaluate((i) => i.complete && i.naturalWidth)).toBe(800);
    }
    // les trois toiles du kit DIY, sous le tableau du kit
    const toiles = page.locator('#diy .diy-sizes figure');
    await expect(toiles.locator('figcaption')).toHaveText(['80 × 80 cm', '100 × 100 cm', '97 × 130 cm']);
    for (const im of await toiles.locator('img').all()) {
      await im.scrollIntoViewIfNeeded();
      await expect.poll(() => im.evaluate((i) => i.complete && i.naturalWidth)).toBe(800);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (opts === PHONE) expect(await page.locator('#impressions .sizes').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await ctx.close();
  }
});

// Pages de l'équipe, sur téléphone : la porte (code de la double authentification) tient dans son encadré
test('équipe, téléphone : le code de la double authentification et « Valider » restent dans l’encadré', async ({ browser }) => {
  for (const f of ['gestion-commandes.html', 'tableau-de-bord.html']) {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      if (url.pathname === '/commande-partage.js') return route.fulfill({ path: path.join(LANDING, '..', 'supabase', 'functions', '_shared', 'commande.js') });
      return route.fulfill({ path: path.join(LANDING, url.pathname.slice(1)) });
    });
    await page.goto(`http://accueil.test/${f}`);
    await page.evaluate(() => { document.getElementById('tb-gate').hidden = false; document.getElementById('tb-gate-text').textContent = 'Pour voir la gestion des commandes, saisissez le code de votre application d’authentification.'; document.getElementById('tb-mfa').hidden = false; });
    const box = await page.locator('#tb-gate').boundingBox();
    for (const sel of ['#tb-gate-text', '#tb-code', '#tb-code-ok']) {
      const r = await page.locator(sel).boundingBox();
      expect(r.x + r.width, `${f} ${sel}`).toBeLessThanOrEqual(box.x + box.width - 10);
    }
    await ctx.close();
  }
});

// Les originaux (kit et guide DIY) ne sont pas encore proposés : aucune page du site n'y mène, et les offres
// disent « Bientôt disponible » (comme la carte grisée de l'atelier)
test('site : aucun lien vers l’atelier des originaux ; « Bientôt disponible » à la place', async () => {
  const fs = require('fs');
  for (const f of fs.readdirSync(LANDING).filter((x) => x.endsWith('.html'))) {
    expect(fs.readFileSync(path.join(LANDING, f), 'utf8'), f).not.toMatch(/mode=toile|[?&]toile\b/);
  }
  expect(fs.readFileSync(path.join(LANDING, 'tarifs.html'), 'utf8')).toContain('is-soon" aria-disabled="true">Bientôt disponible');
  expect(fs.readFileSync(path.join(LANDING, 'index.html'), 'utf8')).toContain('<small>Bientôt disponible</small>');
});

// une adresse inconnue : la page introuvable (404.html, servie par Cloudflare Pages à toute profondeur),
// non indexée, ses liens partant de la racine du site, traduite en anglais
test('page introuvable : à toute profondeur, liens depuis la racine, en français et en anglais', async ({ browser }) => {
  const fs = require('fs');
  for (const lang of ['fr', 'en']) {
    const ctx = await browser.newContext(PHONE);
    const page = await ctx.newPage();
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      const f = path.join(LANDING, url.pathname.slice(1));
      return fs.existsSync(f) && fs.statSync(f).isFile() ? route.fulfill({ path: f }) : route.fulfill({ status: 404, path: path.join(LANDING, '404.html') });
    });
    await page.addInitScript((l) => localStorage.setItem('atelier-gribouille:lang', l), lang);
    await page.goto('http://accueil.test/un/chemin/inconnu.html');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('h1')).toHaveText(lang === 'fr' ? 'Ce dessin s’est envolé' : 'This drawing has flown away');
    expect(await page.$$eval('main a.btn', (as) => as.map((a) => new URL(a.href).pathname))).toEqual(['/', '/atelier/']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await ctx.close();
  }
});

// une inscription faite depuis Mes commandes : on y reste (la fenêtre de bienvenue s'ouvre sur place), et
// le lien de confirmation y ramène
test('Mes commandes : créer un compte depuis la page y laisse, sans renvoyer à l’accueil', async ({ browser }) => {
  const FAKE = require('fs').readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const COLLAGE = path.join(__dirname, '..');
  const ctx = await browser.newContext(PHONE);
  const page = await ctx.newPage();
  await page.route('http://accueil.test/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/atelier/vendor/supabase.js') return route.fulfill({ contentType: 'text/javascript', body: FAKE });
    if (url.pathname === '/atelier/config.js') return route.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: 'https://fake.supabase.co', supabaseAnonKey: 'anon' };" });
    if (url.pathname.startsWith('/atelier/js/')) return route.fulfill({ path: path.join(COLLAGE, 'js', url.pathname.slice('/atelier/js/'.length)) });
    if (url.pathname === '/commande-partage.js') return route.fulfill({ path: path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'commande.js') });
    if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
  });
  await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
  await page.goto('http://accueil.test/commandes.html');
  await page.locator('a.nav-account').click();
  const modal = page.locator('#acc-modal');
  await expect(modal).toBeVisible();
  await modal.locator('[data-mode="signup"]').click();
  await page.fill('#accm-name', 'Lou');
  await page.fill('#accm-email', 'lou@example.org');
  await page.fill('#accm-password', 'Rouge-Soleil-42');
  await page.locator('#accm-submit').click();
  await expect(page.locator('.acc-notice')).toContainText('Votre compte est créé');
  expect(page.url()).toBe('http://accueil.test/commandes.html');
  await ctx.close();
});

// Le lien de confirmation de l'inscription (?bienvenue) : au retour, la page dit que l'adresse est
// confirmée (connecté, ou « connectez-vous » si le lien s'ouvre dans un autre navigateur), ou que le lien
// n'est plus valable ; le repère quitte l'adresse.
test('site : retour du lien de confirmation, adresse confirmée ou lien expiré', async ({ browser }) => {
  const FAKE = require('fs').readFileSync(path.join(__dirname, 'fake-supabase.js'), 'utf8');
  const COLLAGE = path.join(__dirname, '..');
  const open = async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('http://accueil.test/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/atelier/vendor/supabase.js') return route.fulfill({ contentType: 'text/javascript', body: FAKE });
      if (url.pathname === '/atelier/config.js') return route.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: 'https://fake.supabase.co', supabaseAnonKey: 'anon' };" });
      if (url.pathname === '/atelier/js/account.js') return route.fulfill({ path: path.join(COLLAGE, 'js', 'account.js') });
      if (url.pathname === '/commande-partage.js') return route.fulfill({ path: path.join(__dirname, '..', '..', 'supabase', 'functions', '_shared', 'commande.js') });
      if (url.pathname.startsWith('/atelier/')) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ path: path.join(LANDING, url.pathname === '/' ? 'index.html' : url.pathname.slice(1)) });
    });
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:lang', 'fr'));
    return { ctx, page };
  };
  // l'inscription demande un lien de retour marqué, vers l'accueil
  const a = await open();
  await a.page.goto('http://accueil.test/');
  await a.page.locator('a.nav-account').click();
  await a.page.locator('#acc-modal [data-mode="signup"]').click();
  await a.page.fill('#accm-email', 'nina@example.org');
  await a.page.fill('#accm-password', 'Rouge-Soleil-42');
  await a.page.locator('#accm-submit').click();
  await expect(a.page.locator('.acc-notice')).toBeVisible();
  expect(await a.page.evaluate(() => window.__fake.calls.filter((c) => c[0] === 'signup-redirect').map((c) => c[1]))).toEqual(['http://accueil.test/?bienvenue']);
  // le lien ouvert là où l'on s'est inscrit : connecté
  await a.page.goto('http://accueil.test/?bienvenue&code=abc');
  await expect(a.page.locator('.acc-notice h2')).toHaveText('Adresse e-mail confirmée');
  await expect(a.page.locator('.acc-notice')).toContainText('vous êtes connecté');
  expect(a.page.url()).not.toContain('bienvenue');
  await a.page.locator('.acc-notice .btn').click();
  await expect(a.page.locator('.acc-notice')).toHaveCount(0);
  await expect(a.page.locator('#acc-modal')).toHaveCount(0);
  await a.ctx.close();
  // dans un autre navigateur : l'adresse est confirmée, on se connecte
  const b = await open();
  await b.page.goto('http://accueil.test/commandes.html?bienvenue&code=abc');
  await expect(b.page.locator('.acc-notice h2')).toHaveText('Adresse e-mail confirmée');
  await expect(b.page.locator('.acc-notice')).toContainText('Connectez-vous');
  expect(b.page.url()).toBe('http://accueil.test/commandes.html');
  await b.page.locator('.acc-notice .btn').click();
  await expect(b.page.locator('#acc-modal')).toBeVisible();
  await b.ctx.close();
  // lien déjà servi ou expiré
  const c = await open();
  await c.page.goto('http://accueil.test/?bienvenue&error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  await expect(c.page.locator('.acc-notice h2')).toHaveText('Ce lien n’est plus valable');
  expect(c.page.url()).toBe('http://accueil.test/');
  // (une seule fois)
  await c.page.reload();
  await expect(c.page.locator('.acc-notice')).toHaveCount(0);
  await c.ctx.close();
});
