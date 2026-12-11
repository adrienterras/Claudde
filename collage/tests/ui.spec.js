const { test, expect, openStep } = require('./helpers');

test.describe('Interface', () => {
  test('première visite : toutes les sections repliées, rien de mémorisé ; l’import ouvre Tailles et Propositions', async ({ app }) => {
    const { page } = app;
    // pas d'étape Importer avant le premier import (le type d'œuvre et le dépôt se font au centre)
    await expect(page.locator('#import-section')).toBeHidden();
    // toutes les étapes sont repliées ; plus de réglages avancés (feuilles pâles)
    for (const id of ['import-section', 'drawings-section', 'sizes-section', 'compose-section', 'export-section', 'saved-section']) await expect(page.locator('#' + id)).toHaveClass(/collapsed/);
    await expect(page.locator('#drop')).toBeHidden();
    await expect(page.locator('#advanced')).toHaveCount(0);
    await expect(page.locator('#pale')).toHaveCount(0);
    await expect(page.locator('#grain')).toHaveCount(0);
    // un titre ouvre son étape ; le choix n'est pas mémorisé
    await page.locator('#saved-section > h2').click();
    await expect(page.locator('#saved-section')).not.toHaveClass(/collapsed/);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#saved-section')).toHaveClass(/collapsed/);
    expect(await page.evaluate(() => localStorage.getItem('atelier.collapsed'))).toBeNull();
    // après un import : Tailles et Propositions ouvertes, Importer (là pour en ajouter) repliée, le reste replié
    await app.import(['page-cutout.png']);
    await expect(page.locator('#import-section')).toBeVisible();
    await page.locator('#import-section > h2').click();
    await expect(page.locator('#drop')).toBeVisible();
    // les mêmes choix qu'au premier import ; ordinateur sans écran tactile : « Fichiers » seul (photos,
    // scans et PDF), ni Photothèque ni photo
    await expect(page.locator('#import-photos')).toBeHidden();
    await expect(page.locator('#import-files')).toBeVisible();
    await expect(page.locator('#camera-open')).toBeHidden();
    await expect(page.locator('#drop .hint')).toContainText('Photos, scans ou PDF');
    const [ch] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#import-files').click()]);
    expect(await ch.element().getAttribute('accept')).toContain('image');
    await page.locator('#import-section > h2').click();
    await expect(page.locator('#sizes-section')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#compose-section')).not.toHaveClass(/collapsed/);
    for (const id of ['import-section', 'drawings-section', 'export-section', 'saved-section']) await expect(page.locator('#' + id)).toHaveClass(/collapsed/);
  });

  test('écran large mais bas (iPhone pliant ouvert, avec les barres de Safari) : l’accueil vide défile jusqu’à « Tester avec un exemple »', async ({ app }) => {
    const { page } = app;
    await page.setViewportSize({ width: 890, height: 470 });
    const btn = page.getByText('Tester avec un exemple');
    const inView = () => btn.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    expect(await inView()).toBe(false);
    await page.mouse.move(700, 300);
    await page.mouse.wheel(0, 500);
    await expect.poll(inView).toBe(true);
    // (assez haut : il reste centré, rien ne défile)
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(() => page.evaluate(() => { const e = document.getElementById('empty'); return e.scrollHeight <= e.clientHeight; })).toBe(true);
  });

  test('ordinateur : cliquer une vignette loin dans la liste met sa fiche en vue, en haut du panneau', async ({ app }) => {
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 600 }); // (peu de hauteur : le panneau défile)
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await openStep(page, 'drawings-section');
    const panel = page.locator('.panel');
    // le panneau défilé jusqu'en bas : la place de la fiche (au-dessus de la liste) est hors de vue
    await panel.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const last = page.locator('#drawings .thumb').last();
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await expect(page.locator('#detail')).toBeVisible();
    await page.waitForTimeout(700); // (défilement doux)
    const [db, pb] = await Promise.all([page.locator('#detail').boundingBox(), panel.boundingBox()]);
    expect(db.y).toBeGreaterThanOrEqual(pb.y - 1);
    expect(db.y).toBeLessThan(pb.y + 80);
  });

  test('« Commencer une nouvelle œuvre » : au-dessus de Mes œuvres sur ordinateur, en tête de l’étape Importer sur téléphone ; l’œuvre est rangée dans Mes œuvres, sans confirmation', async ({ app }) => {
    const { page } = app;
    await expect(page.locator('#new-work')).toBeHidden();
    await app.import(['page-cutout.png']);
    const btn = page.locator('#new-work');
    await expect(btn).toBeVisible();
    await expect(page.locator('#import-section')).toHaveClass(/collapsed/);
    // en tête de la colonne, au-dessus de Mes œuvres (et de l'étape Importer), sans défiler
    const [b, mine, imp] = await Promise.all([btn.boundingBox(), page.locator('#saved-section').boundingBox(), page.locator('#import-section').boundingBox()]);
    expect(b.y).toBeLessThan(mine.y);
    expect(b.y).toBeLessThan(imp.y);
    expect(b.y + b.height).toBeLessThan(page.viewportSize().height);
    // sur téléphone : en tête de l'étape Importer, juste sous son titre (sous les onglets)
    await page.setViewportSize({ width: 390, height: 844 });
    // (le déplacement suit le changement de taille d'écran : on l'attend)
    // (juste au-dessus, « Reprendre une œuvre », caché tant qu'aucune autre œuvre n'est enregistrée)
    await expect.poll(() => page.evaluate(() => { const b = document.getElementById('new-work'), r = document.getElementById('resume-saved'), s = document.getElementById('import-section'); return s.contains(b) && s.querySelector('h2').nextElementSibling === r && r.nextElementSibling === b; })).toBe(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect.poll(() => page.evaluate(() => { const b = document.getElementById('new-work'); return document.getElementById('saved-section').previousElementSibling === b && b.previousElementSibling === document.getElementById('resume-saved'); })).toBe(true);
    // rien ne se perd : pas de confirmation, l'atelier repart de zéro et l'œuvre reste dans Mes œuvres
    page.once('dialog', (d) => { d.dismiss(); throw new Error(`boîte de dialogue inattendue : ${d.message()}`); });
    await btn.click();
    await expect.poll(() => page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    await expect(btn).toBeHidden();
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#saved-list .saved')).toHaveCount(1);
    await expect(page.locator('#saved-list .saved .saved-meta')).toContainText('1 dessins');
    await expect(page.locator('#saved-list .saved.current')).toHaveCount(0);
    // pour la nouvelle œuvre, tout est replié comme à l'arrivée, sans étape Importer (le dépôt se fait au centre)
    await expect(page.locator('#import-section')).toBeHidden();
    await expect(page.locator('#saved-section')).toHaveClass(/collapsed/);
  });

  test('zone d’édition : une astuce dit qu’on édite l’œuvre en touchant un dessin, à chaque ouverture d’œuvre jusqu’au premier dessin touché', async ({ app }) => {
    const { page } = app;
    await expect(page.locator('#edit-hint')).toBeHidden(); // (sans œuvre : rien)
    await app.import(['page-cutout.png', 'page-two.png']);
    await expect(page.locator('#edit-hint')).toBeVisible();
    await expect(page.locator('#edit-hint')).toHaveText('Cliquez sur un des dessins pour le modifier');
    // au milieu de l'œuvre en hauteur (et centrée en largeur)
    const mid = await page.evaluate(() => { const A = AtelierGribouille; const v = A.view; const c = document.getElementById('canvas').getBoundingClientRect(); const h = document.getElementById('edit-hint').getBoundingClientRect(); return { want: c.top + (v.oy + A.state.comp.H * v.s / 2) / v.dpr, got: (h.top + h.bottom) / 2, cx: (c.left + c.right) / 2, hx: (h.left + h.right) / 2 }; });
    expect(Math.abs(mid.got - mid.want)).toBeLessThan(3);
    expect(Math.abs(mid.hx - mid.cx)).toBeLessThan(3);
    // un dessin sélectionné : l'astuce s'efface, et ne revient pas pour cette œuvre (même désélectionné)
    await page.evaluate(() => { const A = AtelierGribouille; A.state.selected = A.state.comp.items[0]; A.render(); });
    await expect(page.locator('#edit-hint')).toBeHidden();
    await page.evaluate(() => { const A = AtelierGribouille; A.state.selected = null; A.render(); });
    await expect(page.locator('#edit-hint')).toBeHidden();
    // l'œuvre rouverte (rechargement) : elle revient
    await waitDraft(page);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#edit-hint')).toBeVisible();
  });

  test('téléphone : l’astuce « Touchez un des dessins » s’affiche aussi tiroir fermé, après l’import et après un rechargement', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    const { fixture } = require('./helpers');
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const hint = page.locator('#edit-hint');
    const check = async () => {
      await expect(page.locator('body')).toHaveClass(/stage-full/); // (tiroir entièrement fermé)
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText('Touchez un des dessins pour le modifier');
      // sur l'œuvre, dans l'écran, sans couvrir le bouton rond ni la colonne de zoom
      const [h, fab, zoom] = await Promise.all([hint.boundingBox(), page.locator('#stage-generate').boundingBox(), page.locator('.zoom').boundingBox()]);
      expect(h.y).toBeGreaterThan(0); expect(h.y + h.height).toBeLessThan(844); expect(h.x + h.width).toBeLessThanOrEqual(390);
      const over = (a, b) => b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      expect(over(h, fab)).toBe(false);
      expect(over(h, zoom)).toBe(false);
    };
    await check();
    // rechargement : l'œuvre revient, tiroir fermé, et l'astuce avec elle
    await waitDraft(page);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await check();
    await ctx.close();
  });

  test('sur ordinateur, Dessins est repliée à chaque visite et à chaque nouvelle œuvre ; un dessin cliqué sur l’œuvre l’ouvre', async ({ app }) => {
    test.setTimeout(180000);
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    const sec = page.locator('#drawings-section');
    await expect(sec).toHaveClass(/collapsed/);
    // ouverte par son titre, elle est de nouveau repliée à la visite suivante (son état n'est pas mémorisé)
    await page.locator('#drawings-section > h2').click();
    await expect(sec).not.toHaveClass(/collapsed/);
    // (le brouillon doit être écrit avant de recharger : c'est lui qui rouvre l'œuvre)
    await waitDraft(page);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#drawings-section')).toHaveClass(/collapsed/);
    // un dessin cliqué sur l'œuvre : la section s'ouvre sur sa fiche
    await page.evaluate(() => { const A = AtelierGribouille; A.state.selected = A.state.comp.items[0]; A.render(); });
    await page.evaluate(() => { const L = AtelierGribouille.state.comp.items[0]; const v = AtelierGribouille.view; const r = document.getElementById('canvas').getBoundingClientRect(); const x = r.left + (v.ox + L.x * v.s) / v.dpr, y = r.top + (v.oy + L.y * v.s) / v.dpr; window.__pt = [x, y]; });
    const [x, y] = await page.evaluate(() => window.__pt);
    await page.mouse.dblclick(x, y);
    await page.waitForTimeout(400);
    const opened = await page.evaluate(() => !document.getElementById('drawings-section').classList.contains('collapsed') || !!document.getElementById('editor') && !document.getElementById('editor').hidden);
    expect(opened).toBe(true);
    if (await page.evaluate(() => !document.getElementById('editor').hidden)) await page.keyboard.press('Escape');
    // « nouvelle œuvre » : repliée de nouveau
    await page.evaluate(() => { window.confirm = () => true; });
    await page.locator('#new-work').click();
    await expect.poll(() => page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    expect(await page.evaluate(() => document.getElementById('drawings-section').classList.contains('collapsed'))).toBe(true);
  });

  test('capteur d’erreur global : une erreur imprévue s’affiche avec son détail', async ({ app }) => {
    const { page, errors } = app;
    await expect(page.locator('#fatal')).toBeHidden();
    await page.evaluate(() => setTimeout(() => { throw new Error('panne de test'); }, 0));
    await expect(page.locator('#fatal')).toBeVisible();
    await expect(page.locator('#fatal .fatal-text')).toContainText('panne de test');
    expect(await page.evaluate(() => window.AtelierErrors.detail)).toContain('panne de test');
    // une promesse rejetée sans rattrapage est signalée aussi
    await page.locator('#fatal-close').click();
    await expect(page.locator('#fatal')).toBeHidden();
    await page.evaluate(() => { Promise.reject(new Error('promesse de test')); });
    await expect(page.locator('#fatal')).toBeVisible();
    await expect(page.locator('#fatal .fatal-text')).toContainText('promesse de test');
    // ces erreurs étaient voulues : on les retire de la liste surveillée
    errors.splice(0, errors.length);
  });

  test('téléphone : le zoom est dans la barre du haut (plus de colonne à droite) et la page ne déborde pas', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const zoom = await page.locator('.zoom').evaluate((el) => [el.parentElement.id, getComputedStyle(el).flexDirection]);
    expect(zoom).toEqual(['toolbar', 'row']);
    // pas de zoom par double touche : la page, le tiroir et ses boutons déclarent touch-action: manipulation
    expect(await page.evaluate(() => getComputedStyle(document.body).touchAction)).toBe('manipulation');
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.panel')).touchAction)).toBe('manipulation');
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.sheet-tabs button, .panel button')).touchAction)).toBe('manipulation');
    // et la garde : une deuxième touche rapide au même endroit sur un texte est annulée, pas sur un bouton
    const guard = await page.evaluate(() => {
      const fire = (el, x, y) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: y }); const ev = new TouchEvent('touchend', { changedTouches: [t], bubbles: true, cancelable: true }); el.dispatchEvent(ev); return ev.defaultPrevented; };
      const txt = document.querySelector('.panel .brand-tag'), btn = document.querySelector('.panel button'); // (un texte hors lien : le logo, lui, est un lien vers l'accueil)
      const a = fire(txt, 100, 500), b = fire(txt, 104, 503);
      const c = fire(btn, 50, 50), d = fire(btn, 50, 50);
      return { a, b, c, d };
    });
    expect(guard.a).toBe(false); expect(guard.b).toBe(true); expect(guard.c).toBe(false); expect(guard.d).toBe(false);
    await ctx.close();
  });

  // le curseur « Nombre de dessins » ne passe jamais sous le bouton rond, et son texte ne déborde pas,
  // même sur un petit téléphone (sa largeur dépend du rendu de la police)
  test('téléphone, tiroir baissé : le curseur « Nombre de dessins » tient à côté du bouton rond, de 320 à 390 px', async ({ browser }) => {
    for (const width of [320, 360, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
      await page.goto('index.html?exemple');
      await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 60000 });
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() => { document.body.classList.remove('sheet-tall', 'sheet-detail'); document.body.classList.add('stage-full'); });
      const fab = page.locator('#stage-generate'), bar = page.locator('#density-bar');
      await expect(fab).toBeVisible();
      await expect(bar).toBeVisible();
      const [a, b] = [await fab.boundingBox(), await bar.boundingBox()];
      expect(b.x + b.width, `${width} px : le curseur s'arrête avant le bouton`).toBeLessThanOrEqual(a.x - 4);
      // rien ne dépasse de la pastille du curseur
      expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${width} px : rien ne déborde`).toBe(true);
      await ctx.close();
    }
  });
  test('téléphone, tiroir baissé : les styles en pile de cartes sur l’œuvre ; « Choisir un style » ; la croix la range dans une languette (mémorisé) ; pas tiroir ouvert ; sur ordinateur aussi', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?exemple');
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp && AtelierGribouille.state.proposals, null, { timeout: 60000 });
    const stack = page.locator('#style-stack'), pick = page.locator('#style-pick'), show = page.locator('#style-stack-show');
    // tiroir ouvert : pas de pile (les propositions sont dans l'onglet) ; tiroir baissé : la pile
    await page.evaluate(() => document.body.classList.remove('stage-full', 'sheet-tall', 'sheet-detail'));
    await expect(stack).toBeHidden();
    await page.locator('#zoom-full').tap();
    await expect(stack).toBeVisible();
    const n = await page.evaluate(() => AtelierGribouille.state.proposals.length);
    await expect(page.locator('#style-stack-count')).toHaveText(`${n} styles`);
    await expect(page.locator('#style-stack-cards img')).toHaveCount(3);
    // dans l'angle bas droit de l'œuvre, qu'elle déborde à droite, sans couvrir le curseur ni le bouton rond
    // (l'œuvre et la pile lues ensemble, une fois la mise en page du plein écran posée)
    const { art, sb } = await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const v = AtelierGribouille.view, c = document.getElementById('canvas').getBoundingClientRect(), comp = AtelierGribouille.state.comp;
      const r = document.getElementById('style-stack').getBoundingClientRect();
      res({ art: { x: c.left + v.ox / v.dpr, y: c.top + v.oy / v.dpr, w: comp.W * v.s / v.dpr, h: comp.H * v.s / v.dpr }, sb: { x: r.left, y: r.top, width: r.width, height: r.height } });
    }))));
    expect(Math.abs(sb.x + sb.width - Math.min(390 - 4, art.x + art.w + 40))).toBeLessThan(3); // (elle dépasse de l'œuvre à droite)
    expect(sb.x + sb.width).toBeGreaterThan(art.x + art.w);
    expect(Math.abs(sb.y + sb.height - (art.y + art.h - 8))).toBeLessThan(6);
    const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    for (const q of ['#density-bar', '#stage-generate']) { const o = await page.locator(q).boundingBox(); if (o) expect(overlap(sb, o), q).toBe(false); }
    // la toucher : « Choisir un style », un choix par style, celui affiché marqué ; en choisir un autre l'affiche et referme
    await page.locator('#style-stack-open').tap();
    await expect(pick).toBeVisible();
    await expect(page.locator('#style-pick-title')).toHaveText('Choisir un style');
    await expect(page.locator('.style-pick-item')).toHaveCount(n);
    const active = await page.evaluate(() => AtelierGribouille.state.active);
    await expect(page.locator('.style-pick-item').nth(active)).toHaveClass(/\bon\b/);
    const other = (active + 1) % n;
    const name = await page.evaluate((i) => AtelierGribouille.state.proposals[i].style.name, other);
    await expect(page.locator('.style-pick-item').nth(other)).toContainText(name);
    await page.locator('.style-pick-item').nth(other).tap();
    await expect(pick).toBeHidden();
    expect(await page.evaluate(() => AtelierGribouille.state.active)).toBe(other);
    expect(await page.evaluate(() => AtelierGribouille.state.comp === AtelierGribouille.state.proposals[AtelierGribouille.state.active].comp)).toBe(true);
    // le style affiché passe sur le dessus de la pile
    expect(await page.evaluate(() => document.querySelector('#style-stack-cards img:last-child').src === document.querySelector('#proposals .proposal.on img').src)).toBe(true);
    // se referme par sa croix, par Échap, par le retour arrière et en touchant ailleurs
    await page.locator('#style-stack-open').tap();
    await expect(pick).toBeVisible();
    await page.locator('#style-pick [data-close]').tap();
    await expect(pick).toBeHidden();
    await page.locator('#style-stack-open').tap();
    await page.keyboard.press('Escape');
    await expect(pick).toBeHidden();
    await page.locator('#style-stack-open').tap();
    await expect(pick).toBeVisible();
    await page.goBack();
    await expect(pick).toBeHidden();
    expect(page.url()).toContain('index.html');
    await page.locator('#style-stack-open').tap();
    await expect(pick).toBeVisible();
    await page.locator('#toolbar').tap({ position: { x: 5, y: 5 }, force: true });
    await expect(pick).toBeHidden();
    // la croix range la pile dans une languette au bord droit, qui la ramène ; le choix est mémorisé
    await page.locator('#style-stack-hide').tap();
    await expect(stack).toBeHidden();
    await expect(show).toBeVisible();
    const lb = await show.boundingBox();
    expect(lb.x + lb.width).toBeGreaterThan(388); // (au bord droit)
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp && AtelierGribouille.state.proposals, null, { timeout: 60000 });
    await page.evaluate(() => { if (!document.body.classList.contains('stage-full')) document.getElementById('zoom-full').click(); });
    await expect(show).toBeVisible();
    await expect(stack).toBeHidden();
    await show.tap();
    await expect(stack).toBeVisible();
    await expect(show).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('atelier.pile-styles'))).toBeNull();
    await ctx.close();
    // ordinateur : la même pile, plus grande, au coin bas droit de l'œuvre (la colonne garde ses propositions) ;
    // « Choisir un style » s'ouvre juste au-dessus d'elle ; jamais sur la barre du zoom ni « Ajouter au panier »
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page2 = await ctx2.newPage();
    await page2.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page2.goto('index.html?exemple');
    await page2.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp && AtelierGribouille.state.proposals, null, { timeout: 60000 });
    const stack2 = page2.locator('#style-stack'), pick2 = page2.locator('#style-pick');
    await expect(stack2).toBeVisible();
    await expect(page2.locator('#style-stack-show')).toBeHidden();
    await expect(page2.locator('#proposals .proposal')).toHaveCount(n);
    const art2 = await page2.evaluate(() => { const v = AtelierGribouille.view, c = document.getElementById('canvas').getBoundingClientRect(), comp = AtelierGribouille.state.comp; return { x: c.left + v.ox / v.dpr, y: c.top + v.oy / v.dpr, w: comp.W * v.s / v.dpr, h: comp.H * v.s / v.dpr }; });
    const sb2 = await stack2.boundingBox();
    expect(sb2.width).toBeGreaterThan(100); // (1,25 fois la pile du téléphone)
    expect(sb2.x + sb2.width).toBeGreaterThan(art2.x + art2.w);
    expect(Math.abs(sb2.y + sb2.height - (art2.y + art2.h - 8))).toBeLessThan(6);
    for (const q of ['#zoom-bar', '#density-bar', '#stage-generate', '#label']) { const o = await page2.locator(q).boundingBox(); if (o) expect(overlap(sb2, o), q).toBe(false); }
    await page2.locator('#style-stack-open').click();
    await expect(pick2).toBeVisible();
    const pb = await pick2.boundingBox();
    expect(pb.y + pb.height).toBeLessThanOrEqual(sb2.y + 2); // au-dessus de la pile
    expect(Math.abs(pb.x + pb.width - (sb2.x + sb2.width))).toBeLessThan(16); // alignée sur elle à droite
    const act2 = await page2.evaluate(() => AtelierGribouille.state.active), other2 = (act2 + 2) % n;
    await page2.locator('.style-pick-item').nth(other2).click();
    await expect(pick2).toBeHidden();
    expect(await page2.evaluate(() => AtelierGribouille.state.active)).toBe(other2);
    await expect(page2.locator('#proposals .proposal').nth(other2)).toHaveClass(/\bon\b/);
    // la croix la range ici aussi, dans la languette au bord droit
    await page2.locator('#style-stack-hide').click();
    await expect(stack2).toBeHidden();
    await expect(page2.locator('#style-stack-show')).toBeVisible();
    await page2.locator('#style-stack-show').click();
    await expect(stack2).toBeVisible();
    // écran large mais bas (téléphone pliant en paysage) : « Choisir un style » ne sort pas par le haut, et la note
    // écrite à la main, qui couvrirait l'œuvre, n'est pas montrée
    await page2.setViewportSize({ width: 1000, height: 568 });
    await page2.waitForTimeout(400);
    await expect(page2.locator('#gen-hint')).toBeHidden();
    await page2.locator('#style-stack-open').click();
    await expect(pick2).toBeVisible();
    const [pb2, st2] = [await pick2.boundingBox(), await page2.locator('main.stage').boundingBox()];
    expect(pb2.y).toBeGreaterThanOrEqual(st2.y + 8);
    expect(pb2.y + pb2.height).toBeLessThanOrEqual(st2.y + st2.height);
    await ctx2.close();
  });
  test('iPhone pliant : déplié en paysage, la barre du zoom ne chevauche pas le curseur ; replié en paysage, pas de note qui rapetisse l’œuvre', async ({ browser }) => {
    const open = async (width, height) => {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
      await page.goto('index.html?exemple');
      await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 60000 });
      await page.waitForTimeout(400);
      return { ctx, page };
    };
    // déplié en paysage (890 × 530 points) et autres zones d'édition étroites : un écart entre les deux barres
    for (const width of [862, 890, 980]) {
      const { ctx, page } = await open(width, 530);
      const [d, z] = [await page.locator('#density-bar').boundingBox(), await page.locator('#zoom-bar').boundingBox()];
      expect(z.x - (d.x + d.width), String(width)).toBeGreaterThan(8);
      await expect(page.locator('#bg-mode')).toBeVisible(); // (« Fond seul » reste là, en icône)
      await ctx.close();
    }
    // replié en paysage (678 × 400 points), tiroir baissé : pas de note écrite à la main ; l'œuvre garde sa place
    const { ctx, page } = await open(678, 400);
    await page.evaluate(() => { if (!document.body.classList.contains('stage-full')) document.getElementById('zoom-full').click(); });
    await page.waitForTimeout(500);
    await expect(page.locator('#gen-hint')).toBeHidden();
    const h = await page.evaluate(() => { const v = AtelierGribouille.view; return AtelierGribouille.state.comp.H * v.s / v.dpr; });
    expect(h).toBeGreaterThan(170);
    await ctx.close();
  });
  test('téléphone, tiroir baissé : un bouton rond « Nouvelles propositions » dans l’angle bas droit de l’œuvre ; absent tiroir ouvert ; sur ordinateur, en bas à gauche', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?exemple');
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 60000 });
    const fab = page.locator('#stage-generate');
    // tiroir ouvert (réglages visibles) : pas de bouton ; tiroir baissé (seule la barre d'onglets) : le bouton
    await page.evaluate(() => document.body.classList.remove('stage-full', 'sheet-tall', 'sheet-detail'));
    await expect(fab).toBeHidden();
    await page.locator('#zoom-full').tap(); // (le plein écran : le tiroir se baisse, seule sa barre d'onglets reste)
    await expect(fab).toBeVisible();
    const box = await fab.boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44); expect(Math.abs(box.width - box.height)).toBeLessThan(2); // rond
    expect(box.x + box.width).toBeGreaterThan(390 - 30); // dans l'angle droit
    const stage = await page.locator('.stage').boundingBox();
    expect(Math.abs(stage.y + stage.height - (box.y + box.height))).toBeLessThan(12); // au ras de la barre d'onglets
    expect(await fab.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(29, 28, 24)'); // noir
    expect(await fab.evaluate((el) => el.textContent.trim())).toBe(''); // icône seule
    // il ne couvre ni la colonne de zoom ni le curseur de densité
    const zoom = await page.locator('.zoom').boundingBox(), dens = await page.locator('#density-bar').boundingBox();
    const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlap(box, zoom)).toBe(false);
    if (dens) expect(overlap(box, dens)).toBe(false);
    // la note écrite à la main, au premier plan, tout en bas : juste au-dessus du curseur « Nombre de
    // dessins », à gauche du bouton rond (sa flèche vers lui), sans couvrir le zoom
    const ph = page.locator('#gen-hint');
    await expect(ph).toBeVisible();
    expect(await ph.evaluate((el) => Number(getComputedStyle(el).zIndex) > 0 && getComputedStyle(el).pointerEvents === 'none')).toBe(true);
    const phb = await ph.boundingBox();
    expect(dens).toBeTruthy();
    expect(phb.y + phb.height).toBeLessThanOrEqual(dens.y + 3);
    expect(phb.y + phb.height).toBeGreaterThan(dens.y - 18);
    expect(phb.x + phb.width).toBeLessThanOrEqual(box.x + 8);
    expect(phb.x + phb.width).toBeGreaterThan(box.x - 14);
    expect(phb.x).toBeGreaterThanOrEqual(0);
    expect(overlap(phb, zoom)).toBe(false);
    if (process.env.CAP_OUT) await page.screenshot({ path: process.env.CAP_OUT + '/note-telephone.png' });
    // il tire de nouvelles propositions ; deux touches rapides comptent deux fois, et aucune ne laisse
    // au navigateur son geste (la deuxième est annulée : pas de zoom par double touche)
    const sig = () => page.evaluate(() => AtelierGribouille.state.proposals[0].comp.items.map((L) => [L.x.toFixed(1), L.y.toFixed(1), L.rot.toFixed(2)].join(',')).join(';'));
    const a = await sig();
    await fab.tap();
    await page.waitForTimeout(400);
    const b = await sig();
    expect(b).not.toBe(a);
    const r2 = await page.evaluate(() => {
      const fab2 = document.getElementById('stage-generate'), seeds = [];
      const fire = () => { const r = fab2.getBoundingClientRect(); const t = new Touch({ identifier: 1, target: fab2, clientX: r.left + 10, clientY: r.top + 10 }); const ev = new TouchEvent('touchend', { changedTouches: [t], bubbles: true, cancelable: true }); fab2.dispatchEvent(ev); seeds.push(AtelierGribouille.state.seed); return ev.defaultPrevented; };
      const p1 = fire(), p2 = fire();
      return { p1, p2, distinct: new Set(seeds).size };
    });
    expect(r2.p1).toBe(true); expect(r2.p2).toBe(true); expect(r2.distinct).toBe(2);
    await ctx.close();
    // ordinateur et iPad en paysage : le même bouton rond, en bas à gauche de la zone d'édition, juste
    // au-dessus du curseur « Nombre de dessins » ; une note écrite à la main (Caveat), dans le fond, sous
    // l'œuvre, le montre ; il refait les propositions
    for (const width of [1440, 1024]) {
      const ctx2 = await browser.newContext({ viewport: { width, height: 900 } });
      const page2 = await ctx2.newPage();
      await page2.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
      await page2.goto('index.html?exemple');
      await page2.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 60000 });
      await expect(page2.locator('#stage-generate')).toBeVisible();
      const [fab, bar, zoom, stage] = await Promise.all(['#stage-generate', '#density-bar', '#zoom-bar', 'main.stage'].map((q) => page2.locator(q).boundingBox()));
      expect(fab.x - stage.x).toBeLessThan(20);
      expect(fab.y + fab.height).toBeLessThanOrEqual(bar.y); // au-dessus du curseur
      expect(Math.abs(fab.x - bar.x)).toBeLessThan(2);
      expect(bar.x + bar.width).toBeLessThan(zoom.x);
      const hint = page2.locator('#gen-hint');
      await expect(hint).toBeVisible();
      await expect(hint).toHaveText('Cliquez pour générer de nouvelles propositions');
      expect(await hint.evaluate((el) => { const cs = getComputedStyle(el); return [cs.fontFamily.includes('Caveat'), cs.pointerEvents]; })).toEqual([true, 'none']);
      // au premier plan : devant l'œuvre (le canevas)
      expect(await page2.evaluate(() => { const h = document.getElementById('gen-hint'), r = h.getBoundingClientRect(); const top = document.elementsFromPoint(r.left + r.width / 2, r.top + 10); return Number(getComputedStyle(h).zIndex) > 0 && top.indexOf(h) < top.indexOf(document.getElementById('canvas')); })).toBe(true);
      if (process.env.CAP_OUT && width === 1440) await page2.screenshot({ path: process.env.CAP_OUT + '/note-ordinateur.png' });
      const hb = await hint.boundingBox();
      expect(hb.y + hb.height).toBeLessThanOrEqual(fab.y - 8); // la note (et sa flèche) au-dessus du bouton, sans le toucher
      const seed = await page2.evaluate(() => AtelierGribouille.state.seed);
      await page2.locator('#stage-generate').click();
      await page2.waitForFunction((s0) => AtelierGribouille.state.seed !== s0, seed);
      // un clic suffit : la note et sa flèche disparaissent… le temps de la visite : elles reviennent au rechargement
      await expect(hint).toBeHidden();
      await page2.reload();
      await page2.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 60000 });
      await expect(hint).toBeVisible();
      // le bouton « Nouvelles propositions » du panneau compte aussi
      await page2.evaluate(() => document.getElementById('generate').dispatchEvent(new MouseEvent('click', { bubbles: true })));
      await expect(hint).toBeHidden();
      expect(await page2.evaluate(() => localStorage.getItem('atelier.gen-hint'))).toBe(null);
      await ctx2.close();
    }
  });

  test('téléphone : le carnet est un tiroir à onglets, ouvert sur Propositions après l’import', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    // sans service de comptes, comme les autres tests (avec, importer demanderait d'être connecté)
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    // sans dessin : onglet Importer, les autres étapes grisées, numérotation continue ; Mes œuvres sans numéro
    await expect(page.locator('.panel')).toHaveAttribute('data-tab', 'import-section');
    await expect(page.locator('#sheet-tabs [data-tab="compose-section"]')).toBeDisabled();
    expect(await page.evaluate(() => [...document.querySelectorAll('aside section.step')].filter((s) => !s.hidden).map((s) => (s.querySelector('.num') || {}).textContent || s.id))).toEqual(['saved-section', '01']);
    await expect(page.locator('#toolbar')).toBeHidden();
    const { fixture } = require('./helpers');
    await require('./helpers').collageMode(page);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    // juste après l'import : l'onglet Tailles, tiroir déplié en grand
    await expect(page.locator('.panel')).toHaveAttribute('data-tab', 'sizes-section');
    await expect(page.locator('#sizes-section')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/sheet-tall/);
    await expect(page.locator('#import-section')).toBeHidden();
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await expect(page.locator('#compose-section')).toBeVisible();
    await expect(page.locator('#toolbar')).toBeVisible();
    // l'onglet Dessins ouvre la section même si elle était repliée par défaut
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    await expect(page.locator('#drawings .thumb[data-i="0"]')).toBeVisible();
    // la fiche d'un dessin s'ouvre dans un tiroir agrandi et se ferme par sa croix
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await expect(page.locator('#detail')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/sheet-detail/);
    await page.locator('#detail .detail-close').click();
    await expect(page.locator('#detail')).toBeHidden();
    await expect(page.locator('body')).not.toHaveClass(/sheet-detail/);
    await page.waitForTimeout(300);
    // l'œuvre reste visible au-dessus du tiroir
    const canvasBottom = await page.locator('#canvas').evaluate((el) => el.getBoundingClientRect().bottom);
    const panelTop = await page.locator('.panel').evaluate((el) => el.getBoundingClientRect().top);
    expect(canvasBottom).toBeLessThanOrEqual(panelTop + 1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await ctx.close();
  });
});

// attend que le brouillon soit bien écrit dans IndexedDB (il part 2,5 s après le dernier changement)
const hasDraft = (page) => page.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('atelier-gribouille');
  r.onsuccess = () => { const db = r.result; try { const g = db.transaction('compositions').objectStore('compositions').get('brouillon'); g.onsuccess = () => { db.close(); res(!!(g.result && g.result.drawings && g.result.drawings.length)); }; g.onerror = () => { db.close(); res(false); }; } catch (e) { db.close(); res(false); } };
  r.onerror = () => res(false);
}));
const waitDraft = async (page) => {
  for (let i = 0; i < 120; i++) { if (await hasDraft(page)) return; await page.waitForTimeout(500); }
  throw new Error('brouillon jamais écrit');
};

test.describe('Mise en scène de près (téléphone)', () => {
  test('de près : un bouton enregistre l’image telle qu’affichée (la zone visible, nette), l’aperçu passe devant', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html?mode=impression&exemple');
    await p.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await p.locator('#scene-canvas').scrollIntoViewIfNeeded();
    await p.waitForFunction(() => !!document.getElementById('scene-canvas')._art);
    await p.locator('#scene-zoom-open').click();
    await expect(p.locator('#scene-zoom-save')).toBeVisible();
    await p.locator('#scene-zoom-save').click();
    await expect(p.locator('#preview')).toBeVisible({ timeout: 20000 });
    await expect(p.locator('#preview-name')).toContainText('mise-en-scene.jpg');
    // l'image : la vue de l'écran (proportions de l'écran), au double de sa finesse
    const dim = await p.evaluate(async () => { const im = document.getElementById('preview-img'); await im.decode(); return [im.naturalWidth, im.naturalHeight]; });
    const box = await p.locator('#scene-zoom').boundingBox();
    expect(Math.abs(dim[0] / dim[1] - box.width / box.height)).toBeLessThan(0.02);
    expect(dim[0]).toBeGreaterThanOrEqual(Math.round(box.width * 2) - 2);
    // l'aperçu passe devant la vue de près
    expect(await p.evaluate(() => { const r = document.getElementById('preview').getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return !!el && !!el.closest('#preview'); })).toBe(true);
    await ctx.close();
  });
  test('la loupe ouvre la scène en plein écran, cadrée sur l’œuvre ; la zone visible repeinte nette à chaque zoom ; deux touchers rapprochent ; Échap ferme', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html?mode=impression&exemple');
    await p.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await p.locator('#scene-canvas').scrollIntoViewIfNeeded();
    await p.waitForFunction(() => !!document.getElementById('scene-canvas')._art);
    await p.locator('#scene-zoom-open').click();
    await expect(p.locator('#scene-zoom')).toBeVisible();
    const Z = () => p.evaluate(() => { const z = AtelierGribouille.sceneZoom; return { z: z.z, z0: z.z0, sharp: z.sharp ? z.sharp.z : null }; });
    // la zone visible est repeinte nette, à la taille exacte de l'écran
    await p.waitForFunction(() => { const z = AtelierGribouille.sceneZoom; return z.sharp && z.sharp.z === z.z; });
    expect(await p.locator('#scene-zoom-canvas').evaluate((c) => [c.width, c.height])).toEqual([780, 1688]);
    const v0 = await Z();
    expect(v0.z).toBeGreaterThan(1.5); // cadrée sur l'œuvre, pas sur toute la pièce
    // netteté : à fort zoom, la vue repeinte a bien plus de détail que l'image d'ensemble agrandie
    const detail = () => p.locator('#scene-zoom-canvas').evaluate((c) => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let e = 0; for (let i = 4; i < d.length; i += 4 * 3) e += Math.abs(d[i] - d[i - 4]);
      return e / (d.length / 12);
    });
    // deux touchers : plus près, puis repeint net
    for (let i = 0; i < 2; i++) { await p.mouse.click(195, 380); await p.waitForTimeout(60); }
    await p.waitForFunction(() => { const z = AtelierGribouille.sceneZoom; return z.z > z.z0 * 2 && z.sharp && z.sharp.z === z.z; });
    const sharpDetail = await detail();
    const previewDetail = await p.evaluate(() => {
      // l'image d'ensemble seule, au même zoom : bien plus floue
      const z = AtelierGribouille.sceneZoom, c = document.createElement('canvas'), el = document.getElementById('scene-zoom');
      c.width = el.clientWidth * 2; c.height = el.clientHeight * 2;
      const x = c.getContext('2d'); const sw = el.clientWidth * z.z * 2;
      x.drawImage(z.preview, z.tx * 2, z.ty * 2, sw, sw / z.aspect);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let e = 0; for (let i = 4; i < d.length; i += 4 * 3) e += Math.abs(d[i] - d[i - 4]);
      return e / (d.length / 12);
    });
    expect(sharpDetail).toBeGreaterThan(previewDetail * 1.3);
    // (de près, les dessins sont relus en haute définition : on attend la fin, voir le test suivant)
    await p.waitForTimeout(800);
    await p.waitForFunction(() => !AtelierGribouille.sceneZoom.hdBusy, null, { timeout: 60000 });
    // deux touchers encore : retour à l'œuvre entière
    for (let i = 0; i < 2; i++) { await p.mouse.click(195, 380); await p.waitForTimeout(60); }
    expect(Math.abs((await Z()).z - v0.z)).toBeLessThan(0.01);
    await p.keyboard.press('Escape');
    await expect(p.locator('#scene-zoom')).toBeHidden();
    expect(await p.locator('#scene-zoom-canvas').evaluate((c) => c.width)).toBe(0); // (mémoire rendue)
    // toucher la photo de la scène ouvre aussi la vue de près ; la croix la ferme
    await p.locator('#scene-canvas').click({ position: { x: 60, y: 60 } });
    await expect(p.locator('#scene-zoom')).toBeVisible();
    await p.locator('#scene-zoom-close').click();
    await expect(p.locator('#scene-zoom')).toBeHidden();
    // sous la mise en scène de l'onglet Tailles, « Commander l'œuvre »… mais pas pour l'exemple, qui ne se
    // commande pas (voir « Dessins d'exemple »)
    await expect(p.locator('#scene-order')).toBeHidden();
    await ctx.close();
  });

  test('de très près, les dessins à l’écran sont relus en haute définition depuis leur fichier, puis rendus à la fermeture', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html?mode=impression');
    await p.waitForFunction(() => window.AtelierGribouille);
    // (définition de travail réduite au minimum : le fichier a davantage à donner)
    await p.evaluate(() => { AtelierGribouille.state.sourceBudget = 1; });
    await p.setInputFiles('#file', [fixture('page-cutout.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await p.waitForFunction(() => !!document.getElementById('scene-canvas')._art);
    await p.locator('#scene-zoom-open').click();
    await p.waitForFunction(() => { const z = AtelierGribouille.sceneZoom; return z.sharp && z.sharp.z === z.z; });
    // à l'œuvre entière : pas de relecture
    expect(await p.evaluate(() => AtelierGribouille.state.comp.items.some((L) => L.piece.hd))).toBe(false);
    // deux touchers puis un pincement : au plus près
    for (let i = 0; i < 2; i++) { await p.mouse.click(195, 420); await p.waitForTimeout(60); }
    await p.evaluate(() => {
      const el = document.getElementById('scene-zoom');
      const ev = (t, id, x, y) => el.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true, isPrimary: id === 1, pointerType: 'touch' }));
      ev('pointerdown', 1, 170, 420); ev('pointerdown', 2, 220, 420);
      for (let i = 1; i <= 20; i++) { ev('pointermove', 1, 170 - i * 8, 420); ev('pointermove', 2, 220 + i * 8, 420); }
      ev('pointerup', 1, 10, 420); ev('pointerup', 2, 380, 420);
    });
    await p.waitForFunction(() => AtelierGribouille.state.comp.items.some((L) => L.piece.hd && L.piece.hd.width > L.piece.canvas.width * 1.5), null, { timeout: 60000 });
    await p.waitForFunction(() => { const z = AtelierGribouille.sceneZoom; return !z.hdBusy && z.sharp && z.sharp.z === z.z; }, null, { timeout: 60000 });
    await expect(p.locator('#scene-zoom-busy')).toBeHidden();
    // une seule relecture : rien ne recommence tant que le zoom ne demande pas davantage
    await p.evaluate(() => { window.__hd = AtelierGribouille.state.comp.items.map((L) => L.piece.hd); });
    await p.waitForTimeout(1500);
    expect(await p.evaluate(() => AtelierGribouille.state.comp.items.every((L, i) => L.piece.hd === window.__hd[i]) && !AtelierGribouille.sceneZoom.hdBusy)).toBe(true);
    await p.locator('#scene-zoom-close').click();
    expect(await p.evaluate(() => AtelierGribouille.state.comp.items.filter((L) => L.piece.hd).length)).toBe(0);
    await ctx.close();
  });

  test('ordinateur : la loupe de la mise en scène et celle de « Ajouter au panier » ouvrent la vue de près (molette, Échap)', async ({ app }) => {
    test.setTimeout(180000);
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    // la mise en scène : la loupe ouvre la vue de près ; la molette rapproche ; Échap ne ferme qu'elle
    await page.locator('#scene-open').click();
    await expect(page.locator('#scene-modal')).toBeVisible();
    await page.waitForFunction(() => !!document.getElementById('scene-canvas')._art);
    await expect(page.locator('#scene-zoom-open')).toBeVisible();
    await page.locator('#scene-zoom-open').click();
    await expect(page.locator('#scene-zoom')).toBeVisible();
    await expect(page.locator('.scene-zoom-hint')).toContainText('Molette pour zoomer');
    const z0 = await page.evaluate(() => AtelierGribouille.sceneZoom.z);
    await page.mouse.move(640, 400);
    await page.mouse.wheel(0, -300);
    await expect.poll(() => page.evaluate(() => AtelierGribouille.sceneZoom.z)).toBeGreaterThan(z0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#scene-zoom')).toBeHidden();
    await expect(page.locator('#scene-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#scene-modal')).toBeHidden();
    // la fenêtre « Ajouter au panier » : sa loupe montre l'œuvre avec les options choisies
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.waitForFunction(() => !!document.getElementById('cart-scene')._art);
    await page.locator('#cart-zoom-open').click();
    await expect(page.locator('#scene-zoom')).toBeVisible();
    expect(await page.locator('#scene-zoom-canvas').evaluate((c) => c.width > 0)).toBe(true);
    await page.locator('#scene-zoom-close').click();
    await expect(page.locator('#scene-zoom')).toBeHidden();
    await expect(page.locator('#cart-add')).toBeVisible();
    await expect(page.locator('#cart-zoom-open')).toBeFocused();
  });
});

test.describe('Téléphone, reprendre une œuvre', () => {
  test('« Reprendre une œuvre » apparaît dans Importer quand une autre œuvre est enregistrée ; il descend jusqu’à Mes œuvres, toujours affichées sous les choix d’import ; pas de Mes exports', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html');
    await p.waitForFunction(() => window.AtelierGribouille);
    await p.setInputFiles('#file', [fixture('page-cutout.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    // seule l'œuvre en cours : rien à reprendre ; Mes œuvres est là, sous les choix d'import
    await expect(p.locator('#resume-saved')).toBeHidden();
    await expect(p.locator('#saved-section')).toBeVisible();
    // une nouvelle œuvre : la première est enregistrée, on peut la reprendre
    await waitDraft(p);
    await p.locator('#new-work').click();
    await p.setInputFiles('#file', [fixture('page-two.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.drawings.length && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    await expect(p.locator('#resume-saved')).toBeVisible({ timeout: 20000 });
    // au-dessus de « Commencer une nouvelle œuvre »
    const [r, n] = await Promise.all([p.locator('#resume-saved').boundingBox(), p.locator('#new-work').boundingBox()]);
    expect(r.y).toBeLessThan(n.y);
    // Mes œuvres est affiché avant même le bouton ; il y descend
    await expect(p.locator('#saved-section')).toBeVisible();
    await p.locator('#resume-saved').click();
    await expect.poll(() => p.evaluate(() => { const r = document.getElementById('saved-section').getBoundingClientRect(); return r.top >= 0 && r.top < window.innerHeight; })).toBe(true);
    await expect(p.locator('#saved-section > h2')).toBeVisible();
    await expect(p.locator('#saved-list .saved').first()).toBeVisible();
    // sous les choix d'import
    const [imp, mine] = await Promise.all([p.locator('#drop').boundingBox(), p.locator('#saved-section').boundingBox()]);
    expect(mine.y).toBeGreaterThan(imp.y);
    await expect(p.locator('#exports-box')).toBeHidden();
    // un autre onglet, puis Importer : toujours affichées
    await p.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    await expect(p.locator('#saved-section')).toBeVisible();
    await ctx.close();
  });

  test('ordinateur : « Reprendre une œuvre » au-dessus de « Commencer une nouvelle œuvre », en tête de la colonne ; il déplie Mes œuvres', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html');
    await p.waitForFunction(() => window.AtelierGribouille);
    await p.setInputFiles('#file', [fixture('page-cutout.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(p.locator('#resume-saved')).toBeHidden(); // (seule l'œuvre en cours)
    await waitDraft(p);
    await p.locator('#new-work').click();
    await p.setInputFiles('#file', [fixture('page-two.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.drawings.length && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const resume = p.locator('#resume-saved');
    await expect(resume).toBeVisible({ timeout: 20000 });
    const [r, n, mine] = await Promise.all([resume.boundingBox(), p.locator('#new-work').boundingBox(), p.locator('#saved-section').boundingBox()]);
    expect(r.y + r.height).toBeLessThanOrEqual(n.y);
    expect(n.y + n.height).toBeLessThanOrEqual(mine.y);
    // Mes œuvres est repliée ; le bouton la déplie
    await expect(p.locator('#saved-section')).toHaveClass(/collapsed/);
    await resume.click();
    await expect(p.locator('#saved-section')).not.toHaveClass(/collapsed/);
    await expect(p.locator('#saved-list .saved').first()).toBeVisible();
    await ctx.close();
  });
});

test.describe('Téléphone, onglets', () => {
  test('« Commencer une nouvelle œuvre » seulement dans Importer ; « Mise en scène » dans Tailles ; pas de titre de section', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html');
    await p.waitForFunction(() => window.AtelierGribouille);
    await p.setInputFiles('#file', [fixture('page-cutout.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await p.locator('#acc-head').click();
    await expect(p.locator('#new-work')).toBeHidden();
    // Mes œuvres n'est plus dans l'onglet Compte (il est dans Importer, derrière « Reprendre une œuvre »)
    await expect(p.locator('#saved-section')).toBeHidden();
    // la mise en scène est dans l'onglet Tailles, sous son titre ; cet onglet ouvre le tiroir en grand
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await expect(p.locator('body')).toHaveClass(/sheet-tall/);
    await expect(p.locator('#scene-box h3')).toHaveText('Mise en scène');
    // « Mettre en scène » (sous l'œuvre) : l'onglet Tailles, en haut, le choix du cadre en premier
    await p.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await p.evaluate(() => { document.querySelector('.panel').scrollTop = 400; });
    await p.evaluate(() => document.getElementById('scene-open').click());
    await expect(p.locator('#sheet-tabs [data-tab="sizes-section"]')).toHaveClass(/on/);
    await p.waitForTimeout(600);
    expect(await p.evaluate(() => document.querySelector('.panel').scrollTop)).toBe(0);
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await expect(p.locator('#scene-canvas')).toBeVisible();
    await expect(p.locator('#scene-room [data-room="chambre"]')).toHaveClass(/on/);
    // l'onglet suffit : ni numéro ni titre de section
    await expect(p.locator('#sizes-section > h2')).toBeHidden();
    // un autre onglet ramène le tiroir à sa hauteur normale
    await p.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await expect(p.locator('body')).not.toHaveClass(/sheet-tall/);
    // ni dans les autres onglets
    for (const tab of ['compose-section', 'sizes-section', 'drawings-section', 'more']) { // (plus d'onglet Exporter : il est dans Compte)
      await p.locator(tab === 'more' ? '#acc-head' : `#sheet-tabs [data-tab="${tab}"]`).click(); // (le compte : dans l'en-tête)
      await expect(p.locator('#new-work')).toBeHidden();
    }
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    await expect(p.locator('#new-work')).toBeVisible();
    await ctx.close();
  });
});

test.describe('Téléphone, tiroir agrandi', () => {
  test('régler la taille dans la fiche d’un dessin ne plante pas, et l’œuvre revient à la fermeture', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await require('./helpers').collageMode(page);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await expect(page.locator('body')).toHaveClass(/sheet-detail/);
    // tiroir agrandi à fond (glissement vers le haut) : la zone de l'œuvre n'a presque plus de place
    await page.evaluate(() => document.body.classList.add('sheet-tall'));
    await page.locator('#detail [data-cm="42"]').click();
    await page.waitForTimeout(300);
    await expect(page.locator('#fatal')).toBeHidden();
    await page.locator('#detail .detail-close').click();
    await page.waitForTimeout(400);
    const painted = await page.evaluate(() => { const c = document.getElementById('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4 * 97) if (d[i] > 0) n++; return n; });
    expect(painted).toBeGreaterThan(100);
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

test.describe('Fiche d’un dessin sur téléphone', () => {
  test('à mi-hauteur avec l’œuvre visible, dessin suivant, taille et orientation en boutons, retouche', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await require('./helpers').collageMode(page);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png'), fixture('page-texture.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await expect(page.locator('#detail')).toBeVisible();
    // la fiche est dans le flux, entre la phrase de la section et les dessins (elle ne flotte pas)
    expect(await page.locator('#detail').evaluate((el) => getComputedStyle(el).position)).not.toBe('sticky');
    expect(await page.evaluate(() => { const d = document.getElementById('detail'), g = document.getElementById('drawings'), h = document.getElementById('drawings-hint'); return !!(h.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(d.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) && d.getBoundingClientRect().bottom <= g.getBoundingClientRect().top + 1; })).toBe(true);
    await page.waitForTimeout(300);
    // l'œuvre reste visible au-dessus de la fiche
    const canvasH = await page.locator('#canvas').evaluate((el) => el.getBoundingClientRect().height);
    expect(canvasH).toBeGreaterThan(150);
    await expect(page.locator('.density-bar')).toBeVisible();
    // « Retoucher le dessin » visible en entier sans faire défiler : en haut de la fiche, sur toute la largeur
    const eb = await page.locator('#detail [data-edit]').boundingBox();
    expect(eb.y + eb.height).toBeLessThan(844 - 40);
    expect(eb.width).toBeGreaterThan(250);
    // taille en boutons
    await page.locator('#detail [data-cm="42"]').click();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].sizeCm)).toBe(42);
    await expect(page.locator('#detail [data-cm="42"]')).toHaveClass(/on/);
    await page.locator('#detail [data-cm="custom"]').click();
    await expect(page.locator('#detail [data-custom]')).toBeVisible();
    // au plus 200 cm, pour la feuille comme pour la toile calculée
    await page.locator('#detail [data-custom] input').fill('350');
    await page.locator('#detail [data-custom] input').dispatchEvent('change');
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].sizeCm)).toBe(200);
    await page.evaluate(() => { const A = AtelierGribouille; A.state.drawings.forEach((d) => { d.sizeCm = 200; d.sizeMode = 'manual'; }); A.regenerate(); });
    await page.waitForTimeout(300);
    const cv = await page.evaluate(() => AtelierGribouille.state.canvasSize);
    expect(Math.max(cv.w, cv.h)).toBeLessThanOrEqual(200);
    await page.locator('#detail [data-cm="42"]').click();
    await page.locator('#detail [data-cm="custom"]').click();
    // plus d'orientation dans la fiche
    await expect(page.locator('#detail [data-rot]')).toHaveCount(0);
    await expect(page.locator('#detail')).not.toContainText('Orientation');
    // la croix ne recouvre pas la flèche ›
    const boxes = await page.evaluate(() => ['.detail-close', '[data-nav="1"]'].map((q) => document.querySelector('#detail ' + q).getBoundingClientRect().toJSON()));
    const [x, nx] = boxes;
    expect(x.left >= nx.right || nx.left >= x.right || x.top >= nx.bottom || nx.top >= x.bottom).toBe(true);
    // dessin suivant sans fermer la fiche
    await expect(page.locator('#detail [data-nav="-1"]')).toBeDisabled();
    await page.locator('#detail [data-nav="1"]').click();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.indexOf(AtelierGribouille.state.current))).toBe(1);
    await expect(page.locator('#detail')).toContainText('2');
    // retoucher la découpe depuis la fiche (dessin découpé)
    await page.locator('#detail [data-nav="-1"]').click();
    await page.locator('#detail [data-edit]').click();
    await expect(page.locator('#editor')).toBeVisible();
    await page.locator('#ed-cancel').click();
    // changer d'onglet referme le tiroir à mi-hauteur
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await expect(page.locator('body')).not.toHaveClass(/sheet-detail/);
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

test.describe('Éditeur de découpe sur ordinateur', () => {
  test('la découpe s’ouvre dans une fenêtre, comme la mise en scène, et se ferme par sa croix', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.evaluate(() => AtelierGribouille.editPiece(AtelierGribouille.state.comp.items[0].piece));
    await expect(page.locator('#editor')).toBeVisible();
    // une fenêtre centrée sur un voile : la carte ne couvre pas tout l'écran
    const vp = page.viewportSize();
    const card = await page.locator('#editor .ed-card').boundingBox();
    expect(card.width).toBeLessThan(vp.width - 20);
    expect(card.height).toBeLessThan(vp.height - 20);
    expect(card.x).toBeGreaterThan(10);
    expect(card.y).toBeGreaterThan(10);
    // la croix, en haut à droite de la fenêtre, sans chevaucher les outils de la barre
    const x = page.locator('#ed-close');
    await expect(x).toBeVisible();
    const [xb, fit] = await Promise.all([x.boundingBox(), page.locator('#ed-fit').boundingBox()]);
    expect(xb.x + xb.width).toBeLessThanOrEqual(card.x + card.width);
    expect(xb.x).toBeGreaterThanOrEqual(fit.x + fit.width);
    // le dessin occupe l'essentiel de la fenêtre
    const cv = await page.locator('#ed-canvas').boundingBox();
    expect(cv.height).toBeGreaterThan(card.height * 0.6);
    await x.click();
    await expect(page.locator('#editor')).toBeHidden();
    // Échap ferme aussi (sans sélection en cours)
    await page.evaluate(() => AtelierGribouille.editPiece(AtelierGribouille.state.comp.items[0].piece));
    await expect(page.locator('#editor')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#editor')).toBeHidden();
    expect(app.errors).toEqual([]);
  });
});

test.describe('Éditeur de découpe sur téléphone', () => {
  test('Annuler et Valider en haut, outils en bas, loupe pendant le geste au doigt', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.evaluate(() => AtelierGribouille.editPiece(AtelierGribouille.state.comp.items[0].piece));
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('#ed-tip')).toBeVisible();
    await expect(page.locator('#ed-apply')).toHaveText(/Valider/);
    const y = (id) => page.locator(id).evaluate((el) => el.getBoundingClientRect().top);
    expect(await y('#ed-apply')).toBeLessThan(80);
    expect(await y('#ed-cancel')).toBeLessThan(80);
    expect(await y('#editor .ed-tools')).toBeGreaterThan(600);
    const h = await page.locator('#ed-canvas').evaluate((el) => el.getBoundingClientRect().height);
    expect(h).toBeGreaterThan(844 * 0.6);
    // un trait au doigt : la loupe apparaît pendant le geste, disparaît après, et le geste se défait
    const r = await page.locator('#ed-canvas').boundingBox();
    await page.evaluate(([x, y]) => {
      const c = document.getElementById('ed-canvas');
      const ev = (t, X, Y) => c.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'touch', clientX: X, clientY: Y, bubbles: true, isPrimary: true }));
      ev('pointerdown', x, y); for (let i = 1; i <= 6; i++) ev('pointermove', x + i * 5, y + i * 3);
    }, [r.x + r.width / 2, r.y + r.height / 2]);
    expect(await page.evaluate(() => Editor.loupe())).toBe(true);
    await page.evaluate(([x, y]) => document.getElementById('ed-canvas').dispatchEvent(new PointerEvent('pointerup', { pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, bubbles: true })), [r.x + r.width / 2 + 30, r.y + r.height / 2 + 18]);
    expect(await page.evaluate(() => Editor.loupe())).toBe(false);
    await expect(page.locator('#ed-undo')).toBeEnabled();
    await page.locator('#ed-cancel').click();
    await expect(page.locator('#editor')).toBeHidden();
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

test.describe('Brouillon', () => {
  test('Toile : une Frise rouverte ne fige pas la toile, une toile choisie reste choisie', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?mode=toile');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    // la Frise est sur sa bande ; la toile reste conseillée (pas choisie dans la liste)
    await page.evaluate(() => AtelierGribouille.selectProposal(AtelierGribouille.state.proposals.findIndex((p) => p.style.id === 'frise')));
    const band = await page.evaluate(() => document.getElementById('format').value);
    const savedFormat = () => page.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('atelier-gribouille');
      q.onsuccess = () => { try { const g = q.result.transaction('compositions').objectStore('compositions').get('brouillon'); g.onsuccess = () => res(g.result && g.result.settings ? g.result.settings.format : null); g.onerror = () => res(null); } catch (e) { res(null); } };
      q.onerror = () => res(null);
    }));
    // le brouillon garde la bande de la Frise affichée
    await expect.poll(savedFormat, { timeout: 60000 }).toBe(band);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).toBe('frise');
    expect(await page.evaluate(() => AtelierGribouille.state.formatManual)).toBe(false);
    // curseur au maximum : les autres propositions retrouvent leur toile, avec tous les dessins
    await page.evaluate(() => { const d = document.getElementById('density'); d.value = d.max; d.dispatchEvent(new Event('change')); });
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => { const p = AtelierGribouille.state.proposals.find((x) => x.style.id === 'tournesol').comp; return { r: Math.max(p.W, p.H) / Math.min(p.W, p.H) }; });
    expect(r.r).toBeLessThan(1.8);
    await page.evaluate(() => AtelierGribouille.selectProposal(AtelierGribouille.state.proposals.findIndex((p) => p.style.id === 'tournesol')));
    await expect(page.locator('#density-note')).toHaveText(/^3 sur 3/);
    // une toile choisie dans la liste, elle, est gardée à la réouverture
    // (une autre que la toile conseillée : il n'y en a que trois)
    const chosen = await page.evaluate(() => ['80x80', '100x100', '130x97'].find((v) => v !== document.getElementById('format').value));
    await page.evaluate((v) => { const f = document.getElementById('format'); f.value = v; f.dispatchEvent(new Event('change')); }, chosen);
    await expect.poll(savedFormat, { timeout: 60000 }).toBe(chosen);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => [AtelierGribouille.state.formatManual, document.getElementById('format').value, Math.max(AtelierGribouille.state.comp.W, AtelierGribouille.state.comp.H)])).toEqual([true, chosen, Number(chosen.split('x')[0])]);
  });

  test('retour sur l’atelier (nouvelle visite) avec une œuvre en cours : deux boutons, reprendre ou nouvelle œuvre ; pas après une actualisation', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#resume-modal')).toBeHidden(); // (rien en cours : pas de question)
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await waitDraft(page);
    // nouvelle visite : la question, avec le nom de l'œuvre et son nombre de dessins, rien de rouvert d'office
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#resume-modal')).toBeVisible();
    await expect(page.locator('#resume-text')).toContainText('3 dessins');
    await expect(page.locator('#resume-yes')).toBeVisible();
    await expect(page.locator('#resume-new')).toBeVisible();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    // « Reprendre l'œuvre en cours » : elle revient
    await page.locator('#resume-yes').click();
    await expect(page.locator('#resume-modal')).toBeHidden();
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await waitDraft(page);
    // une actualisation ne demande rien : l'œuvre revient d'elle-même
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#resume-modal')).toBeHidden();
    // nouvelle visite, « Commencer une nouvelle œuvre » : l'atelier reste vide, l'œuvre d'avant est dans Mes œuvres
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#resume-modal')).toBeVisible();
    await page.locator('#resume-new').click();
    await expect(page.locator('#resume-modal')).toBeHidden();
    for (let i = 0; i < 40 && await hasDraft(page); i++) await page.waitForTimeout(250); // le rangement est asynchrone
    expect(await hasDraft(page)).toBe(false);
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#saved-list .saved')).toHaveCount(1);
    await expect(page.locator('#saved-list .saved.current')).toHaveCount(0);
    // plus rien en cours : la visite suivante ne demande rien
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.waitForTimeout(800);
    await expect(page.locator('#resume-modal')).toBeHidden();
  });

  test('l’œuvre en cours est gardée d’elle-même et rouverte toute seule après un rechargement', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#draft-offer')).toBeHidden();
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await waitDraft(page);
    const style0 = await page.evaluate(() => AtelierGribouille.state.comp.style);
    await page.reload();
    // sans rien demander (une actualisation, pas une nouvelle visite) : l'œuvre revient, avec un message pendant la réouverture
    await expect(page.locator('#empty-resume')).toBeVisible();
    await expect(page.locator('#resume-modal')).toBeHidden();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).toBe(style0);
    await expect(page.locator('#draft-offer')).toBeHidden();
    await expect(page.locator('#empty-resume')).toBeHidden();
    await expect(page.locator('#compose-section')).toBeVisible();
    // l'œuvre affichée est en tête de Mes œuvres, marquée « en cours »
    await expect(page.locator('#saved-list .saved')).toHaveCount(1);
    await expect(page.locator('#saved-list .saved.current')).toContainText('en cours');
    // retour d'une connexion externe (Google) : l'œuvre reprend d'elle-même, sur l'étape Exporter
    await waitDraft(page);
    await page.evaluate(() => sessionStorage.setItem('atelier-gribouille:after-auth', 'télécharger votre œuvre'));
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#draft-offer')).toBeHidden();
    await expect(page.locator('#save-status')).toContainText('télécharger votre œuvre');
    expect(await page.evaluate(() => sessionStorage.getItem('atelier-gribouille:after-auth'))).toBeNull();
    // une composition rouverte est épinglée : en choisir une autre puis modifier un dessin n'y ramène pas
    const pinnedStyle = await page.evaluate(() => AtelierGribouille.state.comp.style);
    const other = await page.evaluate((st) => AtelierGribouille.state.proposals.findIndex((p) => p.style.id !== st), pinnedStyle);
    await page.evaluate((i) => AtelierGribouille.selectProposal(i), other);
    const otherStyle = await page.evaluate(() => AtelierGribouille.state.comp.style);
    expect(otherStyle).not.toBe(pinnedStyle);
    await page.evaluate(() => { const sec = document.getElementById('drawings-section'); if (sec.classList.contains('collapsed')) sec.querySelector('h2').click(); });
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await page.locator('#detail [data-role="texture"]').click();
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).toBe(otherStyle);
    // les images (et la page et les masques de chaque dessin) sont écrites une seule fois, à part : le brouillon ne garde que leurs références
    const store = await page.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('atelier-gribouille');
      q.onsuccess = () => {
        const db = q.result;
        const g = db.transaction('compositions').objectStore('compositions').get('brouillon');
        g.onsuccess = () => {
          const k = db.transaction('brouillon-images').objectStore('brouillon-images').getAllKeys();
          k.onsuccess = () => { db.close(); res({ refs: g.result.drawings.flatMap((d) => [d.ref, d.saved.ref]), data: g.result.drawings.some((d) => d.data || d.saved.page.data), keys: k.result }); };
        };
      };
    }));
    expect(store.data).toBe(false);
    expect(store.keys.sort()).toEqual([...new Set(store.refs)].sort()); // (les sujets d'une feuille partagent son image)
    // une réouverture qui n'a pas abouti (page fermée faute de mémoire) est proposée, pas relancée d'office
    // (un plantage ne passe pas par une sortie normale : la marque est encore là au démarrage suivant)
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:reouverture', String(Date.now())));
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#draft-offer')).toContainText('n’a pas abouti');
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    await page.locator('#draft-resume').click();
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#draft-offer')).toBeHidden();
    // repartir de zéro range l'œuvre dans Mes œuvres : elle n'est plus rouverte d'elle-même, mais reste dans la liste
    await page.locator('#new-work').click();
    for (let i = 0; i < 40 && await hasDraft(page); i++) await page.waitForTimeout(250); // le rangement est asynchrone
    expect(await hasDraft(page)).toBe(false);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.waitForTimeout(500);
    await expect(page.locator('#draft-offer')).toBeHidden();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    await expect(page.locator('#saved-list .saved')).toHaveCount(1);
    await expect(page.locator('#saved-list .saved.current')).toHaveCount(0);
    // et se rouvre d'un toucher, avec ses deux dessins
    await page.evaluate(() => { const sec = document.getElementById('saved-section'); if (sec.classList.contains('collapsed')) sec.querySelector('h2').click(); });
    await page.locator('#saved-list .saved').first().click();
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#saved-list .saved.current')).toHaveCount(1);
  });
});

test.describe('Historique', () => {
  test('Défaire et Refaire reviennent sur un retrait, un retournement et un changement de proposition', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const undo = page.locator('#toolbar [data-act="undo"]'), redo = page.locator('#toolbar [data-act="redo"]');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    const n0 = await page.evaluate(() => AtelierGribouille.state.comp.items.length);
    // retirer une pièce
    await page.evaluate(() => { const s = AtelierGribouille.state; s.selected = s.comp.items[0]; AtelierGribouille.render(); });
    await page.locator('#toolbar [data-act="del"]').click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.items.length)).toBe(n0 - 1);
    await expect(undo).toBeEnabled();
    await undo.click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.items.length)).toBe(n0);
    await expect(redo).toBeEnabled();
    await redo.click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.items.length)).toBe(n0 - 1);
    await undo.click();
    // retourner (action gardée pour les œuvres déjà faites, plus de bouton), puis Ctrl+Z au clavier
    await page.evaluate(() => { const s = AtelierGribouille.state; s.selected = s.comp.items[0]; AtelierGribouille.render(); });
    const f0 = await page.evaluate(() => !!AtelierGribouille.state.comp.items[0].flip);
    await page.evaluate(() => AtelierGribouille.act('flip'));
    expect(await page.evaluate(() => !!AtelierGribouille.state.comp.items[0].flip)).toBe(!f0);
    await page.keyboard.press('Control+z');
    expect(await page.evaluate(() => !!AtelierGribouille.state.comp.items[0].flip)).toBe(f0);
    // changer de proposition se défait aussi
    const s0 = await page.evaluate(() => AtelierGribouille.state.comp.style);
    await page.evaluate(() => AtelierGribouille.selectProposal((AtelierGribouille.state.active + 1) % AtelierGribouille.state.proposals.length));
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).not.toBe(s0);
    await undo.click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).toBe(s0);
  });
});

test.describe('Dessins d’exemple', () => {
  test('sans dossier samples, rien n’est proposé', async ({ browser }) => {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.route('**/samples/manifest.json', (r) => r.fulfill({ status: 404, body: 'introuvable' }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.waitForTimeout(500);
    await expect(page.locator('#empty-sample')).toBeHidden();
    await ctx.close();
  });

  test('le jeu d’exemple fourni avec l’app s’analyse correctement', async ({ app }) => {
    const { page } = app;
    await expect(page.locator('#empty-sample')).toBeVisible();
    await page.locator('#empty-sample').click();
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 180000 });
    const ds = await app.drawings();
    expect(ds.length).toBe(19);
    // l'exemple s'ouvre avec ses 19 dessins sur l'œuvre
    await expect(page.locator('#density-note')).toContainText('19 sur 19');
    const painted = ds.filter((d) => /peint/.test(d.name));
    expect(painted.every((d) => d.kind === 'texture'), JSON.stringify(painted)).toBe(true);
    const subjects = ds.filter((d) => !/peint/.test(d.name));
    expect(subjects.every((d) => d.kind === 'cutout' && d.pieces >= 1), JSON.stringify(subjects)).toBe(true);
    expect(ds.every((d) => d.photo === null)).toBe(true);
  });

  test('le logo de l’atelier ramène à l’accueil du site (ordinateur et téléphone)', async ({ app }) => {
    const { page } = app;
    await expect(page.locator('.brand .brand-home')).toHaveAttribute('href', '../');
    await expect(page.locator('.mobile-brand .brand-home')).toHaveAttribute('href', '../');
    await expect(page.locator('.brand .brand-home .brand-name')).toHaveText('Gribouille');
  });

  test('l’exemple : toujours une création imprimée (même après le mode Originaux), et il ne se commande pas', async ({ app }) => {
    const { page } = app;
    await page.evaluate(() => { localStorage.setItem('atelier.mode', 'toile'); AtelierGribouille.setMode('toile'); });
    await page.locator('#empty-sample').click();
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 180000 });
    expect(await page.evaluate(() => AtelierGribouille.state.mode)).toBe('impression');
    await expect(page.locator('body')).not.toHaveClass(/size-gate-on/);
    // ni « Commander », ni ajout au panier
    for (const b of await page.locator('.order-cta').all()) await expect(b).toBeHidden();
    await page.evaluate(() => document.getElementById('add-cart').click());
    await expect(page.locator('#cart-add')).toBeHidden();
    await expect(page.locator('#notice')).toContainText('L’exemple ne peut pas être commandé');
  });

  test('l’exemple ouvert : pas d’import par-dessus, seulement « Commencer une nouvelle œuvre », puis ses propres dessins', async ({ app }) => {
    const { page } = app;
    const { fixture } = require('./helpers');
    await page.locator('#empty-sample').click();
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 180000 });
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(19);
    // ni les boutons d'import, ni un import qui passerait quand même (glisser-déposer)
    await expect(page.locator('#import-photos')).toBeHidden();
    await expect(page.locator('#new-work')).toBeVisible();
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await expect(page.locator('#notice')).toContainText('commencez une nouvelle œuvre');
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(19);
    // « Commencer une nouvelle œuvre » : l'import revient, avec ses propres dessins
    await page.locator('#new-work').click();
    await expect(page.locator('body')).not.toHaveClass(/sample-on/);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 3 && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const names = await page.evaluate(() => AtelierGribouille.state.drawings.map((d) => d.name));
    expect(names).toEqual(['page-cutout.png', 'page-two — 1', 'page-two — 2']);
    // le nombre de dessins revient au réglage d'avant (tous les dessins, par défaut)
    expect(await page.locator('#density').inputValue()).toBe('1.8');
    await expect(page.locator('#sample-note')).toBeHidden();
  });

  test('avec un manifeste, un bouton propose l’exemple et le charge au clic', async ({ browser }) => {
    const fs = require('fs');
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/samples/manifest.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ base: 'samples/', pages: [{ file: 'page-cutout.png', name: 'Exemple 1' }, { file: 'page-texture.png', name: 'Exemple 2', sizeCm: 42 }] }) }));
    await page.route('**/samples/*.png', (r) => { const f = r.request().url().split('/').pop(); r.fulfill({ contentType: 'image/png', body: fs.readFileSync(fixture(f)) }); });
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('#empty-sample')).toBeVisible();
    // rien n'est chargé d'office
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    await page.locator('#empty-sample').click();
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 2 && AtelierGribouille.state.proposals);
    const ds = await page.evaluate(() => AtelierGribouille.state.drawings.map((d) => [d.name, d.sizeCm]));
    // une seule taille connue ne suffit pas à étalonner les autres : Exemple 1 garde l'estimation A4
    expect(ds).toEqual([['Exemple 1', 29.7], ['Exemple 2', 42]]);
    await expect(page.locator('#sample-note')).toBeVisible();
    await expect(page.locator('#empty-sample')).toBeHidden();
    // « repartir de zéro » remet la proposition
    await page.locator('#clear').click();
    await expect(page.locator('#empty-sample')).toBeVisible();
    expect(errors).toEqual([]);
    await ctx.close();
  });
});

test.describe('Luminosité, contraste et saturation', () => {
  test('réglés dans la fenêtre de retouche : aperçu, appliqués à la validation, oubliés à l’annulation, mémorisés', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    // même formule que les filtres CSS brightness() puis contrast()
    const px = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d'); x.fillStyle = 'rgb(100,100,100)'; x.fillRect(0, 0, 1, 1);
      return Array.from(Compose.toned(c, { b: 20, c: 10 }).getContext('2d').getImageData(0, 0, 1, 1).data);
    });
    expect(px[0]).toBe(119);
    expect(px[3]).toBe(255);
    // saturation : même formule que saturate() en CSS
    const sat = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 1;
      const x = c.getContext('2d'); x.fillStyle = 'rgb(200,100,50)'; x.fillRect(0, 0, 1, 1);
      return Array.from(Compose.toned(c, { b: 0, c: 0, s: 50 }).getContext('2d').getImageData(0, 0, 1, 1).data).slice(0, 3);
    });
    const ref = [200, 100, 50], k = 1.5, m = [[0.213 + 0.787 * k, 0.715 - 0.715 * k, 0.072 - 0.072 * k], [0.213 - 0.213 * k, 0.715 + 0.285 * k, 0.072 - 0.072 * k], [0.213 - 0.213 * k, 0.715 - 0.715 * k, 0.072 + 0.928 * k]];
    m.forEach((row, i) => expect(Math.abs(sat[i] - Math.min(255, Math.max(0, row[0] * ref[0] + row[1] * ref[1] + row[2] * ref[2])))).toBeLessThanOrEqual(1));

    await require('./helpers').collageMode(page);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.locator('#drawings-section > h2').click();
    await page.locator('#drawings .thumb[data-i="0"]').click();
    // une découpe : pas de curseurs dans la fiche, ils sont dans la fenêtre de retouche
    await expect(page.locator('#detail [data-tone="b"]')).toHaveCount(0);
    const fit = await page.evaluate(() => {
      const box = document.getElementById('detail').getBoundingClientRect();
      const r = (q) => document.querySelector('#detail ' + q).getBoundingClientRect();
      return ['[data-edit]', '.chips', '.seg'].every((q) => r(q).right <= box.right - 4 && r(q).left >= box.left + 4);
    });
    expect(fit).toBe(true);
    const mean = () => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
      res(s / (d.length / 4) / 3);
    }))));
    const edMean = () => page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.getElementById('ed-canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
      res(s / (d.length / 4) / 3);
    }))));
    const slide = (k, v) => page.locator(`#ed-tone [data-ed-tone="${k}"]`).evaluate((r, v) => { r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    const comp = await page.evaluateHandle(() => AtelierGribouille.state.comp);
    const m0 = await mean();

    // annuler : rien ne change
    await page.locator('#detail [data-edit]').click();
    await expect(page.locator('#editor')).toBeVisible();
    await expect(page.locator('#ed-tone')).toBeHidden();
    await page.locator('#ed-tone-toggle').click();
    await expect(page.locator('#ed-tone')).toBeVisible();
    const e0 = await edMean();
    await slide('b', -40);
    expect(await edMean()).toBeLessThan(e0 - 1); // aperçu direct dans la fenêtre
    await page.locator('#ed-cancel').click();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].tone)).toBeUndefined();

    // valider : l'œuvre suit, sans recomposer ni toucher la découpe
    await page.locator('#detail [data-edit]').click();
    await page.locator('#ed-tone-toggle').click();
    await expect(page.locator('#ed-tone [data-ed-tone="b"]')).toHaveValue('0');
    await slide('b', -40);
    await slide('c', 30);
    await expect(page.locator('#ed-tone [data-ed-tone="b"] + output')).toHaveText('−40');
    await page.locator('#ed-apply').click();
    await expect(page.locator('#editor')).toBeHidden();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].tone)).toEqual({ b: -40, c: 30, s: 0 });
    expect(await page.evaluate(() => !!AtelierGribouille.state.drawings[0].analysis.pieces[0].edited)).toBe(false);
    expect(await page.evaluate((c) => c === AtelierGribouille.state.comp, comp)).toBe(true);
    expect(await mean()).toBeLessThan(m0 - 0.25); // (moyenne de toute l'œuvre : le dessin n'en couvre qu'une partie sur une grande toile)
    // la vignette suit : le réglage est appliqué à son image une fois pour toutes (sans filtre CSS, lent sur iPhone)
    const thumbImg = page.locator('#drawings .thumb[data-i="0"]').locator('img');
    await expect.poll(() => thumbImg.evaluate((i, src) => i.complete && !i.style.filter && i.src !== src, '')).toBe(true);
    expect(await thumbImg.evaluate((i) => i.src)).not.toBe(await page.evaluate(() => AtelierGribouille.state.drawings[0].thumb));
    const lum = (sel) => page.evaluate(async (src) => { const im = new Image(); im.src = src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let t = 0; for (let k = 0; k < d.length; k += 4) t += d[k] + d[k + 1] + d[k + 2]; return t / (d.length / 4) / 3; }, sel);
    expect(await lum(await thumbImg.evaluate((i) => i.src))).toBeLessThan(await lum(await page.evaluate(() => AtelierGribouille.state.drawings[0].thumb)) - 5);
    expect(await page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('atelier-gribouille:tons:')))).toBe(true);

    // en rouvrant, les curseurs reprennent le réglage ; automatique puis Rétablir
    await page.locator('#detail [data-edit]').click();
    await page.locator('#ed-tone-toggle').click();
    await expect(page.locator('#ed-tone [data-ed-tone="b"]')).toHaveValue('-40');
    await page.locator('#ed-tone-auto').click();
    await expect(page.locator('#ed-tone-msg')).toBeVisible();
    await slide('s', 10);
    await page.locator('#ed-tone-reset').click();
    await expect(page.locator('#ed-tone [data-ed-tone="c"]')).toHaveValue('0');
    await page.locator('#ed-apply').click();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].tone)).toBeUndefined();
    expect(Math.abs((await mean()) - m0)).toBeLessThan(0.5);
    // (« 0 » retenu : le réglage automatique ne reviendra pas au prochain import de ce fichier)
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('atelier-gribouille:tons:')).map((k) => localStorage.getItem(k)))).toEqual(['0']);

    // une page de fond n'a pas de fenêtre de retouche : ses curseurs restent dans la fiche
    await page.locator('#detail [data-role="texture"]').click();
    await expect(page.locator('#detail [data-edit]')).toHaveCount(0);
    await page.locator('#detail [data-tone="s"]').evaluate((r) => { r.value = 20; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].tone)).toEqual({ b: 0, c: 0, s: 20 });
    await page.locator('#detail [data-tone-auto]').click();
    await expect(page.locator('#detail [data-tone-msg]')).toBeVisible();
  });
});

test.describe('Réglage automatique de l’image', () => {
  test('éclaircit et ravive un scan terne, laisse tranquille un dessin déjà net, une page peinte et le crayon gris', async ({ page }) => {
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.Compose && Compose.autoTone);
    const r = await page.evaluate(() => {
      const mk = (paper, ink, col) => {
        const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d');
        x.fillStyle = `rgb(${paper})`; x.fillRect(0, 0, 400, 300); x.fillStyle = `rgb(${ink})`; x.fillRect(50, 50, 120, 8); x.fillRect(50, 100, 8, 120);
        if (col) { x.fillStyle = `rgb(${col})`; x.fillRect(200, 80, 140, 140); }
        return c;
      };
      const terne = mk('200,198,190', '110,110,110', '170,120,110');
      const t = Compose.autoTone([terne]);
      // le papier du scan terne devient blanc
      const px = Compose.toned(terne, t).getContext('2d').getImageData(10, 10, 1, 1).data;
      return {
        terne: t, paper: px[0],
        bon: Compose.autoTone([mk('250,250,250', '15,15,15', '230,30,30')]),
        peint: Compose.autoTone([mk('40,60,140', '20,20,60', '200,180,40')]),
        crayon: Compose.autoTone([mk('235,235,235', '150,150,150')]),
      };
    });
    expect(r.terne.b).toBeGreaterThan(0);
    expect(r.terne.c).toBeGreaterThan(0);
    expect(r.terne.s).toBeGreaterThan(0);
    expect(r.paper).toBeGreaterThan(240);
    expect(r.bon).toEqual({ b: 0, c: 0, s: 0 });
    expect(r.peint.b).toBe(0);
    expect(r.crayon.s).toBe(0);
    for (const t of [r.terne, r.crayon]) for (const k of ['b', 'c']) expect(Math.abs(t[k])).toBeLessThanOrEqual(35);
  });

  test('un dessin aux crayons de couleur pâles, sans trait sombre : les couleurs restent, rien ne passe au blanc', async ({ page }) => {
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.Compose && Compose.autoTone);
    const r = await page.evaluate(() => {
      // papier blanc (déjà redressé par la découpe), crayon violet et vert pâles, feutre jaune
      const c = document.createElement('canvas'); c.width = 400; c.height = 300; const x = c.getContext('2d');
      x.fillStyle = 'rgb(248,248,246)'; x.fillRect(0, 0, 400, 300);
      x.fillStyle = 'rgb(196,178,222)'; x.fillRect(40, 40, 140, 100);
      x.fillStyle = 'rgb(188,222,186)'; x.fillRect(220, 40, 140, 100);
      x.fillStyle = 'rgb(242,196,40)'; x.fillRect(40, 170, 320, 60);
      const t = Compose.autoTone([c]);
      const d = Compose.toned(c, t).getContext('2d');
      const at = (px, py) => Array.from(d.getImageData(px, py, 1, 1).data).slice(0, 3);
      return { t, violet: at(100, 90), vert: at(290, 90), jaune: at(200, 200), papier: at(10, 10) };
    });
    // le violet et le vert gardent leur couleur (ni blancs, ni gris), le papier reste blanc
    for (const k of ['violet', 'vert']) { const v = r[k]; expect(Math.min(...v)).toBeLessThan(225); expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(20); }
    expect(r.violet[2]).toBeGreaterThan(r.violet[1]);
    expect(r.vert[1]).toBeGreaterThan(r.vert[0]);
    expect(Math.min(...r.papier)).toBeGreaterThan(235);
    expect(r.jaune[2]).toBeLessThan(150);
  });

  test('appliqué d’office à l’import ; « Rétablir » le retire et il ne revient pas pour ce fichier', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    // page de fond un peu grise : réglée dès l'import, comme avec « Ajuster automatiquement »
    await page.setInputFiles('#file', [fixture('page-texture.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const st = await page.evaluate(() => {
      const d = AtelierGribouille.state.drawings[0];
      return { tone: d.tone, auto: Compose.autoTone([d.analysis.texture ? d.analysis.texture.canvas : d.analysis.page]), pending: 'autoTonePending' in d };
    });
    expect(st.tone).toEqual(st.auto);
    expect(st.tone.c).toBeGreaterThan(0);
    expect(st.pending).toBe(false);
    await page.locator('#drawings-section > h2').click();
    // la vignette montre le réglage, appliqué à son image (plus de filtre CSS une fois prête)
    await expect.poll(() => page.locator('#drawings .thumb[data-i="0"] img').evaluate((i) => i.complete && i.style.filter === '' && i.src !== AtelierGribouille.state.drawings[0].thumb)).toBe(true);
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await expect(page.locator('#detail [data-tone="c"]')).toHaveValue(String(st.tone.c));
    // « Rétablir » : le dessin tel que scanné, et ce choix est retenu (« 0 ») pour un prochain import
    await page.locator('#detail [data-tone-reset]').click();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings[0].tone)).toBeUndefined();
    const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('atelier-gribouille:tons:')).map((k) => localStorage.getItem(k)));
    expect(kept).toEqual(['0']);
  });

  test('pas de réglage d’office pour les dessins d’exemple', async ({ page }) => {
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?exemple');
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.filter((d) => d.tone).length)).toBe(0);
  });
});

test.describe('Liste des dessins et photos de l’iPhone', () => {
  test('choisir un dessin dans la liste le sélectionne aussi sur l’œuvre ; une photo HEIC est importée et sauvegardée en JPEG', async ({ page }) => {
    const fs = require('fs');
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    // le sélecteur accepte les HEIC tels quels (l'iPhone ne les convertit plus avant de rendre la main)
    expect(await page.locator('#file').getAttribute('accept')).toContain('image/heic');
    // (Chromium ne lit pas le HEIC : un PNG déclaré HEIC suffit à vérifier le chemin suivi)
    await page.setInputFiles('#file', [
      { name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: fs.readFileSync(fixture('page-cutout.png')) },
      { name: 'page-two.png', mimeType: 'image/png', buffer: fs.readFileSync(fixture('page-two.png')) },
    ]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && AtelierGribouille.state.drawings.length === 3 && document.getElementById('progress').hidden, null, { timeout: 120000 });
    // un dessin choisi dans la liste est sélectionné sur l'œuvre (cadre, poignée, barre d'outils)
    await page.locator('#drawings-section > h2').click();
    for (const i of [1, 0]) {
      await page.locator(`#drawings .thumb[data-i="${i}"]`).click();
      await expect(page.locator('#detail')).toBeVisible();
      expect(await page.evaluate((i) => { const s = AtelierGribouille.state; return !!s.selected && s.selected.piece && s.selected.piece.drawing === s.drawings[i]; }, i)).toBe(true);
      await expect(page.locator('#toolbar [data-act="front"]')).toBeEnabled();
    }
    // dessin suivant avec ‹ › : la sélection suit
    await page.locator('#detail [data-nav="1"]').click();
    expect(await page.evaluate(() => { const s = AtelierGribouille.state; return s.selected && s.selected.piece.drawing === s.drawings[1]; })).toBe(true);
    // refermer la fiche (re-clic sur la vignette) retire la sélection
    await page.locator('#drawings .thumb[data-i="1"]').click();
    expect(await page.evaluate(() => AtelierGribouille.state.selected)).toBeNull();
    // le brouillon garde la photo HEIC en JPEG, lisible sur n'importe quel navigateur
    let type = null;
    for (let i = 0; i < 60 && !type; i++) {
      type = await page.evaluate(() => new Promise((res) => {
        const q = indexedDB.open('atelier-gribouille');
        q.onsuccess = () => {
          // le brouillon garde la référence de l'image, écrite une fois dans le magasin des images
          const db = q.result, g = db.transaction('compositions').objectStore('compositions').get('brouillon');
          g.onsuccess = () => {
            const ref = g.result && g.result.drawings[0].ref;
            if (!ref || !db.objectStoreNames.contains('brouillon-images')) { res(null); return; }
            const f = db.transaction('brouillon-images').objectStore('brouillon-images').get(ref);
            f.onsuccess = () => res(f.result ? f.result.type : null); f.onerror = () => res(null);
          };
          g.onerror = () => res(null);
        };
        q.onerror = () => res(null);
      }));
      if (!type) await page.waitForTimeout(500);
    }
    expect(type).toBe('image/jpeg');
    await page.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase('atelier-gribouille'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  });
});

test.describe('Panier', () => {
  test('le retour arrière ferme la fenêtre ouverte (ajout au panier, panier) sans quitter l’atelier', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    const url = page.url();
    const dialogState = () => page.evaluate(() => (history.state && history.state.atelierDialog) || null);
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#cart-add')).toBeHidden();
    expect(page.url()).toBe(url);
    // fermée par son bouton : son entrée d'historique part avec elle (un retour arrière de plus quitterait l'atelier)
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.locator('#cart-add [data-close]').first().click();
    await expect(page.locator('#cart-add')).toBeHidden();
    await expect.poll(dialogState).toBe(null);
    // une fenêtre qui en ouvre une autre (le panier depuis l'ajout) : le retour arrière ferme la dernière
    await page.locator('.order-cta-desk').click();
    await page.locator('#cart-add-ok').click();
    await expect(page.locator('#cart')).toBeVisible();
    await expect(page.locator('#cart-add')).toBeHidden();
    await page.waitForTimeout(300);
    await page.goBack();
    await expect(page.locator('#cart')).toBeHidden();
    expect(page.url()).toBe(url);
    await expect.poll(dialogState).toBe(null);
    expect(app.errors).toEqual([]);
  });
  test('« Continuer mes créations » : le panier se ferme et propose de reprendre l’œuvre en cours ou d’en commencer une nouvelle', async ({ app }) => {
    test.setTimeout(180000);
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    const n = await page.evaluate(() => AtelierGribouille.state.drawings.length);
    await page.locator('.order-cta-desk').click();
    await page.locator('#cart-add-ok').click();
    await expect(page.locator('#cart')).toBeVisible();
    // reprendre : l'œuvre reste affichée, telle quelle
    await page.locator('#cart-continue').click();
    await expect(page.locator('#cart')).toBeHidden();
    await expect(page.locator('#resume-modal')).toBeVisible();
    await expect(page.locator('#resume-text')).toContainText(`${n} dessins`);
    await page.locator('#resume-yes').click();
    await expect(page.locator('#resume-modal')).toBeHidden();
    expect(await page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(n);
    // une nouvelle : l'atelier se vide, l'œuvre est gardée dans Mes œuvres
    await page.locator('.cart-btn-desk').click();
    await expect(page.locator('#cart')).toBeVisible();
    await page.locator('#cart-continue').click();
    await expect(page.locator('#resume-modal')).toBeVisible();
    await page.locator('#resume-new').click();
    await expect(page.locator('#resume-modal')).toBeHidden();
    await expect.poll(() => page.evaluate(() => AtelierGribouille.state.drawings.length)).toBe(0);
    // sans œuvre en cours : le panier se ferme seulement
    await page.locator('.cart-btn-desk').click();
    await page.locator('#cart-continue').click();
    await expect(page.locator('#cart')).toBeHidden();
    await page.waitForTimeout(500);
    await expect(page.locator('#resume-modal')).toBeHidden();
    expect(app.errors).toEqual([]);
  });
  test('ajouter des propositions, régler, retirer, retrouver après rechargement, revoir et commander', async ({ page }) => {
    test.setTimeout(240000);
    const { fixture } = require('./helpers');
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('.cart-btn-desk')).toBeHidden(); // panier vide : pas de bouton
    await expect(page.locator('.order-cta-desk')).toBeHidden(); // ni de « Commander » sans œuvre
    await require('./helpers').collageMode(page);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const euros = (t) => Number(t.replace(/[^\d,]/g, '').replace(',', '.'));
    // « Commander », bien en vue : panier vide, il propose la composition affichée
    await expect(page.locator('.order-cta-desk')).toBeVisible();
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.locator('#cart-add [data-close]').first().click();
    await expect(page.locator('#cart-add')).toBeHidden();
    // pas d'icône panier sur les propositions, ni en collage ni en tableau imprimé
    await expect(page.locator('.proposal-cart')).toHaveCount(0);
    // atelier Impression : tirages et fichier HD ; une autre proposition, affichée puis commandée, en tableau encadré
    await page.evaluate(() => AtelierGribouille.setMode('impression'));
    await expect(page.locator('.proposal-cart')).toHaveCount(0);
    const style1 = await page.evaluate(() => AtelierGribouille.state.proposals[1].style.id);
    await page.evaluate(() => AtelierGribouille.selectProposal(1));
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.locator('#cart-add [data-finish="cadre"]').click();
    await page.locator('#cart-add .cart-print-sizes [data-size="50x70"]').click();
    expect(euros(await page.locator('.cart-add-total').textContent())).toBe(129);
    await page.locator('#cart-add [data-qty="1"]').click();
    expect(euros(await page.locator('.cart-add-total').textContent())).toBe(258);
    await page.locator('#cart-add-ok').click();
    await expect(page.locator('#cart')).toBeVisible();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
    await page.locator('#cart [data-close]').first().click();
    // la composition en cours, depuis l'étape Exporter, en fichier HD (quantité fixe)
    await openStep(page, 'export-section'); // (l'étape Exporter est repliée après l'import)
    await page.locator('#add-cart').click();
    await page.locator('#cart-add input[value="hd"]').check();
    // fichier HD : la taille d'impression et la bordure blanche se choisissent aussi
    await expect(page.locator('#cart-add .cart-hd')).toBeVisible();
    await expect(page.locator('#cart-add .cart-print:not(.cart-hd)')).toBeHidden();
    await page.locator('#cart-add .cart-hd [data-size="40x50"]').click();
    await page.locator('#cart-add .cart-hd [data-margin="1"]').click();
    await expect(page.locator('#cart-add .cart-hd-dims')).toContainText('bordure blanche de 3 cm');
    await page.locator('#cart-add-ok').click();
    await expect(page.locator('#cart .cart-item')).toHaveCount(2);
    await expect(page.locator('#cart .cart-item').nth(1)).toContainText(/Fichier HD (40 × 50|50 × 40) cm, bordure blanche de 3 cm/);
    // le fichier HD s'achète en un seul exemplaire : pas de quantité
    await expect(page.locator('#cart .cart-item').nth(1).locator('.cart-qty')).toHaveCount(0);
    expect(euros(await page.locator('#cart .cart-total b').textContent()) - euros((await page.locator('#cart .cart-ship:not([hidden]) b').allTextContents())[0] || '0')).toBeCloseTo(258 + 29, 2); // (la livraison comptée à part)
    await expect(page.locator('.cart-btn-desk .cart-count')).toHaveText('3');
    // sur ordinateur : « Panier » en haut à droite de la zone d'édition, « Commander » reste en bas
    const [cb, st, oc] = await Promise.all([page.locator('.cart-btn-desk').boundingBox(), page.locator('.stage').boundingBox(), page.locator('.order-cta-desk').boundingBox()]);
    expect(cb.y - st.y).toBeLessThan(120);
    expect(st.x + st.width - (cb.x + cb.width)).toBeLessThan(30);
    expect(oc.y).toBeGreaterThan(st.y + st.height / 2);
    // quantité −, puis retirer le fichier HD
    await page.locator('#cart .cart-item').first().locator('[data-qty="-1"]').click();
    expect(euros(await page.locator('#cart .cart-total b').textContent()) - euros((await page.locator('#cart .cart-ship:not([hidden]) b').allTextContents())[0] || '0')).toBeCloseTo(129 + 29, 2); // (la livraison comptée à part)
    await page.locator('#cart .cart-item').nth(1).locator('[data-remove]').click();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
    expect(euros(await page.locator('#cart .cart-total b').textContent()) - euros((await page.locator('#cart .cart-ship:not([hidden]) b').allTextContents())[0] || '0')).toBe(129); // (la livraison comptée à part)
    await page.locator('#cart [data-close]').first().click();
    await expect(page.locator('#cart')).toBeHidden();
    // avec des articles, « Commander » ouvre toujours le choix du produit ; un lien mène au panier
    await page.locator('.order-cta-desk').click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await expect(page.locator('#cart-add-view')).toHaveText('Voir mon panier (1)');
    await page.locator('#cart-add-view').click();
    await expect(page.locator('#cart-add')).toBeHidden();
    await expect(page.locator('#cart')).toBeVisible();
    await page.locator('#cart [data-close]').first().click();
    await expect(page.locator('#cart')).toBeHidden();
    // une nouvelle œuvre range l'œuvre affichée, le panier reste ; le panier survit au rechargement
    await page.locator('#new-work').click();
    await page.waitForTimeout(800);
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('.cart-btn-desk .cart-count')).toHaveText('1');
    await page.locator('.cart-btn-desk').click();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
    await expect(page.locator('#cart .cart-item small')).toContainText('70 × 50');
    // revoir : la composition revient dans l'atelier, telle qu'ajoutée
    await page.locator('#cart [data-review]').click();
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => AtelierGribouille.state.comp.style)).toBe(style1);
    // (une copie : elle ne rejoint Mes œuvres qu'au premier changement ; l'œuvre rangée y est seule)
    await expect(page.locator('#cloud-sync-status')).toContainText('Copie');
    await expect(page.locator('#saved-list .saved')).toHaveCount(1);
    await expect(page.locator('#saved-list .saved.current')).toHaveCount(0);
    // commander (sans comptes ici) : récapitulatif prêt, panier vidé, commande gardée
    await page.locator('.cart-btn-desk').click();
    // l'accord facultatif pour montrer l'œuvre (réseaux, publicité) : proposé, non coché d'office
    const consent = page.locator('#cart-consent');
    await expect(consent).toBeVisible();
    await expect(consent).not.toBeChecked();
    await expect(page.locator('#cart-consent-field')).toContainText('réseaux sociaux');
    await page.locator('#cart-consent-field').click();
    await expect(consent).toBeChecked();
    // l'accord est gardé avec la commande
    // (la livraison à domicile est comptée dans le total, même sans paiement en ligne)
    const ship = euros(await page.locator('#cart .cart-ship b').textContent());
    expect(ship).toBeGreaterThan(0);
    await expect(page.locator('#cart .cart-note')).toContainText('livraison à domicile comprise');
    await page.locator('#cart-order').click();
    await expect(page.locator('#cart .cart-status')).toContainText('prête');
    // le récapitulatif part par la messagerie : le panier reste tel quel tant que l'envoi n'est pas confirmé
    // (sans messagerie sur l'appareil, il se copie)
    await expect(page.locator('#cart-mail')).toBeVisible();
    await expect(page.locator('#cart-order')).toBeHidden();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('atelier-gribouille:commandes') || '[]'))).toHaveLength(0);
    // (le passage par l'app Mail peut recharger la page : la commande en attente revient, même référence)
    const ref0 = await page.locator('#cart-mail-ref').textContent();
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.locator('.cart-btn-desk').click();
    await expect(page.locator('#cart-mail')).toBeVisible();
    await expect(page.locator('#cart-mail-ref')).toHaveText(ref0);
    await expect(page.locator('#cart-order')).toBeHidden();
    await page.locator('#cart-mail-sent').click();
    await expect(page.locator('#cart .cart-status')).toContainText('Merci ! Commande');
    await expect(page.locator('#cart-mail')).toBeHidden();
    const orders = await page.evaluate(() => JSON.parse(localStorage.getItem('atelier-gribouille:commandes') || '[]'));
    expect(orders).toHaveLength(1);
    expect(orders[0].consent).toBe(true);
    await expect(consent).not.toBeChecked(); // (redemandé à la prochaine commande)
    expect(orders[0].total).toBeCloseTo(129 + ship, 2);
    expect(orders[0].ref).toBe(ref0);
    await expect(page.locator('.cart-btn-desk')).toBeHidden();
    expect(errors).toEqual([]);
    await page.evaluate(() => new Promise((r) => { localStorage.clear(); const q = indexedDB.deleteDatabase('atelier-gribouille'); q.onsuccess = q.onerror = q.onblocked = () => r(); }));
  });
});

test.describe('Panier relu du navigateur', () => {
  test('un prix modifié à la main est recalculé, un article invalide écarté, sans casser le panier', async ({ page }) => {
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.addInitScript(() => localStorage.setItem('atelier-gribouille:panier', JSON.stringify([
      { id: 'a1', recId: 'panier-a1', refs: [], title: '<img src=x onerror=alert(1)>', styleName: 'Frise', thumb: 'javascript:alert(1)', W: 36, H: 25, product: 'print', finish: 'cadre', size: '50x70', qty: '3abc', unit: 1 },
      { id: 'a2', recId: 'panier-a2', title: 'cassé', W: 36, H: 25, product: 'print', finish: 'or', size: '1x1', qty: 2, unit: 1 },
      // une clé héritée (« constructor ») et des tailles impossibles (le prix du kit en dépend) : écartés
      { id: 'a3', recId: 'panier-a3', title: 'clé', W: 36, H: 25, product: 'print', finish: 'constructor', size: 'constructor', qty: 1, unit: 1 },
      { id: 'a4', recId: 'panier-a4', title: 'mini', W: 1, H: 1, product: 'kit', qty: 1, unit: 1 },
      { id: 'a5', recId: 'panier-a5', title: 'négatif', W: -50, H: 40, product: 'kit', qty: 1, unit: 1 },
      'n’importe quoi',
    ])));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { errors.push('dialog ' + d.message()); d.dismiss(); });
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await expect(page.locator('.cart-btn-desk .cart-count')).toHaveText('1');
    await page.locator('.cart-btn-desk').click();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
    await expect(page.locator('#cart .cart-item b').first()).toHaveText('<img src=x onerror=alert(1)>'); // affiché comme du texte
    { const num = (t) => Number(String(t).replace(/[^\d,]/g, '').replace(',', '.')); expect(num(await page.locator('#cart .cart-total b').textContent()) - num((await page.locator('#cart .cart-ship:not([hidden]) b').allTextContents())[0] || '0')).toBe(129); } // (la livraison comptée à part)
    expect(await page.locator('#cart .cart-item img').getAttribute('src')).toBe('');
    expect(errors).toEqual([]);
  });
});

test.describe('Baguette magique', () => {
  test('elle sélectionne une zone de couleur ; on la gomme ou on la restaure ; la sensibilité règle son étendue', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const big = () => page.evaluate(() => { const ps = AtelierGribouille.state.drawings[0].analysis.pieces; return ps.indexOf(ps.reduce((a, b) => (a.canvas.width * a.canvas.height > b.canvas.width * b.canvas.height ? a : b))); });
    const k = await big();
    const opaque = () => page.evaluate((k) => {
      const c = AtelierGribouille.state.drawings[0].analysis.pieces[k].canvas;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 127) n++; return n;
    }, k);
    const open = () => page.evaluate((k) => AtelierGribouille.editPiece(AtelierGribouille.state.drawings[0].analysis.pieces[k]), k);
    // un point de la pièce, en pixels de page : le rouge du corps, et un point de papier hors découpe
    const pts = await page.evaluate((k) => {
      const d = AtelierGribouille.state.drawings[0], p = d.analysis.pieces[k], c = p.canvas;
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let red = null;
      for (let y = 0; y < c.height && !red; y += 2) for (let x = 0; x < c.width; x += 2) { const i = (y * c.width + x) * 4; if (px[i + 3] > 250 && px[i] > 180 && px[i + 1] < 90 && px[i + 2] < 90) { red = { x: p.src.x + x, y: p.src.y + y }; break; } }
      return { red, paper: { x: 8, y: 8 } };
    }, k);
    expect(pts.red).not.toBeNull();
    const n0 = await opaque();
    await open();
    await page.locator('#editor [data-tool="wand"]').click();
    await expect(page.locator('#ed-tol')).toBeVisible();
    await expect(page.locator('#ed-size')).toBeHidden();
    await page.locator('#ed-tol').fill('20');
    // la baguette sélectionne seulement : la découpe ne change pas encore
    expect(await page.evaluate(({ x, y }) => Editor.wand(x, y), pts.red)).toBeGreaterThan(0);
    await expect(page.locator('#ed-selbar')).toBeVisible();
    await expect(page.locator('#ed-undo')).toBeDisabled();
    // gommer la sélection
    await page.locator('#ed-sel-erase').click();
    await expect(page.locator('#ed-selbar')).toBeHidden();
    await expect(page.locator('#ed-undo')).toBeEnabled();
    await page.locator('#ed-apply').click();
    const n1 = await opaque();
    expect(n1).toBeLessThan(n0 * 0.95);
    // désélectionner ne change rien ; défaire après gommer non plus
    await open();
    await page.locator('#editor [data-tool="wand"]').click();
    await page.evaluate(({ x, y }) => Editor.wand(x, y), pts.red);
    await page.locator('#ed-sel-clear').click();
    await expect(page.locator('#ed-selbar')).toBeHidden();
    await page.evaluate(({ x, y }) => Editor.wand(x, y), pts.red);
    await page.locator('#ed-sel-erase').click();
    await page.locator('#ed-undo').click();
    await page.locator('#ed-apply').click();
    expect(Math.abs((await opaque()) - n1)).toBeLessThan(n1 * 0.01);
    // à côté, sur le papier : la sélection suit la sensibilité, « Ajouter » l'agrandit, Restaurer l'ajoute à la découpe
    await open();
    await page.locator('#editor [data-tool="wand"]').click();
    await page.locator('#ed-tol').fill('5');
    const small = await page.evaluate(({ x, y }) => Editor.wand(x, y), pts.paper);
    await page.locator('#ed-tol').fill('40');
    const large = await page.evaluate(() => Editor.selection());
    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThanOrEqual(small);
    await page.locator('#ed-sel-add').click();
    await expect(page.locator('#ed-sel-add')).toHaveAttribute('aria-pressed', 'true');
    const both = await page.evaluate(({ x, y }) => Editor.wand(x, y), pts.red);
    expect(both).toBeGreaterThan(large);
    await page.locator('#ed-sel-restore').click();
    await page.locator('#ed-apply').click();
    expect(await opaque()).toBeGreaterThan(n1);
  });

  test('sur téléphone : un toucher sélectionne, puis « Gommer » applique', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.evaluate(() => AtelierGribouille.editPiece(AtelierGribouille.state.drawings[0].analysis.pieces[0]));
    await page.locator('#editor [data-tool="wand"]').click();
    await expect(page.locator('#ed-tip')).toContainText('sélectionner');
    await expect(page.locator('#ed-undo')).toBeDisabled();
    const box = await page.locator('#ed-canvas').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('#ed-selbar')).toBeVisible();
    await expect(page.locator('#ed-undo')).toBeDisabled(); // rien n'est encore changé
    await page.locator('#ed-sel-erase').tap();
    await expect(page.locator('#ed-undo')).toBeEnabled(); // la zone a été gommée (défaire possible)
    await ctx.close();
  });
});

test.describe('Réponses tardives de Claude', () => {
  test('une œuvre déplacée à la main n’est pas refaite quand Claude répond ensuite', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    // Claude simulé : la direction artistique répond tout de suite, le regard sur les découpes attend un signal
    await page.addInitScript(() => {
      let release;
      window.__late = new Promise((r) => { release = r; });
      window.__release = () => release();
      const sample = {
        limits: async () => ({ images: { maxCount: 4 } }),
        json: async (prompt) => {
          if (/directeur artistique/.test(prompt)) return { dessins: [1, 2, 3].map((n) => ({ n, sujet: 'dessin', role: 'decoupe', zone: 'milieu' })) };
          await window.__late;
          return { elements: [] };
        },
      };
      window.claude = { use: async (k) => (k === 'sample' ? sample : null) };
    });
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', ['page-cutout.png', 'page-two.png', 'page-texture.png'].map(fixture));
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length >= 3 && AtelierGribouille.state.proposals && document.getElementById('progress').hidden);
    await expect(page.locator('#ai-status')).toContainText('éléments découpés', { timeout: 30000 });
    // on déplace une pièce à la souris pendant que Claude regarde encore
    const pt = await page.evaluate(() => {
      const A = AtelierGribouille, v = A.view, L = A.state.comp.items[0];
      const r = document.getElementById('canvas').getBoundingClientRect();
      return { x: r.left + (L.x * v.s + v.ox) / v.dpr, y: r.top + (L.y * v.s + v.oy) / v.dpr };
    });
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    await page.mouse.move(pt.x + 40, pt.y + 25, { steps: 6 });
    await page.mouse.up();
    const before = await page.evaluate(() => { const c = AtelierGribouille.state.comp; window.__comp = c; return c.items.map((L) => [L.x, L.y, L.rot]); });
    await page.evaluate(() => window.__release());
    await expect(page.locator('#ai-status')).toContainText('Direction artistique', { timeout: 30000 });
    const after = await page.evaluate(() => ({ same: AtelierGribouille.state.comp === window.__comp, items: AtelierGribouille.state.comp.items.map((L) => [L.x, L.y, L.rot]) }));
    expect(after.same).toBe(true);
    expect(after.items).toEqual(before);
  });
});

test.describe('Rendu pendant un glissement', () => {
  test('ne redessiner que la zone de la pièce donne exactement l’image complète', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const pixels = () => page.evaluate(async () => {
      const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const h = await crypto.subtle.digest('SHA-1', d);
      return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
    });
    for (const style of ['paysage', 'tournesol']) {
      await app.select(style);
      await frames();
      const pt = await page.evaluate(() => {
        const A = AtelierGribouille, v = A.view, L = A.state.comp.items[0];
        const r = document.getElementById('canvas').getBoundingClientRect();
        return { x: r.left + (L.x * v.s + v.ox) / v.dpr, y: r.top + (L.y * v.s + v.oy) / v.dpr };
      });
      await page.mouse.move(pt.x, pt.y);
      await page.mouse.down();
      for (let j = 1; j <= 12; j++) { await page.mouse.move(pt.x + j * 9, pt.y + j * 5); await frames(); }
      await page.mouse.up();
      await frames();
      const partial = await pixels();
      await page.evaluate(() => AtelierGribouille.render());
      await frames();
      expect(await pixels()).toBe(partial);
    }
  });
});

test.describe('Pages de fond sur l’œuvre', () => {
  test('une page de fond s’attrape et se déplace à même l’œuvre, sans « Fond seul » ; une découpe passe avant', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await app.select('paysage');
    const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const pixels = () => page.evaluate(async () => {
      const c = document.getElementById('canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const h = await crypto.subtle.digest('SHA-1', d);
      return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
    });
    await frames();
    // un point d'une page de fond que ne couvre aucune découpe
    const pt = await page.evaluate(() => {
      const A = AtelierGribouille, c = A.state.comp, v = A.view, r = document.getElementById('canvas').getBoundingClientRect();
      const inBg = (L, X, Y) => { const dx = X - L.x, dy = Y - L.y, co = Math.cos(L.rot), sn = Math.sin(L.rot); const lx = dx * co + dy * sn, ly = -dx * sn + dy * co; return Math.abs(lx) <= L.w / 2 && Math.abs(ly) <= L.h / 2; };
      const pages = c.bg.filter((L) => !L.paper);
      for (let i = pages.length - 1; i >= 0; i--) {
        const L = pages[i];
        for (let gy = 0.1; gy < 1; gy += 0.1) for (let gx = 0.1; gx < 1; gx += 0.1) {
          const X = L.x + (gx - 0.5) * L.w, Y = L.y + (gy - 0.5) * L.h;
          if (X < 0.5 || Y < 0.5 || X > c.W - 0.5 || Y > c.H - 0.5) continue;
          if (!inBg(L, X, Y)) continue;
          if (c.items.some((it) => Compose.hitItem(it, X, Y))) continue;
          if (pages.slice(i + 1).some((q) => inBg(q, X, Y))) continue;
          return { x: r.left + (X * v.s + v.ox) / v.dpr, y: r.top + (Y * v.s + v.oy) / v.dpr, index: c.bg.indexOf(L), x0: L.x };
        }
      }
      return null;
    });
    expect(pt).not.toBeNull();
    const before = await pixels();
    await page.mouse.move(pt.x, pt.y);
    await page.mouse.down();
    await frames();
    expect(await page.evaluate((i) => { const s = AtelierGribouille.state; return s.selected && s.selected.kind === 'bg' && s.selected === s.comp.bg[i]; }, pt.index)).toBe(true);
    expect(await page.evaluate(() => AtelierGribouille.state.bgMode)).toBeFalsy();
    for (let j = 1; j <= 6; j++) { await page.mouse.move(pt.x + j * 8, pt.y + j * 3); await frames(); }
    // pendant le geste, l'œuvre complète (découpes comprises) suit la page
    const during = await pixels();
    expect(during).not.toBe(before);
    expect(await page.evaluate(() => AtelierGribouille.state.comp.items.length)).toBeGreaterThan(0);
    await page.mouse.up();
    await frames();
    const moved = await page.evaluate((i) => AtelierGribouille.state.comp.bg[i].x, pt.index);
    expect(moved).toBeGreaterThan(pt.x0 + 1);
    // la barre d'outils agit sur la page (devant / derrière, retirer)
    await expect(page.locator('#toolbar [data-act="front"]')).toBeEnabled();
    // une découpe reste prioritaire : cliquer dessus la sélectionne, pas la page dessous
    const piece = await page.evaluate(() => { const A = AtelierGribouille, v = A.view, L = A.state.comp.items[0], r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + (L.x * v.s + v.ox) / v.dpr, y: r.top + (L.y * v.s + v.oy) / v.dpr }; });
    await page.mouse.click(piece.x, piece.y);
    await frames();
    expect(await page.evaluate(() => AtelierGribouille.state.selected && AtelierGribouille.state.selected.kind)).toBe('piece');
    expect(app.errors).toEqual([]);
  });
});

test.describe('Découpe apprise des retouches', () => {
  test('une retouche ne change que la pièce retouchée : l’appareil n’apprend pas sa propre découpe', async ({ page }) => {
    const { fixture } = require('./helpers');
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png'), fixture('page-two.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const k = await page.evaluate(() => { const ps = AtelierGribouille.state.drawings[0].analysis.pieces; return ps.indexOf(ps.reduce((a, b) => (a.canvas.width * a.canvas.height > b.canvas.width * b.canvas.height ? a : b))); });
    const pts = await page.evaluate((k) => {
      const d = AtelierGribouille.state.drawings[0], p = d.analysis.pieces[k], c = p.canvas;
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) { const i = (y * c.width + x) * 4; if (px[i + 3] > 250 && px[i] > 180 && px[i + 1] < 90 && px[i + 2] < 90) return { x: p.src.x + x, y: p.src.y + y }; }
      return null;
    }, k);
    expect(pts).not.toBeNull();
    const piecesOf = (i) => page.evaluate((i) => AtelierGribouille.state.drawings[i].analysis.pieces.map((p) => p.id), i);
    const before1 = await piecesOf(1);
    // la retouche : la baguette sélectionne le corps rouge (un sujet entier, coloré), on le gomme
    await page.evaluate((k) => AtelierGribouille.editPiece(AtelierGribouille.state.drawings[0].analysis.pieces[k]), k);
    await page.locator('#editor [data-tool="wand"]').click();
    await page.locator('#ed-tol').fill('40');
    expect(await page.evaluate(({ x, y }) => Editor.wand(x, y), pts)).toBeGreaterThan(0);
    await page.locator('#ed-sel-erase').click();
    await page.locator('#ed-apply').click();
    await expect(page.locator('#editor')).toBeHidden();
    // la découpe reste la découpe standard : rien d'appris, rien de gardé, rien de proposé aux autres dessins
    expect(await page.evaluate(() => Extract.cutIsDefault())).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('atelier.decoupe'))).toBeNull();
    await expect(page.locator('#cut-learned')).toHaveCount(0);
    expect(await piecesOf(1)).toEqual(before1);
    expect(await page.evaluate((k) => !!AtelierGribouille.state.drawings[0].analysis.pieces[k].edited, k)).toBe(true);
  });
});

test.describe('Tiroir au doigt sur téléphone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('la poignée suit le doigt, puis le tiroir se cale : agrandi, normal, barre seule', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click(); // Tailles s'ouvre en grand après l'import : Propositions ramène le tiroir à sa hauteur normale
    await expect(page.locator('body')).not.toHaveClass(/sheet-tall/);
    await page.waitForTimeout(450); // fin du glissement
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const panelH = async () => (await page.locator('.panel').boundingBox()).height;
    const drag = async (dy, { release = true } = {}) => {
      const t = await page.locator('#sheet-tabs').boundingBox();
      const x = t.x + t.width / 2, y = t.y + 8;
      await touch('touchStart', x, y);
      for (let i = 1; i <= 10; i++) { await touch('touchMove', x, y + (dy * i) / 10); await page.waitForTimeout(30); }
      if (release) { await touch('touchEnd', 0, 0); await page.waitForTimeout(400); } // fin du glissement
    };
    const h0 = await panelH();
    expect(h0).toBeGreaterThan(300); // 42 % de 844
    // pendant le geste, le tiroir suit le doigt
    await drag(-200, { release: false });
    expect(Math.abs((await panelH()) - (h0 + 200))).toBeLessThan(12);
    await expect(page.locator('body')).toHaveClass(/sheet-drag/);
    await touch('touchEnd', 0, 0);
    await expect(page.locator('body')).not.toHaveClass(/sheet-drag/);
    // lâché à 554 px : plus près de 726 (agrandi) que de 354
    await expect(page.locator('body')).toHaveClass(/sheet-tall/);
    await page.waitForTimeout(400);
    expect(Math.abs((await panelH()) - 844 * 0.86)).toBeLessThan(12);
    // vers le bas, lentement et un peu : retour à la hauteur normale
    await drag(300);
    await expect(page.locator('body')).not.toHaveClass(/sheet-tall/);
    await expect(page.locator('body')).not.toHaveClass(/stage-full/);
    // encore vers le bas : il ne reste que la barre (plein écran)
    await drag(250);
    await expect(page.locator('body')).toHaveClass(/stage-full/);
    const tabs = await page.locator('#sheet-tabs').boundingBox();
    expect(Math.round(tabs.y + tabs.height)).toBe(844);
    // remonté depuis la barre seule : hauteur normale, plein écran quitté
    await drag(-220);
    await expect(page.locator('body')).not.toHaveClass(/stage-full/);
    await expect(page.locator('body')).not.toHaveClass(/sheet-tall/);
    // un simple toucher sur un onglet reste un toucher
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').tap();
    await expect(page.locator('#drawings-section')).toBeVisible();
    await expect(page.locator('body')).not.toHaveClass(/sheet-drag/);
  });
});

test.describe('Panier sur téléphone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('le dernier onglet du tiroir est le panier : il l’ouvre et porte le compteur ; « Mon compte » est dans l’en-tête ; « Commander » reste petit', async ({ app }) => {
    const { page } = app;
    await page.evaluate(() => localStorage.removeItem('atelier-gribouille:panier'));
    const head = page.locator('#sheet-tabs .cart-btn-tab');
    await expect(head).toBeVisible(); // présent même panier vide
    await expect(head).toHaveAttribute('aria-label', 'Panier');
    await expect(head.locator('.cart-count')).toBeHidden();
    await expect(head.locator('span')).toHaveText('Panier');
    expect(await page.locator('#sheet-tabs button:visible').last().evaluate((b) => b.classList.contains('cart-btn-tab'))).toBe(true);
    // l'en-tête : « Mon compte » (plus de chariot)
    await expect(page.locator('#acc-head')).toBeVisible();
    await expect(page.locator('.mobile-brand .cart-btn')).toHaveCount(0);
    await expect(page.locator('.cart-btn-desk')).toBeHidden();
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click(); // Tailles s'ouvre en grand après l'import : Propositions ramène le tiroir à sa hauteur normale
    const cta = page.locator('.order-cta-desk');
    await expect(cta).toBeVisible();
    const b = await cta.boundingBox();
    expect(b.height).toBeLessThan(32); // bouton discret
    expect(b.x).toBeLessThan(20); // en bas à gauche de l'œuvre, à l'opposé des outils
    // pas d'icône panier sur les cartes de propositions
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await expect(page.locator('.proposal-cart')).toHaveCount(0);
    expect(b.x + b.width).toBeLessThan(195); // (à gauche, loin du bouton rond)
    await expect(cta.locator('.ico')).toBeVisible(); // l'icône du sac, sur téléphone
    await cta.click();
    await expect(page.locator('#cart-add')).toBeVisible();
    await page.locator('#cart-add-ok').click();
    await expect(page.locator('#cart')).toBeVisible(); // l'ajout ouvre le panier
    await page.locator('#cart [data-close]').first().click();
    await expect(page.locator('#cart')).toBeHidden();
    await expect(head.locator('.cart-count')).toHaveText('1');
    await expect(head).toHaveAttribute('aria-label', /1 article/);
    await head.click(); // l'onglet Panier rouvre le panier
    await expect(page.locator('#cart')).toBeVisible();
    await expect(page.locator('#cart .cart-item')).toHaveCount(1);
  });
});

test.describe('Plein écran sur téléphone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('pas d’onglet Exporter : son contenu est dans l’onglet Compte, juste sous le nom du compte', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png']);
    await expect(page.locator('#sheet-tabs [data-tab="export-section"]')).toHaveCount(0);
    expect(await page.locator('#sheet-tabs button:visible').count()).toBe(5);
    // l'ordre des onglets : en tableau imprimé, Dessins avant Tailles ; en collage, Tailles d'abord ; le
    // panier en dernier (le compte est dans l'en-tête)
    const order = () => page.locator('#sheet-tabs button').evaluateAll((bs) => bs.filter((b) => b.offsetParent).map((b) => b.dataset.tab || (b.classList.contains('cart-btn-tab') ? 'panier' : '?')));
    await page.evaluate(() => AtelierGribouille.setMode('impression'));
    expect(await order()).toEqual(['import-section', 'compose-section', 'drawings-section', 'sizes-section', 'panier']);
    await page.evaluate(() => AtelierGribouille.setMode('toile'));
    expect(await order()).toEqual(['import-section', 'sizes-section', 'compose-section', 'drawings-section', 'panier']);
    await page.evaluate(() => AtelierGribouille.setMode('impression'));
    expect(await order()).toEqual(['import-section', 'compose-section', 'drawings-section', 'sizes-section', 'panier']);
    // « Mon compte », dans l'en-tête, ouvre l'onglet Compte
    await page.locator('#acc-head').click();
    await expect(page.locator('#acc-head')).toHaveClass(/on/);
    await expect(page.locator('#export-section')).toBeVisible();
    await expect(page.locator('#export-section > h2')).toBeVisible();
    await expect(page.locator('#export-section > h2')).toContainText('Exporter');
    await expect(page.locator('#export-section > h2 .num')).toBeHidden();
    await expect(page.locator('#export')).toBeVisible();
    // l'ordre : le compte (absent ici : pas de service de comptes dans ce test), puis Exporter ; plus de Mes œuvres
    await expect(page.locator('#saved-section')).toBeHidden();
    expect(await page.evaluate(() => { const o = (id) => +getComputedStyle(document.getElementById(id)).order; return o('account') < o('export-section'); })).toBe(true);
    // une demande d'aller à Exporter (reprise d'une œuvre « pour télécharger ») ouvre l'onglet Compte
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click();
    await expect(page.locator('#export-section')).toBeHidden();
  });
  test('le tiroir descend jusqu’à la barre des sections ; une section touchée le fait remonter', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click(); // Tailles s'ouvre en grand après l'import : Propositions ramène le tiroir à sa hauteur normale
    await page.locator('#zoom-full').click();
    await expect(page.locator('body')).toHaveClass(/stage-full/);
    await page.waitForTimeout(450); // fin du glissement
    const tabs = await page.locator('#sheet-tabs').boundingBox();
    const panel = await page.locator('.panel').boundingBox();
    const canvas = await page.locator('#canvas').boundingBox();
    expect(Math.round(tabs.y + tabs.height)).toBe(844); // barre posée en bas de l'écran
    expect(panel.height).toBeLessThanOrEqual(tabs.height + 1); // rien d'autre du tiroir
    expect(canvas.y + canvas.height).toBeLessThanOrEqual(tabs.y + 1); // la toile s'arrête à la barre (l'ombre de l'œuvre s'y estompe)
    const artBottom = await page.evaluate(() => { const A = AtelierGribouille, v = A.view; return document.getElementById('canvas').getBoundingClientRect().top + (v.oy + A.state.comp.H * v.s) / v.dpr; });
    // le curseur « Nombre de dessins » reste, entre l'œuvre et la barre des sections
    await expect(page.locator('#density-bar')).toBeVisible();
    const dens = await page.locator('#density-bar').boundingBox();
    expect(dens.y + dens.height).toBeLessThanOrEqual(tabs.y + 1);
    expect(dens.y).toBeGreaterThanOrEqual(artBottom - 1); // (l'œuvre, elle, s'arrête au-dessus)
    // « Commander » aussi, juste au-dessus du curseur, à gauche (les pastilles rondes sont à droite)
    await expect(page.locator('.order-cta-desk')).toBeVisible();
    const cta = await page.locator('.order-cta-desk').boundingBox(), fab = await page.locator('#stage-generate').boundingBox();
    expect(cta.y + cta.height).toBeLessThanOrEqual(dens.y + 1);
    expect(cta.x + cta.width).toBeLessThan(fab.x);
    await expect(page.locator('#sheet-tabs [data-tab="drawings-section"]')).toBeVisible();
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    await expect(page.locator('body')).not.toHaveClass(/stage-full/);
    await expect(page.locator('#drawings-section')).toBeVisible();
  });
});

test.describe('Fiche d’un dessin en tableau imprimé', () => {
  test('pas de choix de taille réelle (les dessins sont réduits au cadre) ; il revient en collage', async ({ app }) => {
    const { page } = app;
    await page.evaluate(() => document.querySelector('#mode-pick [data-mode="impression"]').click());
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.evaluate(() => { const s = document.getElementById('drawings-section'); if (s.classList.contains('collapsed')) s.querySelector('h2').click(); });
    await page.locator('#drawings .thumb[data-i="0"]').click();
    await expect(page.locator('#detail')).toBeVisible();
    await expect(page.locator('#detail [data-cm]')).toHaveCount(0);
    await expect(page.locator('#detail [data-custom]')).toHaveCount(0);
    await expect(page.locator('#detail')).not.toContainText('Taille réelle');
    await expect(page.locator('#detail')).not.toContainText('taille réelle');
    await expect(page.locator('#drawings-hint')).toHaveText('Touchez un dessin pour régler son rôle ou le retoucher.');
    // le reste de la fiche est là : rôle, retouche
    await expect(page.locator('#detail [data-role="cutout"]')).toHaveCount(1);
    await expect(page.locator('#detail [data-edit]')).toBeVisible();
    // en collage, le choix revient
    await page.evaluate(() => { AtelierGribouille.setMode('toile'); AtelierGribouille.state.pinned = null; AtelierGribouille.regenerate(); });
    await expect(page.locator('#detail [data-cm="custom"]')).toBeVisible();
    await expect(page.locator('#detail')).toContainText('Taille réelle');
    await expect(page.locator('#drawings-hint')).toContainText('sa taille réelle');
    expect(app.errors).toEqual([]);
  });
});

test.describe('Taille d’un dessin changée sur l’œuvre', () => {
  test('A4 et A2 : la taille exacte est gardée et la puce s’allume (pas d’arrondi au demi-centimètre)', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.evaluate(() => document.querySelector('#drawings .thumb[data-i="0"]').click());
    for (const [name, cm] of [['A4', 29.7], ['A2', 59.4], ['A5', 21]]) {
      await page.evaluate((name) => [...document.querySelectorAll('#detail [data-cm]')].find((b) => b.textContent.trim() === name).click(), name);
      expect(await page.evaluate(() => AtelierGribouille.state.current.sizeCm)).toBe(cm);
      await expect(page.locator('#detail [data-cm].on')).toHaveText(name);
      await expect(page.locator('#detail [data-custom]')).toBeHidden();
    }
    // une valeur saisie proche d'un format standard (ou mémorisée arrondie par une ancienne version) y revient
    await page.evaluate(() => [...document.querySelectorAll('#detail [data-cm]')].find((b) => b.dataset.cm === 'custom').click());
    await page.evaluate((v) => { const i = document.querySelector('#detail [data-custom] input'); i.value = v; i.dispatchEvent(new Event('change')); }, '29.5');
    expect(await page.evaluate(() => AtelierGribouille.state.current.sizeCm)).toBe(29.7);
    await expect(page.locator('#detail [data-cm].on')).toHaveText('A4');
    await page.evaluate(() => [...document.querySelectorAll('#detail [data-cm]')].find((b) => b.dataset.cm === 'custom').click());
    await page.evaluate((v) => { const i = document.querySelector('#detail [data-custom] input'); i.value = v; i.dispatchEvent(new Event('change')); }, '33.3');
    expect(await page.evaluate(() => AtelierGribouille.state.current.sizeCm)).toBe(33.3);
    await expect(page.locator('#detail [data-cm].on')).toHaveText('Autre…');
  });

  test('les dessins restent en place : seul le dessin réglé change de taille, autour de son centre', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await app.select('tournesol');
    // une retouche à la main, qui doit survivre
    await page.evaluate(() => { const L = AtelierGribouille.state.comp.items[0]; L.x += 2; L.rot = 0.2; AtelierGribouille.render(); });
    const layers = () => page.evaluate(() => {
      const A = AtelierGribouille, c = A.state.comp;
      const nameOf = (L) => (L.kind === 'piece' ? L.piece.drawing.name : (A.state.drawings.find((d) => d.analysis.texture && d.analysis.texture.canvas === L.src) || {}).name || 'papier');
      return { style: c.style, all: c.bg.concat(c.items).map((L) => ({ d: nameOf(L), x: L.x, y: L.y, rot: L.rot, w: L.w })) };
    });
    const before = await layers();
    await page.evaluate(() => document.querySelector('#drawings .thumb[data-i="0"]').click());
    const d0 = await page.evaluate(() => ({ name: AtelierGribouille.state.current.name, cm: AtelierGribouille.state.current.sizeCm }));
    await page.evaluate((big) => [...document.querySelectorAll('#detail [data-cm]')].find((b) => b.textContent.trim() === (big ? 'A4' : 'A3')).click(), d0.cm > 35);
    const d1 = await page.evaluate(() => AtelierGribouille.state.current.sizeCm);
    expect(d1).not.toBe(d0.cm);
    const after = await layers();
    expect(after.style).toBe(before.style);
    expect(after.all.length).toBe(before.all.length);
    after.all.forEach((L, i) => {
      const B = before.all[i];
      expect(L.d).toBe(B.d);
      expect(L.x).toBeCloseTo(B.x, 6);
      expect(L.y).toBeCloseTo(B.y, 6);
      expect(L.rot).toBeCloseTo(B.rot, 6);
      if (L.d === d0.name) expect(L.w / B.w).toBeCloseTo(d1 / d0.cm, 3);
    });
    expect(after.all.some((L) => L.d === d0.name)).toBe(true);
    // Défaire rend les tailles d'avant sur l'œuvre
    await page.evaluate(() => AtelierGribouille.undo());
    const undone = await layers();
    undone.all.forEach((L, i) => expect(L.w).toBeCloseTo(before.all[i].w, 6));
  });
});

test.describe('Défaire une retouche', () => {
  test('la copie retouchée revient telle qu’avant, sans être déformée, et Refaire rétablit la retouche', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.evaluate(() => {
      const A = AtelierGribouille, p0 = A.state.drawings[0].analysis.pieces[0];
      A.state.selected = A.state.comp.items.find((L) => L.piece === p0); A.render();
    });
    await page.locator('#toolbar [data-act="dup"]').click();
    const copyState = () => page.evaluate(() => {
      const A = AtelierGribouille, L = A.state.comp.items.find((x) => /\(copie\)$/.test(x.piece.drawing.name));
      return { cw: L.piece.canvas.width, ch: L.piece.canvas.height, w: L.w, h: L.h, x: L.x, y: L.y, edited: !!L.piece.edited };
    });
    const s0 = await copyState();
    // retoucher la copie : toute la moitié gauche effacée, la découpe change de forme
    await page.locator('#toolbar [data-act="edit"]').click();
    await expect(page.locator('#editor')).toBeVisible();
    await page.locator('#ed-size').fill('140');
    const box = await page.locator('#ed-canvas').boundingBox();
    for (const fx of [0.05, 0.15, 0.25, 0.35, 0.45]) {
      await page.mouse.move(box.x + box.width * fx, box.y + 2);
      await page.mouse.down();
      for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width * fx, box.y + box.height * i / 20 - 2);
      await page.mouse.up();
    }
    await page.locator('#ed-apply').click();
    await expect(page.locator('#editor')).toBeHidden();
    const s1 = await copyState();
    expect(s1.edited).toBe(true);
    expect(Math.abs(s1.cw / s1.ch - s0.cw / s0.ch)).toBeGreaterThan(0.05); // la forme a changé
    const ratio = (s) => (s.w / s.h) / (s.cw / s.ch); // 1 : l'image n'est pas déformée
    expect(ratio(s1)).toBeCloseTo(1, 2);
    // Défaire : la copie d'avant, à sa place, sans déformation
    await page.locator('#toolbar [data-act="undo"]').click();
    const s2 = await copyState();
    expect(s2.cw).toBe(s0.cw);
    expect(s2.ch).toBe(s0.ch);
    expect(s2.w).toBeCloseTo(s0.w, 6);
    expect(s2.x).toBeCloseTo(s0.x, 6);
    expect(s2.edited).toBe(false);
    expect(ratio(s2)).toBeCloseTo(1, 2);
    // Refaire : la retouche revient
    await page.locator('#toolbar [data-act="redo"]').click();
    const s3 = await copyState();
    expect(s3.cw).toBe(s1.cw);
    expect(s3.w).toBeCloseTo(s1.w, 6);
    expect(ratio(s3)).toBeCloseTo(1, 2);
  });
});

test.describe('Gestes au doigt sur iPhone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test('ni sélection de texte ni loupe du système ; la gomme agit, le double-toucher zoome toujours', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click(); // Tailles s'ouvre en grand après l'import : Propositions ramène le tiroir à sa hauteur normale
    await expect(page.locator('body')).not.toHaveClass(/sheet-tall/);
    await page.waitForTimeout(450); // fin du glissement
    // l'œuvre : un double-toucher dans le vide zoome
    const pt = await page.evaluate(() => {
      const A = AtelierGribouille, c = A.state.comp, v = A.view, r = document.getElementById('canvas').getBoundingClientRect();
      for (let fy = 0.05; fy < 1; fy += 0.05) for (let fx = 0.05; fx < 1; fx += 0.05) {
        const X = c.W * fx, Y = c.H * fy;
        if (!c.items.some((L) => Compose.hitItem(L, X, Y))) return { x: r.left + (X * v.s + v.ox) / v.dpr, y: r.top + (Y * v.s + v.oy) / v.dpr };
      }
      return null;
    });
    expect(pt).not.toBeNull();
    await page.touchscreen.tap(pt.x, pt.y);
    await page.waitForTimeout(80);
    await page.touchscreen.tap(pt.x, pt.y);
    await expect(page.locator('#zoom-val')).toHaveText('250 %');
    // la fenêtre de retouche : aucun texte sélectionnable, pas de menu d'appui long
    await page.evaluate(() => AtelierGribouille.editPiece(AtelierGribouille.state.drawings[0].analysis.pieces[0]));
    const css = await page.evaluate(() => { const s = getComputedStyle(document.getElementById('editor')); return [s.userSelect || s.webkitUserSelect, s.webkitTouchCallout]; });
    expect(css[0]).toBe('none');
    const prevented = await page.evaluate(() => {
      const c = document.getElementById('ed-canvas'), r = c.getBoundingClientRect();
      const t = new Touch({ identifier: 1, target: c, clientX: r.left + 20, clientY: r.top + 20 });
      const ev = new TouchEvent('touchstart', { touches: [t], targetTouches: [t], changedTouches: [t], cancelable: true, bubbles: true });
      c.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(prevented).toBe(true);
    // un doigt « fantôme » : posé, jamais signalé levé (cela arrive sur iPhone) ; le trait suivant
    // doit gommer, pas zoomer comme un pincement à deux doigts
    await page.evaluate(() => { const c = document.getElementById('ed-canvas'), r = c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 99, pointerType: 'touch', isPrimary: true, clientX: r.left + 30, clientY: r.top + 30, bubbles: true })); });
    // un trait de gomme au doigt : la découpe change (défaire possible)
    const box = await page.locator('#ed-canvas').boundingBox();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', box.x + box.width * 0.3, box.y + box.height * 0.5);
    for (let i = 1; i <= 10; i++) await touch('touchMove', box.x + box.width * (0.3 + i * 0.04), box.y + box.height * 0.5);
    await touch('touchEnd');
    await expect(page.locator('#ed-undo')).toBeEnabled();
    expect(await page.evaluate(() => String(window.getSelection()))).toBe('');
    await page.locator('#ed-cancel').click();
  });
});

test.describe('Fond de toile conseillé', () => {
  test('la teinte conseillée dépend des couleurs de l’œuvre : contraste, pas de confusion, calme sous les dessins très colorés', async ({ app }) => {
    const r = await app.page.evaluate(() => {
      const mk = (draw) => { const c = document.createElement('canvas'); c.width = 200; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 200); draw(x); return c; };
      const piece = (c) => ({ canvas: c, wcm: 20, hcm: 20, color: [0, 0, 0], colorful: 0.5 });
      const hsl = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; const d = mx - mn; const s = !d ? 0 : l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); let h = !d ? 0 : mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return { h: h * 60, s, l: l * 255 }; };
      const cases = {
        orange: mk((x) => { x.fillStyle = '#e8722a'; x.fillRect(20, 20, 160, 160); }),
        bleu: mk((x) => { x.fillStyle = '#2a5fd0'; x.fillRect(20, 20, 160, 160); }),
        crayon: mk((x) => { x.strokeStyle = '#9a9a9a'; x.lineWidth = 3; for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(20, 20 + i * 14); x.lineTo(180, 30 + i * 14); x.stroke(); } }),
        multi: mk((x) => { ['#e8722a', '#2a5fd0', '#c9322b', '#f6cf1e', '#1f8a5a'].forEach((col, i) => { x.fillStyle = col; x.fillRect(10 + i * 36, 10, 34, 180); }); }),
      };
      const out = {};
      for (const [k, c] of Object.entries(cases)) { const p = AtelierGribouille.pickGround({ pieces: [piece(c)], textures: [] }, 'paysage'); out[k] = Object.assign({ name: p[0], hex: p[1] }, hsl(p[1])); }
      out.nuage = hsl(AtelierGribouille.pickGround({ pieces: [piece(cases.multi)], textures: [] }, 'nuage')[1]);
      return out;
    });
    const hueDist = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return Math.min(d, 360 - d); };
    // un dessin orange : jamais un fond orange, ocre ou rouge (il s'y fondrait)
    expect(r.orange.s < 0.2 || hueDist(r.orange.h, 25) > 50).toBe(true);
    // un dessin bleu : jamais un fond bleu
    expect(r.bleu.s < 0.2 || hueDist(r.bleu.h, 220) > 50).toBe(true);
    // des dessins différents n'ont pas le même fond conseillé
    expect(r.orange.hex).not.toBe(r.bleu.hex);
    // un dessin pâle au crayon : une teinte moyenne, ni blanche ni noire
    expect(r.crayon.l).toBeGreaterThan(60);
    expect(r.crayon.l).toBeLessThan(210);
    // des dessins très colorés : un fond peu saturé
    expect(r.multi.s).toBeLessThanOrEqual(0.5);
    // Nuage : un fond clair
    expect(r.nuage.l).toBeGreaterThanOrEqual(150);
  });
});

test.describe('Cartel sur ordinateur', () => {
  test('le cartel et « Mettre en scène » ne passent jamais sous la barre de densité ni sous la barre d’outils, quelle que soit la largeur', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    // un compteur long (« tout ») et un cartel long
    await page.evaluate(() => { const d = document.getElementById('density'); d.value = d.max; d.dispatchEvent(new Event('change')); });
    await page.evaluate(() => AtelierGribouille.setMode('impression'));
    await page.evaluate(() => { const f = document.getElementById('format'); f.value = 'cadre:21x30'; f.dispatchEvent(new Event('change')); });
    for (const width of [1680, 1440, 1366, 1280, 1150, 900]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(250);
      const r = await page.evaluate(() => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
        const hit = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
        const label = box(document.getElementById('label')), dens = box(document.getElementById('density-bar')), zoom = box(document.querySelector('.zoom')), scene = box(document.getElementById('scene-open'));
        const cta = box(document.querySelector('.order-cta-desk')), stage = box(document.querySelector('.stage'));
        const v = AtelierGribouille.view, cv = document.getElementById('canvas').getBoundingClientRect();
        const artBottom = cv.top + (v.oy + AtelierGribouille.state.comp.H * v.s) / v.dpr;
        return { dens: hit(label, dens), zoom: hit(label, zoom), scene: hit(label, scene), sceneDens: hit(scene, dens), sceneZoom: hit(scene, zoom), text: document.getElementById('label-meta').textContent.length,
          under: label.t - artBottom, centred: Math.abs((label.l + label.r) / 2 - (cv.left + cv.right) / 2),
          ctaLabel: hit(cta, label), ctaZoom: hit(cta, zoom), ctaScene: hit(cta, scene), ctaDens: hit(cta, dens), ctaLow: cta.t > (stage.t + stage.b) / 2 && cta.b <= stage.b };
      });
      // le cartel, petit, juste sous l'œuvre et centré
      expect(r.under, `cartel sous l'œuvre à ${width} px`).toBeGreaterThan(2);
      expect(r.under, `cartel collé à l'œuvre à ${width} px`).toBeLessThan(20);
      expect(r.centred, `cartel centré à ${width} px`).toBeLessThan(2);
      // « Commander » est en bas de l'œuvre (au-dessus de la barre de zoom), sans rien recouvrir
      expect(r.ctaLow, `« Commander » en bas à ${width} px`).toBe(true);
      expect(r.ctaLabel, `« Commander » sur le cartel à ${width} px`).toBe(false);
      expect(r.ctaZoom, `« Commander » sur la barre de zoom à ${width} px`).toBe(false);
      expect(r.ctaScene, `« Commander » sur « Mettre en scène » à ${width} px`).toBe(false);
      expect(r.ctaDens, `« Commander » sur la densité à ${width} px`).toBe(false);
      expect(r.text).toBeGreaterThan(10);
      expect(r.dens, `cartel sur la densité à ${width} px`).toBe(false);
      expect(r.zoom, `cartel sur la barre d'outils à ${width} px`).toBe(false);
      // ni le bouton « Mettre en scène » : sur la ligne du curseur, ou au-dessus quand la place manque
      expect(r.scene, `cartel sur « Mettre en scène » à ${width} px`).toBe(false);
      expect(r.sceneDens, `« Mettre en scène » sur la densité à ${width} px`).toBe(false);
      if (width >= 1100) expect(r.sceneZoom, `« Mettre en scène » sur la barre d'outils à ${width} px`).toBe(false);
    }
  });
});

test.describe('Couleur du fond', () => {
  test('le nuancier est sous « Nouvelles propositions » et « Figer cette œuvre » (ordinateur) ; une teinte s’applique tout de suite ; sans objet en Galerie', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await expect(page.locator('#ground')).toBeVisible();
    // sous « Nouvelles propositions » puis « Figer cette œuvre » (et son message)
    expect(await page.evaluate(() => { const g = document.getElementById('ground'); const gen = document.getElementById('generate'); return gen.nextElementSibling === document.getElementById('save-comp') && document.getElementById('freeze-status').nextElementSibling.contains(g); })).toBe(true);
    const hex = await page.evaluate(() => [...document.querySelectorAll('#ground button')].filter((b) => !b.hidden).map((b) => b.dataset.hex).find((h) => h && h !== 'auto' && h !== AtelierGribouille.state.comp.ground));
    await page.locator(`#ground button[data-hex="${hex}"]`).click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.ground)).toBe(hex);
    await expect(page.locator(`#ground button[data-hex="${hex}"]`)).toHaveClass(/on/);
    await expect(page.locator('#ground-name')).not.toHaveText('');
    // en collage, pas de Galerie ; en tableau imprimé, la Galerie (fond blanc fixe) : le même nuancier règle la couleur du trait
    expect(await page.evaluate(() => AtelierGribouille.state.proposals.some((p) => p.style.id === 'galerie'))).toBe(false);
    await page.evaluate(() => { AtelierGribouille.setMode('impression'); AtelierGribouille.state.pinned = null; AtelierGribouille.regenerate(); });
    await app.select('galerie');
    await expect(page.locator('#ground-label')).toHaveText('Couleur du trait');
    await expect(page.locator('#ground-name')).toContainText('noir');
    await expect(page.locator('#ground button[data-hex="auto"]')).toHaveClass(/on/);
    // la teinte la plus sombre du nuancier, pour un trait bien visible
    const ink = await page.evaluate(() => { const lum = (h) => parseInt(h.slice(1, 3), 16) * 0.3 + parseInt(h.slice(3, 5), 16) * 0.59 + parseInt(h.slice(5, 7), 16) * 0.11; return [...document.querySelectorAll('#ground button')].filter((b) => !b.hidden).map((b) => b.dataset.hex).filter((h) => h && h !== 'auto' && h !== '#ffffff').sort((a, b) => lum(a) - lum(b))[0]; });
    await page.locator(`#ground button[data-hex="${ink}"]`).click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.frameColor)).toBe(ink);
    expect(await page.evaluate(() => AtelierGribouille.state.comp.ground)).not.toBe(ink); // le fond, lui, n'a pas changé
    await expect(page.locator(`#ground button[data-hex="${ink}"]`)).toHaveClass(/on/);
    // le trait est bien peint dans cette couleur
    // (rendu à 50 px par cm : le trait de 0,8 mm fait 4 px ; on lit une bande de pixels autour du bord gauche de la première case)
    const painted = await page.evaluate((ink) => { const c = document.createElement('canvas'); const comp = AtelierGribouille.state.comp; const k = 50; c.width = Math.ceil(comp.W * k); c.height = Math.ceil(comp.H * k); const x = c.getContext('2d'); Compose.renderBg(x, comp, k); const f = comp.frames[0]; const x0 = Math.round(f.x * k), y0 = Math.round((f.y + f.h / 2) * k); const d = x.getImageData(x0 - 6, y0, 13, 1).data; const px = []; for (let i = 0; i < 13; i++) px.push('#' + [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')); return px; }, ink);
    expect(painted).toContain(ink.toLowerCase()); // le trait (autour du bord de la case) a la couleur choisie
    // ni « toile nue » ni « blanc » pour un trait ; un autre style rend le nuancier au fond
    expect(await page.evaluate(() => [...document.querySelectorAll('#ground button')].filter((b) => !b.hidden).map((b) => b.dataset.hex)).then((l) => l.includes('') || l.includes('#ffffff'))).toBe(false);
    await app.select('nuage');
    await expect(page.locator('#ground-label')).toHaveText('Couleur du fond');
    await expect(page.locator(`#ground button[data-hex="${hex}"]`)).toHaveClass(/on/);
  });

  test('la pastille de la barre d’outils ouvre la palette ; une teinte s’applique tout de suite, les deux nuanciers restent d’accord', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    await expect(page.locator('#ground-open')).toBeVisible();
    await expect(page.locator('#ground-pop')).toBeHidden();
    // la pastille montre la couleur peinte sur l'œuvre affichée
    const dot0 = await page.evaluate(() => ({ dot: getComputedStyle(document.getElementById('ground-open')).getPropertyValue('--dot').trim().toLowerCase(), ground: String(AtelierGribouille.state.comp.ground || '#f4f2ec').toLowerCase() }));
    expect(dot0.dot).toBe(dot0.ground);
    await page.locator('#ground-open').click();
    await expect(page.locator('#ground-pop')).toBeVisible();
    const hex = await page.evaluate(() => [...document.querySelectorAll('#ground-quick button')].filter((b) => !b.hidden).map((b) => b.dataset.hex).find((h) => h && h !== 'auto' && h !== AtelierGribouille.state.comp.ground));
    await page.locator(`#ground-quick button[data-hex="${hex}"]`).click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.ground)).toBe(hex);
    await expect(page.locator(`#ground-quick button[data-hex="${hex}"]`)).toHaveClass(/on/);
    await expect(page.locator(`#ground button[data-hex="${hex}"]`)).toHaveClass(/on/);
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('ground-open')).getPropertyValue('--dot').trim().toLowerCase())).toBe(hex.toLowerCase());
    // la palette reste ouverte pour essayer d'autres teintes ; Échap la ferme
    await expect(page.locator('#ground-pop')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#ground-pop')).toBeHidden();
    // en Galerie (tableau imprimé) : la pastille montre le trait, la palette le règle
    await page.evaluate(() => { AtelierGribouille.setMode('impression'); AtelierGribouille.state.pinned = null; AtelierGribouille.regenerate(); });
    await app.select('galerie');
    await expect(page.locator('#ground-open')).toBeEnabled();
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('ground-open')).getPropertyValue('--dot').trim().toLowerCase())).toBe('#1c1b15');
    await page.locator('#ground-open').click();
    await expect(page.locator('#ground-pop-title')).toHaveText('Couleur du trait');
    const ink = await page.evaluate(() => [...document.querySelectorAll('#ground-quick button')].filter((b) => !b.hidden).map((b) => b.dataset.hex).find((h) => h && h !== 'auto'));
    await page.locator(`#ground-quick button[data-hex="${ink}"]`).click();
    expect(await page.evaluate(() => AtelierGribouille.state.comp.frameColor)).toBe(ink);
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('ground-open')).getPropertyValue('--dot').trim().toLowerCase())).toBe(ink.toLowerCase());
    await page.keyboard.press('Escape');
  });

  test('sur téléphone, la pastille est dans la barre de droite et la palette tient dans l’écran', async ({ app }) => {
    const { page } = app;
    await page.setViewportSize({ width: 390, height: 844 });
    await app.import(['page-cutout.png', 'page-two.png']);
    await page.locator('#sheet-tabs [data-tab="compose-section"]').click(); // Tailles s'ouvre en grand après l'import : Propositions ramène le tiroir à sa hauteur normale
    await page.locator('#ground-open').click();
    await expect(page.locator('#ground-pop')).toBeVisible();
    const r = await page.evaluate(() => { const b = document.getElementById('ground-pop').getBoundingClientRect(); return { l: b.left, r: b.right, w: innerWidth }; });
    expect(r.l).toBeGreaterThanOrEqual(0);
    expect(r.r).toBeLessThanOrEqual(r.w);
    await page.mouse.click(20, 400);
    await expect(page.locator('#ground-pop')).toBeHidden();
  });

  test('toute nouvelle création part en couleur automatique ; une œuvre rouverte garde la sienne', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png']);
    const hex = await page.evaluate(() => [...document.querySelectorAll('#ground button')].filter((b) => !b.hidden).map((b) => b.dataset.hex).find((h) => h && h !== 'auto' && h !== AtelierGribouille.state.comp.ground));
    await page.evaluate((h) => document.querySelector(`#ground button[data-hex="${h}"]`).click(), hex);
    expect(await page.evaluate(() => AtelierGribouille.state.ground)).toBe(hex);
    // le brouillon garde la couleur choisie
    const draft = () => page.evaluate(() => new Promise((res) => { const q = indexedDB.open('atelier-gribouille'); q.onsuccess = () => { const g = q.result.transaction('compositions').objectStore('compositions').get('brouillon'); g.onsuccess = () => res(g.result || null); g.onerror = () => res(null); }; q.onerror = () => res(null); }));
    for (let i = 0; i < 60; i++) { const r = await draft(); if (r && r.settings && r.settings.ground === hex) break; await page.waitForTimeout(500); }
    // rechargement : l'œuvre en cours se rouvre avec sa couleur
    await page.reload();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 3 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    expect(await page.evaluate(() => AtelierGribouille.state.ground)).toBe(hex);
    // une nouvelle création : couleur automatique
    await page.goto('index.html?nouveau');
    await page.waitForFunction(() => window.AtelierGribouille);
    expect(await page.evaluate(() => AtelierGribouille.state.ground)).toBe('auto');
    await app.import(['page-texture.png']);
    expect(await page.evaluate(() => AtelierGribouille.state.ground)).toBe('auto');
    await expect(page.locator('#ground button[data-hex="auto"]')).toHaveClass(/on/);
  });

  test('sur téléphone, à l’arrivée et après « nouvelle œuvre », le tiroir est baissé ; une carte, un onglet ou les dessins le remontent', async ({ browser }) => {
    test.setTimeout(240000);
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await p.goto('index.html');
    await p.waitForFunction(() => window.AtelierGribouille);
    await expect(p.locator('body')).toHaveClass(/stage-full/);
    await expect(p.locator('#mode-pick')).toBeVisible();
    // (la carte Originaux est grisée, « Bientôt disponible » : réactivée ici pour garder le parcours de la toile)
    await p.evaluate(() => { const b = document.querySelector('#mode-pick [data-mode="toile"]'); b.disabled = false; b.removeAttribute('aria-disabled'); });
    // une carte : les boutons d'import prennent sa place au milieu (déposer, photographier), le tiroir reste baissé
    await p.locator('#mode-pick [data-mode="toile"]').click();
    await expect(p.locator('body')).toHaveClass(/stage-full/);
    // téléphone : la carte choisie, le choix d'ajout s'ouvre tout de suite ; fermé sans rien choisir,
    // retour aux deux cartes
    await expect(p.locator('#import-pick')).toBeVisible();
    await expect(p.locator('#pick-photos')).toBeVisible();
    await expect(p.locator('#pick-camera')).toBeVisible();
    await expect(p.locator('#pick-files')).toBeVisible();
    // « Prendre une photo » en premier, mis en avant ; puis Photothèque et Fichiers
    expect(await p.locator('#import-pick .btn').evaluateAll((bs) => bs.map((b) => b.id))).toEqual(['pick-camera', 'pick-photos', 'pick-files']);
    await expect(p.locator('#pick-camera')).toHaveClass(/btn-primary/);
    await expect(p.locator('#pick-photos')).not.toHaveClass(/btn-primary/);
    expect(await p.locator('#drop .btn').evaluateAll((bs) => bs.map((b) => b.id))).toEqual(['camera-open', 'import-photos', 'import-files']);
    await p.locator('#import-pick [data-close]').click();
    await expect(p.locator('#import-pick')).toBeHidden();
    await expect(p.locator('#mode-pick')).toBeVisible();
    await expect(p.locator('#empty-import')).toBeHidden();
    await p.locator('#mode-pick [data-mode="toile"]').click();
    await expect(p.locator('#import-pick')).toBeVisible();
    // « Fichiers » : le sélecteur de fichiers, limité aux PDF — une image acceptée (même par son extension)
    // et iOS affiche son menu « Photothèque / Prendre une photo / Choisir les fichiers » au lieu d'ouvrir Fichiers
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#pick-files').click()]);
    expect(chooser.isMultiple()).toBe(true);
    expect(await chooser.element().getAttribute('accept')).toContain('application/pdf');
    expect(await chooser.element().getAttribute('accept')).not.toMatch(/image|jpe?g|png|hei[cf]|webp/);
    await expect(p.locator('#import-pick')).toBeHidden();
    // le sélecteur ouvert : les deux cartes reviennent derrière lui (refermé sans rien choisir, le menu
    // d'iOS ne le signale pas toujours : on est déjà revenu au choix)
    await expect(p.locator('#mode-pick')).toBeVisible();
    await expect(p.locator('#empty-import')).toBeHidden();
    // « Photothèque » : le sélecteur habituel (photos et PDF)
    await p.locator('#mode-pick [data-mode="toile"]').click();
    const [chooser2] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#pick-photos').click()]);
    expect(await chooser2.element().getAttribute('id')).toBe('file');
    await expect(p.locator('#import-pick')).toBeHidden();
    await expect(p.locator('#mode-pick')).toBeVisible();
    // l'écran d'import (après une carte, derrière la fenêtre d'ajout) : un seul bouton, qui rouvre le choix
    await p.locator('#mode-pick [data-mode="toile"]').click();
    await expect(p.locator('#empty-import')).toBeVisible();
    await expect(p.locator('#empty-drop')).toBeHidden();
    await expect(p.locator('#empty-camera')).toBeHidden();
    // « Prendre une photo » : l'appareil photo de l'atelier (le conseil d'abord), pas celui du téléphone
    await p.locator('#pick-camera').click();
    await expect(p.locator('#import-pick')).toBeHidden();
    await expect(p.locator('#camera-advice')).toBeVisible();
    await p.locator('#camera-advice [data-close]').click(); // (le conseil se ferme sans ouvrir l'appareil)
    await expect(p.locator('#camera-advice')).toBeHidden();
    // les premiers dessins : le tiroir se ferme entièrement, l'œuvre prend l'écran ; l'onglet Tailles
    // (une toile : les tailles des feuilles à vérifier) est prêt pour quand on le remonte
    await p.setInputFiles('#file', [fixture('page-cutout.png')]);
    await p.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(p.locator('body')).toHaveClass(/stage-full/);
    await expect(p.locator('#stage-generate')).toBeVisible();
    expect(await p.evaluate(() => document.querySelector('.panel').dataset.tab)).toBe('sizes-section');
    // « Mettre en scène » comme sur ordinateur, en plus petit, en haut à gauche sous la barre d'outils :
    // il mène à l'onglet Tailles, où vit la mise en scène
    await expect(p.locator('#scene-open')).toBeVisible();
    const sc = await p.locator('#scene-open').boundingBox(), tb = await p.locator('#toolbar').boundingBox();
    expect(sc.x).toBeLessThan(20);
    expect(sc.y).toBeGreaterThanOrEqual(tb.y + tb.height - 1);
    expect(sc.height).toBeLessThan(tb.height);
    await p.locator('#scene-open').click();
    await expect(p.locator('body')).not.toHaveClass(/stage-full/);
    await expect(p.locator('#sizes-section')).toBeVisible();
    await expect(p.locator('#scene-box')).toBeVisible();
    await expect(p.locator('#scene-open')).toBeHidden(); // (tiroir agrandi : l'œuvre est cachée, le bouton aussi)
    await p.locator('#zoom-full').click();
    await expect(p.locator('body')).toHaveClass(/stage-full/);
    await p.locator('#sheet-tabs [data-tab="sizes-section"]').click();
    await expect(p.locator('body')).not.toHaveClass(/stage-full/);
    // « nouvelle œuvre » : le tiroir redescend
    await p.evaluate(() => { window.confirm = () => true; });
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    await p.locator('#new-work').click();
    await expect(p.locator('body')).toHaveClass(/stage-full/);
    await expect(p.locator('#empty')).toBeVisible();
    // un onglet le remonte
    await p.locator('#sheet-tabs [data-tab="import-section"]').click();
    await expect(p.locator('body')).not.toHaveClass(/stage-full/);
    await ctx.close();
  });

  test('sur téléphone sans œuvre : ni barre d’outils ni zoom, l’accueil vide est centré ; les barres viennent avec l’œuvre', async ({ app }) => {
    const { page } = app;
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('#empty')).toBeVisible();
    await expect(page.locator('#toolbar')).toBeHidden();
    await expect(page.locator('#zoom-bar')).toBeHidden();
    const c = await page.evaluate(() => { const e = document.querySelector('#empty > div').getBoundingClientRect(); const s = document.getElementById('empty').getBoundingClientRect(); return { dx: Math.abs((e.left + e.right) / 2 - (s.left + s.right) / 2), w: innerWidth }; });
    expect(c.dx).toBeLessThan(4);
    await app.import(['page-cutout.png', 'page-two.png']);
    await expect(page.locator('#zoom-bar')).toBeVisible();
    await expect(page.locator('#toolbar')).toBeVisible();
  });
});

test.describe('Fond de toile sur une œuvre retouchée', () => {
  test('changer la couleur du fond garde les dessins où on les a mis ; Défaire rend l’ancien fond', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await app.select('tournesol');
    // une pièce déplacée à la main
    const pt = await page.evaluate(() => { const A = AtelierGribouille, v = A.view, L = A.state.comp.items[0]; const r = document.getElementById('canvas').getBoundingClientRect(); return { x: r.left + (L.x * v.s + v.ox) / v.dpr, y: r.top + (L.y * v.s + v.oy) / v.dpr }; });
    await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await page.mouse.move(pt.x + 60, pt.y + 30, { steps: 6 }); await page.mouse.up();
    const before = await page.evaluate(() => { const c = AtelierGribouille.state.comp; return { ground: c.ground, items: c.items.map((L) => [L.x, L.y, L.rot]) }; });
    // une autre couleur de fond
    await page.evaluate(() => { const b = [...document.querySelectorAll('#ground button')].find((x) => !x.hidden && x.dataset.hex && x.dataset.hex !== 'auto' && x.dataset.hex !== AtelierGribouille.state.comp.ground); b.click(); });
    const after = await page.evaluate(() => { const c = AtelierGribouille.state.comp; return { style: c.style, ground: c.ground, items: c.items.map((L) => [L.x, L.y, L.rot]) }; });
    expect(after.style).toBe('tournesol');
    expect(after.ground).not.toBe(before.ground);
    expect(after.items).toEqual(before.items);
    await page.evaluate(() => AtelierGribouille.undo());
    expect(await page.evaluate(() => AtelierGribouille.state.comp.ground)).toBe(before.ground);
  });

  test('sur une œuvre rouverte (brouillon), changer la couleur du fond s’applique, la mise en place reste', async ({ app }) => {
    const { page } = app;
    await app.import(['page-cutout.png', 'page-two.png', 'page-texture.png']);
    await app.select('tournesol');
    const draft = () => page.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('atelier-gribouille');
      q.onsuccess = () => { const g = q.result.transaction('compositions').objectStore('compositions').get('brouillon'); g.onsuccess = () => res(g.result || null); g.onerror = () => res(null); };
      q.onerror = () => res(null);
    }));
    for (let i = 0; i < 60; i++) { const r = await draft(); if (r && r.drawings.length === 4 && r.comp && r.comp.style === 'tournesol') break; await page.waitForTimeout(500); }
    // nouvelle visite : « Reprendre l'œuvre en cours » la rouvre, composition épinglée telle quelle
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.locator('#resume-yes').click();
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.drawings.length === 4 && AtelierGribouille.state.comp && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await page.waitForTimeout(500);
    const before = await page.evaluate(() => { const c = AtelierGribouille.state.comp; return { style: c.style, ground: c.ground, pinned: AtelierGribouille.state.pinned === c, items: c.items.map((L) => [L.x, L.y, L.rot]) }; });
    expect(before.pinned).toBe(true);
    await page.evaluate(() => { const b = [...document.querySelectorAll('#ground button')].find((x) => !x.hidden && x.dataset.hex && x.dataset.hex !== 'auto' && x.dataset.hex !== AtelierGribouille.state.comp.ground); b.click(); });
    const after = await page.evaluate(() => { const c = AtelierGribouille.state.comp; return { style: c.style, ground: c.ground, items: c.items.map((L) => [L.x, L.y, L.rot]) }; });
    expect(after.style).toBe(before.style);
    expect(after.ground).not.toBe(before.ground);
    expect(after.ground).toBe(await page.evaluate(() => AtelierGribouille.state.ground));
    expect(after.items).toEqual(before.items);
  });
});

test.describe('Pièces de la mise en scène', () => {
  test('plus de pièce « Posé au sol » : une ancienne salle à manger mémorisée devient la chambre d’enfant', async ({ app }) => {
    const { page } = app;
    await page.addInitScript(() => { try { localStorage.setItem('atelier.piece', 'salle'); } catch (e) { /* */ } });
    await page.goto('index.html?mode=impression');
    await page.waitForFunction(() => window.AtelierGribouille && window.Compose);
    await app.import(['page-cutout.png']);
    await page.locator('#scene-open').click();
    await expect(page.locator('#scene-modal')).toBeVisible();
    await page.evaluate(() => { const f = document.getElementById('scene-format'); f.value = 'cadre:50x70'; f.dispatchEvent(new Event('change')); });
    expect(await page.locator('#scene-room button').evaluateAll((bs) => bs.map((b) => b.dataset.room))).toEqual(['salon', 'chambre', 'hall']);
    await expect(page.locator('#scene-room [data-room="chambre"]')).toHaveClass(/on/);
    await page.keyboard.press('Escape');
  });
});

test.describe('Mettre en scène', () => {
  // l'œuvre accrochée dans le salon : toile pour un collage, tableau encadré pour une impression,
  // toujours à la même échelle que la pièce (3,9 px de la photo par centimètre)
  for (const mode of ['toile', 'impression']) {
    test(`${mode} : l’œuvre est dessinée dans le salon, à sa taille réelle`, async ({ page }) => {
      test.setTimeout(180000);
      const { fixture } = require('./helpers');
      await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
      await page.goto(`index.html?mode=${mode}`);
      await page.waitForFunction(() => window.AtelierGribouille);
      await page.setInputFiles('#file', [fixture('page-cutout.png')]);
      await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
      // sur ordinateur, la mise en scène s'ouvre dans une fenêtre, depuis la zone d'édition
      await expect(page.locator('#scene-box')).toBeHidden();
      await page.locator('#scene-open').click();
      await expect(page.locator('#scene-modal')).toBeVisible();
      await expect(page.locator('#scene-modal #scene-canvas')).toBeVisible();
      const { W, H } = await page.evaluate(() => AtelierGribouille.state.comp);
      const fmt = (v) => (Math.round(v * 10) / 10).toLocaleString('fr');
      // le salon et l'œuvre sont bien peints (pas un canevas vide) ; les photos se chargent en différé
      await expect.poll(() => page.locator('#scene-canvas').evaluate((c) => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0; for (let i = 3; i < d.length; i += 400) if (d[i] > 0) n++;
        return n / (d.length / 400);
      }), { timeout: 30000 }).toBeGreaterThan(0.99);
      if (mode === 'impression') {
        // (pas de phrase descriptive sous le nuancier du cadre)
        await expect(page.locator('#scene-info')).toHaveCount(0);
        // la pièce en premier ; la taille d'impression sous le choix de la taille ; un titre au-dessus du passe-partout
        expect(await page.evaluate(() => [...document.querySelectorAll('.scene-controls > *')].map((el) => el.id || el.className).slice(0, 7))).toEqual(['scene-room', 'scene-finish-field', 'field scene-size', 'scene-size-info', 'scene-margin-field', 'scene-mat-field', 'field scene-size']);
        await expect(page.locator('#scene-size-info')).toHaveText(`Impression de ${fmt(W)} × ${fmt(H)} cm, à la taille du cadre.`);
        expect((await page.locator('#scene-mat-field').textContent()).trim().startsWith('Passe-partout')).toBe(true);
        // le cadre se choisit aussi à la main (mémorisé) ; « Auto » revient au cadre assorti
        await expect(page.locator('#scene-frame-pick [data-frame="auto"]')).toHaveClass(/on/);
        expect(await page.locator('#scene-frame-pick button.picked').count()).toBe(1);
        await page.locator('#scene-frame-pick [data-frame="bois-noir"]').click();
        await expect(page.locator('#scene-frame-pick [data-frame="bois-noir"]')).toHaveClass(/on/);
        expect(await page.locator('#scene-frame-pick button.picked').count()).toBe(0);
        expect(await page.evaluate(() => localStorage.getItem('atelier.cadre'))).toBe('bois-noir');
        await page.locator('#scene-frame-pick [data-frame="auto"]').click();
        await expect(page.locator('#scene-frame-pick [data-frame="auto"]')).toHaveClass(/on/);
        expect(await page.locator('#scene-frame-pick button.picked').count()).toBe(1);
        // avec passe-partout : le même cadre, l'impression prend la taille en dessous (la composition
        // est refaite à cette taille) ; le choix est le même que dans la section Tailles
        await page.locator('#scene-mat [data-mat="1"]').click();
        await expect(page.locator('#scene-mat [data-mat="1"]')).toHaveClass(/on/);
        await expect(page.locator('#print-mat [data-mat="1"]')).toHaveClass(/on/);
        await page.waitForFunction(([w, h]) => { const c = AtelierGribouille.state.comp; return c && c.W < w && c.H < h; }, [W, H], { timeout: 120000 });
        const f = await page.evaluate(() => AtelierGribouille.formatCm());
        expect([f.frameW, f.frameH]).toEqual([W, H]); // le cadre n'a pas changé
        // mémorisé
        await page.reload();
        await page.waitForFunction(() => window.AtelierGribouille);
        expect(await page.evaluate(() => localStorage.getItem('atelier.passe-partout'))).toBe('1');
      } else {
        await expect(page.locator('#scene-mat')).toBeHidden();
        // collage : deux pièces, la chambre d'enfant par défaut et le salon (mémorisé) ; pas d'entrée
        await expect(page.locator('#scene-room [data-room="chambre"]')).toHaveClass(/on/);
        await expect(page.locator('#scene-room [data-room="hall"]')).toBeHidden();
        await page.locator('#scene-room [data-room="salon"]').click();
        await expect(page.locator('#scene-room [data-room="salon"]')).toHaveClass(/on/);
        expect(await page.evaluate(() => localStorage.getItem('atelier.piece'))).toBe('salon');
        // une entrée mémorisée (choisie pour un tableau imprimé) devient la chambre d'enfant pour un collage
        await page.evaluate(() => { localStorage.setItem('atelier.piece', 'hall'); document.querySelector('#scene-room [data-room="salon"]').click(); localStorage.setItem('atelier.piece', 'hall'); });
        await page.locator('#scene-room [data-room="chambre"]').click();
        await expect(page.locator('#scene-room [data-room="chambre"]')).toHaveClass(/on/);
        // sur ordinateur, l'étape Importer se replie une fois les dessins importés
        await expect(page.locator('#import-section')).toHaveClass(/collapsed/);
        // collage : dans la fenêtre, ni taille ni orientation (elles se règlent dans la section Tailles) ; l'image est grande
        await expect(page.locator('#scene-format')).toBeHidden();
        await expect(page.locator('#scene-orient')).toBeHidden();
        expect(await page.locator('#scene-canvas').evaluate((c) => c.clientWidth)).toBeGreaterThan(600);
        // la mise en scène se télécharge en JPEG, 2000 × 1500 px
        const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#scene-save').click()]);
        expect(dl.suggestedFilename()).toBe('mise-en-scene-atelier-gribouille.jpg');
        const buf = require('fs').readFileSync(await dl.path());
        expect(buf[0]).toBe(0xff); expect(buf[1]).toBe(0xd8);
        const dims = await page.evaluate((b64) => new Promise((res) => { const im = new Image(); im.onload = () => res([im.naturalWidth, im.naturalHeight]); im.src = 'data:image/jpeg;base64,' + b64; }), buf.toString('base64'));
        expect(dims).toEqual([2000, 1500]);
        // « Commander l'œuvre » : la fenêtre se ferme, le choix du produit s'ouvre
        await page.locator('#scene-order').click();
        await expect(page.locator('#scene-modal')).toBeHidden();
        await expect(page.locator('#cart-add')).toBeVisible();
        await page.locator('#cart-add [data-close]').first().click();
        await expect(page.locator('#cart-add')).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#scene-modal')).toBeHidden();
      }
    });
  }
});

test.describe('Barre d’outils sur iPad', () => {
  test('trop étroite pour ses libellés : icônes seules, tous les boutons visibles (Retirer compris) ; libellés sur grand écran', async ({ page }) => {
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.setViewportSize({ width: 1180, height: 820 }); // iPad Air en paysage
    await page.goto('index.html?mode=impression');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', ['page-cutout.png', 'page-two.png'].map(require('./helpers').fixture));
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const fits = () => page.evaluate(() => {
      const t = document.getElementById('toolbar'), r = t.getBoundingClientRect();
      const btns = [...t.querySelectorAll('button')].filter((b) => !b.hidden);
      return { icons: t.classList.contains('icons'), inside: btns.every((b) => { const q = b.getBoundingClientRect(); return q.left >= r.left - 1 && q.right <= r.right + 1; }), del: btns.some((b) => b.dataset.act === 'del'), scroll: t.scrollWidth - t.clientWidth };
    });
    let f = await fits();
    expect(f.inside && f.del && f.scroll === 0).toBe(true);
    // (pas de bouton plein écran sur ordinateur ou tablette : il ne sert que sur téléphone)
    await expect(page.locator('#zoom-full')).toBeHidden();
    await page.setViewportSize({ width: 1024, height: 1366 }); // iPad Pro en portrait
    await page.waitForTimeout(200);
    f = await fits();
    expect(f.inside && f.del && f.scroll === 0).toBe(true);
    await page.setViewportSize({ width: 960, height: 1180 }); // plus étroit (encore la mise en page ordinateur) : icônes seules
    await page.waitForTimeout(200);
    f = await fits();
    expect(f).toEqual({ icons: true, inside: true, del: true, scroll: 0 });
    await page.setViewportSize({ width: 1600, height: 1000 }); // grand écran : les libellés reviennent
    await page.waitForTimeout(200);
    f = await fits();
    expect(f).toEqual({ icons: false, inside: true, del: true, scroll: 0 });
    await expect(page.locator('#toolbar [data-act="del"] span')).toBeVisible();
  });
});

// Une feuille à plusieurs sujets posés sur l'œuvre : une vignette par sujet dans Dessins (la liste compte
// autant de dessins que l'œuvre de découpes) ; un sujet retiré passe seul dans « Non utilisé », et son
// « + » le remet sur l'œuvre
test.describe('Dessins, une vignette par découpe', () => {
  test('un sujet retiré d’une feuille dont d’autres sujets restent sur l’œuvre peut être remis', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?exemple&mode=toile');
    await page.waitForFunction(() => window.AtelierGribouille && AtelierGribouille.state.comp, null, { timeout: 90000 });
    // une feuille dont au moins deux sujets sont posés
    const info = await page.evaluate(() => {
      const A = AtelierGribouille, c = A.state.comp;
      const posed = (d) => [...new Set(c.items.filter((L) => L.piece.drawing === d).map((L) => L.piece.copyOf || L.piece))];
      const i = A.state.drawings.findIndex((d) => posed(d).length >= 2);
      const total = A.state.drawings.reduce((t, d) => t + Math.max(1, posed(d).length), 0);
      return { i, n: posed(A.state.drawings[i]).length, total };
    });
    expect(info.i).toBeGreaterThanOrEqual(0);
    await page.evaluate(() => { const s = document.getElementById('drawings-section'); if (s.classList.contains('collapsed')) s.querySelector('h2').click(); });
    const mine = page.locator(`#drawings .thumb[data-i="${info.i}"], #drawings .thumb[data-di="${info.i}"]`);
    await expect(mine).toHaveCount(info.n);
    await expect(page.locator('#drawings-count')).toHaveText(`(${info.total})`);
    // retirer un des sujets : la feuille reste en Premier plan, le sujet passe dans « Non utilisé »
    await page.evaluate((i) => {
      const A = AtelierGribouille, d = A.state.drawings[i];
      A.state.selected = A.state.comp.items.filter((L) => L.piece.drawing === d).pop();
      A.act('del');
    }, info.i);
    await expect(page.locator(`#drawings .drawings-group.cutout .thumb[data-i="${info.i}"], #drawings .drawings-group.cutout .thumb[data-di="${info.i}"]`)).toHaveCount(info.n - 1);
    const off = page.locator(`#drawings .drawings-group.off .thumb-wrap:has(.thumb[data-di="${info.i}"])`);
    await expect(off).toHaveCount(1);
    await expect(off.locator('.thumb-del')).toHaveCount(0); // (pas de corbeille pour un seul sujet)
    // son « + » le remet : de nouveau une vignette par sujet posé
    await off.locator('.thumb-add').click();
    await expect(page.locator(`#drawings .drawings-group.cutout .thumb[data-i="${info.i}"], #drawings .drawings-group.cutout .thumb[data-di="${info.i}"]`)).toHaveCount(info.n);
    await expect(page.locator('#drawings .drawings-group.off .thumb-wrap')).toHaveCount(await page.locator('#drawings .drawings-group.off .thumb-wrap').count());
    expect(await page.evaluate((i) => { const A = AtelierGribouille, d = A.state.drawings[i]; return new Set(A.state.comp.items.filter((L) => L.piece.drawing === d).map((L) => L.piece.copyOf || L.piece)).size; }, info.i)).toBe(info.n);
    await ctx.close();
  });
});

test.describe('Onglet Dessins (téléphone)', () => {
  test('« Ajouter des dessins » en haut de l’onglet ouvre les trois choix ; les dessins choisis s’ajoutent aux autres', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?mode=impression');
    await page.waitForFunction(() => window.AtelierGribouille);
    await page.setInputFiles('#file', [fixture('page-cutout.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    const before = await page.evaluate(() => AtelierGribouille.state.drawings.length);
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    const add = page.locator('#drawings-add');
    await expect(add).toBeVisible();
    // en haut de l'onglet, avant la phrase et la liste des dessins
    expect(await page.evaluate(() => { const b = document.getElementById('drawings-add'); return !!(b.compareDocumentPosition(document.getElementById('drawings')) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(b.compareDocumentPosition(document.getElementById('drawings-hint')) & Node.DOCUMENT_POSITION_FOLLOWING); })).toBe(true);
    await add.click();
    await expect(page.locator('#import-pick')).toBeVisible();
    for (const id of ['pick-camera', 'pick-photos', 'pick-files']) await expect(page.locator('#' + id)).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#pick-photos').click()]);
    await expect(page.locator('#import-pick')).toBeHidden();
    await chooser.setFiles([fixture('page-two.png')]);
    await page.waitForFunction((n) => AtelierGribouille.state.drawings.length > n && document.getElementById('progress').hidden, before, { timeout: 120000 });
    await expect(page.locator('#empty-import')).toBeHidden();
    await ctx.close();
  });
});

test.describe('Barre d’outils du haut (téléphone)', () => {
  test('œuvre en grand : la barre prend la largeur, l’icône du compte passe dessous, tous ses boutons visibles (390 et 320 px)', async ({ browser }) => {
    const { fixture } = require('./helpers');
    for (const width of [390, 320]) {
      const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
      await page.goto('index.html?mode=impression');
      await page.waitForFunction(() => window.AtelierGribouille);
      await page.setInputFiles('#file', [fixture('page-cutout.png')]);
      await page.waitForFunction(() => AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
      await expect(page.locator('body')).toHaveClass(/stage-full/);
      const r = await page.evaluate(() => { const a = document.getElementById('acc-head').getBoundingClientRect(), t = document.getElementById('toolbar'), b = t.getBoundingClientRect(); return { left: b.left, right: b.right, bottom: b.bottom, accTop: a.top, scroll: t.scrollWidth - t.clientWidth, w: innerWidth }; });
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(r.w);
      expect(r.bottom).toBeLessThanOrEqual(r.accTop); // (l'icône du compte, sous la barre)
      expect(r.scroll).toBeLessThanOrEqual(1);
      for (const q of ['#tb-save', '#ground-open', '#zoom-in', '#zoom-fit', '#zoom-full', '#zoom-rotate', '#bg-mode']) {
        const ok = await page.locator(q).evaluate((el) => { const b = el.getBoundingClientRect(), t = document.getElementById('toolbar').getBoundingClientRect(); return b.width > 0 && b.left >= t.left - 1 && b.right <= t.right + 1; });
        expect(ok, `${q} à ${width} px`).toBe(true);
      }
      // les outils du dessin ne sont plus dans la barre (ils apparaissent quand on touche un dessin)
      for (const a of ['edit', 'front', 'del']) await expect(page.locator(`#toolbar [data-act="${a}"]`)).toBeHidden();
      // l'œuvre s'arrête au-dessus de « Commander » et de la note « Cliquez pour générer… » : rien n'est posé sur elle
      // (la toile, elle, descend jusqu'au tiroir pour que l'ombre de l'œuvre s'estompe sans être coupée)
      const m = await page.evaluate(() => ({ canvas: (() => { const A = AtelierGribouille, v = A.view; return document.getElementById('canvas').getBoundingClientRect().top + (v.oy + A.state.comp.H * v.s) / v.dpr; })(), cta: document.querySelector('.stage-cta').getBoundingClientRect().top, hint: document.getElementById('gen-hint').hidden ? Infinity : document.getElementById('gen-hint').getBoundingClientRect().top }));
      expect(m.canvas).toBeLessThanOrEqual(m.cta);
      expect(m.canvas).toBeLessThanOrEqual(m.hint);
      await ctx.close();
    }
  });
});

test.describe('Réception des photos (téléphone)', () => {
  test('le sélecteur refermé, les photos pas encore là : « Réception des photos… » jusqu’à leur arrivée ; un toucher referme l’attente', async ({ browser }) => {
    const { fixture } = require('./helpers');
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.addInitScript(() => { window.__pickWait = true; });
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    // la fenêtre d'ajout prévient : l'iPhone prépare d'abord les photos
    await page.locator('#mode-pick [data-mode="impression"]').click();
    await expect(page.locator('#import-pick .resume-note')).toContainText('patientez');
    // Photothèque : le sélecteur s'ouvre ; sur écran tactile, l'attente s'installe derrière lui sans attendre
    // que la page retrouve le focus (Safari ne le rend pas toujours) — elle est là quand il se referme
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#pick-photos').click()]);
    await expect(page.locator('#busy')).toBeVisible();
    await expect(page.locator('#busy-title')).toHaveText('Réception des photos…');
    await expect(page.locator('#busy-step')).toContainText('iCloud');
    await expect(page.locator('#busy-step')).toContainText('Touchez l’écran pour revenir');
    // les photos arrivent : l'attente laisse la place à l'analyse, puis l'œuvre
    await chooser.setFiles([fixture('page-cutout.png')]);
    await page.waitForFunction(() => AtelierGribouille.state.drawings.length >= 1 && AtelierGribouille.state.proposals && document.getElementById('progress').hidden, null, { timeout: 120000 });
    await expect(page.locator('#busy')).toBeHidden();
    // un sélecteur refermé sans rien, sans que le navigateur le signale : un toucher referme l'attente
    await page.locator('#sheet-tabs [data-tab="drawings-section"]').click();
    await page.locator('#drawings-add').click();
    const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#pick-photos').click()]);
    await expect(page.locator('#busy')).toBeVisible();
    await page.locator('#busy').click();
    await expect(page.locator('#busy')).toBeHidden();
    expect(chooser2).toBeTruthy();
    await ctx.close();
  });
});

test.describe('Panier sur téléphone', () => {
  test('ni flou d’arrière-plan ni animation d’ouverture ; la barre d’attente glisse sans redessiner le panier ni créer de calque (Safari le faisait pâlir pendant l’envoi)', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html?panier');
    await expect(page.locator('#cart')).toBeVisible({ timeout: 30000 });
    const st = await page.evaluate(() => ['cart', 'cart-add'].map((id) => { const el = document.getElementById(id), cs = getComputedStyle(el), card = getComputedStyle(el.querySelector('.acc-card')); return [cs.backdropFilter || cs.webkitBackdropFilter || 'none', cs.animationName, card.animationName]; }));
    expect(st).toEqual([['none', 'none', 'none'], ['none', 'none', 'none']]);
    // la barre de progression, quand l'étape n'a pas de compte : le trait glisse par sa position de fond,
    // dessiné dans la barre seule — ni « left » (tout le panier redessiné) ni transform ou will-change (un
    // calque à part : sur iPhone, un voile pâle par-dessus le panier, la barre décalée)
    const moves = await page.evaluate(async () => {
      const w = document.querySelector('#cart .cart-progress'), i = w.querySelector('i');
      w.hidden = false; w.classList.add('waiting');
      const cs = getComputedStyle(i), a = [cs.left, cs.backgroundPositionX];
      await new Promise((r) => setTimeout(r, 400));
      return { left: [a[0], cs.left], pos: [a[1], cs.backgroundPositionX], transform: cs.transform, willChange: cs.willChange, iso: getComputedStyle(w.querySelector('.cart-progress-bar')).isolation };
    });
    expect(moves.left[0]).toBe(moves.left[1]);
    expect(moves.pos[0]).not.toBe(moves.pos[1]);
    expect([moves.transform, moves.willChange, moves.iso]).toEqual(['none', 'auto', 'auto']);
    // comme l'atelier la met pendant l'attente : la barre reste à sa place, mince, sous le message — sans
    // le voile « travail en cours » de l'atelier (classe busy : fond pâle et flou par-dessus le panier)
    const look = await page.evaluate(async () => {
      AtelierGribouille.cartStatus('Panier mis à jour depuis votre compte…', 'busy');
      const w = document.querySelector('#cart .cart-progress'), cs = getComputedStyle(w), r = w.getBoundingClientRect(), st = document.querySelector('#cart .cart-status').getBoundingClientRect();
      return { pos: cs.position, filter: cs.backdropFilter || cs.webkitBackdropFilter || 'none', bg: cs.backgroundColor, h: Math.round(r.height), below: r.top >= st.bottom - 1, busyClass: w.classList.contains('busy') };
    });
    expect(look).toEqual({ pos: 'static', filter: 'none', bg: 'rgba(0, 0, 0, 0)', h: 6, below: true, busyClass: false });
    // animations réduites (réglage de l'iPhone) : le trait ne glisse pas, la barre pulse (pas figée)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('#cart .cart-progress i')).animationName)).toBe('cart-pulse');
    await ctx.close();
  });
});

test.describe('Champs de saisie sur téléphone', () => {
  test('aucun champ sous 16 px (sinon l’iPhone zoome en le touchant), gestion des commandes comprise', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "window.ATELIER_CONFIG = { supabaseUrl: '', supabaseAnonKey: '' };" }));
    await page.goto('index.html');
    await page.waitForFunction(() => window.AtelierGribouille);
    const tooSmall = () => [...document.querySelectorAll('input, select, textarea')]
      .filter((el) => !['range', 'checkbox', 'radio', 'file', 'color', 'hidden'].includes(el.type))
      .map((el) => [el.id || el.name || el.className || el.outerHTML.slice(0, 60), parseFloat(getComputedStyle(el).fontSize)])
      .filter(([, px]) => px < 16);
    const small = await page.evaluate(`(${tooSmall})()`);
    // la page Gestion des commandes : la recherche, et le formulaire d'expédition tel que le détail le construit
    await page.goto('gestion-commandes.html');
    await page.waitForFunction(() => window.GestionCommandes);
    small.push(...await page.evaluate(`(() => {
      const box = document.createElement('div');
      box.innerHTML = '<form class="gd-next"><fieldset class="gd-carrier"><label><input type="radio" name="carrier" value="Colissimo"><span>Colissimo</span></label></fieldset><div class="gd-fields"><label>N° de suivi<input name="tracking"></label></div></form>';
      document.getElementById('gd-body').appendChild(box);
      return (${tooSmall})();
    })()`));
    expect(small).toEqual([]);
    await ctx.close();
  });
});
