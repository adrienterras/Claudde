/* Atelier Gribouille — interface : import des scans, gestion des dessins, édition interactive et export. */
(function () {
  'use strict';

  // Résolution de travail de chaque page importée (plus grand côté), la même sur tous les appareils :
  // la découpe n'est pas tout à fait indifférente à la taille de la page qu'elle reçoit (grain du
  // papier, traits fins, miettes), et une même série de dessins donnait des découpes différentes sur
  // iPhone (pages de 900 à 2000 px) et sur ordinateur ou iPad Pro 13" (1400 à 2800 px). Le budget
  // est celui du téléphone, fixe et prudent (Safari sur iPhone plafonne la mémoire totale des canvas
  // et, au-delà, rend des canvas vides sans rien dire) : 110 Mo pour toutes les pages, chacune
  // gardant environ 1,6 toile pleine en mémoire (page, texture ou découpes), de 900 px quand les
  // dessins sont nombreux à 2000 px. L'impression n'y perd rien : à l'export, chaque dessin est relu
  // en haute définition depuis son fichier (hydrateHD). state.sourceBudget, sans interface, sert aux
  // tests (imports successifs à des résolutions différentes).
  const SOURCE_MIN = 900, SOURCE_CAP = 2000, SOURCE_BUDGET = 110e6;
  function sourceMax(nPages) {
    const perPagePx = 1.6 * 4 * 0.71; // octets par pixel² de grand côté (format ≈ 1/√2)
    const long = Math.sqrt((state.sourceBudget || SOURCE_BUDGET) / (Math.max(1, nPages) * perPagePx));
    return Math.round(Math.max(SOURCE_MIN, Math.min(SOURCE_CAP, long)));
  }
  const $ = (id) => document.getElementById(id);
  // Un bouton qui fait patienter : bloqué (pas de double clic), une petite barre animée en bas, et,
  // si donné, un texte qui dit ce qui se passe ; la fonction rendue le remet comme avant.
  function btnBusy(btn, label) {
    if (!btn) return () => {};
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
  // (définis ici, avant tout : loadCutPrefs les appelle au chargement, bien avant la zone « réglages »)
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  let showAccount = () => {}; // ouvre Mon compte (défini avec les comptes, plus bas)
  // arrivée pour le compte (Mon compte, Mes commandes, connexion, panier, retour de paiement) : l'œuvre en
  // cours est rouverte sans la question « Reprendre ? », qui passerait devant (l'adresse est lue ici,
  // avant que ces paramètres ne s'effacent)
  // la gestion des commandes est sur une page du site (les anciens liens des e-mails y mènent)
  if (/[?&]gestion-commandes\b/.test(location.search)) location.replace('../gestion-commandes.html');
  const ACCOUNT_ARRIVAL = /[?&](compte|commandes|connexion|panier|commande=|recommander=|partage=|commande-oeuvre=|fichier-hd=|mon-fichier-hd=|imprimerie=1)/.test(location.search);
  // recommander une œuvre (depuis Mes commandes) : l'œuvre commandée se rouvre ; ni l'œuvre en cours ni la
  // dernière du compte ne se rouvrent ou ne se proposent à sa place (elles restent dans Mes œuvres)
  const REORDER = /[?&]recommander=/.test(location.search);
  // une œuvre partagée par un lien (?partage=…) : son accueil passe avant tout (voir shareArrival)
  const SHARE_TOKEN = (/[?&]partage=([A-Za-z0-9_-]{16,64})/.exec(location.search) || [])[1] || '';
  // l'équipe, depuis la page Gestion des commandes : ouvrir une œuvre commandée, ou en faire le fichier HD
  const STAFF_TASK = /[?&](commande-oeuvre|fichier-hd)=/.test(location.search);
  // le client, depuis Mes commandes : le fichier HD qu'il a acheté, au format choisi (voir clientHD)
  const CLIENT_HD = /[?&]mon-fichier-hd=/.test(location.search);
  const ARRIVAL_TASK = REORDER || !!SHARE_TOKEN || STAFF_TASK || CLIENT_HD || /[?&]imprimerie=1\b/.test(location.search);
  let genHintSeen = false; // la note « Cliquez pour générer… » a servi pendant cette visite
  const lsSet = (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* ignoré */ } };
  // Échappe toute donnée (nom de fichier, titre, réponse de Claude, ligne de la base) insérée dans du HTML.
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeData = (u) => (typeof u === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u) ? u : '');

  // Capteur d'erreur global : une erreur imprévue (hors des zones déjà protégées) n'est jamais
  // silencieuse. Elle s'affiche en haut de la page, avec son détail à copier pour la signaler.
  (function errorCatcher() {
    const box = $('fatal');
    if (!box) return;
    const seen = new Set();
    let detail = '';
    const show = (what, err) => {
      const msg = (err && err.message) || (typeof err === 'string' ? err : '') || String(err || 'erreur inconnue');
      if (/ResizeObserver loop/.test(msg)) return; // avertissement bénin de certains navigateurs
      const stack = (err && err.stack) || '';
      const key = what + msg;
      if (seen.has(key)) return;
      seen.add(key);
      // (l'adresse sans sa partie « ?… » : un code de connexion n'a pas à figurer dans le rapport)
      detail = `${what} : ${msg}\n${stack}\n\n${navigator.userAgent}\n${location.origin}${location.pathname}`;
      box.querySelector('.fatal-text').textContent = tr`Une erreur inattendue s’est produite (${msg}). L’app peut continuer ; si elle ne répond plus, rechargez la page. Le détail copié m’aide à corriger.`;
      box.hidden = false;
    };
    window.addEventListener('error', (e) => { if (e.message || e.error) show('Erreur', e.error || e.message); });
    window.addEventListener('unhandledrejection', (e) => show(tr('Promesse rejetée'), e.reason));
    $('fatal-close').onclick = () => { box.hidden = true; };
    $('fatal-reload').onclick = () => location.reload();
    $('fatal-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(detail); $('fatal-copy').textContent = tr('Détail copié'); }
      catch (e) { window.prompt(tr('Copiez ce détail :'), detail); }
    };
    window.AtelierErrors = { show, get detail() { return detail; } };
  })();

  // Bibliothèques lourdes chargées à la demande (lire un PDF, en créer un) : 680 Ko de moins à
  // charger et compiler à l'ouverture de la page. (La page publiée sur Claude les embarque déjà.)
  const scripts = new Map();
  function loadScript(src) {
    if (!scripts.has(src)) {
      scripts.set(src, new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = () => resolve();
        el.onerror = () => { scripts.delete(src); el.remove(); reject(new Error(tr`module introuvable (${src})`)); };
        document.head.appendChild(el);
      }));
    }
    return scripts.get(src);
  }
  async function needPdfJs() {
    if (!window.pdfjsLib) await loadScript('vendor/pdf.min.js');
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = window.PDFJS_WORKER_SRC || 'vendor/pdf.worker.min.js';
  }
  const needJsPdf = async () => { if (!window.jspdf) await loadScript('vendor/jspdf.umd.min.js'); };

  // Message affiché dans le panneau (les boîtes de dialogue du navigateur ne sont pas toujours disponibles).
  function notice(text) {
    const el = $('notice');
    el.textContent = text || '';
    el.hidden = !text;
    // ordinateur : l'avis est dans l'étape Importer, repliée à l'arrivée ; elle s'ouvre pour le montrer
    const sec = $('import-section');
    if (text && !mobileQuery.matches && sec && sec._expand) sec._expand();
  }

  const state = {
    drawings: [],   // { id, name, thumb, analysis, role, srcLong, origLong, physCm, sizeCm, sizeMode }
    current: null,  // dessin affiché dans le panneau de détail
    comp: null,
    seed: 1,
    selected: null,
    bgCache: null,
    zoom: { z: 1, px: 0, py: 0 }, // zoom de la vue sur l'œuvre
    seq: 0,
  };

  // Formats de feuille (plus grand côté, en cm)
  const SHEETS = [['A5', 21], ['A4', 29.7], ['A3', 42], ['A2', 59.4]];
  // Tailles de page PDF correspondant à un vrai format physique (plus grand côté, en points)
  // Formats physiques (points PDF) : [petit côté, grand côté]. Un scanner à plat produit des pages
  // à ces dimensions exactes ; un scan de téléphone donne des tailles quelconques.
  const PHYSICAL_PT = [[419.5, 595.3], [595.3, 841.9], [841.9, 1190.6], [1190.6, 1683.8], [612, 792], [612, 1008]];

  // ---------- Import ----------

  const tick = () => new Promise((r) => setTimeout(r, 0));
  const mobileQuery = window.matchMedia('(max-width: 860px)');

  // Carte « travail en cours » au centre de la scène : roue, titre, étape, progression. Les appels
  // s'emboîtent (une réouverture réimporte des dessins) : la carte reste jusqu'au dernier busyOff.
  let busyDepth = 0;
  function busyOn(title) {
    busyDepth++;
    if (title) $('busy-title').textContent = title;
    if (busyDepth === 1) { $('busy-step').textContent = ''; $('busy-fill').style.width = '0%'; $('busy').hidden = false; }
  }
  function busyStep(text, done, total) {
    if (!busyDepth) return;
    if (text !== undefined) $('busy-step').textContent = text;
    if (total) $('busy-fill').style.width = `${Math.round((100 * done) / total)}%`;
  }
  function busyOff() {
    busyDepth = Math.max(0, busyDepth - 1);
    if (!busyDepth) $('busy').hidden = true;
  }

  function setProgress(done, total, label) {
    busyStep(label || `${done} / ${total}`, done, total);
    const p = $('progress');
    // pendant la réouverture d'une composition, la progression s'affiche sous « Mes compositions »
    // seulement : la barre du haut ferait sauter la page
    p.hidden = done >= total || !!state.restoring;
    p.querySelector('div').style.width = `${(100 * done) / Math.max(1, total)}%`;
    p.querySelector('span').textContent = label || `${done} / ${total}`;
    if (state.restoring && label && $('saved-status')) { const el = $('saved-status'); el.textContent = tr`Réouverture : ${label}`; el.hidden = false; }
  }

  async function pagesFromFile(file) {
    const pages = [];
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      // Gros scans (100 Mo et plus) : le fichier est lu en une fois, mais chaque page est rendue
      // à son tour à la résolution de travail, puis libérée, pour que la mémoire reste stable.
      await needPdfJs();
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
      for (let i = 1; i <= pdf.numPages; i++) {
        pages.push({
          name: `${file.name} — p.${i}`,
          source: { file, index: i - 1 },
          render: async (max) => {
            const page = await pdf.getPage(i);
            const vp0 = page.getViewport({ scale: 1 });
            const long = Math.max(vp0.width, vp0.height);
            const vp = page.getViewport({ scale: max / long });
            const c = Extract.makeCanvas(vp.width, vp.height);
            await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
            // pixels réels de la page : ceux de la plus grande image qu'elle contient (un scan est
            // une image posée sur la page) ; une page sans image (vectorielle) n'a pas de limite
            let pxLong = null;
            try {
              const ops = await page.getOperatorList();
              const O = pdfjsLib.OPS;
              for (let k = 0; k < ops.fnArray.length; k++) {
                const fn = ops.fnArray[k], a = ops.argsArray[k];
                let im = null;
                if (fn === O.paintInlineImageXObject) im = a[0];
                else if (fn === O.paintImageXObject) {
                  const id = a[0];
                  if (typeof id === 'string') im = page.objs.has(id) ? page.objs.get(id) : (page.commonObjs.has(id) ? page.commonObjs.get(id) : null);
                }
                if (im && im.width && im.height) pxLong = Math.max(pxLong || 0, im.width, im.height);
              }
            } catch (e) { pxLong = null; }
            page.cleanup();
            // Un PDF de scanner à plat donne la vraie taille de la feuille ;
            // un scan de téléphone donne seulement une taille en pixels.
            const short = Math.min(vp0.width, vp0.height);
            const physical = PHYSICAL_PT.some(([a, b]) => Math.abs(short / a - 1) < 0.012 && Math.abs(long / b - 1) < 0.012);
            return { canvas: c, origLong: long, origShort: short, physCm: physical ? (long / 72) * 2.54 : null, pxLong };
          },
          release: () => pdf.destroy(),
        });
      }
    } else if ((file.type || '').startsWith('image/') || isHeic(file)) {
      pages.push({
        name: file.name,
        source: { file, index: 0 },
        render: async (max) => {
          // une image de plusieurs dizaines de Mo est décodée par le navigateur puis réduite
          // à la résolution de travail ; on ne garde jamais l'image complète en mémoire
          const src = await decodeImage(file);
          const c = Extract.scaleTo(src.img, max);
          const origLong = Math.max(src.w, src.h), origShort = Math.min(src.w, src.h);
          src.close();
          // Un scanner écrit sa résolution (150, 300, 600 dpi) dans le JPEG ou le PNG : elle donne
          // la taille réelle de la feuille. Les valeurs par défaut (72, 96) ne veulent rien dire.
          let dpi = null, jpegQ = null;
          try {
            const head = await file.slice(0, 256 * 1024).arrayBuffer();
            dpi = readDpi(head);
            if (window.Quality) jpegQ = Quality.jpegQuality(head);
          } catch (e) { dpi = null; }
          const physCm = dpi ? (origLong / dpi) * 2.54 : null;
          return { canvas: c, origLong, origShort, physCm: physCm && physCm >= 8 && physCm <= 150 ? physCm : null, physSource: physCm ? `${dpi} dpi` : null, pxLong: origLong, jpegQ };
        },
      });
    }
    return pages;
  }

  // Décode une image en respectant l'orientation EXIF. Les très grandes images passent par un
  // élément <img>, que le navigateur sait décoder sans tout garder en mémoire, sinon par ImageBitmap.
  // Les photos HEIC de l'iPhone arrivent telles quelles (sans conversion par le téléphone, qui
  // faisait patienter le sélecteur de photos) : Safari les décode, de préférence par <img>.
  const isHeic = (f) => /^image\/hei[cf]/i.test(f.type || '') || /\.hei[cf]$/i.test(f.name || '');
  async function decodeImage(file) {
    const viaImg = async () => {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        return { img, w: img.naturalWidth, h: img.naturalHeight, close: () => { img.src = ''; URL.revokeObjectURL(url); } };
      } catch (e) { URL.revokeObjectURL(url); throw e; }
    };
    const viaBitmap = async () => {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { img: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close && bmp.close() };
    };
    const [first, second] = file.size > 12e6 || isHeic(file) ? [viaImg, viaBitmap] : [viaBitmap, viaImg];
    try { return await first(); } catch (e) {
      console.warn('premier décodage impossible, second essai', e);
      return second();
    }
  }

  // Vignette ; en PNG pour les pièces découpées, qui ont un fond transparent.
  function thumbOf(canvas, max, png) {
    const c = Extract.scaleTo(canvas, max || 160);
    const url = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.8);
    Extract.release(c); // (Safari compte la mémoire des canvas jusqu'à leur ramassage)
    return url;
  }

  // Résolution déclarée dans l'en-tête d'une image : JFIF (densité), EXIF (XResolution + unité) ou PNG (pHYs).
  // Renvoie des dpi plausibles pour un scanner, ou null.
  function readDpi(buf) {
    const b = new DataView(buf), n = b.byteLength;
    const plausible = (v) => (v >= 100 && v <= 1200 && Math.abs(v - 96) > 2 ? Math.round(v) : null);
    if (n > 24 && b.getUint32(0) === 0x89504e47) {
      // PNG : chunks ; pHYs = pixels par mètre
      for (let p = 8; p + 12 <= n;) {
        const len = b.getUint32(p), type = String.fromCharCode(b.getUint8(p + 4), b.getUint8(p + 5), b.getUint8(p + 6), b.getUint8(p + 7));
        if (type === 'pHYs' && b.getUint8(p + 16) === 1) return plausible(b.getUint32(p + 8) * 0.0254);
        if (type === 'IDAT' || type === 'IEND') return null;
        p += 12 + len;
      }
      return null;
    }
    if (n > 4 && b.getUint16(0) === 0xffd8) {
      let jfif = null;
      for (let p = 2; p + 4 <= n;) {
        if (b.getUint8(p) !== 0xff) break;
        const marker = b.getUint8(p + 1), len = b.getUint16(p + 2);
        if (marker === 0xda) break; // début des données
        if (marker === 0xe0 && p + 16 <= n && b.getUint32(p + 4) === 0x4a464946) {
          const units = b.getUint8(p + 11), x = b.getUint16(p + 12);
          if (units === 1) jfif = plausible(x); else if (units === 2) jfif = plausible(x * 2.54);
        }
        if (marker === 0xe1 && p + 14 <= n && b.getUint32(p + 4) === 0x45786966) {
          // EXIF : TIFF à p+10 ; XResolution (0x011a, RATIONAL) et ResolutionUnit (0x0128 : 2 = pouce, 3 = cm)
          const t = p + 10, le = b.getUint16(t) === 0x4949;
          const u16 = (o) => b.getUint16(o, le), u32 = (o) => b.getUint32(o, le);
          const ifd = t + u32(t + 4);
          if (ifd + 2 <= n) {
            const cnt = u16(ifd);
            let xres = null, unit = 2;
            for (let i = 0; i < cnt && ifd + 2 + i * 12 + 12 <= n; i++) {
              const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2);
              if (tag === 0x011a && type === 5) { const off = t + u32(e + 8); if (off + 8 <= n) { const den = u32(off + 4); xres = den ? u32(off) / den : null; } }
              if (tag === 0x0128) unit = u16(e + 8);
            }
            if (xres) { const v = plausible(unit === 3 ? xres * 2.54 : xres); if (v) return v; }
          }
        }
        p += 2 + len;
      }
      return jfif;
    }
    return null;
  }

  /*
   * Les métadonnées d'une image importée ne sont jamais enregistrées (ni sur l'appareil, ni dans le
   * compte) : une photo de téléphone porte souvent la position GPS (le domicile), la date, le modèle
   * et le numéro de l'appareil. Les pixels ne sont pas touchés (aucune recompression) :
   * - JPEG : segments APP1 (EXIF, XMP), APP13 (IPTC), APP3 à APP13, APP15 et commentaires retirés ;
   *   gardés : JFIF, profil de couleur (APP2), Adobe (APP14), et un EXIF minimal refait avec les
   *   seules orientation et résolution, dont l'atelier a besoin (sens de la photo, taille réelle) ;
   * - PNG : textes (tEXt, zTXt, iTXt), date (tIME) et EXIF (eXIf) retirés ;
   * - WebP : blocs EXIF et XMP retirés.
   * Un fichier illisible est rendu tel quel (le décodeur de l'atelier l'a déjà accepté).
   */
  function stripMetadata(buf) {
    try {
      const b = new DataView(buf), n = b.byteLength, u8 = new Uint8Array(buf);
      if (n > 4 && b.getUint16(0) === 0xffd8) {
        const parts = [u8.subarray(0, 2)];
        let keep = null; // { orient, xres:[num,den], yres:[num,den], unit }
        let p = 2;
        for (; p + 4 <= n;) {
          if (b.getUint8(p) !== 0xff) return buf;
          const marker = b.getUint8(p + 1);
          if (marker === 0xff) { p++; continue; } // (octet de remplissage)
          if (marker === 0xda) break; // début des données d'image : la suite est gardée telle quelle
          const len = b.getUint16(p + 2), end = p + 2 + len;
          if (end > n) return buf;
          if (marker === 0xe1 && !keep && p + 14 <= n && b.getUint32(p + 4) === 0x45786966) keep = exifEssentials(b, p + 10, end);
          const drop = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee);
          if (!drop) parts.push(u8.subarray(p, end));
          p = end;
        }
        if (p >= n) return buf;
        const exif = keep ? minimalExif(keep) : null;
        if (exif) parts.splice(parts.length > 1 && b.getUint8(3) === 0xe0 ? 2 : 1, 0, exif); // (après JFIF, s'il y en a un)
        parts.push(u8.subarray(p));
        return concatBytes(parts);
      }
      if (n > 24 && b.getUint32(0) === 0x89504e47) {
        const parts = [u8.subarray(0, 8)];
        for (let p = 8; p + 12 <= n;) {
          const len = b.getUint32(p), end = p + 12 + len;
          if (end > n) return buf;
          const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
          if (!/^(tEXt|zTXt|iTXt|tIME|eXIf)$/.test(type)) parts.push(u8.subarray(p, end));
          p = end;
          if (type === 'IEND') break;
        }
        return concatBytes(parts);
      }
      if (n > 20 && b.getUint32(0) === 0x52494646 && b.getUint32(8) === 0x57454250) { // RIFF … WEBP
        const parts = [];
        for (let p = 12; p + 8 <= n;) {
          const type = String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3]);
          const len = b.getUint32(p + 4, true), end = Math.min(n, p + 8 + len + (len & 1));
          if (type === 'VP8X') { const c = u8.slice(p, end); c[8] &= ~0x0c; parts.push(c); } // (drapeaux EXIF et XMP effacés)
          else if (type !== 'EXIF' && type !== 'XMP ') parts.push(u8.subarray(p, end));
          p = end;
        }
        const body = concatBytes(parts), out = new Uint8Array(12 + body.byteLength);
        out.set(u8.subarray(0, 12));
        out.set(new Uint8Array(body), 12);
        new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
        return out.buffer;
      }
    } catch (e) { console.warn('métadonnées non retirées', e); }
    return buf;
  }
  function concatBytes(parts) {
    const out = new Uint8Array(parts.reduce((s, x) => s + x.byteLength, 0));
    let o = 0;
    parts.forEach((x) => { out.set(x, o); o += x.byteLength; });
    return out.buffer;
  }
  // orientation et résolution d'un EXIF (TIFF à t), rien d'autre
  function exifEssentials(b, t, end) {
    const le = b.getUint16(t) === 0x4949;
    const u16 = (o) => b.getUint16(o, le), u32 = (o) => b.getUint32(o, le);
    const ifd = t + u32(t + 4);
    if (ifd + 2 > end) return null;
    const out = {};
    const rational = (e) => { const off = t + u32(e + 8); return off + 8 <= end ? [u32(off), u32(off + 4)] : null; };
    for (let i = 0, cnt = u16(ifd); i < cnt && ifd + 2 + i * 12 + 12 <= end; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2);
      if (tag === 0x0112 && type === 3) out.orient = u16(e + 8);
      if (tag === 0x011a && type === 5) out.xres = rational(e);
      if (tag === 0x011b && type === 5) out.yres = rational(e);
      if (tag === 0x0128 && type === 3) out.unit = u16(e + 8);
    }
    return Object.keys(out).length ? out : null;
  }
  // un segment APP1 « Exif » neuf : TIFF petit-boutiste, un seul répertoire, ces seules valeurs
  function minimalExif(k) {
    const entries = [];
    if (k.orient >= 1 && k.orient <= 8) entries.push([0x0112, 3, k.orient]);
    if (k.xres && k.xres[1]) entries.push([0x011a, 5, k.xres]);
    if (k.yres && k.yres[1]) entries.push([0x011b, 5, k.yres]);
    if (k.unit === 2 || k.unit === 3) entries.push([0x0128, 3, k.unit]);
    if (!entries.length) return null;
    const ifdSize = 2 + entries.length * 12 + 4, rats = entries.filter((x) => x[1] === 5).length;
    const tiffLen = 8 + ifdSize + rats * 8, segLen = 2 + 6 + tiffLen;
    const out = new Uint8Array(2 + segLen), v = new DataView(out.buffer);
    v.setUint16(0, 0xffe1); v.setUint16(2, segLen);
    out.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); // « Exif\0\0 »
    const t = 10;
    out.set([0x49, 0x49, 0x2a, 0x00], t); v.setUint32(t + 4, 8, true);
    v.setUint16(t + 8, entries.length, true);
    let data = 8 + ifdSize;
    entries.forEach(([tag, type, val], i) => {
      const e = t + 10 + i * 12;
      v.setUint16(e, tag, true); v.setUint16(e + 2, type, true); v.setUint32(e + 4, 1, true);
      if (type === 3) v.setUint16(e + 8, val, true);
      else { v.setUint32(e + 8, data, true); v.setUint32(t + data, val[0], true); v.setUint32(t + data + 4, val[1], true); data += 8; }
    });
    v.setUint32(t + 10 + entries.length * 12, 0, true); // (pas d'autre répertoire)
    return out;
  }

  // Empreinte d'un fichier (taille + début du contenu) : reconnaît un fichier déjà importé, même
  // renommé (copie « … 2.JPG » faite par le téléphone ou l'ordinateur).
  async function fileKey(f) {
    try {
      const head = await f.slice(0, 512 * 1024).arrayBuffer();
      const h = await crypto.subtle.digest('SHA-1', head);
      return `${f.size}:${Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    } catch (e) { return `${f.size}:${f.name}`; }
  }

  /*
   * opts : { quiet, sample, longs } — longs[i] : résolution de travail (grand côté) imposée au
   * fichier i ; la réouverture d'une œuvre relit chaque dessin à la résolution qu'il avait, pour
   * retrouver exactement la même page (et donc replacer les retouches de découpe au bon endroit).
   */
  async function importFiles(files, sizes, opts) {
    // (l'exemple ouvert : on n'y ajoute pas ses dessins ; « Commencer une nouvelle œuvre » d'abord)
    if (onlySamples() && !state.restoring && !(opts && opts.sample)) { notice(tr('Pour importer vos dessins, commencez une nouvelle œuvre : l’exemple sert seulement à découvrir l’atelier.')); return; }
    busyOn(state.restoring ? '' : tr('Analyse des dessins…'));
    try { return await importFilesInner(files, sizes, opts); } finally { busyOff(); }
  }
  async function importFilesInner(files, sizes, opts) {
    let pages = [];
    const replacing = !!(opts && opts.replace); // (« importer une meilleure version » : voir replaceDrawing)
    if (!state.restoring && !(opts && opts.sample)) window.Atelier.track(replacing ? 'Remplacement' : 'Import', { fichiers: Math.min(files.length, 50) });
    // l'œuvre affichée retouchée à la main (ou rouverte) : elle reste telle quelle, les nouveaux
    // dessins y sont ajoutés (voir plus bas) ; sinon les propositions sont refaites avec eux
    const keep = !replacing && !state.restoring && !(opts && opts.sample) && state.comp && !onlySamples() && (state.comp.touched || state.pinned === state.comp) ? state.comp : null;
    const had = new Set(state.drawings);
    if (!replacing && !keep) { state.sceneLayout = null; state.pinned = null; }
    if (!state.drawings.length && !state.restoring) state.formatManual = false; // nouvelle œuvre : la toile est de nouveau conseillée (une œuvre rouverte garde la sienne si elle avait été choisie)
    if (!state.drawings.length && !state.restoring) setGround(undefined); // et la couleur du fond, automatique
    notice('');
    setProgress(0, 1, tr('Lecture des fichiers…'));
    // un fichier déjà dans l'atelier peut être ajouté de nouveau : nouvelle analyse, nouvelle découpe
    // (ses deux exemplaires gardent chacun leurs découpes : elles sont rangées sous une clé à elles)
    for (let fi = 0; fi < files.length; fi++) {
      const f = files[fi];
      try {
        const key = await fileKey(f);
        const ps = await pagesFromFile(f);
        ps.forEach((pg) => { pg.fileIndex = fi; pg.fileKey = key; });
        pages = pages.concat(ps);
      } catch (e) {
        console.error(e);
        notice(tr`Impossible de lire « ${f.name} ». Vérifiez qu’il s’agit d’un PDF, JPG ou PNG.`);
      }
    }
    const releases = new Set(pages.map((p) => p.release).filter(Boolean));
    const max = sourceMax(state.drawings.length + pages.length);
    const longs = (opts && opts.longs) || [];
    // réouverture : la page et les découpes sauvegardées (saved), ou l'ancienne découpe automatique (legacy)
    const saved = (opts && opts.saved) || [], legacy = (opts && opts.legacy) || [];
    // réouverture : les sujets d'une même feuille (splitSheet) ont le même fichier et la même page
    // sauvegardée ; ils sont lus une seule fois et partagés (sinon autant de feuilles entières en
    // mémoire que de sujets : l'iPad n'y suffit plus et les images deviennent noires)
    const srcs = new Map(), pagesRead = new Map();
    for (let i = 0; i < pages.length; i++) {
      const sv = saved[pages[i].fileIndex] || null;
      setProgress(i, pages.length, sv ? tr`Lecture du dessin ${i + 1} / ${pages.length}…` : tr`Analyse du dessin ${i + 1} / ${pages.length}…`);
      await tick();
      try {
        // réouverture : la résolution de travail d'origine (longs) ; sur téléphone, jamais plus que ce
        // que l'appareil peut porter (une œuvre faite sur ordinateur, rouverte sur un téléphone)
        const want = longs[pages[i].fileIndex];
        const target = want > 0 ? (phone() ? Math.min(want, max) : want) : max;
        const skey = state.restoring && pages[i].fileKey ? `${pages[i].fileKey}@${target}` : null;
        let src = skey && srcs.get(skey);
        if (!src) {
          src = await pages[i].render(target);
          // qualité mesurée sur l'image reçue, avant que l'analyse n'égalise l'éclairage (sur place)
          src.q = Object.assign(window.Quality ? Quality.measure(src.canvas) : {}, { jpeg: src.jpegQ || null });
          if (skey) srcs.set(skey, src);
        }
        const q = Object.assign({}, src.q);
        let X = Extract, analysis, photoDebug = null;
        if (sv) analysis = await restoreAnalysis(sv, target, pagesRead);
        else {
          if (legacy[pages[i].fileIndex]) X = await legacyExtract();
          // une image ou un scan de téléphone peut être une photo du dessin posé sur un sol ou une table
          X.removeSurface.debug = null;
          analysis = X.analyze(src.canvas, 0, { photo: true });
          photoDebug = X.removeSurface.debug;
        }
        const d = {
          id: ++state.seq, name: pages[i].name, thumb: sv && sv.part && analysis.pieces ? subjectThumb(analysis.page, analysis.pieces[0], analysis.paper) : thumbOf(analysis.page), analysis, base: analysis, role: 'auto',
          cutPrefs: Extract.cutPrefs(), extract: X === Extract ? null : X,
          orient: 'auto', orientDeg: 0,
          // sens repéré à l'import (ciel en haut, sol en bas : voir Extract.uprightTurn) ; relu tel quel à la réouverture
          autoTurn: state.restoring ? Number(((opts && opts.turns) || [])[pages[i].fileIndex]) || 0 : 0,
          // l'image de travail d'origine (réanalyse si l'on change de découpe ou de mode photo) ; sur
          // téléphone, une page rouverte ne la garde pas en mémoire : elle est relue du fichier au besoin (originalOf)
          original: sv && phone() && analysis.page !== src.canvas ? null : src.canvas, photo: analysis.photo || null, photoMode: 'auto', photoDebug,
          source: pages[i].source || null, // fichier d'origine : relu en haute définition à l'export
          fileKey: pages[i].fileKey || null,
          srcLong: Math.max(src.canvas.width, src.canvas.height), origLong: src.origLong, origShort: src.origShort || 1, physCm: src.physCm, physSource: src.physSource || (src.physCm ? 'PDF' : null),
          sizeCm: 29.7, sizeMode: 'auto',
          // qualité pour l'impression (voir js/quality.js) : pixels réels et mesures faites ici une fois
          pxLong: src.pxLong || null,
          q,
        };
        // page sauvegardée déjà tournée : la page droite (sans découpe) reste la base, comme à l'import
        if (sv && sv.deg) { d.orientDeg = sv.deg; d.base = unrotatedBase(analysis, sv.deg); }
        // découpe relue à sa taille : elle reste celle de la sauvegarde (même clé, mêmes octets), pour ne
        // pas la réécrire ni la renvoyer dans le compte tant qu'elle ne change pas
        if (sv && sv.pack && sv.page.data && analysis.page.width === sv.page.w && analysis.page.height === sv.page.h && (analysis.pieces || []).length === (sv.pieces || []).length && (sv.atlases || []).every((x) => x.data)) {
          d.savedPack = { sig: [analysis.page].concat((analysis.pieces || []).map((q) => q.canvas)), id: sv.pack, page: { w: sv.page.w, h: sv.page.h, data: sv.page.data }, atlases: sv.atlases.map((x) => ({ w: x.w, h: x.h, data: x.data })), at: sv.pieces.map((q) => q.at) };
        }
        if (sv && sv.part) d.part = sv.part;
        // nouveau dessin couché ou tête en bas (un paysage dont le ciel n'est pas en haut) : remis droit
        // d'office, avant d'être découpé en sujets ; la page telle que scannée reste la base
        if (!sv && !state.restoring && !(opts && opts.sample)) await uprightOnImport(d, X);
        if (!d.original && !skey) Extract.release(src.canvas);
        // une page à plusieurs sujets devient un dessin par sujet (voir splitSheet)
        const parts = !sv && !replacing && !state.restoring && !(opts && opts.sample) ? await splitSheet(d) : null;
        (parts || [d]).forEach((x) => {
          preparePieces(x.analysis.pieces, x);
          loadSize(x);
          loadOrient(x);
          loadTone(x);
          // nouveau dessin : lumière et couleurs réglées d'office (voir autoToneNew), sauf si ce
          // fichier a déjà un réglage enregistré, même remis à zéro
          if (!sv && !state.restoring && !(opts && opts.sample) && !toneStored(x)) x.autoTonePending = true;
          if (sizes && sizes[x.name]) { x.sizeCm = clampCm(sizes[x.name]); x.sizeMode = 'manual'; }
          state.drawings.push(x);
        });
      } catch (e) {
        console.error(e);
        notice(tr`Le dessin « ${pages[i].name} » n’a pas pu être analysé (image trop grande pour cet appareil ?).`);
      }
    }
    srcs.forEach((x) => { if (!state.drawings.some((d) => d.original === x.canvas)) Extract.release(x.canvas); });
    releases.forEach((release) => { try { release(); } catch (e) { /* déjà libéré */ } });
    closeReader(); // (le lecteur d'écriture rend sa mémoire : il sera rechargé au prochain import)
    setProgress(1, 1);
    if (replacing) return; // (la suite — place dans la liste et sur l'œuvre — est dans replaceDrawing)
    estimateSizes();
    state.drawings.forEach(ensureMaterial);
    curate();
    planCoverage();
    state.drawings.forEach(autoToneNew);
    if (state.drawings.length) {
      ['drawings-section', 'sizes-section', 'compose-section', 'export-section'].forEach((id) => ($(id).hidden = false));
      $('empty').hidden = true;
      $('new-work').hidden = false;
      // téléphone : avec les dessins, le tiroir se ferme entièrement (seule sa barre d'onglets reste,
      // l'œuvre prend l'écran, la pastille « Nouvelles propositions » est dans l'angle) ; un onglet ou
      // un glissé le remontent, sur Propositions pour un tableau imprimé, sur Tailles (tiroir déplié
      // en grand, pour vérifier les tailles des feuilles) pour un collage
      if (!state.restoring) selectTab(printMode() ? 'compose-section' : 'sizes-section');
      if (mobileQuery.matches) setStageFull(true);
      // sur ordinateur, l'étape Importer est faite : on la replie (un clic sur son titre la rouvre) ;
      // pas pour l'exemple, qui invite justement à importer ses propres dessins
      if (!mobileQuery.matches && $('import-section')._collapse && !(opts && opts.sample) && !state.drawings.some((d) => d.sample)) $('import-section')._collapse();
      // et Tailles et Propositions, repliées à l'arrivée, s'ouvrent avec les dessins
      if (!mobileQuery.matches) ['sizes-section', 'compose-section'].forEach((id) => { if ($(id)._expand) $(id)._expand(); });
    }
    if (!state.restoring) resetEditHint(); // (une réouverture le fait à la fin : voir restoreCompositionInner)
    refreshLists();
    if (keep) {
      // les nouveaux dessins posés sur l'œuvre gardée, dans ses places libres (comme le « + ») ; les
      // autres propositions sont refaites avec eux
      state.pinned = keep;
      regenerate({ noCommit: true });
      state.drawings.filter((d) => !had.has(d) && roleOf(d) !== 'off').forEach((d) => putBack(d));
    } else regenerate();
    clearHistory(); // les dessins ont changé : les anciens instantanés ne valent plus
    if (!(opts && opts.quiet)) artDirect();
  }

  /*
   * Une page qui porte plusieurs sujets (une planche en cases, une feuille à plusieurs personnages)
   * n'entre pas dans la liste comme une seule feuille : chaque sujet y devient un dessin à part, que
   * l'on pose sur l'œuvre ou retire comme les autres. Le dessin d'un sujet garde la feuille entière
   * comme page (partagée avec les autres sujets, jamais modifiée) : sa retouche peut agrandir sa
   * découpe n'importe où sur la feuille, et en page de fond il n'en montre que sa partie (crop, à
   * recadrer). part : l'emplacement du sujet sur la feuille et son rang parmi les découpes de la
   * page — une découpe refaite (découpe apprise, haute définition, « Découpe automatique ») reprend ce
   * sujet-là seulement (voir preparePieces, partIndex). Les sujets d'une feuille partagent sa taille
   * (sheet, estimée comme une page, voir estimateSizes). Les fragments (traits fins, miettes) ne
   * deviennent pas des dessins. null : la page reste entière.
   */
  // la vignette d'un sujet : la zone de la feuille autour de sa découpe, le sujet seul sur la couleur du papier
  function subjectThumb(page, p, paper) {
    paper = paper || [250, 250, 250];
    const long = Math.max(page.width, page.height), m = Math.round(0.015 * long);
    const x0 = Math.max(0, Math.floor(p.src.x - m)), y0 = Math.max(0, Math.floor(p.src.y - m));
    const w = Math.min(page.width, Math.ceil(p.src.x + p.src.w + m)) - x0, h = Math.min(page.height, Math.ceil(p.src.y + p.src.h + m)) - y0;
    const img = Extract.makeCanvas(w, h), ix = img.getContext('2d');
    ix.drawImage(page, x0, y0, w, h, 0, 0, w, h);
    ix.globalCompositeOperation = 'destination-in';
    ix.drawImage(p.canvas, p.src.x - x0, p.src.y - y0, p.src.w, p.src.h);
    ix.globalCompositeOperation = 'destination-over';
    ix.fillStyle = `rgb(${paper[0]}, ${paper[1]}, ${paper[2]})`;
    ix.fillRect(0, 0, w, h);
    const t = thumbOf(img);
    Extract.release(img);
    return t;
  }
  async function splitSheet(d) {
    const a = d.analysis, ps = a.pieces || [];
    if (a.kind !== 'cutout' || ps.length < 2) return null;
    const page = a.page, long = Math.max(page.width, page.height);
    const ar = (p) => Math.min(p.src.w / p.src.h, p.src.h / p.src.w);
    // (un petit sujet au trait noir ou au crayon de couleur a peu de couleur pour sa surface : son encre
    // sombre ou colorée suffit, voir Extract inkSat / inkDark)
    const inked = (p) => p.colorful >= 0.04 || (p.inkDark || 0) >= 0.25 || (p.inkSat || 0) >= 0.25;
    // (le doigt qui tenait la feuille, voir Extract.cutPieces, n'est pas un sujet)
    const keep = ps.filter((p) => !p.hand && p.frac > 0.002 && inked(p) && ar(p) > 0.12 && Math.max(p.src.w, p.src.h) >= 0.04 * long);
    if (keep.length < 2) return null;
    // (la feuille garde son nom et sa vignette : c'est elle dont on vérifie la taille, voir renderUncertain)
    const sheet = { id: packId(), name: d.name, thumb: d.thumb, origLong: d.origLong, origShort: d.origShort, physCm: d.physCm, physSource: d.physSource, photo: d.photo, sizeCm: 29.7, sizeMode: 'auto' };
    loadSize(sheet);
    const paper = a.paper || [250, 250, 250];
    const base = d.name.replace(/\.[a-z0-9]+$/i, '');
    const out = [];
    // dans l'ordre de lecture : de haut en bas, puis de gauche à droite
    keep.sort((p, q) => (Math.abs(p.src.y - q.src.y) > 0.15 * long ? p.src.y - q.src.y : p.src.x - q.src.x));
    for (let i = 0; i < keep.length; i++) {
      const p = keep[i], m = Math.round(0.015 * long);
      const x0 = Math.max(0, Math.floor(p.src.x - m)), y0 = Math.max(0, Math.floor(p.src.y - m));
      const x1 = Math.min(page.width, Math.ceil(p.src.x + p.src.w + m)), y1 = Math.min(page.height, Math.ceil(p.src.y + p.src.h + m));
      const w = x1 - x0, h = y1 - y0;
      const thumb = subjectThumb(page, p, paper);
      const part = { index: ps.indexOf(p), x: p.src.x / page.width, y: p.src.y / page.height, w: p.src.w / page.width, h: p.src.h / page.height };
      const na = Object.assign({}, a, { pieces: [p], texture: null });
      out.push(Object.assign({}, d, {
        id: ++state.seq, name: `${base} — ${i + 1}`, thumb, analysis: na, base: na,
        part, crop: { x: x0 / page.width, y: y0 / page.height, w: w / page.width, h: h / page.height },
        photo: null, photoMode: 'auto', photoDebug: null,
        sheet, sheetK: 1, sheetKey: d.fileKey || null,
      }));
    }
    // les fragments ne sont pas gardés
    ps.forEach((p) => { if (!keep.includes(p)) Extract.release(p.canvas); });
    return out;
  }

  /*
   * Taille réelle des feuilles.  /*
   * Taille réelle des feuilles.
   * Sans information physique, on suppose que les scans ont été faits à une distance
   * comparable : la taille en pixels est alors proportionnelle à la taille de la feuille.
   * Le scan « médian » est pris pour un A4, et chaque estimation est arrondie au format
   * standard le plus proche. L'utilisateur peut corriger dessin par dessin.
   */
  function estimateSizes() {
    // les sujets d'une même feuille (splitSheet) : la feuille est estimée comme une page, à leur place
    const sheets = [...new Set(state.drawings.filter((d) => d.sheet).map((d) => d.sheet))];
    const pages = state.drawings.filter((d) => !d.sheet).concat(sheets);
    const unknown = pages.filter((d) => !d.physCm);
    const longs = unknown.map((d) => d.origLong).sort((a, b) => a - b);
    const median = longs.length ? longs[Math.floor(longs.length / 2)] : 1;
    // Étalonnage : les tailles saisies à la main sur des scans sans résolution connue servent de référence
    // aux autres (même scanner, même échelle). Prudence : il faut au moins deux références qui concordent
    // (à 15 % près) et correspondent à une résolution de scanner plausible ; une affiche de 90 cm
    // photographiée au téléphone, ou une seule feuille corrigée, ne doivent pas redimensionner tout l'import.
    const refs = unknown.filter((d) => d.sizeMode === 'manual' && d.origLong > 0 && d.sizeCm > 0)
      .map((d) => d.sizeCm / d.origLong)
      .filter((cmPx) => { const dpi = 2.54 / cmPx; return dpi >= 72 && dpi <= 1200; })
      .sort((a, b) => a - b);
    let calib = null;
    if (refs.length >= 2) {
      const med = refs[Math.floor(refs.length / 2)];
      if (refs.every((v) => Math.abs(v / med - 1) < 0.15)) calib = med;
    }
    pages.forEach((d) => {
      d.uncertain = false;
      if (d.sizeMode !== 'auto') return;
      if (d.physCm) { d.sizeCm = d.physCm; return; }
      const est = calib ? d.origLong * calib : (d.origLong / median) * 29.7;
      const ratio = d.origLong / Math.max(1, d.origShort);
      const sheetLike = ratio > 1.15 && ratio < 1.75; // proportions plausibles d'une feuille
      // étalonnée, l'estimation est précise : on n'arrondit à un format standard qu'à 3 % près
      const snap = SHEETS.find(([, cm]) => Math.abs(est / cm - 1) < (calib ? 0.03 : 0.15));
      // on n'arrondit à un format standard que si la feuille en a les proportions ;
      // un rouleau, une bande ou un très grand format restent à leur estimation, à vérifier
      d.sizeCm = sheetLike && snap ? snap[1] : Math.round(est * 2) / 2;
      d.uncertain = calib ? false : !(sheetLike && snap) || est > 45 || est < 15;
      d.calibrated = !!calib;
      // Photo prise au téléphone (dessin posé sur un sol, une table) : le nombre de pixels dépend de la
      // distance de prise de vue, pas de la feuille. On reste entre A5 et A3 et on demande confirmation.
      if (d.photo && !calib) { d.sizeCm = Math.min(42, Math.max(15, d.sizeCm)); d.uncertain = true; }
    });
    // chaque sujet d'une feuille en prend sa part, à la même échelle
    state.drawings.forEach((d) => {
      if (!d.sheet) return;
      d.uncertain = d.sizeMode === 'auto' && d.sheet.uncertain;
      d.calibrated = d.sheet.calibrated;
      if (d.sizeMode === 'auto') d.sizeCm = Math.round(d.sheet.sizeCm * d.sheetK * 10) / 10;
    });
  }

  // Bandeau « tailles à vérifier » : les feuilles dont la taille n'a pas pu être reconnue. Sans objet
  // en tableau imprimé (les dessins y sont réduits au cadre : seule leur taille relative compte).
  // Collage : la taille de chaque feuille, à vérifier dans la section Tailles (elle fixe la taille du
  // dessin sur la toile). Chaque feuille dont la taille n'a pas encore été confirmée y est, celles dont
  // la taille n'a pas pu être lue d'abord ; une taille touchée (A5, A4, A3) ou saisie la confirme et la
  // feuille quitte la liste, qui disparaît quand tout est vérifié. Le bandeau de Propositions ne compte
  // que les tailles douteuses. Tableau imprimé : rien (dessins réduits au cadre).
  // des numéros de dessins, les suites abrégées : « 1 à 9 », « 2, 4 à 6 »
  function spans(ns) {
    const out = [];
    ns.slice().sort((x, y) => x - y).forEach((n) => { const last = out[out.length - 1]; if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]); });
    return out.map(([a, b]) => (a === b ? String(a) : b === a + 1 ? `${a}, ${b}` : tr`${a} à ${b}`)).join(', ');
  }
  function renderUncertain() {
    const box = $('sizes-check');
    const unsure = (d) => d.uncertain && d.sizeMode === 'auto';
    // les sujets d'une feuille découpée en plusieurs dessins : c'est la taille de la feuille d'origine,
    // entière, qu'on vérifie (on ne peut pas mesurer un sujet déjà découpé) ; ses sujets suivent
    const units = [];
    state.drawings.forEach((d) => { const u = d.sheet || d; if (!units.includes(u)) units.push(u); });
    const toCheck = printMode() ? [] : units.filter(unsure);
    const all = printMode() ? [] : toCheck.concat(units.filter((d) => !unsure(d) && d.sizeMode === 'auto'));
    box.hidden = !all.length;
    const alert = $('sizes-alert');
    const list = toCheck;
    if (alert) {
      alert.hidden = !list.length;
      alert.querySelector('span').textContent = list.length === 1 ? tr('1 dessin a une taille estimée : vérifiez-la pour un guide de découpe exact.') : tr`${list.length} dessins ont une taille estimée : vérifiez-les pour un guide de découpe exact.`;
    }
    if (!all.length) return;
    box.innerHTML = `<p class="sizes-title">${list.length ? tr`Tailles à vérifier <small>(${list.length})</small>` : tr`Taille des dessins <small>(${all.length})</small>`}</p>
      <p class="hint">${tr('Touchez la bonne taille, ou saisissez le plus grand côté en cm : c’est ce qui fixe la taille du dessin dans l’œuvre. Une feuille vérifiée quitte la liste.')}</p>
      <div class="sizes-list"></div>`;
    const wrap = box.querySelector('.sizes-list');
    all.forEach((d) => {
      const row = document.createElement('label');
      row.className = `sizes-row${unsure(d) ? ' unsure' : ''}`;
      const parts = state.drawings.filter((x) => x.sheet === d);
      const label = parts.length ? tr`Dessins ${spans(parts.map((x) => state.drawings.indexOf(x) + 1))}` : tr`Dessin ${state.drawings.indexOf(d) + 1}`;
      row.innerHTML = `<img src="${d.thumb}" alt=""><span class="sizes-name">${label}<small>${parts.length ? tr('feuille entière') + ' · ' : ''}${unsure(d) ? (d.photo ? tr`photo : ${fmt(d.sizeCm)} cm ?` : tr`estimé ${fmt(d.sizeCm)} cm`) : d.physCm ? tr`lu dans le scan : ${fmt(d.sizeCm)} cm` : tr`estimé ${fmt(d.sizeCm)} cm`}</small></span>
        <span class="sizes-input"><span class="sizes-chips">${SHEETS.slice(0, 3).map(([n, cm]) => `<button type="button" data-cm="${cm}" class="${Math.abs(cm - d.sizeCm) < 0.05 ? 'on' : ''}" title="${n} · ${fmt(cm)} cm">${n}</button>`).join('')}</span><input type="number" min="3" max="${MAX_CM}" step="0.1" placeholder="${fmt(d.sizeCm).replace(',', '.')}" aria-label="${tr('Plus grand côté en cm')}"><em>cm</em></span>`;
      const apply = (cm) => {
        if (!(cm > 0)) return;
        input.value = String(clampCm(cm));
        setRealSize(d, cm);
      };
      const input = row.querySelector('input');
      input.onchange = () => apply(Number(input.value));
      // Entrée confirme aussi une taille juste qu'on n'a pas eu à changer (24,5 cm déjà exact, par exemple)
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(Number(input.value) || d.sizeCm); } }; // (champ vide : la taille affichée en gris)
      row.querySelectorAll('[data-cm]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); apply(Number(b.dataset.cm)); }; });
      wrap.appendChild(row);
    });
  }

  // Taille réelle saisie : celle d'un dessin, ou celle d'une feuille d'origine (sheet) dont chaque
  // sujet, devenu un dessin, prend sa part (voir estimateSizes)
  function setRealSize(o, cm) {
    cm = clampCm(cm);
    const change = () => {
      o.sizeCm = cm;
      o.sizeMode = 'manual';
      saveSize(o);
      state.drawings.forEach((x) => { if (x.sheet === o) x.sizeMode = 'auto'; });
      estimateSizes();
    };
    // (l'œuvre en attente des tailles, pas encore retouchée : elle sera refaite à ces tailles, voir renderSizeGate)
    if (state.sizeGated && state.comp && !state.comp.touched) { change(); refreshLists(); render(); return; }
    resizeInPlace(change);
  }

  /*
   * Collage : tant que la taille des dessins n'est pas vérifiée, l'œuvre ne s'affiche pas — le milieu de
   * l'atelier montre la liste des tailles (celle de la section Tailles, déplacée là). Une feuille sort
   * de l'attente quand sa taille est touchée ou saisie (ou lue dans le scan, ou déjà saisie pour ce
   * fichier). L'attente est gardée avec l'œuvre : rouverte, elle attend encore. Toutes vérifiées, les
   * propositions sont refaites à ces tailles (une œuvre déjà retouchée reste telle quelle).
   */
  const sizeGateOn = () => !navigator.webdriver || window.__sizeGate === true; // (les tests automatiques s'en passent, sauf ceux de l'attente)
  $('size-gate-go').addEventListener('click', () => { if (mobileQuery.matches) setStageFull(false); selectTab('sizes-section'); });
  mobileQuery.addEventListener('change', () => renderSizeGate());
  function sizesPending() {
    if (printMode() || !sizeGateOn()) return [];
    const out = [];
    state.drawings.forEach((d) => {
      if (d.sample || roleOf(d) === 'off') return;
      const u = d.sheet || d;
      if (!out.includes(u) && u.sizeMode === 'auto' && !u.physCm) out.push(u);
    });
    return out;
  }
  function renderSizeGate() {
    const gate = $('size-gate'), list = $('sizes-check'), slot = $('size-gate-list');
    if (!gate || !list || !slot) return;
    const on = !!state.comp && sizesPending().length > 0;
    gate.hidden = !on;
    document.body.classList.toggle('size-gate-on', on);
    // (sur téléphone, la liste reste dans l'onglet Tailles : la carte y mène)
    const here = on && !mobileQuery.matches;
    if (here && list.parentElement !== slot) slot.appendChild(list);
    if (!here && list.parentElement === slot) $('sizes-hint').after(list);
    $('size-gate-go').hidden = here;
    const was = state.sizeGated;
    state.sizeGated = on;
    if (was && !on && state.comp && !state.comp.touched) { state.pinned = null; regenerate(); }
  }

  const cmPerPx = (d) => d.sizeCm / d.srcLong;
  // tailles limitées à 200 cm (feuille d'un dessin comme toile)
  const MAX_CM = 200;
  // au dixième, pour garder les formats exacts (A4 : 29,7) ; une valeur à un quart de centimètre d'un
  // format standard y est ramenée (29,5 saisi ou mémorisé par une ancienne version → A4)
  const clampCm = (cm) => {
    const std = SHEETS.find(([, v]) => Math.abs(v - cm) <= 0.25);
    return Math.max(3, Math.min(MAX_CM, std ? std[1] : Math.round(cm * 10) / 10));
  };

  // Changer la taille réelle d'un dessin ne refait pas l'œuvre affichée : chaque calque d'un dessin
  // dont la taille a changé (le dessin réglé, et ceux dont l'estimation suit) est agrandi ou réduit
  // sur place, même centre et même inclinaison ; les autres ne bougent pas. Les autres propositions
  // sont recomposées avec les nouvelles tailles.
  function resizeInPlace(change) {
    const before = new Map(state.drawings.map((x) => [x, x.sizeCm]));
    if (state.comp) commit();
    change();
    const comp = state.comp;
    if (comp) {
      const ratio = (d) => (d && before.get(d) > 0 ? d.sizeCm / before.get(d) : 1);
      const scale = (L, f) => {
        if (f === 1) return;
        L.w *= f; L.h *= f;
        if (L.pageW) { L.pageW *= f; L.pageH *= f; }
        if (L.clip) L.clip = L.clip.map(([x, y]) => [x * f, y * f]);
      };
      comp.items.forEach((L) => scale(L, ratio(L.piece && L.piece.drawing)));
      comp.bg.forEach((L) => { if (!L.paper) scale(L, ratio(drawingOfLayer(L))); });
      touched();
      state.pinned = comp;
      state.bgCache = null;
    }
    refreshLists();
    regenerate({ noCommit: true });
  }

  // Les tailles corrigées à la main sont mémorisées dans ce navigateur (clé : fichier + page).
  const sizeKey = (d) => `atelier-collage:taille:${d.name}:${Math.round(d.origLong)}`;
  function loadSize(d) {
    try {
      const v = Number(localStorage.getItem(sizeKey(d)));
      if (v > 0) { d.sizeCm = clampCm(v); d.sizeMode = 'manual'; }
    } catch (e) { /* stockage indisponible : on garde l'estimation */ }
  }
  function saveSize(d) {
    try { localStorage.setItem(sizeKey(d), String(d.sizeCm)); } catch (e) { /* ignoré */ }
  }

  // ---------- Orientation des feuilles ----------

  const ORIENTS = [['auto', tr('Automatique')], ['0', tr('Droite, comme scannée')], ['90', tr('Couchée, haut à droite')], ['180', tr('Tête en bas')], ['270', tr('Couchée, haut à gauche')]];
  const orientKey = (d) => `atelier-gribouille:orientation:${d.name}:${Math.round(d.origLong)}`;
  function loadOrient(d) {
    try {
      const v = localStorage.getItem(orientKey(d));
      if (v && ORIENTS.some(([k]) => k === v)) d.orient = v;
    } catch (e) { /* stockage indisponible */ }
  }
  // ---------- Luminosité et contraste ----------

  // { b, c, s } en % (−50 à +50) : luminosité, contraste, saturation ; absent ou nul : le dessin tel que scanné
  const toneKey = (d) => `atelier-gribouille:tons:${d.name}:${Math.round(d.origLong)}`;
  const hasTone = (d) => !!(d.tone && (d.tone.b || d.tone.c || d.tone.s));
  // même rendu que l'œuvre (voir Compose.toned), pour les vignettes
  const toneFilter = (d) => (d && hasTone(d) ? `brightness(${1 + (d.tone.b || 0) / 100}) contrast(${1 + (d.tone.c || 0) / 100}) saturate(${1 + (d.tone.s || 0) / 100})` : '');
  const toneStyle = (d) => (hasTone(d || {}) ? ` style="filter: ${toneFilter(d)}"` : '');
  function loadTone(d) {
    try {
      const v = JSON.parse(localStorage.getItem(toneKey(d)) || 'null');
      if (v && (v.b || v.c || v.s)) d.tone = { b: Number(v.b) || 0, c: Number(v.c) || 0, s: Number(v.s) || 0 };
    } catch (e) { /* stockage indisponible */ }
  }
  function saveTone(d) {
    try {
      // remis à zéro : « 0 » est gardé, pour que le réglage automatique ne revienne pas au prochain import
      localStorage.setItem(toneKey(d), hasTone(d) ? JSON.stringify(d.tone) : '0');
    } catch (e) { /* ignoré */ }
  }
  const toneStored = (d) => { try { return localStorage.getItem(toneKey(d)) !== null; } catch (e) { return false; } };
  // À l'import, chaque nouveau dessin reçoit le réglage d'« Ajuster automatiquement » (blanc du
  // papier, traits, couleurs ternes : voir Compose.autoTone), mesuré sur les pixels collés une fois
  // son rôle choisi (découpes ou page de fond). « Rétablir » le retire.
  function autoToneNew(d) {
    if (!d.autoTonePending) return;
    delete d.autoTonePending;
    if (hasTone(d)) return;
    try {
      const t = Compose.autoTone(toneSources(d));
      if (t.b || t.c || t.s) { d.tone = t; saveTone(d); }
    } catch (e) { console.error(e); }
  }

  // À l'import : le sens du dessin repéré sur sa page (Extract.uprightTurn) ; couché ou tête en bas,
  // la page est tournée et réanalysée dans le bon sens (comme une orientation choisie : orientDeg,
  // relue tournée en haute définition), la page telle que scannée devient la base, sans ses découpes.
  async function uprightOnImport(d, X) {
    let turn = 0;
    try { turn = Extract.uprightTurn(d.analysis.page); } catch (e) { turn = 0; }
    // sans paysage reconnaissable : l'écriture (un prénom, « Maman je t'aime »), lue dans les quatre sens
    if (!turn && readerOn()) turn = await writingTurn(d.analysis.page);
    if (!turn) return;
    const a0 = d.analysis;
    const a = withCut(d, () => (X || Extract).rotated(a0, turn));
    a.kind = a0.kind;
    if (!a.photo && a0.photo) a.photo = a0.photo;
    (a0.pieces || []).forEach((p) => Extract.release(p.canvas));
    d.base = { page: a0.page, paper: a0.paper, kind: a0.kind, pieces: null, texture: null, paperFrac: a0.paperFrac, photo: a0.photo, cut: a0.cut };
    d.analysis = a;
    d.orientDeg = turn;
    d.autoTurn = turn;
    d.thumb = thumbOf(a.page);
  }
  /*
   * Sens de l'écriture d'un dessin, lue sur place par Tesseract (vendor/tesseract : moteur WebAssembly et
   * modèle de français, ≈ 4 Mo chargés au premier import, rien n'est envoyé). La page est posée dans
   * les quatre sens sur une même mosaïque (2 × 2 cases de 900 px), lue en une fois, et chaque mot est
   * rendu à sa case : le bon sens est celui où l'on lit de vrais mots. Un sens n'est retenu que s'il
   * a un mot net (4 lettres et plus, confiance ≥ 85 ; ou 3 lettres à ≥ 93 quand rien d'autre n'est lu)
   * et au moins deux fois plus de texte lisible que le suivant ; sinon rien ne bouge. Un moteur qui
   * ne se charge pas (navigateur ancien, page hors ligne) : rien ne bouge non plus, sans message.
   */
  const READ_TILE = 900;
  // paires de lettres du français (relevées dans les textes du site, accents retirés) : un « mot » lu
  // dans un dessin tourné (« INIVL » pour MAMAN à l'envers) en a presque toujours une impossible
  const FR_PAIRS = new Set('aaabacadaeafagahaiajakalamanapaqarasatauavawaxayazbabdbebgbibjbkblbmbobpbrbsbtbubycacccechcickclcmcocrcsctcucxcydadbdcdddedfdgdidldmdndodpdrdsdtdudvdyeaebecedeeefegeheiejelemeneoepeqereseteuevewexeyezfafefffgfiflfofrfsftfufygagbgcgeggghgiglgmgngogrgsgtguhahbhdhehihlhohrhthuhwiaibicidieifigiliminioipiqirisitiuivixiyizjajejojpjsjukbkdkekfkgkikmkskylalblcldlelflhlilllmlolplqlsltlulvlymambmdmemfmgmimlmmmnmompmsmtmunancndnenfngnhninknlnmnnnonpnqnrnsntnunvnyoaobocodoeofogoiojokolomonooopoqorosotouovowoxoypapdpepfpgphpiplpnpoppprpsptpupwpxpyqaqlqtqurarbrcrdrerfrgrirkrlrmrnrorprqrrrsrtrurvrxrysascsesfsgshsiskslsmsospsqsrssstsusvswsytatbtctdtetfthtitltmtntotptrtstttutwtyuaubucudueufuguiujulumunuoupurusutuvuxuyvavevgvivovrvuvwwawbwewhwiwnwowpwrwswtwwxaxexixlxpxtxxyeyfylymynyoypyrysytzazezizozy'.match(/../g));
  const foldWord = (t) => { let f = t.toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae'); try { f = f.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* ignoré */ } return f.replace(/[^a-z]/g, ''); };
  function frenchLike(t) {
    const f = foldWord(t);
    let odd = 0;
    for (let i = 1; i < f.length; i++) if (!FR_PAIRS.has(f.slice(i - 1, i + 1))) odd++;
    return odd === 0 || (f.length >= 7 && odd === 1); // (une lettre mal lue dans un long mot)
  }
  const readerOn = () => !navigator.webdriver || window.__lecture === true; // (les tests automatiques s'en passent, sauf ceux de l'écriture)
  let reader = null, readerFailed = false;
  function simdOk() {
    try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; }
  }
  function openReader() {
    if (!reader) {
      reader = (async () => {
        if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js');
        const base = new URL('vendor/tesseract/', location.href).href;
        return Tesseract.createWorker('fra', 1, {
          workerPath: base + 'worker.min.js', workerBlobURL: false,
          corePath: base + (simdOk() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
          langPath: base.replace(/\/$/, ''), gzip: true, cacheMethod: 'none',
        });
      })();
      reader.catch((e) => { console.warn('lecture de l’écriture indisponible', e); readerFailed = true; reader = null; });
    }
    return reader;
  }
  function closeReader() {
    const r = reader;
    reader = null;
    if (r) r.then((w) => w.terminate()).catch(() => { /* déjà arrêté */ });
  }
  async function writingTurn(page) {
    if (readerFailed || !page || !page.width) return 0;
    let worker;
    try { worker = await openReader(); } catch (e) { return 0; }
    const T = READ_TILE, m = Extract.makeCanvas(2 * T, 2 * T), x = m.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 2 * T, 2 * T);
    // case i : la page tournée de [0, 90, 180, 270][i] degrés (sens horaire, comme rotateCanvas)
    [0, 90, 180, 270].forEach((deg, i) => {
      const sw = deg % 180, iw = sw ? page.height : page.width, ih = sw ? page.width : page.height;
      const k = Math.min((T - 40) / iw, (T - 40) / ih);
      x.save(); x.translate((i % 2) * T + T / 2, Math.floor(i / 2) * T + T / 2); x.rotate((deg * Math.PI) / 180);
      x.drawImage(page, (-page.width * k) / 2, (-page.height * k) / 2, page.width * k, page.height * k); x.restore();
    });
    let data;
    try { ({ data } = await worker.recognize(m, {}, { blocks: true })); } catch (e) { console.warn('lecture de l’écriture impossible', e); return 0; } finally { Extract.release(m); }
    const sc = [0, 90, 180, 270].map((deg) => ({ deg, s: 0, strong: false, best3: 0 }));
    (data.blocks || []).forEach((bl) => (bl.paragraphs || []).forEach((pa) => (pa.lines || []).forEach((l) => (l.words || []).forEach((w) => {
      const t = String(w.text || '').replace(/[^A-Za-zÀ-ÿ]/g, '');
      if (t.length < 3 || w.confidence < 70 || !/[aeiouyàâäéèêëîïôöûüÿ]/i.test(t) || !frenchLike(t)) return;
      const cx = (w.bbox.x0 + w.bbox.x1) / 2, cy = (w.bbox.y0 + w.bbox.y1) / 2;
      const c = sc[(cx >= T ? 1 : 0) + (cy >= T ? 2 : 0)];
      c.s += w.confidence * t.length;
      if (t.length >= 4 && w.confidence >= 85) c.strong = true;
      if (t.length === 3) c.best3 = Math.max(c.best3, w.confidence);
    }))));
    const sorted = sc.slice().sort((a, b) => b.s - a.s), best = sorted[0], second = sorted[1];
    writingTurn.debug = sc;
    const sure = best.strong || (best.best3 >= 93 && second.s === 0);
    return sure && best.s > 0 && best.s >= 2 * second.s ? best.deg : 0;
  }
  // Orientation retenue : celle de l'utilisateur, sinon celle repérée à l'import, sinon droite, sauf
  // une page de fond trop haute pour la toile, qu'on couche.
  function effectiveOrient(d) {
    if (d.orient !== 'auto') return Number(d.orient);
    if (d.autoTurn) return d.autoTurn;
    if (roleOf(d) !== 'texture' || !state.canvasSize) return 0;
    const page = d.base.page;
    const c = d.sizeCm / Math.max(page.width, page.height);
    const w = page.width * c, h = page.height * c;
    const { w: W, h: H } = state.canvasSize;
    if (h > H && w <= H && h <= W) return 90;
    return 0;
  }

  // Applique l'orientation : la page tournée devient la page de travail (découpes, fond, fiches).
  // Préférences de découpe figées sur chaque dessin à son analyse : ses réanalyses (haute définition,
  // réouverture, orientation, photo entière ou détourée, « découpe automatique » dans la retouche)
  // les reprennent, pour retrouver exactement les mêmes pièces ; un nouveau dessin, ou une découpe
  // refaite à la demande, prend la découpe standard.
  function withCut(d, fn) {
    const cur = Extract.cutPrefs();
    if (d && d.cutPrefs) Extract.setCutPrefs(d.cutPrefs);
    try { return fn(); } finally { Extract.setCutPrefs(cur); }
  }
  // Découpe automatique d'un dessin : celle d'aujourd'hui, ou l'ancienne (js/extract-legacy.js, chargé
  // à la demande) pour un dessin relu d'une composition sauvegardée avant les découpes autonomes
  // (voir savedOf) : ses pièces, retrouvées par leur rang, ne pourraient venir que de cette découpe-là.
  const EX = (d) => (d && d.extract) || Extract;
  let legacyLoading = null;
  function legacyExtract() {
    if (window.ExtractLegacy) return Promise.resolve(window.ExtractLegacy);
    if (!legacyLoading) {
      legacyLoading = new Promise((res, rej) => {
        const sc = document.createElement('script');
        sc.src = 'js/extract-legacy.js';
        sc.onload = () => (window.ExtractLegacy ? res(window.ExtractLegacy) : rej(new Error('extract-legacy')));
        sc.onerror = () => { legacyLoading = null; rej(new Error('extract-legacy')); };
        document.head.appendChild(sc);
      });
    }
    // (module absent, copie partielle de l'app : la découpe d'aujourd'hui, au mieux)
    return legacyLoading.catch((e) => { console.warn('ancienne découpe indisponible', e); return Extract; });
  }
  function applyOrientation(d) {
    const deg = effectiveOrient(d);
    if (deg === d.orientDeg) return false;
    d.orientDeg = deg;
    if (deg === 0) d.analysis = d.base;
    else {
      const a = withCut(d, () => EX(d).rotated(d.base, deg));
      // la page tournée garde la découpe ou le fond décidés pour la page droite (et son recadrage)
      a.kind = d.base.kind;
      if (d.crop) a.texture = null;
      d.analysis = a;
    }
    if (!d.part) d.thumb = thumbOf(d.analysis.page); // (un sujet d'une feuille garde sa vignette)
    preparePieces(d.analysis.pieces, d);
    if (d.analysis.pieces) curateDrawing(d);
    ensureMaterial(d);
    return true;
  }

  // L'image de travail d'origine d'un dessin : gardée en mémoire, ou relue de son fichier à la
  // résolution de travail (téléphone, page rouverte) ; null si rien ne permet de la retrouver
  async function originalOf(d) {
    if (d.original) return d.original;
    if (!d.source) return null;
    try { return (await renderSource(d.source, d.srcLong)).canvas; } catch (e) { console.warn('image d’origine illisible', e); return null; }
  }
  // Photo sur une surface : bascule entre le dessin détouré et la photo entière.
  // mode : 'auto' (sol reconnu automatiquement), 'force' (retrait demandé par l'utilisateur), 'keep' (photo entière)
  // opts.inPlace (fiche du dessin) : l'œuvre affichée garde tout le reste ; le dessin y est remplacé à
  // sa place (voir swapInPlace), un pas de Défaire. Sans : les propositions sont refaites.
  async function setPhotoMode(d, mode, opts) {
    if (d.photoMode === mode) return;
    const orig = await originalOf(d);
    if (!orig) return;
    const a = withCut(d, () => EX(d).analyze(orig, 0, { photo: mode !== 'keep', force: mode === 'force' }));
    if (mode !== 'keep' && !a.photo) { notice(tr('Impossible de séparer un dessin de cette image : le dessin doit occuper une partie seulement de la photo, le reste montrant la surface.')); d.photoDebug = Extract.removeSurface.debug; refreshLists(); return; }
    const comp = opts && opts.inPlace && state.comp ? state.comp : null;
    const before = roleOf(d);
    let zone = null;
    if (comp) {
      commit();
      touched();
      zone = drawingZone(comp, d);
      comp.items = comp.items.filter((L) => !(L.piece && L.piece.drawing === d));
      comp.bg = comp.bg.filter((L) => L.paper || pageDrawing(L) !== d);
      state.selected = null;
      state.bgCache = null;
    }
    d.photoMode = mode;
    d.base = a; d.analysis = a; d.orientDeg = 0;
    d.photo = a.photo || null;
    d.thumb = thumbOf(a.page);
    preparePieces(a.pieces, d);
    if (a.pieces) curateDrawing(d);
    // (posé sur l'œuvre, il y reste : il garde son rôle si la nouvelle analyse le mettait de côté)
    if (comp && zone && before !== 'off' && roleOf(d) === 'off') d.role = before;
    ensureMaterial(d);
    if (comp) {
      if (zone) swapInPlace(comp, d, zone); else if (roleOf(d) !== 'off') putBack(d);
      state.pinned = comp;
      refreshLists();
      regenerate({ noCommit: true });
      return;
    }
    planCoverage();
    state.pinned = null;
    refreshLists();
    regenerate();
  }
  // Rôle choisi dans la fiche. Sur l'œuvre affichée, rien d'autre ne bouge : le dessin y change sur
  // place (ses découpes deviennent sa page de fond à la même place, ou l'inverse ; Ignoré le retire),
  // un pas de Défaire ; un dessin de « Non utilisé » y revient. Sans œuvre, les propositions sont refaites.
  function setRole(d, role) {
    const comp = state.comp;
    if (!comp) {
      d.role = role;
      ensureMaterial(d);
      state.pinned = null;
      refreshLists();
      regenerate();
      return;
    }
    if (role === roleOf(d)) { d.role = role; refreshLists(); return; }
    commit();
    touched();
    const zone = drawingZone(comp, d);
    if (zone) {
      comp.items = comp.items.filter((L) => !(L.piece && L.piece.drawing === d));
      comp.bg = comp.bg.filter((L) => L.paper || pageDrawing(L) !== d);
      state.selected = null;
      state.bgCache = null;
    }
    d.role = role;
    ensureMaterial(d);
    const pieces = d.analysis.pieces;
    if (role === 'cutout' && pieces && !pieces.some((p) => p.enabled)) pieces.forEach((p) => { p.enabled = true; });
    if (!zone) { if (role !== 'off') putBack(d); else refreshLists(); return; } // (de « Non utilisé », ou pas sur l'œuvre)
    if (role !== 'off') swapInPlace(comp, d, zone);
    state.pinned = comp;
    refreshLists();
    render();
    updateExportInfo();
    updateLabel();
    regenerate({ noCommit: true });
  }
  // La place d'un dessin sur l'œuvre : le rectangle qui contient tous ses calques, l'inclinaison et
  // la case (Galerie, Pop art) du plus grand
  function drawingZone(comp, d) {
    const Ls = comp.items.filter((L) => L.piece && L.piece.drawing === d).concat(comp.bg.filter((L) => !L.paper && pageDrawing(L) === d));
    if (!Ls.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    Ls.forEach((L) => {
      const c = Math.abs(Math.cos(L.rot || 0)), sn = Math.abs(Math.sin(L.rot || 0));
      const hw = (L.w * c + L.h * sn) / 2, hh = (L.w * sn + L.h * c) / 2;
      x0 = Math.min(x0, L.x - hw); x1 = Math.max(x1, L.x + hw); y0 = Math.min(y0, L.y - hh); y1 = Math.max(y1, L.y + hh);
    });
    const big = Ls.reduce((m, L) => (L.w * L.h > m.w * m.h ? L : m));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, rot: big.rot || 0, frame: big.frame };
  }
  // Le dessin refait (photo détourée ou gardée entière) reprend la place qu'il avait : ses découpes,
  // dans leur disposition sur la feuille, tiennent dans le même rectangle, avec la même inclinaison
  // (dans sa case pour la Galerie et le Pop art) ; une page de fond s'y pose de même
  function swapInPlace(comp, d, zone) {
    const role = roleOf(d), a = d.analysis, k = scale();
    const rot = zone.rot, cs = Math.cos(rot), sn = Math.sin(rot);
    const fitIn = (srcs) => {
      const U = srcs.reduce((u, r) => ({ x0: Math.min(u.x0, r.x), y0: Math.min(u.y0, r.y), x1: Math.max(u.x1, r.x + r.w), y1: Math.max(u.y1, r.y + r.h) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
      const f = Math.min(zone.w / (U.x1 - U.x0), zone.h / (U.y1 - U.y0)); // cm sur l'œuvre par pixel de page
      const ux = (U.x0 + U.x1) / 2, uy = (U.y0 + U.y1) / 2;
      return (r) => {
        const dx = (r.x + r.w / 2 - ux) * f, dy = (r.y + r.h / 2 - uy) * f;
        return { x: zone.x + dx * cs - dy * sn, y: zone.y + dx * sn + dy * cs, w: r.w * f, h: r.h * f };
      };
    };
    if (role === 'cutout' && a.pieces && a.pieces.length) {
      let ps = a.pieces.filter((p) => p.enabled);
      if (!ps.length) return;
      if (zone.frame !== undefined) ps = [ps.reduce((m, p) => (p.frac > m.frac ? p : m))]; // (une case, un dessin)
      const at = fitIn(ps.map((p) => p.src));
      ps.forEach((p) => {
        sizePiece(p, k);
        const g = at(p.src);
        const L = { kind: 'piece', piece: p, x: g.x, y: g.y, w: g.w, h: g.h, rot, flip: false, scale: g.w / p.wcm };
        if (zone.frame !== undefined) L.frame = zone.frame;
        comp.items.push(L);
        p.placed = true;
      });
    } else if (role === 'texture' && a.texture && takesPages(comp)) {
      const t = a.texture, at = fitIn([{ x: 0, y: 0, w: t.canvas.width, h: t.canvas.height }]);
      const g = at({ x: 0, y: 0, w: t.canvas.width, h: t.canvas.height });
      const c = cmPerPx(d) * (printMode() ? state.bgScale || k : k), pw = t.canvas.width * c, ph = t.canvas.height * c;
      const L = { kind: 'bg', panel: true, whole: true, src: t.canvas, drawing: d, pageW: pw, pageH: ph, sx: 0, sy: 0, sw: t.canvas.width, sh: t.canvas.height, x: g.x, y: g.y, w: g.w, h: g.h, rot, flip: false, clip: null, scale: g.w / pw, manual: true };
      if (zone.frame !== undefined) L.frame = zone.frame;
      comp.bg.push(L);
    }
    render();
    updateExportInfo();
    updateLabel();
  }

  function applyOrientations() {
    let changed = false;
    state.drawings.forEach((d) => { if (applyOrientation(d)) changed = true; });
    if (changed) refreshLists();
  }

  const fmt = (v) => (Math.round(v * 10) / 10).toLocaleString(I18n.locale);

  // ---------- Dessins & pièces ----------

  const ROLES = ['cutout', 'texture', 'off'];
  const ROLE_LABEL = { cutout: tr('découpe'), texture: tr('fond'), off: tr('ignoré') };
  const roleLabel = (d) => (roleOf(d) === 'off' && d.role === 'auto' ? tr('de côté') : ROLE_LABEL[roleOf(d)]);
  const asideDrawings = () => state.drawings.filter((d) => d.role === 'auto' && d.auto === 'off');

  // Rôle d'un dessin : choix de l'utilisateur, sinon celui du directeur artistique (Claude),
  // sinon celui de l'analyse d'image.
  function roleOf(d) { return roleAuto(d); }
  function roleAuto(d) {
    if (d.role !== 'auto') return d.role;
    // un dessin photographié sur un sol et détouré est toujours une découpe (jamais une page entière) ;
    // une feuille photographiée puis redressée est traitée comme un scan
    if (d.photo && !d.photo.sheet && d.photoMode !== 'keep') return 'cutout';
    if (d.auto) return d.auto; // choix du plan de couverture
    if (d.ai) return d.ai.role === 'fond' ? 'texture' : 'cutout';
    // Un dessin au crayon gris (souvent avec du texte) se découpe mal : on le colle en page entière.
    if (d.analysis.kind === 'cutout' && pale(d)) return 'texture';
    return d.analysis.kind;
  }

  /*
   * Plan de couverture : la toile doit être remplie en entier avec le papier disponible.
   * On note chaque dessin comme fond (page couverte de peinture, colorée, grande, sujet peu lisible)
   * et on passe en fond, par ordre de mérite, autant de dessins qu'il faut pour que la surface
   * des pages de fond dépasse la toile à l'échelle choisie.
   */
  function bgMerit(d) {
    const a = d.analysis;
    const painted = 1 - (a.paperFrac === undefined ? 0.5 : a.paperFrac); // part de la page peinte
    // (indicateurs sur une petite copie : la texture pleine n'est faite que pour un vrai fond)
    const t = a.texture || a.texStats || (a.texStats = Extract.textureStats(a.page));
    const ps = a.pieces || [];
    const main = ps.reduce((x, b) => (!x || b.frac > x.frac ? b : x), null);
    const subject = main ? main.frac * (0.3 + main.colorful) : 0; // force du sujet à découper
    const ai = d.ai ? (d.ai.role === 'fond' ? 0.35 : -0.15 * (d.ai.importance || 1)) : 0;
    // un bon fond : peint en larges aplats colorés (calme), grand ; une page chargée de petits
    // motifs reste une découpe, où ses détails sont un atout
    const calm = t.calm === undefined ? 0.5 : t.calm;
    // le calme ne compte qu'allié à la couleur : une feuille blanche est calme mais n'est pas un fond
    const flatColour = painted * (0.4 + 0.6 * calm) * (0.3 + 1.2 * (t.colorful || 0));
    return flatColour * 1.8 + Math.min(1, d.sizeCm / 42) * 0.3 - subject * 1.5 + ai;
  }

  function pageAreaCm2(d) {
    const a = d.analysis.page;
    const c = cmPerPx(d);
    return a.width * c * a.height * c;
  }

  // part de sa boîte qu'une découpe remplit vraiment (d'après son masque) : un bonhomme filiforme ou une
  // étoile n'en couvrent qu'un tiers, un visage ou une maison presque tout
  function pieceFill(p) {
    if (p.fillOf !== p.hit) { let fill = 0; for (let i = 0; i < p.hit.data.length; i++) fill += p.hit.data[i]; p.fill = fill / p.hit.data.length; p.fillOf = p.hit; }
    return p.fill;
  }
  function paperAreas(drawings) {
    let bgArea = 0, pieceArea = 0;
    drawings.forEach((d) => {
      if (roleOf(d) === 'texture') { bgArea += pageAreaCm2(d); return; }
      if (roleOf(d) !== 'cutout') return;
      (d.analysis.pieces || []).filter((p) => p.enabled).forEach((p) => {
        const c = cmPerPx(d);
        pieceArea += p.canvas.width * c * p.canvas.height * c * pieceFill(p);
      });
    });
    return { bgArea, pieceArea };
  }

  /*
   * Plan de couverture, à taille réelle. Le papier de fond doit couvrir la toile avec 15 % de
   * recouvrement, et les découpes en couvrir environ la moitié (réglage « densité »).
   *  - toile automatique : on passe en fond, par ordre de mérite, juste assez de pages pour que
   *    le fond suffise aux découpes, et la toile prend la taille du fond ;
   *  - toile imposée : on passe en fond juste assez de pages pour la couvrir, et on dit s'il manque du papier.
   */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // Densité au maximum : tous les dessins chargés doivent être pris en compte.
  const allIn = () => Number($('density').value) >= 1.79;

  // valeur du choix de toile ; pickCanvas y substitue un instant la toile « adaptée aux dessins »
  // (absente de la liste, elle ne sert qu'à mesurer la surface idéale)
  const formatValue = () => state.formatProbe || $('format').value;
  function planCoverage() {
    const v = formatValue();
    const frame = v.startsWith('cadre:');
    const auto = v.startsWith('auto:') || frame;
    // atelier Toile : le curseur fixe le nombre de dessins (toileKeep), l'air laissé autour change peu
    const density = printMode() ? Number($('density').value) : toileAir();
    const keep = printMode() ? 1 : toileKeep();
    const cands = state.drawings.filter((d) => d.role === 'auto');
    cands.forEach((d) => { d.auto = null; });
    // une feuille pâle (crayon gris, texte) ne se découpe pas : elle est toujours un papier de fond
    // Sur l'exemple de référence, le fond n'est fait que de pages colorées : les feuilles pâles
    // (crayon gris, texte) sont mises de côté par défaut.
    const paleOnes = cands.filter((d) => d.analysis.kind === 'cutout' && pale(d));
    // feuilles pâles : mises de côté par défaut ; au-delà de la mi-course du curseur de densité, elles
    // rejoignent le fond progressivement (les plus colorées d'abord), toutes au maximum
    const t = (Number($('density').value) - 0.5) / 1.3;
    // une feuille pâle où Claude reconnaît un vrai sujet (nuage, bonhomme au crayon) se découpe
    // comme les autres
    const recognised = (d) => d.ai && d.ai.role === 'decoupe' && !d.ai.texte && d.ai.sujet;
    paleOnes.filter(recognised).forEach((d) => { d.auto = 'cutout'; ensureMaterial(d); });
    const paleLeft = paleOnes.filter((d) => !recognised(d));
    {
      // une feuille pâle a un fond blanc : quand elle entre dans l'œuvre, c'est découpée (ses sujets
      // posés), jamais en fond ; au maximum du curseur, toutes entrent (une page qui n'est que de
      // l'écriture reste de côté)
      const share = allIn() ? 1 : clamp((t - 0.5) / 0.5, 0, 1);
      const nPaleLeft = Math.round(paleLeft.length * share);
      const colorfulOf = (d) => { const a = d.analysis; return (a.texture || a.texStats || (a.texStats = Extract.textureStats(a.page))).colorful || 0; };
      paleLeft.slice().sort((a, b) => colorfulOf(b) - colorfulOf(a))
        .forEach((d, i) => {
          if (i >= nPaleLeft) { d.auto = 'off'; return; }
          if (d.textOnly === undefined) d.textOnly = Extract.textOnly(d.analysis.page);
          const text = d.ai && d.ai.texte !== undefined ? d.ai.texte : d.textOnly;
          d.auto = text ? 'off' : 'cutout';
          if (d.auto === 'cutout') ensureMaterial(d);
        });
      state.paleCount = paleLeft.filter((d) => d.auto === 'off').length;
    }
    // seules les pages franchement peintes (plus de la moitié de la feuille couverte) peuvent faire le
    // fond ; une feuille au fond majoritairement blanc est toujours découpée : ses personnages et ses
    // objets sont posés sur l'œuvre, jamais la feuille entière collée derrière
    const bgEligible = (d) => {
      const a = d.analysis;
      const painted = 1 - (a.paperFrac === undefined ? 0.5 : a.paperFrac);
      // un sujet net et coloré (une bougie photographiée sur du parquet) reste une découpe
      const main = (a.pieces || []).reduce((x, b) => (!x || b.frac > x.frac ? b : x), null);
      if (a.kind === 'cutout' && (a.paperFrac || 0) >= 0.3 && main && main.frac > 0.25 && main.colorful > 0.35) return false;
      return painted >= 0.5;
    };
    // atelier Impression : le fond est un aplat uni ; seules les pages très colorées, peintes en
    // larges étendues (un paysage, un ciel, une mer), s'y collent en fond — toutes celles-là, d'office
    const printBg = (d) => {
      const a = d.analysis;
      if (d.ai && d.ai.role === 'fond') return true;
      const painted = 1 - (a.paperFrac === undefined ? 0.5 : a.paperFrac);
      const t = a.texture || a.texStats || (a.texStats = Extract.textureStats(a.page));
      return painted >= 0.55 && (t.colorful || 0) >= 0.25 && (t.calm === undefined ? 0.5 : t.calm) >= 0.4 && bgMerit(d) > 0;
    };
    const eligible = (d) => bgEligible(d) && (!printMode() || printBg(d));
    const rest = cands.filter((d) => !paleOnes.includes(d));
    rest.forEach((d) => { if (!eligible(d) || (d.photo && !d.photo.sheet && d.photoMode !== 'keep')) d.auto = 'cutout'; });
    const ranked = rest.filter(eligible).sort((a, b) => bgMerit(b) - bgMerit(a));
    const forcedBg = state.drawings.filter((d) => d.role === 'texture').reduce((sum, d) => sum + pageAreaCm2(d), 0);
    const minBg = ranked.length ? Math.min(ranked.length, Math.max(2, ranked.filter((d) => d.auto === 'texture' || d.analysis.kind === 'texture').length)) : 0;
    let chosen = { nBg: minBg, area: 7000 };
    if (auto) {
      const fr = frame ? v.slice(6).split('x').map(Number) : null;
      const ratio = frame ? fr[0] / fr[1] : Number(v.slice(5)) || 1.4;
      const r = Math.max(ratio, 1 / ratio); // indépendant de l'orientation
      // la plus grande page de fond doit tenir entière sur la toile (on ne la découpe pas) :
      // surface minimale de toile pour que ses deux côtés y tiennent, au ratio choisi
      const bgMin = () => {
        let long = 0, short = 0;
        state.drawings.forEach((d) => {
          if (roleOf(d) !== 'texture') return;
          const a = d.analysis.page, c = cmPerPx(d);
          long = Math.max(long, Math.max(a.width, a.height) * c + 1);
          short = Math.max(short, Math.min(a.width, a.height) * c + 1);
        });
        return { long, short, area: Math.max((long * long) / r, short * short * r) };
      };
      for (let nBg = minBg; nBg <= ranked.length; nBg++) {
        ranked.forEach((d, i) => { d.auto = i < nBg ? 'texture' : 'cutout'; });
        const { bgArea, pieceArea } = paperAreas(state.drawings);
        const m = bgMin();
        const canvasArea = bgArea / 1.5; // les pages entières se chevauchent franchement (≈ 1/3 de recouvrement)
        chosen = { nBg, area: canvasArea, min: m };
        // assez de papier pour couvrir aussi la toile élargie par la plus grande page, et de la place pour les découpes
        if ((canvasArea >= m.area * 0.85 && pieceArea * keep <= 0.5 * density * canvasArea) || nBg >= ranked.length) break;
      }
      state.canvasArea = Math.max(chosen.area, 900);
      state.bgMin = chosen.min;
      state.paperArea = paperAreas(state.drawings).bgArea;
      state.coverage = 1.5;
    } else {
      const [w, h] = v.split('x').map(Number);
      const canvasArea = w * h;
      let nBg = minBg;
      for (; nBg <= ranked.length; nBg++) {
        ranked.forEach((d, i) => { d.auto = i < nBg ? 'texture' : 'cutout'; });
        const { bgArea } = paperAreas(state.drawings);
        if (bgArea >= canvasArea * 1.3) break;
      }
      chosen = { nBg: Math.min(nBg, ranked.length) };
      ranked.forEach((d, i) => { d.auto = i < chosen.nBg ? 'texture' : 'cutout'; });
      state.coverage = paperAreas(state.drawings).bgArea / canvasArea;
    }
    if (printMode()) chosen.nBg = ranked.length; // impression : toutes les pages d'étendues colorées en fond
    ranked.forEach((d, i) => { d.auto = i < chosen.nBg ? 'texture' : 'cutout'; });
    ranked.forEach((d) => ensureMaterial(d));
  }

  function pale(d) {
    const ps = (d.analysis.pieces || []).filter((p) => !p.hand);
    const main = ps.reduce((a, b) => (!a || b.frac > a.frac ? b : a), null);
    return !main || main.colorful < 0.1;
  }

  function ensureMaterial(d) {
    const a = d.analysis;
    const role = roleOf(d);
    if (role === 'cutout' && !a.pieces) {
      a.pieces = withCut(d, () => EX(d).recut(a));
      preparePieces(a.pieces, d);
    }
    if (role === 'texture' && !a.texture) buildTexture(d);
  }

  /*
   * Recadrage d'une page de fond (fiche du dessin, « Recadrer la page ») : d.crop, en fractions de la
   * page droite (avant l'orientation automatique) ; null : le cadrage d'origine, la page moins un
   * liseré de 1,5 % (ombres, bord de feuille). La page de fond en est refaite ; sur l'œuvre et dans
   * les autres propositions, elle garde son échelle et la partie gardée reste à sa place.
   */
  const CROP0 = { x: 0.015, y: 0.015, w: 0.97, h: 0.97 };
  // un cadre (fractions de page) tourné avec la page, dans le sens de Extract.rotateCanvas
  function turnRect(r, deg) {
    deg = ((deg % 360) + 360) % 360;
    if (deg === 90) return { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w };
    if (deg === 180) return { x: 1 - r.x - r.w, y: 1 - r.y - r.h, w: r.w, h: r.h };
    if (deg === 270) return { x: r.y, y: 1 - r.x - r.w, w: r.h, h: r.w };
    return { x: r.x, y: r.y, w: r.w, h: r.h };
  }
  // le cadrage de la page telle qu'elle est tournée (null : celui d'origine)
  const cropOf = (d) => (d.crop ? turnRect(d.crop, d.orientDeg || 0) : null);
  const textureOf = (d, page) => EX(d).textureFrom(page, cropOf(d));
  function buildTexture(d) {
    const a = d.analysis;
    a.texture = textureOf(d, a.page);
    d.cropThumb = d.crop ? thumbOf(a.texture.canvas) : null;
    return a.texture;
  }
  // la vignette d'un dessin : sa page de fond recadrée, s'il y a lieu
  const thumbFor = (d) => (d.cropThumb && roleOf(d) === 'texture' ? d.cropThumb : d.thumb);
  const allComps = () => [...new Set([state.comp, state.pinned].concat((state.proposals || []).map((pr) => pr.comp)).filter(Boolean))];

  // Calques d'une page de fond dont le cadrage passe de « from » à « to » (fractions de la page) :
  // même échelle ; une page montrée entière le reste, la partie gardée à sa place sur la toile (au
  // centre de sa case dans la Galerie, sans en déborder) ; une bande de page garde ce qu'elle
  // montrait, dans le nouveau cadre
  function fitPageLayers(d, oldT, newT, from, to, comps) {
    const ow = oldT.canvas.width, oh = oldT.canvas.height, nw = newT.canvas.width, nh = newT.canvas.height;
    comps.forEach((comp) => comp.bg.forEach((L) => {
      if (L.paper || L.patch || L.src !== oldT.canvas) return;
      const sx = L.sx || 0, sy = L.sy || 0, sw = L.sw || ow, sh = L.sh || oh;
      const P = { x: from.x + (sx / ow) * from.w, y: from.y + (sy / oh) * from.h, w: (sw / ow) * from.w, h: (sh / oh) * from.h };
      let V = to;
      if (!(sx <= 1 && sy <= 1 && sw >= ow - 1 && sh >= oh - 1)) {
        const x0 = Math.max(P.x, to.x), y0 = Math.max(P.y, to.y), x1 = Math.min(P.x + P.w, to.x + to.w), y1 = Math.min(P.y + P.h, to.y + to.h);
        if (x1 - x0 > 0.01 && y1 - y0 > 0.01) V = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      }
      const ux = L.w / P.w, uy = L.h / P.h; // cm sur la toile par fraction de page
      let w = V.w * ux, h = V.h * uy, m = 1;
      const fr = L.frame !== undefined && comp.frames ? comp.frames[L.frame] : null;
      if (fr) {
        const side = Math.min(fr.w, fr.h), pad = Math.min(1.6, Math.max(0.25, side * 0.12));
        m = Math.min(1, (side - 2 * pad) / Math.max(w, h));
        w *= m; h *= m;
      } else {
        let dx = (V.x + V.w / 2 - (P.x + P.w / 2)) * ux;
        const dy = (V.y + V.h / 2 - (P.y + P.h / 2)) * uy;
        if (L.flip) dx = -dx;
        const rot = L.rot || 0;
        L.x += dx * Math.cos(rot) - dy * Math.sin(rot);
        L.y += dx * Math.sin(rot) + dy * Math.cos(rot);
      }
      if (L.clip) L.clip = L.clip.map(([x, y]) => [(x * w) / L.w, (y * h) / L.h]);
      if (L.pageW) { L.pageW *= (to.w / from.w) * m; L.pageH *= (to.h / from.h) * m; }
      Object.assign(L, { src: newT.canvas, drawing: d, w, h, sx: ((V.x - to.x) / to.w) * nw, sy: ((V.y - to.y) / to.h) * nh, sw: (V.w / to.w) * nw, sh: (V.h / to.h) * nh });
    }));
  }
  // Nouveau cadrage (fractions de la page tournée ; null : celui d'origine) : un pas de Défaire
  function setCrop(d, rect) {
    const same = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 1e-4);
    if (rect && same(rect, CROP0)) rect = null;
    const from = cropOf(d) || CROP0, to = rect || CROP0;
    if (same(from, to)) return;
    if (state.comp) { commit(); touched(); }
    const old = d.analysis.texture;
    d.crop = rect ? turnRect(rect, -(d.orientDeg || 0)) : null;
    if (d.base) d.base.texture = null;
    d.analysis.texture = null;
    const t = buildTexture(d);
    if (old) fitPageLayers(d, old, t, from, to, allComps());
    state.bgCache = null;
    refreshLists();
    renderProposals();
    render();
    updateExportInfo();
    refreshActiveThumb();
  }

  // le rang d'une pièce parmi les découpes de sa page (pour la retrouver dans une découpe refaite) ;
  // un sujet d'une feuille découpée en plusieurs dessins : son rang sur la feuille entière
  function pieceIndex(d, p) {
    const k = (d.analysis.pieces || []).indexOf(p.copyOf || p);
    return k >= 0 && d.part ? d.part.index : k;
  }
  function preparePieces(pieces, d) {
    // un sujet d'une feuille découpée en plusieurs dessins (splitSheet) : une découpe refaite sur la
    // feuille entière ne lui rend que sa découpe à lui, celle qui recouvre le mieux sa place
    if (d.part && pieces && pieces.length > 1) {
      const P = d.analysis && d.analysis.page, W = (P && P.width) || 1, H = (P && P.height) || 1, r = d.part;
      const cover = (q) => {
        const ox = Math.min(r.x + r.w, (q.src.x + q.src.w) / W) - Math.max(r.x, q.src.x / W), oy = Math.min(r.y + r.h, (q.src.y + q.src.h) / H) - Math.max(r.y, q.src.y / H);
        const o = Math.max(0, ox) * Math.max(0, oy);
        return o / (r.w * r.h + (q.src.w / W) * (q.src.h / H) - o);
      };
      const best = pieces.reduce((m, q) => (cover(q) > cover(m) ? q : m));
      pieces.forEach((q) => { if (q !== best && q.canvas !== best.canvas) Extract.release(q.canvas); });
      pieces.splice(0, pieces.length, best);
    }
    (pieces || []).forEach((p) => {
      p.id = ++state.seq;
      p.enabled = true;
      p.drawing = d;
      p.thumb = thumbOf(p.canvas, 120, true);
    });
  }

  /*
   * Tous les dessins entrent dans l'œuvre : chaque dessin découpé apporte son sujet principal
   * (sa plus grande pièce), plus ses autres sujets exploitables (colorés, pas des traits fins).
   */
  // Tous les sujets d'un dessin entrent par défaut : le principal (sa plus grande pièce) et chaque
  // autre élément qui ressemble à un sujet (coloré, au moins 4 cm) : personnages, nuages, soleils…
  // L'utilisateur peut en désactiver, et Claude écarte les fragments s'il a pu les regarder.
  function curateDrawing(d) {
    const ps = d.analysis.pieces || [];
    // (le doigt qui tenait la feuille, voir Extract.cutPieces : jamais le sujet principal, jamais posé d'office)
    const main = ps.reduce((a, b) => (b.hand ? a : !a || b.frac > a.frac ? b : a), null) || ps.reduce((a, b) => (!a || b.frac > a.frac ? b : a), null);
    const c = cmPerPx(d);
    // (seuil large : un nuage au crayon gris ou un petit bonhomme sont peu colorés mais sont des sujets)
    const ar = (p) => p.canvas.width / p.canvas.height;
    const inked = (p) => p.colorful >= 0.04 || (p.inkDark || 0) >= 0.25 || (p.inkSat || 0) >= 0.25;
    const subject = (p) => p.frac > 0.002 && inked(p) && Math.min(ar(p), 1 / ar(p)) > 0.12 && Math.max(p.canvas.width, p.canvas.height) * c >= 3;
    ps.forEach((p) => { p.enabled = subject(p) && !p.hand; p.main = false; });
    if (main) { main.enabled = true; main.main = true; }
    // Claude a regardé chaque élément découpé : on garde tout ce qu'il reconnaît comme un vrai sujet
    // (personnage, nuage, soleil, animal…), même petit, et on écarte les fragments ; le sujet principal
    // reste si rien d'autre ne tient
    if (ps.some((p) => p.ai)) {
      ps.forEach((p) => { if (p.ai) p.enabled = p.ai.garder && !p.hand; });
      if (main && !ps.some((p) => p.enabled)) main.enabled = true;
    }
  }

  function curate() {
    state.drawings.forEach(curateDrawing);
  }

  // Un bon sujet : assez grand, coloré (les traits de crayon gris et les textes passent après),
  // et pas un simple trait fin.
  function eligible(p) {
    const ar = p.canvas.width / p.canvas.height;
    return p.frac > 0.006 && (p.colorful >= 0.15 || (p.inkDark || 0) >= 0.25) && Math.min(ar, 1 / ar) > 0.15;
  }

  function rank(p) {
    return Math.sqrt(p.frac) * Math.pow(p.colorful, 1.3);
  }

  function activePieces() {
    return state.drawings.filter((d) => roleOf(d) === 'cutout').flatMap((d) => d.analysis.pieces || []);
  }

  // Bandeau des feuilles mises de côté (pâles : crayon gris, texte), avec leurs numéros.
  function renderAside() {
    const box = $('aside-note');
    if (!box) return;
    const list = asideDrawings();
    box.hidden = !list.length;
    if (!list.length) return;
    const nums = list.map((d) => state.drawings.indexOf(d) + 1);
    box.innerHTML = `<b>${tr`${list.length} feuille${list.length > 1 ? 's' : ''} mise${list.length > 1 ? 's' : ''} de côté`}</b> ${tr`— pâles (crayon gris, texte), comme sur l’œuvre de référence : dessins n° ${nums.join(', ')}.`}
      ${tr('Elles n’apparaissent pas dans l’œuvre ni dans le guide. Pour en garder une en découpe, ouvrez-la et choisissez « découpe ».')}`;
  }

  // ---------- Qualité pour l'impression (js/quality.js) ----------

  // seulement pour le tableau imprimé : en collage avec les originaux, rien n'est imprimé, donc aucune
  // alerte de définition (pastille, bandeau, fiche, rappel à l'export)
  const qualityOf = (d) => (window.Quality && printMode() ? Quality.assess(Object.assign({}, d, { auto: d.auto })) : { level: 'ok', issues: [] });
  // la seule pastille des vignettes : l'alerte de qualité (point d'exclamation orange « à vérifier », rouge
  // « insuffisante »), sur les dessins posés de l'œuvre imprimée ; le détail est dans l'infobulle et la fiche
  function qualityBadge(d) {
    if (roleOf(d) === 'off') return '';
    const q = qualityOf(d);
    if (q.level === 'ok') return '';
    return `<i class="q ${q.level}" title="${esc(q.issues.map((x) => x.title).join(' · '))}" aria-label="${esc(q.level === 'bad' ? tr('Qualité insuffisante pour l’impression') : tr('Qualité à vérifier'))}">!</i>`;
  }
  // dans la fiche : les titres seulement (« Définition trop faible pour l'impression »…) ; le détail
  // et le conseil restent lisibles en infobulle
  function qualityBlock(d) {
    const q = qualityOf(d);
    if (q.level === 'ok') return '';
    return `<div class="quality ${q.level}">${q.issues.map((x) => `<p title="${esc(`${x.text} ${x.tip}`)}"><b>${esc(x.title)}</b></p>`).join('')}
      <button type="button" class="btn btn-sm quality-replace" data-replace title="${tr('Le nouveau fichier remplace ce dessin, à la même place sur l’œuvre')}"><svg class="ico"><use href="#i-upload"/></svg><span>${tr('Importer une meilleure version')}</span></button></div>`;
  }

  /*
   * « Importer une meilleure version » (fiche d'un dessin à la qualité insuffisante) : le nouveau
   * fichier prend la place du dessin, dans la liste et sur l'œuvre. Chaque découpe posée est remplacée
   * par celle du nouveau dessin au même endroit de la feuille, au même centre, avec la même
   * inclinaison et la même taille ; une page de fond garde son cadrage. Le dessin garde sa taille
   * réelle, son rôle et son orientation ; les autres dessins ne bougent pas.
   */
  async function replaceDrawing(d, file) {
    const i = state.drawings.indexOf(d);
    if (i < 0 || !file) return;
    const before = new Set(state.drawings);
    const sizes0 = new Map(state.drawings.map((x) => [x, [x.sizeCm, x.sizeMode]]));
    const comp = state.comp;
    await importFiles([file], null, { replace: true, quiet: true });
    const added = state.drawings.filter((x) => !before.has(x));
    if (!added.length) { refreshLists(); return; } // (fichier illisible ou déjà dans l'atelier : la note le dit)
    const nd = added[0]; // (un PDF de plusieurs pages : la première)
    state.drawings = state.drawings.filter((x) => before.has(x) && x !== d);
    state.drawings.splice(i, 0, nd);
    sizes0.forEach(([cm, mode], x) => { x.sizeCm = cm; x.sizeMode = mode; });
    Object.assign(nd, { sizeCm: d.sizeCm, sizeMode: 'manual', role: d.role === 'auto' ? roleOf(d) : d.role, orient: d.orient, ai: d.ai || null });
    saveSize(nd);
    curateDrawing(nd);
    autoToneNew(nd);
    applyOrientations();
    ensureMaterial(nd);
    if (comp) {
      const cOld = cmPerPx(d), cNew = cmPerPx(nd);
      const centre = (p, page) => [(p.src.x + p.src.w / 2) / page.width, (p.src.y + p.src.h / 2) / page.height];
      const fresh = nd.analysis.pieces || [];
      const match = new Map();
      // la découpe du nouveau dessin au même endroit de la feuille (et de taille voisine)
      const pick = (op) => {
        if (match.has(op)) return match.get(op);
        const taken = new Set(match.values());
        const pool = fresh.filter((np) => !taken.has(np));
        const [ox, oy] = centre(op, d.analysis.page);
        let best = null, bd = Infinity;
        (pool.length ? pool : fresh).forEach((np) => {
          const [nx, ny] = centre(np, nd.analysis.page);
          const dd = Math.hypot(nx - ox, ny - oy) + 0.05 * Math.abs(Math.log(Math.max(np.frac, 1e-4) / Math.max(op.frac, 1e-4)));
          if (dd < bd) { bd = dd; best = np; }
        });
        match.set(op, best);
        return best;
      };
      comp.items = comp.items.filter((L) => {
        const p = L.piece;
        if (!p || p.drawing !== d) return true;
        let np = pick(p.copyOf || p);
        if (!np) return false;
        const f = L.w / (p.canvas.width * cOld); // (sa réduction ou son agrandissement sur l'œuvre)
        if (p.copyOf) np = copyPiece(np);
        np.enabled = true; np.placed = true;
        L.piece = np;
        L.w = np.canvas.width * cNew * f; L.h = np.canvas.height * cNew * f;
        return true;
      });
      comp.bg = comp.bg.filter((L) => {
        if (L.paper || pageDrawing(L) !== d) return true;
        const t = nd.analysis.texture;
        if (!t) return false;
        const kx = t.canvas.width / L.src.width, ky = t.canvas.height / L.src.height;
        Object.assign(L, { drawing: nd, src: t.canvas, sx: (L.sx || 0) * kx, sy: (L.sy || 0) * ky, sw: (L.sw || L.src.width) * kx, sh: (L.sh || L.src.height) * ky });
        return true;
      });
      state.pinned = comp;
      state.bgCache = null;
    }
    if (state.current === d) state.current = nd;
    state.selected = null;
    clearHistory(); // (les instantanés pointent vers l'ancien dessin)
    refreshLists();
    regenerate({ noCommit: true });
    saveStatus(tr`« ${nd.name} » remplace « ${d.name} », à la même place sur l’œuvre.`);
  }
  let replaceTarget = null;
  let openReplacePick = null; // (écran tactile : la fenêtre aux trois choix, en mode « remplacer » ; voir plus bas)
  function askReplace(d) {
    replaceTarget = d;
    if (openReplacePick && navigator.maxTouchPoints > 0) { openReplacePick(); return; }
    const input = $('replace-file');
    input.value = '';
    input.click();
  }
  ['replace-file', 'replace-photos', 'replace-docs'].forEach((id) => { $(id).onchange = (e) => { const f = e.target.files && e.target.files[0]; if (f && replaceTarget) replaceDrawing(replaceTarget, f); replaceTarget = null; }; });
  // bandeau dans Propositions et rappel au moment d'exporter
  function renderQuality() {
    const list = state.drawings.filter((d) => roleOf(d) !== 'off').map((d) => ({ d, q: qualityOf(d) })).filter((x) => x.q.level !== 'ok');
    const bad = list.filter((x) => x.q.level === 'bad').length;
    const box = $('quality-alert');
    // (le même texte rappelé dans la fenêtre « Ajouter au panier »)
    state.qualityText = !list.length ? ''
      : bad ? (bad === 1 ? tr('1 dessin risque d’être flou à l’impression.') : tr`${bad} dessins risquent d’être flous à l’impression.`) + (list.length > bad ? ' ' + (list.length - bad === 1 ? tr('1 autre à vérifier.') : tr`${list.length - bad} autres à vérifier.`) : '')
          : (list.length === 1 ? tr('1 dessin a une qualité à vérifier pour l’impression.') : tr`${list.length} dessins ont une qualité à vérifier pour l’impression.`);
    state.qualityBad = bad > 0;
    if (box) {
      box.hidden = !list.length;
      box.classList.toggle('bad', bad > 0);
      box.querySelector('span').textContent = state.qualityText;
    }
    const note = $('export-quality');
    if (note) {
      note.hidden = !bad;
      note.textContent = bad ? tr`Attention : ${bad} dessin(s) de l’œuvre seront flous en impression. Remplacez-les par un scan à 300 dpi ou une photo d’origine, ou choisissez une impression plus petite.` : '';
    }
    state.qualityList = list.map((x) => x.d);
  }

  function refreshLists() {
    pruneThumbs();
    syncImportStep();
    renderUncertain();
    renderSizeGate();
    renderAside();
    renderQuality();
    const dEl = $('drawings');
    dEl.innerHTML = '';
    // par type, dans l'ordre des plans : les fonds (arrière-plan), les découpes (premier plan), les ignorés
    const GROUPS = [['texture', tr('Arrière-plan')], ['cutout', tr('Premier plan')], ['off', tr('Non utilisé')]];
    // les pages de fond que la proposition affichée ne pose pas (Nuage : fond uni ; Pop art : des cases
    // de découpes ; ou une Galerie à court de cases) : la liste le dit, leurs vignettes sont grisées
    const comp = state.comp;
    const onArt = (d) => !comp || comp.bg.some((L) => !L.paper && pageDrawing(L) === d);
    const notPosed = new Set(state.drawings.filter((d) => roleOf(d) === 'texture' && !onArt(d)));
    // les découpes que la proposition affichée ne pose pas (curseur « Nombre de dessins » baissé, style
    // qui ne retient qu'une sélection) sont listées sous « Non utilisé », avec leur « + » ; leur rôle
    // ne change pas : le curseur remonté les repose
    const placed = (d) => !comp || comp.items.some((L) => L.piece.drawing === d) || onArt(d);
    const shownRole = (d) => { const r = roleOf(d); return r === 'cutout' && !placed(d) ? 'off' : r; };
    // une vignette par découpe : une feuille dont plusieurs sujets sont posés sur l'œuvre en a une
    // par sujet (pour qu'elle compte autant de dessins que l'œuvre), et un sujet retiré de l'œuvre
    // alors que d'autres de sa feuille y restent passe seul dans « Non utilisé », avec son « + »
    const base = (q) => q.copyOf || q;
    const posedPieces = (d) => (comp ? [...new Set(comp.items.filter((L) => L.piece && L.piece.drawing === d).map((L) => base(L.piece)))] : []);
    const entries = [];
    state.drawings.forEach((d, i) => {
      const role = shownRole(d);
      const posed = role === 'cutout' ? posedPieces(d) : [];
      if (posed.length >= 2) posed.forEach((pc, k) => entries.push({ d, i, role, piece: pc, first: k === 0 }));
      else entries.push({ d, i, role, piece: null, first: true });
      if (role === 'cutout' && comp) {
        (d.analysis.pieces || []).filter((pc) => pc.removed && !posed.includes(pc)).forEach((pc) => entries.push({ d, i, role: 'off', piece: pc, first: false, removed: true }));
      }
    });
    const grids = {};
    GROUPS.forEach(([role, name]) => {
      const n = entries.filter((e) => e.role === role).length;
      if (!n) return;
      const g = document.createElement('div');
      g.className = `drawings-group ${role}`;
      let note = '';
      if (role === 'texture' && notPosed.size) {
        const why = comp.style === 'nuage' ? tr('Nuage garde un fond uni, sans page.') : comp.style === 'popart' ? tr('le Pop art n’a que des cases de découpes.') : '';
        note = `<p class="group-note">${notPosed.size === n ? tr('Non posés dans la proposition affichée') : tr`${notPosed.size} sur ${n} non posés dans la proposition affichée`}${why ? ' : ' + why : '.'}</p>`;
      }
      g.innerHTML = `<h3>${name} <small>(${n})</small></h3>${note}<div class="grid"></div>`;
      dEl.appendChild(g);
      grids[role] = g.querySelector('.grid');
    });
    entries.forEach(({ d, i, role, piece, first, removed }) => {
      const el = document.createElement('div');
      el.className = `thumb ${role}${state.current === d ? ' current' : ''}${notPosed.has(d) ? ' unplaced' : ''}${piece ? ' piece' : ''}`;
      // (la vignette de la feuille, ou de son premier sujet, porte son rang ; les autres sujets, data-di)
      if (first) el.dataset.i = String(i); else el.dataset.di = String(i);
      el.title = (d.ai ? `${d.ai.sujet} — ${d.name}` : d.name) + (notPosed.has(d) ? ` — ${tr('non posé dans la proposition affichée')}` : '');
      // au clavier : un bouton (Entrée ou Espace ouvre sa fiche)
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', el.title);
      el.setAttribute('aria-pressed', state.current === d ? 'true' : 'false');
      el.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); el.click(); } };
      // (la vignette, avec pour seule pastille l'alerte de qualité : photo détourée, taille… sont dans sa fiche)
      el.appendChild(thumbImg(d, piece));
      if (role !== 'off') el.insertAdjacentHTML('beforeend', qualityBadge(d));
      el.onclick = () => {
        state.current = state.current === d && !piece ? null : d;
        // le dessin choisi est aussi sélectionné sur l'œuvre (cadre et poignée pour le tourner) ; la
        // vignette d'un sujet sélectionne ce sujet-là
        selectOnArt(state.current, piece);
        refreshLists();
        // téléphone : la fiche s'ouvre en haut du tiroir, agrandi pour qu'on la voie en entier ;
        // ordinateur : la fiche (au-dessus de la liste) remonte en haut du panneau, pour qu'on la voie
        // même quand la vignette cliquée est loin dans la liste
        if (state.current) showDetail();
      };
      // « Non utilisé » : un bouton « + » sur la vignette remet le dessin (ou ce sujet) sur l'œuvre (à
      // côté du bouton de la vignette, pas dedans)
      let item = el;
      if (role === 'off' && state.comp) {
        item = document.createElement('div');
        item.className = 'thumb-wrap';
        item.appendChild(el);
        const add = document.createElement('button');
        add.type = 'button';
        add.className = 'thumb-add';
        add.title = tr('Ajouter à l’œuvre');
        add.setAttribute('aria-label', tr`Ajouter « ${d.name} » à l’œuvre`);
        add.innerHTML = '<svg class="ico"><use href="#i-plus"/></svg>';
        add.onclick = () => (removed ? addPieceToArt(d, piece) : addToArt(d));
        item.appendChild(add);
        // la corbeille, dans l'angle opposé : le dessin quitte l'atelier (pas pour un seul sujet d'une
        // feuille dont d'autres sujets sont sur l'œuvre)
        if (!removed && state.drawings.length > 1) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'thumb-del';
          del.title = tr('Supprimer ce dessin de l’atelier');
          del.setAttribute('aria-label', tr`Supprimer « ${d.name} » de l’atelier`);
          del.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>';
          del.onclick = () => askDeleteDrawing(d);
          item.appendChild(del);
        }
      }
      (grids[role] || dEl).appendChild(item);
    });
    // (autant que de vignettes : un dessin par découpe)
    $('drawings-count').textContent = `(${entries.length})`;
    renderDetail();
  }

  function renderDetail() {
    const box = $('detail');
    const d = state.current;
    box.hidden = !d;
    if (!d) return;
    const role = roleOf(d);
    const k = scale();
    const ar = d.analysis.page.width / d.analysis.page.height;
    const longOnArt = d.sizeCm * k;
    const [aw, ah] = ar >= 1 ? [longOnArt, longOnArt / ar] : [longOnArt * ar, longOnArt];
    const idx = state.drawings.indexOf(d), n = state.drawings.length;
    // (un sujet d'une feuille découpée en plusieurs dessins : on règle la taille de la feuille entière)
    const sz = d.sheet || d;
    const std = SHEETS.find(([, cm]) => Math.abs(cm - sz.sizeCm) < 0.05);
    const main = mainPiece(d);
    // tableau imprimé : les dessins sont réduits pour tenir dans le cadre, leur taille réelle ne sert
    // à rien ; la fiche n'en propose pas le choix (ni la phrase sur la taille lue ou estimée)
    const print = printMode();
    box.innerHTML = `
      <button type="button" class="detail-close" aria-label="${tr('Fermer')}" title="${tr('Fermer')}">×</button>
      <img src="${thumbFor(d)}" alt=""${toneStyle(d)}>
      <div>
        <p class="name">${d.ai ? `${esc(d.ai.sujet)} <small>· ${esc(d.ai.zone)}</small><br>` : ''}<small>${esc(d.name)}</small></p>
        <div class="detail-nav">
          <button type="button" data-nav="-1" ${idx <= 0 ? 'disabled' : ''} aria-label="${tr('Dessin précédent')}" title="${tr('Dessin précédent')}"><svg class="ico"><use href="#i-prev"/></svg></button>
          <span>${tr`Dessin ${idx + 1} sur ${n}`}</span>
          <button type="button" data-nav="1" ${idx >= n - 1 ? 'disabled' : ''} aria-label="${tr('Dessin suivant')}" title="${tr('Dessin suivant')}"><svg class="ico"><use href="#i-next"/></svg></button>
        </div>
        <div class="seg">${ROLES.map((r) => `<button data-role="${r}" class="${r === role ? 'on ' + r : ''}">${ROLE_LABEL[r]}</button>`).join('')}</div>
        <!-- en tête de fiche : visible sans faire défiler, même dans le tiroir à mi-hauteur du téléphone -->
        ${main ? `<button type="button" class="btn btn-sm detail-edit" data-edit title="${tr('Découpe, lumière et couleurs')}"><svg class="ico"><use href="#i-scissors"/></svg><span>${tr('Retoucher le dessin')}</span></button>` : ''}
        ${role === 'texture' && d.analysis.texture ? `<button type="button" class="btn btn-sm detail-edit" data-crop title="${tr('Choisir la partie de la page posée sur l’œuvre')}"><svg class="ico"><use href="#i-crop"/></svg><span>${tr('Recadrer la page')}</span></button>` : ''}
        ${print ? '' : `<div class="row stack">${d.sheet ? tr('Taille de la feuille d’origine, entière') : tr('Taille réelle')}
          <div class="chips" role="group" aria-label="${tr('Taille réelle')}">
            ${SHEETS.map(([nm, cm]) => `<button type="button" data-cm="${cm}" class="${std && std[1] === cm ? 'on' : ''}" title="${nm} · ${fmt(cm)} cm">${nm}</button>`).join('')}
            <button type="button" data-cm="custom" class="${std ? '' : 'on'}">${tr('Autre…')}</button>
          </div>
        </div>
        <label class="row" data-custom ${std ? 'hidden' : ''}>${tr('Plus grand côté (cm)')}
          <input type="number" min="3" max="${MAX_CM}" step="0.1" value="${fmt(sz.sizeCm).replace(',', '.')}">
        </label>`}
        ${main ? '' : `<div class="tone" role="group" aria-label="${tr('Luminosité, contraste et saturation')}">
          ${[['b', tr('Luminosité')], ['c', tr('Contraste')], ['s', tr('Saturation')]].map(([k, label]) => `<label class="row"><span>${label}</span>
            <input type="range" min="-50" max="50" step="1" value="${Number(d.tone && d.tone[k]) || 0}" data-tone="${k}"><output>${toneText(Number(d.tone && d.tone[k]) || 0)}</output></label>`).join('')}
          <div class="tone-actions">
            <button type="button" class="btn btn-sm tone-auto" data-tone-auto title="${tr('Régler luminosité, contraste et saturation d’après l’analyse du dessin')}"><svg class="ico"><use href="#i-spark"/></svg><span>${tr('Ajuster automatiquement')}</span></button>
            <button type="button" class="link" data-tone-reset ${hasTone(d) ? '' : 'hidden'}>${tr('Rétablir')}</button>
          </div>
          <p class="hint" data-tone-msg hidden></p>
        </div>`}
        ${d.part ? '' : `<p class="hint photo">${d.photo
          ? d.photo.sheet
            ? tr`Photo d’une feuille sur ${d.photo.kind === 'bois' ? tr('du bois ou du parquet') : tr('un mur ou une table')} : la feuille a été redressée et recadrée. <button class="link" data-photo="keep">Garder la photo entière</button>`
            : tr`Photo sur ${d.photo.kind === 'bois' ? tr('du bois ou du parquet') : tr('un sol ou une table')} : le fond a été retiré et le dessin détouré. <button class="link" data-photo="keep">Garder la photo entière</button>`
          : d.photoMode === 'keep'
            ? tr('Photo gardée entière, avec le sol ou la table. <button class="link" data-photo="auto">Retirer le fond</button>')
            : tr('Dessin photographié sur un sol, une table, du bois ? <button class="link" data-photo="force">Retirer le fond autour du dessin</button>')}</p>`}
        ${qualityBlock(d)}
        ${print ? '' : `<p class="hint">${sz.sizeMode === 'auto' ? (sz.physCm ? tr`Taille lue dans le scan (${esc(sz.physSource || 'PDF')}).` : sz.calibrated ? tr('Taille déduite des feuilles que vous avez corrigées.') : tr('Taille estimée d’après le scan — corrigez-la si besoin.')) : tr('Taille saisie.')}
          ${tr`Sur l’œuvre : ${fmt(aw)} × ${fmt(ah)} cm, à sa taille réelle.`}</p>`}
      </div>`;
    box.querySelector('.detail-close').onclick = () => {
      state.current = null;
      refreshLists();
      // téléphone : le tiroir reprend sa hauteur normale et montre la liste
      if (mobileQuery.matches) { document.body.classList.remove('sheet-tall', 'sheet-detail'); const panel = document.querySelector('.panel'); if (panel) panel.scrollTo({ top: 0, behavior: 'smooth' }); }
    };
    box.querySelectorAll('[data-photo]').forEach((b) => (b.onclick = () => setPhotoMode(d, b.dataset.photo, { inPlace: true })));
    const repl = box.querySelector('[data-replace]');
    if (repl) repl.onclick = () => askReplace(d);
    box.querySelectorAll('[data-role]').forEach((b) => (b.onclick = () => setRole(d, b.dataset.role)));
    // (l'orientation de la feuille n'est plus proposée dans la fiche : elle reste automatique — effectiveOrient —
    // ou celle mémorisée d'une ancienne œuvre ; les boutons de la barre d'outils tournent la pièce sur l'œuvre)
    // dessin précédent / suivant, sans fermer la fiche
    box.querySelectorAll('[data-nav]').forEach((b) => (b.onclick = () => {
      const next = state.drawings[idx + Number(b.dataset.nav)];
      if (!next) return;
      state.current = next;
      selectOnArt(next);
      refreshLists();
      const nb = $('detail').querySelector(`[data-nav="${b.dataset.nav}"]`);
      if (nb && !nb.disabled) nb.focus({ preventScroll: true });
    }));
    // luminosité, contraste et saturation d'une page de fond (une découpe se règle dans la fenêtre
    // de retouche) : l'œuvre suit en direct, sans recomposer
    if (!main) {
      const applyTone = () => {
        const t = d.tone || {};
        box.querySelectorAll('[data-tone]').forEach((r) => { const v = t[r.dataset.tone] || 0; r.value = v; r.nextElementSibling.textContent = toneText(v); });
        box.querySelector('[data-tone-reset]').hidden = !hasTone(d);
        box.querySelector(':scope > img').style.filter = toneFilter(d);
        const th = $('drawings').children[state.drawings.indexOf(d)];
        if (th) th.querySelector('img').style.filter = toneFilter(d);
        state.bgCache = null;
        render();
      };
      const toneDone = () => { saveTone(d); refreshActiveThumb(); };
      box.querySelectorAll('[data-tone]').forEach((r) => {
        r.oninput = () => { d.tone = Object.assign({ b: 0, c: 0, s: 0 }, d.tone, { [r.dataset.tone]: Number(r.value) }); toneMsg(''); applyTone(); };
        r.onchange = toneDone;
      });
      const toneMsg = (txt) => { const m = box.querySelector('[data-tone-msg]'); m.textContent = txt; m.hidden = !txt; };
      box.querySelector('[data-tone-reset]').onclick = () => { delete d.tone; toneMsg(''); applyTone(); toneDone(); };
      box.querySelector('[data-tone-auto]').onclick = () => {
        const t = Compose.autoTone(toneSources(d));
        if (t.b || t.c || t.s) d.tone = t; else delete d.tone;
        toneMsg(hasTone(d) ? tr('Réglé d’après le dessin : blanc du papier, traits et couleurs. Ajustez à votre goût.') : tr('Ce dessin est déjà bien exposé : rien à corriger.'));
        applyTone();
        toneDone();
      };
    }
    const editBtn = box.querySelector('[data-edit]');
    if (editBtn) editBtn.onclick = () => editPiece(main);
    const cropBtn = box.querySelector('[data-crop]');
    if (cropBtn) cropBtn.onclick = () => Crop.open(d.analysis.page, cropOf(d) || CROP0, { initial: CROP0, onApply: (r) => setCrop(d, r) });
    const custom = box.querySelector('[data-custom]');
    const setSize = (cm) => { if (cm > 0) setRealSize(d.sheet || d, cm); };
    box.querySelectorAll('[data-cm]').forEach((b) => (b.onclick = () => {
      if (b.dataset.cm === 'custom') {
        box.querySelectorAll('[data-cm]').forEach((x) => x.classList.toggle('on', x === b));
        custom.hidden = false;
        custom.querySelector('input').focus();
        return;
      }
      setSize(Number(b.dataset.cm));
    }));
    if (custom) custom.querySelector('input').onchange = (e) => setSize(Number(e.target.value));
  }

  // les pixels réellement collés : pièces découpées gardées, sinon la page de fond
  function toneSources(d) {
    const a = d.analysis;
    if (roleOf(d) === 'cutout' && a.pieces) {
      const ps = a.pieces.filter((p) => p.enabled !== false);
      if (ps.length) return ps.map((p) => p.canvas);
    }
    return [a.texture ? a.texture.canvas : a.page];
  }
  const toneText = (v) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');

  // Sélectionne sur l'œuvre le calque d'un dessin : sa pièce principale (ou la plus grande de ses
  // pièces posées, copies comprises), sinon sa page de fond ; rien s'il n'est pas dans l'œuvre.
  function selectOnArt(d, piece) {
    const comp = state.comp;
    let L = null;
    if (d && comp) {
      const main = piece || mainPiece(d);
      const items = comp.items.filter((x) => x.piece && x.piece.drawing === d);
      const area = (x) => x.w * x.h;
      L = items.find((x) => (x.piece.copyOf || x.piece) === main) || items.sort((a, b) => area(b) - area(a))[0] || null;
      if (!L && d.analysis.texture) L = comp.bg.filter((x) => !x.paper && pageDrawing(x) === d).sort((a, b) => area(b) - area(a))[0] || null;
    }
    state.selected = L;
    updateToolbar();
    render();
  }

  function mainPiece(d) {
    if (roleOf(d) !== 'cutout') return null;
    return (d.analysis.pieces || []).reduce((a, b) => (!a || b.canvas.width * b.canvas.height > a.canvas.width * a.canvas.height ? b : a), null);
  }

  // ---------- Échelle ----------

  // Toile : soit un format imposé, soit une taille calculée d'après le papier disponible
  // (les dessins sont toujours à leur taille réelle : c'est la toile qui s'adapte).
  /*
   * Fond de toile : un aplat de peinture acrylique, dans les teintes classiques du commerce
   * (gammes Pébéo, Lefranc Bourgeois, Liquitex…). Il couvre toute la toile, ce qui permet une œuvre
   * aérée quand il n'y a pas assez de dessins pour tout recouvrir.
   */
  const PAINTS = [ // [nom, teinte, aptitude comme fond (les teintes calmes portent mieux les dessins)]
    [tr('Blanc de titane'), '#f4f2ec', 0.9], [tr('Jaune de Naples'), '#f2dc9a', 1.0], [tr('Jaune primaire'), '#f6cf1e', 0.4], [tr('Ocre jaune'), '#c8933a', 0.9],
    [tr('Orange de cadmium'), '#e8722a', 0.4], [tr('Rouge de cadmium'), '#c9322b', 0.5], [tr('Magenta primaire'), '#c8367d', 0.4], [tr('Rose'), '#e9a3b6', 0.6],
    [tr('Terre de Sienne brûlée'), '#8a4b2c', 0.8], [tr('Terre d’ombre brûlée'), '#5b3d2a', 0.9], [tr('Vert de vessie'), '#4f6a2a', 0.9], [tr('Vert émeraude'), '#1f8a5a', 0.6],
    [tr('Vert olive'), '#7a7b3f', 1.0], [tr('Bleu turquoise'), '#2e9fb5', 0.6], [tr('Bleu céruléum'), '#3f8fce', 0.7], [tr('Bleu primaire cyan'), '#1b7bc0', 0.5],
    [tr('Bleu outremer'), '#2a3d8f', 0.8], [tr('Bleu de Prusse'), '#1c2d4a', 1.0], [tr('Violet dioxazine'), '#4a2a6a', 0.7], [tr('Gris de Payne'), '#4b5561', 1.0],
    [tr('Noir de Mars'), '#1f1e1c', 0.8],
  ];
  const hexRgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const hsl = (rgb) => {
    const [r, g, b] = rgb.map((v) => v / 255);
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return { h: 0, s: 0, l: l * 255 };
    const d = mx - mn;
    const s2 = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: s2, l: l * 255 };
  };

  /*
   * Palette d'une pièce ou d'une page de fond, lue sur un petit échantillon de ses pixels visibles :
   * clarté moyenne de ce qu'on voit (papier compris), part de papier, clarté et saturation de
   * l'encre, et teintes de l'encre en douze secteurs de 30° (pondérés par la saturation), avec la
   * clarté moyenne de chaque secteur. Mémorisée sur l'objet tant que son canevas ne change pas.
   */
  function paletteOf(obj) {
    const src = obj.canvas;
    if (!src || !src.width) return null;
    if (obj.palette && obj.palette.canvas === src) return obj.palette;
    const n = 48, k = Math.min(1, n / Math.max(src.width, src.height));
    const w = Math.max(1, Math.round(src.width * k)), h = Math.max(1, Math.round(src.height * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    c.width = c.height = 0;
    const bins = new Float32Array(12), binL = new Float32Array(12);
    let vis = 0, Lsum = 0, paper = 0, ink = 0, inkL = 0, inkS = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      vis++;
      const hs = hsl([d[i], d[i + 1], d[i + 2]]);
      Lsum += hs.l;
      if (hs.l > 200 && hs.s < 0.18) { paper++; continue; }
      ink++; inkL += hs.l; inkS += hs.s;
      if (hs.s > 0.15) { const bi = Math.floor(((hs.h % 360) + 360) % 360 / 30) % 12; bins[bi] += hs.s; binL[bi] += hs.s * hs.l; }
    }
    for (let i = 0; i < 12; i++) { if (bins[i]) binL[i] /= bins[i]; bins[i] /= Math.max(1, vis); }
    obj.palette = { canvas: src, vis, L: vis ? Lsum / vis : 230, paperFrac: vis ? paper / vis : 1, inkL: ink ? inkL / ink : 100, inkS: ink ? inkS / ink : 0, bins, binL };
    return obj.palette;
  }

  /*
   * Couleur de fond conseillée pour une composition : celle qui fait le mieux ressortir l'œuvre.
   * L'œuvre est analysée (palette de chaque pièce et de chaque page de fond, pondérée par sa
   * surface) et chaque teinte du nuancier est notée :
   *  - contraste de clarté avec ce qu'on voit des dessins (papier compris : une feuille claire
   *    ressort sur un fond sombre) et, un peu, avec leur encre (une page peinte sans marge doit
   *    aussi se détacher) ;
   *  - pas de confusion : une teinte proche d'une couleur très présente dans les dessins, à clarté
   *    voisine, les fondrait dans le fond ;
   *  - harmonie : une teinte en face des couleurs dominantes (complémentaire) les fait vibrer ;
   *  - équilibre : sous des dessins très colorés, un fond peu saturé ; sous des dessins pâles
   *    (crayon), une teinte moyenne et chaude qui leur donne vie ;
   *  - les teintes calmes portent mieux les dessins. Nuage et Frise : un fond clair, les dessins
   *    doivent respirer. La Galerie n'est pas concernée : son fond reste blanc, fixe.
   */
  function pickGround(o, style) {
    const bins = new Float32Array(12), binL = new Float32Array(12);
    let wsum = 0, L = 0, inkL = 0, inkS = 0;
    const add = (obj, area) => {
      const pal = paletteOf(obj);
      if (!pal || !(area > 0)) return;
      wsum += area; L += pal.L * area; inkL += pal.inkL * area; inkS += pal.inkS * area;
      for (let i = 0; i < 12; i++) { bins[i] += pal.bins[i] * area; binL[i] += pal.binL[i] * pal.bins[i] * area; }
    };
    o.pieces.forEach((p) => add(p, p.wcm * p.hcm));
    o.textures.forEach((t) => add(t, t.wcm * t.hcm * 0.8));
    if (!wsum) return PAINTS[1];
    L /= wsum; inkL /= wsum; inkS /= wsum;
    let total = 0;
    for (let i = 0; i < 12; i++) { if (bins[i]) binL[i] /= bins[i]; bins[i] /= wsum; total += bins[i]; }
    const colourful = Math.min(1, total * 2.5); // part de l'œuvre franchement colorée
    const hueDist = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return Math.min(d, 360 - d); };
    const light = style === 'nuage' || style === 'frise';
    let best = null;
    const scores = [];
    PAINTS.forEach((paint) => {
      const c = hsl(hexRgb(paint[1]));
      if (light && c.l < 150) return;
      let score = 2.0 * Math.min(1, Math.abs(c.l - L) / 255 / 0.5) + 0.8 * Math.min(1, Math.abs(c.l - inkL) / 255 / 0.5) + 0.6 * paint[2];
      let clash = 0, comp = 0;
      if (c.s > 0.2 && total > 0) {
        for (let i = 0; i < 12; i++) {
          if (!bins[i]) continue;
          const hb = i * 30 + 15, share = bins[i] / total;
          const dc = hueDist(c.h, hb);
          if (dc <= 40) clash += share * (1 - dc / 40) * (1 - Math.min(1, Math.abs(c.l - binL[i]) / 120));
          const dk = hueDist(c.h + 180, hb);
          if (dk <= 45) comp += share * (1 - dk / 45);
        }
        score += -2.5 * clash * colourful + 1.6 * comp * colourful;
      }
      if (inkS > 0.45) score -= 0.8 * Math.max(0, c.s - 0.45);
      if (inkS < 0.2 && c.s >= 0.25 && c.s <= 0.65 && c.l >= 80 && c.l <= 200) score += 0.4;
      scores.push({ paint: paint[0], score: +score.toFixed(2), clash: +clash.toFixed(2), comp: +comp.toFixed(2) });
      if (!best || score > best.score) best = { paint, score };
    });
    pickGround.last = { L: Math.round(L), inkL: Math.round(inkL), inkS: +inkS.toFixed(2), colourful: +colourful.toFixed(2), bins: Array.from(bins).map((v) => +(v / Math.max(1e-9, total)).toFixed(2)), scores: scores.sort((a, b) => b.score - a.score).slice(0, 6) };
    return best.paint;
  }

  function groundPaint() {
    return state.ground && state.ground !== 'auto' ? PAINTS.find((c) => c[1] === state.ground) || null : null;
  }
  // Impression : « sans couleur », un fond blanc pur (la toile nue n'y a pas de sens)
  const GROUND_WHITE = '#ffffff';
  // Galerie (tableau imprimé) : le fond reste blanc, mais le trait des cases se colore avec le même
  // nuancier ; 'auto' = l'encre noire d'origine
  const FRAME_INK = '#1c1b15';
  state.frameColor = 'auto';
  const galleryMode = () => !!(state.comp && state.comp.style === 'galerie');
  const frameHex = () => (state.frameColor && state.frameColor !== 'auto' ? state.frameColor : FRAME_INK);
  function setFrameColor(hex) {
    state.frameColor = !hex || hex === 'auto' ? 'auto' : hex;
    (state.proposals || []).forEach((pr) => { if (pr.style.id === 'galerie') pr.comp.frameColor = frameHex(); });
    state.bgCache = null;
    syncSwatches();
    updateGroundName();
    renderProposals();
    render();
  }
  // les deux nuanciers montrent la teinte en vigueur : celle du fond, ou du trait en Galerie
  function syncSwatches() {
    const cur = galleryMode() ? (state.frameColor || 'auto') : (state.ground || '');
    document.querySelectorAll(GROUND_SWATCHES).forEach((b) => {
      const on = (b.dataset.hex || '') === cur;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }
  // 'auto' : la couleur conseillée pour chaque proposition ; '' : toile nue ; sinon une teinte
  function setGround(hex) {
    state.ground = hex === undefined ? 'auto' : hex;
    syncSwatches();
    updateGroundName();
  }
  function updateGroundName() {
    const el = $('ground-name');
    const gal = galleryMode();
    if (gal) el.textContent = state.frameColor === 'auto' ? tr('noir, comme un feutre fin') : ((PAINTS.find(([, h]) => h === state.frameColor) || [])[0] || state.frameColor);
    else if (state.ground === 'auto') el.textContent = state.comp && state.comp.groundName ? tr`conseillé · ${state.comp.groundName}` : tr('conseillé selon la composition');
    else { const paint = groundPaint(); el.textContent = paint ? paint[0] : state.ground === GROUND_WHITE ? tr('sans couleur (blanc)') : tr('toile nue'); }
    // la pastille près de l'œuvre : la couleur réellement peinte sur la proposition affichée (le trait, en Galerie)
    const pop = $('ground-pop-name'), btn = $('ground-open');
    if (pop) pop.textContent = el.textContent;
    if (btn) {
      const hex = gal ? frameHex() : state.comp ? state.comp.ground || '' : state.ground && state.ground !== 'auto' ? state.ground : '';
      btn.style.setProperty('--dot', hex || '#f4f2ec');
      btn.classList.toggle('none', !hex);
      btn.title = gal ? tr`Couleur du trait : ${el.textContent}` : tr`Couleur du fond : ${el.textContent}`;
    }
  }
  // palette rapide : s'ouvre près de l'œuvre, reste ouverte pour essayer plusieurs teintes,
  // se ferme d'un appui ailleurs ou avec Échap
  function setGroundPop(open) {
    const pop = $('ground-pop'), btn = $('ground-open');
    if (!pop || !btn) return;
    pop.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) updateGroundName();
  }
  // Nouveau fond de toile. Une œuvre déjà retouchée à la main, ou rouverte telle quelle (brouillon,
  // composition sauvegardée), garde sa mise en place : seul le fond change (couleur de peinture, ou
  // papier nu dessous) ; les autres propositions sont recomposées.
  function applyGround() {
    const kept = state.comp && (state.comp.touched || state.pinned === state.comp) ? state.comp : null;
    if (!kept) { regenerate(); return; }
    commit();
    state.pinned = null;
    regenerate({ noCommit: true });
    const fresh = state.comp; // même style, avec le nouveau fond
    kept.ground = fresh.ground; kept.groundName = fresh.groundName;
    const paper = kept.bg.filter((L) => L.paper), freshPaper = fresh.bg.filter((L) => L.paper);
    if (freshPaper.length && !paper.length) kept.bg.unshift(freshPaper[0]);
    if (!freshPaper.length && paper.length) kept.bg = kept.bg.filter((L) => !L.paper);
    const i = state.proposals.findIndex((pr) => pr.comp === fresh);
    if (i >= 0) state.proposals[i].comp = kept;
    state.comp = kept;
    state.pinned = kept;
    state.bgCache = null;
    renderProposals();
    updateGroundName();
    render();
  }

  // les deux nuanciers du fond : en bas de la section Propositions, et la palette rapide près de l'œuvre
  const GROUND_SWATCHES = '#ground button, #ground-quick button';
  function fillGround() {
    ['ground', 'ground-quick'].forEach((id) => {
      const box = $(id);
      if (!box) return;
      const mk = (name, hex) => {
        const b = document.createElement('button');
        b.type = 'button'; b.setAttribute('role', 'radio'); b.title = name; b.setAttribute('aria-label', name);
        b.dataset.hex = hex || '';
        if (hex) b.style.setProperty('--sw', hex); else b.className = 'none';
        b.onclick = () => { if (galleryMode()) setFrameColor(hex); else { setGround(hex); applyGround(); } };
        box.appendChild(b);
      };
      mk(tr('Couleur conseillée selon la composition'), 'auto');
      mk(tr('Sans couleur (fond blanc)'), GROUND_WHITE);
      mk(tr('Toile nue (lin, sans peinture)'), '');
      PAINTS.forEach(([name, hex]) => mk(name, hex));
      box.querySelector('[data-hex="auto"]').className = 'auto';
      box.querySelector('[data-hex="auto"]').textContent = 'A';
    });
    // toute création part en couleur automatique (conseillée selon la composition) ; une œuvre
    // rouverte reprend la sienne (réglages sauvegardés avec elle)
    try { localStorage.removeItem('atelier.ground'); } catch (e) { /* ignoré */ }
    setGround(undefined);
    syncGroundMode();
  }

  // Orientation de la toile choisie par l'utilisateur : 'land' (paysage) ou 'port' (portrait).
  // Toute nouvelle création part en portrait ; une œuvre rouverte reprend la sienne (réglages sauvegardés avec elle).
  function canvasOrient() {
    return state.canvasOrient || 'port';
  }
  function setCanvasOrient(o) {
    state.canvasOrient = o;
    document.querySelectorAll('#canvas-orient button, #scene-orient button').forEach((b) => {
      const on = b.dataset.orient === o;
      b.classList.toggle('on', on); b.classList.toggle('ink', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    fillFormats();
  }

  /*
   * Deux ateliers. « Impression » : l'œuvre est composée à la taille d'un cadre standard du marché,
   * les dessins réduits pour y tenir, puis imprimée (affiche ou encadrée) ou
   * livrée en fichier HD. « Toile » : les dessins à leur taille réelle sur une toile du commerce ou
   * adaptée à eux, à réaliser soi-même avec les originaux (guide, kit).
   * Choix au départ : depuis l'accueil (?mode=), ou par les cartes au milieu de l'atelier vide (première
   * visite, « nouvelle œuvre ») ; une fois l'œuvre commencée, on ne change plus de type d'œuvre (le
   * mode est gardé avec chaque sauvegarde et chaque brouillon). Le dernier choix est mémorisé et
   * présélectionné sur les cartes.
   */
  const MODES = ['impression', 'toile'];
  const modeOf = () => (MODES.includes(state.mode) ? state.mode : 'toile');
  const printMode = () => state.mode === 'impression';
  // opts.keep : réglages d'une composition rouverte (finition toile, cadre) gardés tels quels
  // tableau imprimé : Propositions avant Tailles (dans la colonne comme dans les onglets du téléphone),
  // les numéros à la suite ; collage : Tailles d'abord (la taille réelle des feuilles décide de la toile)
  function orderSteps(m) {
    const first = m === 'impression' ? 'compose-section' : 'sizes-section', second = m === 'impression' ? 'sizes-section' : 'compose-section';
    const a = $(first), b = $(second);
    if (a && b && a.nextElementSibling !== b) b.before(a);
    const tabs = $('sheet-tabs');
    const ta = tabs && tabs.querySelector(`[data-tab="${first}"]`), tb = tabs && tabs.querySelector(`[data-tab="${second}"]`);
    if (ta && tb && ta.nextElementSibling !== tb) tb.before(ta);
    // onglets du téléphone : en tableau imprimé, Dessins juste après Propositions (avant Tailles) ;
    // en collage, Dessins après Propositions, à sa place d'origine
    const td = tabs && tabs.querySelector('[data-tab="drawings-section"]');
    const after = tabs && tabs.querySelector('[data-tab="compose-section"]');
    if (td && after && after.nextElementSibling !== td) after.after(td);
    const na = a && a.querySelector('h2 .num'), nb = b && b.querySelector('h2 .num');
    if (na) na.textContent = '02';
    if (nb) nb.textContent = '03';
  }
  function setMode(m, opts) {
    if (!MODES.includes(m)) return;
    const was = state.mode;
    state.mode = m;
    try { localStorage.setItem('atelier.mode', m); } catch (e) { /* ignoré */ }
    document.body.classList.toggle('mode-impression', m === 'impression');
    document.body.classList.toggle('mode-toile', m === 'toile');
    orderSteps(m);
    document.querySelectorAll('#mode-pick button').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    $('format-label').textContent = m === 'impression' ? tr('Cadre') : tr('Toile');
    // tableau imprimé : pas d'explication sous le choix du cadre
    $('sizes-hint').hidden = m === 'impression';
    $('print-mat-field').hidden = m !== 'impression';
    syncMatButtons();
    $('sizes-hint').textContent = tr('Vérifiez ici les feuilles dont la taille n’a pas pu être lue dans le scan.');
    $('guide-box').hidden = m === 'impression';
    syncExportMargin();
    $('drawings-hint').textContent = m === 'impression' ? tr('Touchez un dessin pour régler son rôle ou le retoucher.') : tr('Touchez un dessin pour régler son rôle et sa taille réelle.');
    syncGroundMode();
    fillFormats();
    // les alertes d'impression n'existent qu'en tableau imprimé ; la vérification des tailles, qu'en collage
    if (state.drawings && state.drawings.length) { refreshLists(); renderDetail(); renderUncertain(); }
  }
  // impression : fond uni obligatoire (pas de toile nue) ; appelé au changement de mode et quand le
  // sélecteur de fond est construit (après l'initialisation du mode)
  function syncGroundMode() {
    const print = printMode();
    syncSwatchVisibility();
    if ((print && state.ground === '') || (!print && state.ground === GROUND_WHITE)) setGround(undefined);
  }
  // « sans couleur » (blanc pur) n'existe qu'en Impression ; la toile nue, qu'en Toile ; ni l'une ni
  // l'autre pour le trait de la Galerie
  function syncSwatchVisibility() {
    const print = printMode(), gal = galleryMode();
    document.querySelectorAll('#ground button[data-hex=""], #ground-quick button[data-hex=""]').forEach((b) => { b.hidden = print || gal; });
    document.querySelectorAll(`#ground button[data-hex="${GROUND_WHITE}"], #ground-quick button[data-hex="${GROUND_WHITE}"]`).forEach((b) => { b.hidden = !print || gal; });
  }
  function initMode() {
    const q = location.search;
    const m = (q.match(/[?&]mode=(impression|toile)\b/) || [])[1] || (/[?&]impression\b/.test(q) ? 'impression' : /[?&]toile\b/.test(q) ? 'toile' : null);
    let stored = null;
    try { stored = localStorage.getItem('atelier.mode'); } catch (e) { /* ignoré */ }
    // (les originaux ne sont pas encore proposés : la carte est grisée, aucun lien du site n'y mène ; seule
    // l'adresse ?mode=toile y entre, pour l'équipe ; un ancien choix « toile » mémorisé ne s'applique plus)
    if (m) setMode(m);
    else if (MODES.includes(stored) && stored !== 'toile') setMode(stored);
    else fillFormats();
    // les cartes sont au milieu de l'atelier tant qu'aucune œuvre n'est commencée (l'accueil vide
    // disparaît avec les premiers dessins), le choix mémorisé présélectionné ; venu de l'accueil avec
    // ?mode=, le choix est fait : directement les boutons d'import
    emptyChoice(!!m);
  }
  // l'accueil vide : les deux cartes (et l'exemple), ou, le type choisi, les boutons d'import au milieu
  // (déposer ; photographier sur téléphone) — l'étape Importer du menu reste pour en ajouter ensuite
  // l'atelier encore vide, le choix d'ajout annulé (sélecteur ou appareil photo refermé sans rien) :
  // retour aux deux cartes du choix d'atelier
  const backToCards = () => { if (!state.drawings.length && !$('empty').hidden) emptyChoice(false); };
  // le sélecteur ouvert depuis la fenêtre « Ajouter des dessins », l'atelier encore vide : les cartes
  // reviennent tout de suite en arrière-plan (iOS ne signale pas toujours un menu refermé sans rien
  // choisir : on ne compte pas dessus) ; des fichiers choisis, l'écran d'import revient le temps de
  // l'analyse
  let pickPending = false;
  /*
   * Le temps que l'appareil remette les photos choisies : avec beaucoup de photos (rangées dans
   * iCloud, surtout), l'iPhone les prépare avant de les donner à la page, qui ne reçoit rien entre-temps.
   * Le sélecteur refermé (la page retrouve le focus) et toujours rien : « Réception des photos… »
   * s'affiche jusqu'à leur arrivée — ou un sélecteur refermé sans rien (cancel), un toucher sur
   * l'écran d'attente, ou 90 s.
   */
  let pickWaitArmed = false, pickWaitShown = false, pickWaitTimer = 0, pickWaitFocus = null;
  const pickWaitOn = () => !navigator.webdriver || window.__pickWait === true; // (les tests automatiques s'en passent, sauf le sien)
  function endPickWait() {
    pickWaitArmed = false;
    clearTimeout(pickWaitTimer);
    if (pickWaitFocus) { window.removeEventListener('focus', pickWaitFocus); pickWaitFocus = null; }
    if (pickWaitShown) { pickWaitShown = false; busyOff(); }
  }
  function armPickWait() {
    endPickWait();
    if (!pickWaitOn()) return;
    pickWaitArmed = true;
    const show = () => {
      if (!pickWaitArmed || pickWaitShown) return;
      pickWaitShown = true;
      busyOn(tr('Réception des photos…'));
      busyStep(tr('L’appareil prépare les photos choisies : avec beaucoup de photos, ou des photos rangées dans iCloud, cela peut prendre un moment. Rien choisi ? Touchez l’écran pour revenir.'));
      clearTimeout(pickWaitTimer);
      pickWaitTimer = setTimeout(endPickWait, 90000);
    };
    // écran tactile (iPhone, iPad) : Safari ne rend pas toujours le focus à la page quand le sélecteur se
    // referme ; l'attente s'installe donc derrière le sélecteur dès son ouverture, et elle est là quand il
    // se referme — les photos arrivées, ou le sélecteur annulé (cancel), elle s'efface
    if (navigator.maxTouchPoints > 0) pickWaitTimer = setTimeout(show, 700);
    pickWaitFocus = () => {
      window.removeEventListener('focus', pickWaitFocus); pickWaitFocus = null;
      setTimeout(show, 400);
    };
    window.addEventListener('focus', pickWaitFocus);
  }
  const openPicker = (input) => { armPickWait(); input.click(); };
  const pickOpen = (input) => { pickPending = true; backToCards(); openPicker(input); };
  const pickedFiles = () => { if (!state.drawings.length && !$('empty').hidden) emptyChoice(true); };
  ['file', 'file-docs'].forEach((id) => {
    const inp = document.getElementById(id);
    if (!inp) return;
    inp.addEventListener('cancel', () => { pickPending = false; endPickWait(); });
    // (en capture : avant l'import, qui vide le champ)
    inp.addEventListener('change', () => { endPickWait(); if (pickPending && inp.files && inp.files.length) pickedFiles(); pickPending = false; }, true);
  });
  // (un toucher sur l'écran d'attente le referme : un sélecteur fermé sans rien que le navigateur n'aurait pas signalé)
  $('busy').addEventListener('click', () => { if (pickWaitShown) endPickWait(); });
  function emptyChoice(done) {
    $('mode-pick').hidden = done;
    // les cartes affichées : aucune n'est présélectionnée, le choix revient à l'utilisateur (le dernier
    // type mémorisé reste le réglage interne — cadre, fond… — tant qu'aucune carte n'est cliquée)
    if (!done) document.querySelectorAll('#mode-pick button').forEach((b) => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    $('empty-sample').hidden = done || !state.sampleManifest;
    $('empty-import').hidden = !done;
    if (done) $('empty-import-title').textContent = modeOf() === 'impression' ? tr('Création imprimée à partir de vos dessins') : tr('Collage avec les dessins originaux');
  }

  function formatCm() {
    let v = formatValue();
    // valeur illisible (option disparue, réglage ancien) : le format automatique classique, ou le
    // cadre le plus courant en mode impression
    if (!/^auto:[\d.]+$|^(cadre:)?\d+(\.\d+)?x\d+(\.\d+)?$/.test(v) || (printMode() && !v.startsWith('cadre:'))) v = printMode() ? FRAME_DEFAULT : 'auto:1.4286';
    const portrait = canvasOrient() === 'port';
    if (v.startsWith('cadre:')) {
      // impression : la taille d'impression du cadre choisi (toute l'ouverture, ou la taille en dessous
      // avec le passe-partout), imposée ; les dessins y sont réduits d'un même facteur (voir scale)
      const f = frameOf(normalizeFrame(v));
      const mat = printMat();
      const [a, b] = mat ? f.mat : f.print;
      const w = portrait ? Math.min(a, b) : Math.max(a, b), h = portrait ? Math.max(a, b) : Math.min(a, b);
      return { w, h, auto: false, frame: true, key: f.key, mat, frameW: portrait ? f.w : f.h, frameH: portrait ? f.h : f.w };
    }
    if (v.startsWith('auto:')) {
      const r0 = Number(v.slice(5));
      const ratio = portrait ? 1 / r0 : r0;
      const A = state.canvasArea || 7000;
      let w = Math.sqrt(A * ratio), h = Math.sqrt(A / ratio);
      // agrandie si besoin pour que la plus grande page de fond tienne entière
      // en gardant la proportion demandée (classique, allongée ou carrée) : la toile est agrandie
      // d'un même facteur dans les deux sens ; le fond peint couvre ce que le papier ne couvre pas
      const m = state.bgMin || { long: 0, short: 0 };
      const k = Math.max(1, m.long / Math.max(w, h), m.short / Math.min(w, h));
      w *= k; h *= k;
      // jamais plus de 200 cm de côté : au-delà, moins de dessins tiennent sur la toile
      const cap = Math.min(1, MAX_CM / Math.max(w, h));
      w *= cap; h *= cap;
      return { w: Math.round(w), h: Math.round(h), auto: true };
    }
    const [a, b] = v.split('x').map(Number);
    const w = portrait ? Math.min(a, b) : Math.max(a, b), h = portrait ? Math.max(a, b) : Math.min(a, b);
    return { w, h, auto: false };
  }

  /*
   * Toiles réellement vendues (châssis entoilés), en cm, grand côté en premier.
   * - Formats français normalisés Figure / Paysage / Marine (toute enseigne beaux-arts :
   *   Cultura, Rougier & Plé, Le Géant des Beaux-Arts…). Cultura vend la gamme Monali
   *   dans ces formats jusqu'au 60F au moins.
   * - Toiles « 3D » carrées et panoramiques Monali (Cultura).
   */
  const STOCK = [
    // Toiles courantes (châssis entoilés vendus partout : grandes surfaces, Cultura, Action, web),
    // de l'A4 au 80 × 120 ; les plus fréquentes sont 40 × 50 et 50 × 70.
    ['toile', 30, 24, 'courant'], ['toile', 40, 30, 'courant'], ['toile carrée', 40, 40, 'courant'],
    ['toile', 50, 40, 'courant'], ['toile carrée', 50, 50, 'courant'], ['toile', 70, 50, 'courant'],
    ['toile carrée', 60, 60, 'courant'], ['toile', 80, 60, 'courant'], ['toile carrée', 80, 80, 'courant'],
    ['toile', 100, 70, 'courant'], ['toile panoramique', 100, 50, 'courant'], ['toile carrée', 100, 100, 'courant'],
    ['toile', 120, 80, 'courant'], ['toile panoramique', 120, 40, 'courant'], ['toile', 120, 90, 'courant'],
    // Cadres IKEA (RIBBA, HOVSTA, LOMVIKEN, FISKBO…) : formats photo standard, taille de la vitre
    // (sans passe-partout) ; l'œuvre se fait sur un carton ou un papier fort à cette taille.
    ['cadre', 30, 21, 'IKEA'], ['cadre', 40, 30, 'IKEA'], ['cadre', 50, 40, 'IKEA'], ['cadre carré', 50, 50, 'IKEA'],
    ['cadre', 70, 50, 'IKEA'], ['cadre', 91, 61, 'IKEA'], ['cadre', 100, 70, 'IKEA'],
    // Formats français normalisés Figure / Paysage / Marine (toute enseigne beaux-arts)
    ['20F', 73, 60, 'formats standards'], ['20P', 73, 54, 'formats standards'], ['20M', 73, 50, 'formats standards'],
    ['25F', 81, 65, 'formats standards'], ['25P', 81, 60, 'formats standards'], ['25M', 81, 54, 'formats standards'],
    ['30F', 92, 73, 'formats standards'], ['30P', 92, 65, 'formats standards'], ['30M', 92, 60, 'formats standards'],
    ['40F', 100, 81, 'formats standards'], ['40P', 100, 73, 'formats standards'], ['40M', 100, 65, 'formats standards'],
    ['50F', 116, 89, 'formats standards'], ['50P', 116, 81, 'formats standards'], ['50M', 116, 73, 'formats standards'],
    ['60F', 130, 97, 'formats standards'], ['60P', 130, 89, 'formats standards'], ['60M', 130, 81, 'formats standards'],
    ['80F', 146, 114, 'formats standards'], ['80P', 146, 97, 'formats standards'], ['80M', 146, 89, 'formats standards'],
    ['100F', 162, 130, 'formats standards'], ['100P', 162, 114, 'formats standards'], ['100M', 162, 97, 'formats standards'],
    ['120F', 195, 130, 'formats standards'], ['120P', 195, 114, 'formats standards'], ['120M', 195, 97, 'formats standards'],
  ];
  /*
   * Atelier Impression : tailles de cadres standard du marché (cadres photo et affiches de toute
   * enseigne : IKEA, Hema, Maisons du Monde, Leroy Merlin, encadreurs…), grand côté en premier.
   * L'œuvre est composée à cette taille exacte, les dessins réduits d'un même facteur pour y tenir.
   */
  /*
   * Atelier Impression : cinq cadres du commerce, et la taille d'impression qui va avec. Sans
   * passe-partout, l'impression fait la taille du cadre (21 × 30 : un A4) ; avec passe-partout, elle
   * prend la taille en dessous, le passe-partout faisant la différence. Le choix se fait à côté du
   * cadre (section Tailles) et dans la mise en scène, qui montre le même cadre.
   */
  const PRINT_FRAMES = [
    { key: '21x30', w: 21, h: 30, print: [21, 29.7], mat: [13, 18] },
    { key: '30x40', w: 30, h: 40, print: [30, 40], mat: [21, 29.7] },
    { key: '40x50', w: 40, h: 50, print: [40, 50], mat: [30, 40] },
    { key: '50x70', w: 50, h: 70, print: [50, 70], mat: [40, 50] },
    { key: '70x100', w: 70, h: 100, print: [70, 100], mat: [50, 70] },
  ];
  const FRAME_DEFAULT = 'cadre:50x70'; // cadre d'une nouvelle œuvre imprimée (30 × 40 jusqu'à 4 dessins : voir regenerate)
  const FRAME_SMALL = 'cadre:30x40';
  const frameOf = (v) => PRINT_FRAMES.find((f) => `cadre:${f.key}` === v) || null;
  // un réglage ancien (A3, 18 × 24, carré…) : le cadre de surface la plus proche
  function normalizeFrame(v) {
    if (frameOf(v)) return v;
    const m = /^cadre:(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(v || '');
    if (!m) return FRAME_DEFAULT;
    const a = Number(m[1]) * Number(m[2]);
    return `cadre:${PRINT_FRAMES.reduce((b, f) => (Math.abs(f.w * f.h - a) < Math.abs(b.w * b.h - a) ? f : b)).key}`;
  }
  // passe-partout (atelier Impression), mémorisé ; même choix dans Tailles et dans la mise en scène
  // avec passe-partout par défaut (mise en scène et commande) ; le choix fait est mémorisé
  const printMat = () => { try { const v = localStorage.getItem('atelier.passe-partout'); return v === null ? true : v === '1'; } catch (e) { return true; } };
  function syncMatButtons() {
    const on = printMat();
    document.querySelectorAll('#print-mat button, #scene-mat button').forEach((b) => {
      const sel = (b.dataset.mat === '1') === on;
      b.classList.toggle('on', sel); b.classList.toggle('ink', sel);
      b.setAttribute('aria-pressed', sel ? 'true' : 'false');
    });
  }
  // Impression : affiche seule (papier) ou tableau encadré, et, sans passe-partout, une bordure blanche
  // de 3 cm autour de l'œuvre ; le même choix dans la mise en scène et à la commande, mémorisé
  const MARGIN_CM = 3;
  const sceneFinish = () => { try { return localStorage.getItem('atelier.finition') === 'papier' ? 'papier' : 'cadre'; } catch (e) { return 'cadre'; } };
  // (pas de bordure blanche sur le cadre 21 × 30 : l'option n'y est pas proposée, l'œuvre remplit la feuille)
  const NO_MARGIN_SIZE = '21x30';
  const marginPref = () => { try { return localStorage.getItem('atelier.marge') === '1'; } catch (e) { return false; } };
  const smallFrame = () => !!($('format') && $('format').value === `cadre:${NO_MARGIN_SIZE}`);
  const printMargin = () => marginPref() && !smallFrame();
  const setSceneFinish = (v) => { try { localStorage.setItem('atelier.finition', v); } catch (e) { /* ignoré */ } };
  const setPrintMargin = (on) => { try { localStorage.setItem('atelier.marge', on ? '1' : '0'); } catch (e) { /* ignoré */ } };
  function syncFinishButtons() {
    const fin = sceneFinish(), m = printMargin();
    const mark = (b, sel) => { b.classList.toggle('on', sel); b.classList.toggle('ink', sel); b.setAttribute('aria-pressed', sel ? 'true' : 'false'); };
    document.querySelectorAll('#scene-finish button').forEach((b) => mark(b, b.dataset.finish === fin));
    document.querySelectorAll('#scene-margin button').forEach((b) => mark(b, (b.dataset.margin === '1') === m));
  }
  // l'affiche : la taille d'impression « papier » du cadre choisi (toute la feuille), orientée comme l'œuvre
  function posterCm(fc) {
    const f = PRINT_FRAMES.find((x) => x.key === fc.key) || PRINT_FRAMES[1];
    const [a, b] = f.print, portrait = fc.frameH >= fc.frameW;
    return portrait ? [Math.min(a, b), Math.max(a, b)] : [Math.max(a, b), Math.min(a, b)];
  }
  // l'œuvre imprimée dans une affiche Pw × Ph, réduite d'un même facteur pour laisser la marge
  // le passe-partout change la taille d'impression : l'œuvre affichée est mise à cette taille telle
  // quelle (voir keepPrintComp)
  function setPrintMat(on) {
    try { localStorage.setItem('atelier.passe-partout', on ? '1' : '0'); } catch (e) { /* ignoré */ }
    // (la liste des cadres suit : avec passe-partout, pas de 21 × 30 — une œuvre qui y était passe en 30 × 40)
    // (un « cadre par défaut » en attente pour la prochaine œuvre le reste : la liste seule est refaite)
    const change = () => { syncMatButtons(); if (printMode()) { const reset = state.frameReset; state.frameReset = false; fillFormats(); state.frameReset = reset; } };
    if (printMode() && state.drawings.length) keepPrintComp(change, 'fit');
    else { change(); updateScaleLabel(); scheduleScene(); }
  }
  /*
   * Tableau imprimé : changer de cadre (ou de passe-partout) ne refait pas l'œuvre affichée — elle
   * est mise à la taille du nouveau cadre telle quelle (places en proportion, dessins et pages à la
   * même échelle), et changer d'orientation la tourne d'un quart de tour. Les autres propositions
   * sont recomposées à la nouvelle taille. (Atelier Toile : la composition est refaite, comme avant.)
   */
  function fitCompTo(comp, W, H) {
    const kx = W / comp.W, ky = H / comp.H, km = Math.sqrt(kx * ky);
    const each = (L, ks) => {
      L.x *= kx; L.y *= ky; L.w *= ks; L.h *= ks; L.scale = (L.scale || 1) * ks;
      if (L.clip) L.clip = L.clip.map(([x, y]) => [x * ks, y * ks]);
    };
    // l'œuvre reste identique : tous les dessins suivent d'un même facteur, en plus grand comme en
    // plus petit (même au-delà de leur taille réelle : l'œuvre agrandie ne doit pas changer)
    comp.items.forEach((L) => each(L, km));
    comp.bg.forEach((L) => each(L, L.paper ? 1 : Math.max(kx, ky))); // les pages de fond couvrent toujours
    comp.bg.filter((L) => L.paper).forEach((L) => { L.w = W; L.h = H; L.x = W / 2; L.y = H / 2; });
    if (comp.frames) comp.frames.forEach((f) => { f.x *= kx; f.y *= ky; f.w *= kx; f.h *= ky; });
    if (comp.tiles) comp.tiles.forEach((f) => { f.x *= kx; f.y *= ky; f.w *= kx; f.h *= ky; });
    if (comp.lines) comp.lines = comp.lines.map(([x0, y0, x1, y1]) => [x0 * kx, y0 * ky, x1 * kx, y1 * ky]);
    comp.W = W; comp.H = H;
    comp.reduced = comp.items.some((q) => (q.scale || 1) !== 1) || comp.bg.some((q) => !q.paper && (q.scale || 1) !== 1);
  }
  function turnComp(comp, cw) {
    const W0 = comp.W, H0 = comp.H;
    const pt = cw ? (x, y) => [H0 - y, x] : (x, y) => [y, W0 - x];
    [...comp.items, ...comp.bg].forEach((L) => { [L.x, L.y] = pt(L.x, L.y); L.rot = (L.rot || 0) + (cw ? Math.PI / 2 : -Math.PI / 2); });
    comp.bg.filter((L) => L.paper).forEach((L) => { L.rot = 0; L.x = H0 / 2; L.y = W0 / 2; [L.w, L.h] = [L.h, L.w]; });
    [comp.frames, comp.tiles].forEach((list) => { if (list) list.forEach((f) => { const [x, y] = cw ? [H0 - (f.y + f.h), f.x] : [f.y, W0 - (f.x + f.w)]; f.x = x; f.y = y; [f.w, f.h] = [f.h, f.w]; }); });
    if (comp.lines) comp.lines = comp.lines.map(([x0, y0, x1, y1]) => [...pt(x0, y0), ...pt(x1, y1)]);
    comp.W = H0; comp.H = W0;
  }
  // change() applique le réglage ; how : 'fit' (même œuvre à la nouvelle taille) ou 'turn' (quart de tour)
  // le cadre, l'orientation et le passe-partout de l'œuvre affichée (l'historique les retrouve : la liste
  // a déjà changé quand l'étape est enregistrée)
  function noteCompFrame() { state.compFormat = $('format').value; state.compOrient = canvasOrient(); state.compMat = printMat(); }
  // cw : sens du quart de tour imposé (bouton Pivoter) ; sinon le sens dépend de l'orientation visée,
  // pour que Portrait → Paysage → Portrait rende l'œuvre telle qu'elle était
  function keepPrintComp(change, how, cw) {
    const comp = state.comp;
    if (!(printMode() && comp && state.drawings.length)) {
      // atelier Toile : les dessins restent à leur taille réelle ; le quart de tour demandé (Pivoter)
      // tourne l'œuvre telle quelle si la toile tournée a exactement la taille attendue, sinon
      // l'œuvre est recomposée dans l'autre orientation (comme les boutons Portrait / Paysage)
      if (how === 'turn' && cw !== undefined && comp && state.drawings.length) {
        commit();
        change();
        const fc = formatCm();
        if (Math.abs(comp.H - fc.w) < 1e-6 && Math.abs(comp.W - fc.h) < 1e-6) {
          turnComp(comp, cw);
          noteCompFrame();
          comp.touched = true;
          state.pinned = comp;
          state.bgCache = null;
          regenerate({ noCommit: true });
          return;
        }
        state.pinned = null; regenerate({ noCommit: true }); return;
      }
      change(); state.pinned = null; regenerate(); return;
    }
    commit();
    change();
    const fc = formatCm();
    if (how === 'turn') { turnComp(comp, cw === undefined ? fc.w >= fc.h : cw); if (Math.abs(comp.W - fc.w) > 1e-6 || Math.abs(comp.H - fc.h) > 1e-6) fitCompTo(comp, fc.w, fc.h); }
    else fitCompTo(comp, fc.w, fc.h);
    if (fc.frame) { comp.frameKey = fc.key; comp.mat = fc.mat; }
    noteCompFrame();
    comp.touched = true;
    state.pinned = comp;
    state.bgCache = null;
    regenerate({ noCommit: true });
    // les pièces ont été remesurées pour le nouveau cadre (sizePiece) : l'échelle de chaque calque
    // gardé est reprise d'après sa taille réelle sur l'œuvre, pour que les poignées et boutons partent de là
    [...comp.items, ...comp.bg].forEach((L) => { if (L.paper) return; const [bw] = layerBase(L); if (bw > 0) L.scale = L.w / bw; });
  }
  // le plus petit des cadres où une œuvre tient (pour une composition rouverte d'un ancien format)
  function frameAround(W, H) {
    const land = W >= H;
    const f = PRINT_FRAMES.find((x) => (land ? x.h : x.w) >= W - 0.01 && (land ? x.w : x.h) >= H - 0.01);
    return f ? (land ? [f.h, f.w] : [f.w, f.h]) : [W, H];
  }
  /*
   * Atelier Toile : seulement les châssis entoilés vendus chez Cultura (catalogue en ligne, octobre
   * 2026), grand côté en premier : [gamme, long, court, nom]. Châssis coton économiques, Monali 3D
   * (40 mm d'épaisseur, bords peints) et Monali classiques (formats F / P / M et carrés).
   */
  // Atelier Toile (DIY) : trois toiles seulement, celles du kit — 80 × 80 et 100 × 100 (Monali 3D,
  // carrées) et 130 × 97 (Monali classique, 60F)
  const CULTURA = [
    ['3D', 80, 80], ['3D', 100, 100],
    ['classique', 130, 97, '60F'],
  ];
  const CULTURA_DEFAULT = '100x100';
  const CULTURA_LINES = { 'économique': tr('Cultura · châssis coton économique'), '3D': tr('Cultura · Monali 3D (40 mm)'), classique: tr('Cultura · Monali classique') };
  const culturaName = (t) => `${canvasOrient() === 'port' ? `${t[2]} × ${t[1]}` : `${t[1]} × ${t[2]}`} cm${t[3] ? ` · ${t[3]}` : ''}${t[1] === t[2] ? tr(' · carrée') : ''}`;
  const frameName = (f) => `${tr('Cadre')} ${canvasOrient() === 'port' ? `${fmt(f.w)} × ${fmt(f.h)}` : `${fmt(f.h)} × ${fmt(f.w)}`} cm`;
  // les codes (20F, IKEA) restent tels quels, les noms communs sont traduits
  const stockWord = (w) => (/^[0-9A-Z]/.test(w) ? w : tr(w));
  const stockName = (t) => (canvasOrient() === 'port' ? `${stockWord(t[0])} · ${t[2]} × ${t[1]} cm` : `${stockWord(t[0])} · ${t[1]} × ${t[2]} cm`);

  // Les toiles du commerce les plus proches d'une taille calculée, dans la même orientation
  function nearestStock(w, h, n) {
    const land = w >= h;
    return STOCK.map((t) => {
      const [x, y] = land ? [t[1], t[2]] : [t[2], t[1]];
      return { t, w: x, h: y, d: Math.abs(x - w) / w + Math.abs(y - h) / h, area: x * y };
    }).sort((a, b) => a.d - b.d).slice(0, n || 1);
  }

  // Remplit le choix de toile avec les tailles réelles
  function fillFormats() {
    const sel = $('format');
    const current = sel.value;
    sel.querySelectorAll('optgroup').forEach((g) => g.remove());
    const print = printMode();
    // impression : seulement les cadres standard ; toile : seulement les toiles Cultura (la taille
    // « adaptée aux dessins » n'est pas dans la liste : iPhone affiche même les options cachées)
    if (print) {
      const g = document.createElement('optgroup');
      g.label = tr('Cadres standard du marché');
      // (avec passe-partout, pas de cadre 21 × 30 : son impression de 13 × 18 cm est trop petite)
      const mat = printMat();
      PRINT_FRAMES.forEach((f) => {
        if (mat && f.key === '21x30') return;
        const o = document.createElement('option');
        o.value = `cadre:${f.key}`;
        o.textContent = frameName(f);
        g.appendChild(o);
      });
      sel.appendChild(g);
      // (une nouvelle œuvre repart du cadre par défaut, pas de celui de l'œuvre d'avant)
      const want = current.startsWith('cadre:') && !state.frameReset ? normalizeFrame(current) : FRAME_DEFAULT;
      sel.value = mat && want === 'cadre:21x30' ? FRAME_SMALL : want;
      if (sel.selectedIndex < 0) sel.value = FRAME_DEFAULT;
      state.frameReset = false;
      return;
    }
    const seen = new Set();
    Object.keys(CULTURA_LINES).forEach((line) => {
      if (!CULTURA.some((t) => t[0] === line)) return; // (gamme sans toile proposée)
      const g = document.createElement('optgroup');
      g.label = CULTURA_LINES[line];
      CULTURA.filter((t) => t[0] === line).forEach((t) => {
        const v = `${t[1]}x${t[2]}`;
        const o = document.createElement('option');
        o.value = v;
        if (seen.has(v)) o.dataset.dup = '1'; // (même taille dans deux gammes : la valeur reste la taille)
        seen.add(v);
        o.textContent = culturaName(t);
        g.appendChild(o);
      });
      sel.appendChild(g);
    });
    if (current && !current.startsWith('cadre:')) sel.value = current;
    if (sel.selectedIndex < 0 || sel.value.startsWith('cadre:')) sel.value = CULTURA_DEFAULT;
  }
  /*
   * Toile conseillée (atelier Toile) : parmi les toiles Cultura, celle qui donne l'œuvre la plus
   * équilibrée pour ces dessins. Chaque toile est jugée sur : le fond (les pages colorées doivent
   * la couvrir avec un franc chevauchement, sans qu'il manque de papier), l'air laissé aux
   * découpes (environ la moitié de la toile, selon le curseur), sa proportion (un format classique
   * porte mieux qu'une bande), sa taille par rapport à la surface idéale à taille réelle, et la
   * gamme (les châssis courants avant les formats de peintre). Le client peut toujours en choisir
   * une autre : son choix est alors gardé (state.formatManual).
   */
  function pickCanvas() {
    const sel = $('format');
    if (!state.drawings.length) return;
    state.formatProbe = 'auto:1.4286';
    try { planCoverage(); } finally { state.formatProbe = null; }
    // le curseur fixe le nombre de découpes posées (toileKeep) : moins de dessins, toile plus petite ;
    // l'air laissé autour d'eux change peu
    const density = toileAir(), keep = toileKeep();
    // surface idéale : celle du plan automatique, et au moins de quoi poser les découpes retenues
    // (environ la moitié de la toile) quand il n'y a que peu de pages de fond
    const idealPieces = (paperAreas(state.drawings).pieceArea * keep) / Math.max(0.2, 0.5 * density);
    const ideal = Math.max(900, state.canvasArea || 0, idealPieces);
    const m = state.bgMin || { long: 0, short: 0 };
    const portrait = canvasOrient() === 'port';
    let best = null;
    const tried = new Set();
    CULTURA.forEach((t) => {
      const v = `${t[1]}x${t[2]}`;
      if (tried.has(v)) return;
      tried.add(v);
      const w = portrait ? t[2] : t[1], h = portrait ? t[1] : t[2];
      sel.value = v;
      planCoverage();
      const area = w * h;
      const { bgArea, pieceArea } = paperAreas(state.drawings);
      const cov = bgArea / area, pieces = (pieceArea * keep) / area;
      let pen = 0;
      // taille : d'abord proche de la surface idéale à taille réelle (planCoverage, qui équilibre déjà
      // le papier de fond, les découpes et le curseur) ; la peinture de fond comble ce que le papier
      // ne couvre pas, une toile plus grande que le papier n'est donc pas une faute
      pen += Math.abs(Math.log(area / ideal)) * 2.5;
      // découpes : environ la moitié de la toile (curseur), ni entassées ni perdues
      const want = 0.45 * density;
      pen += Math.abs(Math.log(Math.max(0.02, pieces) / want)) * 0.8;
      // fond : très peu de papier pour la toile (la peinture domine), ou beaucoup trop (pages gâchées)
      if (bgArea > 0) { if (cov < 0.5) pen += 1; else if (cov > 2.5) pen += 0.5; }
      // la plus grande page de fond doit tenir entière
      if (m.long > Math.max(w, h) + 0.5 || m.short > Math.min(w, h) + 0.5) pen += 3;
      // proportion : classique (1,3 à 1,5) en tête, carrée ensuite, bande en dernier
      const r = Math.max(w, h) / Math.min(w, h);
      pen += r > 1.6 ? (r - 1.6) * 1.2 + 0.3 : r < 1.2 ? 0.25 : 0;
      // gamme : châssis courants d'abord
      pen += t[0] === 'classique' ? 0.2 : 0;
      if (!best || pen < best.pen) best = { v, pen };
    });
    sel.value = best ? best.v : CULTURA_DEFAULT;
  }

  // Échelle automatique : comme dans l'œuvre de référence, environ cinq feuilles
  // de fond côte à côte sur la largeur de la toile.
  // Échelle automatique : la même pour tous, choisie pour que TOUS les sujets tiennent sur la toile
  // (ils en couvrent environ 60 %, les pages de fond et les lambeaux font le reste).
  // Les dessins sont toujours à leur taille réelle : l'échelle vaut 1.
  function scale() {
    return printMode() ? state.printScale || 1 : 1;
  }
  // Affiche : facteur de réduction commun aux découpes, qui suit le curseur de densité : les sujets
  // retenus (les plus forts d'abord, autant que le curseur en demande, comme à la pose) doivent couvrir
  // la part de l'affiche que le curseur fixe ; plus on demande de dessins, plus ils sont réduits, et le
  // nombre posé grandit pas à pas. Jamais agrandis au-delà de printCap.
  // Tableau imprimé : les dessins sont agrandis autant qu'il faut pour remplir la surface (peu de
  // dessins : ils grandissent, jusqu'à trois fois leur taille réelle sur un 30 × 40 ; la qualité
  // d'impression le signale s'ils deviennent flous) ; un cadre plus grand les laisse grandir d'autant
  // (la racine du rapport des surfaces, plafond compris) : une proposition sur un 70 × 100 est celle
  // d'un 30 × 40 en plus grand, comme l'œuvre agrandie par le choix du cadre
  const PRINT_GROW_MAX = 3; // sur le 30 × 40 de référence
  const printCap = () => (state.canvasSize ? PRINT_GROW_MAX * Math.sqrt((state.canvasSize.w * state.canvasSize.h) / 1200) : 1);
  // Affiche : nombre de découpes posées pour une position du curseur. Le curseur est linéaire et
  // compte tous les dessins, pages de fond comprises (toujours posées) : à mi-course, la moitié des
  // dessins est sur l'œuvre, comme l'indique « N sur M » ; en bas, les pages et une découpe ; en
  // haut, tout. (Une découpe par dessin le plus souvent.) Et la surface qu'elles demandent ensemble
  // (de 90 % de l'affiche à 140 % : elles se chevauchent et la remplissent).
  const printPages = () => state.drawings.filter((d) => roleOf(d) === 'texture').length;
  // l'ordre dans lequel la pose retient les sujets (les plus forts d'abord : même poids que dans compose)
  const pieceWeight = (p) => Math.sqrt((p.wcm || p.canvas.width) * (p.hcm || p.canvas.height)) * Math.pow(Math.max(0.05, p.colorful || 0), 1.3) * (p.importance || 1);
  // les découpes retenues pour une position du curseur : le début de cet ordre, jusqu'à ce que le
  // nombre de dessins voulu soit atteint (« N sur M » compte des dessins : un dessin peut avoir
  // plusieurs découpes, et les pages de fond sont toujours posées)
  function printKeep(pieces, t, pages = printPages()) {
    const sorted = pieces.slice().sort((a, b) => pieceWeight(b) - pieceWeight(a));
    if (!sorted.length) return sorted;
    const total = pages + new Set(sorted.map((p) => p.drawing)).size;
    const lo = Math.min(total, pages + 1);
    const want = clamp(Math.round(lo + (total - lo) * clamp(t, 0, 1)), lo, total) - pages;
    const seen = new Set();
    let k = 0;
    while (k < sorted.length && seen.size < want) { seen.add(sorted[k].drawing); k++; }
    // les autres découpes des dessins déjà retenus qui suivent dans l'ordre viennent aussi (en haut : tout)
    while (k < sorted.length && seen.has(sorted[k].drawing)) k++;
    return sorted.slice(0, Math.max(1, k));
  }
  const printCount = (pieces, t, pages) => printKeep(pieces, t, pages).length;
  const printCover = (t) => 1.15 + 0.3 * t;
  const densityT = () => (allIn() ? 1 : clamp((Number($('density').value) - 0.5) / 1.3, 0, 1));
  // Toile : part des découpes posées pour une position du curseur (régulière, un peu plus de la moitié au départ),
  // et l'air laissé autour d'elles : celui du curseur à sa position de départ, plus serré vers le haut
  // (au maximum, tous les dessins sur la toile la plus petite, comme avant)
  const toileKeep = () => (allIn() ? 1 : 0.15 + 0.85 * densityT());
  const toileAir = () => 1.1 + 0.7 * densityT();
  function computePrintScale() {
    if (!printMode() || !state.canvasSize) return 1;
    const { w, h } = state.canvasSize;
    const pieces = activePieces().filter((p) => p.enabled);
    if (!pieces.length) return 1;
    // la surface que demande une découpe : sa boîte, pour une forme pleine (remplie aux quatre
    // cinquièmes ou plus) ; moins pour une forme fine (un bonhomme, une étoile), dont la pose, faite sur
    // les formes réelles, emboîte les vides : sinon l'encre ne couvre qu'une petite part de la feuille
    const areaOf = (p) => { const c = cmPerPx(p.drawing); return p.canvas.width * c * p.canvas.height * c * (clamp(pieceFill(p), 0.6, 0.8) / 0.8); };
    const t = densityT();
    // échelle pour une position du curseur : les sujets retenus (les plus forts d'abord, comme à la
    // pose) demandent ensemble la surface fixée ; au plus printCap, et la plus grande découpe tient
    // dans la feuille (85 %) — jugé sur le 30 × 40 de référence (même orientation) puis agrandi
    // avec le cadre comme printCap, pour qu'un cadre plus grand donne la même proposition en plus grand
    let cap = printCap();
    const rw = w < h ? 30 : 40, rh = w < h ? 40 : 30, grow = Math.sqrt((w * h) / 1200);
    pieces.forEach((p) => { const c = cmPerPx(p.drawing); cap = Math.min(cap, grow * Math.min((0.85 * rw) / (p.canvas.width * c), (0.85 * rh) / (p.canvas.height * c))); });
    cap = Math.max(cap, 0.05);
    const raw = (tt) => {
      const area = printKeep(pieces, tt).reduce((a, p) => a + areaOf(p), 0);
      return Math.min(cap, Math.sqrt((printCover(tt) * w * h) / Math.max(1, area)));
    };
    // en montant le curseur, les dessins ne regrandissent jamais : l'échelle est la plus petite
    // rencontrée depuis le bas du curseur jusqu'ici
    let k = raw(t);
    for (let tt = 0; tt < t; tt += 0.02) k = Math.min(k, raw(tt));
    return clamp(k, 0.05, cap);
  }
  // Affiche : les pages de fond ont leur propre échelle, pour couvrir l'affiche en se chevauchant
  // (comme la toile calculée en atelier Toile) ; pas plus petites que 60 % de l'échelle des découpes,
  // ni plus de deux fois cette échelle (un collage de feuilles, pas un papier peint sous des timbres) ;
  // la plus grande page tient toujours entière dans le cadre ; au plus printCap
  function computeBgScale() {
    if (!printMode() || !state.canvasSize) return 1;
    const { w, h } = state.canvasSize;
    const kp = state.printScale || 1;
    const { bgArea } = paperAreas(state.drawings);
    if (!(bgArea > 0)) return kp;
    let k = clamp(Math.sqrt((1.5 * w * h) / bgArea), 0.6 * kp, 2 * kp);
    const m = state.bgMin || { long: 0, short: 0 };
    if (m.long > 0) k = Math.min(k, Math.max(w, h) / m.long, Math.min(w, h) / m.short);
    return clamp(k, 0.05, printCap());
  }

  // Tableau imprimé : la taille de l'impression dans le cadre choisi (sous le cadre, dans Tailles et dans la mise en scène)
  const printSizeText = (f) => (f.mat ? tr`Impression de ${fmt(f.w)} × ${fmt(f.h)} cm avec passe-partout, dans un cadre de ${fmt(f.frameW)} × ${fmt(f.frameH)} cm.` : tr`Impression de ${fmt(f.w)} × ${fmt(f.h)} cm, à la taille du cadre.`);
  // Texte sous le choix de toile : taille calculée, papier disponible, couverture.
  function updateScaleLabel() {
    const f = formatCm();
    const { bgArea, pieceArea } = paperAreas(state.drawings);
    const nBg = state.drawings.filter((d) => roleOf(d) === 'texture').length;
    const aside = state.paleCount && !allIn() ? tr` ${state.paleCount} feuille${state.paleCount > 1 ? 's' : ''} pâle${state.paleCount > 1 ? 's' : ''} (crayon, texte) mise${state.paleCount > 1 ? 's' : ''} de côté.` : '';
    let txt;
    if (f.frame) {
      txt = printSizeText(f); // tableau imprimé : la taille de l'impression dans le cadre choisi
    } else if (f.auto) {
      const near = nearestStock(f.w, f.h, 3).map((c) => tr`${stockWord(c.t[0])} ${c.w} × ${c.h} cm (${stockWord(c.t[3])}, fond ${Math.round((bgArea / c.area) * 100)} %)`);
      txt = tr`Toile calculée : ${f.w} × ${f.h} cm, pour que le fond (${nBg} pages colorées, ${fmt(bgArea / 1e4, 2)} m²) couvre tout en se chevauchant et que les découpes (${fmt(pieceArea / 1e4, 2)} m²) restent aérées. Toiles du commerce les plus proches : ${near.join(' · ')}. Choisissez-en une dans la liste pour composer dessus.`;
    } else {
      const cov = (state.coverage || 0) * 100;
      const advised = state.formatManual ? '' : tr('Toile Cultura conseillée pour vos dessins (changez-la dans la liste). ');
      txt = advised + (cov >= 114
        ? tr`Toile de ${f.w} × ${f.h} cm : le fond (${nBg} pages) la couvre avec ${Math.round(cov - 100)} % de recouvrement.`
        : cov >= 100
          ? tr`Toile de ${f.w} × ${f.h} cm : le fond (${nBg} pages) la couvre tout juste (${Math.round(cov)} %) ; les déchirures laisseront de petits jours.`
          : tr`Toile de ${f.w} × ${f.h} cm : il manque du papier, le fond ne couvre que ${Math.round(cov)} % de la toile. Choisissez une toile plus petite, ou passez d’autres dessins en fond.`);
    }
    $('scale-info').textContent = (txt + aside).trim();
    $('scale-info').hidden = !$('scale-info').textContent;
  }

  function sizePiece(p, k) {
    const c = cmPerPx(p.drawing) * k;
    p.wcm = p.canvas.width * c;
    p.hcm = p.canvas.height * c;
  }

  // ---------- Composition ----------

  // Où va chaque élément dans la scène : décision de Claude si disponible, sinon règles simples.
  const ZONES = ['ciel', 'milieu', 'sol'];
  const PLACES = ['ciel', 'horizon', 'sol', 'arriere', 'avant', 'soussol'];
  function direct(textures, pieces) {
    const noAi = textures.filter((t) => !t.drawing.ai);
    const sky = (t) => t.lum / 255 + (t.color[2] - t.color[0]) / 255;
    noAi.sort((a, b) => sky(b) - sky(a)).forEach((t, i) => {
      t.zone = i < noAi.length / 3 ? 'ciel' : i >= (2 * noAi.length) / 3 ? 'sol' : 'milieu';
    });
    textures.forEach((t) => {
      if (t.drawing.ai) { t.zone = t.drawing.ai.zone; t.importance = t.drawing.ai.importance; }
      // une page pâle (crayon gris, texte) fait un ciel de papier, tout dessous
      if ((t.colorful || 0) < 0.12) { t.zone = 'ciel'; t.importance = 0; }
      // place dans la scène : ciel, horizon ou terre
      const ap = t.drawing.ai && t.drawing.ai.place;
      t.place = ap === 'ciel' || ap === 'horizon' ? ap : ap === 'terre' || ap === 'sol' || ap === 'avant' || ap === 'soussol' ? 'terre' : (t.zone === 'ciel' ? 'ciel' : t.zone === 'sol' ? 'terre' : 'horizon');
    });
    const ranked = pieces.slice().sort((a, b) => rank(b) - rank(a));
    pieces.forEach((p) => {
      const ai = p.drawing.ai;
      if (p.ai) {
        // Claude a vu cet élément découpé lui-même : sa place, son importance
        p.place = p.ai.place;
        p.importance = p.ai.importance;
        p.grounded = p.place === 'sol' || p.place === 'arriere';
        p.zone = p.place === 'ciel' ? 'ciel' : p.place === 'horizon' ? 'milieu' : 'sol';
      } else if (ai) {
        p.zone = ai.zone;
        p.grounded = p.main ? ai.pose : false;
        p.importance = p.main ? ai.importance : 1;
        // place dans la scène : décision de Claude pour le sujet principal ; un second sujet de la même
        // page va au ciel seulement si la page est un ciel, sinon il se tient sur le sol
        p.place = p.main && PLACES.includes(ai.place) ? ai.place : p.main ? (ai.pose ? 'sol' : ai.zone === 'ciel' ? 'ciel' : ai.zone === 'sol' ? 'avant' : 'sol') : (ai.zone === 'ciel' ? 'ciel' : 'sol');
      } else {
        p.grounded = p.base > 0.55 && p.frac > 0.05;
        p.zone = p.grounded ? (p.frac > 0.3 ? 'sol' : 'milieu') : (p.frac < 0.06 ? 'ciel' : 'milieu');
        p.importance = ranked.indexOf(p) < 3 ? 3 : 1;
        // sans analyse : tout se tient sur le sol, sauf ce qui est franchement un ciel (petit, pâle, large)
        p.place = p.grounded ? 'sol' : (p.frac < 0.06 && p.colorful < 0.25 && p.canvas.width > p.canvas.height * 1.3) ? 'ciel' : 'sol';
      }
    });
  }

  function options() {
    const k = scale();
    const pieces = activePieces().filter((p) => p.enabled);
    pieces.forEach((p) => sizePiece(p, k));
    const kb = printMode() ? state.bgScale || k : k; // affiche : les pages de fond ont leur propre réduction
    const textures = state.drawings
      .filter((d) => roleOf(d) === 'texture')
      .map((d) => {
        ensureMaterial(d); // (un rôle changé sans passer par la fiche : la page de fond est préparée ici)
        const t = d.analysis.texture;
        const c = cmPerPx(d) * kb;
        return Object.assign({}, t, { drawing: d, wcm: t.canvas.width * c, hcm: t.canvas.height * c });
      });
    direct(textures, pieces);
    return {
      format: formatCm(),
      scale: k,
      density: Number($('density').value),
      rotation: 8, // rotation retenue des découpes (degrés) : réglage retiré, valeur fixe
      everything: allIn(), // densité au maximum : tous les dessins entrent dans l'œuvre
      densityT: (Number($('density').value) - 0.5) / 1.3, // position du curseur, de 0 à 1
      flat: printMode(), // impression : aplat uni, sans effet de peinture
      spread: printMode() && k < 0.6, // affiche aux dessins très réduits : répartis sur toute la surface
      // nombre de sujets fixé par le curseur (affiche : à l'échelle qui va avec ; toile : à taille réelle,
      // sur une toile conseillée à leur mesure) ; tout au maximum
      count: printMode() ? printCount(pieces, densityT()) : allIn() ? 0 : Math.max(1, Math.round(pieces.length * toileKeep())),
      maxGrow: printMode() ? printCap() / Math.max(0.05, k) : 1, // affiche : agrandissement encore permis pour remplir le cadre, jusqu'à printCap
      ground: state.ground && state.ground !== 'auto' ? state.ground : null,
      groundName: groundPaint() ? groundPaint()[0] : null,
      seed: state.seed,
      textures,
      pieces,
    };
  }

  // Scène : la toile automatique grandit (même proportion) pour que tout ce qui se tient au sol
  // tienne en deux rangées au plus, et que ce qui vole ait sa place dans le ciel.
  // Une scène est une sélection : au plus une vingtaine d'éléments, les plus nets et colorés (un
  // sujet reconnu par Claude passe devant), sans feuilles de texte ni fragments.
  const SCENE_MAX = 18;
  function sceneSelection(o) {
    const score = (p) => (p.importance || 1) * 2 + (p.colorful || 0) * 2 + (p.ai ? 1.5 : 0) + (p.main ? 0.5 : 0) + Math.min(1, (p.wcm * p.hcm) / 500) * 0.5;
    // (un sujet au trait noir — un petit animal — a peu de couleur mais une encre sombre)
    const ok = (p) => (p.ai ? p.ai.garder : ((p.colorful || 0) >= 0.12 || (p.inkDark || 0) >= 0.25) && !(p.drawing.textOnly));
    return o.pieces.filter(ok).sort((a, b) => score(b) - score(a)).slice(0, SCENE_MAX);
  }
  function sceneFormat(o) {
    const f = o.format;
    const place = (p) => p.place || (p.grounded ? 'sol' : 'ciel');
    const sel = sceneSelection(o);
    const standing = sel.filter((p) => ['sol', 'arriere'].includes(place(p)));
    const flying = sel.filter((p) => place(p) === 'ciel');
    const needW = standing.reduce((a, p) => a + p.wcm, 0) / 2.5 * 0.92 + 4;
    const skyArea = flying.reduce((a, p) => a + p.wcm * p.hcm, 0) * 1.6;
    const needH = Math.sqrt(skyArea / 0.55 / (f.w / f.h));
    const k = Math.min(2.2, Math.max(1, needW / f.w, needH / f.h));
    return { w: Math.round(f.w * k), h: Math.round(f.h * k), auto: true };
  }

  // Toile « adaptée aux dessins » pour la Galerie : une grille complète dont les cases accueillent les
  // dessins à taille réelle (case au 75e centile des tailles : les quelques très grands sont réduits,
  // les autres ne paraissent jamais minuscules), sans dépendre des pages de fond.
  // Toile « adaptée aux dessins » pour la Frise : une bande panoramique, haute comme les pages peintes
  // (ou comme le plus grand sujet), assez longue pour aligner les sujets à la suite.
  function friseFormat(o) {
    const tallest = Math.max(0, ...o.textures.map((t) => t.hcm), ...o.pieces.map((p) => p.hcm * 1.3));
    const h = Math.max(30, Math.min(70, tallest * 1.15));
    const run = o.pieces.reduce((a, p) => a + p.wcm, 0) * 0.78 + 8;
    // avec des pages peintes, la bande ne dépasse pas leur longueur totale (chaque page n'est posée qu'une fois)
    const band = o.textures.length ? o.textures.reduce((a, t) => a + t.wcm, 0) + 2 : Infinity;
    const w = Math.max(h * 2.2, Math.min(h * 3.6, run, band));
    return { w: Math.round(w), h: Math.round(h), auto: true };
  }

  // Toile « adaptée aux dessins » pour le Nuage : de l'air autour de chaque sujet (les découpes couvrent
  // environ 30 % de la toile), dans la proportion choisie.
  function nuageFormat(o) {
    const f = o.format;
    const area = o.pieces.reduce((a, p) => a + p.wcm * p.hcm, 0) / 0.42;
    const ratio = f.w / f.h;
    let h = Math.sqrt(area / ratio), w = h * ratio;
    const k = Math.min(1, 130 / Math.max(w, h));
    return { w: Math.round(Math.max(30, w * k)), h: Math.round(Math.max(24, h * k)), auto: true };
  }

  function galleryFormat(o) {
    const f = o.format;
    const byDrawing = new Map();
    o.pieces.forEach((p) => { const m = Math.max(p.wcm, p.hcm); if (!byDrawing.has(p.drawing) || m > byDrawing.get(p.drawing)) byDrawing.set(p.drawing, m); });
    o.textures.forEach((t) => { const d = t.drawing || t; if (!byDrawing.has(d)) byDrawing.set(d, Math.max(t.wcm || 0, t.hcm || 0)); });
    const dims = [...byDrawing.values()].filter((v) => v > 0).sort((a, b) => a - b);
    if (!dims.length) return f;
    const g = Compose.galleryShape(Compose.galleryCount(dims.length, o), f.w / f.h);
    const M = 3, gap = 1.6, pad = 1.6;
    const side = dims[Math.min(dims.length - 1, Math.floor(dims.length * 0.75))] + 2 * pad;
    let w = 2 * M + g.cols * side + (g.cols - 1) * gap, h = 2 * M + g.rows * side + (g.rows - 1) * gap;
    // au-delà de 130 cm de grand côté, la toile est ramenée à cette taille (les dessins sont alors un peu réduits)
    const k = Math.min(1, 130 / Math.max(w, h));
    w *= k; h *= k;
    return { w: Math.round(w), h: Math.round(h), auto: true };
  }

  // La page entière d'un dessin, préparée comme une page de fond (quel que soit son rôle) : le Village
  // y taille ses carreaux de couleur, et une œuvre rouverte les y retrouve.
  function pageTexture(d) {
    const a = d.analysis;
    if (!a.texture && a.page) buildTexture(d);
    return a.texture || null;
  }
  // Village : les grandes zones de couleur des dessins, repérées une fois par dessin (en pixels de sa
  // page de fond) : la page entière d'une page de fond, l'intérieur des sujets d'un dessin découpé
  // (jamais le sol ou la table d'une photo, autour du dessin).
  function patchRectsOf(d) {
    const a = d.analysis, role = roleOf(d);
    const key = `${role}|${(a.pieces || []).map((p) => (p.enabled === false ? 0 : p.canvas.width)).join(',')}`;
    if (a.patchRects && a.patchRects.key === key) return a.patchRects.list;
    const minPx = 2.2 / cmPerPx(d); // au moins 2,2 cm de côté, à taille réelle
    let list = [];
    if (role === 'texture') {
      const t = pageTexture(d);
      if (t) list = Compose.colorPatches(t.canvas, minPx);
    } else if (role === 'cutout' && a.page) {
      const mx = a.page.width * 0.015, my = a.page.height * 0.015; // (la page de fond est rognée d'autant : voir textureFrom)
      (a.pieces || []).filter((p) => p.enabled !== false && p.src).forEach((p) => {
        const kx = p.src.w / p.canvas.width, ky = p.src.h / p.canvas.height;
        Compose.colorPatches(p.canvas, minPx / kx).forEach((r) => {
          const x = p.src.x + r.x * kx - mx, y = p.src.y + r.y * ky - my;
          if (x >= 0 && y >= 0) list.push({ x, y, w: r.w * kx, h: r.h * ky, color: r.color, ink: r.ink });
        });
      });
    }
    a.patchRects = { key, list };
    return list;
  }
  function villagePatches(o) {
    const kb = printMode() ? state.bgScale || o.scale : o.scale;
    const out = [];
    state.drawings.forEach((d) => {
      const rects = patchRectsOf(d);
      if (!rects.length) return;
      const t = pageTexture(d);
      if (!t) return;
      const c = cmPerPx(d) * kb;
      rects.forEach((r) => {
        const sw = Math.min(r.w, t.canvas.width - r.x), sh = Math.min(r.h, t.canvas.height - r.y);
        if (sw > 4 && sh > 4) out.push({ src: t.canvas, drawing: d, sx: r.x, sy: r.y, sw, sh, wcm: sw * c, hcm: sh * c, color: r.color, ink: r.ink });
      });
    });
    return out;
  }

  // Les styles proposés à chaque fois, avec tous les dessins.
  const STYLES = [
    { id: 'paysage', name: tr('Paysage'), hint: tr('ciel, milieu, sol') },
    { id: 'frise', name: tr('Frise'), hint: tr('une bande, les dessins à la suite') },
    { id: 'nuage', name: tr('Nuage'), hint: tr('dispersés sur un fond uni, bien droits') },
    { id: 'tournesol', name: tr('Tournesol'), hint: tr('spirale depuis le cœur') },
    { id: 'courtepointe', name: tr('Courtepointe'), hint: tr('patchwork, un médaillon par carreau') },
    { id: 'cabinet', name: tr('Cabinet de curiosités'), hint: tr('les plus beaux, en rangées') },
    { id: 'galerie', name: tr('Galerie'), hint: tr('grille de cadres, un dessin par case') },
    { id: 'popart', name: tr('Pop art'), hint: tr('chaque dessin sur une couleur vive') },
    // (plus proposé : une œuvre déjà faite en Village se rouvre telle quelle)
    { id: 'village', name: tr('Village'), hint: tr('scène de village sur un patchwork de couleurs') },
  ];

  // La toile Cultura la plus proche d'un format calculé par un style (même orientation) : surface et
  // proportion comptent, pour qu'une Frise aille sur une toile panoramique et une Galerie sur sa grille.
  function nearestCultura(f) {
    const land = f.w >= f.h;
    let best = null;
    CULTURA.forEach((t) => {
      const w = land ? t[1] : t[2], h = land ? t[2] : t[1];
      // (une toile plus petite que le format calculé coûte plus cher qu'une plus grande : les
      // dessins, à taille réelle, ont besoin de place)
      const la = Math.log((w * h) / (f.w * f.h));
      const pen = (la < 0 ? -la * 2.5 : la) + Math.abs(Math.log((w / h) / (f.w / f.h))) * 1.5 + (t[0] === 'classique' ? 0.1 : 0);
      if (!best || pen < best.pen) best = { w, h, pen };
    });
    return { w: best.w, h: best.h, auto: false, advised: true };
  }

  // la Galerie (grille de cases, dessins réduits) et le Pop art (un dessin répété, des cases peintes)
  // n'ont de sens qu'en tableau imprimé ; en collage, ils ne sont pas proposés (sauf pour une œuvre
  // rouverte dans ce style, qui garde sa place) ; le Village n'est plus proposé, une œuvre déjà faite
  // dans ce style se rouvre seulement
  function activeStyles() {
    const pinned = (id) => !!(state.pinned && state.pinned.style === id);
    return STYLES.filter((st) => (st.id === 'village' ? pinned('village') : st.id === 'galerie' || st.id === 'popart' ? printMode() || pinned(st.id) : true));
  }
  function regenerate(opts) {
    if (!state.drawings.length) return;
    // tableau imprimé, nouvelle œuvre : à sa première composition, le cadre suit le nombre de dessins
    // (30 × 40 jusqu'à 4, 50 × 70 au-delà : peu de dessins, à leur taille réelle au plus, paraîtraient
    // perdus dans un grand cadre) ; ensuite il ne change plus de lui-même, et un cadre choisi à la main
    // garde l'œuvre telle quelle, à l'échelle (keepPrintComp)
    if (printMode() && !state.comp && !state.formatManual) {
      const n = state.drawings.filter((d) => roleOf(d) !== 'off').length;
      const f = n <= 4 ? FRAME_SMALL : FRAME_DEFAULT;
      if ([...$('format').options].some((o) => o.value === f)) $('format').value = f;
    }
    if (state.comp && !state.restoring && !(opts && opts.noCommit)) commit();
    if (!printMode() && !state.formatManual) pickCanvas();
    planCoverage();
    state.canvasSize = formatCm();
    noteCompFrame();
    state.printScale = computePrintScale();
    state.bgScale = computeBgScale();
    applyOrientations();
    updateScaleLabel();
    activePieces().forEach((p) => (p.placed = false));
    const prev = state.comp; // pour garder les pages de fond retouchées à la main
    const o = options();
    // toile conseillée (atelier Toile, pas de choix du client) : les styles qui ont leur propre
    // format (bande, grille, nuage, scène) prennent la toile Cultura la plus proche du leur
    const advised = !printMode() && !state.formatManual;
    const own = (f) => (o.format.auto ? f : nearestCultura(f));
    // une œuvre rouverte en Galerie reprend la couleur de son trait
    if (state.pinned && state.pinned.style === 'galerie' && state.pinned.frameColor) state.frameColor = state.pinned.frameColor === FRAME_INK ? 'auto' : state.pinned.frameColor;
    state.proposals = activeStyles().map((st, i) => {
      const so = Object.assign({}, o, { style: st.id, seed: o.seed + i * 7919 });
      if (st.id === 'scene') { so.pieces = sceneSelection(o); if (o.format.auto || advised) so.format = own(sceneFormat(o)); }
      if (st.id === 'galerie' && (o.format.auto || advised)) so.format = own(galleryFormat(o));
      if (st.id === 'frise' && (o.format.auto || advised)) so.format = own(friseFormat(o));
      if (st.id === 'nuage' && (o.format.auto || advised)) so.format = own(nuageFormat(o));
      if (st.id === 'village') so.patches = villagePatches(o);
      // Frise et Nuage montrent tous les dessins (ou presque) : le curseur de densité part plus haut
      if (st.id === 'frise' || st.id === 'nuage') so.densityT = Math.max(so.densityT, 0.8);
      if (st.id === 'scene' && state.sceneLayout) { so.sceneLayout = state.sceneLayout; if (o.format.auto || advised) so.format = own(state.sceneLayout.format); }
      if (state.ground === 'auto' && st.id !== 'galerie') { const paint = pickGround(o, st.id); so.ground = paint[1]; so.groundName = paint[0]; }
      // impression : fond uni, toujours (pas de toile nue ni de papier)
      if (printMode() && !so.ground && st.id !== 'galerie') { const paint = pickGround(o, st.id); so.ground = paint[1]; so.groundName = paint[0]; }
      const comp = Compose.generate(so);
      if (st.id === 'galerie') comp.frameColor = frameHex();
      return { style: st, comp };
    });
    const fc = formatCm();
    const texOf = new Map(o.textures.map((t) => [t.canvas, t.drawing]));
    state.proposals.forEach((pr) => pr.comp.bg.forEach((L) => { if (!L.paper && !L.drawing && texOf.has(L.src)) L.drawing = texOf.get(L.src); })); // (voir pageDrawing)
    if (fc.frame) state.proposals.forEach((pr) => { pr.comp.frameKey = fc.key; pr.comp.mat = fc.mat; });
    state.active = Math.min(state.active || 0, state.proposals.length - 1);
    // première composition d'une nouvelle œuvre : la proposition qui remplit le mieux l'œuvre (voir fillScore)
    if (!prev && !state.pinned && !state.restoring) state.active = bestFilled(state.proposals);
    // une composition rouverte reste telle quelle tant qu'on ne demande pas d'autres propositions
    if (state.pinned) {
      const i = state.proposals.findIndex((pr) => pr.style.id === state.pinned.style);
      if (i >= 0) { state.proposals[i].comp = state.pinned; state.active = i; }
    }
    if (prev && !state.restoring) { const p = state.proposals.find((pr) => pr.style.id === prev.style); if (p) carryBgEdits(prev, p.comp); }
    state.comp = state.proposals[state.active].comp;
    syncFormatWith(state.comp);
    renderProposals();
    state.selected = null;
    state.bgCache = null;
    renderDetail();
    render();
    updateExportInfo();
    updateLabel();
    renderSizeGate();
    refreshLists(); // (les découpes que la proposition ne pose pas passent sous « Non utilisé »)
  }

  /*
   * La première proposition montrée doit occuper toute l'œuvre : chaque proposition est mesurée sur une
   * grille de 30 cases de large (pages de fond, cases du Pop art, et les découpes d'après leur forme
   * réelle), en part couverte et en part couverte de sa région la plus vide (l'œuvre coupée en 3 × 3) ;
   * un ciel resté vide pèse lourd. La Galerie, le Cabinet et le Pop art, aux règles à part (cases,
   * rangées, aplats), ne sont pas choisis d'office ; à égalité, l'ordre des styles décide.
   */
  function fillScore(comp) {
    const W = comp.W, H = comp.H, gx = 30, gy = Math.max(6, Math.round((30 * H) / W));
    const cov = new Uint8Array(gx * gy);
    const mark = (L, inside) => {
      const i0 = Math.max(0, Math.floor(((L.x - L.w / 2) / W) * gx)), i1 = Math.min(gx - 1, Math.ceil(((L.x + L.w / 2) / W) * gx));
      const j0 = Math.max(0, Math.floor(((L.y - L.h / 2) / H) * gy)), j1 = Math.min(gy - 1, Math.ceil(((L.y + L.h / 2) / H) * gy));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        if (cov[j * gx + i]) continue;
        const x = ((i + 0.5) * W) / gx, y = ((j + 0.5) * H) / gy;
        if (Math.abs(x - L.x) <= L.w / 2 && Math.abs(y - L.y) <= L.h / 2 && inside(x, y)) cov[j * gx + i] = 1;
      }
    };
    if (comp.tiles && comp.tiles.length) cov.fill(1);
    (comp.bg || []).forEach((L) => { if (!L.paper) mark(L, () => true); });
    (comp.items || []).forEach((L) => {
      const hm = L.piece && L.piece.hit;
      mark(L, (x, y) => {
        if (!hm || !hm.data) return true;
        let u = (x - (L.x - L.w / 2)) / L.w;
        const v = (y - (L.y - L.h / 2)) / L.h;
        if (L.flip) u = 1 - u;
        return !!hm.data[Math.min(hm.h - 1, Math.floor(v * hm.h)) * hm.w + Math.min(hm.w - 1, Math.floor(u * hm.w))];
      });
    });
    let n = 0;
    cov.forEach((c) => { n += c; });
    let worst = 1;
    for (let bj = 0; bj < 3; bj++) for (let bi = 0; bi < 3; bi++) {
      let a = 0, t = 0;
      for (let j = Math.floor((bj * gy) / 3); j < Math.floor(((bj + 1) * gy) / 3); j++) for (let i = Math.floor((bi * gx) / 3); i < Math.floor(((bi + 1) * gx) / 3); i++) { a += cov[j * gx + i]; t++; }
      if (t) worst = Math.min(worst, a / t);
    }
    return 0.4 * (n / cov.length) + 0.6 * worst;
  }
  function bestFilled(proposals) {
    let best = 0, bestS = -1;
    proposals.forEach((pr, i) => {
      if (['galerie', 'cabinet', 'popart', 'village'].includes(pr.style.id)) return;
      let sc = -1;
      try { sc = fillScore(pr.comp); } catch (e) { sc = -1; }
      pr.fill = sc;
      if (sc > bestS + 0.02) { best = i; bestS = sc; }
    });
    return best;
  }

  // Les réponses de Claude arrivent après coup (plusieurs secondes, voire une minute) : si la composition
  // affichée a déjà été retouchée à la main entre-temps, elle reste telle quelle ; seules les autres
  // propositions profitent des nouveaux réglages.
  const touched = () => { if (state.comp) state.comp.touched = true; };
  function regenerateAfterAI() {
    const kept = !!(state.comp && state.comp.touched && !state.pinned);
    if (kept) state.pinned = state.comp;
    regenerate();
    return kept;
  }

  // Réglages selon le style actif : en Galerie (fond blanc fixe), le nuancier du fond règle la
  // couleur du trait des cases ; ailleurs, la couleur du fond
  function updateSettingsFor(comp) {
    const gal = !!(comp && comp.style === 'galerie');
    const label = gal ? tr('Couleur du trait') : tr('Couleur du fond');
    $('ground-label').textContent = label;
    $('ground-pop-title').textContent = label;
    $('ground-pop').setAttribute('aria-label', label);
    $('ground-open').setAttribute('aria-label', label);
    // Pop art : les cases de couleur couvrent toute l'œuvre, le choix du fond n'aurait aucun effet
    const pop = !!(comp && comp.style === 'popart');
    $('ground-open').hidden = pop;
    const field = document.querySelector('.ground-field');
    if (field) field.hidden = pop;
    if (pop) setGroundPop(false);
    syncSwatchVisibility();
    syncSwatches();
  }

  // Cartel sous l'œuvre, comme au musée.
  /*
   * Ordinateur : le cartel se place dans la bande libre entre la barre de densité (à gauche) et la
   * barre d'outils (à droite), mesurées pour de vrai (leur largeur change avec le compteur, la
   * pastille de couleur, la langue). Bande trop étroite : il passe au-dessus des deux barres.
   */
  function layoutLabel() {
    const label = $('label'), stage = label && label.parentElement;
    if (!stage || window.innerWidth < 861) return;
    // (« Mettre en scène » est en haut à gauche de la zone d'édition, sous la barre d'outils : rien à
    // mesurer ici ; le cartel se pose sous l'œuvre, voir placeLabel)
  }
  // L'astuce « Cliquez sur un des dessins… » se pose au milieu de l'œuvre en hauteur (ordinateur et
  // téléphone) ; l'œuvre zoomée déborde : elle reste dans la zone visible
  function placeHint(artMidPx, dpr) {
    const el = $('edit-hint');
    if (!el) return;
    const top = canvas.offsetTop + artMidPx / dpr;
    const lo = canvas.offsetTop + 40, hi = canvas.offsetTop + canvas.clientHeight - 40;
    el.style.top = `${Math.round(Math.max(lo, Math.min(hi, top)))}px`;
  }
  // Le cartel (type de proposition, taille de l'impression) se pose juste sous l'œuvre, centré
  // (ordinateur) ; sur téléphone, il garde sa place au-dessus du tiroir
  function placeLabel(artBottomPx, dpr) {
    const label = $('label');
    if (!label) return;
    if (mobileQuery.matches) { label.style.top = ''; return; }
    const top = canvas.offsetTop + artBottomPx / dpr + 8;
    const max = canvas.offsetTop + canvas.clientHeight - 30; // l'œuvre zoomée déborde : le cartel reste visible en bas
    label.style.top = `${Math.round(Math.min(top, max))}px`;
    // écran étroit (œuvre en portrait, cartel bas) : le cartel, centré, s'arrête avant « Commander » et passe sur deux lignes
    label.style.maxWidth = '';
    const cta = document.querySelector('.order-cta-desk');
    if (!cta || cta.hidden) return;
    const c = cta.getBoundingClientRect(), l = label.getBoundingClientRect(), mid = (l.left + l.right) / 2;
    if (l.top < c.bottom && c.top < l.bottom && c.left - 8 < l.right) label.style.maxWidth = `${Math.max(120, Math.floor(2 * (c.left - 8 - mid)))}px`;
  }
  window.addEventListener('resize', () => layoutLabel());
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => layoutLabel());
    ['density-bar', 'scene-open'].forEach((id) => { if ($(id)) ro.observe($(id)); });
    document.querySelectorAll('.zoom').forEach((z) => ro.observe(z));
  }
  function updateLabel() {
    const el = $('label');
    updateSettingsFor(state.comp);
    updateGroundName();
    $('density-bar').hidden = !state.comp;
    $('scene-open').hidden = !state.comp;
    $('scene-open-side').hidden = !state.comp;
    // (l'exemple ne se commande pas : « Commander » n'apparaît qu'avec ses propres dessins ; on n'y ajoute pas
    // non plus ses dessins : seulement « Commencer une nouvelle œuvre »)
    document.querySelectorAll('.order-cta').forEach((b) => { b.hidden = !state.comp || onlySamples(); });
    document.body.classList.toggle('sample-on', onlySamples());
    layoutLabel();
    $('toolbar').hidden = !state.comp;
    $('zoom-bar').hidden = !state.comp; // sans œuvre : ni barre d'outils ni zoom, l'accueil vide est centré
    if ($('stage-generate')) $('stage-generate').hidden = !state.comp; // (le bouton rond « Nouvelles propositions »)
    showStyleStack(); // (la pile des styles, sur l'œuvre, au téléphone)
    if ($('gen-hint')) $('gen-hint').hidden = !state.comp || genHintSeen; // (sa note écrite à la main, jusqu'au premier clic de cette visite)
    placeGenHint();
    const partial = $('partial-note');
    if (partial) partial.hidden = true;
    let usedCount = 0;
    if (state.comp) {
      const c = state.comp;
      const used = new Set();
      c.items.forEach((L) => used.add(L.piece.drawing));
      state.drawings.forEach((d) => { if (d.analysis.texture && c.bg.some((L) => !L.paper && pageDrawing(L) === d)) used.add(d); });
      usedCount = used.size;
      $('density-note').textContent = tr`${used.size} sur ${state.drawings.length}`;
      // styles qui ne retiennent qu'une sélection : on le dit, et on propose d'ajouter le reste
      const left = unusedDrawings();
      if (partial && c.total && left.length && !allIn()) {
        partial.hidden = false;
        // Galerie : le curseur de densité au maximum fait une case pour chaque dessin ; Cabinet : les
        // étagères sont pleines, on le dit sans proposer d'entasser
        const gallery = c.style === 'galerie';
        $('partial-add').hidden = !(gallery && Number($('density').value) < Number($('density').max));
        partial.querySelector('span').textContent = left.length === 1
          ? tr`Ce style met en valeur une sélection : 1 dessin n’est pas retenu${gallery ? '' : tr(' (plus de place sur les étagères)')}. Il est dans Dessins, sous « Non utilisé ».`
          : tr`Ce style met en valeur une sélection : ${left.length} dessins ne sont pas retenus${gallery ? '' : tr(' (plus de place sur les étagères)')}. Ils sont dans Dessins, sous « Non utilisé ».`;
      }
    }
    if (!state.comp) { el.hidden = true; return; }
    el.hidden = false;
    const st = STYLES.find((x) => x.id === state.comp.style) || STYLES[0];
    const t = titleFor(st.id);
    $('label-title').textContent = t ? `« ${t} »` : '';
    $('label-title').hidden = !t;
    const c = state.comp;
    // sous l'œuvre, en petit : le type de proposition et la taille de l'impression (ou de la toile)
    $('label-meta').textContent = printMode() ? tr`${st.name} · impression ${fmt(c.W)} × ${fmt(c.H)} cm` : tr`${st.name} · toile ${fmt(c.W)} × ${fmt(c.H)} cm`;
    renderAside();
    layoutLabel();
  }

  function unusedDrawings() {
    const c = state.comp;
    if (!c) return [];
    const used = new Set();
    c.items.forEach((L) => used.add(L.piece.drawing));
    state.drawings.forEach((d) => { if (d.analysis.texture && c.bg.some((L) => !L.paper && pageDrawing(L) === d)) used.add(d); });
    return state.drawings.filter((d) => roleOf(d) !== 'off' && !used.has(d));
  }
  // Galerie : une case par dessin quand la densité est au maximum
  function includeAll() {
    const d = $('density');
    d.value = d.max;
    d.dispatchEvent(new Event('change'));
  }

  function titleFor(styleId) {
    return (state.titles && state.titles[styleId]) || state.title || '';
  }

  // Vignettes des trois propositions ; un clic ouvre la proposition sur la toile pour la retoucher.
  function thumbOfComp(comp) {
    const s = 360 / comp.W;
    const c = Extract.makeCanvas(comp.W * s, comp.H * s);
    const x = c.getContext('2d');
    Compose.renderBg(x, comp, s, false);
    Compose.renderItems(x, comp, s, false);
    return c.toDataURL('image/jpeg', 0.8);
  }

  function renderProposals() {
    const box = $('proposals');
    box.innerHTML = '';
    const thumbs = [];
    (state.proposals || []).forEach((pr, i) => {
      const b = document.createElement('button');
      b.className = `proposal${i === state.active ? ' on' : ''}`;
      b.setAttribute('aria-pressed', i === state.active ? 'true' : 'false');
      const t = titleFor(pr.style.id);
      const sub = t ? `« ${esc(t)} »` : (pr.comp.total ? (pr.comp.kept === 1 ? tr`1 dessin sur ${esc(pr.comp.total)}` : tr`${esc(pr.comp.kept)} dessins sur ${esc(pr.comp.total)}`) : pr.style.hint);
      b.innerHTML = `<img src="${thumbOfComp(pr.comp)}" alt=""><b>${pr.style.name}</b><small>${sub}</small>`;
      b.onclick = () => selectProposal(i);
      // (pas d'icône panier sur les propositions : on commande l'œuvre affichée, par « Commander » ou l'étape Exporter)
      const wrap = document.createElement('div');
      wrap.className = 'proposal-wrap';
      wrap.append(b);
      box.appendChild(wrap);
      thumbs.push({ src: b.querySelector('img').src, name: pr.style.name });
    });
    renderStyleStack(thumbs);
  }

  /*
   * Téléphone (tiroir baissé) et ordinateur : les styles de l'œuvre en pile de cartes, dans l'angle bas droit de l'œuvre
   * (le style affiché sur le dessus) ; la toucher ouvre « Choisir un style », par-dessus l'œuvre. Sa croix la
   * range dans une languette au bord droit, qui la ramène ; ce choix est mémorisé. L'onglet (la section) Propositions reste.
   */
  function stackHidden() { try { return localStorage.getItem('atelier.pile-styles') === '0'; } catch (e) { return false; } }
  function renderStyleStack(thumbs) {
    const props = state.proposals || [];
    const on = Math.max(0, Math.min(props.length - 1, state.active || 0));
    if (thumbs && thumbs.length) {
      const top = [thumbs[(on + 2) % thumbs.length], thumbs[(on + 1) % thumbs.length], thumbs[on]];
      $('style-stack-cards').innerHTML = top.map((t) => `<img src="${t.src}" alt="">`).join('');
      $('style-stack-count').textContent = tr`${thumbs.length} styles`;
      const grid = $('style-pick-grid');
      grid.innerHTML = '';
      thumbs.forEach((t, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `style-pick-item${i === on ? ' on' : ''}`;
        b.setAttribute('aria-pressed', i === on ? 'true' : 'false');
        b.innerHTML = `<img src="${t.src}" alt=""><small>${t.name}</small>`;
        b.onclick = () => { setStylePick(false); if (i !== state.active) selectProposal(i); };
        grid.appendChild(b);
      });
    }
    showStyleStack();
  }
  function showStyleStack() {
    const can = !!state.comp && (state.proposals || []).length > 1;
    $('style-stack').hidden = !can || stackHidden();
    $('style-stack-show').hidden = !can || !stackHidden();
    if (!can) setStylePick(false);
    placeStyleStack();
  }
  function setStylePick(open) {
    const pick = $('style-pick');
    if (pick.hidden === !open) return;
    pick.hidden = !open;
    placeStyleStack();
    if (open) { const f = pick.querySelector('.style-pick-item.on') || pick.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
  }
  // la pile au coin bas droit de l'œuvre, qu'elle déborde (la partie visible, sous le zoom), au-dessus de « Commander » et du
  // curseur ; la languette au bord droit, à la même hauteur ; le choix, posé sur le bas de l'œuvre (téléphone) ou juste
  // au-dessus de la pile (ordinateur, où elle est un peu plus grande : 1,25 fois, ancrée en bas à droite)
  function placeStyleStack(lim) {
    const comp = state.comp;
    if (!comp || !canvas.offsetParent) return;
    const mobile = mobileQuery.matches, k = mobile ? 1 : 1.25;
    const v = view, top = canvas.offsetTop, left = canvas.offsetLeft, stage = canvas.offsetParent;
    if (lim === undefined) lim = artLimit(v.dpr);
    let bottom = Math.min(top + canvas.clientHeight - 8, top + (v.oy + comp.H * v.s) / v.dpr - 8);
    if (lim != null) bottom = Math.min(bottom, top + lim / v.dpr - 4);
    // (elle dépasse de l'œuvre sur la droite, pour qu'on la voie bien : à moitié dehors, à 4 px du bord au plus)
    const right = Math.min(left + canvas.clientWidth - 4, left + (v.ox + comp.W * v.s) / v.dpr + 40), x = right - 86;
    // ordinateur : jamais sur la barre du zoom, le curseur, « Ajouter au panier » ni le cartel (œuvre agrandie)
    if (!mobile) {
      const sr = stage.getBoundingClientRect();
      for (const el of [$('zoom-bar'), $('density-bar'), document.querySelector('.order-cta-desk'), $('label')]) {
        if (!el || el.hidden || !el.offsetParent) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.left - sr.left < right && r.right - sr.left > right - 86 * k && r.top - sr.top < bottom) bottom = Math.min(bottom, r.top - sr.top - 8);
      }
    }
    const st = $('style-stack'), show = $('style-stack-show'), pick = $('style-pick');
    st.style.left = `${Math.round(x)}px`;
    st.style.top = `${Math.round(bottom - 92)}px`;
    show.style.top = `${Math.round(bottom - 46 - 12)}px`;
    if (pick.hidden) return;
    if (mobile) {
      pick.style.left = '';
      pick.style.bottom = `${Math.round(Math.max(8, stage.clientHeight - bottom - 18))}px`;
    } else {
      const w = pick.offsetWidth || 460;
      pick.style.left = `${Math.round(Math.max(12, Math.min(stage.clientWidth - w - 12, right - w)))}px`;
      pick.style.bottom = `${Math.round(Math.max(8, stage.clientHeight - bottom + 92 * k + 12))}px`;
    }
    // (écran bas, téléphone pliant en paysage : le choix ne sort jamais par le haut, quitte à couvrir la pile)
    if (pick.offsetTop < 12) pick.style.bottom = `${Math.round(Math.max(8, stage.clientHeight - pick.offsetHeight - 12))}px`;
  }
  $('style-stack-open').onclick = () => setStylePick($('style-pick').hidden);
  $('style-stack-hide').onclick = () => {
    try { localStorage.setItem('atelier.pile-styles', '0'); } catch (e) { /* ignoré */ }
    setStylePick(false);
    showStyleStack();
  };
  $('style-stack-show').onclick = () => {
    try { localStorage.removeItem('atelier.pile-styles'); } catch (e) { /* ignoré */ }
    showStyleStack();
  };
  $('style-pick').querySelector('[data-close]').onclick = () => setStylePick(false);
  document.addEventListener('pointerdown', (e) => { const pick = $('style-pick'); if (!pick.hidden && !pick.contains(e.target) && !$('style-stack').contains(e.target)) setStylePick(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('style-pick').hidden) { e.stopImmediatePropagation(); setStylePick(false); } }); // (Échap ne quitte pas aussi le plein écran)

  /*
   * Scène : au moment où on la choisit, Claude regarde chaque élément découpé qu'il n'a pas encore vu
   * (sujet, à garder, place), puis la composition est refaite. Sans Claude, la forme décide.
   */
  async function analyseForScene() {
    if (state.sceneBusy) return;
    const need = activePieces().some((p) => p.enabled && !p.ai) || !state.sceneLayout;
    if (!need) return;
    const sample = window.claude && window.claude.use ? await window.claude.use('sample') : null;
    if (!sample) { aiStatus(tr('Scène : sans Claude, les sujets sont placés d’après leur forme (tout au sol, nuages au ciel).')); return; }
    const limits = await sample.limits().catch(() => null);
    if (!limits || !limits.images) return;
    state.sceneBusy = true;
    try {
      const n = await directPieces(sample, limits);
      curate();
      planCoverage();
      const keep = state.active;
      if (n) { regenerateAfterAI(); if (state.active !== keep) selectProposal(keep); }
      // puis Claude compose la scène lui-même : où va chaque élément, sur la toile
      const laid = await composeScene(sample, limits);
      if (laid) {
        const kept = regenerateAfterAI();
        aiStatus(kept ? tr('Scène composée par Claude ; l’œuvre affichée garde vos retouches.') : tr`Scène composée par Claude : ${laid} éléments placés${state.sceneLayout.titre ? ` · « ${state.sceneLayout.titre} »` : ''}.`);
        if (state.active !== keep) selectProposal(keep);
      } else aiStatus(tr`Scène : Claude a regardé ${n} éléments découpés et placé chacun (ciel, sol, premier plan…).`);
    } catch (e) {
      const why = { not_granted: tr('autorisation refusée'), rate_limited: tr('trop de demandes, réessayez plus tard'), refused: tr('demande refusée') }[e && e.code];
      aiStatus(tr`Scène : Claude n’a pas pu regarder les éléments${why ? ` (${why})` : ''} ; placement d’après la forme.`);
    } finally { state.sceneBusy = false; }
  }

  /*
   * Claude compose la scène : il reçoit chaque élément (découpe ou page de fond) avec sa taille
   * réelle, la toile en cm, et rend la position, l'inclinaison et le plan de chacun.
   */
  async function composeScene(sample, limits) {
    const o = options();
    const fmt = o.format.auto ? sceneFormat(o) : o.format;
    const W = fmt.w, H = fmt.h;
    const els = [];
    o.textures.forEach((t) => { if (t.wcm <= W * 0.6 && t.hcm <= H * 0.7) els.push({ kind: 'page', t, w: t.wcm, h: t.hcm, src: t.canvas, label: t.drawing.ai ? t.drawing.ai.sujet : tr('page peinte') }); });
    // on propose à Claude un peu plus que la sélection automatique : il choisit lui-même
    const cand = sceneSelection(Object.assign({}, o, { pieces: o.pieces })).concat(o.pieces.filter((p) => !sceneSelection(o).includes(p)).slice(0, 12));
    cand.forEach((p) => els.push({ kind: 'decoupe', p, w: p.wcm, h: p.hcm, src: p.canvas, label: p.ai ? p.ai.sujet : (p.drawing.ai ? p.drawing.ai.sujet : 'sujet') }));
    if (!els.length) return 0;
    const cap = Math.min(els.length, limits.images.maxCount * 30);
    const list = els.slice(0, cap);
    const nSheets = Math.min(limits.images.maxCount, Math.ceil(list.length / 24));
    const per = Math.ceil(list.length / nSheets);
    const sheets = [];
    for (let i = 0; i < list.length; i += per) sheets.push(await pieceSheet(list.map((e) => ({ p: { canvas: e.src } })).slice(i, i + per), i));
    aiStatus(tr`Claude compose la scène avec ${list.length} éléments…`);
    const inv = list.map((e, i) => tr`${i + 1}. ${e.kind === 'page' ? 'PAGE DE FOND' : tr('découpe')} « ${e.label} » ${e.w.toFixed(0)}×${e.h.toFixed(0)} cm`).join('\n');
    const prompt = `Tu es un artiste qui compose un collage : une scène de paysage faite UNIQUEMENT de dessins d'enfants, collés à leur taille réelle sur une toile de ${W} × ${H} cm (largeur × hauteur), fond peint uni.
Voici les ${list.length} éléments (planches contact : le numéro est en haut à gauche de chaque case), avec leur taille réelle en cm :
${inv}

Compose une BELLE scène cohérente, comme une illustration de livre pour enfants : un vrai paysage avec un ciel, un horizon, un sol, et des personnages et des animaux qui y vivent.

Croquis de la toile (y en cm, de haut en bas) :
- de 0 à ${Math.round(H * 0.35)} : le CIEL (pages de fond claires ou bleues à plat le long du bord haut, puis soleil, nuages, oiseaux)
- de ${Math.round(H * 0.35)} à ${Math.round(H * 0.6)} : l'HORIZON (collines, montagnes, mer, maisons au loin, arbres)
- vers ${Math.round(H * 0.78)} : la LIGNE DE SOL où les personnages et animaux posent les pieds (le bas de l'élément)
- de ${Math.round(H * 0.85)} à ${H} : le PREMIER PLAN (herbe, prairies, fleurs, eau et poissons), pages de fond brunes ou vertes en terre, enfoncées dans le bord bas

Règles :
- Une scène est une SÉLECTION : garde entre 10 et 18 éléments, les plus beaux et ceux qui font le paysage et ses habitants. Mets tous les autres dans "exclus" (pages de texte, feuilles au crayon sans sujet net, fragments, doublons).
- Les PAGES DE FOND sont des papiers peints entiers : elles font le décor (ciel, collines, terre, eau) et vont derrière tout le reste (plans 0 à 2). Elles peuvent dépasser des bords de la toile (ce qui dépasse sera rogné) et se chevaucher.
- Le ciel occupe le haut (environ le tiers supérieur), le sol le bas. Soleil, nuages, oiseaux, étoiles, arcs-en-ciel vont dans le ciel.
- Personnages, animaux, maisons, arbres, fleurs, véhicules se tiennent DEBOUT sur le sol : leurs pieds (bas de l'élément) posés sur une ligne de sol ou un peu au-dessus/au-dessous pour la profondeur. Les plus grands plutôt devant, les petits plus loin (plus haut, derrière). Un personnage ne flotte jamais dans le ciel.
- Poissons, bateaux et tout ce qui vit dans l'eau vont en bas, dans une zone d'eau. Herbe, prairies, bandes de fleurs se couchent au premier plan, en bas, devant.
- Rien n'est agrandi ni réduit. Les éléments peuvent se chevaucher un peu, mais ne cache jamais le visage ou le corps d'un personnage ou d'un animal ; répartis les sujets sur toute la largeur, en groupes qui racontent quelque chose (une famille devant la maison, les animaux près de l'arbre…).
- Les pages de fond retenues couvrent le ciel sur toute la largeur et la terre en bas ; pas de petite page isolée dans un coin.
- Coordonnées : x et y sont le CENTRE de l'élément en cm (0,0 en haut à gauche, x vers la droite, y vers le bas). rot : inclinaison en degrés (-20 à 20, 0 le plus souvent). plan : 0 (tout au fond) à 9 (tout devant).

Réfléchis à la scène avant de répondre, puis réponds uniquement avec ce JSON :
{"titre": "titre poétique court", "elements": [{"n": 1, "x": 45.0, "y": 60.0, "rot": 0, "plan": 5}, ...], "exclus": [numéros]}`;
    const res = await sample.json(prompt, { images: sheets, modelTier: 'default' });
    const items = Array.isArray(res && res.elements) ? res.elements : [];
    const excl = new Set((Array.isArray(res && res.exclus) ? res.exclus : []).map(Number));
    const num = (v, a, b, dflt) => (Number.isFinite(Number(v)) ? Math.max(a, Math.min(b, Number(v))) : dflt);
    let n = 0;
    const layout = { format: { w: W, h: H, auto: !!o.format.auto }, titre: String((res && res.titre) || '').slice(0, 80), pages: new Map(), pieces: new Map(), excluded: new Set() };
    items.forEach((it) => {
      const e = list[Number(it.n) - 1];
      if (!e || excl.has(Number(it.n))) return;
      const pos = { x: num(it.x, -e.w / 2, W + e.w / 2, W / 2), y: num(it.y, -e.h / 2, H + e.h / 2, H / 2), rot: (num(it.rot, -25, 25, 0) * Math.PI) / 180, plan: num(it.plan, 0, 9, e.kind === 'page' ? 1 : 5) };
      if (e.kind === 'page') layout.pages.set(e.t.canvas, pos); else layout.pieces.set(e.p, pos);
      n++;
    });
    list.forEach((e, i) => { if (excl.has(i + 1)) layout.excluded.add(e.kind === 'page' ? e.t.canvas : e.p); });
    if (!n) return 0;
    state.sceneLayout = layout;
    return n;
  }

  function selectProposal(i) {
    if (state.comp && i !== state.active) commit();
    state.active = i;
    // une composition rouverte reste épinglée tant qu'on la regarde ; en choisir une autre la libère,
    // sinon chaque réglage ramènerait à elle
    if (state.pinned && state.proposals[i] && state.proposals[i].style.id !== state.pinned.style) state.pinned = null;
    if (state.proposals[i]) window.Atelier.track('Proposition', { style: state.proposals[i].style.id });
    if (state.proposals[i] && state.proposals[i].style.id === 'scene') analyseForScene();
    state.zoom = { z: 1, px: 0, py: 0 };
    state.comp = state.proposals[i].comp;
    state.selected = null;
    state.bgCache = null;
    syncFormatWith(state.comp);
    renderProposals();
    refreshLists(); // (les pages de fond que cette proposition ne pose pas sont dites dans la liste)
    updateToolbar();
    render();
    updateExportInfo();
    updateLabel();
  }
  // Toile conseillée : la liste et le texte sous elle montrent la toile de la proposition affichée
  // (une Frise va sur une bande, une Galerie sur sa grille)
  function syncFormatWith(c) {
    if (!c || printMode() || state.formatManual) return;
    const sel = $('format'), v = `${Math.max(c.W, c.H)}x${Math.min(c.W, c.H)}`;
    if (sel.value === v || ![...sel.options].some((o) => o.value === v)) return;
    sel.value = v;
    state.coverage = paperAreas(state.drawings).bgArea / (c.W * c.H);
    updateScaleLabel();
  }

  // après une retouche, la vignette de la proposition active suit
  let thumbTimer = 0;
  // Ouvre le panneau du dessin dont vient une pièce ou une page de l'œuvre.
  // (une page garde son dessin dans L.drawing : sa toile source est refaite quand l'orientation change)
  const pageDrawing = (L) => L.drawing || (L.src ? state.drawings.find((x) => x.analysis.texture && x.analysis.texture.canvas === L.src) : null) || null;
  const drawingOfLayer = (L) => (L.kind === 'piece' ? L.piece.drawing : pageDrawing(L));
  Compose.setTone((L) => { const d = drawingOfLayer(L); return d && d.tone; });
  function showDrawingOf(L) {
    const d = drawingOfLayer(L);
    if (!d || state.current === d) return;
    state.current = d;
    const sec = $('drawings-section');
    if (sec && sec.classList.contains('collapsed')) sec.querySelector(':scope > h2').click();
    refreshLists();
    const box = $('detail');
    if (box && !box.hidden && !mobileQuery.matches) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  // La fiche du dessin courant, mise en vue : sur téléphone, l'onglet Dessins, le tiroir remonté à
  // mi-hauteur et la fiche en haut ; sur ordinateur, la fiche en haut du panneau
  function showDetail() {
    const box = $('detail');
    if (!box || !state.current) return;
    if (mobileQuery.matches) {
      setStageFull(false);
      selectTab('drawings-section');
      document.body.classList.remove('sheet-tall');
      document.body.classList.add('sheet-detail');
      const panel = document.querySelector('.panel');
      if (panel) setTimeout(() => { panel.scrollTo({ top: Math.max(0, box.offsetTop - 12), behavior: 'smooth' }); }, 60);
    } else box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function refreshActiveThumb() {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      const img = document.querySelector('#proposals .proposal.on img');
      if (img && state.comp) img.src = thumbOfComp(state.comp);
    }, 300);
  }

  // ---------- Scène ----------

  // Des pièces où montrer l'œuvre, vues de face : sur le plan du mur (ou du meuble contre lequel
  // elle est posée), l'échelle est la même partout. L'œuvre y est à sa taille réelle : encadrée pour un
  // tableau imprimé, en toile pour un collage avec les originaux ; la lumière de la pièce (soleil,
  // ombres), quand elle est cartographiée, se pose aussi sur elle.
  const SCENES = {
    // le salon : une photo, échelle estimée d'après les meubles (buffet de 2,30 m et 46 cm de haut,
    // lampe de 45 cm, vase de 38 cm) : 3,9 px par cm ; la plante détourée passe devant l'œuvre
    salon: {
      src: 'assets/salon.webp', plant: 'assets/salon-plante.webp', light: 'assets/salon-lumiere.webp',
      w: 1448, h: 1086, pxPerCm: 3.9, floorY: 938, centerX: 735,
      minBottom: 66, // 20 cm au-dessus du buffet
      plantAt: [150, 370], // coin haut-gauche de la plante détourée
      // ce qui dépasse du meuble (en pixels de l'image) : l'œuvre reste au-dessus quand elle s'y étend
      obstacles: [{ x0: 280, x1: 405, top: 84 }, { x0: 1030, x1: 1185, top: 89 }],
      top: 238, // haut de l'image, en cm au-dessus du sol
    },
    // la chambre d'enfant : une photo, échelle estimée d'après le mobilier (étagère basse de 55 cm,
    // paniers de 33 cm, lampe de 30 cm, ours de 30 cm) : 3,1 px par cm sur le mur ; l'œuvre se place
    // au-dessus de l'étagère, sous la suspension
    chambre: {
      src: 'assets/chambre.webp', light: 'assets/chambre-lumiere.webp',
      w: 1374, h: 1030, pxPerCm: 3.1, floorY: 852, centerX: 654,
      minBottom: 75, // 20 cm au-dessus de l'étagère
      obstacles: [
        { x0: 325, x1: 415, top: 92 }, // lampe
        { x0: 425, x1: 465, top: 79 }, // lapin
        { x0: 628, x1: 730, top: 73 }, // arc-en-ciel
        { x0: 888, x1: 1002, top: 88 }, // ours
        { x0: 1090, x1: 1374, top: 107 }, // tête de lit
      ],
      top: 230, // sous la suspension
    },
    // l'entrée : une photo, mur vert sauge, échelle estimée d'après la console (environ 190 × 75 cm)
    // et la lampe (45 cm) : 4,8 px par cm ; l'œuvre se place au-dessus de la console
    hall: {
      src: 'assets/hall.webp', light: 'assets/hall-lumiere.webp',
      w: 1254, h: 940, pxPerCm: 4.8, floorY: 1060, centerX: 585, // le sol est juste sous le bord bas
      minBottom: 95, // 20 cm au-dessus de la console
      obstacles: [{ x0: 185, x1: 375, top: 119 }, { x0: 755, x1: 965, top: 94 }],
      top: 221,
    },
  };
  // la chambre d'enfant d'abord ; l'entrée n'est proposée qu'en tableau imprimé (pas pour un collage)
  const sceneRoom = () => { let v = null; try { v = localStorage.getItem('atelier.piece'); } catch (e) { /* ignoré */ } return SCENES[v] && (v !== 'hall' || printMode()) ? v : 'chambre'; };
  const sceneImgs = {};
  let sceneTimer = 0;

  const canvas = $('canvas');
  const ctx = canvas.getContext('2d');
  let view = { s: 1, ox: 0, oy: 0, dpr: 1 };
  let raf = 0;

  function render() {
    fullPending = true;
    if (!raf) raf = requestAnimationFrame(draw);
    scheduleDraft();
    scheduleScene();
  }
  // Pendant qu'on fait glisser ou tourner une pièce, seul le rectangle qu'elle quitte et celui
  // qu'elle occupe changent : on ne redessine que lui, avec exactement les mêmes opérations (fond,
  // pièces, grain, sélection), découpées au rectangle. Le reste de l'image ne bouge pas.
  let fullPending = false, dirty = null, lastView = null;
  function renderRect(r) {
    if (!fullPending) dirty = dirty ? [Math.min(dirty[0], r[0]), Math.min(dirty[1], r[1]), Math.max(dirty[2], r[2]), Math.max(dirty[3], r[3])] : r;
    if (!raf) raf = requestAnimationFrame(draw);
    scheduleDraft();
    scheduleScene();
  }
  // rectangle (pixels de la toile) d'un calque posé, avec son cadre de sélection et sa poignée
  function layerRect(L) {
    const { s, ox, oy, dpr } = view;
    const c = Math.abs(Math.cos(L.rot)), sn = Math.abs(Math.sin(L.rot));
    const hw = ((L.w * c + L.h * sn) / 2) * s, hh = ((L.w * sn + L.h * c) / 2) * s;
    const m = 16 * dpr;
    const cx = ox + L.x * s, cy = oy + L.y * s;
    return [cx - hw - m, cy - hh - m, cx + hw + m, cy + hh + m];
  }

  function draw() {
    raf = 0;
    const part = fullPending ? null : dirty;
    fullPending = false; dirty = null;
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth * dpr, ch = canvas.clientHeight * dpr;
    const before = lastView;
    let clip = null;
    if (part && before && canvas.width === cw && canvas.height === ch) {
      const x0 = Math.max(0, Math.floor(part[0])), y0 = Math.max(0, Math.floor(part[1]));
      const x1 = Math.min(cw, Math.ceil(part[2])), y1 = Math.min(ch, Math.ceil(part[3]));
      if (x1 <= x0 || y1 <= y0) return;
      clip = [x0, y0, x1 - x0, y1 - y0];
    }
    if (clip) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.save();
      ctx.beginPath();
      ctx.rect(clip[0], clip[1], clip[2], clip[3]);
      ctx.clip();
    }
    try { drawScene(); } finally { if (clip) ctx.restore(); }
    lastView = view;
    placePieceBar();
    // la vue a changé entre-temps (taille, zoom) : le rectangle ne suffit pas, on refait tout
    if (clip && before && (view.s !== before.s || view.ox !== before.ox || view.oy !== before.oy)) render();
  }

  // bas de la place de l'œuvre sur téléphone (en pixels de la toile) : au-dessus du premier élément posé
  // sur la scène sous elle, sinon un peu au-dessus du tiroir ; null sur ordinateur (toute la toile)
  function artLimit(dpr) {
    if (!mobileQuery.matches) return null;
    const c = canvas.getBoundingClientRect();
    let limit = c.bottom - 16;
    for (const el of [document.querySelector('.stage-cta'), $('gen-hint'), $('density-bar'), $('label')]) {
      if (!el || el.hidden || !el.offsetParent) continue;
      const r = el.getBoundingClientRect();
      if (r.height && r.top > c.top + 40 && r.top < limit + 10) limit = r.top - 10;
    }
    return Math.max(0, limit - c.top) * dpr;
  }
  function drawScene() {
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth * dpr, ch = canvas.clientHeight * dpr;
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    ctx.imageSmoothingQuality = 'high';
    const comp = state.comp;
    updateToolbar();
    if (!comp) return;
    // sur téléphone, l'œuvre prend toute la largeur disponible
    const pad = (document.body.classList.contains('stage-full') ? 12 : mobileQuery.matches ? 8 : 36) * dpr;
    // téléphone : la toile descend jusqu'au tiroir (l'ombre de l'œuvre s'y estompe sans être coupée),
    // l'œuvre s'arrête juste au-dessus de « Commander », de l'aide ou du cartel
    const lim = artLimit(dpr), bot = lim == null ? ch - pad : Math.min(ch - pad, lim);
    const fitS = Math.min((cw - 2 * pad) / comp.W, (bot - pad) / comp.H);
    // zone de l'œuvre trop petite (tiroir du téléphone agrandi) : rien à dessiner pour l'instant
    if (!(fitS > 0)) return;
    const Z = state.zoom;
    const s = fitS * Z.z;
    // on garde toujours un morceau de l'œuvre à l'écran
    const mx = Math.max(0, (comp.W * s - cw) / 2 + cw * 0.4), my = Math.max(0, (comp.H * s - ch) / 2 + ch * 0.4);
    Z.px = Math.max(-mx, Math.min(mx, Z.px));
    Z.py = Math.max(-my, Math.min(my, Z.py));
    const ox = (cw - comp.W * s) / 2 + Z.px, oy = (pad + bot - comp.H * s) / 2 + Z.py;
    view = { s, ox, oy, dpr, fitS };
    placeLabel(oy + comp.H * s, dpr);
    placeHint(oy + comp.H * s / 2, dpr);
    placeStyleStack(lim);
    const shadows = false; // pas d'ombre portée : papier collé à plat
    $('zoom-val').textContent = `${Math.round(Z.z * 100)} %`;

    if (state.bgMode) {
      // mode « fond seul » : les pages de fond se déplacent, on les dessine en direct, sans les découpes
      ctx.save();
      ctx.beginPath();
      ctx.rect(ox, oy, comp.W * s, comp.H * s);
      ctx.clip();
      ctx.translate(ox, oy);
      Compose.renderBg(ctx, comp, s, false);
      ctx.restore();
      drawSelection(ox, oy, s, dpr);
      return;
    }
    // fond mis en cache (il ne change pas pendant qu'on déplace les découpes),
    // à une résolution plafonnée pour rester léger quand on zoome fort
    const bs = Math.min(s, 4096 / comp.W, Math.sqrt((phone() ? 6e6 : 16e6) / (comp.W * comp.H))); // (téléphone : cache plus léger)
    if (!state.bgCache || Math.abs(state.bgCache.s - bs) > 1e-6 || state.bgCache.shadows !== shadows) {
      const c = Extract.makeCanvas(comp.W * bs, comp.H * bs);
      Compose.renderBg(c.getContext('2d'), comp, bs, shadows);
      state.bgCache = { canvas: c, s: bs, shadows };
    }

    // la toile accrochée au mur
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.25)';
    ctx.shadowBlur = 24 * dpr;
    ctx.shadowOffsetY = 10 * dpr;
    ctx.fillStyle = '#fff';
    ctx.fillRect(ox, oy, comp.W * s, comp.H * s);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, comp.W * s, comp.H * s);
    ctx.clip();
    ctx.drawImage(state.bgCache.canvas, ox, oy, comp.W * s, comp.H * s);
    ctx.translate(ox, oy);
    Compose.renderItems(ctx, comp, s, shadows);
    ctx.restore();

    drawSelection(ox, oy, s, dpr);
  }

  function drawSelection(ox, oy, s, dpr) {
    const L = state.selected;
    if (L) {
      ctx.save();
      ctx.translate(ox + L.x * s, oy + L.y * s);
      ctx.rotate(L.rot);
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2f49d1';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2 * dpr;
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.strokeRect((-L.w / 2) * s, (-L.h / 2) * s, L.w * s, L.h * s);
      ctx.setLineDash([]);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc((L.w / 2) * s, (L.h / 2) * s, 9 * dpr, 0, Math.PI * 2);
      ctx.fill();
      // la flèche de rotation est tracée (pas un caractère : le rendu d'un texte sous un clip de
      // redessin partiel peut différer d'un pixel de celui du rendu complet)
      const hx = (L.w / 2) * s, hy = (L.h / 2) * s, rr = 4.5 * dpr;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.6 * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(hx, hy, rr, -Math.PI * 0.35, Math.PI * 1.25);
      ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      const ax = hx + rr * Math.cos(-Math.PI * 0.35), ay = hy + rr * Math.sin(-Math.PI * 0.35);
      ctx.moveTo(ax + 2.6 * dpr, ay - 1.2 * dpr);
      ctx.lineTo(ax - 1.6 * dpr, ay - 2.4 * dpr);
      ctx.lineTo(ax + 0.6 * dpr, ay + 2.2 * dpr);
      ctx.closePath();
      ctx.fill();
      // la poubelle (retirer le dessin de l'œuvre), coin haut gauche : un rond avec une corbeille tracée
      {
        const tx = (-L.w / 2) * s, ty = (-L.h / 2) * s, u = dpr;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(tx, ty, 10 * u, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(-L.rot); // (la corbeille reste droite)
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 * u;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-4.5 * u, -3 * u); ctx.lineTo(4.5 * u, -3 * u); // couvercle
        ctx.moveTo(-1.5 * u, -3 * u); ctx.lineTo(-1.5 * u, -4.6 * u); ctx.lineTo(1.5 * u, -4.6 * u); ctx.lineTo(1.5 * u, -3 * u); // poignée
        ctx.moveTo(-3.4 * u, -1.6 * u); ctx.lineTo(-2.8 * u, 4.6 * u); ctx.lineTo(2.8 * u, 4.6 * u); ctx.lineTo(3.4 * u, -1.6 * u); // cuve
        ctx.moveTo(0, -0.4 * u); ctx.lineTo(0, 3.2 * u);
        ctx.stroke();
        ctx.restore();
      }
      if (resizable()) {
        // poignée carrée (agrandir / réduire), coin haut droit
        const q = 7 * dpr, qx = (L.w / 2) * s, qy = (-L.h / 2) * s;
        ctx.fillStyle = accent;
        ctx.fillRect(qx - q, qy - q, 2 * q, 2 * q);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.6 * dpr;
        ctx.strokeRect(qx - q + 2.5 * dpr, qy - q + 2.5 * dpr, 2 * q - 5 * dpr, 2 * q - 5 * dpr);
      }
      ctx.restore();
    }
  }

  function toComp(e) {
    const r = canvas.getBoundingClientRect();
    const px = (e.clientX - r.left) * view.dpr, py = (e.clientY - r.top) * view.dpr;
    return { X: (px - view.ox) / view.s, Y: (py - view.oy) / view.s };
  }

  function handlePos(L) {
    const c = Math.cos(L.rot), s = Math.sin(L.rot);
    const hx = L.w / 2, hy = L.h / 2;
    return { x: L.x + hx * c - hy * s, y: L.y + hx * s + hy * c };
  }
  // Agrandir / réduire une pièce à la main : en Galerie (cases) et dans l'atelier Impression (les
  // dessins n'y sont plus à leur taille réelle). Poignée carrée au coin haut droit, boutons, touches + et −.
  const resizable = () => !!(state.comp && (state.comp.style === 'galerie' || printMode()));
  // la poubelle, coin haut gauche du cadre de sélection
  function trashHandlePos(L) {
    const c = Math.cos(L.rot), s = Math.sin(L.rot);
    const hx = -L.w / 2, hy = -L.h / 2;
    return { x: L.x + hx * c - hy * s, y: L.y + hx * s + hy * c };
  }
  function scaleHandlePos(L) {
    const c = Math.cos(L.rot), s = Math.sin(L.rot);
    const hx = L.w / 2, hy = -L.h / 2;
    return { x: L.x + hx * c - hy * s, y: L.y + hx * s + hy * c };
  }
  const layerBase = (L) => (L.kind === 'bg' ? [L.pageW || L.w, L.pageH || L.h] : [L.piece.wcm, L.piece.hcm]);
  // Une page de fond qu'on redimensionne passe devant les autres pages : agrandie sous elles, on ne
  // verrait que son cadre de sélection (les pages se recouvrent), et on croirait que rien ne change.
  function bgToFront(L) {
    const bg = state.comp && state.comp.bg;
    if (!bg || L.kind !== 'bg') return;
    const i = bg.indexOf(L);
    if (i < 0 || i === bg.length - 1) return;
    bg.splice(i, 1); bg.push(L);
    state.bgCache = null;
  }
  function setLayerScale(L, f, comp = state.comp) {
    const [bw, bh] = layerBase(L);
    const w0 = L.w, h0 = L.h;
    L.scale = clamp(f, 0.1, 4);
    L.sized = true; // taille choisie à la main : gardée quand la composition est refaite
    L.w = bw * L.scale; L.h = bh * L.scale;
    // le contour déchiré d'une page (en cm autour de son centre) suit sa taille : sinon il resterait
    // à l'ancienne et masquerait une partie de la page agrandie
    if (L.clip && w0 > 0 && h0 > 0) { const fx = L.w / w0, fy = L.h / h0; L.clip = L.clip.map(([x, y]) => [x * fx, y * fy]); }
    if (L.kind === 'bg') { if (!L.pageW) { L.pageW = bw; L.pageH = bh; } state.bgCache = null; }
    comp.reduced = comp.items.some((q) => (q.scale || 1) !== 1) || comp.bg.some((q) => (q.scale || 1) !== 1);
  }
  // Les pages de fond retouchées à la main gardent leur place, leur rotation et leur taille (et les
  // découpes redimensionnées à la main, leur taille) quand la
  // composition est refaite (curseur de densité, format, nouveau dessin) : sans cela, la proposition
  // refaite les remettait telles quelles et la page qu'on venait d'agrandir reprenait sa taille d'avant.
  // Les autres pages suivent la nouvelle proposition. La taille n'est gardée que là où elle se règle
  // (Affiche, Galerie) ; la place suit un changement de format en proportion.
  function carryBgEdits(from, to) {
    if (!from || !to || from === to || from.style !== to.style) return;
    const sizable = to.style === 'galerie' || printMode();
    const kx = to.W / from.W, ky = to.H / from.H;
    from.bg.forEach((o) => {
      if (o.paper || !(o.manual || o.sized)) return;
      const n = to.bg.find((L) => !L.paper && (o.drawing ? L.drawing === o.drawing : L.src === o.src) && !L.manual && !L.sized);
      if (!n) return;
      if (o.sized && sizable) {
        // page entière : la même taille en centimètres ; sinon le même facteur
        const f = o.whole && n.whole && n.pageW ? o.w / n.pageW : o.scale || 1;
        setLayerScale(n, f, to);
      }
      if (o.manual) { n.x = o.x * kx; n.y = o.y * ky; n.rot = o.rot; n.flip = o.flip; n.manual = true; }
    });
    // les découpes dont la taille a été choisie à la main (poignée carrée, touches + et −) gardent cette
    // taille dans la proposition refaite, à leur nouvelle place (pas dans les cases de la Galerie ni
    // du Pop art, où chaque case fixe la taille)
    if (sizable && !to.frames && !to.tiles) {
      from.items.forEach((o) => {
        if (!o.sized) return;
        const n = to.items.find((L) => L.piece === o.piece && !L.sized);
        if (!n) return;
        // (au plus la taille du cadre : une découpe agrandie au-delà y est ramenée)
        const [bw, bh] = layerBase(n);
        setLayerScale(n, Math.min(o.scale || 1, bw > 0 ? to.W / bw : Infinity, bh > 0 ? to.H / bh : Infinity), to);
        // (reste dans la toile)
        n.x = clamp(n.x, Math.min(n.w / 2, to.W / 2), Math.max(to.W - n.w / 2, to.W / 2));
        n.y = clamp(n.y, Math.min(n.h / 2, to.H / 2), Math.max(to.H - n.h / 2, to.H / 2));
      });
    }
    to.bg.forEach((L) => { if (L.sized) to.reduced = true; });
  }

  let drag = null;
  const touches = new Map(); // doigts / pointeurs posés sur la toile
  let pinch = null;
  let selectionBefore = null;
  let gestureEnd = 0; // fin du dernier déplacement ou pincement : un toucher qui suit de près n'est pas un double-toucher

  // ---------- Zoom sur l'œuvre ----------

  function zoomAt(f, px, py) {
    const Z = state.zoom;
    const nz = Math.max(0.3, Math.min(8, Z.z * f)); // de 30 % à 800 %
    const k = nz / Z.z;
    // le point sous les doigts reste sous les doigts
    const r = canvas.getBoundingClientRect();
    const cx = (r.width * view.dpr) / 2, cy = (r.height * view.dpr) / 2;
    Z.px = px - cx - (px - cx - Z.px) * k;
    Z.py = py - cy - (py - cy - Z.py) * k;
    Z.z = nz;
    if (nz === 1) { Z.px = 0; Z.py = 0; }
    render();
  }

  function resetZoom() {
    state.zoom = { z: 1, px: 0, py: 0 };
    render();
  }

  function devicePoint(e) {
    const r = canvas.getBoundingClientRect();
    return { px: (e.clientX - r.left) * view.dpr, py: (e.clientY - r.top) * view.dpr };
  }

  // la page de fond (hors papier) sous un point, la plus haute d'abord
  function hitBg(p) {
    const bg = state.comp.bg;
    for (let i = bg.length - 1; i >= 0; i--) {
      const L = bg[i];
      if (L.paper) continue;
      const dx = p.X - L.x, dy = p.Y - L.y, c = Math.cos(L.rot), sn = Math.sin(L.rot);
      const lx = dx * c + dy * sn, ly = -dx * sn + dy * c;
      if (Math.abs(lx) <= L.w / 2 && Math.abs(ly) <= L.h / 2) return L;
    }
    return null;
  }
  // ce qu'on attrape sur l'œuvre : une découpe d'abord ; sinon la page de fond dessous, qui se
  // déplace, se tourne ou se redimensionne comme une découpe, sans passer par « Fond seul »
  function hitAt(p) {
    if (state.bgMode) return hitBg(p);
    const items = state.comp.items;
    for (let i = items.length - 1; i >= 0; i--) if (Compose.hitItem(items[i], p.X, p.Y)) return items[i];
    return hitBg(p);
  }

  // le point (coordonnées de l'œuvre) est-il dans le cadre d'un calque posé (tourné), blancs compris ?
  function insideLayer(L, p) {
    const dx = p.X - L.x, dy = p.Y - L.y, c = Math.cos(L.rot), sn = Math.sin(L.rot);
    return Math.abs(dx * c + dy * sn) <= L.w / 2 && Math.abs(-dx * sn + dy * c) <= L.h / 2;
  }

  // Mode « fond seul » : on ne voit que les pages de fond, et on les déplace à sa guise.
  function setBgMode(on) {
    state.bgMode = !!on;
    state.selected = null;
    state.bgCache = null;
    document.body.classList.toggle('bg-mode', state.bgMode);
    const b = $('bg-mode');
    b.setAttribute('aria-pressed', state.bgMode ? 'true' : 'false');
    b.querySelector('span').textContent = state.bgMode ? tr('Tout voir') : tr('Fond seul');
    b.title = state.bgMode ? tr('Revenir à l’œuvre complète') : tr('Ne voir que le fond et déplacer ses pages');
    render();
  }
  $('bg-mode').addEventListener('click', () => setBgMode(!state.bgMode));

  // iOS : un appui long sur l'œuvre lancerait la sélection de texte et sa loupe (les gestes de la
  // toile passent par les événements « pointer », qui restent émis)
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (!state.comp) return;
    canvas.setPointerCapture(e.pointerId);
    // un premier doigt posé commence toujours un nouveau geste (un doigt resté en mémoire, que
    // l'iPhone n'a pas signalé levé, ferait prendre un glissé pour un pincement)
    if (e.isPrimary) { touches.clear(); pinch = null; }
    touches.set(e.pointerId, devicePoint(e));
    if (touches.size === 1) selectionBefore = state.selected;
    if (touches.size === 2) {
      state.selected = selectionBefore; // un pincement ne sélectionne rien
      // deuxième doigt : on annule le geste en cours et on passe au zoom
      if (drag && drag.mode === 'move') { drag.L.x = drag.x0; drag.L.y = drag.y0; }
      if (drag && drag.mode === 'rotate') drag.L.rot = drag.r0;
      drag = null;
      const [a, b] = [...touches.values()];
      pinch = { d: Math.hypot(a.px - b.px, a.py - b.py), mx: (a.px + b.px) / 2, my: (a.py + b.py) / 2 };
      render();
      return;
    }
    if (touches.size > 2) return;
    const p = toComp(e);
    const L = state.selected;
    if (L) {
      const t = trashHandlePos(L);
      if (Math.hypot(t.x - p.X, t.y - p.Y) * view.s < 18 * view.dpr) {
        // la poubelle retire le dessin de l'œuvre (comme Retirer, ou la touche Suppr)
        act('del');
        return;
      }
      if (resizable()) {
        const q = scaleHandlePos(L);
        if (Math.hypot(q.x - p.X, q.y - p.Y) * view.s < 18 * view.dpr) {
          // la poignée carrée agrandit ou réduit la pièce, autour de son centre
          drag = { mode: 'scale', L, d0: Math.max(0.5, Math.hypot(p.X - L.x, p.Y - L.y)), f0: L.scale || 1, w0: L.w, snap: snapshot() };
          bgToFront(L);
          return;
        }
      }
      const h = handlePos(L);
      if (Math.hypot(h.x - p.X, h.y - p.Y) * view.s < 18 * view.dpr) {
        // la poignée tourne la pièce, sans changer sa taille : l'échelle reste juste
        drag = { mode: 'rotate', L, a0: Math.atan2(p.Y - L.y, p.X - L.x), r0: L.rot, snap: snapshot() };
        return;
      }
    }
    let hit = hitAt(p);
    // dans le cadre du dessin sélectionné (un blanc entre ses traits, ou la page du fond dessous) : c'est
    // lui qu'on touche (on le déplace ; un simple toucher le désélectionne, voir plus bas) ; un autre dessin
    // touché par-dessus, lui, se sélectionne
    if (L && hit !== L && (!hit || hit.kind === 'bg') && insideLayer(L, p)) hit = L;
    tapOnSelected = !!(L && hit === L);
    if (hit) {
      state.selected = hit;
      drag = { mode: 'move', L: hit, dx: p.X - hit.x, dy: p.Y - hit.y, x0: hit.x, y0: hit.y, snap: snapshot() };
      // le panneau du dessin correspondant s'ouvre (taille, fond ou découpe, photo…)
      showDrawingOf(hit);
    } else {
      state.selected = null;
      // zone vide : on fait glisser la vue quand l'œuvre est zoomée
      if (state.zoom.z > 1) { const d = devicePoint(e); drag = { mode: 'pan', px: d.px, py: d.py }; canvas.style.cursor = 'grabbing'; }
    }
    render();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, devicePoint(e));
    if (pinch && touches.size >= 2) {
      const [a, b] = [...touches.values()];
      const d = Math.hypot(a.px - b.px, a.py - b.py), mx = (a.px + b.px) / 2, my = (a.py + b.py) / 2;
      state.zoom.px += mx - pinch.mx;
      state.zoom.py += my - pinch.my;
      zoomAt(d / Math.max(1, pinch.d), mx, my);
      pinch = { d, mx, my };
      return;
    }
    if (!drag) return;
    if (drag.mode === 'pan') {
      const d = devicePoint(e);
      state.zoom.px += d.px - drag.px;
      state.zoom.py += d.py - drag.py;
      drag.px = d.px; drag.py = d.py;
      render();
      return;
    }
    const p = toComp(e);
    const L = drag.L;
    const r0 = layerRect(L);
    if (drag.mode === 'move') {
      L.x = p.X - drag.dx;
      L.y = p.Y - drag.dy;
    } else if (drag.mode === 'scale') {
      setLayerScale(L, drag.f0 * (Math.hypot(p.X - L.x, p.Y - L.y) / drag.d0));
    } else {
      L.rot = drag.r0 + Math.atan2(p.Y - L.y, p.X - L.x) - drag.a0;
    }
    // une page de fond bougée dans l'œuvre complète : le fond est redessiné en direct (sans son cache)
    if (L.kind === 'bg' && !state.bgMode) { state.bgCache = null; render(); return; }
    const r1 = layerRect(L);
    renderRect([Math.min(r0[0], r1[0]), Math.min(r0[1], r1[1]), Math.max(r0[2], r1[2]), Math.max(r0[3], r1[3])]);
  });

  const endDrag = (e) => {
    touches.delete(e.pointerId);
    if (pinch) gestureEnd = Date.now();
    if (touches.size < 2) pinch = null;
    if (drag && drag.mode !== 'pan') {
      if (drag.L && drag.L.kind === 'bg') state.bgCache = null;
      const moved = drag.mode === 'move' ? (drag.L.x !== drag.x0 || drag.L.y !== drag.y0) : drag.mode === 'scale' ? drag.L.w !== drag.w0 : drag.L.rot !== drag.r0;
      if (moved) { touched(); gestureEnd = Date.now(); if (drag.mode === 'scale') updateLabel(); if (drag.L.kind === 'bg') drag.L.manual = true; }
      if (moved && drag.snap) { history.past.push(drag.snap); if (history.past.length > history.max) history.past.shift(); history.future = []; history.lastTag = null; updateHistoryButtons(); }
      refreshActiveThumb();
    }
    if (drag && drag.mode === 'pan') canvas.style.cursor = '';
    drag = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', (e) => { if (touches.has(e.pointerId)) endDrag(e); });

  canvas.addEventListener('wheel', (e) => {
    if (!state.comp) return;
    e.preventDefault();
    const L = state.selected;
    // pincement sur pavé tactile (ctrl + molette) ou aucune pièce choisie : zoom sur l'œuvre
    if (e.ctrlKey || !L) {
      const d = devicePoint(e);
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), d.px, d.py);
      return;
    }
    commit('wheel');
    touched();
    L.rot += e.deltaY * 0.002;
    render();
  }, { passive: false });

  // double-clic / double-tap : sur une pièce, on la retouche ; ailleurs, on zoome ou on revient
  let lastDouble = 0;
  function onDouble(e) {
    if (!state.comp || Date.now() - gestureEnd < 500) return;
    lastDouble = Date.now();
    const hit = hitAt(toComp(e));
    if (hit) { state.selected = hit; if (hit.kind === 'piece') editPiece(hit.piece); render(); return; }
    if (Math.abs(state.zoom.z - 1) > 0.05) resetZoom();
    else { const d = devicePoint(e); zoomAt(2.5, d.px, d.py); }
  }
  // à la souris : le double-clic du navigateur ; au doigt, le double-toucher est reconnu ici (le
  // navigateur ne le produit plus, la toile bloquant les gestes d'iOS)
  canvas.addEventListener('dblclick', (e) => { if (Date.now() - lastDouble > 600) onDouble(e); });
  let tapDown = null, lastTap = null, tapOnSelected = false;
  canvas.addEventListener('pointerdown', (e) => { tapDown = e.pointerType === 'mouse' ? null : { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() }; });
  canvas.addEventListener('pointerup', (e) => {
    const d = tapDown;
    tapDown = null;
    if (!d || d.id !== e.pointerId || touches.size > 0) return;
    const now = Date.now();
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12 || now - d.t > 350) { lastTap = null; return; }
    if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { lastTap = null; onDouble(e); return; }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
    // téléphone : toucher de nouveau le dessin déjà sélectionné (sans le déplacer) le désélectionne ; sa barre
    // d'outils s'efface (un double toucher, lui, ouvre sa retouche)
    if (tapOnSelected && state.selected) { tapOnSelected = false; state.selected = null; updateToolbar(); render(); }
  });

  $('zoom-in').onclick = () => { const r = canvas.getBoundingClientRect(); zoomAt(1.4, (r.width * view.dpr) / 2, (r.height * view.dpr) / 2); };
  $('zoom-out').onclick = () => { const r = canvas.getBoundingClientRect(); zoomAt(1 / 1.4, (r.width * view.dpr) / 2, (r.height * view.dpr) / 2); };
  $('zoom-fit').onclick = resetZoom;
  // plein écran : sur téléphone, le tiroir baissé (seule sa barre d'onglets reste) ; aussi l'état de
  // l'atelier vide à l'arrivée et après « nouvelle œuvre » (l'accueil et le choix du type d'œuvre
  // prennent tout l'écran), et à nouveau dès que les dessins sont importés ou l'œuvre rouverte (elle
  // prend l'écran) ; le tiroir remonte avec un onglet, un glissé, la fiche d'un dessin ou une proposition
  function setStageFull(on) {
    if (document.body.classList.contains('stage-full') === on) return;
    document.body.classList.toggle('stage-full', on);
    $('zoom-full').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('zoom-full').title = on ? tr('Quitter le plein écran') : tr('Plein écran');
    state.bgCache = null;
    render();
    requestAnimationFrame(placeGenHint);
  }
  // téléphone : la note « Cliquez pour générer… » tout en bas, juste au-dessus du curseur « Nombre de
  // dessins », à gauche du bouton rond (sa flèche vers lui) ; ordinateur : sa place fixe (style.css)
  function placeGenHint() {
    const h = $('gen-hint'), fab = $('stage-generate'), bar = $('density-bar');
    if (!h) return;
    const span = h.querySelector('span');
    if (!mobileQuery.matches || h.hidden || !fab || !bar || !bar.offsetParent) { h.style.bottom = ''; h.style.right = ''; if (span) span.style.width = ''; return; }
    const stage = h.parentElement;
    // (petit écran : la note s'arrête avant « Commander », quitte à passer sur plus de lignes)
    const cmd = document.querySelector('.order-cta-desk'), arrow = h.querySelector('.gen-hint-arrow.m');
    if (span) {
      const free = cmd && cmd.offsetParent ? fab.getBoundingClientRect().left + 4 - (arrow ? arrow.getBoundingClientRect().width || 34 : 34) - (cmd.getBoundingClientRect().right + 8) : 160;
      span.style.width = `${Math.round(Math.max(90, Math.min(160, free)))}px`;
    }
    h.style.bottom = `${Math.round(stage.clientHeight - bar.offsetTop + 7)}px`; // (un peu d’air au-dessus du curseur)
    h.style.right = `${Math.round(stage.clientWidth - fab.offsetLeft - 4)}px`;
  }
  window.addEventListener('resize', () => placeGenHint());
  if (window.ResizeObserver) new ResizeObserver(() => placeGenHint()).observe($('density-bar'));
  $('zoom-full').onclick = () => setStageFull(!document.body.classList.contains('stage-full'));

  // ---------- Retouche d'une découpe ----------

  function pieceName(p) {
    const d = p.drawing;
    const n = state.drawings.indexOf(d) + 1;
    const base = d.ai && d.ai.sujet ? d.ai.sujet.charAt(0).toUpperCase() + d.ai.sujet.slice(1) : `Dessin ${n}`;
    const ps = d.analysis.pieces || [];
    const name = ps.length > 1 ? tr`${base} · pièce ${ps.indexOf(p.copyOf || p) + 1}` : base;
    return p.copyOf ? tr`${name} · copie` : name;
  }

  /*
   * Une pièce dupliquée sur l'œuvre est une copie indépendante : même image au départ, mais sa
   * propre découpe — la retoucher ne change ni l'originale ni les autres copies. Les copies ne vivent
   * que dans la composition (pas dans la liste des pièces du dessin, ni dans les autres propositions).
   */
  function copyPiece(p) {
    const c = Object.assign({}, p, { copyOf: p.copyOf || p });
    delete c.hd;
    return c;
  }

  /*
   * « Dupliquer » : le dessin sélectionné sur l'œuvre devient un nouveau dessin de la liste, juste après
   * l'original, totalement indépendant : sa page, ses découpes et ses réglages sont à lui (le retoucher,
   * le recadrer, le retirer ou changer son rôle ne touche pas l'original). Sa copie est posée à côté,
   * sélectionnée ; un pas de Défaire. (Une page de fond se duplique de même.)
   */
  function duplicateDrawing(L) {
    const comp = state.comp, d = drawingOfLayer(L);
    if (!comp || !d) return;
    const copies = new Map();
    const cc = (c) => {
      if (!c) return c;
      if (!copies.has(c)) { const x = Extract.makeCanvas(c.width, c.height); x.getContext('2d').drawImage(c, 0, 0); copies.set(c, x); }
      return copies.get(c);
    };
    const pieceOf = (q) => { const n = Object.assign({}, q, { canvas: cc(q.canvas), src: q.src && Object.assign({}, q.src) }); delete n.copyOf; delete n.hd; return n; };
    const anaOf = (a) => Object.assign({}, a, { page: cc(a.page), pieces: a.pieces && a.pieces.map(pieceOf), texture: a.texture && Object.assign({}, a.texture, { canvas: cc(a.texture.canvas) }) });
    const a = d.analysis, na = anaOf(a), nb = d.base === a ? na : anaOf(d.base);
    const names = new Set(state.drawings.map((x) => x.name));
    let name = tr`${d.name} (copie)`;
    for (let k = 2; names.has(name); k++) name = tr`${d.name} (copie ${k})`;
    const nd = Object.assign({}, d, {
      id: ++state.seq, name, analysis: na, base: nb, role: roleOf(d),
      tone: d.tone ? Object.assign({}, d.tone) : undefined, crop: d.crop ? Object.assign({}, d.crop) : null,
    });
    delete nd.savedPack; delete nd.roleBefore;
    if (!nd.tone) delete nd.tone;
    [na, nb].forEach((x, i) => { if (x && x.pieces && (i === 0 || x !== na)) preparePieces(x.pieces, nd); });
    (a.pieces || []).forEach((q, i) => { na.pieces[i].enabled = q.enabled; na.pieces[i].main = q.main; });
    state.drawings.splice(state.drawings.indexOf(d) + 1, 0, nd);
    // la copie posée à côté de l'original
    let c;
    if (L.kind === 'bg') {
      c = Object.assign({}, L, { src: na.texture ? na.texture.canvas : L.src, drawing: nd, x: L.x + L.w * 0.08, y: L.y + L.h * 0.08 });
      comp.bg.push(c);
      state.bgCache = null;
    } else {
      const orig = L.piece.copyOf || L.piece, k = (a.pieces || []).indexOf(orig);
      let np = k >= 0 ? na.pieces[k] : null;
      if (!np) { np = pieceOf(L.piece); np.id = ++state.seq; np.drawing = nd; na.pieces = (na.pieces || []).concat(np); }
      // (une copie retouchée sur l'œuvre, d'avant : sa découpe à elle)
      if (L.piece.canvas !== orig.canvas) Object.assign(np, { canvas: cc(L.piece.canvas), src: Object.assign({}, L.piece.src), hit: L.piece.hit, edited: L.piece.edited, thumb: L.piece.thumb });
      np.enabled = true; np.placed = true;
      c = Object.assign({}, L, { piece: np, x: L.x + L.w * 0.15, y: L.y + L.h * 0.15, rot: (L.rot || 0) + 0.1 });
      comp.items.push(c);
    }
    state.selected = c;
    refreshLists();
    refreshActiveThumb();
    render();
    updateExportInfo();
    updateLabel();
  }

  function editPiece(p) {
    if (!p || !p.src || !window.Editor) return;
    const d = p.drawing;
    const before = pieceState(p); // pour Défaire : la pièce telle qu'elle était avant la retouche
    Editor.open(p, {
      title: pieceName(p), onApply: (piece, oldSrc, newSrc) => applyPieceEdit(piece, oldSrc, newSrc, before),
      // lumière et couleurs : réglage du dessin entier, appliqué à la validation
      tone: d.tone, autoTone: () => Compose.autoTone(toneSources(d)),
      // la découpe d'office de cette pièce, recalculée sur la page (même ordre que les pièces du dessin)
      autoPiece: () => {
        const k = pieceIndex(d, p);
        return k >= 0 ? withCut(d, () => EX(d).recut(d.analysis))[k] || null : null;
      },
      onTone: (t) => {
        if (t && (t.b || t.c || t.s)) d.tone = t; else delete d.tone;
        saveTone(d);
        state.bgCache = null;
        refreshLists();
        refreshActiveThumb();
        render();
      },
    });
  }

  // La pièce a changé de forme : on met à jour ses calques dans les trois propositions,
  // sans la déplacer sur la toile (le dessin reste exactement au même endroit).
  function applyPieceEdit(p, oldSrc, newSrc, before) {
    // une étape d'historique : la mise en place et la pièce telles qu'avant la retouche
    if (state.comp && before) {
      const snap = snapshot();
      snap.pieces.set(p, before);
      history.past.push(snap);
      if (history.past.length > history.max) history.past.shift();
      history.future = []; history.lastTag = null;
      updateHistoryButtons();
    }
    fitLayers(p, oldSrc, newSrc, (state.proposals || []).map((pr) => pr.comp));
    if (p.wcm) { p.wcm *= newSrc.w / oldSrc.w; p.hcm *= newSrc.h / oldSrc.h; }
    p.edited = true; // la retouche est sauvegardée avec la composition et rejouée à la réouverture
    p.thumb = thumbOf(p.canvas, 120, true);
    delete p.hd;
    renderProposals();
    render();
  }

  // ---------- Découpe ----------
  // Tous les appareils découpent de la même façon : la découpe standard (Extract.CUT_DEFAULT, marge
  // large de ≈ 9 mm). Les appareils n'apprennent plus leur propre découpe des retouches faites à la main
  // (une retouche ne change que la pièce retouchée) ; les réglages appris autrefois, dans ce navigateur
  // ou dans le compte, sont ignorés et effacés d'ici. Un dessin garde la découpe faite à son import
  // (une œuvre rouverte reste identique).
  ['atelier.decoupe', 'atelier.decoupe-date', 'atelier.decoupe-locale'].forEach((k) => lsSet(k, null));
  Extract.setCutPrefs(null);
  // les dessins dont la découpe automatique peut être refaite (pas de retouche à garder, pas un objet détouré)
  const recuttable = (d) => roleOf(d) === 'cutout' && !d.analysis.objectAlpha && !(d.analysis.pieces || []).some((q) => q.edited);
  // refait la découpe automatique de ces dessins avec les préférences du moment, puis de nouvelles propositions
  function recutDrawings(list) {
    if (!list.length) return;
    list.forEach((d) => {
      const a = d.analysis, old = a.pieces || [];
      d.cutPrefs = Extract.cutPrefs();
      d.extract = null; // découpe refaite : celle d'aujourd'hui
      a.pieces = Extract.recut(a);
      preparePieces(a.pieces, d);
      old.forEach((q) => Extract.release(q.canvas));
    });
    // l'historique garde des pièces qui n'existent plus
    history.past = []; history.future = []; history.lastTag = null;
    updateHistoryButtons();
    state.current = null; state.selected = null; state.pinned = null; state.sceneLayout = null;
    refreshLists();
    regenerate();
    notice(tr`Découpe refaite pour ${list.length} dessin(s).`);
  }

  /*
   * Historique : avant chaque action sur l'œuvre (déplacer, tourner, retourner, devant/derrière,
   * dupliquer, retirer, ajouter une pièce, changer de proposition, nouvelles propositions), on garde
   * un instantané de la mise en place ; Défaire et Refaire y naviguent. Une retouche de découpe en
   * est une étape (l'instantané garde aussi la découpe des pièces) ; les réglages des dessins (rôle,
   * lumière) n'en font pas partie.
   */
  const history = { past: [], future: [], max: 60, lastTag: null, lastAt: 0 };
  // Calques d'une pièce dont la découpe passe de « from » à « to » (pixels de page) : même place sur
  // la toile, même échelle ; le cadre suit la nouvelle découpe.
  function fitLayers(p, from, to, comps) {
    const dcx = to.x + to.w / 2 - (from.x + from.w / 2);
    const dcy = to.y + to.h / 2 - (from.y + from.h / 2);
    comps.forEach((comp) => comp.items.forEach((L) => {
      if (L.piece !== p) return;
      const u = L.w / from.w; // cm sur la toile par pixel de page
      let sx = dcx * u;
      const sy = dcy * u;
      if (L.flip) sx = -sx;
      L.x += sx * Math.cos(L.rot) - sy * Math.sin(L.rot);
      L.y += sx * Math.sin(L.rot) + sy * Math.cos(L.rot);
      L.w = to.w * u;
      L.h = to.h * u;
    }));
  }
  // ce que la retouche d'une découpe change sur la pièce (Défaire le remet avec la mise en place)
  const PIECE_KEYS = ['canvas', 'hit', 'src', 'frac', 'edited', 'thumb', 'wcm', 'hcm'];
  function pieceState(p) { const o = {}; PIECE_KEYS.forEach((k) => { o[k] = p[k]; }); return o; }

  function snapshot() {
    const comp = state.comp;
    const enabled = new Map();
    activePieces().forEach((p) => enabled.set(p, !!p.enabled));
    const pieces = new Map();
    comp.items.forEach((L) => { if (L.piece && !pieces.has(L.piece)) pieces.set(L.piece, pieceState(L.piece)); });
    const roles = new Map(state.drawings.map((d) => [d, d.role]));
    // l'analyse de chaque dessin (photo détourée ou gardée entière : voir setPhotoMode)
    const anas = new Map(state.drawings.map((d) => [d, { analysis: d.analysis, base: d.base, photoMode: d.photoMode, photo: d.photo, thumb: d.thumb, orientDeg: d.orientDeg }]));
    // le cadrage des pages de fond (et la page qui en est faite)
    const pages = new Map(state.drawings.filter((d) => d.analysis.texture).map((d) => [d, { crop: d.crop || null, texture: d.analysis.texture, deg: d.orientDeg || 0, thumb: d.cropThumb || null }]));
    // la toile elle-même : taille, cadre, orientation, passe-partout, cases (Galerie, Pop art) ; un
    // changement de cadre se défait avec l'œuvre (sinon les dessins reprenaient leurs places d'avant
    // dans la toile d'après)
    const copy = (l) => (l ? l.map((x) => (Array.isArray(x) ? x.slice() : Object.assign({}, x))) : l);
    const geo = { W: comp.W, H: comp.H, frameKey: comp.frameKey, mat: comp.mat, frames: copy(comp.frames), tiles: copy(comp.tiles), lines: copy(comp.lines), format: state.compFormat || $('format').value, orient: state.compOrient || canvasOrient(), matOn: state.compMat === undefined ? printMat() : state.compMat, formatManual: state.formatManual };
    return { geo, comp, active: state.active, items: comp.items.map((L) => Object.assign({}, L)), bg: comp.bg.map((L) => Object.assign({}, L)), reduced: comp.reduced, ground: comp.ground, groundName: comp.groundName, enabled, pieces, roles, pages, anas, list: state.drawings.slice() };
  }
  // tag : des actions répétées très vite (molette) ne font qu'un seul pas d'historique
  function commit(tag) {
    if (!state.comp || state.restoring) return;
    const now = Date.now();
    if (tag && history.lastTag === tag && now - history.lastAt < 800) { history.lastAt = now; return; }
    history.past.push(snapshot());
    if (history.past.length > history.max) history.past.shift();
    history.future = [];
    history.lastTag = tag || null; history.lastAt = now;
    updateHistoryButtons();
  }
  function restoreSnapshot(s) {
    const comp = s.comp;
    // pièces retouchées entre-temps : leur découpe d'alors revient ; dans les autres propositions,
    // leurs calques suivent (la proposition rétablie a déjà ses calques d'alors)
    if (s.pieces) s.pieces.forEach((st, p) => {
      if (p.canvas === st.canvas && p.src === st.src) return;
      if (p.src && st.src) fitLayers(p, p.src, st.src, (state.proposals || []).map((pr) => pr.comp).filter((c) => c !== comp));
      Object.assign(p, st);
      delete p.hd;
    });
    // dessins refaits entre-temps (photo détourée ou gardée entière, seulement) : leur analyse d'alors revient
    let reanalysed = false;
    if (s.anas) s.anas.forEach((st, d) => { if (d.photoMode !== st.photoMode && d.analysis !== st.analysis) { Object.assign(d, st); reanalysed = true; } });
    // pages recadrées entre-temps : leur cadrage d'alors revient (même règle que les pièces)
    let cropped = false;
    if (s.pages) s.pages.forEach((st, d) => {
      const t = d.analysis.texture;
      if (!t || t === st.texture || st.deg !== (d.orientDeg || 0)) return;
      fitPageLayers(d, t, st.texture, cropOf(d) || CROP0, st.crop ? turnRect(st.crop, st.deg) : CROP0, allComps().filter((c) => c !== comp));
      d.crop = st.crop;
      if (d.base) d.base.texture = null;
      d.analysis.texture = st.texture;
      d.cropThumb = st.thumb;
      cropped = true;
    });
    comp.items = s.items.map((L) => Object.assign({}, L));
    comp.bg = s.bg.map((L) => Object.assign({}, L));
    comp.reduced = s.reduced;
    let reframed = false;
    if (s.geo) {
      const g = s.geo, copy = (l) => (l ? l.map((x) => (Array.isArray(x) ? x.slice() : Object.assign({}, x))) : l);
      Object.assign(comp, { W: g.W, H: g.H, frameKey: g.frameKey, mat: g.mat, frames: copy(g.frames), tiles: copy(g.tiles), lines: copy(g.lines) });
      reframed = g.format !== $('format').value || g.orient !== canvasOrient() || g.matOn !== printMat();
      if (canvasOrient() !== g.orient) setCanvasOrient(g.orient);
      if (printMat() !== g.matOn) { try { localStorage.setItem('atelier.passe-partout', g.matOn ? '1' : '0'); } catch (e) { /* ignoré */ } syncMatButtons(); }
      if ([...$('format').options].some((o) => o.value === g.format)) $('format').value = g.format;
      state.formatManual = g.formatManual;
      state.canvasSize = formatCm();
      noteCompFrame();
      updateScaleLabel();
    }
    if ('ground' in s) { comp.ground = s.ground; comp.groundName = s.groundName; }
    // dessins ajoutés entre-temps (« Dupliquer ») : la liste d'alors revient
    let rolesChanged = false;
    if (s.list && (s.list.length !== state.drawings.length || s.list.some((d, i) => d !== state.drawings[i]))) { state.drawings = s.list.slice(); rolesChanged = true; }
    // (un dessin retiré de l'œuvre, rangé dans « Non utilisé », reprend sa catégorie)
    if (s.roles) s.roles.forEach((r, d) => { if (d.role !== r) { d.role = r; rolesChanged = true; } });
    s.enabled.forEach((on, p) => { p.enabled = on; });
    activePieces().forEach((p) => { p.placed = comp.items.some((L) => L.piece === p); });
    state.comp = comp;
    refreshLists(); // (rôles, cadrages, dessins ajoutés, pages posées ou non : la liste suit)
    if (state.proposals && state.proposals[s.active] && state.proposals[s.active].style.id === comp.style) { state.proposals[s.active].comp = comp; state.active = s.active; }
    state.selected = null;
    state.bgCache = null;
    renderProposals();
    updateToolbar();
    render();
    updateExportInfo();
    updateLabel();
    refreshActiveThumb();
    // cadre, orientation ou passe-partout défaits : les autres propositions sont refaites à cette
    // toile, l'œuvre affichée reste telle quelle
    if (reframed) { state.pinned = comp; regenerate({ noCommit: true }); }
  }
  function undo() {
    if (!history.past.length || !state.comp) return;
    history.future.push(snapshot());
    restoreSnapshot(history.past.pop());
    history.lastTag = null;
    updateHistoryButtons();
  }
  function redo() {
    if (!history.future.length || !state.comp) return;
    history.past.push(snapshot());
    restoreSnapshot(history.future.pop());
    history.lastTag = null;
    updateHistoryButtons();
  }
  function clearHistory() { history.past = []; history.future = []; history.lastTag = null; updateHistoryButtons(); }
  function updateHistoryButtons() {
    const u = document.querySelector('#toolbar [data-act="undo"]'), r = document.querySelector('#toolbar [data-act="redo"]');
    if (u) u.disabled = !history.past.length;
    if (r) r.disabled = !history.future.length;
  }

  function act(name) {
    if (state.sizeGated) return; // (l'œuvre attend la taille des dessins)
    if (name === 'undo') { undo(); return; }
    if (name === 'redo') { redo(); return; }
    const comp = state.comp, L = state.selected;
    if (!comp || !L) return;
    if (name !== 'edit') { commit(); touched(); }
    if (L.kind === 'bg') {
      // page de fond : on la met devant ou derrière les autres pages, on la retourne, on la retire
      if (name === 'bigger' || name === 'smaller') {
        if (!resizable()) return;
        setLayerScale(L, (L.scale || 1) * (name === 'bigger' ? 1.1 : 1 / 1.1));
        bgToFront(L);
        updateLabel(); render();
        return;
      }
      const i = comp.bg.indexOf(L);
      if (name === 'front') { comp.bg.splice(i, 1); comp.bg.push(L); }
      if (name === 'back') { comp.bg.splice(i, 1); comp.bg.splice(comp.bg.findIndex((q) => !q.paper), 0, L); }
      if (name === 'flip') { L.flip = !L.flip; L.manual = true; }
      if (name === 'dup') { duplicateDrawing(L); return; }
      if (name === 'del') { comp.bg.splice(i, 1); state.selected = null; retireIfUnused(pageDrawing(L)); }
      state.bgCache = null;
      refreshActiveThumb();
      render();
      return;
    }
    if (name === 'edit') { editPiece(L.piece); return; }
    // Galerie et atelier Impression : la taille d'un dessin se règle à la main, par pas de 10 %
    if (name === 'bigger' || name === 'smaller') {
      if (!resizable()) return;
      setLayerScale(L, (L.scale || 1) * (name === 'bigger' ? 1.1 : 1 / 1.1));
      updateLabel();
      render();
      return;
    }
    const i = comp.items.indexOf(L);
    if (name === 'front') { comp.items.splice(i, 1); comp.items.push(L); }
    if (name === 'back') { comp.items.splice(i, 1); comp.items.unshift(L); }
    if (name === 'flip') L.flip = !L.flip;
    if (name === 'dup') { duplicateDrawing(L); return; }
    refreshActiveThumb();
    if (name === 'del') {
      if (L.frame !== undefined) L.piece.lastFrame = L.frame; // Galerie : le « + » la remet dans sa case
      comp.items.splice(i, 1);
      state.selected = null;
      if (!comp.items.some((q) => q.piece === L.piece)) { L.piece.placed = false; L.piece.enabled = false; (L.piece.copyOf || L.piece).removed = true; } // (retiré à la main : sa vignette passe dans « Non utilisé »)
      retireIfUnused(L.piece.drawing);
      refreshLists(); // (le sujet retiré passe dans « Non utilisé »)
    }
    render();
  }

  // Un dessin remis depuis « Non utilisé » : ses sujets (le principal et les autres sujets du dessin)
  // se posent dans les places libres de l'œuvre, ou sa page entière devant les autres pages, au centre
  // (réduite si elle dépasse la toile) ; il est sélectionné pour qu'on le voie et le place.
  // Nuage (fond uni) et Pop art (cases de découpes) ne posent pas les pages de fond — jamais, même un
  // dessin remis en fond depuis sa fiche : il reste « non posé », la liste le dit
  const takesPages = (comp) => !!comp && comp.style !== 'nuage' && comp.style !== 'popart';
  function putBack(d) {
    const comp = state.comp, role = roleOf(d), a = d.analysis;
    touched();
    let sel = null;
    if (role === 'cutout' && a.pieces && a.pieces.length) {
      curateDrawing(d);
      const k = scale();
      a.pieces.filter((p) => p.enabled).forEach((p) => {
        sizePiece(p, k);
        sel = Compose.addPiece(comp, p, ++state.seq);
        p.placed = true;
        p.removed = false;
      });
    } else if (role === 'texture' && a.texture && takesPages(comp)) {
      const t = a.texture, kb = printMode() ? state.bgScale || scale() : scale();
      const c = cmPerPx(d) * kb, w = t.canvas.width * c, h = t.canvas.height * c;
      const f = Math.min(1, comp.W / w, comp.H / h);
      sel = { kind: 'bg', panel: true, whole: true, src: t.canvas, drawing: d, pageW: w, pageH: h, sx: 0, sy: 0, sw: t.canvas.width, sh: t.canvas.height, x: comp.W / 2, y: comp.H / 2, w: w * f, h: h * f, rot: 0, flip: false, clip: null, scale: f, manual: true };
      comp.bg.push(sel);
      state.bgCache = null;
    }
    state.selected = sel;
    refreshLists();
    render();
    updateExportInfo();
    updateLabel();
    refreshActiveThumb();
  }

  // Un dessin retiré de l'œuvre (plus aucune de ses découpes ni de ses pages dessus) passe dans
  // « Non utilisé » : il n'y revient pas aux recompositions suivantes ; sa fiche l'y remet (Découpe ou
  // Fond), et Défaire le rend avec sa place.
  // « + » sur un dessin de « Non utilisé » : il revient sur l'œuvre affichée (rien d'autre ne bouge),
  // dans le rôle qu'il avait avant d'être retiré, sinon celui que l'atelier lui donnerait
  function addToArt(d) {
    if (!state.comp) return;
    let r = d.roleBefore;
    if (!r || r === 'off') { const was = d.role; d.role = 'auto'; r = roleOf(d); d.role = was; }
    if (r === 'off') r = d.analysis.kind === 'texture' ? 'texture' : 'cutout';
    commit();
    d.role = r;
    ensureMaterial(d);
    const pieces = d.analysis.pieces;
    if (r === 'cutout' && pieces && !pieces.some((p) => p.enabled)) pieces.forEach((p) => { p.enabled = true; });
    putBack(d);
  }
  // Corbeille d'un dessin de « Non utilisé » : il quitte l'atelier (liste, propositions, brouillon) ;
  // l'œuvre affichée ne bouge pas. (Le dernier dessin de l'atelier n'a pas de corbeille.)
  // (une confirmation d'abord : la suppression ne se défait pas)
  function askDeleteDrawing(d) {
    const m = $('del-drawing');
    $('del-drawing-thumb').src = thumbFor(d);
    $('del-drawing-text').textContent = tr`« ${d.name} » sera retiré de l’atelier. Cette action est définitive.`;
    $('del-drawing-ok').onclick = () => { closeModal(m); deleteDrawing(d); };
    openModal(m);
  }
  function deleteDrawing(d) {
    const i = state.drawings.indexOf(d);
    if (i < 0 || state.drawings.length < 2) return;
    state.drawings.splice(i, 1);
    const strip = (c) => {
      if (!c) return;
      c.items = c.items.filter((L) => !(L.piece && L.piece.drawing === d));
      c.bg = c.bg.filter((L) => L.paper || pageDrawing(L) !== d);
    };
    (state.proposals || []).forEach((p) => strip(p.comp));
    strip(state.comp);
    if (state.comp) state.pinned = state.comp;
    state.bgCache = null;
    if (state.current === d) state.current = null;
    if (state.selected && ((state.selected.piece && state.selected.piece.drawing === d) || pageDrawing(state.selected) === d)) state.selected = null;
    clearHistory(); // (les instantanés pointent encore vers ce dessin)
    refreshLists();
    regenerate({ noCommit: true });
    saveStatus(tr`« ${d.name} » est supprimé de l’atelier.`);
  }
  // « + » sur un sujet retiré (les autres sujets de sa feuille restent sur l'œuvre) : il revient seul,
  // dans une place libre, sélectionné ; un pas de Défaire
  function addPieceToArt(d, p) {
    const comp = state.comp;
    if (!comp || !p) return;
    commit();
    touched();
    p.removed = false;
    p.enabled = true;
    sizePiece(p, scale());
    const L = Compose.addPiece(comp, p, ++state.seq);
    p.placed = true;
    state.current = d;
    state.selected = L;
    refreshLists();
    render();
    updateExportInfo();
    updateLabel();
    refreshActiveThumb();
  }
  /*
   * Image d'une vignette de la liste Dessins. La liste est refaite à chaque changement ; refaire les
   * images aussi obligeait Safari (iPhone) à redécoder toutes les vignettes à chaque fois, et à recalculer
   * le filtre CSS des couleurs réglées sur chacune : elles restaient vides de longues secondes. L'image est
   * donc gardée d'une fois sur l'autre (même dessin, même sujet, même source), et le réglage de couleurs y
   * est appliqué une fois pour toutes (le filtre CSS ne sert qu'en attendant).
   */
  const thumbImgs = new Map();
  function thumbImg(d, piece) {
    const pi = piece ? (d.analysis.pieces || []).indexOf(piece) : -1;
    const key = `${d.id}:${pi}`;
    const src = piece ? pieceThumb(d, piece) : thumbFor(d);
    const tone = hasTone(d) ? JSON.stringify(d.tone) : '';
    let e = thumbImgs.get(key);
    if (!e || e.src !== src || e.tone !== tone) {
      const img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.dataset.src = src; // (l'image d'origine, avant le réglage de couleurs appliqué)
      e = { img, src, tone };
      thumbImgs.set(key, e);
      if (!tone) img.src = src;
      else {
        img.src = src;
        img.style.filter = toneFilter(d);
        // les couleurs réglées, appliquées une fois sur l'image (puis sans filtre)
        const t = Object.assign({}, d.tone), base = new Image();
        base.onload = () => {
          if (thumbImgs.get(key) !== e) return;
          try {
            const c = Compose.toned(base, t);
            img.src = c === base ? src : c.toDataURL('image/jpeg', 0.85); // (canevas gardé par Compose.toned)
            img.style.filter = '';
          } catch (err) { /* (le filtre reste) */ }
        };
        base.src = src;
      }
    }
    return e.img;
  }
  // les vignettes des dessins qui ne sont plus dans l'atelier ne sont pas gardées
  function pruneThumbs() {
    const ids = new Set(state.drawings.map((d) => String(d.id)));
    [...thumbImgs.keys()].forEach((k) => { if (!ids.has(k.slice(0, k.lastIndexOf(':')))) thumbImgs.delete(k); });
  }
  // la vignette d'un sujet (gardée sur la découpe) ; sans la feuille en mémoire, celle du dessin
  function pieceThumb(d, p) {
    if (p.thumb) return p.thumb;
    const page = d.analysis && d.analysis.page;
    if (!page || !p.canvas || !p.src) return thumbFor(d);
    try { p.thumb = subjectThumb(page, p, d.analysis.paper); } catch (e) { return thumbFor(d); }
    return p.thumb;
  }
  function retireIfUnused(d) {
    const c = state.comp;
    if (!d || !c || roleOf(d) === 'off') return;
    if (c.items.some((L) => L.piece && L.piece.drawing === d) || c.bg.some((L) => !L.paper && pageDrawing(L) === d)) return;
    d.roleBefore = roleOf(d); // (le « + » de « Non utilisé » le remet dans ce rôle)
    d.role = 'off';
    refreshLists();
  }

  function updateToolbar() {
    updateHistoryButtons();
    const L = state.selected;
    document.querySelectorAll('#toolbar button').forEach((b) => {
      if (b.classList.contains('history') || b.id === 'tb-save' || b.closest('.zoom')) return;
      // sur une page de fond, ni duplication (chaque page ne sert qu'une fois) ni retouche de découpe
      // (plus de Miroir dans la barre : les miroirs des œuvres déjà faites se gardent et se rouvrent)
      b.disabled = !L || (L.kind === 'bg' && b.dataset.act === 'edit');
    });
    // (agrandir / réduire n'ont plus de boutons : la poignée carrée sur l'œuvre, et les touches + et −)
    placeStageEdit();
    fitToolbar();
    editHint();
  }
  // Téléphone : « Retoucher », à droite de « Mettre en scène », tant qu'un dessin découpé est sélectionné
  // sur l'œuvre (pas une page du fond : sa découpe ne se retouche pas)
  function placeStageEdit() {
    const b = $('stage-edit');
    // (téléphone : « Retoucher » est maintenant dans la barre du dessin touché, #piece-bar)
    if (b) b.hidden = true;
  }
  $('stage-edit').addEventListener('click', () => { if (state.selected && state.selected.kind === 'piece') act('edit'); });
  window.addEventListener('resize', () => placeStageEdit());
  if (window.ResizeObserver) new ResizeObserver(() => placeStageEdit()).observe($('scene-open'));
  mobileQuery.addEventListener('change', () => placeStageEdit());
  // La barre d'outils tient toujours en entier : quand ses libellés la feraient déborder (iPad, fenêtre
  // étroite), elle passe en icônes seules, comme
  // sur téléphone ; sinon Retirer, au bout, sortait de la barre sans qu'on le voie.
  function fitToolbar() {
    const tb = $('toolbar');
    if (!tb) return;
    tb.classList.remove('icons');
    tb.classList.toggle('icons', tb.scrollWidth > tb.clientWidth + 1);
  }
  window.addEventListener('resize', fitToolbar);
  if (window.ResizeObserver) new ResizeObserver(() => fitToolbar()).observe(document.querySelector('.stage') || document.body);
  // « Touchez un dessin de l'œuvre pour le modifier » : à chaque ouverture d'une œuvre (import, réouverture,
  // rechargement), jusqu'au premier dessin touché
  try { localStorage.removeItem('atelier.astuce-edition'); } catch (e) { /* (n'est plus mémorisée) */ }
  let hintSeen = false;
  const resetEditHint = () => { hintSeen = false; };
  function editHint() {
    const el = $('edit-hint');
    if (!el) return;
    if (state.selected) hintSeen = true;
    const seen = hintSeen;
    const newer = $('work-newer');
    // (aussi tiroir fermé sur téléphone : après un import ou un rechargement, l'œuvre est en grand)
    const show = !!state.comp && !state.selected && !seen && !(newer && !newer.hidden);
    if (show) el.textContent = mobileQuery.matches
      ? tr('Touchez un des dessins pour le modifier')
      : tr('Cliquez sur un des dessins pour le modifier');
    el.hidden = !show;
  }

  document.querySelectorAll('#toolbar button[data-act]').forEach((b) => (b.onclick = () => act(b.dataset.act)));
  // Téléphone : la colonne de droite (couleur du fond, zoom, voir toute l'œuvre, plein écran, pivoter, fond seul)
  // passe dans la barre du haut, telle quelle ; sur ordinateur, elle reste à sa place
  function placeZoomBar() {
    const z = $('zoom-bar'), tb = $('toolbar'), sep = tb && tb.querySelector('.tb-sep-zoom');
    if (!z || !tb || !sep) return;
    if (mobileQuery.matches) { if (z.parentNode !== tb) sep.after(z); }
    else if (z.parentNode === tb) $('ground-pop').before(z);
    fitToolbar();
  }
  placeZoomBar();
  mobileQuery.addEventListener('change', placeZoomBar);
  // Téléphone : la barre d'outils du dessin touché, juste au-dessus de lui (en dessous s'il n'y a pas la
  // place) ; une page du fond n'a ni Retoucher ni Dupliquer. Elle suit le dessin qu'on déplace.
  function placePieceBar() {
    const bar = $('piece-bar');
    if (!bar) return;
    const L = state.selected;
    const on = mobileQuery.matches && !!state.comp && !!L && !state.sizeGated && !(window.Editor && Editor.isOpen());
    bar.hidden = !on;
    if (!on) return;
    bar.querySelector('[data-pact="edit"]').hidden = L.kind !== 'piece';
    bar.querySelector('[data-pact="dup"]').hidden = L.kind !== 'piece';
    const dpr = window.devicePixelRatio || 1, r = layerRect(L);
    const top0 = canvas.offsetTop, h = bar.offsetHeight || 64, gap = 6;
    const above = top0 + r[1] / dpr - h - gap, below = top0 + r[3] / dpr + gap;
    const minTop = top0 + 4, maxTop = top0 + canvas.clientHeight - h - 4;
    const top = Math.round(above >= minTop ? above : Math.min(below, maxTop));
    bar.style.top = `${top}px`;
    // le tiroir remonté couvre l'œuvre (Tailles, mise en scène…) : la barre ne passe pas par-dessus
    const panel = document.querySelector('.panel');
    const limit = panel ? panel.getBoundingClientRect().top : window.innerHeight;
    const stageTop = canvas.getBoundingClientRect().top - top0;
    if (stageTop + top + h > limit || stageTop + top0 + r[1] / dpr > limit) bar.hidden = true;
  }
  // (le tiroir monte ou descend : la barre se replace, ou s'efface)
  {
    let raf2 = 0;
    const again = () => { if (!raf2) raf2 = requestAnimationFrame(() => { raf2 = 0; placePieceBar(); }); };
    const panel = document.querySelector('.panel');
    if (panel) {
      panel.addEventListener('transitionend', again);
      new MutationObserver(again).observe(panel, { attributes: true, attributeFilter: ['style', 'class', 'data-tab'] });
    }
    new MutationObserver(again).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', again);
  }
  document.querySelectorAll('#piece-bar [data-pact]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.pact;
    if (a === 'close') { state.selected = null; updateToolbar(); render(); return; }
    act(a);
    if (a === 'edit') $('piece-bar').hidden = true; // (la retouche passe devant ; la barre revient à sa fermeture)
  }));
  mobileQuery.addEventListener('change', () => placePieceBar());

  window.addEventListener('keydown', (e) => {
    if ((window.Editor && Editor.isOpen()) || (window.Crop && Crop.isOpen())) return;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    // (Retour arrière seulement quand l'œuvre a le focus : ailleurs, il ne supprime rien par mégarde)
    if (e.key === 'Delete' || (e.key === 'Backspace' && e.target === canvas)) act('del');
    if (e.key === '?') { e.preventDefault(); openModal($('shortcuts')); return; } // l'aide des raccourcis
    if (e.key === '+' || e.key === '=') act('bigger');
    if (e.key === '-') act('smaller');
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
      e.preventDefault();
      if (e.key === 'y' || e.shiftKey) redo(); else undo();
      return;
    }
    if (e.key === 'Escape') {
      if (document.body.classList.contains('stage-full')) $('zoom-full').click();
      state.selected = null;
      render();
    }
  });

  /*
   * L'œuvre au clavier : elle se prend avec Tab ; Page suivante / Page précédente passent d'un dessin à
   * l'autre (annoncé : « chat, 2 sur 9 »), les flèches le déplacent (Maj : plus loin), R et Maj+R le
   * tournent, + et − (voir plus haut) changent sa taille, Entrée ouvre la retouche de sa découpe,
   * Suppr ou Retour arrière le retirent, Échap le désélectionne.
   */
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-roledescription', tr('œuvre'));
  canvas.setAttribute('aria-label', tr('Œuvre. Page suivante et Page précédente : choisir un dessin ; flèches : le déplacer (Maj : plus loin) ; R : le tourner ; + et − : sa taille ; Entrée : retoucher sa découpe ; Suppr : le retirer ; Échap : désélectionner.'));
  const kbLive = document.createElement('div');
  kbLive.className = 'sr-only';
  kbLive.setAttribute('aria-live', 'polite');
  document.body.appendChild(kbLive);
  const say = (t) => { kbLive.textContent = ''; setTimeout(() => { kbLive.textContent = t; }, 30); };
  const kbLayers = () => {
    const c = state.comp;
    if (!c) return [];
    // dans l'ordre de lecture : de haut en bas, puis de gauche à droite (par bandes de 4 cm)
    const order = (a, b) => Math.round(a.y / 4) - Math.round(b.y / 4) || a.x - b.x;
    return c.items.slice().sort(order).concat(c.bg.filter((L) => !L.paper).sort(order));
  };
  const layerName = (L) => {
    const d = L.piece ? L.piece.drawing : pageDrawing(L);
    const n = d ? (d.ai && d.ai.sujet) || d.name.replace(/\.[a-z0-9]+$/i, '') : tr('dessin');
    return L.kind === 'bg' ? tr`page de fond « ${n} »` : n;
  };
  canvas.addEventListener('keydown', (e) => {
    if (!state.comp || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = kbLayers();
    if (!list.length) return;
    let L = state.selected && list.includes(state.selected) ? state.selected : null;
    const pick = (next) => {
      state.selected = next;
      render();
      say(tr`${layerName(next)}, ${list.indexOf(next) + 1} sur ${list.length}`);
    };
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      const i = L ? list.indexOf(L) : -1;
      pick(list[(i + (e.key === 'PageDown' ? 1 : -1) + list.length + (i < 0 && e.key === 'PageUp' ? 1 : 0)) % list.length]);
      return;
    }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key] || e.key === 'r' || e.key === 'R' || e.key === 'Enter') {
      e.preventDefault();
      if (!L) { pick(list[0]); return; } // (rien de choisi : la première touche choisit le premier dessin)
      if (e.key === 'Enter') { if (L.kind !== 'bg') act('edit'); return; }
      if (arrows[e.key]) {
        const step = e.shiftKey ? 2 : 0.5;
        commit('kb-move');
        L.x += arrows[e.key][0] * step; L.y += arrows[e.key][1] * step;
      } else {
        commit('kb-turn');
        L.rot += ((e.shiftKey || e.key === 'R' ? -1 : 1) * 5 * Math.PI) / 180;
      }
      if (L.kind === 'bg') L.manual = true;
      touched();
      render();
    }
  });
  canvas.addEventListener('focus', () => { if (state.comp && !state.selected) say(tr('Œuvre : Page suivante pour choisir un dessin.')); });

  window.addEventListener('resize', render);
  // la zone de l'œuvre change aussi de taille sans que la fenêtre bouge (tiroir du téléphone agrandi ou réduit)
  if (window.ResizeObserver) new ResizeObserver(() => render()).observe(canvas);

  // ---------- Export ----------

  // Les navigateurs de téléphone refusent les très grandes images (Safari : ~16 millions de pixels).
  const phone = () => navigator.maxTouchPoints > 0 && Math.min(screen.width, screen.height) < 900;
  const iOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // Safari sur iPhone et iPad refuse les canvas de plus de 16,7 Mpx et plafonne leur mémoire totale
  const MAX_PIXELS = () => (phone() ? 12e6 : iOS() ? 16e6 : 180e6); // 180 Mpx : une toile de 130 × 90 cm à 300 dpi

  // L'export est toujours à 300 dpi (plus de choix de qualité) ; state.exportDpi, sans interface,
  // sert aux tests pour produire de petits fichiers
  const EXPORT_DPI = 300;
  const exportDpi = () => state.exportDpi || EXPORT_DPI;
  function exportSize() {
    const ex = exportComp(); // la feuille exportée (l'œuvre, ou le cadre avec passe-partout)
    const dpi = exportDpi();
    let w = Math.round((ex.W / 2.54) * dpi), h = Math.round((ex.H / 2.54) * dpi);
    const cap = MAX_PIXELS();
    let capped = false;
    if (w * h > cap) { const f = Math.sqrt(cap / (w * h)); w = Math.round(w * f); h = Math.round(h * f); capped = true; }
    return { w, h, capped };
  }

  function updateExportNote() {
    const A = window.Account;
    const gated = !!(A && A.enabled && !A.user());
    const note = $('export-account'), free = $('export-free');
    if (note) note.hidden = !gated;
    if (free) free.hidden = !gated;
  }

  // Aperçu sans compte : l'image en 1200 px, avec un filigrane discret ; la haute définition et
  // la sauvegarde restent réservées au compte.
  async function exportPreview() {
    if (document.body.classList.contains('no-export')) return; // (réservé à l'équipe : voir syncTeamTools)
    if (!state.comp) return;
    const btn = $('export-free');
    const idle = btnBusy(btn, tr('Préparation de l’aperçu…'));
    try {
      const s = 1200 / Math.max(state.comp.W, state.comp.H);
      const c = Extract.makeCanvas(state.comp.W * s, state.comp.H * s);
      const x = c.getContext('2d');
      x.imageSmoothingQuality = 'high';
      Compose.renderBg(x, state.comp, s, false);
      Compose.renderItems(x, state.comp, s, false);
      x.save();
      x.globalAlpha = 0.28;
      x.fillStyle = '#1c1b15';
      x.font = `600 ${Math.round(c.width / 28)}px Montserrat, Arial, sans-serif`;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.translate(c.width / 2, c.height / 2);
      x.rotate(-Math.PI / 9);
      const text = tr('aperçu · ateliergribouille.art');
      for (let k = -2; k <= 2; k++) x.fillText(text, 0, k * c.height / 3.2);
      x.restore();
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      if (!blob) throw new Error('toBlob');
      if (await saveFile(blob, exportFileName('jpg', tr('apercu')))) window.Atelier.track('Export', { type: 'apercu', qualite: 'apercu' });
    } catch (e) {
      console.error(e);
      notice(tr('L’aperçu n’a pas pu être produit sur cet appareil.'));
    } finally { idle(); }
  }

  // Tableau imprimé : le fichier exporté peut porter la bordure blanche de 3 cm (le même choix, mémorisé,
  // que la mise en scène et la commande) : la feuille garde sa taille, l'œuvre est imprimée à l'intérieur
  const exportMargin = () => printMode() && printMargin();
  const EXPORT_BLEED_CM = 0.1; // la bordure mord d'autant sur l'œuvre (bord d'une page scannée, demi-pixel du rognage)
  function syncExportMargin() {
    const f = $('export-margin-field');
    if (!f) return;
    const fc = printMode() ? formatCm() : null;
    f.hidden = !printMode() || !!(fc && fc.frame && fc.mat) || smallFrame(); // (avec passe-partout, la feuille est le cadre ; pas de bordure en 21 × 30)
    const on = printMargin();
    f.querySelectorAll('[data-margin]').forEach((b) => { const sel = (b.dataset.margin === '1') === on; b.classList.toggle('on', sel); b.classList.toggle('ink', sel); b.setAttribute('aria-pressed', sel ? 'true' : 'false'); });
  }
  // ce que l'export rend : l'œuvre elle-même, ou, avec bordure, une copie aux proportions de la zone
  // imprimée (feuille moins la bordure), à sa taille exacte ; W, H : la feuille, m : la bordure (cm)
  // Rend { comp, W, H, ox, oy, m, mat } : la feuille exportée (W × H cm), l'œuvre posée à (ox, oy) ;
  // avec passe-partout, la feuille fait la taille du cadre et l'œuvre (la fenêtre du passe-partout) est
  // au centre ; avec bordure, la feuille garde la taille de l'œuvre, qui est réduite dans la zone imprimée
  function exportComp() {
    const comp = state.comp, W = comp.W, H = comp.H;
    const fc = printMode() ? formatCm() : null;
    if (fc && fc.frame && fc.mat && Math.abs(fc.w - W) < 0.01 && Math.abs(fc.h - H) < 0.01) {
      return { comp, W: fc.frameW, H: fc.frameH, ox: (fc.frameW - W) / 2, oy: (fc.frameH - H) / 2, m: 0, mat: true };
    }
    if (!exportMargin()) return { comp, W, H, ox: 0, oy: 0, m: 0 };
    const m = MARGIN_CM;
    const copy = fitCopy(comp, (W - 2 * m) / (H - 2 * m));
    if (copy === comp) return { comp, W, H, ox: 0, oy: 0, m: 0 };
    fitCompTo(copy, W - 2 * m, H - 2 * m);
    return { comp: copy, W, H, ox: m, oy: m, m };
  }
  function updateExportInfo() {
    if (!state.comp) return;
    syncExportMargin();
    const { w, h, capped } = exportSize();
    const pdf = $('fmt').value === 'application/pdf';
    const ex = exportComp(), W = state.comp.W, H = state.comp.H, m = ex.m;
    const border = m ? tr` avec une bordure blanche de ${fmt(m)} cm (l’œuvre imprimée en ${fmt(W - 2 * m)} × ${fmt(H - 2 * m)} cm)` : '';
    const dpiTxt = Math.min(300, Math.round((w / ex.W) * 2.54));
    $('export-info').textContent = ex.mat
      ? (pdf
        ? tr`PDF d’une page de ${fmt(ex.W)} × ${fmt(ex.H)} cm, la taille du cadre : l’œuvre de ${fmt(W)} × ${fmt(H)} cm au centre, dans la fenêtre du passe-partout, à l’échelle 1 (images à ${dpiTxt} dpi).`
        : tr`${w} × ${h} px pour une feuille de ${fmt(ex.W)} × ${fmt(ex.H)} cm, la taille du cadre : l’œuvre de ${fmt(W)} × ${fmt(H)} cm au centre, dans la fenêtre du passe-partout${capped ? tr(' (taille limitée sur cet appareil)') : ''}`)
      : pdf
        ? tr`PDF d’une page de ${fmt(W)} × ${fmt(H)} cm${border}, à l’échelle 1 : chaque papier posé à sa vraie place (images à ${dpiTxt} dpi), cadres et traits en vecteurs.`
        : printMode()
          ? tr`${w} × ${h} px pour un tableau imprimé de ${fmt(W)} × ${fmt(H)} cm${border}${capped ? tr(' (taille limitée sur cet appareil)') : ''}`
          : tr`${w} × ${h} px pour une toile de ${fmt(W)} × ${fmt(H)} cm${capped ? tr(' (taille limitée sur cet appareil)') : ''}`;
  }

  // Page publiée : le téléchargement passe par la demande d'enregistrement du visualiseur ;
  // en local, par un lien de téléchargement classique.
  function saveStatus(text) {
    const el = $('save-status');
    el.textContent = text || '';
    el.hidden = !text;
    if (text) teamSay(text);
  }
  // (export ou guide lancé depuis le panneau du compte : l'avancement s'y lit aussi)
  let teamBusy = false;
  function teamSay(text) { if (teamBusy && $('acc-team-status')) $('acc-team-status').textContent = text; }

  // Comment enregistrer un fichier ici : demande du visualiseur Claude, téléchargement direct, ou aperçu.
  async function saveMode() {
    if (!(window.claude && window.claude.use)) return { mode: 'anchor' };
    const dl = await Promise.race([window.claude.use('downloads'), new Promise((r) => setTimeout(() => r(null), 6000))]);
    return dl ? { mode: 'viewer', dl } : { mode: 'preview' };
  }

  // Un export (image, PDF, guide) est aussi gardé dans le compte quand l'utilisateur est connecté.
  async function recordExport(blob, filename) {
    window.Atelier.track('Export', { type: /\.pdf$/i.test(filename) ? (/guide/i.test(filename) ? 'guide' : 'pdf') : 'image', qualite: String(exportDpi()) });
    const A = window.Account;
    if (!(A && A.enabled && A.user()) || !state.comp) return;
    try {
      saveStatus(tr('Enregistrement de l’export dans votre compte…'));
      const kind = /guide/i.test(filename) ? 'guide' : /\.pdf$/i.test(filename) ? 'pdf' : /\.png$/i.test(filename) ? 'png' : 'jpg';
      const { w, h } = exportSize();
      const st = STYLES.find((x) => x.id === state.comp.style);
      await A.exports.put(blob, {
        name: filename, kind, dpi: kind === 'guide' ? 150 : exportDpi(), width: kind === 'guide' ? null : w, height: kind === 'guide' ? null : h,
        thumb: thumbOfComp(state.comp), compName: (state.titles && state.titles[state.comp.style]) || (st ? st.name : ''),
      });
      saveStatus(tr`Fichier téléchargé et gardé dans votre compte (${Math.round(blob.size / 1024 / 1024 * 10) / 10} Mo).`);
      renderExports();
    } catch (e) {
      console.error(e);
      saveStatus(tr`Fichier téléchargé ; il n’a pas pu être gardé dans votre compte : ${e.message}`);
    }
  }
  // Quand les comptes sont actifs, exporter et sauvegarder demandent d'être connecté : la fenêtre
  // de connexion s'ouvre et l'action reprend d'elle-même une fois connecté.
  function requireAccount(label, fn) {
    return (...args) => {
      const A = window.Account;
      if (A && A.enabled && !A.user()) {
        state.afterSignIn = () => fn(...args);
        state.afterSignInLabel = label;
        if (window.openAccount) window.openAccount(tr`Connectez-vous ou créez un compte pour ${label}.`);
        return undefined;
      }
      return fn(...args);
    };
  }

  // Le nom des fichiers téléchargés : celui de l'œuvre dans Mes œuvres (son titre, ou son nom choisi),
  // en minuscules sans accents ni espaces : « Œuvre du 6 novembre » → oeuvre-du-6-novembre.jpg ;
  // le guide de création et l'aperçu le portent aussi, avec leur mention
  function exportFileName(ext, suffix) {
    let s = String(workTitle() || '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss');
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* ignoré */ }
    s = s.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    return `${s || 'oeuvre'}${suffix ? `-${suffix}` : ''}.${ext}`;
  }
  async function saveFile(blob, filename) {
    const { mode, dl } = await saveMode();
    if (mode === 'viewer') {
      saveStatus(tr('Confirmez l’enregistrement dans la fenêtre qui s’affiche…'));
      try {
        await dl.save({ filename, data: blob });
        saveStatus(tr`Enregistré : ${filename}`);
        return true;
      } catch (err) {
        const code = err && err.code;
        if (code === 'declined') { saveStatus(tr('Enregistrement annulé.')); return false; }
        if (code === 'too_large') { notice(tr('Fichier trop lourd pour cet appareil : choisissez une taille d’impression plus petite.')); saveStatus(''); return false; }
        if (code === 'rate_limited') { notice(tr('Une demande d’enregistrement est déjà ouverte. Terminez-la, puis réessayez.')); saveStatus(''); return false; }
        // indisponible ici : on passe à l'aperçu
      }
    }
    if (mode === 'anchor') {
      // Sur téléphone et tablette, le fichier arrive plusieurs secondes après le toucher : Safari ignore
      // alors un téléchargement lancé tout seul, et une image téléchargée finit dans Fichiers, pas dans
      // Photos. Le fichier prêt s'ouvre donc dans une fenêtre où un toucher l'enregistre ou le partage.
      if (navigator.maxTouchPoints > 0) {
        showPreview(blob, filename, true);
        saveStatus(tr`Fichier prêt : ${filename}`);
        return true;
      }
      anchorDownload(blob, filename);
      saveStatus(tr`Téléchargement lancé : ${filename}`);
      return true;
    }
    if (blob.type.startsWith('image/')) {
      showPreview(blob, filename);
      saveStatus(tr('Aperçu ouvert : enregistrez l’image depuis l’aperçu.'));
      return true;
    }
    notice(tr('L’enregistrement de fichiers n’est pas possible dans cette fenêtre. Ouvrez la page dans un navigateur (menu ⋯ ou Partager → Ouvrir dans le navigateur), le téléchargement y fonctionne.'));
    saveStatus('');
    return false;
  }

  function anchorDownload(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Fichier prêt (ready) : boutons « Enregistrer dans Photos » (partage du système) et « Télécharger ».
  // Sinon, aperçu de secours : l'image en grand, à enregistrer par appui long ou clic droit.
  function showPreview(blob, filename, ready) {
    const box = $('preview');
    const img = $('preview-img');
    const image = blob.type.startsWith('image/');
    if (img.src) URL.revokeObjectURL(img.src);
    img.removeAttribute('src');
    if (image) { img.src = URL.createObjectURL(blob); img.alt = filename; }
    img.hidden = !image;
    $('preview-doc').hidden = image;
    $('preview-doc').textContent = filename;
    $('preview-title').textContent = !ready ? tr('Enregistrer l’image') : image ? tr('Votre image est prête') : tr('Votre fichier est prêt');
    $('preview-hint').textContent = !ready
      ? tr('Sur téléphone : appuyez longuement sur l’image, puis « Enregistrer l’image ». Sur ordinateur : clic droit → « Enregistrer l’image sous… ».')
      : image ? tr('Enregistrez-la dans Photos ou téléchargez le fichier. Vous pouvez aussi appuyer longuement sur l’image.') : tr('Touchez « Télécharger le fichier » pour l’enregistrer.');
    $('preview-actions').hidden = !ready;
    const file = new File([blob], filename, { type: blob.type });
    const share = $('preview-share');
    let canShare = false;
    try { canShare = !!(ready && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { /* partage indisponible */ }
    share.hidden = !canShare;
    share.querySelector('span').textContent = image && iOS() ? tr('Enregistrer dans Photos') : tr('Enregistrer ou partager');
    share.onclick = async () => {
      try { await navigator.share({ files: [file] }); saveStatus(tr`Enregistré : ${filename}`); } catch (e) {
        if (e && e.name === 'AbortError') return;
        console.error(e);
        notice(tr('Le partage n’a pas abouti : touchez « Télécharger le fichier ».'));
      }
    };
    $('preview-dl').onclick = () => { anchorDownload(blob, filename); saveStatus(tr`Téléchargement lancé : ${filename}`); };
    $('preview-name').textContent = `${filename} · ${Math.round(blob.size / 1024)} Ko`;
    box.hidden = false;
    document.body.classList.add('editing');
  }
  $('preview-close').onclick = () => { $('preview').hidden = true; document.body.classList.remove('editing'); };

  // Guide de création : planches de découpe à taille réelle et ordre de collage.
  // le guide de découpe et de collage (PDF) d'une composition faite des dessins ouverts : pour l'équipe
  // (télécharger) et pour un article Guide ou Kit du panier (joint à la commande)
  async function buildGuide(comp, onProgress) {
    try { await needJsPdf(); } catch (e) { console.warn(e); }
    if (!window.Guide || !window.jspdf) throw new Error(tr('Le module de création du guide n’a pas pu se charger. Rechargez la page.'));
    const st = STYLES.find((x) => x.id === comp.style) || STYLES[0];
    return Guide.build(comp, {
      drawings: state.drawings.filter((d) => roleOf(d) !== 'off'),
      numberOf: (d) => state.drawings.indexOf(d) + 1,
      nameOf: (d) => {
        const n = state.drawings.indexOf(d) + 1;
        return d.ai && d.ai.sujet ? d.ai.sujet.charAt(0).toUpperCase() + d.ai.sujet.slice(1) : `Dessin ${n}`;
      },
      title: titleFor(st.id),
      styleName: st.name,
      aside: asideDrawings().map((d) => state.drawings.indexOf(d) + 1),
      onProgress,
    });
  }
  async function exportGuide() {
    if (document.body.classList.contains('no-export')) return; // (réservé à l'équipe : voir syncTeamTools)
    if (!state.comp) return;
    try { await needJsPdf(); } catch (e) { console.warn(e); }
    if (!window.Guide || !window.jspdf) { notice(tr('Le module de création du guide n’a pas pu se charger. Rechargez la page.')); return; }
    const btn = $('guide');
    const label = btn.querySelector('span');
    btn.disabled = true;
    state.selected = null;
    render();
    try {
      const res = await buildGuide(state.comp, (t) => { label.textContent = t; teamSay(t); });
      label.textContent = tr('Enregistrement…');
      const gname = exportFileName('pdf', tr('guide-de-creation'));
      if (await saveFile(res.blob, gname)) await recordExport(res.blob, gname);
      $('guide-info').textContent = tr`${res.pages} pages : ${res.steps} étapes de collage, ${res.sheets} fiches de découpe sur les originaux.`;
    } catch (e) {
      console.error(e);
      notice(tr('Le guide n’a pas pu être créé sur cet appareil. Réessayez sur un ordinateur.'));
    } finally {
      btn.disabled = false;
      label.textContent = tr('Télécharger le guide de découpe');
    }
  }

  // Un canvas que le navigateur n'a pas pu allouer reste transparent ; le fond de l'œuvre, lui, est
  // toujours opaque : un seul point transparent suffit à reconnaître l'échec.
  function blankCanvas(c) {
    try {
      const x = c.getContext('2d');
      if (!x) return true;
      return [[0.5, 0.5], [0.01, 0.01], [0.99, 0.99], [0.25, 0.75]].some(([u, v]) => x.getImageData(Math.floor(u * (c.width - 1)), Math.floor(v * (c.height - 1)), 1, 1).data[3] === 0);
    } catch (e) { return true; }
  }

  // l'image (JPEG ou PNG) de la feuille ex (l'œuvre, posée ou non sur sa feuille) à l'échelle s (px par cm),
  // plus petite si l'appareil ne peut pas : { blob, scale, rw, rh } ; say : le message d'avancement
  async function renderRaster(ex, s, type, say) {
    const saveStatus = say || (() => {});
    const posed = ex.ox > 0 || ex.oy > 0;
    // Safari (iPhone, iPad) : un canvas au-delà de sa mémoire reste vide, sans erreur, et le JPEG
    // qui en sort est tout noir. L'image rendue est donc vérifiée ; si elle est vide, on réessaie
    // plus petit : d'abord sous la limite de Safari (16,7 Mpx), puis de 40 % à chaque essai (une toile
    // de 130 × 97 cm à 300 dpi fait 176 Mpx), jusqu'à sept fois.
    let blob = null, scale = s, rw = 0, rh = 0;
    for (let attempt = 0; attempt < 8 && !blob; attempt++) {
      if (attempt) { scale = Math.min(scale * 0.6, Math.sqrt(16.7e6 / (ex.W * ex.H))); saveStatus(tr('Image trop grande pour cet appareil : nouvel essai plus petit…')); await tick(); }
      await hydrateHD(ex.comp, scale);
      await sharpenHD(ex.comp, scale);
      if (!attempt) saveStatus(tr('Rendu de l’image…'));
      await tick();
      const c = Extract.makeCanvas(ex.W * scale, ex.H * scale);
      const x = c.getContext('2d');
      if (x) {
        x.imageSmoothingQuality = 'high';
        const shadows = false; // pas d'ombre portée
        if (posed) {
          // la feuille blanche ; l'œuvre posée en (ox, oy), rognée à sa zone (ce qui dépasse de
          // l'œuvre — une page de fond, un dessin au bord — reste sous la bordure ou le passe-partout)
          x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
          x.save();
          x.translate(ex.ox * scale, ex.oy * scale);
          x.beginPath(); x.rect(0, 0, ex.comp.W * scale, ex.comp.H * scale); x.clip();
        }
        Compose.renderBg(x, ex.comp, scale, shadows);
        Compose.renderItems(x, ex.comp, scale, shadows);
        // la bordure repasse par-dessus, en mordant de 1 mm sur l'œuvre : ni le bord d'une page de fond
        // scannée (un liseré gris), ni le demi-pixel du rognage ne restent visibles (le rognage est
        // levé d'abord : sinon son bord antialiasé laisserait une pointe de teinte aux coins)
        if (posed) {
          x.restore();
          const bx = Math.ceil((ex.ox + EXPORT_BLEED_CM) * scale), by = Math.ceil((ex.oy + EXPORT_BLEED_CM) * scale);
          x.fillStyle = '#fff';
          x.fillRect(0, 0, c.width, by); x.fillRect(0, c.height - by, c.width, by);
          x.fillRect(0, 0, bx, c.height); x.fillRect(c.width - bx, 0, bx, c.height);
        }
      }
      releaseHD();
      if (x && !blankCanvas(c)) {
        // pour l'impression, un JPEG moins compressé : les traits fins ne sont pas lissés
        blob = await new Promise((r) => c.toBlob(r, type, 0.95));
        rw = c.width; rh = c.height;
      }
      Extract.release(c);
    }
    if (!blob) throw new Error('toBlob');
    return { blob, scale, rw, rh };
  }
  async function exportImage() {
    if (document.body.classList.contains('no-export')) return; // (réservé à l'équipe : voir syncTeamTools)
    if (!state.comp) return;
    const btn = $('export');
    btn.disabled = true;
    btn.querySelector('span').textContent = tr('Préparation…');
    await tick();
    try {
      const ex = exportComp(); // la feuille : l'œuvre, sa copie dans la zone imprimée (bordure blanche), ou le cadre (passe-partout)
      const { w } = exportSize();
      const s = w / ex.W;
      const posed = ex.ox > 0 || ex.oy > 0;
      if ($('fmt').value === 'application/pdf') {
        saveStatus(tr('Assemblage du PDF…'));
        await tick();
        // les images du PDF restent à 300 dpi au plus : au-delà, le fichier devient énorme sans gain à l'impression
        const ps = Math.min(s, 300 / 2.54);
        await hydrateHD(ex.comp, ps);
        await sharpenHD(ex.comp, ps);
        const blob = await exportPdf(ex.comp, ps, posed ? ex : null);
        releaseHD();
        const pname = exportFileName('pdf');
        if (await saveFile(blob, pname)) await recordExport(blob, pname);
        return;
      }
      const type = $('fmt').value;
      const { blob, scale, rw, rh } = await renderRaster(ex, s, type, saveStatus);
      if (scale < s) notice(tr`Image réduite à ${rw} × ${rh} px : cet appareil ne peut pas en produire une plus grande.`);
      const fname = exportFileName(type === 'image/png' ? 'png' : 'jpg');
      if (await saveFile(blob, fname)) await recordExport(blob, fname);
    } catch (e) {
      console.error(e);
      notice(tr('Export impossible à cette taille sur cet appareil. Choisissez une taille d’impression plus petite et réessayez.'));
    } finally {
      releaseHD();
      btn.disabled = false;
      btn.querySelector('span').textContent = tr('Télécharger l’œuvre');
    }
  }

  /*
   * PDF à l'échelle : la page fait exactement la taille de la toile (1 cm = 1 cm). Chaque papier
   * et chaque découpe est une image posée à sa vraie place et sa vraie taille ; les cadres, le plomb
   * du vitrail et les traits de la constellation sont dessinés en vecteurs. Les scans restent des
   * images (on ne peut pas vectoriser un dessin d'enfant sans le trahir).
   */
  /*
   * Haute définition à l'export. Les pages sont analysées à une résolution de travail (jusqu'à 2800 px),
   * ce qui ne suffit pas toujours pour 300 dpi : au moment d'exporter, chaque dessin dont une découpe ou
   * une page de fond serait agrandie est relu depuis son fichier d'origine à la résolution nécessaire,
   * puis analysé de la même façon (la détection des sujets se fait sur une grille fixe : mêmes sujets,
   * même ordre). Les découpes et pages ainsi obtenues remplacent les versions de travail pendant le
   * rendu, puis sont libérées. Si la source n'a pas plus de pixels, rien ne change.
   */
  const HD_SOURCE_MAX = () => (phone() || iOS() ? 4000 : 6500); // grand côté maximal relu (A3 à 300 dpi ≈ 5000 px)
  async function renderSource(source, max) {
    const pages = await pagesFromFile(source.file);
    const pg = pages[source.index];
    if (!pg) throw new Error(tr('page introuvable dans le fichier d’origine'));
    try { return await pg.render(max); } finally { new Set(pages.map((p) => p.release).filter(Boolean)).forEach((r) => { try { r(); } catch (e) { /* déjà libéré */ } }); }
  }
  // par dessin, le facteur d'agrandissement dont l'export a besoin par rapport à la résolution de travail
  function hdNeeds(comp, s) {
    const need = new Map();
    const bump = (d, r) => { if (d && d.source && r > 1.05) need.set(d, Math.max(need.get(d) || 1, r)); };
    comp.items.forEach((L) => { const p = L.piece; if (p && p.canvas) bump(p.drawing, (L.w * s) / p.canvas.width); });
    comp.bg.forEach((L) => {
      if (L.paper || !L.src || !L.sw) return;
      const d = pageDrawing(L);
      bump(d, (L.w * s) / L.sw);
    });
    return need;
  }
  // opts.stop() : vrai pour s'arrêter avant le dessin suivant (la vue de près, touchée de nouveau) ;
  // rend les dessins traités (relus, ou dont le fichier n'avait rien de plus à donner)
  async function hydrateHD(comp, s, opts) {
    const need = hdNeeds(comp, s);
    const done = new Set();
    // les sujets d'une même feuille (splitSheet) : la feuille n'est relue et analysée qu'une fois, à la
    // définition que le plus exigeant demande
    const shared = new Map(), sharedTmp = [], groupR = new Map();
    need.forEach((r, d) => { if (d.part && d.source) groupR.set(d.source, Math.max(groupR.get(d.source) || 0, r)); });
    let i = 0;
    for (const [d, r] of need) {
      if (opts && opts.stop && opts.stop()) break;
      done.add(d);
      i++;
      saveStatus(tr`Haute définition : dessin ${i} / ${need.size} relu depuis son fichier…`);
      await tick();
      // images intermédiaires, vidées dès ce dessin traité (Safari sur iPad les garde sinon longtemps)
      const tmp = [];
      try {
        const group = d.part && d.source ? d.source : null;
        const want = Math.ceil(d.srcLong * (group ? groupR.get(group) : r));
        const max = Math.min(HD_SOURCE_MAX(), want);
        if (max <= d.srcLong * 1.05) continue; // la source n'a rien de plus à donner
        let a = group && shared.get(group);
        if (!a) {
          const keep = group ? sharedTmp : tmp;
          const src = await renderSource(d.source, max);
          keep.push(src.canvas);
          const K0 = Math.max(src.canvas.width, src.canvas.height) / d.srcLong;
          if (K0 <= 1.05) continue;
          const mode = d.photoMode;
          a = withCut(d, () => EX(d).analyze(src.canvas, 0, { photo: mode !== 'keep', force: mode === 'force' }));
          keep.push(a);
          if (d.orientDeg) { const b = withCut(d, () => EX(d).rotated(a, d.orientDeg)); b.kind = a.kind; a = b; keep.push(a); }
          if (group) shared.set(group, a);
        }
        const page = d.analysis.page;
        const K = a.page.width / page.width;
        // la page retrouvée doit être la même (même recadrage) : sinon on garde la version de travail
        if (K < 1.05 || Math.abs(a.page.width / a.page.height - page.width / page.height) > 0.03) continue;
        const pieces = comp.items.filter((L) => L.piece && L.piece.drawing === d);
        if (pieces.length) {
          if (!a.pieces) a.pieces = withCut(d, () => EX(d).recut(a));
          pieces.forEach((L) => {
            const p = L.piece;
            const needLong = Math.ceil(Math.max(L.w, L.h) * s * 1.02);
            if (p.edited && p.src) {
              // pièce retouchée : la page haute définition est recoupée à l'endroit retouché et masquée
              // par la découpe retouchée (agrandie en douceur), pour garder exactement la retouche
              const bw = Math.max(1, Math.round(p.src.w * K)), bh = Math.max(1, Math.round(p.src.h * K));
              const crop = Extract.makeCanvas(bw, bh);
              tmp.push(crop);
              crop.getContext('2d').drawImage(a.page, p.src.x * K, p.src.y * K, p.src.w * K, p.src.h * K, 0, 0, bw, bh);
              const img = Extract.enhance(crop, p.src.paper);
              tmp.push(img);
              const cx = img.getContext('2d');
              cx.globalCompositeOperation = 'destination-in';
              cx.imageSmoothingQuality = 'high';
              cx.drawImage(p.canvas, 0, 0, bw, bh);
              p.hd = Extract.scaleTo(img, needLong);
              return;
            }
            const k = pieceIndex(d, p);
            const hp = k >= 0 ? a.pieces[k] : null;
            if (!hp) return;
            const same = Math.abs(hp.frac - p.frac) < 0.03 && Math.abs(hp.canvas.width / hp.canvas.height - p.canvas.width / p.canvas.height) < 0.06;
            if (!same) return;
            p.hd = Extract.scaleTo(hp.canvas, needLong);
          });
        }
        const t = d.analysis.texture;
        if (t && comp.bg.some((L) => L.src === t.canvas)) {
          const ht = d.crop ? textureOf(d, a.page) : a.texture || EX(d).textureFrom(a.page);
          tmp.push(ht.canvas);
          t.canvas.hd = Extract.scaleTo(ht.canvas, Math.ceil(Math.max(t.canvas.width, t.canvas.height) * r * 1.02));
        }
      } catch (e) {
        console.warn(`Haute définition impossible pour « ${d.name} »`, e);
      } finally {
        tmp.forEach((x) => {
          if (x instanceof HTMLCanvasElement) Extract.release(x);
          else if (x) { Extract.release(x.page); (x.pieces || []).forEach((q) => Extract.release(q.canvas)); if (x.texture) Extract.release(x.texture.canvas); }
        });
      }
    }
    sharedTmp.forEach((x) => {
      if (x instanceof HTMLCanvasElement) Extract.release(x);
      else if (x) { Extract.release(x.page); (x.pieces || []).forEach((q) => Extract.release(q.canvas)); if (x.texture) Extract.release(x.texture.canvas); }
    });
    if (need.size) saveStatus('');
    return done;
  }
  // Netteté pour l'impression (tout export) : chaque découpe et chaque page de fond est amenée à sa
  // taille sur l'image finale, puis accentuée (Extract.sharpen) ; ces versions remplacent les
  // originaux le temps du rendu, comme la haute définition.
  async function sharpenHD(comp, s) {
    // dosage : plus la source doit être agrandie (photo ou scan trop petit pour 300 dpi), plus elle
    // est douce, et plus l'accentuation peut être franche sans faire ressortir de grain
    const opts = (img, long) => {
      const k = long / Math.max(img.width, img.height);
      return { radius: Math.max(1, Math.min(3, Math.round((0.9 * s) / (300 / 2.54)))), amount: Math.min(1, 0.6 + 0.3 * Math.max(0, k - 1)), threshold: 6, ink: 0.12 };
    };
    const jobs = [];
    const need = new Map();
    comp.items.forEach((L) => { const p = L.piece; if (p && p.canvas) need.set(p, Math.max(need.get(p) || 0, Math.ceil(Math.max(L.w, L.h) * s * 1.02))); });
    need.forEach((long, p) => jobs.push(() => {
      if (!p.hd) p.hd = Extract.scaleTo(p.canvas, Math.min(long, Math.max(p.canvas.width, p.canvas.height)));
      Extract.sharpen(p.hd, opts(p.hd, long));
    }));
    const tex = new Map();
    comp.bg.forEach((L) => { if (!L.paper && L.src && L.sw) tex.set(L.src, Math.max(tex.get(L.src) || 0, Math.ceil((Math.max(L.src.width, L.src.height) * L.w * s * 1.02) / L.sw))); });
    tex.forEach((long, src) => jobs.push(() => {
      if (!src.hd) src.hd = Extract.scaleTo(src, Math.min(long, Math.max(src.width, src.height)));
      Extract.sharpen(src.hd, opts(src.hd, long));
    }));
    for (let i = 0; i < jobs.length; i++) {
      saveStatus(printMode() ? tr`Netteté pour l’impression : ${i + 1} / ${jobs.length}…` : tr`Netteté des dessins : ${i + 1} / ${jobs.length}…`);
      await tick();
      try { jobs[i](); } catch (e) { console.warn('Netteté impossible', e); }
    }
    if (jobs.length) saveStatus('');
  }
  function releaseHD() {
    const drop = (o) => { if (o) delete o.hdTried; if (o && o.hd) { Extract.release(o.hd); delete o.hd; } };
    if (state.comp) state.comp.items.forEach((L) => drop(L.piece)); // copies comprises
    state.drawings.forEach((d) => {
      (d.analysis.pieces || []).forEach(drop);
      if (d.analysis.texture) drop(d.analysis.texture.canvas);
    });
  }

  // sheet (facultatif) : { W, H, ox, oy } — la feuille imprimée, plus grande que l'œuvre, qui s'y pose en
  // (ox, oy) : bordure blanche, ou feuille à la taille du cadre avec l'œuvre dans la fenêtre du passe-partout
  async function exportPdf(comp, s, sheet) {
    await needJsPdf();
    const { jsPDF } = window.jspdf;
    const W = comp.W, H = comp.H;
    const PW = sheet ? sheet.W : W, PH = sheet ? sheet.H : H, ox = sheet ? sheet.ox : 0, oy = sheet ? sheet.oy : 0;
    const doc = new jsPDF({ unit: 'cm', format: [PW, PH], orientation: PW >= PH ? 'landscape' : 'portrait', compress: true });
    doc.setProperties({ title: 'Œuvre — Atelier Gribouille', creator: 'Atelier Gribouille', subject: `Collage ${fmt(PW)} × ${fmt(PH)} cm, ${comp.reduced ? tr('dessins réduits (impression)') : tr('dessins à taille réelle')}` });
    if (sheet) { doc.setFillColor('#ffffff'); doc.rect(0, 0, PW, PH, 'F'); }
    const ground = comp.ground || '#f8f5ef';
    doc.setFillColor(ground);
    doc.rect(ox, oy, W, H, 'F');
    // Pop art : les cases de couleur, en vecteurs
    if (comp.tiles) comp.tiles.forEach((t) => { doc.setFillColor(t.color); doc.rect(t.x + ox, t.y + oy, t.w, t.h, 'F'); });
    if (comp.ground) {
      // l'aplat de peinture avec ses coups de brosse, en une image pleine page (100 dpi suffisent)
      const gs = Math.min(s, 100 / 2.54);
      const gc = Extract.makeCanvas(Math.round(W * gs), Math.round(H * gs));
      Compose.renderGround(gc.getContext('2d'), comp, gs);
      doc.addImage(gc.toDataURL('image/jpeg', 0.85), 'JPEG', ox, oy, W, H, undefined, 'FAST');
    }
    const layers = comp.bg.concat(comp.items);
    let n = 0;
    for (const L of layers) {
      n++;
      if (n % 3 === 0) { saveStatus(tr`Assemblage du PDF… ${n} / ${layers.length}`); await tick(); }
      if (L.kind === 'bg' && L.whole && !L.flip && !sheet) {
        // (sur une feuille avec bordure, la page passe par la boîte rognée à l'œuvre, plus bas)
        // page entière, bords droits : une image JPEG opaque, posée tournée (jsPDF pivote autour du
        // coin haut-gauche de l'image, dans le même sens que le canvas)
        const cw = Math.max(1, Math.round(L.w * s)), ch = Math.max(1, Math.round(L.h * s));
        const c = Extract.makeCanvas(cw, ch);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(Compose.toned(L.src, (drawingOfLayer(L) || {}).tone), L.sx, L.sy, L.sw, L.sh, 0, 0, cw, ch);
        const cs = Math.cos(L.rot), sn = Math.sin(L.rot);
        const tlx = L.x - (L.w / 2) * cs + (L.h / 2) * sn, tly = L.y - (L.w / 2) * sn - (L.h / 2) * cs;
        // jsPDF place une image tournée à partir de l'ordonnée « retournée » (H − y − h) : vérifié
        // en comparant les positions dans le PDF produit avec celles de la composition
        // (sans rotation, jsPDF n'applique pas ce retournement : coordonnées ordinaires)
        if (Math.abs(L.rot) < 1e-6) doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', tlx + ox, tly + oy, L.w, L.h, undefined, 'FAST');
        else doc.addImage(c.toDataURL('image/jpeg', 0.9), 'JPEG', tlx + ox, PH - (tly + oy) - L.h, L.w, L.h, undefined, 'FAST', (L.rot * 180) / Math.PI);
        continue;
      }
      // boîte englobante du calque (tourné), en cm, rognée à la toile
      const r = L.rot ? Math.hypot(L.w, L.h) / 2 : 0;
      const bw = L.rot ? 2 * r : L.w, bh = L.rot ? 2 * r : L.h;
      const x0 = Math.max(0, L.x - bw / 2), y0 = Math.max(0, L.y - bh / 2);
      const x1 = Math.min(W, L.x + bw / 2), y1 = Math.min(H, L.y + bh / 2);
      if (x1 - x0 < 0.05 || y1 - y0 < 0.05) continue;
      const c = Extract.makeCanvas(Math.max(1, Math.round((x1 - x0) * s)), Math.max(1, Math.round((y1 - y0) * s)));
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(-x0 * s, -y0 * s);
      Compose.drawLayer(ctx, L, s, false);
      // le papier de fond de la toile est opaque : en JPEG, plus léger ; le reste garde sa transparence
      const opaque = !!L.paper;
      const data = opaque ? c.toDataURL('image/jpeg', 0.9) : c.toDataURL('image/png');
      // (les découpes, en PNG : compression la plus forte, sans perte, les mêmes pixels ; environ 20 % de moins)
      doc.addImage(data, opaque ? 'JPEG' : 'PNG', x0 + ox, y0 + oy, x1 - x0, y1 - y0, undefined, opaque ? 'FAST' : 'SLOW');
    }
    // vecteurs : cadres de la galerie (dans la couleur de leur trait), plomb du vitrail, traits de la constellation
    if (comp.frames) {
      const fc = hexRgb(comp.frameColor || FRAME_INK);
      doc.setDrawColor(fc[0], fc[1], fc[2]);
      doc.setLineWidth(comp.frameWidth || 0.3);
      comp.frames.forEach((f) => doc.rect(f.x + ox, f.y + oy, f.w, f.h, 'S'));
    }
    doc.setDrawColor(28, 27, 21);
    if (comp.lead) {
      doc.setLineWidth(comp.lead);
      doc.setLineJoin('round');
      comp.bg.forEach((L) => {
        if (!L.panel) return;
        const c = Math.cos(L.rot), sn = Math.sin(L.rot);
        const pts = (L.clip || [[-L.w / 2, -L.h / 2], [L.w / 2, -L.h / 2], [L.w / 2, L.h / 2], [-L.w / 2, L.h / 2]])
          .map(([x, y]) => [L.x + x * c - y * sn + ox, L.y + x * sn + y * c + oy]);
        const segs = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
        doc.lines(segs, pts[0][0], pts[0][1], [1, 1], 'S', true);
      });
    }
    if (comp.lines) {
      doc.setLineWidth(0.18);
      doc.setLineDashPattern([1.2, 0.8], 0);
      comp.lines.forEach(([x0, y0, x1, y1]) => doc.line(x0 + ox, y0 + oy, x1 + ox, y1 + oy));
      doc.setLineDashPattern([], 0);
    }
    if (sheet) {
      // la bordure blanche par-dessus, en mordant de 1 mm sur l'œuvre (voir l'export image)
      const bx = ox + EXPORT_BLEED_CM, by = oy + EXPORT_BLEED_CM;
      doc.setFillColor('#ffffff');
      doc.rect(0, 0, PW, by, 'F'); doc.rect(0, PH - by, PW, by, 'F'); doc.rect(0, 0, bx, PH, 'F'); doc.rect(PW - bx, 0, bx, PH, 'F');
    }
    return doc.output('blob');
  }

  // ---------- Mise en scène ----------

  // Les cartes de lumière des pièces n'ont pas toutes la même clarté ni la même teinte : celle de
  // l'entrée (mur vert sauge) assombrissait et verdissait l'œuvre et son cadre. Chaque carte est
  // ramenée à la même moyenne dans la zone où l'œuvre se pose (celle du salon : un blanc à peine
  // chaud) : l'œuvre et son cadre gardent leurs couleurs d'une pièce à l'autre, le soleil et les
  // ombres propres à chaque pièce restent.
  const LIGHT_REF = [214, 202, 191];
  function normLight(img) {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const id = x.getImageData(0, 0, c.width, c.height), d = id.data;
    const x0 = Math.round(c.width * 0.3), x1 = Math.round(c.width * 0.7), y0 = Math.round(c.height * 0.15), y1 = Math.round(c.height * 0.6);
    const m = [0, 0, 0];
    let n = 0;
    for (let y = y0; y < y1; y++) for (let xx = x0; xx < x1; xx++) { const i = (y * c.width + xx) * 4; m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; n++; }
    const g = m.map((v, k) => LIGHT_REF[k] / Math.max(1, v / Math.max(1, n)));
    for (let i = 0; i < d.length; i += 4) { d[i] = Math.min(255, d[i] * g[0]); d[i + 1] = Math.min(255, d[i + 1] * g[1]); d[i + 2] = Math.min(255, d[i + 2] * g[2]); }
    x.putImageData(id, 0, 0);
    return c;
  }
  // les images d'une pièce, chargées à la première vue
  function roomReady(id) {
    const S = SCENES[id];
    if (!sceneImgs[id]) {
      sceneImgs[id] = ['src', 'plant', 'light'].map((key) => {
        if (!S[key]) return null;
        const im = new Image();
        im.onload = () => { if (key === 'light') { try { im.norm = normLight(im); } catch (e) { console.warn('carte de lumière', e); } } scheduleScene(); };
        im.src = S[key];
        return im;
      });
    }
    return sceneImgs[id].every((im) => !im || (im.complete && im.naturalWidth > 0));
  }
  function scheduleScene() {
    clearTimeout(sceneTimer);
    sceneTimer = setTimeout(() => { drawRoomScene(); drawCartScene(); }, 300);
  }
  // Cadres proposés pour un tableau imprimé : la couleur est choisie d'après celles de l'œuvre
  const FRAME_KINDS = {
    'bois-clair': { name: tr('bois clair'), profile: 1.5, rgb: [212, 184, 146], grain: true },
    // (plus proposé : le cadre d'une œuvre déjà mise en scène ou commandée dans ce bois se dessine encore)
    'bois-fonce': { name: tr('bois foncé'), profile: 1.5, rgb: [96, 70, 50], grain: true, retired: true },
    'bois-noir': { name: tr('bois noir'), profile: 1.5, rgb: [38, 36, 34], grain: true, vein: (a) => `rgba(255, 255, 255, ${a * 0.5})` },
    'bois-blanc': { name: tr('bois blanc'), profile: 1.5, rgb: [253, 253, 252], grain: true, flat: true, vein: (a) => `rgba(150, 150, 145, ${a * 0.35})` },
    metal: { name: tr('aluminium'), profile: 0.9, rgb: [186, 188, 190], brushed: true },
  };
  // le cadre choisi par l'utilisateur ('auto' : assorti aux couleurs de l'œuvre)
  const sceneFrameChoice = () => { try { const v = localStorage.getItem('atelier.cadre'); return FRAME_KINDS[v] && !FRAME_KINDS[v].retired ? v : 'auto'; } catch (e) { return 'auto'; } };
  // Teinte générale de l'œuvre (rendue en vignette) : clarté et chaleur moyennes
  function artTone(comp) {
    const s = 48 / Math.max(comp.W, comp.H);
    const c = Extract.makeCanvas(Math.max(1, Math.round(comp.W * s)), Math.max(1, Math.round(comp.H * s)));
    const x = c.getContext('2d');
    Compose.renderBg(x, comp, s, false);
    Compose.renderItems(x, comp, s, false);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let L = 0, warm = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      L += (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      warm += (d[i] - d[i + 2]) / 255;
      n++;
    }
    return { light: L / n, warm: warm / n };
  }
  // Œuvre sombre : bois blanc (bois noir avec un passe-partout blanc) ; dominante froide (bleus,
  // verts) : aluminium ; œuvre claire ou pastel : bois noir, pour la tenir ; sinon bois clair, chaleureux
  function pickFrameKind(tone, mat) {
    if (tone.light < 0.36) return mat ? 'bois-noir' : 'bois-blanc';
    if (tone.warm < 0) return 'metal';
    if (tone.light > 0.62) return 'bois-noir';
    return 'bois-clair';
  }
  // Avec passe-partout : le plus petit cadre standard qui laisse au moins 4 cm de marge autour de
  // l'œuvre, des marges proches sur les côtés et en haut et en bas (une œuvre carrée garde un cadre
  // carré), sinon un cadre sur mesure (marge de 6 cm)
  const shade = (rgb, k) => `rgb(${rgb.map((v) => Math.round(clamp(v * k, 0, 255))).join(',')})`;
  // Baguette fine et plate, comme un cadre du commerce : quatre coupes d'onglet, teinte presque
  // unie (le haut et la gauche à peine plus clairs), veines discrètes, joints d'onglet à peine marqués
  function drawFrame(x, ox, oy, w, h, p, kind) {
    const F = FRAME_KINDS[kind];
    const sides = [
      { pts: [[ox, oy], [ox + w, oy], [ox + w - p, oy + p], [ox + p, oy + p]], k: 1.03, horiz: true },
      { pts: [[ox, oy], [ox + p, oy + p], [ox + p, oy + h - p], [ox, oy + h]], k: 1.0, horiz: false },
      { pts: [[ox + w, oy], [ox + w, oy + h], [ox + w - p, oy + h - p], [ox + w - p, oy + p]], k: 0.95, horiz: false },
      { pts: [[ox, oy + h], [ox + p, oy + h - p], [ox + w - p, oy + h - p], [ox + w, oy + h]], k: 0.92, horiz: true },
    ];
    const rnd = Compose.rng(7);
    sides.forEach((sd) => {
      x.save();
      x.beginPath();
      sd.pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
      x.closePath();
      x.clip();
      // les baguettes blanches restent blanches : leur modelé est réduit
      x.fillStyle = shade(F.rgb, F.flat ? 1 + (sd.k - 1) * 0.35 : sd.k);
      x.fillRect(ox, oy, w, h);
      if (F.grain || F.brushed) {
        // quelques veines (ou le brossé du métal), fines et peu contrastées, dans le sens de la baguette
        const len = sd.horiz ? w : h, across = p;
        for (let i = 0; i < (F.grain ? 5 : 10); i++) {
          const t = rnd() * across;
          const a = F.grain ? 0.025 + rnd() * 0.045 : 0.05 + rnd() * 0.08;
          x.strokeStyle = F.vein ? F.vein(a) : F.grain ? `rgba(70, 45, 20, ${a})` : `rgba(255, 255, 255, ${a})`;
          x.lineWidth = Math.max(0.5, across * (0.02 + rnd() * 0.04));
          x.beginPath();
          if (sd.horiz) {
            const y0 = sd.pts[0][1] + (sd.pts[0][1] < sd.pts[3][1] ? t : -t);
            x.moveTo(ox, y0); x.bezierCurveTo(ox + len * 0.3, y0 + (rnd() - 0.5) * across * 0.1, ox + len * 0.7, y0 + (rnd() - 0.5) * across * 0.1, ox + len, y0);
          } else {
            const x0 = sd.pts[0][0] + (sd.pts[0][0] < sd.pts[1][0] ? t : -t);
            x.moveTo(x0, oy); x.bezierCurveTo(x0 + (rnd() - 0.5) * across * 0.1, oy + len * 0.3, x0 + (rnd() - 0.5) * across * 0.1, oy + len * 0.7, x0, oy + len);
          }
          x.stroke();
        }
      }
      x.restore();
    });
    // joints d'onglet, à peine visibles
    x.strokeStyle = 'rgba(0, 0, 0, 0.10)'; x.lineWidth = 1;
    x.beginPath();
    x.moveTo(ox, oy); x.lineTo(ox + p, oy + p);
    x.moveTo(ox + w, oy); x.lineTo(ox + w - p, oy + p);
    x.moveTo(ox + w, oy + h); x.lineTo(ox + w - p, oy + h - p);
    x.moveTo(ox, oy + h); x.lineTo(ox + p, oy + h - p);
    x.stroke();
    // arête extérieure un peu éclairée, feuillure légèrement marquée
    x.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    x.strokeRect(ox + 0.5, oy + 0.5, w - 1, h - 1);
    x.strokeStyle = 'rgba(0, 0, 0, 0.18)';
    x.strokeRect(ox + p + 0.5, oy + p + 0.5, w - 2 * p - 1, h - 2 * p - 1);
  }
  // Dessine la mise en scène sur le canevas affiché, ou, pour le téléchargement, sur un canevas
  // donné à la largeur voulue (out = { canvas, width })
  function drawRoomScene(out) {
    const cv = out ? out.canvas : $('scene-canvas');
    const comp = state.comp;
    if (!cv || !comp || (!out && ($('sizes-section').hidden || !cv.clientWidth))) return false;
    const room = sceneRoom(), S = SCENES[room];
    if (!out) $('scene-room').querySelectorAll('button').forEach((b) => {
      const on = b.dataset.room === room;
      b.classList.toggle('on', on);
      b.classList.toggle('ink', on);
    });
    if (!roomReady(room)) return false;
    // impression : tableau encadré, ou affiche seule (papier) ; sans passe-partout, avec ou sans
    // bordure blanche
    const print = printMode(), paper = print && sceneFinish() === 'papier', framed = print && !paper;
    const fc = print ? formatCm() : null;
    const [Pw, Ph] = paper ? posterCm(fc) : [comp.W, comp.H];
    if (!out) {
      $('scene-finish-field').hidden = !print;
      $('scene-mat-field').hidden = !framed;
      $('scene-size-info').textContent = framed ? printSizeText(fc) : paper ? tr`Affiche de ${fmt(Pw)} × ${fmt(Ph)} cm, sans cadre.` : '';
      syncSceneFormat(); syncMatButtons(); syncFinishButtons();
    }
    // œuvre (W × H), ouverture du cadre (Fw × Fh : le cadre choisi dans Tailles, ou le plus petit des
    // quatre où une composition rouverte d'un ancien format tient) et encombrement total (Wo × Ho) ;
    // le passe-partout se voit dès que l'ouverture dépasse l'œuvre
    const [Fw, Fh] = paper ? [Pw, Ph] : !framed ? [comp.W, comp.H] : fc.frameW >= comp.W - 0.01 && fc.frameH >= comp.H - 0.01 ? [fc.frameW, fc.frameH] : frameAround(comp.W, comp.H);
    const mat = framed && (Fw > comp.W + 0.3 || Fh > comp.H + 0.3);
    const margin = (paper || (framed && !mat)) && printMargin() ? MARGIN_CM : 0;
    const choice = sceneFrameChoice();
    const auto = framed ? pickFrameKind(artTone(comp), mat) : null;
    const kind = framed ? (choice === 'auto' ? auto : choice) : null;
    if (!out) {
      $('scene-margin-field').hidden = !(paper || (framed && !mat)) || smallFrame();
      $('scene-frame-pick').hidden = !framed;
      $('scene-frame-pick').querySelectorAll('button').forEach((b) => {
        b.classList.toggle('on', b.dataset.frame === choice);
        b.classList.toggle('picked', choice === 'auto' && b.dataset.frame === auto);
      });
    }
    // affiche : l'œuvre aux proportions de la zone imprimée (dessins à leur taille, places ajustées,
    // comme à la commande), sans bande blanche de part et d'autre
    // (avec bordure blanche, de même : voir paintRoom)
    paintRoom(cv, out, room, { comp, framed, kind, mat, Fw, Fh, Pw, Ph, paper, margin });
    if (out) return true;
    return true;
  }
  // La pièce et l'œuvre accrochée, sur le canevas cv (out : le téléchargement). spec : { comp, framed,
  // kind (cadre), mat (passe-partout), Fw × Fh (ouverture du cadre), Pw × Ph (l'impression, l'œuvre
  // entière dedans ; par défaut, l'œuvre à sa taille), paper (impression sur papier, sans cadre) }
  function paintRoom(cv, out, room, spec) {
    const S = SCENES[room], [photo, plant, light] = sceneImgs[room];
    const { framed, kind, mat, Fw, Fh, paper } = spec;
    const Pw = spec.Pw || spec.comp.W, Ph = spec.Ph || spec.comp.H;
    // affiche, ou bordure blanche : l'œuvre aux proportions de la zone imprimée, comme à l'export —
    // la bordure est la même en haut, en bas et sur les côtés
    const comp = paper || spec.margin ? fitCopy(spec.comp, (Pw - 2 * (spec.margin || 0)) / (Ph - 2 * (spec.margin || 0))) : spec.comp;
    const f = framed ? FRAME_KINDS[kind].profile : 0;
    const Wo = Fw + 2 * f, Ho = Fh + 2 * f;
    // le téléchargement a un format fixe (2000 × 1500) : la photo s'y ajuste à une fraction de pixel près
    // spec.fill (le panier) : l'image prend la taille du canevas affiché, cadrée plus près du mur
    const k = S.pxPerCm, aspect = out ? out.aspect || out.canvas.width / out.canvas.height : spec.fill && cv.clientHeight ? cv.clientWidth / cv.clientHeight : S.aspect || S.w / S.h;
    // hauteur d'accrochage : centre à hauteur de regard (150 cm) pour une petite œuvre, un peu plus
    // bas (135 cm) pour une grande qui descend vers le meuble ; le bas reste au moins 20 cm au-dessus
    // du meuble, et au-dessus de la lampe ou du vase si l'œuvre s'étend jusqu'à eux.
    const ax = S.centerX;
    const half = (Wo / 2) * k;
    const bottom = S.obstacles.reduce((m, o) => (ax + half > o.x0 && ax - half < o.x1 ? Math.max(m, o.top + 10) : m), S.minBottom);
    const eye = Ho <= 60 ? 150 : Ho >= 100 ? 135 : 150 - ((Ho - 60) * 15) / 40;
    let mid = Math.max(eye, bottom + Ho / 2);
    if (mid + Ho / 2 > S.top - 6) mid = Math.max(bottom + Ho / 2, S.top - 6 - Ho / 2);
    // cadrage : l'œuvre, le buffet et un peu de sol ; plus large pour une grande œuvre
    const top = mid + Ho / 2 + 15;
    // (jamais plus large que la photo)
    const viewW = spec.fill
      ? Math.min(Math.max(2.2 * Wo, 150), Math.min(S.w, S.h * aspect) / k)
      : Math.min(Math.max(3 * Wo, 260), S.w / k);
    const sw = viewW * k, sh = sw / aspect;
    const ay = S.floorY - mid * k; // centre de l'œuvre, en pixels de la photo
    const sx = clamp(ax - sw / 2, 0, S.w - sw);
    const sy = clamp(Math.min(S.floorY + 20 * k - sh, S.floorY - top * k), 0, S.h - sh);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = out ? out.width : Math.round(cv.clientWidth * dpr), H = Math.round(W / aspect);
    // out.view : seule une zone { x, y, w, h } de la scène (W × H, aussi grande soit-elle) est peinte
    // sur un canevas de la taille de cette zone — la vue de près (openSceneZoom), nette à tout zoom
    const view = out && out.view;
    const cw = view ? view.w : W, ch = view ? view.h : H;
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const x = cv.getContext('2d');
    if (!x) throw new Error('canevas indisponible');
    x.setTransform(1, 0, 0, 1, view ? -view.x : 0, view ? -view.y : 0);
    x.imageSmoothingQuality = 'high';
    x.drawImage(photo, sx, sy, sw, sh, 0, 0, W, H);
    const q = W / sw; // pixels du canevas par pixel du salon
    const pc = k * q; // pixels du canevas par centimètre
    const ox = (ax - sx) * q - (Wo / 2) * pc, oy = (ay - sy) * q - (Ho / 2) * pc;
    cv._art = { x: ox / W, y: oy / H, w: (Wo * pc) / W, h: (Ho * pc) / H }; // (l'œuvre et son cadre, en fractions : voir openSceneZoom)
    // ombre portée sur le mur, la lumière vient de la fenêtre à gauche
    x.save();
    x.shadowColor = 'rgba(45, 32, 20, 0.38)';
    x.shadowBlur = (framed ? 1.2 : paper ? 0.6 : 2.6) * pc;
    x.shadowOffsetX = (framed ? 0.5 : paper ? 0.2 : 1.4) * pc;
    x.shadowOffsetY = (framed ? 0.9 : paper ? 0.4 : 2) * pc;
    x.fillStyle = '#000';
    x.fillRect(ox, oy, Wo * pc, Ho * pc);
    x.restore();
    const fx = ox + f * pc, fy = oy + f * pc; // ouverture du cadre
    const ix = fx + ((Fw - Pw) / 2) * pc, iy = fy + ((Fh - Ph) / 2) * pc; // l'impression
    if (framed && !mat) { x.fillStyle = '#fff'; x.fillRect(fx, fy, Fw * pc, Fh * pc); }
    if (mat) {
      // passe-partout blanc chaud, carton épais : l'ouverture est coupée en biseau à 45°, dont l'âme
      // blanche se voit tout autour. La lumière vient de la fenêtre, à gauche et en haut : les biseaux
      // du haut et de gauche (tournés vers le bas et vers la droite) sont dans l'ombre, ceux du bas et
      // de droite prennent la lumière ; l'arête de la coupe fait un trait fin sur le carton.
      const b = Math.max(2, 0.3 * pc), aw = Pw * pc, ah = Ph * pc;
      x.fillStyle = '#f4f1ea';
      x.fillRect(fx, fy, Fw * pc, Fh * pc);
      const X0 = ix - b, Y0 = iy - b, X1 = ix + aw + b, Y1 = iy + ah + b;
      const side = (pts, col) => { x.fillStyle = col; x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); x.fill(); };
      side([[X0, Y0], [X1, Y0], [ix + aw, iy], [ix, iy]], '#d6d2c7'); // haut : à l'ombre
      side([[X0, Y0], [ix, iy], [ix, iy + ah], [X0, Y1]], '#e5e1d7'); // gauche : demi-ombre
      side([[X1, Y0], [X1, Y1], [ix + aw, iy + ah], [ix + aw, iy]], '#fdfcf9'); // droite : éclairé
      side([[X0, Y1], [ix, iy + ah], [ix + aw, iy + ah], [X1, Y1]], '#ffffff'); // bas : en pleine lumière
      x.lineWidth = 1;
      x.strokeStyle = 'rgba(0, 0, 0, 0.14)'; // l'arête de la coupe, sur le carton
      x.strokeRect(X0 + 0.5, Y0 + 0.5, X1 - X0 - 1, Y1 - Y0 - 1);
      x.strokeStyle = 'rgba(0, 0, 0, 0.10)'; // le fond du biseau, où il rejoint l'œuvre
      x.strokeRect(ix - 0.5, iy - 0.5, aw + 1, ah + 1);
    }
    // l'impression : l'œuvre entière, centrée, avec une marge blanche si ses proportions diffèrent ;
    // bordure blanche : l'œuvre réduite d'un même facteur pour laisser spec.margin cm de blanc autour
    const m = spec.margin || 0;
    const a = Math.min((Pw - 2 * m) / comp.W, (Ph - 2 * m) / comp.H), ac = a * pc;
    if (Pw - comp.W * a > 0.05 || Ph - comp.H * a > 0.05) { x.fillStyle = '#fff'; x.fillRect(ix, iy, Pw * pc, Ph * pc); }
    cv._border = { x: (Pw - comp.W * a) / 2, y: (Ph - comp.H * a) / 2 }; // (le blanc autour de l'œuvre, en cm, de chaque côté)
    x.save();
    x.translate(ix + ((Pw - comp.W * a) / 2) * pc, iy + ((Ph - comp.H * a) / 2) * pc);
    x.beginPath(); x.rect(0, 0, comp.W * ac, comp.H * ac); x.clip();
    Compose.renderBg(x, comp, ac, false);
    Compose.renderItems(x, comp, ac, false);
    x.restore();
    if (framed) {
      if (mat) {
        // l'œuvre en retrait, sous l'épaisseur du carton : le passe-partout porte son ombre dessus, en
        // haut et à gauche (la lumière vient d'en haut à gauche), douce et un peu plus large en haut
        const g = x.createLinearGradient(ix, iy, ix, iy + 0.55 * pc);
        g.addColorStop(0, 'rgba(0, 0, 0, 0.26)'); g.addColorStop(0.4, 'rgba(0, 0, 0, 0.08)'); g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        x.fillStyle = g; x.fillRect(ix, iy, Pw * pc, 0.55 * pc);
        const gl = x.createLinearGradient(ix, iy, ix + 0.35 * pc, iy);
        gl.addColorStop(0, 'rgba(0, 0, 0, 0.16)'); gl.addColorStop(1, 'rgba(0, 0, 0, 0)');
        x.fillStyle = gl; x.fillRect(ix, iy, 0.35 * pc, Ph * pc);
      }
      // ombre légère de la baguette dans l'ouverture, en haut et à gauche ; pas de reflet
      const g = x.createLinearGradient(fx, fy, fx, fy + 0.6 * pc);
      g.addColorStop(0, 'rgba(0, 0, 0, 0.16)'); g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      x.fillStyle = g; x.fillRect(fx, fy, Fw * pc, 0.6 * pc);
      const gl = x.createLinearGradient(fx, fy, fx + 0.5 * pc, fy);
      gl.addColorStop(0, 'rgba(0, 0, 0, 0.10)'); gl.addColorStop(1, 'rgba(0, 0, 0, 0)');
      x.fillStyle = gl; x.fillRect(fx, fy, 0.5 * pc, Fh * pc);
      drawFrame(x, ox, oy, Wo * pc, Ho * pc, f * pc, kind);
    } else if (!paper) {
      // tranche de la toile : arête claire en haut à gauche, plus sombre en bas à droite
      x.strokeStyle = 'rgba(255, 255, 255, 0.35)'; x.lineWidth = Math.max(1, 0.15 * pc);
      x.beginPath(); x.moveTo(ix, iy + Ph * pc); x.lineTo(ix, iy); x.lineTo(ix + Pw * pc, iy); x.stroke();
      x.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      x.beginPath(); x.moveTo(ix + Pw * pc, iy); x.lineTo(ix + Pw * pc, iy + Ph * pc); x.lineTo(ix, iy + Ph * pc); x.stroke();
    }
    // la lumière de la pièce sur l'œuvre : soleil, ombres des feuilles, teinte chaude du mur
    if (light) {
      const lr = light.naturalWidth / S.w;
      x.save();
      x.beginPath(); x.rect(ox, oy, Wo * pc, Ho * pc); x.clip();
      x.globalCompositeOperation = 'multiply';
      x.globalAlpha = 0.75;
      x.drawImage(light.norm || light, sx * lr, sy * lr, sw * lr, sh * lr, 0, 0, W, H);
      x.restore();
    }
    // la plante, devant le mur, passe devant l'œuvre
    if (plant) x.drawImage(plant, (S.plantAt[0] - sx) * q, (S.plantAt[1] - sy) * q, plant.naturalWidth * q, plant.naturalHeight * q);
    return true;
  }
  // depuis la fenêtre de mise en scène (ordinateur), commander l'œuvre affichée
  // Télécharger la mise en scène en JPEG, en 2000 px de large (la pièce et le réglage affichés)
  $('scene-save').addEventListener('click', async () => {
    const idle = btnBusy($('scene-save'), tr('Préparation de l’image…'));
    try {
      const c = Extract.makeCanvas(2000, 1500);
      if (!drawRoomScene({ canvas: c, width: 2000 })) throw new Error('mise en scène indisponible');
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      if (!blob) throw new Error('toBlob');
      if (navigator.maxTouchPoints > 0 && !$('scene-modal').hidden) closeModal($('scene-modal'));
      if (await saveFile(blob, tr('mise-en-scene-atelier-gribouille.jpg'))) window.Atelier.track('Export', { type: 'mise-en-scene', qualite: 'jpeg' });
    } catch (e) {
      console.error(e);
      notice(tr('La mise en scène n’a pas pu être produite sur cet appareil.'));
    } finally { idle(); }
  });
  $('scene-order').addEventListener('click', () => { closeModal($('scene-modal')); orderNow(true); });
  $('scene-room').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem('atelier.piece', b.dataset.room); } catch (e) { /* ignoré */ }
    drawRoomScene();
  }));
  $('scene-frame-pick').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem('atelier.cadre', b.dataset.frame); } catch (e) { /* ignoré */ }
    drawRoomScene();
  }));
  document.querySelectorAll('#scene-mat button, #print-mat button').forEach((b) => b.addEventListener('click', () => setPrintMat(b.dataset.mat === '1')));
  $('scene-finish').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { setSceneFinish(b.dataset.finish); drawRoomScene(); }));
  $('scene-margin').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { setPrintMargin(b.dataset.margin === '1'); drawRoomScene(); syncExportMargin(); updateExportInfo(); }));
  if (window.ResizeObserver) new ResizeObserver(() => scheduleScene()).observe($('scene-canvas'));

  // La mise en scène vit dans la section Tailles sur téléphone ; sur ordinateur, dans une fenêtre
  // ouverte depuis la zone d'édition (bouton « Mettre en scène »), avec le choix de la taille
  function placeScene() {
    const mobile = mobileQuery.matches;
    (mobile ? $('scene-box') : $('scene-modal-body')).appendChild($('scene-body'));
    $('scene-box').hidden = !mobile;
    if (mobile && !$('scene-modal').hidden) closeModal($('scene-modal'));
  }
  placeScene();
  mobileQuery.addEventListener('change', placeScene);
  // « Commencer une nouvelle œuvre » : sur ordinateur, en tête de la colonne, au-dessus de Mes œuvres ;
  // sur téléphone, en tête de l'étape Importer (juste sous son titre)
  function placeNewWork() {
    const btn = $('new-work'), sec = $('import-section'), head = sec && sec.querySelector('h2'), saved = $('saved-section');
    if (!btn || !sec) return;
    if (mobileQuery.matches) { if (head && head.nextElementSibling !== btn) head.after(btn); }
    else if (saved && saved.previousElementSibling !== btn) saved.before(btn);
    // (« Reprendre une œuvre » : juste au-dessus, sur téléphone comme sur ordinateur)
    const resume = $('resume-saved');
    if (resume && btn.previousElementSibling !== resume) btn.before(resume);
  }
  placeNewWork();
  mobileQuery.addEventListener('change', placeNewWork);
  // le nuancier de la couleur du fond : sur ordinateur, juste sous « Nouvelles propositions » ;
  // sur téléphone, en bas de l'onglet Propositions
  function placeGround() {
    const field = document.querySelector('.ground-field'), gen = $('generate'), sec = $('compose-section');
    if (!field || !gen || !sec) return;
    // (sous « Nouvelles propositions » vient d'abord « Enregistrer cette œuvre », et son message)
    const anchor = $('freeze-status') || $('save-comp') || gen;
    if (mobileQuery.matches) { if (sec.lastElementChild !== field) sec.appendChild(field); }
    else if (anchor.nextElementSibling !== field) anchor.after(field);
  }
  placeGround();
  mobileQuery.addEventListener('change', placeGround);
  // Ordinateur et iPad : une œuvre sans dessin n'a pas d'étape Importer dans le menu — le type d'œuvre
  // se choisit au milieu, puis le premier import s'y fait ; l'étape revient avec les premiers dessins
  // (pour en ajouter), ou pour montrer un message (fichier illisible, œuvre en cours à reprendre)
  function syncImportStep() {
    const sec = $('import-section');
    if (!sec) return;
    sec.hidden = !mobileQuery.matches && !state.drawings.length && $('notice').hidden && $('draft-offer').hidden;
  }
  syncImportStep();
  mobileQuery.addEventListener('change', syncImportStep);
  if (window.MutationObserver) ['notice', 'draft-offer'].forEach((id) => new MutationObserver(syncImportStep).observe($(id), { attributes: true, attributeFilter: ['hidden'] }));
  // le choix de la taille, recopié de celui de la section Tailles
  function syncSceneFormat() {
    const f = $('format'), sf = $('scene-format');
    if (sf.dataset.src !== f.innerHTML) { sf.innerHTML = f.innerHTML; sf.dataset.src = f.innerHTML; }
    sf.value = f.value;
  }
  $('scene-format').addEventListener('change', () => {
    $('format').value = $('scene-format').value;
    $('format').dispatchEvent(new Event('change', { bubbles: true }));
  });
  function openSceneModal() {
    if (!state.comp) return;
    // téléphone : la mise en scène vit dans l'onglet Tailles (tiroir déplié en grand), on y va, en haut
    // de l'onglet : le cadre, le passe-partout et l'orientation, puis la mise en scène dessous
    if (mobileQuery.matches) {
      setStageFull(false);
      selectTab('sizes-section');
      const panel = document.querySelector('.panel');
      if (panel) requestAnimationFrame(() => { panel.scrollTop = 0; });
      return;
    }
    syncSceneFormat();
    openModal($('scene-modal'));
    requestAnimationFrame(() => drawRoomScene());
  }
  /*
   * Téléphone : la mise en scène en plein écran, pour voir l'œuvre de près. Elle s'ouvre cadrée sur
   * l'œuvre ; on pince pour zoomer, on glisse pour se déplacer, deux touchers rapprochent (ou reviennent
   * à l'œuvre entière). Pendant le geste, une image de la scène entière (≈ 2000 px) suit le doigt ;
   * dès qu'il s'arrête, la partie visible est repeinte à la résolution exacte de l'écran (paintRoom
   * avec out.view) : l'œuvre reste nette à tout zoom, sans jamais tenir une image géante en mémoire.
   * z : largeur de la scène = z × largeur de l'écran ; tx, ty : position de son coin, en px CSS.
   */
  const sceneZoom = { z: 1, tx: 0, ty: 0, z0: 1, zMax: 6, aspect: 4 / 3, art: null, preview: null, sharp: null, pts: new Map(), pinch: null, tap: null, moved: false, touched: false };
  const zoomBox = () => { const el = $('scene-zoom'); return { vw: el.clientWidth, vh: el.clientHeight, dpr: Math.min(window.devicePixelRatio || 1, 3) }; };
  function sceneZoomClamp() {
    const Z = sceneZoom, { vw, vh } = zoomBox();
    const w = vw * Z.z, h = w / Z.aspect;
    // l'image ne quitte pas l'écran : centrée tant qu'elle est plus petite, bord à bord sinon
    Z.tx = w <= vw ? (vw - w) / 2 : Math.min(0, Math.max(vw - w, Z.tx));
    Z.ty = h <= vh ? (vh - h) / 2 : Math.min(0, Math.max(vh - h, Z.ty));
  }
  // dessin rapide (pendant le geste) : l'image d'ensemble, puis la dernière vue nette, déplacées et agrandies
  function sceneZoomPaint() {
    const Z = sceneZoom, cv = $('scene-zoom-canvas'), { vw, vh, dpr } = zoomBox();
    const W = Math.round(vw * dpr), H = Math.round(vh * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const x = cv.getContext('2d');
    if (!x) return;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = '#15110e'; x.fillRect(0, 0, W, H);
    x.imageSmoothingQuality = 'high';
    const sw = vw * Z.z * dpr, sh = sw / Z.aspect;
    if (Z.preview) x.drawImage(Z.preview, Z.tx * dpr, Z.ty * dpr, sw, sh);
    const S = Z.sharp;
    if (S) {
      // (la vue nette garde sa place dans la scène : même zoom → même endroit, sinon agrandie)
      const k = Z.z / S.z;
      x.drawImage(S.canvas, (Z.tx + (0 - S.tx) * k) * dpr, (Z.ty + (0 - S.ty) * k) * dpr, S.canvas.width * k * (S.dpr ? dpr / S.dpr : 1), S.canvas.height * k * (S.dpr ? dpr / S.dpr : 1));
    }
  }
  // dessin net de la zone visible, un instant après le dernier mouvement
  function sceneZoomSharpSoon(delay) {
    const Z = sceneZoom;
    clearTimeout(Z.sharpTimer);
    Z.sharpTimer = setTimeout(() => {
      const el = $('scene-zoom');
      if (el.hidden || Z.pts.size) return;
      const { vw, vh, dpr } = zoomBox();
      const c = (Z.sharp && Z.sharp.canvas) || document.createElement('canvas');
      try {
        const ok = Z.draw({ canvas: c, width: Math.round(vw * Z.z * dpr), aspect: Z.aspect, view: { x: Math.round(-Z.tx * dpr), y: Math.round(-Z.ty * dpr), w: Math.round(vw * dpr), h: Math.round(vh * dpr) } });
        if (!ok) return;
      } catch (e) { console.error(e); return; }
      Z.sharp = { canvas: c, z: Z.z, tx: Math.round(-Z.tx * dpr) / -dpr, ty: Math.round(-Z.ty * dpr) / -dpr, dpr };
      sceneZoomPaint();
      // la haute définition, un moment après l'arrêt du geste (pas entre deux touchers)
      clearTimeout(Z.hdTimer);
      Z.hdTimer = setTimeout(sceneZoomHD, 600);
    }, delay == null ? 140 : delay);
  }
  // De très près, les dessins à leur définition de travail s'adoucissent : ceux qui sont à l'écran sont
  // relus depuis leur fichier d'origine en haute définition (comme pour l'export, hydrateHD), à la
  // finesse que demande ce zoom, puis la vue est repeinte avec. Rendu à la fermeture (releaseHD).
  function sceneZoomHD() {
    const Z = sceneZoom, comp = Z.comp || state.comp, el = $('scene-zoom');
    if (!comp || Z.hdBusy || el.hidden || !Z.art || Z.z < Z.z0 * 1.8 || Z.pts.size) return;
    const { vw, vh, dpr } = zoomBox(), a = Z.art;
    // pixels de l'écran par centimètre de l'œuvre (un peu surestimé : le cadre et le passe-partout
    // entourent l'œuvre), plafonné à ≈ 250 dpi
    const s = Math.min(100, (a.w * vw * Z.z * dpr) / comp.W);
    // la partie de l'œuvre à l'écran (en cm), avec une petite marge (le cadre et le passe-partout l'entourent)
    const W = vw * Z.z, H = W / Z.aspect;
    const fx0 = (-Z.tx / W - a.x) / a.w, fx1 = ((vw - Z.tx) / W - a.x) / a.w;
    const fy0 = (-Z.ty / H - a.y) / a.h, fy1 = ((vh - Z.ty) / H - a.y) / a.h;
    const X0 = (fx0 - 0.08) * comp.W, X1 = (fx1 + 0.08) * comp.W, Y0 = (fy0 - 0.08) * comp.H, Y1 = (fy1 + 0.08) * comp.H;
    const seen = (L) => { const r = Math.max(L.w, L.h) / 2; return L.x + r > X0 && L.x - r < X1 && L.y + r > Y0 && L.y - r < Y1; };
    // (déjà relu pour un zoom au moins aussi fort : le fichier n'a rien de plus à donner)
    const tried = (o) => o.hdTried && o.hdTried >= s * 0.9;
    const items = comp.items.filter((L) => L.piece && L.piece.canvas && seen(L) && !tried(L.piece));
    const bg = comp.bg.filter((L) => !L.paper && L.src && L.sw && seen(L) && !tried(L.src));
    const sub = { items, bg };
    if (!hdNeeds(sub, s).size) { items.forEach((L) => { L.piece.hdTried = s; }); bg.forEach((L) => { L.src.hdTried = s; }); return; }
    Z.hdBusy = true;
    Z.hdStop = false;
    const busy = $('scene-zoom-busy');
    busy.hidden = false;
    hydrateHD(sub, s, { stop: () => Z.hdStop || el.hidden }).then((done) => {
      // (seuls les dessins traités sont notés : un geste a pu arrêter la relecture avant les autres)
      items.forEach((L) => { if (done.has(L.piece.drawing)) L.piece.hdTried = s; });
      bg.forEach((L) => { if (done.has(pageDrawing(L))) L.src.hdTried = s; });
    }).catch((e) => console.warn('haute définition', e)).finally(() => {
      Z.hdBusy = false;
      busy.hidden = true;
      state.bgCache = null;
      if (el.hidden) { releaseHD(); return; }
      sceneZoomSharpSoon(0);
    });
  }

  function sceneZoomApply(sharpNow) {
    sceneZoomClamp();
    cancelAnimationFrame(sceneZoom.raf);
    sceneZoom.raf = requestAnimationFrame(sceneZoomPaint);
    sceneZoomSharpSoon(sharpNow ? 0 : null);
  }
  function sceneZoomAt(z, cx, cy) {
    const Z = sceneZoom;
    const nz = Math.max(1, Math.min(Z.zMax, z));
    Z.tx = cx - ((cx - Z.tx) * nz) / Z.z;
    Z.ty = cy - ((cy - Z.ty) * nz) / Z.z;
    Z.z = nz;
    sceneZoomApply();
  }
  // l'œuvre (avec son cadre) au centre, sur presque toute la largeur ou la hauteur de l'écran
  function sceneZoomOnArt() {
    const Z = sceneZoom, { vw, vh } = zoomBox(), a = Z.art;
    if (!a) { Z.z = 1; Z.tx = 0; Z.ty = 0; sceneZoomApply(true); return; }
    Z.z = Math.max(1, Math.min(0.88 / a.w, (0.78 * vh * Z.aspect) / (a.h * vw)));
    Z.z0 = Z.z;
    // zoom maximal : l'œuvre jusqu'à environ cinq fois la largeur de l'écran
    Z.zMax = Math.max(Z.z0 * 2, 5 / a.w);
    Z.tx = vw / 2 - (a.x + a.w / 2) * vw * Z.z;
    Z.ty = vh / 2 - (a.y + a.h / 2) * (vw / Z.aspect) * Z.z;
    sceneZoomApply(true);
  }
  // la vue de près de la mise en scène (src : 'cart', celle de la fenêtre « Ajouter au panier », avec les
  // options choisies — format, cadre, passe-partout, bordure ; sinon celle de l'étape Mise en scène)
  function openSceneZoom(src) {
    const cart = src === 'cart';
    const small = cart ? $('cart-scene') : $('scene-canvas');
    const spec = cart ? cartSceneSpec() : null;
    if (!(cart ? spec && spec.comp : state.comp) || !small.width || !small._art) return;
    const el = $('scene-zoom'), Z = sceneZoom;
    Z.draw = cart ? (out) => { const room = sceneRoom(); if (!roomReady(room)) return false; paintRoom(out.canvas, out, room, spec); return true; } : drawRoomScene;
    Z.comp = cart ? spec.comp : null;
    Z.small = small;
    Z.opener = cart ? $('cart-zoom-open') : $('scene-zoom-open');
    el.hidden = false;
    document.body.classList.add('scene-zoom-on');
    Z.aspect = small.width / small.height;
    Z.art = small._art;
    Z.sharp = null;
    Z.touched = false;
    // l'image d'ensemble, pour suivre les gestes (la petite de la scène si l'appareil manque de mémoire)
    Z.preview = small;
    try {
      const c = document.createElement('canvas');
      const pw = Math.max(small.width, Math.min(2048, Math.round(zoomBox().vw * zoomBox().dpr * 2)));
      c.width = pw; c.height = Math.round(pw / Z.aspect);
      if (Z.draw({ canvas: c, width: pw, aspect: Z.aspect })) { Z.preview = c; if (c._art) Z.art = c._art; }
    } catch (e) { console.error(e); }
    sceneZoomOnArt();
    $('scene-zoom-close').focus({ preventScroll: true });
    const hint = el.querySelector('.scene-zoom-hint');
    // (souris ou pavé tactile : la molette et le glisser ; écran tactile : les doigts)
    hint.textContent = window.matchMedia('(pointer: fine)').matches ? tr('Molette pour zoomer · glissez pour déplacer · double-clic pour rapprocher') : tr('Pincez pour zoomer · touchez deux fois pour rapprocher');
    hint.classList.remove('gone');
    clearTimeout(Z.hintTimer);
    Z.hintTimer = setTimeout(() => hint.classList.add('gone'), 3500);
  }
  function closeSceneZoom() {
    const el = $('scene-zoom'), Z = sceneZoom;
    if (el.hidden) return;
    el.hidden = true;
    clearTimeout(Z.sharpTimer);
    clearTimeout(Z.hdTimer);
    cancelAnimationFrame(Z.raf);
    Z.pts.clear(); Z.pinch = null;
    // (mémoire du téléphone rendue)
    if (Z.preview && Z.preview !== Z.small) Z.preview.width = Z.preview.height = 0;
    if (Z.sharp) Z.sharp.canvas.width = Z.sharp.canvas.height = 0;
    Z.preview = null; Z.sharp = null;
    const cv = $('scene-zoom-canvas'); cv.width = cv.height = 0;
    // (les dessins relus en haute définition pour la vue de près : leur mémoire est rendue, sauf
    // pendant une relecture, qui s'en charge en finissant)
    if (!Z.hdBusy) { releaseHD(); state.bgCache = null; }
    document.body.classList.remove('scene-zoom-on');
    Z.comp = null;
    if (Z.opener) Z.opener.focus({ preventScroll: true });
  }
  $('scene-zoom-open').addEventListener('click', () => openSceneZoom());
  $('cart-zoom-open').addEventListener('click', () => openSceneZoom('cart'));
  $('scene-canvas').addEventListener('click', () => { if (mobileQuery.matches) openSceneZoom(); });
  $('cart-scene').addEventListener('click', () => { if (mobileQuery.matches) openSceneZoom('cart'); });
  $('scene-zoom-close').addEventListener('click', closeSceneZoom);
  // Enregistrer l'image telle qu'affichée : la zone visible de la mise en scène, rendue nette, au double
  // de la finesse de l'écran (4096 px au plus), en JPEG ; sur téléphone, une fenêtre propose
  // « Enregistrer dans Photos » (voir saveFile)
  async function saveSceneZoomView() {
    const Z = sceneZoom, btn = $('scene-zoom-save');
    if ($('scene-zoom').hidden || !(Z.comp || state.comp) || btn.disabled) return;
    btn.disabled = true;
    const busy = $('scene-zoom-busy'), busyText = busy.textContent;
    busy.textContent = tr('Préparation de l’image…');
    busy.hidden = false;
    await tick();
    const c = document.createElement('canvas');
    try {
      const { vw, vh, dpr } = zoomBox();
      const k = Math.min(dpr * 2, 4096 / Math.max(vw, vh));
      const ok = Z.draw({ canvas: c, width: Math.round(vw * Z.z * k), aspect: Z.aspect, view: { x: Math.round(-Z.tx * k), y: Math.round(-Z.ty * k), w: Math.round(vw * k), h: Math.round(vh * k) } });
      if (!ok) throw new Error('rendu');
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
      if (!blob) throw new Error('toBlob');
      await saveFile(blob, exportFileName('jpg', 'mise-en-scene'));
    } catch (e) {
      console.error(e);
      notice(tr('L’image n’a pas pu être préparée sur cet appareil.'));
    } finally {
      c.width = c.height = 0;
      busy.textContent = busyText;
      busy.hidden = !Z.hdBusy;
      btn.disabled = false;
    }
  }
  $('scene-zoom-save').addEventListener('click', saveSceneZoomView);
  // (Échap ne ferme que la vue de près : la fenêtre en dessous reste ouverte)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('scene-zoom').hidden) { e.stopImmediatePropagation(); closeSceneZoom(); } });
  (() => {
    const el = $('scene-zoom'), Z = sceneZoom;
    const pos = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      el.querySelector('.scene-zoom-hint').classList.add('gone'); // (le premier geste suffit)
      Z.touched = true;
      // un geste : la haute définition attend (celle en cours s'arrête après le dessin relu)
      clearTimeout(Z.hdTimer);
      if (Z.hdBusy) Z.hdStop = true;
      clearTimeout(Z.sharpTimer);
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* pointeur déjà relâché */ }
      Z.pts.set(e.pointerId, pos(e));
      if (Z.pts.size === 1) { Z.moved = false; Z.start = pos(e); }
      if (Z.pts.size === 2) {
        const [a, b] = [...Z.pts.values()];
        Z.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
        Z.moved = true;
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!Z.pts.has(e.pointerId)) return;
      const prev = Z.pts.get(e.pointerId), p = pos(e);
      Z.pts.set(e.pointerId, p);
      if (Z.pinch && Z.pts.size >= 2) {
        const [a, b] = [...Z.pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        Z.tx += mx - Z.pinch.mx; Z.ty += my - Z.pinch.my;
        sceneZoomAt(Z.z * (d / Math.max(1, Z.pinch.d)), mx, my);
        Z.pinch = { d, mx, my };
      } else if (Z.pts.size === 1) {
        if (Math.hypot(p.x - Z.start.x, p.y - Z.start.y) > 8) Z.moved = true;
        Z.tx += p.x - prev.x; Z.ty += p.y - prev.y;
        sceneZoomApply();
      }
    });
    const up = (e) => {
      if (!Z.pts.has(e.pointerId)) return;
      const p = Z.pts.get(e.pointerId);
      Z.pts.delete(e.pointerId);
      if (Z.pts.size < 2) Z.pinch = null;
      if (!Z.pts.size) sceneZoomSharpSoon();
      if (e.type !== 'pointerup' || Z.pts.size || Z.moved) return;
      // deux touchers rapprochés : on s'approche là où l'on a touché, ou l'on revient à l'œuvre entière
      // (l'heure du toucher lui-même, pas celle où il est traité : la page a pu être occupée entre-temps)
      const now = e.timeStamp || Date.now();
      if (Z.tap && now - Z.tap.t < 320 && Math.hypot(p.x - Z.tap.x, p.y - Z.tap.y) < 30) {
        Z.tap = null;
        if (Z.z > Z.z0 * 1.4) sceneZoomOnArt(); else sceneZoomAt(Math.min(Z.zMax, Z.z0 * 2.5), p.x, p.y);
      } else Z.tap = { t: now, x: p.x, y: p.y };
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    // (souris, pavé tactile : la molette zoome)
    el.addEventListener('wheel', (e) => { e.preventDefault(); Z.touched = true; const p = pos(e); sceneZoomAt(Z.z * Math.exp(-e.deltaY * 0.002), p.x, p.y); }, { passive: false });
    window.addEventListener('resize', () => { if (!el.hidden) { Z.sharp = null; sceneZoomOnArt(); } });
  })();
  $('scene-open').addEventListener('click', openSceneModal);
  $('scene-open-side').addEventListener('click', openSceneModal);
  (() => {
    const el = $('scene-modal');
    el.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => closeModal(el)));
    el.addEventListener('click', (e) => { if (e.target === el) closeModal(el); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden) closeModal(el); });
  })();

  // ---------- Branchements ----------

  const drop = $('drop');
  // Les dessins apportés par l'utilisateur remplacent les dessins d'exemple : on ne mélange pas les deux.
  // Importer ses dessins (fichiers, glisser-déposer, photo depuis l'atelier) est libre, avec ou sans
  // compte ; enregistrer l'œuvre, exporter et ajouter au panier demandent d'être connecté (requireAccount)
  function importUserFiles(files) {
    if (!files.length) return;
    if ($('import-pick') && !$('import-pick').hidden) closeModal($('import-pick')); // (des fichiers déposés pendant le choix d'ajout)
    // (l'exemple ouvert ne reçoit pas d'autres dessins : « Commencer une nouvelle œuvre » d'abord)
    if (onlySamples()) { notice(tr('Pour importer vos dessins, commencez une nouvelle œuvre : l’exemple sert seulement à découvrir l’atelier.')); return; }
    // (aucun type d'œuvre choisi : le tableau imprimé, les originaux n'étant pas encore proposés)
    if (!MODES.includes(state.mode)) setMode('impression');
    importFiles(files);
  }
  $('file').addEventListener('change', (e) => {
    const files = Array.from(e.target.files);
    e.target.value = '';
    importUserFiles(files);
  });
  // prise de photo dans l'atelier (appareil photo du téléphone, webcam) : les photos gardées sont
  // importées comme des fichiers
  // écran tactile (téléphone, iPad, même en paysage, où l'atelier a sa mise en page d'ordinateur) : la
  // prise de photo est proposée ; un ordinateur sans écran tactile n'a pas le bouton (voir style.css)
  document.documentElement.classList.toggle('touch', navigator.maxTouchPoints > 0);
  if (window.Camera && Camera.supported()) {
    $('camera-open').hidden = false;
    $('empty-camera').hidden = false;
    const startCamera = () => Camera.open({ onDone: (files) => { if (files.length) { pickedFiles(); importUserFiles(files); } else backToCards(); }, onError: (msg) => notice(msg) });
    // avant l'appareil photo, un conseil (fond clair et uni, bonne lumière) ; « Ne plus afficher » le retient
    const TIP_KEY = 'atelier.conseil-photo-vu';
    const cameraTip = () => {
      const m = $('camera-advice');
      if (!m || lsGet(TIP_KEY) === '1') { startCamera(); return; }
      $('camera-advice-go').onclick = () => { if ($('camera-advice-skip').checked) lsSet(TIP_KEY, '1'); closeModal(m); startCamera(); };
      openModal(m);
    };
    const openCamera = cameraTip; // (sans compte : la photo est libre, comme l'import de fichiers)
    $('camera-open').addEventListener('click', openCamera);
    $('empty-camera').addEventListener('click', openCamera);
    // « Prendre une photo » du choix d'ajout (téléphone) : l'appareil photo de l'atelier, jamais celui d'iOS
    $('pick-camera').hidden = false;
    $('pick-camera').addEventListener('click', (e) => { closeModal($('import-pick')); backToCards(); openCamera(e); });
  }
  ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => {
    importUserFiles(Array.from(e.dataTransfer.files));
  });
  // les vignettes et les images de l'atelier ne se glissent pas : une vignette déposée sur l'œuvre
  // était réimportée comme un nouveau dessin
  document.addEventListener('dragstart', (e) => {
    const t = e.target;
    if (t instanceof Element && (t.tagName === 'IMG' || t.closest('.thumb, .thumb-wrap'))) e.preventDefault();
  });
  // on accepte aussi un dépôt n'importe où sur la page
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    if (drop.contains(e.target)) return;
    e.preventDefault();
    importUserFiles(Array.from(e.dataTransfer.files));
  });

  $('ground-open').addEventListener('click', (e) => { e.stopPropagation(); setGroundPop($('ground-pop').hidden); });
  document.addEventListener('pointerdown', (e) => { const pop = $('ground-pop'); if (!pop.hidden && !pop.contains(e.target) && e.target !== $('ground-open') && !$('ground-open').contains(e.target)) setGroundPop(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('ground-pop').hidden) setGroundPop(false); });
  $('generate').onclick = () => { state.seed = (Math.random() * 1e9) | 0; state.sceneLayout = null; state.pinned = null; regenerate(); if (state.proposals[state.active].style.id === 'scene') analyseForScene(); };
  // téléphone : le bouton rond dans l'angle de l'œuvre fait la même chose
  if ($('stage-generate')) $('stage-generate').onclick = () => $('generate').click();
  // la note écrite à la main et sa flèche disparaissent au premier clic sur « Nouvelles propositions »
  // (le bouton rond ou celui du panneau), le temps de la visite : elles reviennent à chaque
  // actualisation de la page ou nouvelle ouverture de l'atelier
  lsSet('atelier.gen-hint', null); // (une version précédente la masquait pour de bon)
  $('generate').addEventListener('click', () => {
    genHintSeen = true;
    if ($('gen-hint')) $('gen-hint').hidden = true;
  });
  $('density').addEventListener('change', () => { state.pinned = null; regenerate(); });
  // le cadre (Impression) garde l'œuvre telle quelle à la nouvelle taille ; la toile (Toile) recompose
  $('format').addEventListener('change', () => keepPrintComp(() => { state.formatManual = true; }, 'fit'));
  $('fmt').addEventListener('change', updateExportInfo);
  // l'orientation se règle dans la section Tailles et, sur ordinateur, dans la fenêtre de mise en scène
  // (les mêmes boutons dans la zone d'édition, à côté du zoom : #zoom-orient)
  document.querySelectorAll('#canvas-orient button, #scene-orient button').forEach((b) => b.addEventListener('click', () => { if (b.dataset.orient === canvasOrient()) return; keepPrintComp(() => setCanvasOrient(b.dataset.orient), 'turn'); }));
  // Pivoter (zone d'édition, à côté du zoom) : un quart de tour de toute l'œuvre vers la gauche à
  // chaque appui (quatre appuis la ramènent telle quelle) ; l'orientation de la toile suit (Tailles,
  // mise en scène)
  $('zoom-rotate').addEventListener('click', () => keepPrintComp(() => setCanvasOrient(canvasOrient() === 'port' ? 'land' : 'port'), 'turn', false));
  try { localStorage.removeItem('atelier.canvasOrient'); } catch (e) { /* ignoré */ } // l'orientation n'est plus mémorisée d'une œuvre à l'autre
  setCanvasOrient('port');
  document.querySelectorAll('#mode-pick button').forEach((b) => b.addEventListener('click', () => {
    setMode(b.dataset.mode); state.formatManual = false;
    emptyChoice(true);
    // la carte choisie, le choix d'ajout s'ouvre tout de suite (téléphone, tablette et ordinateur)
    if ($('import-pick')) openModal($('import-pick'));
  }));
  $('empty-change').addEventListener('click', () => emptyChoice(false));
  $('empty-drop').addEventListener('click', () => openPicker($('file')));
  // Importer : Photothèque et Fichiers (Prendre une photo : camera-open, plus haut)
  $('import-photos').addEventListener('click', () => openPicker($('file')));
  // (Fichiers : les PDF seuls sur écran tactile — avec des images acceptées, iOS afficherait son menu
  // Photothèque / Prendre une photo / Choisir les fichiers au lieu d'ouvrir Fichiers ; tout sur ordinateur, voir plus bas)
  $('import-files').addEventListener('click', () => openPicker(navigator.maxTouchPoints > 0 ? $('file-docs') : $('file')));
  // téléphone : « Ajouter des dessins » ouvre le choix — Photothèque (le sélecteur du téléphone),
  // Prendre une photo (l'appareil photo de l'atelier, voir plus haut), Fichiers (les PDF, dans Fichiers)
  (() => {
    const el = $('import-pick');
    if (!el) return;
    $('empty-add').addEventListener('click', () => openModal(el));
    // (le même choix depuis l'onglet Dessins, une œuvre commencée : les dessins s'ajoutent aux autres)
    $('drawings-add').addEventListener('click', () => openModal(el));
    // fermé sans rien choisir (croix, fond, Échap) : retour aux deux cartes du choix d'atelier
    const dismiss = () => { closeModal(el); if (!state.drawings.length && !$('empty').hidden) emptyChoice(false); };
    el.querySelectorAll('[data-close]').forEach((b) => (b.onclick = dismiss));
    el.addEventListener('click', (e) => { if (e.target === el) dismiss(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !el.hidden) dismiss(); });
    $('pick-photos').onclick = () => { closeModal(el); pickOpen($('file')); };
    $('pick-files').onclick = () => { closeModal(el); pickOpen($('file-docs')); };
    $('file-docs').addEventListener('change', (e) => { const files = Array.from(e.target.files); e.target.value = ''; importUserFiles(files); });
  })();
  // « Importer une meilleure version » (fiche d'un dessin), sur écran tactile : la même fenêtre que
  // « Ajouter des dessins », en mode « remplacer » — Prendre une photo (l'appareil photo de l'atelier),
  // Photothèque, Fichiers ; le fichier choisi remplace le dessin, à la même place sur l'œuvre
  (() => {
    const el = $('import-pick');
    if (!el) return;
    const title = $('import-pick-title'), note = el.querySelector('.resume-note');
    let saved = null;
    const setReplace = (on) => {
      if (on && !saved) saved = { title: title.textContent, note: note.textContent };
      if (!on && saved) { title.textContent = saved.title; note.textContent = saved.note; saved = null; }
      if (on) { title.textContent = tr('Remplacer le dessin'); note.textContent = tr('Le nouveau fichier remplace ce dessin, à la même place sur l’œuvre.'); }
      el.dataset.mode = on ? 'replace' : '';
    };
    // (fermée, la fenêtre redevient celle d'« Ajouter des dessins »)
    new MutationObserver(() => { if (el.hidden && el.dataset.mode === 'replace') setReplace(false); }).observe(el, { attributes: true, attributeFilter: ['hidden'] });
    openReplacePick = () => { setReplace(true); openModal(el); };
    // (avant les boutons eux-mêmes : en mode « remplacer », leur action d'ajout ne part pas)
    el.addEventListener('click', (e) => {
      if (el.dataset.mode !== 'replace') return;
      const b = e.target.closest('#pick-photos, #pick-camera, #pick-files');
      if (!b) return;
      e.stopPropagation(); e.preventDefault();
      const d = replaceTarget;
      closeModal(el);
      if (!d) return;
      if (b.id === 'pick-camera') {
        Camera.open({ onDone: (files) => { if (files.length) replaceDrawing(d, files[0]); }, onError: (msg) => notice(msg) });
        return;
      }
      const input = $(b.id === 'pick-files' ? 'replace-docs' : 'replace-photos');
      input.value = '';
      input.click();
    }, true);
  })();
  /*
   * Les choix d'ajout selon l'appareil (dans la fenêtre « Ajouter des dessins » et dans l'étape Importer) :
   * - écran tactile (téléphone, iPad) avec appareil photo : « Prendre une photo » en premier, mis en
   *   avant, puis Photothèque et Fichiers ;
   * - ordinateur sans écran tactile : pas de Photothèque (elle n'y est que le sélecteur de fichiers) ;
   *   « Fichiers », mis en avant, ouvre les photos, les scans et les PDF.
   */
  (() => {
    const pairs = [['drop', 'camera-open', 'import-photos', 'import-files'], ['import-pick', 'pick-camera', 'pick-photos', 'pick-files']];
    if (!(navigator.maxTouchPoints > 0)) {
      pairs.forEach(([, , photos, files]) => {
        $(photos).hidden = true;
        $(files).classList.add('btn-primary');
      });
      $('pick-files').onclick = () => { closeModal($('import-pick')); pickOpen($('file')); };
      document.querySelectorAll('#drop .hint, #import-pick .resume-note').forEach((p) => { p.textContent = tr('Photos, scans ou PDF de plusieurs pages ; vous pouvez aussi les glisser ici.'); });
      return;
    }
    if (!(window.Camera && Camera.supported())) return;
    pairs.forEach(([, camera, photos]) => {
      const cam = $(camera), ph = $(photos);
      ph.parentNode.insertBefore(cam, ph);
      cam.classList.add('btn-primary');
      ph.classList.remove('btn-primary');
    });
  })();
  initMode();
  $('export-margin').querySelectorAll('[data-margin]').forEach((b) => b.addEventListener('click', () => { setPrintMargin(b.dataset.margin === '1'); updateExportInfo(); }));
  $('export').onclick = requireAccount(tr('télécharger votre œuvre'), exportImage);
  // L'étape « Exporter » (téléchargements, format, guide de découpe, ajout au panier) : réservée à l'équipe
  // (administrateur et rôle « tableau ») ; les clients commandent par « Commander », qui ouvre le choix de
  // l'article. (Sans comptes — atelier hors ligne, essais — elle reste visible ; exportForAll : les tests.)
  function syncTeamTools() {
    const A = window.Account, cfg = window.ATELIER_CONFIG || {};
    // (sans comptes configurés, l'atelier seul, en local : tout est ouvert ; comptes configurés mais non chargés
    // — bibliothèque bloquée par une extension — : l'export reste fermé)
    const accounts = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
    const team = !accounts || cfg.exportForAll === true || !!(A && A.enabled && A.canDashboard && A.canDashboard());
    document.body.classList.toggle('no-export', !team);
    // (l'équipe exporte aussi depuis le panneau du compte : « Outils de l'équipe », seul chemin sur téléphone)
    const staff = !!(A && A.enabled && A.canDashboard && A.canDashboard());
    if ($('acc-team')) $('acc-team').hidden = !staff;
  }
  // les outils de l'équipe dans le panneau du compte, pour l'œuvre ouverte : exporter (le format est demandé
  // à chaque fois, comme à l'étape Exporter, mêmes réglages) et le guide de découpe. Le panneau reste ouvert
  // pendant la création, avec son avancement ; il ne se ferme que pour laisser voir le fichier prêt (sur
  // téléphone, la fenêtre où un toucher l'enregistre)
  const teamOpenWork = () => {
    const hint = $('acc-team-hint');
    if (!state.comp) { hint.textContent = tr('Ouvrez d’abord une œuvre dans l’atelier.'); hint.hidden = false; return false; }
    hint.hidden = true;
    return true;
  };
  const teamFmt = (open) => { if (!$('acc-fmt')) return; $('acc-fmt').hidden = !open; $('acc-export').setAttribute('aria-expanded', open ? 'true' : 'false'); };
  async function teamTask(run, first) {
    if (teamBusy || !teamOpenWork()) return;
    teamBusy = true;
    teamFmt(false);
    const btns = [...document.querySelectorAll('#acc-team button')];
    btns.forEach((b) => { b.disabled = true; });
    $('acc-team-status').textContent = first;
    $('acc-team-busy').hidden = false;
    try { await run(); } finally {
      teamBusy = false;
      btns.forEach((b) => { b.disabled = false; });
      $('acc-team-busy').hidden = true;
      const said = $('save-status').hidden ? '' : $('save-status').textContent;
      if (said) { $('acc-team-hint').textContent = said; $('acc-team-hint').hidden = false; }
      // le fichier prêt s'affiche dans sa fenêtre (sous le panneau) : le panneau se retire pour la laisser voir
      if (!$('preview').hidden && !$('account-section').hidden) $('acc-close').click();
    }
  }
  if ($('acc-export')) {
    $('acc-export').onclick = () => { if (!teamOpenWork()) return; teamFmt($('acc-fmt').hidden); };
    document.querySelectorAll('#acc-fmt [data-fmt]').forEach((b) => {
      b.onclick = () => {
        $('fmt').value = b.dataset.fmt;
        $('fmt').dispatchEvent(new Event('change', { bubbles: true }));
        saveStatus('');
        teamTask(exportImage, b.dataset.fmt === 'application/pdf' ? tr('Assemblage du PDF…') : tr('Rendu de l’image…'));
      };
    });
  }
  if ($('acc-guide')) $('acc-guide').onclick = () => { saveStatus(''); teamTask(exportGuide, tr('Préparation du guide…')); };
  syncTeamTools();
  // (l'œuvre à l'écran : ni « Enregistrer l'image » au clic droit, ni image glissée vers le bureau, hors équipe)
  const ART = 'canvas, #scene-zoom img, #preview-img, .stage img';
  ['contextmenu', 'dragstart'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (document.body.classList.contains('no-export') && e.target && e.target.closest && e.target.closest(ART)) e.preventDefault();
  }));
  $('export-free').onclick = exportPreview;
  $('sizes-alert-go').onclick = () => {
    const sec = $('sizes-section');
    if (mobileQuery.matches) selectTab('sizes-section'); else if (sec._expand) sec._expand();
    const box = $('sizes-check');
    if (box) box.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  $('partial-add').onclick = includeAll;
  $('cart-add-quality-go').onclick = () => { closeModal($('cart-add')); $('quality-alert-go').click(); };
  $('quality-alert-go').onclick = () => {
    const d = (state.qualityList || [])[0];
    if (!d) return;
    state.current = d;
    // téléphone : l'onglet Dessins, le tiroir déplié en entier, la fiche du dessin ouverte sous « Ajouter
    // des dessins » (en haut de l'onglet) ; un autre onglet ramène le tiroir à sa hauteur normale
    if (mobileQuery.matches) {
      setStageFull(false);
      selectTab('drawings-section');
      document.body.classList.add('sheet-tall');
      autoTall = true;
      refreshLists();
      const panel = document.querySelector('.panel');
      if (panel) requestAnimationFrame(() => { panel.scrollTop = 0; });
      return;
    }
    const sec = $('drawings-section');
    if (sec._expand) sec._expand();
    refreshLists();
    const box = $('detail');
    if (box) setTimeout(() => box.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60);
  };
  $('guide').onclick = requireAccount(tr('créer le guide'), exportGuide);

  // ---------- Direction artistique par Claude ----------

  function aiStatus(text) {
    $('ai-status').textContent = text;
  }

  // Planche contact numérotée : Claude voit tous les dessins d'un coup d'œil.
  async function contactSheet(list, offset) {
    const cols = Math.ceil(Math.sqrt(list.length * 1.3));
    const rows = Math.ceil(list.length / cols);
    const cell = Math.floor(Math.min(1280 / cols, 1000 / rows));
    const c = Extract.makeCanvas(cols * cell, rows * cell);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    list.forEach((d, i) => {
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      const src = d.analysis.page;
      const k = Math.min((cell - 8) / src.width, (cell - 8) / src.height);
      ctx.drawImage(src, x + (cell - src.width * k) / 2, y + (cell - src.height * k) / 2, src.width * k, src.height * k);
      ctx.fillStyle = '#000';
      ctx.fillRect(x + 2, y + 2, 34, 24);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(String(offset + i + 1), x + 6, y + 21);
    });
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  }

  // Planche contact des éléments découpés (sur fond blanc), numérotés.
  async function pieceSheet(list, offset) {
    const cols = Math.ceil(Math.sqrt(list.length * 1.3));
    const rows = Math.ceil(list.length / cols);
    const cell = Math.floor(Math.min(1280 / cols, 1000 / rows));
    const c = Extract.makeCanvas(cols * cell, rows * cell);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    list.forEach((e, i) => {
      const x = (i % cols) * cell, y = Math.floor(i / cols) * cell;
      const src = e.p.canvas;
      const k = Math.min((cell - 10) / src.width, (cell - 10) / src.height);
      ctx.drawImage(src, x + (cell - src.width * k) / 2, y + (cell - src.height * k) / 2, src.width * k, src.height * k);
      ctx.strokeStyle = '#ccc'; ctx.strokeRect(x + 0.5, y + 0.5, cell - 1, cell - 1);
      ctx.fillStyle = '#000';
      ctx.fillRect(x + 2, y + 2, 34, 24);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(String(offset + i + 1), x + 6, y + 21);
    });
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  }

  /*
   * Second regard de Claude, élément par élément : chaque morceau découpé automatiquement dans les
   * dessins (même petit : un nuage, un soleil, un personnage secondaire) est reconnu, gardé ou
   * écarté, et placé dans la scène. Sans ce passage, tout élément qui ressemble à un sujet reste actif.
   */
  async function directPieces(sample, limits) {
    const list = [];
    state.drawings.forEach((d) => {
      if (roleOf(d) !== 'cutout') return;
      const c = cmPerPx(d);
      (d.analysis.pieces || []).forEach((p) => {
        const ar = p.canvas.width / p.canvas.height;
        if (!p.ai && p.frac > 0.002 && Math.max(p.canvas.width, p.canvas.height) * c >= 3 && (p.colorful >= 0.04 || (p.inkDark || 0) >= 0.25 || (p.inkSat || 0) >= 0.25) && Math.min(ar, 1 / ar) > 0.1) list.push({ p, d });
      });
    });
    if (!list.length) return 0;
    const cap = Math.min(list.length, limits.images.maxCount * 24);
    const chosen = list.slice().sort((a, b) => rank(b.p) - rank(a.p)).slice(0, cap);
    const nSheets = Math.min(limits.images.maxCount, Math.ceil(chosen.length / 20));
    const per = Math.ceil(chosen.length / nSheets);
    aiStatus(tr`Claude regarde les ${chosen.length} éléments découpés un par un…`);
    let n = 0;
    // une planche par appel (charge légère), avec une seconde chance par planche
    for (let i = 0; i < chosen.length; i += per) {
      const batch = chosen.slice(i, i + per);
      const sheet = await pieceSheet(batch, 0);
      const prompt = `Voici ${batch.length} éléments découpés automatiquement aux ciseaux dans des dessins d'enfants (planche contact, le numéro est en haut à gauche de chaque case, de 1 à ${batch.length} ; le blanc autour est le fond de la case, pas le dessin).
Ils serviront à composer une scène de paysage collée sur une toile : ciel en haut, horizon, une ligne de sol où les personnages se tiennent debout, premier plan en bas.

Pour CHAQUE élément, décide :
- "sujet" : ce qu'il représente, en 1 à 3 mots en français (ex. « nuage », « bonhomme », « soleil », « maison », « chat », « fleur », « arbre »).
- "garder" : true si c'est un vrai sujet reconnaissable, même petit (personnage, animal, nuage, soleil, étoile, maison, arbre, fleur, véhicule, objet, cœur, arc-en-ciel…) ; false si c'est un fragment sans sens (tache, bord de feuille, trait isolé, morceau de décor coupé, texte seul, gribouillis d'essai).
- "place" : "ciel" (UNIQUEMENT ce qui vole ou brille : soleil, nuage, oiseau, avion, étoiles, cœur volant, arc-en-ciel), "horizon" (montagnes, mer, paysage lointain), "sol" (debout sur le sol : personnage, enfant, animal, maison, véhicule, bougie, fleur dressée), "arriere" (décor derrière les personnages : arbre, buisson), "avant" (couché au bas : herbe, prairie, bande de fleurs, eau, poissons, bateaux, tout ce qui vit dans l'eau), "soussol" (sous la terre : racines, taupe). Un personnage, un animal ou un poisson ne va JAMAIS au ciel ; dans le doute, "sol".
- "importance" : 3 pour les éléments les plus forts (grands personnages, pièces maîtresses), 2 pour les beaux sujets, 1 pour les petits éléments d'ambiance.

Réponds uniquement avec ce JSON :
{"elements": [{"n": 1, "sujet": "...", "garder": true, "place": "sol", "importance": 2}, ...]}`;
      let res = null;
      for (let attempt = 0; attempt < 2 && !res; attempt++) {
        try { res = await sample.json(prompt, { images: [sheet], modelTier: 'default', cache: { gcTime: 86400000 } }); }
        catch (e) { if (attempt || (e && e.code === 'not_granted')) throw e; await new Promise((r) => setTimeout(r, 3000)); }
      }
      const items = Array.isArray(res && res.elements) ? res.elements : [];
      items.forEach((it) => {
        const e = batch[Number(it.n) - 1];
        if (!e) return;
        e.p.ai = {
          sujet: String(it.sujet || '').slice(0, 40),
          garder: it.garder !== false,
          place: PLACES.includes(it.place) ? it.place : 'sol',
          importance: [1, 2, 3].includes(Number(it.importance)) ? Number(it.importance) : 1,
        };
        n++;
      });
      aiStatus(tr`Claude regarde les éléments découpés… ${Math.min(i + per, chosen.length)} / ${chosen.length}`);
    }
    return n;
  }

  async function artDirect() {
    const sample = window.claude && window.claude.use ? await window.claude.use('sample') : null;
    if (!sample) { aiStatus(tr('Composition automatique avec les règles intégrées.')); return; }
    const limits = await sample.limits().catch(() => null);
    if (!limits || !limits.images) { aiStatus(tr('Composition automatique avec les règles intégrées.')); return; }
    const all = state.drawings;
    const nSheets = Math.min(limits.images.maxCount, Math.ceil(all.length / 20));
    const per = Math.ceil(all.length / nSheets);
    const sheets = [];
    for (let i = 0; i < all.length; i += per) sheets.push(await contactSheet(all.slice(i, i + per), i));
    aiStatus(tr`Claude regarde les ${all.length} dessins et imagine la composition…`);
    const prompt = `Tu es le directeur artistique d'un collage : une toile faite UNIQUEMENT de dessins d'enfants, tous utilisés, collés à la même échelle (comme une grande œuvre de famille accrochée au salon).
Voici ${all.length} dessins numérotés de 1 à ${all.length} (planches contact, le numéro est en haut à gauche de chaque dessin).
La toile est un paysage : « ciel » en haut, « milieu », « sol » en bas.

Pour CHAQUE dessin, décide :
- "sujet" : ce qu'il représente, en 1 à 4 mots en français (ex. « bougie », « chapiteau de cirque », « montagnes »).
- "role" : "fond" si c'est une page entièrement peinte ou colorée qui servira de grand papier de fond (on la collera entière, sans la découper) ; "decoupe" si c'est un sujet dessiné sur du papier qu'on découpera aux ciseaux autour du dessin.
- "zone" : "ciel", "milieu" ou "sol", là où il a le plus de sens dans la scène (soleil, nuages, oiseaux, cœurs volants → ciel ; terre, herbe, racines, maisons, chapiteau, animaux au sol → sol ; le reste → milieu). Répartis les fonds pour que chaque zone en ait.
- "pose" : true si le sujet repose naturellement sur le sol (maison, arbre, personnage debout, bougie), false s'il flotte.
- "place" : sa place dans une scène de paysage : "ciel" (UNIQUEMENT ce qui vole ou brille : soleil, nuage, oiseau, avion, étoiles, feu d'artifice, cœur volant, arc-en-ciel, et les pages de fond bleues ou claires), "horizon" (un paysage lointain : montagnes, mer, page de paysage avec un horizon), "sol" (debout sur le sol : personnage, enfant, famille, animal, maison, chapiteau, véhicule, bougie, fleur dressée), "arriere" (décor derrière les personnages : arbre, buisson, grand feuillage), "avant" (premier plan couché au bas de la toile : herbe, prairie, bande de fleurs, eau, poissons, bateaux, tout ce qui vit dans l'eau), "soussol" (sous la terre : racines, galeries, taupes), "terre" (pour une page de fond brune, rouge ou sombre qui fera la terre). Un personnage ou un poisson ne va JAMAIS au ciel.
- "texte_seul" : true si la page ne contient que de l'écriture (un texte, une liste, un poème sans dessin), false dès qu'il y a un dessin, même petit ou au crayon.
- "photo_sol" : true si l'image est une PHOTO du dessin posé sur un sol, une table, du parquet, du carrelage, du bois (on voit la surface autour du dessin), false si c'est un scan ou une feuille vue seule.
- "importance" : 3 pour les 3 ou 4 pièces maîtresses les plus fortes visuellement, 2 pour les belles pièces, 1 sinon.

L'œuvre sera proposée dans six styles : « paysage » (ciel, milieu, sol), « tournesol » (tout tourne en spirale autour d'un cœur), « courtepointe » (un patchwork : les pages de fond en carreaux clairs et foncés, une découpe posée en médaillon au centre de chaque carreau), « cabinet » (un cabinet de curiosités : chaque dessin exposé droit, en rangées), « galerie » (une grille régulière de cases blanches cernées de noir, un personnage ou un sujet par case, comme une planche encadrée) et « scene » (une vraie scène : les pages de ciel en haut avec ce qui vole, les pages d'horizon, tout ce qui est debout les pieds sur une même ligne de sol, le premier plan en bas).
Propose pour chacun un titre poétique et court (2 à 6 mots, en français), inspiré des dessins.

Réponds uniquement avec ce JSON :
{"titres": {"paysage": "...", "tournesol": "...", "courtepointe": "...", "cabinet": "...", "galerie": "...", "scene": "..."}, "dessins": [{"n": 1, "sujet": "...", "role": "fond", "zone": "sol", "pose": false, "place": "sol", "texte_seul": false, "photo_sol": false, "importance": 2}, ...]}`;
    try {
      const res = await sample.json(prompt, { images: sheets, modelTier: 'default', cache: { gcTime: 86400000 } });
      const items = Array.isArray(res && res.dessins) ? res.dessins : [];
      let n = 0;
      for (const it of items) {
        const d = all[Number(it.n) - 1];
        if (!d) continue;
        d.ai = {
          sujet: String(it.sujet || '').slice(0, 40),
          role: it.role === 'fond' ? 'fond' : 'decoupe',
          zone: ZONES.includes(it.zone) ? it.zone : 'milieu',
          pose: it.pose === true,
          texte: it.texte_seul === true,
          place: ['ciel', 'horizon', 'sol', 'arriere', 'avant', 'soussol', 'terre'].includes(it.place) ? it.place : null,
          importance: [1, 2, 3].includes(Number(it.importance)) ? Number(it.importance) : 1,
        };
        // Claude a vu un dessin photographié sur un sol ou une table que la détection a manqué : on force le détourage
        const orig = it.photo_sol === true && !d.photo && d.photoMode !== 'keep' ? await originalOf(d) : null;
        if (orig) {
          const a = withCut(d, () => EX(d).analyze(orig, 0, { photo: true, force: true }));
          if (a.photo) {
            d.photoMode = 'force';
            d.base = a; d.analysis = a; d.orientDeg = 0; d.photo = a.photo;
            d.thumb = thumbOf(a.page);
            preparePieces(a.pieces, d);
            if (a.pieces) curateDrawing(d);
            ensureMaterial(d);
          }
        }
        n++;
      }
      if (res && res.titres && typeof res.titres === 'object') {
        state.titles = {};
        STYLES.forEach((st) => { if (res.titres[st.id]) state.titles[st.id] = String(res.titres[st.id]).slice(0, 80); });
      }
      if (res && res.titre) state.title = String(res.titre).slice(0, 80);
      state.drawings.forEach(ensureMaterial);
      curate();
      planCoverage();
      refreshLists();
      regenerateAfterAI();
      // second passage : chaque élément découpé, un par un
      let np = 0;
      let pieceErr = '';
      try { np = await directPieces(sample, limits); } catch (e) { np = 0; pieceErr = (e && (e.code || e.message)) || 'erreur'; }
      curate();
      planCoverage();
      aiStatus(tr`Direction artistique : Claude a reconnu ${n} dessins sur ${all.length}${np ? tr` et ${np} éléments découpés` : pieceErr ? tr` (éléments découpés non regardés : ${pieceErr})` : ''}, et placé chacun dans la scène.`);
      refreshLists();
      regenerateAfterAI();
    } catch (e) {
      const why = { not_granted: tr('autorisation refusée'), rate_limited: tr('trop de demandes, réessayez plus tard'), refused: tr('demande refusée') }[e && e.code];
      aiStatus(tr`Composition automatique avec les règles intégrées${why ? ` (Claude : ${why})` : ''}.`);
    }
  }

  // Repartir de zéro : l'œuvre affichée est rangée dans Mes œuvres (opts.discard : elle vient d'être
  // supprimée, rien à ranger)
  async function startOver(opts) {
    const discard = !!(opts && opts.discard);
    if (!discard) await shelveCurrent();
    hideNewer();
    state.drawings = [];
    // ordinateur : toutes les étapes repliées, comme à l'arrivée (Tailles et Propositions se rouvriront à l'import)
    document.querySelectorAll('aside section.step').forEach((sec) => { if (sec._collapse) sec._collapse(); });
    restoreDensityAfterSample();
    state.title = '';
    state.titles = null;
    state.sceneLayout = null;
    state.proposals = null;
    $('proposals').innerHTML = '';
    aiStatus('');
    state.current = null;
    state.comp = null;
    state.selected = null;
    state.bgCache = null;
    ['drawings-section', 'sizes-section', 'compose-section', 'export-section', 'sample-note', 'label', 'new-work'].forEach((id) => ($(id).hidden = true));
    $('empty').hidden = false;
    emptyChoice(false); // le type d'œuvre se choisit de nouveau
    $('density').value = $('density').max; // une nouvelle œuvre part avec tous les dessins
    setCanvasOrient('port'); // et en portrait
    // en tableau imprimé, dans le cadre par défaut (choisi selon le nombre de dessins à la première composition)
    state.frameReset = true; state.formatManual = false;
    if ([...$('format').options].some((o) => o.value === FRAME_DEFAULT)) $('format').value = FRAME_DEFAULT;
    refreshLists();
    updateLabel();
    render();
    selectTab('import-section');
    if (mobileQuery.matches) setStageFull(true); // téléphone : l'accueil vide prend tout l'écran
    clearHistory();
    clearTimeout(draftTimer);
    draftEpoch++; draftAgain = false; // un instantané en cours ne doit pas réécrire l'œuvre rangée
    setWork(null, '');
    lsSet(NEW_KEY, '1');
    if (discard) await dbDel(DRAFT_ID).catch(() => {});
    pruneFiles();
    $('draft-offer').hidden = true;
    if ($('empty-resume')) $('empty-resume').hidden = true;
    savedStatus(''); // (un message de réouverture d'avant ne vaut plus)
    workStatus();
    renderSaved();
  }
  function restoreDensityAfterSample() {
    if (state.densityBeforeSample == null) return;
    $('density').value = state.densityBeforeSample;
    state.densityBeforeSample = null;
  }
  $('clear').onclick = () => startOver();
  // Bouton en tête du panneau : rien ne se perd, l'œuvre affichée reste dans Mes œuvres
  $('new-work').onclick = () => {
    window.Atelier.track('Nouvelle œuvre');
    startOver();
  };

  // Dessins d'exemple fournis avec la page ou trouvés à côté de l'app : importés sur demande.
  async function loadSamples(m) {
    window.Atelier.track('Exemple');
    // la fenêtre d'attente dès le téléchargement des images (le détourage la reprend ensuite)
    busyOn(tr('Chargement des dessins d’exemple…'));
    try {
      setProgress(0, 1, tr('Chargement des dessins d’exemple…'));
      let got = 0;
      const files = await Promise.all(m.pages.map(async (p) => {
        const r = await fetch(m.base + p.file);
        if (!r.ok) throw new Error(p.file);
        const f = new File([await r.blob()], p.name, { type: 'image/jpeg' });
        busyStep(tr`Téléchargement : ${++got} / ${m.pages.length}`, got, m.pages.length);
        return f;
      }));
      const sizes = {};
      m.pages.forEach((p) => { if (p.sizeCm) sizes[p.name] = p.sizeCm; });
      // (l'exemple montre une création imprimée : jamais le mode Originaux, ni sa vérification des tailles)
      if (state.mode !== 'impression') setMode('impression');
      const before = new Set(state.drawings);
      // l'exemple s'ouvre avec tous ses dessins ; le réglage d'avant revient avec les dessins de l'utilisateur
      if (state.densityBeforeSample == null) state.densityBeforeSample = $('density').value;
      $('density').value = $('density').max;
      await importFiles(files, sizes, { sample: true });
      state.drawings.forEach((d) => { if (!before.has(d)) d.sample = true; });
      updateLabel(); // (« Commander » disparaît : l'exemple ne se commande pas)
      $('sample-note').hidden = false;
      // ordinateur : l'étape Importer (repliée à l'arrivée) montre la note de l'exemple, qui invite à importer ses dessins
      if (!mobileQuery.matches && $('import-section')._expand) $('import-section')._expand();
    } catch (e) {
      console.error(e);
      setProgress(1, 1);
      notice(tr('Les dessins d’exemple n’ont pas pu être chargés. Importez vos scans ci-dessus.'));
    } finally { busyOff(); }
  }

  // ---------- Compositions sauvegardées (IndexedDB, dans ce navigateur) ----------
  // FILES_STORE : les images du brouillon, écrites une seule fois par dessin (le brouillon, enregistré
  // à chaque pause, ne réécrit que la mise en place : sur téléphone, recopier toutes les images à
  // chaque fois saturait la mémoire)
  const DB_NAME = 'atelier-gribouille', DB_STORE = 'compositions', FILES_STORE = 'brouillon-images';
  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(FILES_STORE)) db.createObjectStore(FILES_STORE);
      };
      req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); };
      req.onerror = () => reject(req.error);
    });
  }
  function dbAll() { return openDb().then((db) => new Promise((res, rej) => { const r = db.transaction(DB_STORE).objectStore(DB_STORE).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); })); }
  function dbPut(rec) { return openDb().then((db) => new Promise((res, rej) => { const t = db.transaction(DB_STORE, 'readwrite'); t.objectStore(DB_STORE).put(rec); t.oncomplete = () => res(); t.onerror = () => rej(t.error); })); }
  function dbGet(id) { return openDb().then((db) => new Promise((res, rej) => { const r = db.transaction(DB_STORE).objectStore(DB_STORE).get(id); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); })); }
  const fileReq = (mode, fn) => openDb().then((db) => new Promise((res, rej) => {
    const t = db.transaction(FILES_STORE, mode), st = t.objectStore(FILES_STORE);
    let out;
    const r = fn(st);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
  }));
  const filesGet = (key) => fileReq('readonly', (st) => st.get(key));
  const filesPut = (key, v) => fileReq('readwrite', (st) => { st.put(v, key); });
  const filesKeys = () => fileReq('readonly', (st) => st.getAllKeys());
  const filesDel = (keys) => fileReq('readwrite', (st) => { keys.forEach((k) => st.delete(k)); });
  function dbDel(id) { return openDb().then((db) => new Promise((res, rej) => { const t = db.transaction(DB_STORE, 'readwrite'); t.objectStore(DB_STORE).delete(id); t.oncomplete = () => res(); t.onerror = () => rej(t.error); })); }
  const toBlob = (canvas, type, q) => new Promise((r) => canvas.toBlob(r, type, q));

  /*
   * Nettoyer cet appareil (déconnexion « et effacer cet appareil », suppression du compte) : les
   * œuvres et leurs images (IndexedDB), le panier, l'historique des commandes et les réglages liés aux
   * dessins (tailles, tons, découpe : ils portent des noms de fichiers). Restent les préférences
   * d'affichage (langue, type de création, cadre, pièce…). Sur un appareil partagé, la personne
   * suivante ne voit rien des œuvres ni des commandes. La page se recharge ensuite, vide, avec le
   * message en avis.
   */
  const WIPED_KEY = 'atelier-gribouille:appareil-efface';
  const KEEP_PREFS = /^(atelier\.(mode|passe-partout|finition|piece|cadre|marge|flash|conseil-photo-vu|collapsed)|atelier-gribouille:(lang|lang-offer))$/;
  async function clearDevice(message) {
    state.wiping = true;
    clearTimeout(draftTimer);
    try {
      Object.keys(localStorage).filter((k) => /^atelier/.test(k) && !KEEP_PREFS.test(k)).forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignoré */ }
    await new Promise((res) => {
      try {
        const r = indexedDB.deleteDatabase(DB_NAME);
        r.onsuccess = r.onerror = () => res();
        r.onblocked = () => setTimeout(res, 1500); // (une autre page de l'atelier encore ouverte)
      } catch (e) { res(); }
    });
    try { sessionStorage.setItem(WIPED_KEY, message || ''); } catch (e) { /* ignoré */ }
    location.reload();
  }

  /*
   * Mes œuvres. Chaque œuvre s'enregistre d'elle-même pendant qu'on travaille : il n'y a rien à
   * sauvegarder. L'œuvre affichée est le brouillon (DRAFT_ID, rouvert au rechargement) ; les autres
   * sont rangées sous leur identifiant (rec.work), leurs images dans le magasin commun (FILES_STORE).
   * « Nouvelle œuvre » ou l'ouverture d'une autre œuvre range celle affichée : rien ne s'efface, sauf
   * par la corbeille de la liste. Connecté, chaque œuvre a aussi sa ligne dans le compte (même
   * identifiant), envoyée d'elle-même : on la retrouve sur tous ses appareils.
   */
  const DRAFT_ID = 'brouillon';
  const NEW_KEY = 'atelier.nouvelle'; // « nouvelle œuvre » demandée : à l'arrivée, rien ne se rouvre du compte
  const SEEN_KEY = 'atelier.oeuvres-vues'; // par œuvre : date de la version du compte connue ici (envoyée ou reçue)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const newWorkId = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === 'x' ? r : ((r & 3) | 8)).toString(16); }));
  // (retenu compte par compte : une œuvre envoyée dans un compte n'est pas pour autant dans un autre ;
  // sans cela, passer d'un compte à l'autre sur un appareil laissait l'œuvre hors du second, dite
  // « enregistrée dans votre compte ». L'ancienne liste commune, d'avant, est oubliée : les œuvres
  // d'ici qui manquent au compte connecté y repartent, celles qu'il a déjà ne sont pas renvoyées)
  const seenKey = () => { const u = window.Account && window.Account.user && window.Account.user(); return u && u.id ? `${SEEN_KEY}:${u.id}` : null; };
  try { localStorage.removeItem(SEEN_KEY); } catch (e) { /* ignoré */ }
  const seenAll = () => { const k = seenKey(); if (!k) return {}; try { return JSON.parse(lsGet(k) || '{}') || {}; } catch (e) { return {}; } };
  const seenOf = (id) => seenAll()[id] || null;
  const setSeen = (id, date) => { const k = seenKey(); if (!k) return; const m = seenAll(); if (date) m[id] = date; else delete m[id]; lsSet(k, JSON.stringify(m)); };
  // une œuvre déjà enregistrée dans un autre compte de cet appareil : elle reste à ce compte (appareil
  // partagé : chacun garde ses œuvres) ; une œuvre faite sans être connecté part dans celui qui se connecte
  // (une œuvre que le serveur a déjà, dans un autre compte : retenue pour ce compte, voir syncCloud)
  const foreignKey = () => { const k = seenKey(); return k ? `${k}:ailleurs` : null; };
  const foreignOf = () => { const k = foreignKey(); if (!k) return {}; try { return JSON.parse(lsGet(k) || '{}') || {}; } catch (e) { return {}; } };
  const markForeign = (id) => { const k = foreignKey(); if (!k || !id) return; const all = foreignOf(); all[id] = 1; lsSet(k, JSON.stringify(all)); };
  const ownedElsewhere = (id) => {
    const mine = seenKey();
    if (!id || !mine) return false;
    if (foreignOf()[id] && !seenOf(id)) return true;
    try { return Object.keys(localStorage).some((k) => k.startsWith(`${SEEN_KEY}:`) && k !== mine && !k.endsWith(':ailleurs') && (JSON.parse(localStorage.getItem(k) || '{}') || {})[id] && !seenOf(id)); } catch (e) { return false; }
  };
  const accountOn = () => { const A = window.Account; return !!(A && A.enabled); };
  const signedIn = () => { const A = window.Account; return !!(A && A.enabled && A.user()); };
  const deviceName = (code) => (code === 'phone' ? tr('téléphone') : code === 'computer' ? tr('ordinateur') : '');
  // le nom de l'œuvre : son titre s'il y en a un, sinon « Œuvre du 21 octobre »
  // (« 1er décembre » en français)
  const dayMonth = (d) => { const s = d.toLocaleDateString(I18n.locale, { day: 'numeric', month: 'long' }); return /^fr/.test(I18n.locale) && d.getDate() === 1 ? s.replace(/^1 /, '1er ') : s; };
  const defaultWorkName = () => tr`Œuvre du ${dayMonth(new Date())}`;
  const workTitle = () => (state.comp && state.titles && state.titles[state.comp.style]) || state.title || state.workName || defaultWorkName();
  // empreinte d'un instantané (sans date ni vignette) : un enregistrement identique n'est ni réécrit ni renvoyé
  function printOf(rec) {
    // (une taille encore à vérifier compte aussi : la vérifier, même sans la changer, s'enregistre)
    const s = JSON.stringify([rec.name, rec.settings, rec.comp, rec.drawings.map((x) => [x.ref, savedRef(x), x.name, x.role, x.sizeCm, x.orient, x.photoMode, x.tone, x.enabled, x.ai, x.pieceAi, x.cut].concat(x.sizeMode === 'auto' ? ['taille à vérifier'] : []))]);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return `${s.length}:${h >>> 0}`;
  }
  // l'identité de l'œuvre affichée ; une œuvre rouverte (date connue) est la référence : son premier
  // instantané, quel qu'il soit (relu sur un autre navigateur, il peut différer d'un pixel), ne repart pas
  function setWork(id, name, date) {
    state.workId = id || null; state.workName = name || ''; state.workPrint = null; state.workDate = date || null;
    state.workBaseline = !!(id && date);
    state.copyOf = false; state.copyPrint = null;
  }
  // les images encore utiles : celles de toutes les œuvres de ce navigateur et du panier
  // (les fichiers en cours d'ajout au panier — le guide de découpe, avant que l'article soit écrit)
  const pendingRefs = new Set();
  async function usedRefs() {
    const used = cartRefs();
    pendingRefs.forEach((k) => used.add(k));
    (await dbAll().catch(() => [])).forEach((r) => (r.drawings || []).forEach((x) => { if (x.ref) used.add(x.ref); const k = savedRef(x); if (k) used.add(k); }));
    return used;
  }
  async function pruneFiles() {
    const keep = await usedRefs();
    const all = await filesKeys().catch(() => []);
    const drop = all.filter((k) => !keep.has(k));
    if (drop.length) await filesDel(drop).catch(() => {});
    storedKeys = new Set(all.filter((k) => keep.has(k)));
  }

  let draftTimer = 0, draftBusy = false, draftAgain = false, draftEpoch = 0;
  // (le dernier enregistrement sur l'appareil a échoué : mémoire du navigateur pleine, navigation privée…)
  let draftFailed = false;
  function scheduleDraft() {
    if (!state.comp || !state.drawings.length || state.restoring || state.resuming || state.wiping) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 2500);
  }
  function onlySamples() { return state.drawings.length > 0 && state.drawings.every((d) => d.sample); }
  async function saveDraft() {
    // (pendant une réouverture, l'œuvre n'a pas encore son identité : rien ne s'enregistre ; pendant
    // le nettoyage de l'appareil, plus rien ne s'écrit)
    if (!state.comp || !state.drawings.length || state.restoring || state.resuming || state.wiping) return;
    if (onlySamples()) return; // l'exemple n'est jamais une œuvre
    if (draftBusy) { draftAgain = true; return; }
    draftBusy = true;
    try {
      const epoch = draftEpoch;
      const rec = await snapshotComposition(workTitle(), { refs: true });
      if (epoch !== draftEpoch) return; // « nouvelle œuvre » demandée pendant l'instantané : on n'écrit pas
      const print = printOf(rec);
      // une copie rouverte (article du panier, œuvre commandée) ne devient une œuvre qu'au premier changement
      const fromCopy = state.copyOf;
      if (state.copyOf) {
        if (state.copyPrint === null) {
          state.copyPrint = print;
          // (gardée ici comme l'œuvre en cours, pour être proposée au retour ; elle n'entre pas dans Mes œuvres)
          const before = await dbGet(DRAFT_ID).catch(() => null);
          if (epoch !== draftEpoch || !state.copyOf) return;
          if (before && !before.copy && before.drawings && before.drawings.length) await dbPut(Object.assign({}, before, { id: before.workId || newWorkId(), work: true }));
          await dbPut(Object.assign(rec, { id: DRAFT_ID, copy: true, workId: null, workName: state.workName, print, device: phone() ? 'phone' : 'computer' }));
          return;
        }
        if (print === state.copyPrint) return;
        setWork(null, state.workName);
      }
      if (!state.workId) {
        state.workId = newWorkId(); state.workName = state.workName || defaultWorkName(); lsSet(NEW_KEY, null);
        // (un compteur anonyme pour le tableau de bord, sans rien de l'œuvre : une œuvre neuve, pas la copie d'une autre)
        if (!fromCopy) {
          window.Atelier.track(signedIn() ? 'Œuvre créée avec compte' : 'Œuvre créée sans compte');
          if (window.Account && window.Account.countUsage) window.Account.countUsage(signedIn() ? 'oeuvre_avec' : 'oeuvre_sans');
        }
      }
      Object.assign(rec, { id: DRAFT_ID, workId: state.workId, workName: state.workName, print, device: phone() ? 'phone' : 'computer' });
      if (state.workBaseline) { state.workBaseline = false; state.workPrint = print; }
      const changed = print !== state.workPrint;
      if (changed) { state.workPrint = print; state.workDate = rec.date; } else rec.date = state.workDate || rec.date;
      // la place du brouillon est prise par une autre œuvre : celle d'avant est rangée, pas effacée
      const prev = await dbGet(DRAFT_ID).catch(() => null);
      const moved = !!(prev && !prev.copy && prev.workId !== rec.workId);
      if (moved && prev.drawings && prev.drawings.length) await dbPut(Object.assign({}, prev, { id: prev.workId || newWorkId(), work: true }));
      if (changed || !prev || moved) await dbPut(rec);
      // la copie rangée de cette même œuvre ne sert plus : elle est le brouillon
      if (!prev || moved) dbDel(state.workId).catch(() => {});
      if (changed) {
        // (une œuvre encore jamais allée dans le compte part tout de suite ; ensuite, au délai habituel)
        pendingCloud = rec; scheduleCloudSync(seenOf(rec.workId) ? undefined : CLOUD_FIRST);
        // images de dessins retirés depuis : effacées (d'après le magasin lui-même)
        const used = await usedRefs();
        const stale = (await filesKeys().catch(() => [])).filter((k) => !used.has(k));
        if (stale.length) { await filesDel(stale).catch(() => {}); stale.forEach((k) => storedKeys.delete(k)); }
        renderSaved();
      }
      draftFailed = false;
      workStatus();
    } catch (e) { console.warn('œuvre non enregistrée', e); draftFailed = true; workStatus(); }
    finally { draftBusy = false; if (draftAgain) { draftAgain = false; scheduleDraft(); } }
  }
  // l'œuvre affichée est rangée parmi les autres (avant « nouvelle œuvre » ou l'ouverture d'une autre)
  async function shelveCurrent() {
    clearTimeout(draftTimer);
    while (draftBusy) await wait(100);
    if (state.comp && state.drawings.length && !onlySamples() && !state.copyOf) await saveDraft();
    const rec = await dbGet(DRAFT_ID).catch(() => null);
    if (rec && rec.copy) await dbDel(DRAFT_ID); // (une copie intacte : l'original est déjà dans Mes œuvres)
    else if (rec && rec.drawings && rec.drawings.length) {
      await dbPut(Object.assign({}, rec, { id: rec.workId || newWorkId(), work: true }));
      await dbDel(DRAFT_ID);
    }
    if (pendingCloud) syncCloud(); // (l'œuvre rangée part dans le compte sans attendre)
  }
  // une ancienne œuvre en cours (d'avant « Mes œuvres ») reçoit son identifiant
  async function migrateDraft() {
    const rec = await dbGet(DRAFT_ID).catch(() => null);
    if (!rec || rec.workId || rec.copy || !(rec.drawings && rec.drawings.length)) return rec;
    rec.workId = newWorkId();
    rec.workName = tr`Œuvre du ${dayMonth(new Date(rec.date))}`;
    rec.name = rec.workName;
    rec.legacy = true; // (son ancien double du compte, s'il est celui connu ici, sera remplacé : voir syncCloud)
    await dbPut(rec).catch(() => {});
    return rec;
  }

  const AFTER_AUTH_KEY = 'atelier-gribouille:after-auth';
  // les choix de la fenêtre « Ajouter au panier » (produit, taille, finition, cadre, passe-partout, bordure,
  // quantité), gardés pendant la connexion Google et repris au retour
  const AFTER_CHOICE_KEY = 'atelier-gribouille:after-auth-choix';
  // Au chargement de la page, l'œuvre affichée la dernière fois (brouillon) est rouverte d'elle-même :
  // actualiser la page ne fait rien perdre. Une réouverture en cours est notée : si la page a planté
  // pendant (mémoire du téléphone), la visite suivante ne la relance pas d'elle-même — elle la propose,
  // pour ne pas planter en boucle. Une sortie normale de la page (actualiser, changer de page) lève la
  // marque, sauf pendant la réouverture elle-même : iPhone peut signaler une sortie juste avant de tuer
  // la page faute de mémoire ; quitter la page pendant la réouverture vaut donc une proposition à la
  // visite suivante, un simple appui.
  const RESUME_KEY = 'atelier-gribouille:reouverture';
  window.addEventListener('pagehide', () => { if (state.resuming) return; try { localStorage.removeItem(RESUME_KEY); } catch (e) { /* ignoré */ } });
  // « Ne pas la rouvrir » : l'œuvre proposée est rangée dans Mes œuvres (rien n'est effacé)
  async function setDraftAside() {
    $('draft-offer').hidden = true;
    const rec = await dbGet(DRAFT_ID).catch(() => null);
    if (rec && rec.copy) await dbDel(DRAFT_ID).catch(() => {});
    else if (rec && rec.drawings && rec.drawings.length) { await dbPut(Object.assign({}, rec, { id: rec.workId || newWorkId(), work: true })).catch(() => {}); await dbDel(DRAFT_ID).catch(() => {}); }
    try { localStorage.removeItem(RESUME_KEY); } catch (e) { /* ignoré */ }
    renderSaved();
  }
  const clearStage = () => {
    clearTimeout(draftTimer); draftEpoch++;
    setWork(null, '');
    state.drawings = []; state.proposals = null; state.comp = null; state.current = null; state.selected = null; state.bgCache = null; state.pinned = null;
    $('proposals').innerHTML = '';
    ['sample-note', 'label'].forEach((id) => { if ($(id)) $(id).hidden = true; });
  };
  // une nouvelle visite (adresse tapée, lien, onglet rouvert) ; ni une actualisation ni un retour en
  // arrière, ni le retour d'une connexion (code ou jeton dans l'adresse)
  // retire un paramètre de l'adresse sans recharger (window.history : « history » est ici celui de Défaire)
  function forgetParam(...names) {
    try {
      const url = new URL(location.href);
      if (!names.some((n) => url.searchParams.has(n))) return;
      names.forEach((n) => url.searchParams.delete(n));
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* ignoré */ }
  }
  function newVisit() {
    let type = '';
    try { const e = performance.getEntriesByType('navigation')[0]; type = e ? e.type : ''; } catch (e) { type = ''; }
    if (type === 'reload' || type === 'back_forward') return false;
    return !/[?&#](code|access_token|refresh_token|type|error)=/.test(location.search + location.hash);
  }
  // Retour sur l'atelier avec une œuvre en cours : plutôt que de la rouvrir d'office, on demande —
  // « Reprendre l'œuvre en cours » ou « Commencer une nouvelle œuvre » (l'œuvre en cours est alors
  // rangée dans Mes œuvres, et rien du compte ne se rouvre à sa place)
  // rec : l'œuvre en cours de cet appareil (brouillon), ou, rien ici, la plus récente du compte (une
  // fiche courte de la liste : onResume la rouvre, sinon c'est le brouillon qui est repris)
  // (onNew : ce que fait « Commencer une nouvelle œuvre » ; par défaut, l'œuvre en cours est rangée)
  function offerResume(rec, onResume, onNew) {
    const m = $('resume-modal');
    if (!m) return;
    const name = rec.workName || rec.name || defaultWorkName();
    const n = rec.drawings ? rec.drawings.length : rec.nDrawings || 0;
    $('resume-text').textContent = tr`« ${name} » : ${n} dessins, ${clockText(rec.date)}.`;
    const img = $('resume-thumb'), thumb = safeData(rec.thumb);
    if (img) { img.parentElement.hidden = !thumb; if (thumb) img.src = thumb; }
    $('resume-yes').onclick = () => { closeModal(m); window.Atelier.track('Reprendre'); if (onResume) onResume(); else resumeDraft(true); };
    $('resume-new').onclick = async () => { closeModal(m); window.Atelier.track('Nouvelle œuvre (retour)'); if (onNew) { await onNew(); return; } lsSet(NEW_KEY, '1'); await setDraftAside(); };
    openModal(m);
  }
  async function resumeDraft(manual) {
    const box = $('draft-offer');
    if (!box) return;
    if (ARRIVAL_TASK && !manual) return; // (voir REORDER, SHARE_TOKEN : l'œuvre en cours reste rangée, sans question)
    const rec = await migrateDraft();
    if (!rec || !rec.drawings || !rec.drawings.length) return;
    if (state.drawings.length) {
      // « Reprendre » alors que l'exemple est affiché : il laisse la place à l'œuvre
      if (!(manual && onlySamples())) return;
      clearStage();
    }
    let crashed = false;
    try { crashed = Date.now() - Number(localStorage.getItem(RESUME_KEY) || 0) < 15 * 60e3; } catch (e) { crashed = false; }
    // « Créer mon œuvre » (atelier/?nouveau) ou « Tester » (atelier/?exemple) depuis
    // l'accueil : l'atelier s'ouvre vide (puis avec les seuls dessins d'exemple), l'œuvre affichée la
    // dernière fois est seulement proposée, jamais mélangée à l'exemple
    // « Créer mon œuvre » depuis l'accueil (atelier/?nouveau) : la même fenêtre qu'à une nouvelle
    // visite — reprendre l'œuvre en cours, ou en commencer une nouvelle (l'exemple garde son message,
    // puisqu'un exemple s'affiche derrière)
    // (une actualisation ne redemande pas : l'adresse oublie « nouveau » dès qu'il a servi, et la question
    // n'est posée qu'à une vraie arrivée — voir newVisit ; actualiser rouvre l'œuvre comme d'habitude)
    const nouveau = /[?&]nouveau\b/.test(location.search);
    if (nouveau) forgetParam('nouveau');
    const fresh = /[?&]exemple\b/.test(location.search) || (nouveau && newVisit());
    if (nouveau && !crashed && !manual && newVisit()) { offerResume(rec); return; }
    if ((crashed || fresh) && !manual) {
      box.querySelector('span').textContent = fresh
        ? tr`Votre dernière œuvre (${rec.drawings.length} dessins) est gardée dans Mes œuvres.`
        : tr`La dernière réouverture de votre œuvre (${rec.drawings.length} dessins) n’a pas abouti : la page s’est peut-être fermée faute de mémoire.`;
      box.hidden = false;
      if (mobileQuery.matches) { setStageFull(false); selectTab('import-section'); } // la proposition est dans le tiroir : il remonte
      else if ($('import-section')._expand) $('import-section')._expand(); // ordinateur : l'étape, repliée à l'arrivée, montre la proposition
      $('draft-resume').hidden = false;
      $('draft-forget').hidden = false;
      $('draft-resume').onclick = () => { $('draft-resume').hidden = true; $('draft-forget').hidden = true; resumeDraft(true); };
      $('draft-forget').onclick = setDraftAside;
      return;
    }
    // retour d'une connexion Google : on revient ensuite à l'export, avec l'action demandée rappelée
    let after = null;
    try { after = sessionStorage.getItem(AFTER_AUTH_KEY); sessionStorage.removeItem(AFTER_AUTH_KEY); } catch (e) { after = null; }
    // nouvelle visite (pas une actualisation) : on demande avant de rouvrir
    if (!manual && !after && !ACCOUNT_ARRIVAL && newVisit()) { offerResume(rec); return; }
    try { localStorage.setItem(RESUME_KEY, String(Date.now())); } catch (e) { /* ignoré */ }
    const big = $('empty-resume');
    box.querySelector('span').textContent = after ? tr('Connexion terminée : votre œuvre est rouverte…') : tr('Réouverture de votre œuvre…');
    box.hidden = false;
    $('draft-forget').hidden = true;
    if (big) big.hidden = false; // aussi sur la scène vide, visible sans ouvrir le tiroir sur téléphone
    $('empty-sample').hidden = true;
    state.resuming = true;
    let back = null;
    try { back = await restoreComposition(DRAFT_ID); } finally { state.resuming = false; }
    // (la marque reste quelques secondes : un plantage juste après la réouverture compte aussi)
    setTimeout(() => { try { localStorage.removeItem(RESUME_KEY); } catch (e) { /* ignoré */ } }, 8000);
    if (big) big.hidden = true;
    if (!back || !state.comp || !state.drawings.length) {
      // relecture impossible : on le dit, et on laisse la ranger pour ne pas buter dessus à chaque visite
      box.querySelector('span').textContent = tr('Votre œuvre n’a pas pu être rouverte.');
      $('draft-forget').hidden = false;
      $('draft-forget').onclick = setDraftAside;
      return;
    }
    setWork(rec.workId, rec.workName || rec.name, rec.date);
    if (rec.copy) { state.copyOf = true; workStatus(); } // (toujours une copie : elle ne rejoint Mes œuvres qu'au premier changement)
    state.workLegacy = !!rec.legacy;
    box.hidden = true;
    saveDraft();
    renderSaved();
    if (after) {
      // l'action demandée avant la connexion Google, refaite d'elle-même une fois connecté (enregistrer,
      // ajouter au panier, commander) ; les autres (l'export, réservé à l'équipe) : rappelées à l'export
      const act = { [tr('enregistrer votre œuvre')]: () => freezeWork(), [tr('ajouter l’œuvre au panier')]: () => { orderNow(); restoreChoice(); }, [tr('commander')]: () => openCart() }[after];
      if (act || document.body.classList.contains('no-export')) {
        selectTab('compose-section');
        notice(tr('Connexion terminée : votre œuvre est de retour.'));
        if (act) {
          (async () => {
            for (let i = 0; i < 50 && !signedIn(); i++) await wait(200);
            if (signedIn()) { try { await act(); } catch (e) { console.error(e); } }
          })();
        }
      } else {
        selectTab('export-section');
        const sec = $('export-section');
        if (sec && sec._expand) sec._expand();
        notice('');
        saveStatus(after === '1' ? tr('Votre œuvre est de retour.') : tr`Votre œuvre est de retour : touchez le bouton pour ${after}.`);
      }
    } else selectTab('compose-section');
  }

  // Ouvre une œuvre de la liste (ou une copie, pour une œuvre commandée ou un article du panier, qui
  // restent tels quels) ; celle affichée est d'abord rangée. La version la plus récente l'emporte :
  // celle de ce navigateur si elle est à jour (rien à télécharger), sinon celle du compte.
  async function openWork(entry, anchor) {
    if (entry.current) { selectTab('compose-section'); return; }
    await shelveCurrent();
    const local = entry.local, cloud = entry.cloud;
    const fromCloud = !!(cloud && (!local || new Date(cloud.date) > new Date(local.date)));
    const localId = local && (local.id === DRAFT_ID ? local.workId : local.id); // (le brouillon vient d'être rangé)
    clearStage();
    state.resuming = true;
    let rec = null;
    try { rec = await restoreComposition(fromCloud ? cloud.id : localId, anchor); } finally { state.resuming = false; }
    if (!rec || !state.comp) { renderSaved(); return; }
    if (entry.ordered || entry.frozen) { beginCopy(rec); return; }
    const id = UUID.test(entry.workId) ? entry.workId : newWorkId();
    setWork(id, rec.workName || rec.name, rec.date);
    lsSet(NEW_KEY, null); // (une œuvre rouverte : « nouvelle œuvre demandée » ne tient plus)
    if (fromCloud) setSeen(id, cloud.date);
    state.workLegacy = false;
    await saveDraft();
    if (localId && localId !== id) dbDel(localId).catch(() => {}); // ancienne sauvegarde : c'est désormais l'œuvre
    renderSaved();
    selectTab('compose-section');
  }
  // une copie : elle ne devient une œuvre (nouvelle, dans Mes œuvres) qu'au premier changement
  function beginCopy(rec) {
    setWork(null, tr`${(rec.name || '').replace(/^AG-\d{6}-[A-Z0-9]{4} · /, '')} (copie)`);
    state.copyOf = true;
    saveDraft(); // (l'état de départ, pour reconnaître le premier changement)
    renderSaved();
    workStatus();
    selectTab('compose-section');
  }
  // « Enregistrer » : l'œuvre affichée, telle qu'elle est, rejoint Mes œuvres comme une nouvelle œuvre figée
  // (étiquette « enregistrée », rouverte en copie comme une œuvre commandée) ; on reste sur l'œuvre en cours,
  // qui continue de s'enregistrer sous son identité à elle : les changements qui suivent ne touchent
  // plus la version figée
  // (le message de « Enregistrer », sous son bouton dans Propositions)
  function freezeStatus(text) {
    const el = $('freeze-status');
    if (!el) { saveStatus(text); return; }
    el.textContent = text || ''; el.hidden = !text;
  }
  async function freezeWork() {
    if (!state.comp || !state.drawings.length || onlySamples()) { freezeStatus(tr('Importez des dessins et choisissez une proposition avant d’enregistrer l’œuvre.')); return; }
    window.Atelier.track('Enregistrer');
    freezeStatus(tr('Enregistrement de l’œuvre…'));
    try {
      const rec = await snapshotComposition(workTitle(), { refs: true });
      const id = newWorkId();
      Object.assign(rec, { id, workId: id, work: true, frozen: true, workName: rec.name, device: phone() ? 'phone' : 'computer' });
      rec.print = printOf(rec);
      await dbPut(rec);
      if (!signedIn()) {
        freezeStatus(tr`Œuvre « ${rec.name} » enregistrée dans Mes œuvres : vos prochains changements ne la touchent plus.`);
        renderSaved();
        return;
      }
      // connecté : l'œuvre part tout de suite dans le compte, et le message attend sa réponse
      // (la copie de l'appareil ne sert que de réserve, si l'envoi échoue : elle repart d'elle-même)
      freezeStatus(tr('Enregistrement de l’œuvre dans votre compte…'));
      renderSaved();
      cloudQueue.push(rec);
      await sendNow(rec);
      if (seenOf(rec.workId)) freezeStatus(tr`Œuvre « ${rec.name} » enregistrée dans votre compte : vous la retrouverez dans Mes œuvres sur tous vos appareils ; vos prochains changements ne la touchent plus.`);
      else if (cloudFull) freezeStatus(tr`Votre compte a atteint son maximum de ${workMax()} œuvres : « ${rec.name} » est gardée sur cet appareil ; supprimez des œuvres dans Mes œuvres pour l’y enregistrer.`);
      else freezeStatus(cloudErrorText ? tr`« ${rec.name} » n’a pas pu être envoyée dans votre compte (${cloudErrorText}) : elle est gardée sur cet appareil et partira d’elle-même dès que possible.` : tr`« ${rec.name} » n’a pas pu être envoyée dans votre compte (pas de connexion) : elle est gardée sur cet appareil et partira d’elle-même dès que la connexion reviendra.`);
      renderSaved();
    } catch (e) {
      console.error(e);
      freezeStatus(tr`Enregistrer l’œuvre a échoué : ${(e && e.message) || tr('espace de stockage insuffisant ?')}`);
    }
  }

  /*
   * Connecté, chaque œuvre part d'elle-même dans le compte (15 s après le dernier changement sur
   * ordinateur, 6 s sur téléphone, ou dès que la page passe en arrière-plan ; chaque image n'est
   * envoyée qu'une fois ; un envoi manqué repart de lui-même 30 s plus tard, ou dès que la connexion
   * revient). La liste du compte est lue à l'arrivée, à la connexion, au retour sur la page après au
   * moins 30 s d'absence et à l'ouverture de « Mes œuvres » (si sa dernière lecture a plus de 30 s) :
   * une œuvre faite sur un autre appareil y apparaît sans recharger la page. Si l'œuvre affichée a été
   * changée sur un autre appareil, un bandeau le dit : « Ouvrir cette version » ou « Garder celle-ci » ;
   * rien ne part ni ne vient pour elle tant qu'on n'a pas choisi, pour n'écraser ni l'une ni l'autre.
   */
  let pendingCloud = null, cloudTimer = 0, cloudBusy = false, cloudAgain = false, cloudFailed = false, cloudSent = null, cloudErrorText = '';
  let cloudFull = false; // le compte a déjà son maximum d'œuvres : une nouvelle œuvre n'y part pas tant qu'on n'en supprime pas
  // (le compte administrateur n'est pas limité en nombre : il rouvre en copie les œuvres des autres)
  const workMax = () => { const A = window.Account; if (A && A.isAdmin && A.isAdmin()) return Infinity; return A && A.limits ? A.limits.max : 15; };
  const workKeepDays = () => (window.Account && window.Account.limits ? window.Account.limits.keepDays : 60);
  // une œuvre que le compte n'a pas encore : elle n'y entre que s'il reste de la place
  const inCloud = (rec) => !!((cloudWorks || []).some((c) => c.workId === rec.workId) || seenOf(rec.workId));
  const cloudQueue = []; // autres œuvres à envoyer (copies, œuvres faites avant la connexion)
  let cloudHold = null; // { workId, date, device } : une version plus récente dans le compte, pas encore tranchée
  let cloudWorks = null; // la dernière liste lue du compte
  const CLOUD_DELAY = window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 6000 : 15000;
  const CLOUD_FIRST = 1000; // une œuvre pas encore dans le compte : son premier envoi
  const CLOUD_RETRY = 30000; // nouvel essai après un envoi manqué
  const CLOUD_FRESH = 30000; // la liste du compte est relue si sa dernière lecture est plus ancienne
  let lastCloudRead = 0;
  // « 14:32 » le jour même, « 12 oct., 14:32 » sinon
  function clockText(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const lang = document.documentElement.lang || 'fr';
    const sameDay = d.toDateString() === new Date().toDateString();
    return sameDay ? d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  // la ligne d'état de l'œuvre affichée (sous la puce du compte) : où elle est enregistrée
  function workStatus() {
    const box = $('cloud-sync');
    if (!box) return;
    const here = state.drawings.length > 0 && !onlySamples() && !!state.comp;
    box.hidden = !here;
    if (!here) return;
    const el = $('cloud-sync-status');
    let t;
    if (draftFailed) t = tr('⚠ Œuvre non enregistrée : la mémoire de ce navigateur est pleine ou bloquée (navigation privée). Gardez cette page ouverte, libérez de la place dans Mes œuvres ou changez de navigateur.');
    else if (state.copyOf) t = tr('Copie : elle rejoindra Mes œuvres dès votre premier changement.');
    else if (!accountOn()) t = tr('✓ Enregistrée dans ce navigateur, avec Mes œuvres.');
    else if (!signedIn()) t = tr('✓ Enregistrée sur cet appareil. Connectez-vous pour la retrouver sur tous vos appareils.');
    else if (cloudHold && cloudHold.workId === state.workId) t = tr('Une version plus récente de cette œuvre est dans votre compte.');
    else if (cloudFull && pendingCloud && pendingCloud.workId === state.workId && !seenOf(state.workId)) t = tr`Votre compte a atteint son maximum de ${workMax()} œuvres : supprimez-en dans Mes œuvres pour y enregistrer l’œuvre en cours (elle reste enregistrée sur cet appareil).`;
    else if (state.workId && ownedElsewhere(state.workId)) t = tr('✓ Enregistrée sur cet appareil et dans un autre compte : elle n’est pas copiée dans celui-ci.');
    else if (cloudBusy) t = tr('Enregistrement dans votre compte…');
    // (un envoi manqué : l'œuvre attend encore, mais le dire « en cours d'enregistrement » serait faux ;
    // la raison est donnée, pour savoir ce qui bloque)
    else if (cloudFailed) t = cloudErrorText ? tr`✓ Enregistrée sur cet appareil ; l’envoi dans votre compte a échoué (${cloudErrorText}) : il sera retenté de lui-même.` : tr('✓ Enregistrée sur cet appareil ; elle partira dans votre compte dès que la connexion le permettra.');
    else if (pendingCloud && pendingCloud.workId === state.workId) t = tr('Enregistrement dans votre compte…');
    else if (state.workId && seenOf(state.workId)) t = tr`✓ Enregistrée dans votre compte (${clockText(seenOf(state.workId))}).`;
    else t = tr('✓ Enregistrée sur cet appareil.');
    el.textContent = t;
    el.classList.toggle('warn', draftFailed || !!(cloudFull && pendingCloud && pendingCloud.workId === state.workId && !seenOf(state.workId)) || !!(cloudFailed && cloudErrorText));
    // connecté, l'œuvre n'est que sur l'appareil (ni envoyée, ni en cours, ni à un autre compte) : un bouton l'envoie
    const send = $('cloud-sync-send');
    if (send) send.hidden = !(signedIn() && state.workId && !state.copyOf && !cloudBusy && !seenOf(state.workId) && !ownedElsewhere(state.workId) && !(cloudHold && cloudHold.workId === state.workId));
    savedFull();
  }
  // l'alerte dans Mes œuvres : le compte est plein, une œuvre attend
  function savedFull() {
    const box = $('saved-full');
    if (!box) return;
    const waiting = !!(pendingCloud && !inCloud(pendingCloud)) || cloudQueue.some((r) => !inCloud(r));
    box.hidden = !(signedIn() && cloudFull && waiting);
    if (!box.hidden) box.textContent = tr`Le nombre maximal d’œuvres enregistrées dans votre compte (${workMax()}) est atteint : supprimez des œuvres pour y enregistrer le travail en cours.`;
  }
  function scheduleCloudSync(delay) {
    workStatus();
    if (!signedIn() || !(pendingCloud || cloudQueue.length)) return;
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(syncCloud, delay === undefined ? CLOUD_DELAY : delay);
  }
  const held = (rec) => !!(cloudHold && rec && cloudHold.workId === rec.workId);
  async function syncCloud() {
    clearTimeout(cloudTimer);
    if (!signedIn() || state.restoring) return;
    if (cloudBusy) { cloudAgain = true; return; }
    cloudBusy = true;
    workStatus();
    try {
      const getBytes = (ref) => filesGet(ref).catch(() => null);
      // (la liste du compte, pour savoir ce qu'il contient déjà et s'il reste de la place)
      if (!cloudWorks && !cloudError) await loadCloudWorks();
      const blocked = new Set();
      cloudFull = false;
      while (true) {
        const ok = (r) => r && !held(r) && !blocked.has(r) && !ownedElsewhere(r.workId);
        const rec = ok(pendingCloud) ? pendingCloud : cloudQueue.find(ok);
        if (!rec) break;
        // une œuvre de plus alors que le compte est plein : elle attend qu'on fasse de la place
        if (cloudWorks && !inCloud(rec) && cloudWorks.filter((c) => !c.legacyDraft && !c.ordered).length >= workMax()) { blocked.add(rec); cloudFull = true; continue; }
        try { await window.Account.cloud.workPut(rec, getBytes, (n, total) => { if (cloudProgress) cloudProgress(rec, n, total); }); } catch (e) {
          // le serveur l'a déjà, dans un autre compte : elle y reste (pas de copie ici), et la ligne le dit
          if (e && e.code === 'foreign') {
            markForeign(rec.workId);
            if (pendingCloud === rec) pendingCloud = null;
            const k = cloudQueue.indexOf(rec);
            if (k >= 0) cloudQueue.splice(k, 1);
            continue;
          }
          throw e;
        }
        if (pendingCloud === rec) pendingCloud = null;
        const i = cloudQueue.indexOf(rec);
        if (i >= 0) cloudQueue.splice(i, 1);
        setSeen(rec.workId, rec.date);
        cloudFailed = false; cloudErrorText = '';
        cloudSent = rec;
        if (cloudWorks) {
          const c = cloudWorks.find((x) => x.workId === rec.workId);
          const info = { id: `cloud:${rec.workId}`, workId: rec.workId, name: rec.name, date: rec.date, thumb: rec.thumb, cloud: true, comp: { style: rec.comp.style, W: rec.comp.W, H: rec.comp.H }, nDrawings: rec.drawings.length, settings: { mode: rec.settings.mode, format: rec.settings.format } };
          if (c) Object.assign(c, info); else cloudWorks.unshift(info);
        }
        // l'ancienne œuvre en cours du compte (d'avant « Mes œuvres »), si c'est celle qu'on connaissait ici : remplacée
        if (rec.legacy || (state.workLegacy && rec.workId === state.workId)) await dropLegacyDraft();
      }
    } catch (e) {
      cloudFailed = true;
      cloudErrorText = String((e && (e.message || e.error_description || e.error)) || e || '').slice(0, 160);
      // (réseau coupé : le message habituel suffit ; un refus du serveur, lui, est dit tel quel)
      if (/failed to fetch|load failed|networkerror|network request failed|pas de réponse|timeout/i.test(cloudErrorText) || (typeof navigator !== 'undefined' && navigator.onLine === false)) cloudErrorText = '';
      console.warn('œuvre non envoyée dans le compte', e);
    } finally {
      cloudBusy = false;
      workStatus();
      renderSaved();
      if (cloudAgain) { cloudAgain = false; scheduleCloudSync(); }
      // (envoi manqué, réseau coupé : on réessaie de soi-même, sans attendre un nouveau changement)
      else if (cloudFailed && (pendingCloud || cloudQueue.length)) scheduleCloudSync(CLOUD_RETRY);
    }
  }
  // envoie tout de suite ce qui attend (après l'envoi déjà en cours, s'il y en a un) ; rend la main
  // une fois l'œuvre donnée partie, refusée ou en échec
  let cloudProgress = null; // (rec, n, total) : où en est l'envoi d'une œuvre (le panier l'affiche)
  async function sendNow(rec) {
    // (l'envoi en cours peut être long, une grande œuvre la première fois : on l'attend jusqu'à 10 minutes,
    // plutôt que d'envoyer une seconde fois les mêmes fichiers à côté)
    for (let i = 0; i < 6000 && cloudBusy; i++) await new Promise((r) => setTimeout(r, 100));
    if (seenOf(rec.workId)) return;
    await syncCloud();
  }
  // L'œuvre affichée part tout de suite dans le compte si elle n'y est pas encore (juste après la
  // connexion, son enregistrement n'est peut-être pas encore passé) : à l'ouverture de « Ajouter au
  // panier », et avant l'envoi de l'article, qui reprend alors ses fichiers au lieu de les renvoyer
  let workKick = null;
  const queuedWork = (id) => ((pendingCloud && pendingCloud.workId === id) ? pendingCloud : cloudQueue.find((r) => r.workId === id));
  function sendWorkNow() {
    if (!signedIn() || !state.workId || state.copyOf || seenOf(state.workId)) return Promise.resolve();
    if (!workKick) {
      const id = state.workId;
      const idle = async () => { for (let i = 0; i < 100 && draftBusy; i++) await new Promise((r) => setTimeout(r, 100)); };
      workKick = (async () => {
        await idle();
        if (!queuedWork(id) && id === state.workId) { clearTimeout(draftTimer); state.workPrint = null; await saveDraft(); await idle(); }
        const rec = queuedWork(id);
        if (rec) await sendNow(rec);
      })().catch((e) => console.warn('œuvre non envoyée dans le compte', e)).finally(() => { workKick = null; });
    }
    return workKick;
  }
  async function dropLegacyDraft() {
    state.workLegacy = false;
    const old = lsGet('atelier.brouillon-compte-vu');
    lsSet('atelier.brouillon-compte-vu', null); lsSet('atelier.brouillon-compte', null);
    if (!old || !cloudWorks) return;
    for (const c of cloudWorks.filter((x) => x.legacyDraft && x.date === old)) {
      try { await window.Account.cloud.del(c.id); if (cloudWorks) cloudWorks = cloudWorks.filter((x) => x !== c); } catch (e) { console.warn('ancienne œuvre en cours du compte non effacée', e); }
    }
  }
  // la page se ferme ou passe en arrière-plan : on n'attend pas le délai ; elle revient après une
  // absence : la date de l'œuvre affichée est relue (un autre appareil l'a peut-être changée)
  // (toute la liste du compte, pas seulement l'œuvre affichée : une œuvre faite sur un autre appareil
  // pendant ce temps y apparaît, sans recharger la page)
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (pendingCloud || cloudQueue.length) syncCloud(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= CLOUD_FRESH) refreshCloud(0);
  });
  // page rendue telle quelle par le navigateur (retour arrière, onglet rouvert sur iPhone)
  window.addEventListener('pageshow', (e) => { if (e.persisted) refreshCloud(0); });
  // la connexion revient : ce qui n'a pas pu partir part, et le compte est relu
  window.addEventListener('online', () => { if (pendingCloud || cloudQueue.length) scheduleCloudSync(1000); refreshCloud(CLOUD_FRESH); });
  // relit le compte (la liste, l'œuvre affichée, ce qui reste à envoyer) si sa dernière lecture a plus de minAge ms
  function refreshCloud(minAge) {
    if (!signedIn() || checking || cloudLoading || state.restoring || state.resuming) return;
    if (Date.now() - lastCloudRead < minAge) return;
    checkWorks();
  }
  // l'œuvre affichée a-t-elle changé dans le compte depuis la dernière version connue ici ?
  async function checkCurrentWork(remote) {
    const id = state.workId;
    if (!signedIn() || !id || state.copyOf || state.restoring || state.resuming) return;
    if (remote === undefined) { try { remote = await window.Account.cloud.workInfo(id); } catch (e) { return; } }
    if (!remote || !remote.date || state.workId !== id) return;
    const seen = seenOf(id);
    if (remote.date === seen) return;
    if (!seen && remote.date === state.workDate) { setSeen(id, remote.date); workStatus(); return; } // la même version (ici avant la connexion)
    if (cloudSent && cloudSent.workId === id && cloudSent.date === remote.date) return;
    showNewer({ workId: id, date: remote.date, device: remote.device || null });
  }
  function showNewer(h) {
    cloudHold = h;
    const box = $('work-newer');
    const where = deviceName(h.device);
    box.querySelector('span').textContent = where
      ? tr`Cette œuvre a été modifiée sur un autre appareil (${where}, ${clockText(h.date)}).`
      : tr`Cette œuvre a été modifiée sur un autre appareil (${clockText(h.date)}).`;
    box.hidden = false;
    workStatus();
  }
  function hideNewer() { cloudHold = null; if ($('work-newer')) $('work-newer').hidden = true; }
  // « Ouvrir cette version » : celle du compte remplace celle d'ici
  async function openNewer() {
    const h = cloudHold;
    if (!h) return;
    hideNewer();
    if (pendingCloud && pendingCloud.workId === h.workId) pendingCloud = null;
    clearTimeout(draftTimer); draftEpoch++;
    clearStage();
    state.resuming = true;
    let rec = null;
    try { rec = await restoreComposition(`cloud:${h.workId}`); } finally { state.resuming = false; }
    if (!rec || !state.comp) return;
    setWork(h.workId, rec.workName || rec.name, rec.date);
    setSeen(h.workId, rec.date);
    await saveDraft();
    saveStatus(tr('La version la plus récente de votre œuvre est ouverte.'));
    renderSaved();
    selectTab('compose-section');
  }
  // « Garder celle-ci » : celle d'ici remplace celle du compte
  function keepMine() {
    const h = cloudHold;
    if (!h) return;
    hideNewer();
    setSeen(h.workId, h.date);
    state.workPrint = null; state.workBaseline = false; // (envoyée telle quelle, à une nouvelle date)
    saveDraft();
  }
  if ($('work-newer-open')) $('work-newer-open').addEventListener('click', openNewer);
  // « Envoyer dans mon compte » : l'œuvre affichée part tout de suite (elle est relue telle qu'enregistrée ici)
  if ($('cloud-sync-send')) $('cloud-sync-send').addEventListener('click', async () => {
    if (!signedIn() || !state.workId) return;
    clearTimeout(draftTimer);
    while (draftBusy) await wait(100);
    state.workPrint = null; state.workBaseline = false; // (envoyée telle quelle, même sans changement depuis)
    await saveDraft();
    cloudFailed = false; cloudErrorText = '';
    await syncCloud();
  });
  if ($('work-newer-keep')) $('work-newer-keep').addEventListener('click', keepMine);

  // à l'arrivée et à la connexion : la liste du compte ; rien d'affiché ici (nouvel appareil) → la plus
  // récente se rouvre d'elle-même — à une nouvelle visite (lien depuis l'accueil, adresse tapée), on
  // demande d'abord, comme pour l'œuvre en cours d'ici, avant de télécharger quoi que ce soit ;
  // l'œuvre affichée a changé ailleurs → le bandeau ; les œuvres de ce navigateur qui ne sont pas
  // encore dans le compte y partent
  let checking = false;
  async function checkWorks(opts) {
    if (!signedIn() || checking) return;
    checking = true;
    try {
      await renderSaved({ refresh: true });
      if (!cloudWorks) return;
      // la liste lue maintenant : une déconnexion pendant les attentes ci-dessous remet cloudWorks à null
      const works = cloudWorks;
      await restoreChain; // la réouverture de l'œuvre d'ici, si elle est en cours
      const draft = await dbGet(DRAFT_ID).catch(() => null);
      if (!signedIn()) return; // (déconnecté entre-temps : plus rien à rapprocher du compte)
      const here = !!(draft && draft.drawings && draft.drawings.length) || (state.drawings.length > 0 && !onlySamples());
      const fresh = /[?&](nouveau|exemple)\b/.test(location.search) || ARRIVAL_TASK;
      if (!here && !fresh && lsGet(NEW_KEY) !== '1' && !state.drawings.length) {
        const latest = works.filter((c) => !c.ordered && !c.frozen).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
        if (latest) {
          const entry = { workId: latest.workId, cloud: latest };
          if (opts && opts.arrival && newVisit()) { offerResume(latest, () => openWork(entry)); return; }
          await openWork(entry);
          return;
        }
      }
      // l'ancienne œuvre en cours d'ici et celle du compte (d'avant « Mes œuvres ») ne font qu'une
      if (state.workLegacy && state.workId) {
        const old = works.find((c) => c.legacyDraft);
        if (old && old.date !== lsGet('atelier.brouillon-compte-vu')) { state.workLegacy = false; } // (une autre version : les deux restent)
      }
      const cur = state.workId && works.find((c) => c.workId === state.workId);
      if (cur) await checkCurrentWork({ date: cur.date, device: cur.device });
      // les œuvres d'ici pas encore dans le compte (faites hors connexion, ou avant de se connecter)
      const locals = (await dbAll().catch(() => [])).filter((r) => r.work && r.workId && UUID.test(r.workId));
      locals.forEach((r) => {
        if (ownedElsewhere(r.workId)) return; // (à un autre compte de cet appareil : elle y reste)
        const c = works.find((x) => x.workId === r.workId), seen = seenOf(r.workId);
        if ((!c && !seen) || (c && c.date === seen && r.date !== seen)) { if (!cloudQueue.some((q) => q.workId === r.workId)) cloudQueue.push(r); }
      });
      if (state.workId && !state.copyOf && !cur && !seenOf(state.workId) && !ownedElsewhere(state.workId) && !pendingCloud) { state.workPrint = null; state.workBaseline = false; scheduleDraft(); }
      if (cloudQueue.length || pendingCloud) scheduleCloudSync(1000);
    } finally { checking = false; workStatus(); }
  }

  // La composition courante, sérialisée : dessins (images d'origine et réglages) et mise en place.
  const HD_SAVE = 3508; // page de PDF sauvegardée à 300 dpi sur un A4
  async function sourceBytes(d) {
    const src = d.source;
    // (l'image d'origine, sans ses métadonnées : position GPS, date, appareil ; voir stripMetadata)
    if (src && src.file && src.file.type && src.file.type.startsWith('image/') && !isHeic(src.file)) return { data: stripMetadata(await src.file.arrayBuffer()), type: src.file.type };
    // une photo HEIC est sauvegardée en JPEG (lisible partout, y compris sur un autre ordinateur),
    // convertie une seule fois
    if (d.savedJpeg) return d.savedJpeg;
    if (src && src.file) {
      try {
        const heic = isHeic(src.file);
        const r = await renderSource(src, Math.min(HD_SOURCE_MAX(), HD_SAVE, heic ? 3000 : Infinity));
        const blob = await toBlob(r.canvas, 'image/jpeg', heic ? 0.9 : 0.92);
        const out = { data: await blob.arrayBuffer(), type: 'image/jpeg' };
        if (heic) d.savedJpeg = out;
        return out;
      } catch (e) { console.warn('source haute définition illisible, image de travail sauvegardée', e); }
    }
    const blob = await toBlob((await originalOf(d)) || d.analysis.page, 'image/jpeg', 0.92);
    return { data: await blob.arrayBuffer(), type: 'image/jpeg' };
  }
  async function editOf(p, d) {
    const page = d.analysis.page;
    const m = Extract.makeCanvas(p.canvas.width, p.canvas.height);
    const ctx = m.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, m.width, m.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(p.canvas, 0, 0);
    const blob = await toBlob(m, 'image/png');
    return { src: { x: p.src.x, y: p.src.y, w: p.src.w, h: p.src.h }, pageW: page.width, pageH: page.height, fp: pagePrint(page), mask: await blob.arrayBuffer() };
  }
  // Empreinte d'une page (16 × 16 niveaux de gris) : vérifie qu'une page relue est bien la même.
  function pagePrint(page) {
    const c = Extract.makeCanvas(16, 16);
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(page, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data, out = [];
    for (let i = 0; i < d.length; i += 4) out.push(Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]));
    return out;
  }
  // La retouche sauvegardée peut-elle être rejouée sur cette page ? Même cadrage (proportions) et,
  // si l'empreinte est connue, même contenu. Sinon elle tomberait à côté du dessin.
  function sameEditPage(page, e) {
    if (Math.abs(page.width / page.height - e.pageW / e.pageH) > 0.01) return false;
    if (!e.fp) return true;
    const fp = pagePrint(page);
    let diff = 0;
    for (let i = 0; i < fp.length; i++) diff += Math.abs(fp[i] - e.fp[i]);
    return diff / fp.length < 10;
  }
  // Rejoue une retouche sauvegardée sur la pièce réimportée : la page (peut-être à une autre
  // résolution) est recoupée à l'endroit retouché, puis masquée par la transparence sauvegardée.
  async function applySavedEdit(p, d, e) {
    const page = d.analysis.page;
    if (!sameEditPage(page, e)) throw new Error(tr('le dessin relu ne correspond plus à la page retouchée'));
    const K = page.width / e.pageW;
    const bw = Math.max(1, Math.round(e.src.w * K)), bh = Math.max(1, Math.round(e.src.h * K));
    const crop = Extract.makeCanvas(bw, bh);
    crop.getContext('2d').drawImage(page, e.src.x * K, e.src.y * K, e.src.w * K, e.src.h * K, 0, 0, bw, bh);
    const img = Extract.enhance(crop, p.src && p.src.paper);
    const mask = await createImageBitmap(new Blob([e.mask], { type: 'image/png' }));
    const ctx = img.getContext('2d');
    ctx.globalCompositeOperation = 'destination-in';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(mask, 0, 0, bw, bh);
    ctx.globalCompositeOperation = 'source-over';
    // carte de clic à la finesse de la pièce d'origine
    const ratio = p.hit && p.src ? p.hit.w / p.src.w : 0.3;
    const hw = Math.max(4, Math.round(bw * ratio)), hh = Math.max(4, Math.round(bh * ratio));
    const hc = Extract.makeCanvas(hw, hh);
    const hctx = hc.getContext('2d', { willReadFrequently: true });
    hctx.drawImage(mask, 0, 0, hw, hh);
    const hd = hctx.getImageData(0, 0, hw, hh).data;
    const hit = new Uint8Array(hw * hh);
    for (let i = 0; i < hit.length; i++) hit[i] = hd[i * 4 + 3] > 127 ? 1 : 0;
    if (mask.close) mask.close();
    p.canvas = img;
    p.hit = { w: hw, h: hh, data: hit };
    p.src = { x: e.src.x * K, y: e.src.y * K, w: bw, h: bh, paper: p.src && p.src.paper };
    p.edited = true;
    p.thumb = thumbOf(p.canvas, 120, true);
  }
  // clé de l'image d'un dessin dans le magasin du brouillon (fichier + page)
  const draftKey = (d) => (d.fileKey ? `${d.fileKey}#${(d.source && d.source.index) || 0}` : `dessin-${d.id}`);
  let storedKeys = null; // clés déjà écrites (relues une fois au premier brouillon)

  /*
   * Découpes autonomes. Une sauvegarde garde, pour chaque dessin, sa page de travail (JPEG) et la
   * découpe de chaque pièce : son masque (la transparence de la pièce), rangé avec les autres dans une
   * ou plusieurs planches PNG. À la réouverture, les pièces sont rebâties depuis la page et les
   * masques : exactement celles qui avaient été posées, quelle que soit la découpe automatique du
   * moment. (Avant, le dessin était réanalysé et les pièces retrouvées par leur rang : une découpe
   * automatique améliorée entre-temps mélangeait les pièces de l'œuvre.)
   */
  const ATLAS_W = 2048, ATLAS_AREA = 6e6; // planches bornées (Safari limite la surface d'un canevas)
  // rangement en étagères : pièces de la plus haute à la plus basse, posées de gauche à droite
  function packMasks(pieces) {
    const order = pieces.map((p, k) => k).sort((a, b) => pieces[b].canvas.height - pieces[a].canvas.height);
    const atlases = [], at = new Array(pieces.length);
    let cur = null;
    const open = () => { cur = { w: 0, h: 0, x: 0, y: 0, rowH: 0, items: [] }; atlases.push(cur); };
    open();
    for (const k of order) {
      const c = pieces[k].canvas, w = c.width, h = c.height;
      if (cur.x + w > Math.max(ATLAS_W, w)) { cur.y += cur.rowH; cur.x = 0; cur.rowH = 0; }
      if (cur.items.length && (cur.y + h) * Math.max(cur.w, w) > ATLAS_AREA) open();
      cur.items.push({ k, x: cur.x, y: cur.y });
      at[k] = [atlases.length - 1, cur.x, cur.y];
      cur.x += w; cur.rowH = Math.max(cur.rowH, h); cur.w = Math.max(cur.w, cur.x); cur.h = cur.y + cur.rowH;
    }
    const canvases = atlases.filter((a) => a.items.length).map((a) => {
      const c = Extract.makeCanvas(a.w, a.h), ctx = c.getContext('2d');
      a.items.forEach((it) => ctx.drawImage(pieces[it.k].canvas, it.x, it.y));
      // la planche ne garde que la transparence (noir partout) : PNG léger
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, c.width, c.height);
      return c;
    });
    return { atlases: canvases, at };
  }
  // la page et les planches d'un dessin, encodées une fois par état de ses pièces (brouillon fréquent)
  const pageJpegs = new WeakMap();
  async function savedOf(d, refs) {
    const a = d.analysis, pieces = a.pieces || [];
    const sig = [a.page].concat(pieces.map((p) => p.canvas));
    const c = d.savedPack;
    if (!(c && c.sig.length === sig.length && c.sig.every((x, i) => x === sig[i]))) {
      // (les sujets d'une même feuille ont la même page : encodée une fois, mêmes octets)
      let pageData = pageJpegs.get(a.page);
      if (!pageData) { pageData = await (await toBlob(a.page, 'image/jpeg', 0.92)).arrayBuffer(); pageJpegs.set(a.page, pageData); }
      const packed = packMasks(pieces);
      const atlases = [];
      for (const pc of packed.atlases) { const b = await toBlob(pc, 'image/png'); atlases.push({ w: pc.width, h: pc.height, data: await b.arrayBuffer() }); Extract.release(pc); }
      d.savedPack = { sig, id: packId(), page: { w: a.page.width, h: a.page.height, data: pageData }, atlases, at: packed.at };
    }
    const pk = d.savedPack;
    const meta = {
      v: 1, pack: pk.id, deg: d.orientDeg || 0, kind: a.kind, part: d.part || null, paper: (a.cut && a.cut.paper) || a.paper || null, paperFrac: a.paperFrac === undefined ? null : a.paperFrac,
      photo: d.photo ? { kind: d.photo.kind || null, sheet: !!d.photo.sheet } : null,
      pieces: pieces.map((p, k) => ({
        at: pk.at[k], w: p.canvas.width, h: p.canvas.height,
        src: { x: p.src.x, y: p.src.y, w: p.src.w, h: p.src.h, paper: p.src.paper || null },
        hit: p.hit ? [p.hit.w, p.hit.h] : null, frac: p.frac, colorful: p.colorful, inkSat: p.inkSat || 0, inkDark: p.inkDark || 0, color: p.color || null, base: p.base === undefined ? null : p.base,
        object: !!p.object, edited: !!p.edited,
      })),
    };
    if (refs) {
      // brouillon : les octets vont dans le magasin des images, une fois par état (clé propre à chaque
      // découpe, gardée d'une réouverture à l'autre : rien n'est réécrit ni renvoyé pour rien)
      const key = `${draftKey(d)}#decoupe-${pk.id}`;
      if (!storedKeys.has(key)) { await filesPut(key, { page: pk.page.data, atlases: pk.atlases.map((x) => x.data) }); storedKeys.add(key); }
      return Object.assign(meta, { ref: key, page: { w: pk.page.w, h: pk.page.h }, atlases: pk.atlases.map((x) => ({ w: x.w, h: x.h })) });
    }
    return Object.assign(meta, { page: pk.page, atlases: pk.atlases });
  }
  const savedRef = (sd) => (sd && sd.saved && sd.saved.ref) || null;
  const packId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  // brouillon ou panier : les octets de la page et des planches, rangés à part, sont remis dans l'enregistrement
  async function loadSavedRef(sd) {
    if (sd.saved && sd.saved.ref && !sd.saved.page.data) {
      const pk = await filesGet(sd.saved.ref).catch(() => null);
      if (pk && pk.page) { sd.saved.page.data = pk.page; (sd.saved.atlases || []).forEach((at, j) => { at.data = pk.atlases[j]; }); }
    }
    if (sd.saved && !(sd.saved.page && sd.saved.page.data)) sd.saved = null;
    if (sd.saved) delete sd.saved.ref;
  }
  async function canvasFrom(data, type) {
    const b = await createImageBitmap(new Blob([data], { type }));
    const c = Extract.makeCanvas(b.width, b.height);
    c.getContext('2d').drawImage(b, 0, 0);
    if (b.close) b.close();
    return c;
  }
  // l'analyse d'un dessin rebâtie depuis sa sauvegarde : page, pièces (image de la page sous le masque).
  // maxLong : grand côté maximal pour cet appareil ; une page sauvegardée plus grande (faite sur
  // ordinateur) est réduite, et ses pièces, masques et repères avec elle (facteur k)
  // pagesRead : les pages déjà relues pendant cette réouverture (mêmes octets : une seule page)
  async function restoreAnalysis(sv, maxLong, pagesRead) {
    let key = null;
    if (pagesRead && window.crypto && crypto.subtle) {
      try {
        const buf = sv.page.data.arrayBuffer ? await sv.page.data.arrayBuffer() : sv.page.data;
        const h = await crypto.subtle.digest('SHA-1', buf);
        key = `${buf.byteLength}:${Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('')}@${maxLong}`;
      } catch (e) { key = null; }
    }
    let page, k = 1;
    const seen = key && pagesRead.get(key);
    if (seen) ({ page, k } = seen);
    else {
      page = await canvasFrom(sv.page.data, 'image/jpeg');
      const long = Math.max(page.width, page.height);
      if (maxLong > 0 && long > maxLong * 1.05) {
        k = maxLong / long;
        const small = Extract.scaleTo(page, maxLong);
        Extract.release(page);
        page = small;
      }
      if (key) pagesRead.set(key, { page, k });
    }
    const atlases = [];
    for (const at of sv.atlases || []) atlases.push(await canvasFrom(at.data, 'image/png'));
    const paper = sv.paper || null;
    const pieces = [];
    for (const q of sv.pieces || []) {
      const [ai, ax, ay] = q.at, w = Math.max(1, Math.round(q.w * k)), h = Math.max(1, Math.round(q.h * k));
      const mask = Extract.makeCanvas(w, h);
      const mctx = mask.getContext('2d');
      mctx.imageSmoothingQuality = 'high';
      mctx.drawImage(atlases[ai], ax, ay, q.w, q.h, 0, 0, w, h);
      const crop = Extract.makeCanvas(w, h);
      crop.getContext('2d').drawImage(page, q.src.x * k, q.src.y * k, q.src.w * k, q.src.h * k, 0, 0, w, h);
      const img = Extract.enhance(crop, q.src.paper || paper);
      Extract.release(crop);
      const ctx = img.getContext('2d');
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      const hw = Math.max(4, Math.round(q.hit ? q.hit[0] * k : w * 0.3)), hh = Math.max(4, Math.round(q.hit ? q.hit[1] * k : h * 0.3));
      const hc = Extract.makeCanvas(hw, hh);
      const hctx = hc.getContext('2d', { willReadFrequently: true });
      hctx.drawImage(mask, 0, 0, hw, hh);
      const hd = hctx.getImageData(0, 0, hw, hh).data;
      const hit = new Uint8Array(hw * hh);
      for (let i = 0; i < hit.length; i++) hit[i] = hd[i * 4 + 3] > 127 ? 1 : 0;
      Extract.release(hc); Extract.release(mask);
      const src = { x: q.src.x * k, y: q.src.y * k, w: q.src.w * k, h: q.src.h * k };
      if (q.src.paper) src.paper = q.src.paper;
      pieces.push({ canvas: img, hit: { w: hw, h: hh, data: hit }, frac: q.frac, colorful: q.colorful, inkSat: q.inkSat || 0, inkDark: q.inkDark || 0, color: q.color || [200, 200, 200], base: q.base === null ? undefined : q.base, object: q.object || undefined, edited: !!q.edited, src });
    }
    atlases.forEach((c) => Extract.release(c));
    const a = { page, paper, kind: sv.kind || 'cutout', pieces: pieces.length ? pieces : null, texture: null, paperFrac: sv.paperFrac === null ? undefined : sv.paperFrac, photo: sv.photo || null };
    if (paper) a.cut = { paper };
    return a;
  }
  // la page droite d'un dessin dont la sauvegarde est déjà tournée (sa découpe sera refaite si l'orientation change)
  function unrotatedBase(a, deg) {
    return { page: Extract.rotateCanvas(a.page, (360 - deg) % 360), paper: a.paper, kind: a.kind, pieces: null, texture: null, paperFrac: a.paperFrac, photo: a.photo, cut: a.cut };
  }
  /*
   * opts.refs (brouillon) : chaque image n'est écrite qu'une fois dans FILES_STORE, le brouillon ne
   * garde que sa clé ; une composition sauvegardée garde ses images avec elle.
   */
  async function snapshotComposition(name, opts) {
    const refs = !!(opts && opts.refs);
    if (refs && !storedKeys) storedKeys = new Set(await filesKeys().catch(() => []));
    const comp = (opts && opts.comp) || state.comp;
    const drawings = [];
    for (const d of state.drawings) {
      // image stockée en octets bruts (ArrayBuffer) : les Blob relus depuis IndexedDB sont
      // parfois vides ou illisibles sur certains navigateurs (Safari notamment). On garde la source
      // en haute définition : le fichier image tel quel, ou la page du PDF rendue à 300 dpi (A4).
      let data = null, type = null, ref = null;
      if (refs) {
        ref = draftKey(d);
        if (!storedKeys.has(ref)) {
          const b = await sourceBytes(d);
          await filesPut(ref, b);
          storedKeys.add(ref);
        }
      } else ({ data, type } = await sourceBytes(d));
      // la page de travail et la découpe de chaque pièce (retouches comprises) : voir savedOf
      const saved = await savedOf(d, refs);
      drawings.push({
        name: d.name, data, type, ref, role: roleOf(d), sizeCm: d.sizeCm, orient: d.orient, turn: d.autoTurn || 0, photoMode: d.photoMode, tone: hasTone(d) ? d.tone : null, work: d.srcLong,
        enabled: (d.analysis.pieces || []).map((p) => !!p.enabled), ai: d.ai || null,
        pieceAi: (d.analysis.pieces || []).map((p) => p.ai || null),
        saved,
        cut: d.cutPrefs || null,
        crop: d.crop || null,
        sheetKey: d.sheetKey || null,
        part: d.part || null,
        // taille pas encore vérifiée (voir renderSizeGate) ; la feuille d'origine des sujets d'une page découpée
        sizeMode: d.sizeMode === 'auto' ? 'auto' : 'manual', uncertain: !!d.uncertain,
        sheet: d.sheet ? { id: d.sheet.id || (d.sheet.id = packId()), name: d.sheet.name, sizeCm: d.sheet.sizeCm, sizeMode: d.sheet.sizeMode, uncertain: !!d.sheet.uncertain, origLong: d.sheet.origLong, origShort: d.sheet.origShort, physCm: d.sheet.physCm || null, physSource: d.sheet.physSource || null } : null,
      });
    }
    const idx = (d) => state.drawings.indexOf(d);
    const texOwner = (L) => { const d = pageDrawing(L); return d ? state.drawings.indexOf(d) : -1; };
    const pick = (L, keys) => { const o = {}; keys.forEach((k) => { if (L[k] !== undefined) o[k] = L[k]; }); return o; };
    const items = [];
    for (const L of comp.items) {
      const p = L.piece, orig = p.copyOf || p;
      const it = Object.assign({ d: idx(p.drawing), p: p.drawing.analysis.pieces.indexOf(orig) }, pick(L, ['x', 'y', 'w', 'h', 'rot', 'flip', 'scale', 'plan', 'frame']));
      if (p.copyOf) it.copy = { edit: p.canvas !== orig.canvas ? await editOf(p, p.drawing) : null };
      items.push(it);
    }
    const bg = comp.bg.map((L) => Object.assign({ d: L.paper ? -1 : texOwner(L) }, pick(L, ['paper', 'panel', 'scrap', 'patch', 'whole', 'x', 'y', 'w', 'h', 'rot', 'flip', 'sx', 'sy', 'sw', 'sh', 'clip', 'pageW', 'pageH', 'scale', 'plan', 'frame'])));
    const compData = Object.assign(pick(comp, ['W', 'H', 'ground', 'groundName', 'style', 'frames', 'tiles', 'frameWidth', 'frameColor', 'paint', 'reduced', 'kept', 'total', 'lead', 'lines', 'f', 'scale', 'fill']), { items, bg });
    return {
      id: Date.now(), v: 2, name, date: new Date().toISOString(), thumb: thumbOfComp(comp),
      settings: { mode: modeOf(), format: $('format').value, formatManual: !!state.formatManual, mat: printMat(), orient: canvasOrient(), ground: state.ground, density: $('density').value, title: state.title || '', titles: state.titles || null },
      drawings, comp: compData,
    };
  }

  // Mes œuvres : celles de ce navigateur et, connecté, celles du compte (une seule entrée par œuvre,
  // la version la plus récente fait foi) ; l'œuvre affichée en tête
  // La liste s'affiche tout de suite avec ce qu'on a (ce navigateur, la dernière liste du compte), puis
  // de nouveau quand le compte a répondu ; une lecture du compte à la fois, par pages de 12 œuvres (des
  // plus récentes aux plus anciennes), chacune affichée dès qu'elle arrive, 25 s au plus par page
  // (réseau mobile faible, compte aux nombreuses œuvres : une seule lecture de tout le compte restait
  // sans réponse et laissait la liste vide) ; en échec, un mot le dit, avec « Réessayer », et les
  // œuvres déjà lues restent
  const CLOUD_PAGE = 12;
  let renderSeq = 0, cloudLoading = null, cloudError = '';
  function loadCloudWorks() {
    if (cloudLoading) return cloudLoading;
    const timed = (p) => Promise.race([p, wait(25000).then(() => { throw new Error(tr('pas de réponse')); })]);
    cloudLoading = (async () => {
      const got = [];
      try {
        // les œuvres de plus de 60 jours sont effacées du compte avant la lecture
        try { await timed(window.Account.cloud.prune()); } catch (e) { console.warn('purge des œuvres anciennes', e); }
        for (let from = 0; ; from += CLOUD_PAGE) {
          const page = await timed(window.Account.cloud.list(from, CLOUD_PAGE));
          got.push(...page);
          cloudWorks = got.slice();
          cloudError = '';
          if (page.length < CLOUD_PAGE) { lastCloudRead = Date.now(); break; }
          drawSaved(await readLocals()); // (les premières œuvres, sans attendre les suivantes)
        }
      } catch (e) {
        console.error(e);
        cloudError = (e && e.message) || String(e);
        if (got.length) cloudWorks = got.slice();
      }
    })().finally(() => { cloudLoading = null; });
    return cloudLoading;
  }
  const readLocals = async () => { try { return (await dbAll()).filter((r) => !r.cart && !r.copy && r.drawings && r.drawings.length); } catch (e) { console.error(e); return []; } };
  async function renderSaved(opts) {
    if (!$('saved-list')) return;
    const seq = ++renderSeq;
    const signed = signedIn();
    if (!signed) { cloudWorks = null; cloudError = ''; }
    const loading = signed && ((opts && opts.refresh) || (!cloudWorks && !cloudError)) ? loadCloudWorks() : null;
    const locals = await readLocals();
    if (seq === renderSeq) drawSaved(locals);
    if (loading) {
      await loading;
      drawSaved(await readLocals()); // (toujours : une liste dessinée entre-temps n'avait pas la réponse du compte)
    }
  }
  // « Reprendre une œuvre » (au-dessus de « Commencer une nouvelle œuvre ») dès qu'il y a une autre œuvre
  // enregistrée que celle en cours, ou la liste de l'administrateur. Téléphone : il descend jusqu'à
  // Mes œuvres (et Toutes les œuvres), affichées sous les choix d'import ; ordinateur : il déplie
  // Mes œuvres, juste en dessous
  let savedOthers = 0;
  function syncResumeSaved() {
    const b = $('resume-saved');
    if (b) b.hidden = !(savedOthers > 0 || ($('admin-box') && !$('admin-box').hidden));
  }
  function revealSaved() {
    const sec = $('saved-section'), panel = document.querySelector('.panel');
    if (!sec) return;
    if (sec._expand) sec._expand();
    requestAnimationFrame(() => {
      if (panel && panel.classList.contains('tabbed')) panel.scrollTo({ top: panel.scrollTop + sec.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8, behavior: 'smooth' });
      else sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }
  if ($('resume-saved')) $('resume-saved').addEventListener('click', revealSaved);
  function drawSaved(locals) {
    const box = $('saved-list');
    const signed = signedIn();
    const byId = new Map();
    const entry = (id) => { if (!byId.has(id)) byId.set(id, { workId: id }); return byId.get(id); };
    locals.forEach((r) => { const e = entry(r.workId || String(r.id)); if (r.id === DRAFT_ID || !e.local) e.local = r; });
    (cloudWorks || []).forEach((c) => { entry(c.workId).cloud = c; });
    const shown = state.drawings.length > 0 && !onlySamples() && !state.copyOf;
    const list = [...byId.values()].map((e) => {
      const info = e.cloud && (!e.local || new Date(e.cloud.date) > new Date(e.local.date)) ? e.cloud : e.local;
      return Object.assign(e, {
        info, current: shown && e.workId === state.workId, ordered: !!(e.cloud && e.cloud.ordered),
        frozen: !!((e.cloud && e.cloud.frozen) || (e.local && e.local.frozen)),
        nDrawings: info.nDrawings !== undefined ? info.nDrawings : info.drawings.length,
      });
    });
    list.sort((a, b) => (b.current - a.current) || new Date(b.info.date) - new Date(a.info.date));
    $('saved-count').textContent = list.length ? `(${list.length})` : '';
    savedOthers = list.filter((e) => !e.current).length;
    syncResumeSaved();
    if ($('saved-empty')) $('saved-empty').hidden = !!list.length || !!cloudLoading;
    box.innerHTML = '';
    // le compte en cours de lecture, ou illisible (avec « Réessayer »)
    if (signed && (cloudLoading || cloudError)) {
      const note = document.createElement('p');
      note.className = 'hint saved-cloud';
      note.textContent = cloudLoading ? tr('Lecture des œuvres de votre compte…') : tr`Les œuvres de votre compte n’ont pas pu être lues (${cloudError}).`;
      if (!cloudLoading) {
        const again = document.createElement('button');
        again.type = 'button'; again.className = 'link'; again.textContent = tr('Réessayer');
        again.onclick = () => renderSaved({ refresh: true });
        note.append(' ', again);
      }
      box.appendChild(note);
    }
    list.forEach((e) => { try { drawEntry(box, e, signed); } catch (err) { console.error('œuvre non affichée', err); } });
    savedFull();
  }
  function drawEntry(box, e, signed) {
    const rec = e.info, comp = rec.comp || {};
    const el = document.createElement('div');
    el.className = `saved${e.current ? ' current' : ''}`;
    const st = STYLES.find((x) => x.id === comp.style);
    const tags = [
      e.current ? `<span class="saved-tag on">${tr('en cours')}</span>` : '',
      e.ordered ? `<span class="saved-tag">${tr('commandée')}</span>` : '',
      e.frozen && !e.ordered ? `<span class="saved-tag">${tr('enregistrée')}</span>` : '',
      signed && !e.cloud && !e.current ? `<span class="saved-tag">${tr('sur cet appareil')}</span>` : '',
    ].join('');
    // le type d'œuvre (une œuvre d'avant les deux ateliers : imprimée si elle est sur un cadre)
    const sv = rec.settings || {};
    const mode = MODES.includes(sv.mode) ? sv.mode : sv.format && String(sv.format).startsWith('cadre:') ? 'impression' : 'toile';
    const kind = `<b class="saved-mode">${mode === 'impression' ? tr('Création imprimée') : tr('Collage des originaux')}</b>`;
    const meta = [kind, st ? st.name : esc(comp.style || ''), e.nDrawings ? tr`${e.nDrawings} dessins` : '', comp.W ? `${fmt(comp.W)} × ${fmt(comp.H)} cm` : '', clockText(rec.date)].filter(Boolean).join(' · ');
    el.innerHTML = `<img src="${safeData(rec.thumb)}" alt=""><div><p class="saved-name"><span>${esc(rec.name)}</span>${tags}</p><p class="saved-meta">${meta}</p></div><span class="saved-actions">${signed && (e.cloud || e.current) ? `<button class="saved-share" title="${tr('Partager')}" aria-label="${tr('Partager')}"><svg class="ico"><use href="#i-share"/></svg></button>` : ''}<button class="saved-ren" title="${tr('Renommer')}" aria-label="${tr('Renommer')}"><svg class="ico"><use href="#i-pen"/></svg></button><button class="saved-del" title="${tr('Supprimer')}" aria-label="${tr('Supprimer')}"><svg class="ico"><use href="#i-trash"/></svg></button></span>`;
    // renommer : le nom devient un champ, Entrée ou un clic ailleurs valide, Échap annule
    el.querySelector('.saved-ren').onclick = (ev) => {
      ev.stopPropagation();
      const span = el.querySelector('.saved-name span');
      if (!span) return;
      const inp = document.createElement('input');
      inp.type = 'text'; inp.className = 'saved-rename'; inp.value = rec.name; inp.maxLength = 80;
      inp.setAttribute('aria-label', tr('Nom de l’œuvre'));
      let done = false;
      const finish = (ok) => { if (done) return; done = true; if (ok) renameWork(e, inp.value); else renderSaved(); };
      inp.onkeydown = (k) => { if (k.key === 'Enter') { k.preventDefault(); finish(true); } else if (k.key === 'Escape') { k.preventDefault(); finish(false); } };
      inp.onblur = () => finish(true);
      ['click', 'pointerdown', 'mousedown'].forEach((t) => inp.addEventListener(t, (k) => k.stopPropagation()));
      span.replaceWith(inp);
      inp.focus(); inp.select();
    };
    const share = el.querySelector('.saved-share');
    if (share) share.onclick = (ev) => { ev.stopPropagation(); openShare(e); };
    // suppression en deux temps, sans boîte de dialogue : un premier clic demande confirmation
    const del = el.querySelector('.saved-del');
    del.onclick = async (ev) => {
      ev.stopPropagation();
      if (!del.classList.contains('confirm')) { del.classList.add('confirm'); del.innerHTML = tr('Supprimer ?'); setTimeout(() => { del.classList.remove('confirm'); del.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>'; }, 4000); return; }
      el.hidden = true; // (la ligne part tout de suite ; la liste est refaite dès l'effacement sur l'appareil)
      await deleteWork(e);
    };
    const open = () => openWork(e, el);
    el.onclick = open;
    // au clavier : un bouton qui couvre la fiche (ouvrir l'œuvre), à côté de celui qui la supprime
    // (pas de bouton dans un bouton)
    const hit = document.createElement('button');
    hit.type = 'button';
    hit.className = 'saved-open';
    hit.setAttribute('aria-label', tr`Ouvrir « ${rec.name} »`);
    el.prepend(hit);
    box.appendChild(el);
  }
  // renommée partout : l'enregistrement de cet appareil, l'œuvre affichée (son titre), et sa ligne du compte
  async function renameWork(e, name) {
    name = String(name || '').trim().slice(0, 80);
    if (!name || name === e.info.name) { renderSaved(); return; }
    try {
      const touch = async (rec) => { if (!rec) return; rec.name = name; rec.workName = name; await dbPut(rec); };
      if (e.local) await touch(e.local);
      const draft = await dbGet(DRAFT_ID).catch(() => null);
      if (draft && draft.workId === e.workId && !(e.local && e.local.id === DRAFT_ID)) await touch(draft);
      if (e.current) { state.workName = name; state.title = name; state.titles = null; scheduleDraft(); }
      if (e.cloud && signedIn()) { await window.Account.cloud.rename(e.cloud.id, name); (cloudWorks || []).forEach((c) => { if (c.workId === e.workId) c.name = name; }); }
      e.info.name = name;
      savedStatus('');
    } catch (err) { console.error(err); savedStatus(tr`Impossible de renommer : ${err.message}`); }
    renderSaved();
  }
  // supprimée partout : dans ce navigateur et dans le compte ; l'œuvre affichée laisse la place à une nouvelle.
  // La liste suit tout de suite (la ligne disparaît au clic) ; l'effacement dans le compte (plusieurs
  // allers-retours avec le serveur) et le ménage des images se font ensuite, sans faire attendre ; s'il
  // échoue, l'œuvre revient dans la liste avec le message.
  async function deleteWork(e) {
    const removed = (cloudWorks || []).filter((c) => c.workId === e.workId);
    if (cloudWorks) cloudWorks = cloudWorks.filter((c) => c.workId !== e.workId);
    try {
      if (e.current) {
        await startOver({ discard: true });
        if (!mobileQuery.matches && $('saved-section')._expand) $('saved-section')._expand(); // (la liste reste ouverte)
      }
      const draft = await dbGet(DRAFT_ID).catch(() => null);
      if (draft && draft.workId === e.workId) await dbDel(DRAFT_ID);
      if (e.local && e.local.id !== DRAFT_ID) await dbDel(e.local.id);
      await dbDel(e.workId).catch(() => {});
      if (pendingCloud && pendingCloud.workId === e.workId) pendingCloud = null;
      for (let i = cloudQueue.length - 1; i >= 0; i--) if (cloudQueue[i].workId === e.workId) cloudQueue.splice(i, 1);
      setSeen(e.workId, null);
    } catch (err) { console.error(err); savedStatus(tr`Suppression impossible : ${err.message}`); }
    renderSaved();
    try {
      if (e.cloud && signedIn()) await window.Account.cloud.del(e.cloud.id);
      // de la place dans le compte : l'œuvre qui attendait y part
      if (cloudFull && signedIn()) scheduleCloudSync(300);
    } catch (err) {
      console.error(err);
      if (removed.length) cloudWorks = (cloudWorks || []).concat(removed.filter((c) => !(cloudWorks || []).some((x) => x.workId === c.workId)));
      savedStatus(tr`Suppression impossible : ${err.message}`);
      renderSaved();
    }
    pruneFiles().catch((err) => console.warn('ménage des images', err));
  }

  /*
   * Administration (compte administrateur seulement, voir Account.isAdmin et supabase/schema.sql) :
   * « Toutes les œuvres », les œuvres de tous les autres comptes, groupées par compte (e-mail), en
   * lecture seule. Ouvrir une œuvre la rouvre en copie dans le compte de l'administrateur (comme une
   * œuvre figée) : l'original n'est ni modifié ni effacé.
   */
  const adminStatus = (t) => { const el = $('admin-status'); if (!el) return; el.textContent = t || ''; el.hidden = !t; };
  let adminRun = 0; // (seule la dernière lecture lancée met la vue à jour)
  async function renderAdmin() {
    const box = $('admin-box'), list = $('admin-list');
    const A = window.Account;
    // (l'administrateur seulement : les commandes se gèrent sur la page du site gestion-commandes.html)
    if (!box || !(A && A.enabled && A.user() && A.isAdmin && A.isAdmin())) { if (box) box.hidden = true; syncResumeSaved(); return; }
    box.hidden = false;
    syncResumeSaved();
    const run = ++adminRun;
    const mfa = $('admin-mfa');
    // jamais bloquée sur « Lecture… » : sans réponse en 30 s, un message et « Réessayer »
    let timer = 0;
    const timed = (p) => Promise.race([p, new Promise((_, ko) => { timer = setTimeout(() => ko(new Error(tr('pas de réponse du serveur en 30 secondes'))), 30000); })]).finally(() => clearTimeout(timer));
    const failed = (e) => {
      if (run !== adminRun) return;
      console.error(e);
      adminStatus(tr`Œuvres indisponibles : ${e.message}`);
      const el = $('admin-status'), again = document.createElement('button');
      again.type = 'button'; again.className = 'link'; again.textContent = tr('Réessayer');
      again.onclick = () => renderAdmin();
      el.append(' ', again);
    };
    // le serveur n'ouvre rien sans la double authentification : on la demande d'abord
    let st;
    try { st = A.mfaState ? await timed(A.mfaState()) : 'ok'; } catch (e) { failed(e); return; }
    if (run !== adminRun) return;
    if (st !== 'ok') {
      list.innerHTML = ''; $('admin-count').textContent = ''; $('admin-more').hidden = true; adminStatus('');
      showAdminMfa(st);
      return;
    }
    mfa.hidden = true;
    adminStatus(tr('Lecture des œuvres de tous les comptes…'));
    let rows = [];
    try { rows = await timed(A.adminList(0)); } catch (e) { failed(e); return; }
    if (run !== adminRun) return;
    adminStatus('');
    list.innerHTML = '';
    if (!rows.length) { $('admin-count').textContent = ''; $('admin-more').hidden = true; list.innerHTML = `<p class="hint">${tr('Aucune œuvre dans les autres comptes pour l’instant.')}</p>`; return; }
    const all = [];
    const show = (page) => {
      all.push(...page);
      $('admin-count').textContent = `(${all.length})`;
      drawAdminRows(all);
      // une page pleine : il y en a peut-être d'autres
      const more = $('admin-more');
      more.hidden = page.length < (A.adminPage || 60);
      more.onclick = async () => {
        const idle = btnBusy(more, tr('Chargement…'));
        try { const next = await timed(A.adminList(all.length)); if (run === adminRun) show(next); } catch (e) { failed(e); } finally { idle(); }
      };
    };
    show(rows);
  }
  // groupées par compte, le compte à l'œuvre la plus récente en tête
  function drawAdminRows(rows) {
    const list = $('admin-list');
    list.innerHTML = '';
    const groups = new Map();
    rows.forEach((r) => { if (!groups.has(r.owner)) groups.set(r.owner, []); groups.get(r.owner).push(r); });
    groups.forEach((works, owner) => {
      const h = document.createElement('h4');
      h.className = 'admin-owner';
      h.innerHTML = `${esc(works[0].email || tr`compte ${String(owner).slice(0, 8)}`)} <small>· ${works.length === 1 ? tr('1 œuvre') : tr`${works.length} œuvres`}</small>`;
      list.appendChild(h);
      works.forEach((r) => {
        const comp = r.comp || {}, st = STYLES.find((x) => x.id === comp.style);
        const sv = r.settings || {};
        const mode = MODES.includes(sv.mode) ? sv.mode : sv.format && String(sv.format).startsWith('cadre:') ? 'impression' : 'toile';
        const kind = `<b class="saved-mode">${mode === 'impression' ? tr('Création imprimée') : tr('Collage des originaux')}</b>`;
        const tags = [r.ordered ? `<span class="saved-tag">${tr('commandée')}</span>` : '', r.frozen && !r.ordered ? `<span class="saved-tag">${tr('enregistrée')}</span>` : ''].join('');
        const n = Number(r.nDrawings) || 0;
        const meta = [kind, st ? st.name : esc(comp.style || ''), n ? tr`${n} dessins` : '', comp.W ? `${fmt(comp.W)} × ${fmt(comp.H)} cm` : '', clockText(r.date)].filter(Boolean).join(' · ');
        const el = document.createElement('div');
        el.className = 'saved';
        el.innerHTML = `<img src="${safeData(r.thumb)}" alt=""><div><p class="saved-name"><span>${esc(r.name)}</span>${tags}</p><p class="saved-meta">${meta}</p></div><span class="saved-actions"><button type="button" class="saved-copy">${tr('Ouvrir une copie')}</button></span>`;
        el.onclick = () => openAdminCopy(r);
        list.appendChild(el);
      });
    });
  }
  // la double authentification : l'activer (code à scanner, puis un premier code), ou saisir le code
  // de cette connexion ; une fois validée, le jeton passe au niveau aal2 et la liste se lit
  function showAdminMfa(st) {
    const A = window.Account, mfa = $('admin-mfa');
    const start = $('admin-mfa-start'), qr = $('admin-mfa-qr'), form = $('admin-mfa-form'), code = $('admin-mfa-code');
    mfa.hidden = false;
    let factorId = null;
    qr.hidden = true;
    code.value = '';
    if (st === 'enroll') {
      $('admin-mfa-text').textContent = tr('Pour l’administration du site (commandes, œuvres des comptes), la double authentification est obligatoire : installez une application d’authentification (Google Authenticator, Microsoft Authenticator, 1Password…), puis activez-la ici.');
      start.hidden = false; form.hidden = true;
      const show = (r) => {
        factorId = r.factorId;
        qr.querySelector('img').src = r.qr;
        qr.querySelector('img').hidden = !r.qr;
        qr.querySelector('code').textContent = r.secret;
        qr.hidden = false; start.hidden = true; form.hidden = false;
        $('admin-mfa-text').textContent = tr('Scannez ce code avec l’application, puis saisissez le code à 6 chiffres qu’elle affiche.');
      };
      start.onclick = async () => {
        const idle = btnBusy(start, tr('Préparation du code à scanner…'));
        try {
          const r = await A.mfaEnroll();
          idle();
          show(r);
          code.focus();
        } catch (e) { idle(); adminStatus(tr`Activation impossible : ${e.message}`); }
      };
      // de retour de l'application d'authentification : le même code à scanner, pas un nouveau
      if (A.mfaPending) A.mfaPending().then((r) => { if (r && !mfa.hidden && !start.hidden) show(r); }, () => {});
    } else {
      $('admin-mfa-text').textContent = tr('Double authentification : saisissez le code à 6 chiffres affiché par votre application d’authentification.');
      start.hidden = true; form.hidden = false;
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const idle = btnBusy(form.querySelector('button'), tr('Vérification…'));
      adminStatus('');
      try {
        await A.mfaVerify(code.value, factorId);
        mfa.hidden = true;
        renderAdmin();
      } catch (err) { adminStatus(err.message); } finally { idle(); }
    };
  }
  // l'œuvre d'un autre compte, rouverte en copie : elle ne rejoint Mes œuvres (le compte de
  // l'administrateur) qu'au premier changement
  async function openAdminCopy(r) {
    await shelveCurrent();
    clearStage();
    state.resuming = true;
    let rec = null;
    try { rec = await restoreComposition(r.id); } finally { state.resuming = false; }
    if (!rec || !state.comp) { renderSaved(); return; }
    beginCopy(rec);
  }

  // Liste des exports gardés dans le compte, avec retéléchargement et suppression.
  const exportsStatus = (t) => { const el = $('exports-status'); if (!el) return; el.textContent = t || ''; el.hidden = !t; };
  async function renderExports() {
    const box = $('exports-box'), list = $('exports-list');
    const A = window.Account;
    if (!box || !(A && A.enabled && A.user())) { if (box) box.hidden = true; return; }
    // (l'export réservé à l'équipe : pour un client, la liste ne se montre que s'il a d'anciens exports)
    const clientOnly = document.body.classList.contains('no-export');
    box.hidden = clientOnly;
    let rows = [];
    // (la première lecture : « Chargement… » ; ensuite, la liste reste affichée pendant la relecture)
    if (!list.childElementCount) list.innerHTML = `<p class="hint loading-line">${esc(tr('Chargement de vos exports…'))}</p>`;
    try { rows = await A.exports.list(); } catch (e) { console.error(e); list.innerHTML = ''; exportsStatus(`Exports indisponibles : ${e.message}`); return; }
    if (clientOnly) { box.hidden = !rows.length; if (!rows.length) return; }
    $('exports-count').textContent = rows.length ? `(${rows.length})` : '';
    list.innerHTML = '';
    if (!rows.length) { list.innerHTML = tr('<p class="hint">Aucun export pour l’instant : téléchargez une œuvre, elle apparaîtra ici.</p>'); return; }
    const KIND = { jpg: 'JPEG', png: 'PNG', pdf: 'PDF', guide: tr('Guide PDF') };
    rows.forEach((r) => {
      const el = document.createElement('div');
      el.className = 'saved';
      const when = new Date(r.created_at);
      const size = r.size ? `${Math.round(r.size / 1024 / 1024 * 10) / 10} Mo` : '';
      const dims = r.width && r.height ? `${r.width} × ${r.height} px` : '';
      const meta = [KIND[r.kind] || r.kind, r.dpi ? `${r.dpi} dpi` : '', dims, size, when.toLocaleDateString(I18n.locale)].filter(Boolean).join(' · ');
      el.innerHTML = tr`${safeData(r.thumb) ? `<img src="${safeData(r.thumb)}" alt="">` : `<span class="saved-kind">${esc(KIND[r.kind] || r.kind)}</span>`}<div><p class="saved-name">${esc(r.comp_name || r.name)}</p><p class="saved-meta">${esc(meta)}</p></div><span class="saved-actions"><button class="saved-dl" title="Retélécharger" aria-label="Retélécharger"><svg class="ico"><use href="#i-download"/></svg></button><button class="saved-del" title="Supprimer" aria-label="Supprimer"><svg class="ico"><use href="#i-trash"/></svg></button></span>`;
      el.querySelector('.saved-dl').onclick = async (e) => {
        e.stopPropagation();
        try { exportsStatus(tr('Téléchargement…')); const blob = await A.exports.blob(r.path); await saveFile(blob, r.name); exportsStatus(''); }
        catch (err) { console.error(err); exportsStatus(`Téléchargement impossible : ${err.message}`); }
      };
      const del = el.querySelector('.saved-del');
      del.onclick = async (e) => {
        e.stopPropagation();
        if (!del.classList.contains('confirm')) { del.classList.add('confirm'); del.innerHTML = tr('Supprimer ?'); setTimeout(() => { del.classList.remove('confirm'); del.innerHTML = '<svg class="ico"><use href="#i-trash"/></svg>'; }, 4000); return; }
        btnBusy(del);
        el.classList.add('is-removing');
        try { await A.exports.del(r.id, r.path); } catch (err) { console.error(err); exportsStatus(`Suppression impossible : ${err.message}`); }
        renderExports();
      };
      list.appendChild(el);
    });
  }

  // Rouvre une composition : les dessins sont réimportés depuis leurs images, puis la mise en place
  // sauvegardée est reposée telle quelle (pas de nouvelle analyse par Claude, rien ne bouge).
  function savedStatus(text) { const el = $('saved-status'); el.textContent = text || ''; el.hidden = !text; if (text) busyStep(text); }
  // Pendant la réouverture, les sections au-dessus de la liste apparaissent et changent de hauteur :
  // sans ancrage, la ligne touchée file sous le doigt (Safari n'ancre pas le défilement tout seul).
  // On garde l'élément touché à la même hauteur à l'écran jusqu'à la fin.
  function keepAnchored(el) {
    if (!el || !el.getBoundingClientRect) return () => {};
    const scroller = (() => { let n = el.parentElement; while (n && n !== document.body) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight) return n; n = n.parentElement; } return null; })();
    let top = el.getBoundingClientRect().top, on = true;
    const frame = () => {
      if (!on) return;
      if (el.isConnected) {
        const d = el.getBoundingClientRect().top - top;
        if (Math.abs(d) > 1) { if (scroller) scroller.scrollTop += d; else window.scrollBy(0, d); }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return () => { on = false; };
  }

  // une réouverture à la fois : ouvrir une composition sauvegardée pendant que l'œuvre en cours
  // revient d'elle-même attend la fin de celle-ci (la dernière demandée l'emporte)
  let restoreChain = Promise.resolve();
  function restoreComposition(id, anchor) {
    restoreChain = restoreChain.then(() => restoreOne(id, anchor));
    return restoreChain;
  }
  async function restoreOne(id, anchor) {
    const release = keepAnchored(anchor);
    busyOn(tr('Réouverture de votre œuvre…'));
    try { return await restoreCompositionInner(id); }
    catch (e) { state.restoring = false; console.error(e); savedStatus(tr`La réouverture a échoué : ${(e && e.message) || e}`); notice(tr`L’œuvre n’a pas pu être rouverte : ${(e && e.message) || e}`); return null; }
    finally { busyOff(); await tick(); release(); }
  }
  /*
   * Une œuvre relue (de ce navigateur, du compte, ou celle d'un autre compte que l'administrateur
   * rouvre en copie) est une donnée, jamais du HTML : sa ligne peut avoir été écrite à la main avec le
   * jeton de son propriétaire. Les nombres sont forcés en nombres (bornés), les textes affichés
   * vérifiés contre une liste fermée ; le reste de l'affichage échappe déjà ses valeurs (esc).
   */
  function cleanSaved(rec) {
    const num = (v, lo, hi, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
    const c = rec.comp;
    if (c && typeof c === 'object') {
      ['W', 'H'].forEach((k) => { if (k in c) c[k] = num(c[k], 1, 1000, 30); });
      ['kept', 'total'].forEach((k) => { if (k in c) c[k] = Math.round(num(c[k], 0, 100000, 0)); });
    }
    (rec.drawings || []).forEach((sd) => {
      if (!sd || typeof sd !== 'object') return;
      if (sd.tone != null) sd.tone = typeof sd.tone === 'object' ? { b: num(sd.tone.b, -50, 50, 0), c: num(sd.tone.c, -50, 50, 0), s: num(sd.tone.s, -50, 50, 0) } : null;
      if (sd.sizeCm != null) sd.sizeCm = num(sd.sizeCm, 1, 1000, 29.7);
      const sh = sd.sheet;
      if (sh != null && typeof sh !== 'object') sd.sheet = null;
      else if (sh) {
        sh.physSource = typeof sh.physSource === 'string' && /^(\d{2,4} dpi|PDF)$/.test(sh.physSource) ? sh.physSource : null;
        sh.physCm = sh.physCm == null ? null : num(sh.physCm, 8, 150, null);
        ['sizeCm', 'origLong', 'origShort'].forEach((k) => { if (sh[k] != null) sh[k] = num(sh[k], 0, 100000, 0); });
      }
    });
    return rec;
  }
  async function restoreCompositionInner(id) {
    savedStatus(tr('Lecture de l’œuvre…'));
    const fromCloud = typeof id === 'string' && id.startsWith('cloud:');
    const rec = fromCloud
      ? await window.Account.cloud.get(id, (n, t) => { savedStatus(tr`Téléchargement depuis votre compte : ${n} / ${t} dessins…`); busyStep(tr`Téléchargement des dessins : ${n} / ${t}`, n, t); })
      : await dbGet(id);
    if (rec && rec.name && id !== DRAFT_ID) $('busy-title').textContent = tr`Réouverture de « ${rec.name} »`;
    if (!rec) { savedStatus(fromCloud ? tr('Œuvre introuvable dans votre compte.') : tr('Œuvre introuvable dans ce navigateur.')); return null; }
    if (!rec.drawings || !rec.drawings.length) { savedStatus(tr('Cette œuvre ne contient aucun dessin.')); return null; }
    cleanSaved(rec);
    const got = new Map(); // (les sujets d'une même feuille partagent son image : lue une fois)
    for (const sd of rec.drawings) {
      if (sd.ref && !sd.data) {
        if (!got.has(sd.ref)) got.set(sd.ref, await filesGet(sd.ref).catch(() => null));
        const f = got.get(sd.ref);
        if (f) { sd.data = f.data; sd.type = f.type; }
      }
      await loadSavedRef(sd); // découpes sauvegardées du brouillon : leurs octets, dans le magasin des images
    }
    const bytesOf = (d) => d.data || d.blob || null;
    const sizeOf = (d) => { const b = bytesOf(d); return b ? (b.byteLength !== undefined ? b.byteLength : b.size) : 0; };
    const empty = rec.drawings.filter((d) => !sizeOf(d)).length;
    if (empty) { savedStatus(tr`Œuvre incomplète : ${empty} image(s) manquante(s).`); return null; }
    // les images doivent se relire : un essai sur la première avant de tout vider
    try {
      const probe = await createImageBitmap(new Blob([bytesOf(rec.drawings[0])], { type: rec.drawings[0].type || 'image/jpeg' }));
      if (probe.close) probe.close();
    } catch (e) {
      savedStatus(tr('Les images de cette œuvre ne peuvent pas être relues par ce navigateur.'));
      return null;
    }
    savedStatus(tr`Réouverture de « ${rec.name} » : ${rec.drawings.length} dessins à réimporter…`);
    state.restoring = true;
    // réglages d'abord, pour que la toile et le fond soient les mêmes
    const sv = rec.settings || {};
    // (une sauvegarde d'avant les deux ateliers est une toile, sauf si elle a été composée sur un cadre)
    setMode(MODES.includes(sv.mode) ? sv.mode : sv.format && sv.format.startsWith('cadre:') ? 'impression' : 'toile', { keep: true });
    // la toile n'est « choisie » que si le client l'avait choisie dans la liste ; sinon elle reste
    // conseillée (une Frise rouverte ne doit pas garder sa bande pour toutes les autres propositions)
    if (sv.format && sv.format.startsWith('cadre:')) sv.format = normalizeFrame(sv.format); // un ancien cadre : le plus proche des quatre
    if (sv.format && [...$('format').options].some((o) => o.value === sv.format)) { $('format').value = sv.format; state.formatManual = printMode() || !!sv.formatManual; }
    if (sv.mat !== undefined && printMode()) { try { localStorage.setItem('atelier.passe-partout', sv.mat ? '1' : '0'); } catch (e) { /* ignoré */ } syncMatButtons(); }
    setCanvasOrient(sv.orient || 'land'); // une sauvegarde sans orientation date d'avant le portrait par défaut
    if (sv.ground !== undefined) setGround(sv.ground === 'auto' ? undefined : sv.ground);
    if (sv.density !== undefined) { $('density').value = sv.density; state.densityBeforeSample = null; }
    state.drawings = [];
    state.title = sv.title || '';
    state.titles = sv.titles || null;
    const files = rec.drawings.map((d) => new File([bytesOf(d)], d.name, { type: d.type || 'image/jpeg' }));
    const sizes = {};
    rec.drawings.forEach((d) => { sizes[d.name] = d.sizeCm; });
    // dessins : page et découpes sauvegardées telles quelles ; sinon réanalysés, avec la découpe
    // automatique de l'époque pour une sauvegarde d'avant les découpes autonomes (v < 2)
    const legacy = rec.drawings.map((sd) => !sd.saved && !(rec.v >= 2));
    if (legacy.some(Boolean)) savedStatus(tr('Ancienne œuvre : les dessins sont redécoupés comme à l’époque…'));
    try { await importFiles(files, sizes, { quiet: true, longs: rec.drawings.map((sd) => sd.work || 0), saved: rec.drawings.map((sd) => sd.saved || null), turns: rec.drawings.map((sd) => sd.turn || 0), legacy }); } finally { state.restoring = false; }
    if (!state.drawings.length) { savedStatus(tr('Aucun dessin n’a pu être relu.')); return null; }
    // réglages par dessin
    const sheetsBack = new Map();
    for (let i = 0; i < rec.drawings.length; i++) {
      const sd = rec.drawings[i];
      const d = state.drawings[i];
      if (!d) continue;
      d.ai = sd.ai || null;
      d.sheetKey = sd.sheetKey || null;
      if (sd.part) d.part = sd.part;
      // une taille pas encore vérifiée le reste (l'œuvre attend, voir renderSizeGate) ; les sujets d'une
      // page découpée retrouvent leur feuille commune
      if (sd.sizeMode === 'auto') { d.sizeMode = 'auto'; d.uncertain = !!sd.uncertain; }
      if (sd.sheet && sd.sheet.id) {
        let sh = sheetsBack.get(sd.sheet.id);
        if (!sh) { sh = Object.assign({}, sd.sheet, { thumb: thumbOf(d.analysis.page) }); sheetsBack.set(sd.sheet.id, sh); }
        d.sheet = sh;
        d.sheetK = 1;
      }
      // la découpe apprise au moment de la sauvegarde : le dessin est réanalysé avec, pour retrouver
      // les mêmes pièces (les retouches y sont rejouées par rang)
      if (sd.saved) {
        // page et pièces relues telles quelles : rien à réanalyser (les préférences de découpe de
        // l'époque restent, pour la haute définition) ; la photo entière ou détourée l'est déjà
        d.cutPrefs = sd.cut || Object.assign({}, Extract.CUT_DEFAULT);
        if (sd.photoMode) d.photoMode = sd.photoMode;
      } else {
        const orig = sd.cut && JSON.stringify(sd.cut) !== JSON.stringify(d.cutPrefs || Extract.CUT_DEFAULT) ? await originalOf(d) : null;
        if (orig) {
          d.cutPrefs = sd.cut;
          const a = withCut(d, () => EX(d).analyze(orig, 0, { photo: d.photoMode !== 'keep', force: d.photoMode === 'force' }));
          d.base = a; d.analysis = a; d.orientDeg = 0; d.photo = a.photo || null; d.thumb = thumbOf(a.page);
          preparePieces(a.pieces, d);
        }
        if (sd.photoMode && sd.photoMode !== d.photoMode) await setPhotoMode(d, sd.photoMode);
      }
      if (sd.orient && sd.orient !== d.orient) { d.orient = sd.orient; }
      if (sd.tone) d.tone = sd.tone; else delete d.tone;
      d.role = ROLES.includes(sd.role) ? sd.role : 'auto'; // rôle effectif figé : la composition compte dessus
      if (sd.crop) { d.crop = sd.crop; if (d.base) d.base.texture = null; d.analysis.texture = null; }
      ensureMaterial(d);
      (d.analysis.pieces || []).forEach((p, k) => { if (sd.enabled && sd.enabled[k] !== undefined) p.enabled = sd.enabled[k]; if (sd.pieceAi && sd.pieceAi[k]) p.ai = sd.pieceAi[k]; });
    }
    applyOrientations();
    // retouches de découpe, rejouées sur les pages réimportées (après l'orientation : même page)
    let nEdits = 0, nSkipped = 0;
    for (let i = 0; i < rec.drawings.length; i++) {
      const sd = rec.drawings[i], d = state.drawings[i];
      if (!d || !sd.pieceEdits || sd.saved) continue; // (découpes sauvegardées : retouches déjà dedans)
      for (let k = 0; k < sd.pieceEdits.length; k++) {
        const e = sd.pieceEdits[k], p = (d.analysis.pieces || [])[k];
        if (!e || !p || !e.mask) continue;
        try { await applySavedEdit(p, d, e); nEdits++; } catch (err) { nSkipped++; console.warn(`retouche non rejouée sur « ${d.name} »`, err); }
      }
    }
    if (nEdits) savedStatus(tr`${nEdits} retouche(s) de découpe rejouée(s)…`);
    planCoverage();
    refreshLists();
    regenerate();
    // la mise en place sauvegardée
    const c = rec.comp;
    const comp = Object.assign({}, c, { bg: [], items: [] });
    c.bg.forEach((L) => {
      if (L.paper || L.d < 0) { comp.bg.push(Object.assign({ kind: 'bg', paper: true }, L, { src: Compose.paperLayer ? Compose.paperLayer(c.W, c.H).src : null })); return; }
      const d = state.drawings[L.d];
      if (!d) return;
      ensureMaterial(d);
      // (les carreaux du Village viennent aussi des dessins découpés)
      const t = d.analysis.texture || (L.patch ? pageTexture(d) : null);
      if (!t) return;
      comp.bg.push(Object.assign({ kind: 'bg' }, L, { drawing: d, src: t.canvas, sw: L.sw || t.canvas.width, sh: L.sh || t.canvas.height, sx: L.sx || 0, sy: L.sy || 0 }));
    });
    comp.bg = comp.bg.filter((L) => L.src);
    for (const L of c.items) {
      const d = state.drawings[L.d];
      let p = d && d.analysis.pieces ? d.analysis.pieces[L.p] : null;
      if (!p) continue;
      p.enabled = true; p.placed = true;
      // copie dupliquée sur l'œuvre : sa propre découpe, rejouée sur elle seule
      if (L.copy) {
        p = copyPiece(p);
        if (L.copy.edit) try { await applySavedEdit(p, d, L.copy.edit); } catch (err) { nSkipped++; console.warn(`découpe de copie non rejouée sur « ${d.name} »`, err); }
      }
      const item = Object.assign({ kind: 'piece', piece: p }, L);
      delete item.copy;
      comp.items.push(item);
    }
    state.pinned = comp;
    regenerate();
    const i = state.proposals.findIndex((pr) => pr.style.id === comp.style);
    selectProposal(i >= 0 ? i : 0);
    clearHistory();
    state.selected = null;
    resetEditHint(); // l'astuce revient à chaque ouverture d'œuvre
    savedStatus(tr`« ${rec.name} » rouverte : ${comp.items.length} découpes et ${comp.bg.length} pages reposées${nEdits ? tr`, ${nEdits} retouche(s) rejouée(s)` : ''}${nSkipped ? tr`, ${nSkipped} retouche(s) non rejouée(s) : dessin relu différemment, découpe automatique gardée` : ''}. L’œuvre est affichée sur la toile.`);
    if (nSkipped) notice(tr`${nSkipped} retouche(s) de découpe n’ont pas pu être replacées sur le dessin relu : la découpe automatique est gardée pour ce(s) dessin(s).`);
    // (fichiers de découpe absents du compte : ces dessins ont été redécoupés à l'ouverture)
    if (rec.rebuilt) notice(tr`${rec.rebuilt} dessin(s) redécoupé(s) à l’ouverture : leurs fichiers de découpe manquaient dans le compte. Vérifiez leur découpe dans l’onglet Dessins.`);
    return rec;
  }

  // « Enregistrer cette œuvre » (Propositions) et l'icône Enregistrer, tout à gauche de la barre d'outils :
  // sans compte, la fenêtre de connexion ou de création de compte d'abord, puis l'enregistrement reprend
  const saveWork = requireAccount(tr('enregistrer votre œuvre'), freezeWork);
  $('save-comp').onclick = saveWork;
  let toastTimer = 0;
  const stageToast = (text) => {
    const el = $('stage-toast');
    if (!el || !text) return;
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  };
  // (le message de l'enregistrement, écrit dans Propositions, est aussi montré un instant sur l'œuvre)
  $('tb-save').onclick = requireAccount(tr('enregistrer votre œuvre'), async () => { await freezeWork(); const st = $('freeze-status'); stageToast(st && st.textContent); });
  renderSaved();
  if (mobileQuery.matches && !state.drawings.length) setStageFull(true); // téléphone : à l'arrivée, l'accueil vide prend tout l'écran
  resumeDraft();

  // ---------- Compte utilisateur (voir js/account.js) ----------
  (function accountUi() {
    const A = window.Account;
    const box = $('account'), sec = $('account-section');
    if (!A || !A.enabled) { if (sec) sec.remove(); return; }
    // retour du lien de confirmation de l'inscription (?bienvenue, ajouté au lien par l'inscription) : lu
    // avant que le module des comptes ne retire de l'adresse une éventuelle erreur (lien expiré, déjà servi)
    const welcome = /[?&]bienvenue\b/.test(location.search);
    const welcomeFailed = welcome && /[?&#](error|error_description)=/.test(location.search + location.hash);
    A.init();
    box.hidden = false;
    const status = (t, bad) => { const el = $('acc-status'); el.textContent = t || ''; el.hidden = !t; el.classList.toggle('bad', !!bad); };
    let mode = 'signin';
    const setMode = (m) => {
      mode = m;
      document.querySelectorAll('.auth-tabs button').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); });
      $('auth-name-field').hidden = m !== 'signup';
      $('auth-submit').textContent = m === 'signup' ? tr('Créer mon compte') : 'Se connecter';
      $('acc-title').textContent = m === 'signup' ? tr('Bienvenue à l’atelier') : tr('Content de vous revoir');
      $('acc-sub').textContent = m === 'signup' ? tr('Gardez vos œuvres et retrouvez-les sur tous vos appareils.') : tr('Connectez-vous pour retrouver vos œuvres.');
      $('auth-password').autocomplete = m === 'signup' ? 'new-password' : 'current-password';
      $('auth-password').placeholder = m === 'signup' ? tr('10 caractères au moins') : tr('Votre mot de passe');
      if ($('auth-meter')._update) $('auth-meter')._update();
      $('auth-forgot').hidden = m === 'signup';
      status('');
    };
    document.querySelectorAll('.auth-tabs button').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
    updateExportNote();
    const openPanel = (open) => {
      sec.hidden = !open;
      $('acc-menu').setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('acc-open', open);
      // ordinateur : le curseur dans le premier champ visible, un instant après l'ouverture — sauf si l'on
      // est déjà dans un champ du panneau (la saisie commencée irait ailleurs, dans le prénom)
      if (open && window.matchMedia('(min-width: 601px)').matches) {
        setTimeout(() => {
          const now = document.activeElement;
          if (sec.hidden || (now && sec.contains(now) && /^(INPUT|TEXTAREA|SELECT)$/.test(now.tagName))) return;
          const first = [...sec.querySelectorAll('input:not([type=hidden])')].find((i) => i.offsetParent !== null);
          if (first) first.focus();
        }, 50);
      }
    };
    $('acc-open').onclick = () => openPanel(true);
    $('acc-menu').onclick = () => openPanel(sec.hidden);
    window.openAccount = (hint) => { openPanel(true); if (hint) status(hint); };
    // venu de l'en-tête du site (« Se connecter », ou le prénom) : le panneau s'ouvre à l'arrivée, sur
    // la connexion ou sur le profil selon l'état du compte (téléphone comme ordinateur)
    showAccount = () => openPanel(true);
    // « Mes commandes » a sa page sur le site (hors de l'atelier) : les anciens liens (?commandes) y mènent
    if (/[?&]commandes\b/.test(location.search)) location.replace(`../commandes.html${I18n.lang === 'en' ? '?lang=en' : ''}`);
    if (/[?&](connexion|compte)\b/.test(location.search)) {
      let once = false;
      A.onChange(() => {
        if (once) return;
        once = true;
        showAccount();
        // une fois fait, l'adresse l'oublie : actualiser la page ne rouvre pas le compte
        try { const url = new URL(location.href); ['connexion', 'compte'].forEach((k) => url.searchParams.delete(k)); window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* ignoré */ }
      });
    }
    // le lien de confirmation : le panneau du compte s'ouvre et dit que l'adresse est confirmée (connecté ;
    // ou, lien ouvert dans un autre navigateur, où la session ne s'ouvre pas : « connectez-vous »), ou que
    // le lien n'est plus valable ; le repère quitte l'adresse
    if (welcome) {
      try {
        const url = new URL(location.href);
        url.searchParams.delete('bienvenue');
        const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
        if (welcomeFailed) ['error', 'error_code', 'error_description'].forEach((k) => { url.searchParams.delete(k); hash.delete(k); });
        url.hash = hash.toString();
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
      } catch (e) { /* ignoré */ }
      let shown = false;
      const show = () => {
        if (shown) return;
        shown = true;
        const u = A.user();
        if (!u) setMode('signin');
        showAccount();
        if (welcomeFailed) status(tr('Ce lien de confirmation n’est plus valable : il ne sert qu’une fois et expire après 24 heures. Si votre adresse est déjà confirmée, connectez-vous ; sinon, créez à nouveau votre compte avec la même adresse pour recevoir un nouveau lien.'), true);
        else status(u ? tr('Adresse e-mail confirmée : votre compte est activé et vous êtes connecté.') : tr('Adresse e-mail confirmée : votre compte est activé.'));
      };
      A.onChange(() => setTimeout(show, 0));
      setTimeout(show, 8000);
    }
    $('acc-close').onclick = () => openPanel(false);
    sec.addEventListener('click', (e) => { if (e.target === sec) openPanel(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sec.hidden) openPanel(false); });
    // solidité du mot de passe, en direct, pour les trois champs de création
    const meterFor = (inputId, meterId, ctxFn) => {
      const inp = $(inputId), m = $(meterId);
      if (!inp || !m) return;
      const update = () => {
        const pw = inp.value;
        if (!pw || (inputId === 'auth-password' && mode !== 'signup')) { m.hidden = true; return; }
        const r = A.checkPassword(pw, ctxFn());
        m.hidden = false;
        m.dataset.score = String(r.score);
        m.querySelector('.pw-label').textContent = r.label;
        m.querySelector('.pw-tips').textContent = r.problems.length ? tr`À améliorer : ${r.problems.join(' ; ')}.` : tr('Ce mot de passe convient.');
      };
      inp.addEventListener('input', update);
      inp.addEventListener('focus', update);
      m._update = update;
    };
    meterFor('auth-password', 'auth-meter', () => ({ email: $('auth-email').value, name: $('auth-name').value }));
    meterFor('recover-password', 'recover-meter', () => ({ email: (A.user() || {}).email }));
    meterFor('profile-password', 'profile-meter', () => ({ email: (A.user() || {}).email, name: $('profile-name').value }));
    const strongOrThrow = (pw, ctx) => { const r = A.checkPassword(pw, ctx); if (!r.ok) throw new Error(tr`Mot de passe trop faible : ${r.problems.join(' ; ')}.`); };
    // afficher / masquer les mots de passe
    sec.querySelectorAll('.pw-eye').forEach((b) => {
      b.onclick = () => { const inp = $(b.dataset.for); const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.querySelector('use').setAttribute('href', show ? '#i-eye-off' : '#i-eye'); b.setAttribute('aria-label', show ? tr('Masquer le mot de passe') : tr('Afficher le mot de passe')); };
    });
    // une demande à la fois : les boutons de la partie Compte sont bloqués, celui qu'on vient de toucher
    // porte la barre animée
    // (les boutons bloqués empêchent le double clic ; une page revenue du cache du navigateur, après la
    // connexion Google abandonnée par « retour », les retrouve libres : voir pageshow)
    let authHeld = [];
    const authFree = () => { authHeld.forEach(([b, idle]) => { idle(); b.disabled = false; }); authHeld = []; };
    window.addEventListener('pageshow', (e) => { if (e.persisted) authFree(); });
    const busy = async (fn, okMsg) => {
      const act = document.activeElement;
      const btns = [...sec.querySelectorAll('button')].filter((b) => !b.disabled && !b.classList.contains('pw-eye'));
      const hit = act && act.tagName === 'BUTTON' && btns.includes(act) ? act : null;
      const held = btns.map((b) => [b, b === hit ? btnBusy(b) : () => {}]);
      btns.forEach((b) => { b.disabled = true; });
      authHeld = authHeld.concat(held);
      try { status(tr('Un instant…')); await fn(); if (okMsg !== null) status(okMsg || ''); }
      catch (e) { console.error(e); status(e.message || 'Une erreur est survenue.', true); }
      finally { held.forEach(([b, idle]) => { idle(); b.disabled = false; }); authHeld = authHeld.filter((x) => !held.includes(x)); }
    };
    // La connexion Google quitte la page : l'œuvre en cours est mise en brouillon juste avant, et
    // reprise d'elle-même au retour (voir resumeDraft), avec l'action demandée rappelée.
    document.querySelectorAll('.social-btn').forEach((b) => { b.onclick = () => {
      window.Atelier.track('Inscription', { via: b.dataset.provider });
      busy(async () => {
        if (state.comp && state.drawings.length) {
          clearTimeout(draftTimer);
          await saveDraft();
          try {
            sessionStorage.setItem(AFTER_AUTH_KEY, state.afterSignInLabel || '1');
            if (state.afterSignInLabel === tr('ajouter l’œuvre au panier')) sessionStorage.setItem(AFTER_CHOICE_KEY, JSON.stringify(choice)); else sessionStorage.removeItem(AFTER_CHOICE_KEY);
          } catch (e) { /* ignoré */ }
        }
        await A.signInWith(b.dataset.provider);
      }, tr('Redirection vers la connexion…'));
    }; });
    $('auth-form').onsubmit = (e) => {
      e.preventDefault();
      const email = $('auth-email').value.trim(), pw = $('auth-password').value;
      if (!email || !pw) { status(tr('Indiquez votre e-mail et votre mot de passe.'), true); return; }
      if (mode === 'signup') {
        busy(async () => {
          strongOrThrow(pw, { email, name: $('auth-name').value });
          const r = await A.signUpEmail(email, pw, $('auth-name').value.trim(), `${location.origin}${location.pathname}?bienvenue`);
          window.Atelier.track('Inscription', { via: 'email' });
          if (r.needsConfirm) { setMode('signin'); status(tr`Compte créé : confirmez votre e-mail avec le lien envoyé à ${email}, puis connectez-vous.`); }
        }, null);
      } else {
        busy(() => A.signInEmail(email, pw), '');
      }
    };
    $('auth-forgot').onclick = () => { const email = $('auth-email').value.trim(); if (!email) { status(tr('Indiquez d’abord votre e-mail.'), true); return; } busy(() => A.resetPassword(email), tr`Si un compte existe pour ${email}, un lien pour choisir un nouveau mot de passe vient d’y être envoyé.`); };
    $('auth-magic').onclick = () => { const email = $('auth-email').value.trim(); if (!email) { status(tr('Indiquez d’abord votre e-mail.'), true); return; } busy(() => A.magicLink(email), tr`Si un compte existe pour ${email}, un lien de connexion vient d’y être envoyé : ouvrez-le sur cet appareil. Pas encore de compte ? Choisissez « Créer un compte ».`); };
    $('recover-form').onsubmit = (e) => { e.preventDefault(); const pw = $('recover-password').value; busy(async () => { strongOrThrow(pw, { email: (A.user() || {}).email }); await A.updatePassword(pw); }, tr('Nouveau mot de passe enregistré.')); };
    $('profile-form').onsubmit = (e) => {
      e.preventDefault();
      const u = A.user(); if (!u) return;
      const name = $('profile-name').value.trim(), email = $('profile-email').value.trim(), pw = $('profile-password').value;
      busy(async () => {
        const done = [];
        if (name && name !== A.displayName(u)) { await A.updateProfile({ name }); done.push(tr('nom enregistré')); }
        if (email && email !== u.email) { await A.updateEmail(email); done.push(tr`un lien de confirmation a été envoyé à ${email}`); }
        if (pw) { strongOrThrow(pw, { email: u.email, name }); await A.updatePassword(pw); $('profile-password').value = ''; $('profile-meter').hidden = true; done.push(tr('mot de passe changé')); }
        status(done.length ? `${done.join(', ')}.` : tr('Rien à enregistrer.'));
      }, null);
    };
    $('acc-signout').onclick = () => busy(() => A.signOut(), tr('Vous êtes déconnecté.'));
    // appareil partagé : se déconnecter en nettoyant cet appareil (les œuvres restent dans le compte) ;
    // en deux temps, et prévient si des œuvres ne sont pas encore parties dans le compte
    const unsyncedWorks = () => (pendingCloud && !inCloud(pendingCloud) ? 1 : 0) + cloudQueue.filter((r) => !inCloud(r)).length;
    const wipe = $('acc-signout-wipe');
    wipe.onclick = () => {
      if (!wipe.classList.contains('confirm')) {
        const n = unsyncedWorks();
        wipe.classList.add('confirm'); wipe.textContent = tr('Confirmer : se déconnecter et effacer');
        status(n ? tr('Attention : des œuvres de cet appareil ne sont pas encore dans votre compte, elles seront perdues.') : tr('Vos œuvres restent dans votre compte ; cet appareil n’en gardera aucune trace.'), !!n);
        setTimeout(() => { wipe.classList.remove('confirm'); wipe.textContent = tr('Se déconnecter et effacer cet appareil'); }, 6000);
        return;
      }
      busy(async () => { await A.signOut(); await clearDevice(tr('Vous êtes déconnecté, et vos œuvres ont été effacées de cet appareil.')); }, null);
    };
    const del = $('acc-delete');
    del.onclick = () => {
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm'); del.textContent = tr('Confirmer la suppression définitive');
        setTimeout(() => { del.classList.remove('confirm'); del.textContent = tr('Supprimer mon compte'); }, 6000);
        return;
      }
      busy(async () => { await A.deleteAccount(); await clearDevice(tr('Compte supprimé, et ses œuvres effacées de cet appareil.')); }, null);
    };
    // (après le nettoyage de l'appareil et le rechargement : le message)
    try { const m = sessionStorage.getItem(WIPED_KEY); if (m !== null) { sessionStorage.removeItem(WIPED_KEY); if (m) notice(m); } } catch (e) { /* ignoré */ }
    const PROVIDERS = { google: 'Google', email: tr('votre e-mail') };
    let wasSigned = null;
    A.onChange((u, info) => {
      updateExportNote();
      syncTeamTools();
      const signed = !!u, recovering = !!(info && info.recovering);
      const arrival = wasSigned === null; // (première réponse du service : l'arrivée sur la page)
      $('acc-open').hidden = signed;
      $('acc-menu').hidden = !signed;
      // téléphone : dans l'en-tête, la photo du compte (ou l'initiale) remplace l'icône une fois connecté
      if ($('acc-head')) { $('acc-head').classList.toggle('signed', signed); $('acc-head').querySelector('.acc-avatar').hidden = !signed; }
      $('auth-box').hidden = signed || recovering;
      $('profile-box').hidden = !signed || recovering;
      $('recover-form').hidden = !recovering;
      if (signed) {
        const name = A.displayName(u);
        $('acc-menu').querySelector('.acc-name').textContent = name;
        const av = $('acc-menu').querySelector('.acc-avatar');
        // la photo du compte Google seulement (le seul hôte que la CSP ouvre aux images), sans guillemets
        // ni barres obliques inverses : sinon l'initiale
        const raw = u.user_metadata && (u.user_metadata.avatar_url || u.user_metadata.picture);
        const pic = typeof raw === 'string' && /^https:\/\/lh3\.googleusercontent\.com\/[^"'\\()\s]+$/.test(raw) ? raw : '';
        const headAv = $('acc-head') && $('acc-head').querySelector('.acc-avatar');
        [av, $('profile-avatar'), headAv].filter(Boolean).forEach((a) => { a.textContent = pic ? '' : (name[0] || '?').toUpperCase(); a.style.backgroundImage = pic ? `url("${pic}")` : ''; });
        $('profile-title').textContent = name ? tr`Bonjour ${name}` : tr('Mon compte');
        $('profile-name').value = name;
        $('profile-email').value = u.email || '';
        $('profile-meta').textContent = tr`Connecté avec ${PROVIDERS[A.providerOf(u)] || A.providerOf(u)}${u.email ? ` (${u.email})` : ''}.`;
        $('profile-password-field').hidden = A.providerOf(u) !== 'email';
      }
      if (recovering) openPanel(true);
      else if (wasSigned === false && signed) {
        openPanel(false); status('');
        const next = state.afterSignIn; state.afterSignIn = null;
        if (next) setTimeout(next, 150); // l'action demandée avant la connexion reprend
      }
      else if (wasSigned === true && !signed) { openPanel(false); setMode('signin'); }
      wasSigned = signed;
      $('import-account').hidden = signed;
      $('saved-hint').textContent = signed
        ? (workMax() === Infinity
          ? tr`Vos œuvres s’enregistrent d’elles-mêmes dans votre compte : retrouvez-les sur tous vos appareils. Compte administrateur : sans limite de nombre ; les œuvres sont gardées ${workKeepDays()} jours après leur dernier changement.`
          : tr`Vos œuvres s’enregistrent d’elles-mêmes dans votre compte : retrouvez-les sur tous vos appareils. Le compte garde jusqu’à ${workMax()} œuvres, pendant ${workKeepDays()} jours après leur dernier changement ; les œuvres commandées sont gardées en plus.`)
        : tr('Vos œuvres s’enregistrent d’elles-mêmes sur cet appareil. Connectez-vous pour les retrouver sur tous vos appareils.');
      if (signed) checkWorks({ arrival }); else { hideNewer(); renderSaved(); }
      workStatus();
      renderExports();
      renderAdmin();
    });
  })();

  // Écran tactile : garde contre le zoom par double touche (touch-action: manipulation ne suffit pas
  // sur tous les navigateurs) — une deuxième touche rapide (< 350 ms) près de la première est
  // annulée ; pas sur les boutons, liens et champs (un appui répété sur « + » doit compter chaque
  // fois), ni sur l'œuvre et la barre d'onglets, qui gèrent leurs propres gestes
  (() => {
    let lastTap = 0, lastX = 0, lastY = 0;
    document.addEventListener('touchend', (e) => {
      const t = e.target;
      // les boutons posés sur l'œuvre (bouton rond, zoom, barre d'outils, Commander) : la touche est
      // prise en main ici — pas de geste natif, donc pas de zoom —, et chaque appui déclenche le bouton
      const over = t && t.closest && t.closest('.stage button');
      if (over && e.cancelable && e.changedTouches && e.changedTouches.length === 1) { e.preventDefault(); lastTap = 0; over.click(); return; }
      if (t && t.closest && t.closest('button, a, input, select, textarea, label, canvas, .sheet-tabs')) { lastTap = 0; return; }
      const c = e.changedTouches && e.changedTouches[0];
      const x = c ? c.clientX : 0, y = c ? c.clientY : 0, now = Date.now();
      if (now - lastTap < 350 && Math.hypot(x - lastX, y - lastY) < 40 && e.cancelable) e.preventDefault();
      lastTap = now; lastX = x; lastY = y;
    }, { passive: false });
  })();

  // Sections repliables : un clic sur le titre replie ou développe la section, le choix est mémorisé —
  // sauf Dessins, repliée à chaque visite et à chaque nouvelle œuvre : elle ne s'ouvre que d'un clic
  // sur un dessin de l'œuvre (showDrawingOf) ou sur son titre.
  (function collapsibleSections() {
    // ordinateur : toutes les étapes sont repliées à l'arrivée et à chaque nouvelle œuvre (rien n'est
    // mémorisé) ; un import ouvre Tailles et Propositions (et replie Importer) ; un clic sur un titre
    // ouvre ou replie l'étape. Sur téléphone, l'onglet choisi montre son étape quoi qu'il en soit.
    try { localStorage.removeItem('atelier.collapsed'); } catch (e) { /* ignoré */ }
    document.querySelectorAll('aside section.step').forEach((sec) => {
      const h = sec.querySelector(':scope > h2');
      if (!h || !sec.id) return;
      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('class', 'chev'); chev.setAttribute('viewBox', '0 0 24 24'); chev.setAttribute('aria-hidden', 'true');
      chev.innerHTML = '<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
      h.appendChild(chev);
      // le titre garde son rôle de titre ; un bouton à l'intérieur replie ou développe la section
      // (Entrée et Espace : le bouton s'en charge)
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'step-toggle';
      while (h.firstChild) btn.appendChild(h.firstChild);
      h.appendChild(btn);
      const apply = (collapsed) => { sec.classList.toggle('collapsed', collapsed); btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true'); btn.title = collapsed ? tr('Développer') : tr('Réduire'); };
      sec._expand = () => apply(false);
      sec._collapse = () => apply(true);
      apply(true);
      const toggle = () => { apply(!sec.classList.contains('collapsed')); if (sec.id === 'saved-section' && !sec.classList.contains('collapsed')) refreshCloud(CLOUD_FRESH); };
      h.addEventListener('click', toggle);
    });
  })();

  // Les étapes sont numérotées d'après ce qui est visible : pas de « 05 » juste après « 01 ».
  function renumberSteps() {
    let n = 0;
    document.querySelectorAll('aside section.step').forEach((sec) => {
      const num = sec.querySelector(':scope > h2 .num');
      if (!num || sec.hidden) return;
      num.textContent = String(++n).padStart(2, '0');
    });
  }

  // Téléphone : le carnet est un tiroir à onglets sous l'œuvre ; un onglet par étape.
  // téléphone : pas d'onglet Exporter ; son contenu vit dans l'onglet Compte, sous le nom du compte
  // (Mes œuvres : dans l'onglet Importer, sous les choix d'import ; « Reprendre une œuvre » y descend)
  const TAB_OF = { more: ['export-section'], 'import-section': ['import-section', 'saved-section'] };
  const TAB_ALIAS = { 'export-section': 'more' };
  let autoTall = false; // le tiroir a été agrandi par l'onglet Tailles (et non par un geste)
  function selectTab(id) {
    const panel = document.querySelector('.panel');
    const tabs = $('sheet-tabs');
    if (!panel || !tabs) return;
    if (!mobileQuery.matches) { panel.classList.remove('tabbed'); panel.removeAttribute('data-tab'); return; }
    id = TAB_ALIAS[id] || id;
    const btn = tabs.querySelector(`[data-tab="${id}"]`);
    if (!btn || ($(id) && $(id).hidden)) return;
    btn.disabled = false;
    // Tailles (choix du cadre, orientation, mise en scène) : le tiroir s'ouvre en grand ; un autre
    // onglet le ramène à sa hauteur normale, sauf si c'est un geste qui l'avait agrandi
    if (id === 'import-section') refreshCloud(CLOUD_FRESH); // (Mes œuvres y est : la liste à jour)
    if (id === 'sizes-section') { document.body.classList.add('sheet-tall'); autoTall = true; }
    else if (autoTall) { document.body.classList.remove('sheet-tall'); autoTall = false; }
    // la fiche d'un dessin (tiroir à mi-hauteur) ne reste ouverte que dans l'onglet Dessins
    document.body.classList.toggle('sheet-detail', id === 'drawings-section' && !!state.current);
    panel.classList.add('tabbed');
    panel.dataset.tab = id;
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    if ($('acc-head')) $('acc-head').classList.toggle('on', id === 'more');
    const show = TAB_OF[id] || [id];
    document.querySelectorAll('aside section.step').forEach((sec) => {
      const on = show.includes(sec.id);
      sec.classList.toggle('tab-on', on);
      if (on && sec._expand) sec._expand();
    });
    panel.scrollTop = 0;
  }
  function syncTabs() {
    const tabs = $('sheet-tabs');
    if (!tabs) return;
    tabs.querySelectorAll('button').forEach((b) => {
      const id = b.dataset.tab;
      if (!$(id)) return;
      b.disabled = !!$(id).hidden;
    });
    renumberSteps();
    const panel = document.querySelector('.panel');
    if (mobileQuery.matches) {
      const cur = panel.dataset.tab;
      const curBtn = cur && tabs.querySelector(`[data-tab="${cur}"]`);
      if (!cur || !curBtn || curBtn.disabled) selectTab(state.drawings.length ? 'compose-section' : 'import-section');
    } else { panel.classList.remove('tabbed'); panel.removeAttribute('data-tab'); }
  }
  (function sheetTabs() {
    const tabs = $('sheet-tabs');
    if (!tabs) return;
    // en plein écran, il ne reste que cette barre : choisir une section fait remonter le tiroir
    const leaveFull = () => { if (document.body.classList.contains('stage-full')) $('zoom-full').click(); };
    tabs.querySelectorAll('button[data-tab]').forEach((b) => { b.onclick = () => { leaveFull(); selectTab(b.dataset.tab); }; });
    // « Mon compte », dans l'en-tête du téléphone : l'onglet Compte (son bouton n'est plus dans la barre)
    // (le panneau du compte s'ouvre directement : connexion, ou profil une fois connecté)
    if ($('acc-head')) $('acc-head').onclick = () => { if (window.openAccount) window.openAccount(); else { leaveFull(); selectTab('more'); } };
    // la poignée (double-clic) agrandit ou réduit le tiroir
    tabs.addEventListener('dblclick', () => { if (!document.body.classList.contains('stage-full')) document.body.classList.toggle('sheet-tall'); });
    // Au doigt, le tiroir suit le glissement (la barre et le tiroir seuls bougent, l'œuvre attend la
    // fin du geste), puis se cale sur la hauteur la plus proche : barre seule (plein écran), hauteur
    // normale (ou la fiche d'un dessin, à mi-hauteur) ou tiroir agrandi. Un geste vif va dans son sens.
    const body = document.body, panel = document.querySelector('.panel');
    const heights = () => {
      const H = window.innerHeight;
      const safe = parseFloat(getComputedStyle(body).getPropertyValue('--safe-b')) || 0;
      return [tabs.getBoundingClientRect().height + safe, (body.classList.contains('sheet-detail') ? 0.52 : 0.42) * H, 0.86 * H];
    };
    const setVar = (h) => [panel, tabs].forEach((el) => (h === null ? el.style.removeProperty('--sheet') : el.style.setProperty('--sheet', `${h}px`)));
    let drag = null;
    tabs.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      drag = { y0: e.touches[0].clientY, h0: panel.getBoundingClientRect().height, on: false, pts: [[performance.now(), e.touches[0].clientY]] };
    }, { passive: true });
    tabs.addEventListener('touchmove', (e) => {
      if (!drag) return;
      const y = e.touches[0].clientY, dy = y - drag.y0;
      if (!drag.on) { if (Math.abs(dy) < 6) return; drag.on = true; body.classList.add('sheet-drag'); }
      e.preventDefault();
      const [lo, , hi] = heights();
      let h = drag.h0 - dy;
      // au-delà des butées, le tiroir résiste
      if (h > hi) h = hi + (h - hi) * 0.25; else if (h < lo) h = lo - (lo - h) * 0.25;
      setVar(h);
      drag.h = h;
      drag.pts.push([performance.now(), y]);
      if (drag.pts.length > 6) drag.pts.shift();
    }, { passive: false });
    const endDrag = () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.on) return;
      const hs = heights();
      const now = performance.now();
      const old = d.pts.find(([t]) => now - t <= 120) || d.pts[0];
      const v = old ? (d.pts[d.pts.length - 1][1] - old[1]) / Math.max(1, now - old[0]) : 0; // px/ms, positif vers le bas
      let i;
      if (Math.abs(v) > 0.45) {
        // geste vif : le palier suivant dans le sens du geste
        i = v < 0 ? hs.findIndex((h) => h > d.h + 8) : hs.length - 1 - hs.slice().reverse().findIndex((h) => h < d.h - 8);
        if (i < 0 || i >= hs.length) i = v < 0 ? hs.length - 1 : 0;
      } else {
        i = hs.reduce((bi, h, k) => (Math.abs(h - d.h) < Math.abs(hs[bi] - d.h) ? k : bi), 0);
      }
      // du point où le doigt a lâché, le tiroir glisse vers son palier (la transition reprend)
      setVar(d.h);
      void panel.offsetHeight;
      body.classList.remove('sheet-drag');
      setVar(null);
      const full = body.classList.contains('stage-full');
      if (i === 0) { if (!full) $('zoom-full').click(); return; }
      if (full) leaveFull();
      body.classList.toggle('sheet-tall', i === 2);
    };
    tabs.addEventListener('touchend', endDrag, { passive: true });
    tabs.addEventListener('touchcancel', endDrag, { passive: true });
    const obs = new MutationObserver(syncTabs);
    document.querySelectorAll('aside section.step').forEach((sec) => obs.observe(sec, { attributes: true, attributeFilter: ['hidden'] }));
    const onMedia = () => syncTabs();
    if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onMedia); else mobileQuery.addListener(onMedia);
    syncTabs();
  })();

  // L'atelier s'ouvre en français ; un navigateur sans le français parmi ses langues se voit proposer
  // la version anglaise, une seule fois (pas de bascule automatique : l'adresse sans paramètre reste
  // la page française, celle que les moteurs de recherche indexent).
  (function langOffer() {
    const el = $('lang-offer');
    if (!el || !window.I18n || I18n.lang !== 'fr') return;
    let chosen = null, seen = null;
    try { chosen = localStorage.getItem('atelier-gribouille:lang'); seen = localStorage.getItem('atelier-gribouille:lang-offer'); } catch (e) { /* ignoré */ }
    if (chosen || seen) return;
    const langs = navigator.languages || [navigator.language];
    if (langs.some((l) => /^fr\b/i.test(l))) return;
    el.hidden = false;
    document.body.classList.add('has-lang-offer');
    $('lang-offer-close').onclick = () => { el.hidden = true; document.body.classList.remove('has-lang-offer'); try { localStorage.setItem('atelier-gribouille:lang-offer', '1'); } catch (e) { /* ignoré */ } };
  })();

  fillFormats();
  fillGround();

  // ---------- Panier ----------
  /*
   * Le panier garde des compositions et le produit choisi pour chacune (catalogue de la page Tarifs).
   * Chaque composition y est figée telle quelle (mise en place, retouches, réglages) dans IndexedDB,
   * ses images partagées avec le brouillon (écrites une seule fois) ; la liste elle-même, légère, est
   * dans localStorage. « Commander » sauvegarde les compositions dans le compte, puis prépare le
   * message de commande avec le récapitulatif.
   */
  const CART_KEY = 'atelier-gribouille:panier', ORDERS_KEY = 'atelier-gribouille:commandes';
  const ORDER_MAIL = 'contact@ateliergribouille.art';
  // la commande par e-mail préparée (sans paiement en ligne) : le récapitulatif, en attente de l'envoi ;
  // gardée dans le navigateur (le passage par l'app Mail peut recharger la page), deux jours au plus
  const MAIL_KEY = 'atelier-gribouille:commande-email';
  let mailOrder = (() => {
    try { const m = JSON.parse(localStorage.getItem(MAIL_KEY) || 'null'); return m && m.ref && m.key && Date.now() - Date.parse(m.at) < 2 * 864e5 ? m : null; } catch (e) { return null; }
  })();
  function setMailOrder(m) {
    mailOrder = m;
    try { if (m) localStorage.setItem(MAIL_KEY, JSON.stringify(m)); else localStorage.removeItem(MAIL_KEY); } catch (e) { /* ignoré */ }
  }
  // tailles vendues : les cadres de l'atelier Impression (PRINT_FRAMES)
  const SIZES = { '21x30': [21, 30], '30x40': [30, 40], '40x50': [40, 50], '50x70': [50, 70], '70x100': [70, 100] };
  const PRICES = {
    hd: 29, guide: 29,
    print: {
      papier: { '21x30': 39, '30x40': 49, '40x50': 69, '50x70': 99, '70x100': 129 },
      cadre: { '21x30': 59, '30x40': 79, '40x50': 99, '50x70': 129, '70x100': 189 },
      // (pas d'impression sur toile pour l'instant : un ancien article « toile » du panier n'est plus valable)
    },
  };
  /*
   * Kit DIY : une base (guide personnalisé imprimé et gabarits de découpe à l'échelle, livrés) et des
   * options à cocher, chacune avec sa marge. Coûts estimés (achat, TTC) → prix de vente :
   *  - toile vierge sur châssis, à la taille de l'œuvre (trois toiles : CULTURA) : 45 € le 80 × 80,
   *    59 € le 100 × 100, 79 € le 130 × 97, selon la surface (KIT_CANVAS) ;
   *  - colle vinylique et vernis de finition : ~5 € → 11 € ;
   *  - pinceaux plats (deux) : ~2,50 € → 6 € ;
   *  - base (impression du guide et des gabarits, emballage, livraison) : ~20 € → 45 €.
   * Le kit complet (base et toutes les options) : 107 € en 80 × 80, 121 € en 100 × 100, 141 € en
   * 130 × 97, les totaux affichés sur la page Tarifs.
   */
  const KIT_BASE = 45;
  const KIT_OPTIONS = { toile: null, colle: 11, pinceau: 6 }; // (toile : selon la surface)
  const KIT_CANVAS = [[1200, 17], [2000, 22], [3600, 27], [5400, 35], [7500, 45], [10000, 59], [Infinity, 79]]; // [surface max en cm², prix]
  const kitCanvasPrice = (W, H) => KIT_CANVAS.find(([a]) => Number(W) * Number(H) <= a)[1];
  // options d'un article (relu du navigateur ou du compte : seules les trois options connues, en booléens ;
  // un ancien kit sans options est le kit complet)
  const kitOpts = (it) => { const k = it.kit && typeof it.kit === 'object' ? it.kit : {}; return { toile: k.toile !== false, colle: k.colle !== false, pinceau: k.pinceau !== false }; };
  const kitOptionPrice = (k, W, H) => (k === 'toile' ? kitCanvasPrice(W, H) : KIT_OPTIONS[k]);
  const kitPrice = (it) => { const o = kitOpts(it); return Object.keys(KIT_OPTIONS).reduce((t, k) => t + (o[k] ? kitOptionPrice(k, it.W, it.H) : 0), KIT_BASE); };
  const unitPrice = (it) => (it.product === 'print' ? PRICES.print[it.finish][it.size] : it.product === 'kit' ? kitPrice(it) : PRICES[it.product]);
  /*
   * Paiement en ligne (Stripe) : activé pour tous par la configuration (ATELIER_CONFIG.payments =
   * 'stripe'), ou, en essai, pour l'onglet ouvert avec ?paiement=test (?paiement=non l'arrête) ; sinon
   * « Commander » prépare l'e-mail de commande. Livraison à domicile en France métropolitaine : les
   * montants de la fonction serveur (supabase/functions/_shared/commande.js, qui seule fait foi ; un
   * test vérifie qu'ils sont les mêmes) — l'article le plus cher à expédier, plus 5 € par article
   * imprimé de plus ; le kit a sa livraison comprise ; fichier et guide : rien à livrer.
   */
  const SHIPPING = {
    domicile: {
      papier: { '21x30': 9.9, '30x40': 9.9, '40x50': 9.9, '50x70': 9.9, '70x100': 11.9 },
      cadre: { '21x30': 14.9, '30x40': 19.9, '40x50': 19.9, '50x70': 24.9, '70x100': 39.9 },
    },
    express: {
      papier: { '21x30': 19.9, '30x40': 19.9, '40x50': 19.9, '50x70': 19.9, '70x100': 21.9 },
      cadre: { '21x30': 24.9, '30x40': 29.9, '40x50': 29.9, '50x70': 34.9, '70x100': 49.9 },
    },
    extra: 5,
  };
  // la livraison du panier pour un mode : domicile (Colissimo, 2 à 3 jours), express (Chronopost, 24 h)
  const shippingOf = (items, mode = 'domicile') => {
    const each = [];
    items.filter((it) => it.product === 'print').forEach((it) => { for (let i = 0; i < it.qty; i++) each.push(SHIPPING[mode][it.finish][it.size]); });
    if (!each.length) return 0;
    if (each.some((v) => v == null)) return null;
    return Math.round((Math.max(...each) + SHIPPING.extra * (each.length - 1)) * 100) / 100;
  };
  const PAY_TEST_KEY = 'atelier.paiement-test';
  try {
    if (/[?&]paiement=test\b/.test(location.search)) sessionStorage.setItem(PAY_TEST_KEY, '1');
    if (/[?&]paiement=non\b/.test(location.search)) sessionStorage.removeItem(PAY_TEST_KEY);
  } catch (e) { /* stockage indisponible */ }
  const payOnline = () => {
    if ((window.ATELIER_CONFIG || {}).payments === 'stripe') return true;
    try { return sessionStorage.getItem(PAY_TEST_KEY) === '1'; } catch (e) { return false; }
  };
  // produits de chaque atelier : impression (tirages, fichier) ou toile (guide et kit, à réaliser soi-même)
  const MODE_PRODUCTS = { impression: ['print', 'hd'], toile: ['guide', 'kit'] };
  const euros = (v) => v.toLocaleString(I18n.locale, { style: 'currency', currency: 'EUR' });
  const sizeLabel = (size, W, H) => { const [a, b] = SIZES[size]; return W >= H ? `${b} × ${a} cm` : `${a} × ${b} cm`; };
  // encadré : la couleur du cadre et le passe-partout (sans : l'impression a la taille du cadre ; avec :
  // la taille en dessous, le passe-partout faisant la différence) ; mêmes cadres que la mise en scène
  const CART_FRAMES = ['bois-clair', 'bois-noir', 'bois-blanc', 'metal']; // (plus de bois foncé)
  const frameKindName = (k) => { const n = (FRAME_KINDS[k] || FRAME_KINDS['bois-clair']).name; return n.charAt(0).toUpperCase() + n.slice(1); };
  // la taille de l'impression (orientée comme l'œuvre)
  function printSizeOf(it) {
    const f = PRINT_FRAMES.find((x) => x.key === it.size) || PRINT_FRAMES[1];
    const [a, b] = it.finish === 'cadre' && it.mat ? f.mat : f.print;
    return it.W >= it.H ? `${fmt(Math.max(a, b))} × ${fmt(Math.min(a, b))} cm` : `${fmt(Math.min(a, b))} × ${fmt(Math.max(a, b))} cm`;
  }
  // la zone où l'œuvre s'imprime : toute l'impression, moins la bordure blanche (affiche, ou encadré
  // sans passe-partout, avec bordure)
  function printAreaOf(it) {
    const f = PRINT_FRAMES.find((x) => x.key === it.size) || PRINT_FRAMES[1];
    const [a, b] = it.finish === 'cadre' && it.mat ? f.mat : f.print;
    const m = it.margin && !(it.finish === 'cadre' && it.mat) ? MARGIN_CM : 0;
    const pw = it.W >= it.H ? Math.max(a, b) : Math.min(a, b), ph = it.W >= it.H ? Math.min(a, b) : Math.max(a, b);
    return [pw - 2 * m, ph - 2 * m];
  }
  // l'œuvre imprimée dans cette zone, en clair (la composition est toujours mise aux proportions de cette zone,
  // voir printedComp : elle la remplit)
  function printedSizeOf(it) {
    const [pw, ph] = printAreaOf(it);
    return `${fmt(pw)} × ${fmt(ph)} cm`;
  }
  function productLabel(it) {
    // (le même libellé que celui de la commande, côté serveur : itemLabel de supabase/functions/_shared/commande.js)
    if (it.product === 'print' && it.finish === 'cadre') {
      const frame = frameKindName(it.frame).toLowerCase(), size = sizeLabel(it.size, it.W, it.H);
      return it.mat
        ? tr`Tableau encadré ${size}, cadre ${frame}, avec passe-partout (impression ${printSizeOf(it)})`
        : it.margin ? tr`Tableau encadré ${size}, cadre ${frame}, bordure blanche de ${fmt(MARGIN_CM)} cm` : tr`Tableau encadré ${size}, cadre ${frame}, sans passe-partout`;
    }
    if (it.product === 'print') return it.margin ? tr`Affiche ${sizeLabel(it.size, it.W, it.H)}, bordure blanche de ${fmt(MARGIN_CM)} cm` : tr`Affiche ${sizeLabel(it.size, it.W, it.H)}`;
    // fichier HD : à la taille d'impression choisie (un article d'avant ce choix n'en a pas)
    if (it.product === 'hd' && SIZES[it.size]) return it.margin ? tr`Fichier HD ${sizeLabel(it.size, it.W, it.H)}, bordure blanche de ${fmt(MARGIN_CM)} cm` : tr`Fichier HD ${sizeLabel(it.size, it.W, it.H)}`;
    // collage avec les originaux : la toile est celle de la composition, à sa taille
    const toile = `${fmt(it.W)} × ${fmt(it.H)}`;
    if (it.product === 'kit') {
      const o = kitOpts(it);
      const parts = [tr('guide imprimé et gabarits'), o.toile ? tr`toile ${toile} cm` : tr('sans toile'), o.colle ? tr('colle et vernis') : null, o.pinceau ? tr('pinceaux') : null].filter(Boolean);
      return tr`Kit DIY : ${parts.join(', ')}`;
    }
    return { hd: tr('Fichier HD'), guide: tr('Guide DIY') }[it.product];
  }
  // (le panier est relu du navigateur : chaque article est vérifié, et son prix toujours recalculé
  // d'après le catalogue — jamais celui qui a été stocké)
  // (seulement les clés du catalogue, pas celles héritées comme « constructor » ; des tailles d'œuvre
  // plausibles, en cm : le prix du kit en dépend)
  const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
  const inCm = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 5 && n <= 400; };
  const validItem = (it) => it && typeof it === 'object' && typeof it.recId === 'string' && /^(panier-[a-z0-9]+|cloud:[0-9a-f-]{8,40})$/.test(it.recId)
    && ['print', 'hd', 'guide', 'kit'].includes(it.product) && (it.product !== 'print' || (own(PRICES.print, it.finish) && own(SIZES, it.size)))
    && inCm(it.W) && inCm(it.H);
  // une œuvre faite avec les dessins originaux n'existe qu'en un exemplaire : guide et kit se
  // commandent à l'unité ; le tableau imprimé et le fichier HD, en plusieurs exemplaires
  const ONE_OFF = ['hd', 'guide', 'kit'];
  const maxQty = (it) => (ONE_OFF.includes(it.product) ? 1 : 20);
  function loadCart() {
    let c;
    try { c = JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch (e) { c = []; }
    if (!Array.isArray(c)) return [];
    return c.filter(validItem).map((it) => Object.assign(it, {
      qty: clamp(Math.round(Number(it.qty)) || 1, 1, maxQty(it)), W: Number(it.W), H: Number(it.H),
      title: String(it.title || ''), styleName: String(it.styleName || ''), refs: Array.isArray(it.refs) ? it.refs.map(String) : [],
      frame: CART_FRAMES.includes(it.frame) || it.frame === 'bois-fonce' ? it.frame : 'bois-clair', mat: it.mat === true, // (un article déjà au panier en bois foncé le garde)
      unit: unitPrice(it),
    }));
  }
  function saveCart(items) { let ok = true; try { localStorage.setItem(CART_KEY, JSON.stringify(items)); } catch (e) { ok = false; /* stockage plein */ } renderCartButton(); return ok; }
  // images dont le panier a besoin (à ne pas effacer avec le brouillon)
  // (les images des articles et leur guide de découpe : le ménage des fichiers de l'appareil n'y touche pas)
  const cartRefs = () => new Set(loadCart().flatMap((it) => (it.refs || []).concat(it.guideRef ? [it.guideRef] : [])));
  function renderCartButton() {
    const n = loadCart().reduce((s, it) => s + it.qty, 0);
    document.querySelectorAll('.cart-btn').forEach((b) => {
      // sur ordinateur, le bouton « Panier » n'apparaît qu'avec des articles ; sur téléphone, l'onglet
      // Panier reste en place et son compteur ne s'affiche qu'avec des articles
      const head = b.classList.contains('cart-btn-tab'); // (le dernier onglet du tiroir, sur téléphone)
      b.hidden = !n && !head;
      const c = b.querySelector('.cart-count');
      c.textContent = String(n);
      c.hidden = head && !n;
      b.setAttribute('aria-label', n ? tr`Panier : ${n} article(s)` : tr('Panier'));
    });
  }
  // « Commander », bien en vue : la composition affichée est proposée au choix du produit (la
  // fenêtre « Ajouter au panier ») ; un lien y mène au panier s'il contient déjà des articles
  // fromScene : depuis la mise en scène, la finition qu'on vient d'y choisir ; ailleurs, encadré d'office
  function orderNow(fromScene) {
    if (!state.comp) return;
    const st = STYLES.find((x) => x.id === state.comp.style);
    openCartAdd(state.comp, titleFor(state.comp.style) || (st ? st.name : tr('Composition')), st ? st.name : '', { keepFinish: fromScene === true });
  }
  document.querySelectorAll('.order-cta').forEach((b) => (b.onclick = () => orderNow()));
  $('cart-add-view').onclick = () => { closeModal($('cart-add')); openCart(); };
  $('shortcuts-open').onclick = () => openModal($('shortcuts'));

  // fenêtres
  // Fenêtres (role="dialog", aria-modal) : le focus y entre à l'ouverture, Tab et Maj+Tab bouclent à
  // l'intérieur (Échap reste donc toujours reçu), et à la fermeture il revient là où il était avant.
  (function dialogFocus() {
    const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')];
    const shown = (el) => !el.hidden && getComputedStyle(el).display !== 'none';
    const top = () => dialogs.filter(shown).sort((a, b) => (Number(getComputedStyle(b).zIndex) || 0) - (Number(getComputedStyle(a).zIndex) || 0))[0] || null;
    const focusables = (el) => [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
      .filter((x) => x.getClientRects().length && !x.closest('[hidden]'));
    let before = null;
    document.addEventListener('focusin', (e) => { if (!dialogs.some((d) => shown(d) && d.contains(e.target))) before = e.target; });
    // (sur window : la retouche arrête la propagation de ses touches, pas les autres écoutes de window)
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const d = top();
      if (!d) return;
      const f = focusables(d);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement);
      if (i < 0 || (e.shiftKey && i === 0) || (!e.shiftKey && i === f.length - 1)) {
        e.preventDefault();
        f[i < 0 ? 0 : e.shiftKey ? f.length - 1 : 0].focus();
      }
    }, true);
    const watch = new MutationObserver((muts) => muts.forEach((m) => {
      const d = m.target;
      if (shown(d)) {
        if (!d.contains(document.activeElement)) { const f = focusables(d); if (f.length) f[0].focus({ preventScroll: true }); }
      } else if (!top() && before && before.isConnected && before.getClientRects().length && (document.activeElement === document.body || d.contains(document.activeElement))) {
        before.focus({ preventScroll: true });
      }
    }));
    dialogs.forEach((d) => watch.observe(d, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] }));
  })();
  // Le retour arrière (téléphone, navigateur) ferme la fenêtre ouverte au lieu de quitter l'atelier : chaque
  // fenêtre qui a un bouton de fermeture ajoute une entrée à l'historique en s'ouvrant ; fermée autrement
  // (bouton, Échap, fond), elle retire son entrée (le retour arrière qui en résulte est ignoré)
  (function dialogHistory() {
    const H = window.history; // (« history » est ici l'historique des retouches : annuler, refaire)
    const dialogs = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter((d) => d.querySelector('[data-close]'));
    const shown = (el) => !el.hidden && getComputedStyle(el).display !== 'none';
    const stack = [];
    let ignore = 0, popping = null;
    // (une fenêtre qui en remplace une autre au même moment, le panier après l'ajout au panier : l'entrée
    // de la première sert à la seconde ; un retour arrière suivi d'un ajout se croiseraient)
    const watch = new MutationObserver((muts) => {
      let closed = 0;
      const opened = [];
      [...new Set(muts.map((m) => m.target))].forEach((d) => {
        const i = stack.indexOf(d);
        if (shown(d) && i < 0) opened.push(d);
        else if (!shown(d) && i >= 0) {
          stack.splice(i, 1);
          if (popping === d) popping = null; else closed++;
        }
      });
      opened.forEach((d) => {
        stack.push(d);
        const st = Object.assign({}, H.state, { atelierDialog: d.id || true });
        try { if (closed > 0) { closed--; H.replaceState(st, ''); } else H.pushState(st, ''); } catch (e) { stack.pop(); }
      });
      for (; closed > 0; closed--) { ignore++; H.back(); }
    });
    dialogs.forEach((d) => watch.observe(d, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] }));
    window.addEventListener('popstate', () => {
      if (ignore > 0) { ignore--; return; }
      const d = stack.filter(shown).pop();
      if (!d) return;
      // (fermée comme par son bouton : ce qui doit se faire à la fermeture se fait)
      popping = d;
      const b = d.querySelector('[data-close]');
      if (b) b.click(); else d.hidden = true;
      // (la fenêtre a refusé de se fermer : son entrée revient, pour que l'historique reste juste)
      if (shown(d)) { popping = null; try { H.pushState(Object.assign({}, H.state, { atelierDialog: d.id || true }), ''); } catch (e) { /* ignoré */ } }
    });
  })();
  const openModal = (el) => { el.hidden = false; const f = el.querySelector('button:not([hidden]), input'); if (f) f.focus({ preventScroll: true }); };
  const closeModal = (el) => { el.hidden = true; };
  ['cart-add', 'cart', 'shortcuts', 'camera-advice', 'del-drawing', 'share-modal', 'share-receive'].forEach((id) => { // (le conseil photo se ferme aussi sans ouvrir l'appareil)
    const el = $(id);
    el.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => closeModal(el)));
    el.addEventListener('click', (e) => { if (e.target === el) closeModal(el); });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(el); });
  });
  // « Continuer mes créations » (panier) : le panier se ferme et la fenêtre « Reprendre votre œuvre ? »
  // s'ouvre, avec l'œuvre en cours — la reprendre (rien ne bouge si elle est déjà affichée), ou en
  // commencer une nouvelle (elle reste dans Mes œuvres) ; sans œuvre en cours, le panier se ferme seulement
  $('cart-continue').onclick = async () => {
    closeModal($('cart'));
    if (state.comp && state.drawings.length && !onlySamples() && !state.copyOf) { clearTimeout(draftTimer); await saveDraft().catch(() => {}); }
    const rec = await dbGet(DRAFT_ID).catch(() => null);
    if (!rec || !rec.drawings || !rec.drawings.length || onlySamples()) return;
    // l'œuvre déjà affichée : la reprendre ne change rien ; une nouvelle la range dans Mes œuvres
    // (comme le bouton « Nouvelle œuvre ») ; l'atelier vide : la reprendre la rouvre
    if (state.drawings.length) offerResume(rec, () => {}, () => startOver());
    else offerResume(rec);
  };

  // le cadre d'une composition : celui choisi quand elle a été composée ; sinon celui dont l'impression
  // (sans ou avec passe-partout) a sa taille ; sinon le plus proche par le grand côté
  function frameForComp(comp) {
    if (comp.frameKey && SIZES[comp.frameKey]) return comp.frameKey;
    const W = Math.max(comp.W, comp.H), H = Math.min(comp.W, comp.H);
    const same = (p) => Math.abs(Math.max(p[0], p[1]) - W) < 0.3 && Math.abs(Math.min(p[0], p[1]) - H) < 0.3;
    const f = PRINT_FRAMES.find((x) => same(x.print)) || PRINT_FRAMES.find((x) => same(x.mat));
    if (f) return f.key;
    return Object.keys(SIZES).reduce((best, k) => (Math.abs(SIZES[k][1] - W) < Math.abs(SIZES[best][1] - W) ? k : best), '30x40');
  }

  let pending = null; // composition à ajouter : { comp, title, styleName }
  const choice = { product: 'print', finish: 'cadre', size: '50x70', qty: 1, kit: { toile: true, colle: true, pinceau: true }, frame: 'bois-clair', mat: false, margin: false };
  function renderCartAdd() {
    const box = $('cart-add'), { comp } = pending;
    box.querySelector('.cart-what img').src = pending.thumb;
    box.querySelector('.cart-what-name').textContent = pending.title;
    // les dessins qui risquent d'être flous à l'impression : rappelés avant d'ajouter (on peut quand même)
    const qa = $('cart-add-quality');
    qa.hidden = !(printMode() && state.qualityText);
    qa.classList.toggle('bad', !!state.qualityBad);
    qa.querySelector('span').textContent = state.qualityText ? `${state.qualityText} ${tr('Vous pouvez commander quand même, ou les remplacer d’abord.')}` : '';
    // seuls les produits de l'atelier en cours (impression ou toile)
    const products = MODE_PRODUCTS[modeOf()];
    if (!products.includes(choice.product)) choice.product = products[0];
    box.querySelectorAll('[data-mode]').forEach((el) => { el.hidden = el.dataset.mode !== modeOf(); });
    box.querySelectorAll('input[name="cart-prod"]').forEach((r) => { r.checked = r.value === choice.product; r.closest('.cart-prod').classList.toggle('on', r.checked); });
    box.querySelector('[data-price="print"]').textContent = tr`dès ${euros(Math.min(...Object.values(PRICES.print.papier)))}`;
    ['hd', 'guide'].forEach((k) => { box.querySelector(`[data-price="${k}"]`).textContent = euros(PRICES[k]); });
    box.querySelector('[data-price="kit"]').textContent = euros(kitPrice({ W: comp.W, H: comp.H, kit: choice.kit }));
    box.querySelector('input[value="kit"]').closest('label').querySelector('b').textContent = tr`Kit DIY ${fmt(comp.W)} × ${fmt(comp.H)}`;
    // les options du kit, chacune avec son prix (la toile, à la taille de l'œuvre)
    box.querySelector('.cart-kit').hidden = choice.product !== 'kit' || printMode();
    box.querySelectorAll('.cart-kit input[data-kit]').forEach((c) => {
      const k = c.dataset.kit;
      c.checked = !!choice.kit[k];
      c.closest('label').querySelector('em').textContent = `+ ${euros(kitOptionPrice(k, comp.W, comp.H))}`;
      if (k === 'toile') c.closest('label').querySelector('b').textContent = tr`Toile vierge sur châssis ${fmt(comp.W)} × ${fmt(comp.H)} cm`;
    });
    box.querySelector('.cart-print:not(.cart-hd)').hidden = choice.product !== 'print' || !printMode();
    // fichier HD : la taille d'impression (sans prix : le fichier a le sien) et la bordure blanche
    box.querySelector('.cart-hd').hidden = choice.product !== 'hd' || !printMode();
    box.querySelectorAll('[data-finish]').forEach((b) => b.classList.toggle('on', b.dataset.finish === choice.finish));
    // encadré : couleur du cadre et passe-partout ; les tailles du cadre et de l'impression, en clair
    const framed = choice.product === 'print' && choice.finish === 'cadre';
    // encadré avec passe-partout : pas de 21 × 30 (l'impression n'y ferait que 13 × 18) ; le 30 × 40 le remplace
    const noSmall = framed && !!choice.mat;
    if (noSmall && choice.size === '21x30') choice.size = '30x40';
    // le sous-titre suit le choix : tableau encadré ou affiche à la taille choisie, fichier HD à sa
    // taille d'impression ; en collage, la toile à la taille de l'œuvre
    const hdSub = Object.assign({ W: comp.W, H: comp.H }, choice, { finish: 'papier', mat: false });
    box.querySelector('.cart-what-size').textContent = !printMode() ? tr`${pending.styleName} · toile de ${fmt(comp.W)} × ${fmt(comp.H)} cm`
      : choice.product === 'hd' ? tr`${pending.styleName} · fichier HD de ${printSizeOf(hdSub)}`
        : choice.finish === 'cadre' ? tr`${pending.styleName} · tableau encadré de ${sizeLabel(choice.size, comp.W, comp.H)}`
          : tr`${pending.styleName} · affiche de ${sizeLabel(choice.size, comp.W, comp.H)}`;
    box.querySelectorAll('[data-size]').forEach((b) => {
      b.hidden = noSmall && b.dataset.size === '21x30';
      b.classList.toggle('on', b.dataset.size === choice.size);
      b.innerHTML = `${sizeLabel(b.dataset.size, comp.W, comp.H).replace(' cm', '')}${b.closest('.cart-hd') ? '' : `<small>${euros(PRICES.print[choice.finish][b.dataset.size])}</small>`}`;
    });
    // la bordure blanche : sur papier, ou encadré sans passe-partout ; jamais en 21 × 30
    const paper = choice.product === 'print' && choice.finish === 'papier';
    choice.margin = marginPref() && choice.size !== NO_MARGIN_SIZE;
    const border = (paper || (framed && !choice.mat)) && choice.size !== NO_MARGIN_SIZE;
    box.querySelectorAll('.cart-frame').forEach((el) => { el.hidden = el.classList.contains('cart-margin-field') ? !border : !framed; });
    box.querySelectorAll('[data-margin]').forEach((b) => b.classList.toggle('on', (b.dataset.margin === '1') === !!choice.margin));
    // (le fichier HD en 21 × 30 : pas de bordure blanche, le choix n'est pas montré)
    const hdMargin = box.querySelector('.cart-hd-margin');
    if (hdMargin) hdMargin.hidden = choice.size === NO_MARGIN_SIZE;
    box.querySelectorAll('[data-frame-kind]').forEach((b) => {
      const on = b.dataset.frameKind === choice.frame;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.style.setProperty('--fc', `rgb(${FRAME_KINDS[b.dataset.frameKind].rgb.join(',')})`);
    });
    box.querySelector('.cart-frame-name').textContent = frameKindName(choice.frame);
    box.querySelectorAll('[data-mat]').forEach((b) => b.classList.toggle('on', (b.dataset.mat === '1') === !!choice.mat));
    const hdIt = Object.assign({ W: comp.W, H: comp.H }, choice, { finish: 'papier', mat: false });
    box.querySelector('.cart-hd-dims').innerHTML = choice.margin
      ? tr`Fichier HD de <b>${printSizeOf(hdIt)}</b> à 300 dpi, avec une bordure blanche de ${fmt(MARGIN_CM)} cm : l’œuvre en <b>${printedSizeOf(hdIt)}</b>`
      : tr`Fichier HD de <b>${printSizeOf(hdIt)}</b> à 300 dpi`;
    const dims = box.querySelector('.cart-dims:not(.cart-hd-dims)'), cur = Object.assign({ W: comp.W, H: comp.H }, choice);
    dims.hidden = choice.product !== 'print';
    dims.innerHTML = framed
      ? (choice.mat
        ? tr`<b>Cadre ${sizeLabel(choice.size, comp.W, comp.H)}</b> · impression <b>${printSizeOf(cur)}</b>, entourée d’un passe-partout blanc`
        : choice.margin
          ? tr`<b>Cadre ${sizeLabel(choice.size, comp.W, comp.H)}</b> · impression <b>${printSizeOf(cur)}</b>, à la taille du cadre, avec une bordure blanche de ${fmt(MARGIN_CM)} cm : l’œuvre imprimée en <b>${printedSizeOf(cur)}</b>`
          : tr`<b>Cadre ${sizeLabel(choice.size, comp.W, comp.H)}</b> · impression <b>${printSizeOf(cur)}</b>, à la taille du cadre`)
      : choice.margin
        ? tr`Affiche <b>${printSizeOf(cur)}</b>, sans cadre, avec une bordure blanche de ${fmt(MARGIN_CM)} cm : l’œuvre imprimée en <b>${printedSizeOf(cur)}</b>`
        : tr`Affiche <b>${printSizeOf(cur)}</b>, sans cadre`;
    choice.qty = clamp(choice.qty, 1, maxQty(choice));
    box.querySelector('.cart-qty-row').hidden = maxQty(choice) === 1;
    box.querySelector('.cart-qty output').textContent = String(choice.qty);
    const it = Object.assign({ W: comp.W, H: comp.H }, choice);
    box.querySelector('.cart-add-total').textContent = euros(unitPrice(it) * choice.qty);
    // recommander : le tableau imprimé seulement (ni fichier HD ; la couleur du cadre reste celle commandée)
    if (box.classList.contains('reorder')) { box.querySelector('input[value="hd"]').closest('label').hidden = true; box.querySelector('.cart-hd').hidden = true; }
    requestAnimationFrame(drawCartScene);
  }
  /*
   * La mise en scène de l'article choisi, à côté des options : le tableau imprimé à la taille choisie
   * (encadré : couleur du cadre et passe-partout ; papier : la feuille seule), l'œuvre entière dans
   * l'impression ; le fichier HD, le guide ou le kit : l'œuvre à sa taille, comme dans « Mettre en scène »
   */
  /*
   * L'œuvre telle qu'elle sera imprimée : aux proportions de l'impression choisie, à surface égale
   * (fitCompTo, comme un changement de cadre dans Tailles : les dessins gardent leur taille, leurs
   * places suivent, les pages de fond couvrent toujours tout) ; ni marge blanche, ni bord rogné. Une
   * copie : l'œuvre affichée ne change pas.
   */
  function printedComp(comp) {
    if (!['print', 'hd'].includes(choice.product) || !printMode()) return comp;
    // (fichier HD : une affiche à la taille choisie)
    const [pw, ph] = printAreaOf(Object.assign({ W: comp.W, H: comp.H }, choice, choice.product === 'hd' ? { finish: 'papier', mat: false } : {}));
    return fitCopy(comp, pw / ph);
  }
  // l'œuvre aux proportions r (largeur / hauteur), à surface égale : une copie (voir printedComp), ou
  // l'œuvre elle-même si elle a déjà ces proportions
  function fitCopy(comp, r) {
    if (Math.abs(r - comp.W / comp.H) < 0.002) return comp;
    const layer = (L) => Object.assign({}, L, L.clip ? { clip: L.clip.map((q) => q.slice()) } : {});
    const copy = Object.assign({}, comp, {
      items: comp.items.map(layer), bg: comp.bg.map(layer),
      frames: comp.frames && comp.frames.map((x) => Object.assign({}, x)),
      tiles: comp.tiles && comp.tiles.map((x) => Object.assign({}, x)),
      lines: comp.lines && comp.lines.map((x) => x.slice()),
    });
    const W = Math.sqrt(comp.W * comp.H * r);
    fitCompTo(copy, W, W / r);
    return copy;
  }
  function cartSceneSpec() {
    const comp = printedComp(pending.comp);
    const land = comp.W >= comp.H, or = ([a, b]) => (land ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)]);
    if (choice.product === 'print' && printMode()) {
      const f = PRINT_FRAMES.find((x) => x.key === choice.size) || PRINT_FRAMES[1];
      const framed = choice.finish === 'cadre', mat = framed && !!choice.mat;
      const [Pw, Ph] = or(mat ? f.mat : f.print);
      const [Fw, Fh] = framed ? or([f.w, f.h]) : [Pw, Ph];
      return { comp, framed, kind: framed ? choice.frame : null, mat, Fw, Fh, Pw, Ph, paper: !framed, margin: !mat && choice.margin ? MARGIN_CM : 0, fill: true };
    }
    return { comp, framed: false, kind: null, mat: false, Fw: comp.W, Fh: comp.H, paper: printMode(), fill: true };
  }
  function drawCartScene() {
    const cv = $('cart-scene');
    if (!pending || !cv || $('cart-add').hidden || !cv.clientWidth) return;
    // la pièce de la mise en scène
    const spec = cartSceneSpec();
    const room = sceneRoom();
    if (!roomReady(room)) return; // (redessinée quand les images de la pièce sont là : scheduleScene)
    cv.dataset.room = room;
    paintRoom(cv, null, room, spec);
  }
  // les choix gardés pendant la connexion Google (voir AFTER_CHOICE_KEY), relus avec prudence : seules les
  // valeurs connues reviennent, la fenêtre « Ajouter au panier » déjà ouverte
  function restoreChoice() {
    let c = null;
    try { c = JSON.parse(sessionStorage.getItem(AFTER_CHOICE_KEY) || 'null'); sessionStorage.removeItem(AFTER_CHOICE_KEY); } catch (e) { c = null; }
    if (!c || typeof c !== 'object' || $('cart-add').hidden) return;
    if ((MODE_PRODUCTS[modeOf()] || []).includes(c.product)) choice.product = c.product;
    if (c.finish === 'papier' || c.finish === 'cadre') { choice.finish = c.finish; setSceneFinish(c.finish); }
    if (PRINT_FRAMES.some((f) => f.key === c.size)) choice.size = c.size;
    if (CART_FRAMES.includes(c.frame) || c.frame === 'bois-fonce') choice.frame = c.frame;
    if (typeof c.mat === 'boolean') choice.mat = c.mat;
    // (la bordure blanche : la préférence de l'appareil, que la fenêtre relit)
    if (typeof c.margin === 'boolean') setPrintMargin(c.margin && choice.size !== NO_MARGIN_SIZE);
    if (Number.isInteger(c.qty)) choice.qty = clamp(c.qty, 1, maxQty(choice));
    if (c.kit && typeof c.kit === 'object') ['toile', 'colle', 'pinceau'].forEach((k) => { if (typeof c.kit[k] === 'boolean') choice.kit[k] = c.kit[k]; });
    renderCartAdd();
  }
  function openCartAdd(comp, title, styleName, opts) {
    if (comp && !(opts && opts.reorder) && onlySamples()) { notice(tr('L’exemple ne peut pas être commandé : importez vos propres dessins pour créer votre œuvre.')); return; }
    const n = loadCart().reduce((t, it) => t + it.qty, 0);
    $('cart-add-view').hidden = !n;
    $('cart-add-view').textContent = tr`Voir mon panier (${n})`;
    if (!comp) return;
    // (l'œuvre part dans le compte pendant qu'on choisit le format : l'article n'aura presque rien à envoyer)
    if (!(opts && opts.reorder)) sendWorkNow();
    const again = (opts && opts.reorder) || null;
    // (recommander une œuvre, depuis Mes commandes : l'œuvre telle quelle ; seuls la taille, l'encadrement,
    // la bordure blanche et le passe-partout se choisissent — voir reorderFromUrl)
    pending = { comp, title, styleName, thumb: thumbOfComp(comp), fromWork: again ? again.fromWork || null : null, reorder: !!again };
    $('cart-add').classList.toggle('reorder', !!again);
    $('cart-add-title').textContent = again ? tr('Recommander l’œuvre') : tr('Ajouter au panier');
    choice.size = frameForComp(comp);
    choice.qty = 1;
    // par défaut : le passe-partout de la composition, et le cadre de la mise en scène (« auto » :
    // assorti aux couleurs de l'œuvre)
    choice.mat = comp.frameKey ? !!comp.mat : printMat();
    // la finition : encadré d'office (« Commander », « Ajouter au panier ») ; depuis la mise en scène,
    // celle qu'on vient d'y choisir. La bordure blanche : celle de la mise en scène
    if (!(opts && opts.keepFinish) && sceneFinish() !== 'cadre') setSceneFinish('cadre');
    choice.finish = sceneFinish();
    choice.margin = marginPref() && choice.size !== NO_MARGIN_SIZE;
    const kind = sceneFrameChoice();
    try { choice.frame = kind !== 'auto' ? kind : pickFrameKind(artTone(comp), choice.mat); } catch (e) { choice.frame = 'bois-clair'; }
    if (again) {
      // l'article commandé, repris tel quel (ce qui change se choisit ensuite)
      choice.product = 'print';
      choice.qty = 1;
      if (again.finish === 'papier' || again.finish === 'cadre') { choice.finish = again.finish; setSceneFinish(again.finish); }
      if (PRINT_FRAMES.some((f) => f.key === again.size)) choice.size = again.size;
      if (CART_FRAMES.includes(again.frame) || again.frame === 'bois-fonce') choice.frame = again.frame;
      choice.mat = choice.finish === 'cadre' && !!again.mat;
      // (la bordure blanche commandée : la préférence de l'appareil, que la fenêtre relit)
      setPrintMargin(!!again.margin && !(choice.finish === 'cadre' && choice.mat) && choice.size !== NO_MARGIN_SIZE);
    }
    renderCartAdd();
    openModal($('cart-add'));
  }
  (function cartAddUi() {
    const box = $('cart-add');
    box.querySelectorAll('input[name="cart-prod"]').forEach((r) => (r.onchange = () => { choice.product = r.value; renderCartAdd(); }));
    box.querySelectorAll('[data-finish]').forEach((b) => (b.onclick = () => { choice.finish = b.dataset.finish; setSceneFinish(choice.finish); renderCartAdd(); }));
    box.querySelectorAll('[data-margin]').forEach((b) => (b.onclick = () => { choice.margin = b.dataset.margin === '1'; setPrintMargin(choice.margin); renderCartAdd(); syncExportMargin(); updateExportInfo(); }));
    box.querySelectorAll('[data-size]').forEach((b) => (b.onclick = () => { choice.size = b.dataset.size; renderCartAdd(); }));
    box.querySelectorAll('[data-frame-kind]').forEach((b) => (b.onclick = () => { choice.frame = b.dataset.frameKind; renderCartAdd(); }));
    box.querySelectorAll('[data-mat]').forEach((b) => (b.onclick = () => { choice.mat = b.dataset.mat === '1'; renderCartAdd(); }));
    box.querySelectorAll('[data-qty]').forEach((b) => (b.onclick = () => { choice.qty = clamp(choice.qty + Number(b.dataset.qty), 1, maxQty(choice)); renderCartAdd(); }));
    box.querySelectorAll('.cart-kit input[data-kit]').forEach((c) => (c.onchange = () => { choice.kit[c.dataset.kit] = c.checked; renderCartAdd(); }));
    // ajouter au panier demande un compte : sans compte, la fenêtre se ferme pour la connexion ou la
    // création du compte, puis l'article choisi s'ajoute de lui-même
    const addFlow = requireAccount(tr('ajouter l’œuvre au panier'), addPendingToCart);
    $('cart-add-ok').onclick = () => {
      const A = window.Account;
      if (A && A.enabled && !A.user()) closeModal($('cart-add'));
      addFlow();
    };
    // la mise en scène suit la taille de la fenêtre
    if (window.ResizeObserver) new ResizeObserver(() => drawCartScene()).observe($('cart-scene'));
  })();

  async function addPendingToCart() {
    if (!pending) return;
    const btn = $('cart-add-ok');
    const idle = btnBusy(btn, tr('Ajout au panier…'));
    try {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      // la composition est figée telle qu'elle est maintenant (images partagées, écrites une fois)
      const comp = printedComp(pending.comp); // (aux proportions de l'impression choisie)
      const rec = await snapshotComposition(pending.title, { refs: true, comp });
      rec.id = `panier-${id}`;
      rec.cart = true;
      // la même œuvre (rien retouché depuis), avec les mêmes options, est déjà au panier : sa quantité
      // augmente, sans deuxième article (ni deuxième envoi dans le compte)
      const sig = cartSig(rec), want = cartOpts(Object.assign({}, choice, { product: choice.product, finish: choice.product === 'hd' ? 'papier' : choice.finish }));
      {
        const all = loadCart(), x = all.find((y) => y.sig === sig && JSON.stringify(cartOpts(y)) === JSON.stringify(want));
        if (x) {
          const before = x.qty;
          x.qty = clamp(x.qty + choice.qty, 1, maxQty(x));
          saveCart(all);
          // (dans le compte d'abord : le panier rouvert est relu depuis le compte)
          if (x.qty !== before && isCloudItem(x) && cloudCartOn()) await window.Account.cloud.cartSet(x.recId, cartMeta(x)).catch((e) => console.error(e));
          window.Atelier.track('Panier', { produit: x.product === 'print' ? `${x.finish} ${x.size}` : x.product });
          closeModal($('cart-add'));
          openCart(x.qty !== before ? tr`« ${x.title} » est déjà dans votre panier : quantité ${x.qty}.` : tr`« ${x.title} » est déjà dans votre panier.`);
          return;
        }
      }
      await dbPut(rec);
      const it = { id, sig, recId: rec.id, refs: rec.drawings.flatMap((x) => [x.ref, savedRef(x)].filter(Boolean)), title: pending.title, styleName: pending.styleName, thumb: comp === pending.comp ? pending.thumb : thumbOfComp(comp), W: comp.W, H: comp.H, product: choice.product, finish: choice.finish, size: choice.size, qty: clamp(choice.qty, 1, maxQty(choice)) };
      // l'œuvre en cours, dont les images sont peut-être déjà dans le compte (voir cartRecForCloud)
      if (state.workId && !state.copyOf) it.workId = state.workId;
      else if (pending.fromWork) it.workId = pending.fromWork; // (recommandée : les fichiers de l'œuvre d'origine)
      if (it.product === 'kit') it.kit = Object.assign({}, choice.kit); else delete it.kit;
      // Guide ou Kit : le guide de découpe est fait maintenant, sur l'œuvre ouverte, et voyage avec l'article
      // (compte, commande) : il part dans l'e-mail de confirmation et reste avec la commande
      // (fait sur la composition ajoutée, même si l'atelier a recalculé l'œuvre affichée entre-temps)
      if ((it.product === 'guide' || it.product === 'kit') && !pending.reorder) {
        busyOn(tr('Préparation de votre guide de découpe…'));
        try {
          const g = await buildGuide(comp, (t) => busyStep(t));
          const ref = `guide-${id}`;
          pendingRefs.add(ref); // (gardé du ménage des images jusqu'à ce que l'article soit au panier)
          await filesPut(ref, { data: await g.blob.arrayBuffer(), type: 'application/pdf' });
          it.guideRef = ref;
        } catch (e) {
          // (sans guide, l'article ne vaut rien : il n'entre pas au panier, et on le dit)
          console.error('guide', e);
          dbDel(rec.id).catch(() => {});
          throw new Error(tr('le guide de découpe n’a pas pu être préparé sur cet appareil. Réessayez, de préférence depuis un ordinateur'));
        } finally { busyOff(); }
      }
      if (it.product === 'print' && it.finish === 'cadre') { it.frame = choice.frame; it.mat = !!choice.mat; } else { delete it.frame; delete it.mat; }
      if (it.product === 'hd') it.finish = 'papier'; // (le fichier : une affiche à la taille choisie)
      if ((it.product === 'print' && !(it.finish === 'cadre' && it.mat)) || it.product === 'hd') it.margin = !!choice.margin; else delete it.margin;
      it.unit = unitPrice(it);
      const items = loadCart();
      items.push(it);
      // (la mémoire du navigateur pleine : rien n'est annoncé comme ajouté)
      if (!saveCart(items)) { notice(tr('L’article n’a pas pu être ajouté : la mémoire de ce navigateur est pleine. Libérez de la place dans Mes œuvres, puis réessayez.')); return; }
      if (it.guideRef) pendingRefs.delete(it.guideRef); // (désormais gardé par le panier : cartRefs)
      if (window.Account && window.Account.countUsage) window.Account.countUsage('panier');
      window.Atelier.track('Panier', { produit: it.product === 'print' ? `${it.finish} ${it.size}` : it.product });
      closeModal($('cart-add'));
      openCart(tr`« ${it.title} » est dans votre panier.`);
      // (l'article est au panier : le bouton se libère tout de suite, l'envoi dans le compte continue
      // derrière, son avancement dans le panier)
      idle();
      // connecté : l'article part dans le compte (même panier sur tous les appareils) — une fois le panier
      // ouvert et affiché : la préparation occupe l'appareil, et sur iPhone l'ouverture restait figée à
      // mi-chemin (panier flou et grisé) jusqu'à la fin de la préparation
      if (cloudCartOn()) { await settled(); await syncCloudCart(); }
    } catch (e) {
      console.error(e);
      notice(tr`Impossible d’ajouter au panier : ${(e && e.message) || tr('espace de stockage insuffisant ?')}`);
    } finally { idle(); }
  }

  // le message du panier, et sa barre de progression au-dessus de « Commander » : progress de 0 à 1 (elle
  // avance), 'busy' (une étape sans compte : la barre s'anime), rien (pas de barre : message final, erreur)
  function cartStatus(txt, progress) {
    const box = $('cart'), el = box.querySelector('.cart-status'), wrap = box.querySelector('.cart-progress');
    el.textContent = txt || ''; el.hidden = !txt;
    if (!wrap) return;
    const bar = wrap.querySelector('.cart-progress-bar'), fill = wrap.querySelector('i');
    const on = !!txt && progress != null;
    wrap.hidden = !on;
    if (!on) return;
    const busy = progress === 'busy';
    wrap.classList.toggle('waiting', busy); // (pas « busy » : voir style.css)
    if (busy) { bar.removeAttribute('aria-valuenow'); fill.style.width = ''; return; }
    const pct = Math.round(Math.max(0, Math.min(1, Number(progress) || 0)) * 100);
    bar.setAttribute('aria-valuenow', String(pct));
    fill.style.width = `${pct}%`;
  }
  function renderCart() {
    const box = $('cart'), items = loadCart(), list = box.querySelector('.cart-list');
    list.innerHTML = '';
    items.forEach((it) => {
      const li = document.createElement('li');
      li.className = 'cart-item';
      li.innerHTML = `<img src="${safeData(it.thumb)}" alt="">
        <div class="cart-item-main"><b>${esc(it.title)}</b><small>${esc(productLabel(it))}</small>
          <span class="cart-item-actions"><button type="button" class="link" data-review>${tr('Revoir')}</button> · <button type="button" class="link" data-remove>${tr('Retirer')}</button></span></div>
        <div class="cart-item-side">${maxQty(it) === 1 ? '' : `<span class="cart-qty"><button type="button" data-qty="-1" aria-label="${tr('Moins')}" ${it.qty <= 1 ? 'disabled' : ''}>−</button><output aria-label="${tr('Quantité')}">${it.qty}</output><button type="button" data-qty="1" aria-label="${tr('Plus')}" ${it.qty >= 20 ? 'disabled' : ''}>+</button></span>`}
          <b class="cart-item-price">${euros(it.unit * it.qty)}</b></div>`;
      li.querySelectorAll('[data-qty]').forEach((b) => (b.onclick = () => {
        const all = loadCart(), x = all.find((y) => y.id === it.id);
        if (!x) return;
        x.qty = clamp(x.qty + Number(b.dataset.qty), 1, maxQty(x));
        saveCart(all); renderCart();
        if (isCloudItem(x) && cloudCartOn()) window.Account.cloud.cartSet(x.recId, cartMeta(x)).catch((e) => console.error(e));
      }));
      li.querySelector('[data-remove]').onclick = () => {
        saveCart(loadCart().filter((y) => y.id !== it.id));
        if (isCloudItem(it)) { if (cloudCartOn()) window.Account.cloud.del(it.recId).catch((e) => console.error(e)); } else dbDel(it.recId).catch(() => {});
        renderCart();
      };
      li.querySelector('[data-review]').onclick = async () => {
        closeModal(box);
        // la composition revient dans l'atelier, telle qu'elle a été ajoutée : une copie, qui ne
        // rejoint Mes œuvres qu'au premier changement (l'œuvre affichée est d'abord rangée)
        await shelveCurrent();
        clearStage();
        state.resuming = true;
        let rec = null;
        try { rec = await restoreComposition(it.recId); } finally { state.resuming = false; }
        if (rec && state.comp) beginCopy(rec);
        selectTab('compose-section');
      };
      list.appendChild(li);
    });
    const online = payOnline();
    // la livraison à domicile, comprise dans le total (avec ou sans paiement en ligne)
    const home = shippingOf(items, 'domicile') || 0;
    // (une commande par e-mail préparée pour un autre panier : oubliée)
    // (et son message, qui parle d'un bouton disparu)
    if (mailOrder && mailOrder.key !== cartKey(items)) { setMailOrder(null); cartStatus(''); }
    $('cart-mail').hidden = !(mailOrder && items.length);
    if (mailOrder) $('cart-mail-ref').textContent = mailOrder.ref;
    const total = items.reduce((s, it) => s + it.unit * it.qty, 0) + home;
    box.querySelector('.cart-empty').hidden = items.length > 0;
    const shipRow = box.querySelector('.cart-ship');
    shipRow.hidden = !(items.length && home);
    shipRow.querySelector('b').textContent = euros(home);
    box.querySelector('.cart-total').hidden = !items.length;
    box.querySelector('.cart-total b').textContent = euros(total);
    box.querySelector('.cart-note').hidden = !items.length;
    const express = online && items.some((it) => it.product === 'print') ? shippingOf(items, 'express') : null;
    // (un panier sans rien à livrer : fichier HD, guide)
    const toShip = items.some((it) => it.product === 'print' || it.product === 'kit');
    const hasHd = items.some((it) => it.product === 'hd'), hasGuide = items.some((it) => it.product === 'guide');
    // (sans paiement en ligne, le fichier HD est envoyé par e-mail une fois la commande confirmée)
    const digital = hasHd && hasGuide ? (online ? tr('Prix TTC, rien à livrer : le fichier HD se télécharge dans Mes commandes, le guide arrive par e-mail.') : tr('Prix TTC, rien à livrer : le fichier HD et le guide vous sont envoyés par e-mail.'))
      : hasGuide ? tr('Prix TTC, rien à livrer : le guide arrive par e-mail.') : online ? tr('Prix TTC, rien à livrer : le fichier HD se télécharge dans Mes commandes.') : tr('Prix TTC, rien à livrer : le fichier HD vous est envoyé par e-mail.');
    box.querySelector('.cart-note').textContent = !toShip
      ? digital + (online ? ` ${tr('Paiement sécurisé par Stripe.')}` : '')
      : online
        ? tr('Prix TTC, livraison à domicile comprise (France métropolitaine uniquement). Paiement sécurisé par Stripe.') + (express ? ` ${tr`Livraison express Chronopost possible à la page de paiement (6 jours ouvrés, préparation comprise) : ${euros(express)} au lieu de ${euros(home)}.`}` : '')
        : tr('Prix TTC, livraison à domicile comprise (France métropolitaine uniquement).');
    // (paiement en ligne : le bouton mène à la page de paiement Stripe ; sinon, à la commande par e-mail)
    $('cart-order').querySelector('span').textContent = online ? tr('Passer au paiement') : tr('Commander');
    $('cart-consent-field').hidden = !items.length || !!mailOrder;
    $('cart-order').hidden = !items.length || !!mailOrder;
  }
  function openCart(msg) {
    renderCart();
    cartStatus(msg || '');
    openModal($('cart'));
    // connecté : le panier est relu depuis le compte (articles ajoutés ou retirés sur un autre appareil)
    if (cloudCartOn()) syncCloudCart().then(() => { if (!$('cart').hidden) renderCart(); });
  }
  // les statuts des commandes (espace administrateur → Commandes)
  const orderStatus = (s) => ({
    attente_paiement: tr('Paiement en attente'), payee: tr('Payée'), en_preparation: tr('En préparation'),
    expediee: tr('Expédiée'), livree: tr('Livrée'), annulee: tr('Annulée'),
  })[s] || '';
  // ---------- Panier partagé par compte ----------
  /*
   * Connecté, le panier est le même sur tous les appareils : chaque article est une composition du
   * compte marquée « panier » (meta.cart : produit, finition, taille, quantité), ses images dans le
   * dossier de la composition ; elle n'apparaît dans « Mes compositions » qu'une fois commandée. La
   * liste locale (localStorage) est la copie de travail : à la connexion, à l'ouverture du panier et
   * avant la commande, elle est alignée sur le compte (les articles ajoutés hors connexion y sont
   * envoyés, ceux retirés ailleurs disparaissent) ; quantité changée ou article retiré sont répercutés
   * aussitôt. Déconnecté, les articles du compte ne sont plus à portée : seuls restent les locaux.
   */
  const cloudCartOn = () => { const A = window.Account; return !!(A && A.enabled && A.user()); };
  const isCloudItem = (it) => String(it.recId).startsWith('cloud:');
  // l'empreinte d'une composition ajoutée au panier : la même tant que rien n'y est retouché (mise en
  // page, dessins, découpes : leurs clés changent à chaque retouche)
  function cartSig(rec) {
    const txt = JSON.stringify({ comp: rec.comp, settings: rec.settings, drawings: rec.drawings });
    let a = 0x811c9dc5, b = 0x01000193 ^ txt.length;
    for (let i = 0; i < txt.length; i++) { const c = txt.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995); }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  // les options d'un article (sans la quantité) : deux articles pareils ont les mêmes
  const cartOpts = (it) => { const m = cartMeta(Object.assign({}, it, { qty: 0 })); delete m.qty; delete m.styleName; delete m.W; delete m.H; delete m.sig; return m; };
  const cartMeta = (it) => ({ sig: it.sig || undefined, product: it.product, finish: it.finish, size: it.size, qty: it.qty, styleName: it.styleName, W: it.W, H: it.H, kit: it.product === 'kit' ? kitOpts(it) : undefined, frame: it.product === 'print' && it.finish === 'cadre' ? it.frame : undefined, mat: it.product === 'print' && it.finish === 'cadre' ? !!it.mat : undefined, margin: (it.product === 'print' && !(it.finish === 'cadre' && it.mat)) || it.product === 'hd' ? !!it.margin : undefined });
  // la composition locale d'un article, images comprises, prête à partir dans le compte
  // (laisse l'écran se dessiner : les animations d'ouverture vont à leur terme avant un travail long)
  const settled = (ms = 320) => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r())), ms));
  const breathe = () => new Promise((r) => setTimeout(r, 0));
  // onStep(k, n) : l'avancement de la préparation, dessin par dessin (la barre du panier avance)
  async function cartRecForCloud(it, onStep) {
    const rec = await dbGet(it.recId);
    if (!rec) return null;
    let k = 0;
    // l'œuvre vient du compte (it.workId) : ses fichiers y sont déjà, repris tels quels (voir cloudPut) ; les
    // images ne sont lues sur l'appareil qu'au besoin, une à une, s'il en manque une. Les charger toutes
    // d'avance (une centaine de fichiers) occupait l'iPhone et sa mémoire : le panier paraissait alors
    // pâle et flou
    const lazy = !!it.workId;
    for (const sd of rec.drawings) {
      await breathe(); // (un dessin à la fois : l'écran reste vivant pendant la préparation)
      if (onStep) onStep(k++, rec.drawings.length);
      // (les clés des images : l'œuvre du compte d'où vient l'article a déjà ces fichiers, repris tels quels)
      sd.workRef = sd.ref || null; sd.workSavedRef = savedRef(sd);
      if (lazy) {
        const ref = sd.ref;
        if (ref && !sd.data) sd.loadImage = () => filesGet(ref).then((f) => (f ? { bytes: f.data, type: f.type } : null));
        if (sd.saved && sd.saved.ref && !(sd.saved.page && sd.saved.page.data)) {
          const pref = sd.saved.ref;
          let pk = null;
          sd.loadPack = () => pk || (pk = filesGet(pref).catch(() => null));
          delete sd.saved.ref;
        }
        delete sd.ref;
        continue;
      }
      if (sd.ref && !sd.data) { const f = await filesGet(sd.ref).catch(() => null); if (f) { sd.data = f.data; sd.type = f.type; } }
      delete sd.ref;
      await loadSavedRef(sd);
    }
    if (onStep) onStep(k, rec.drawings.length);
    rec.name = it.title;
    rec.cart = cartMeta(it);
    if (it.guideRef) { const gref = it.guideRef; rec.loadGuide = () => filesGet(gref).catch(() => null); }
    if (it.workId) rec.fromWork = it.workId;
    return rec;
  }
  // un article local devient un article du compte (la copie locale est effacée) ; jamais deux envois du même
  const cartUploading = new Set();
  async function cartItemToCloud(it) {
    if (cartUploading.has(it.id)) return;
    cartUploading.add(it.id);
    let sent = false, said = ''; // (said : le dernier message de cet envoi, dans le panier)
    try {
      // (chaque étape est dite dans le panier : préparation sur l'appareil, puis copie ou envoi des fichiers)
      const say = (t, p) => { said = t; if (!$('cart').hidden) cartStatus(t, p); };
      // (la barre : la préparation sur l'appareil jusqu'à 30 %, puis l'envoi des fichiers jusqu'au bout ;
      // elle n'est jamais pleine tant que l'envoi n'est pas fini)
      // l'œuvre d'où vient l'article n'est pas encore (toute) dans le compte : elle y part d'abord, tout de
      // suite ; l'article reprend ensuite ses fichiers tels quels, sans les envoyer une seconde fois
      // (juste après la connexion, l'œuvre affichée n'est peut-être pas encore prête à partir : elle l'est
      // tout de suite, et part la première)
      if (it.workId && signedIn() && !seenOf(it.workId) && (queuedWork(it.workId) || it.workId === state.workId)) {
        const keep = tr`Enregistrement de « ${it.title} » dans votre compte…`;
        say(keep, 'busy');
        cloudProgress = (r, n, total) => { if (r.workId === it.workId && total) say(tr`Enregistrement de « ${it.title} » dans votre compte : ${n} / ${total} dessins…`, 0.9 * (n / total)); };
        try {
          if (!queuedWork(it.workId) && it.workId === state.workId) await sendWorkNow();
          const work = queuedWork(it.workId);
          if (work) await sendNow(work);
        } finally { cloudProgress = null; }
      }
      // (la barre : l'œuvre déjà dans le compte, il ne reste presque rien ; sinon la préparation jusqu'à
      // 30 %, puis l'envoi des fichiers)
      const synced = !!(it.workId && seenOf(it.workId));
      const [p0, p1, p2] = synced ? [0.9, 0.95, 0.99] : [0, 0.3, 0.95];
      const prep = tr`Préparation de « ${it.title} » pour votre compte…`;
      say(prep, p0);
      const rec = await cartRecForCloud(it, (k, n) => say(prep, n ? p0 + (p1 - p0) * (k / n) : p0));
      if (!rec) return;
      say(tr`Envoi de « ${it.title} » dans votre compte…`, p1);
      // (les fichiers de l'œuvre du compte sont repris tels quels : seuls les autres partent)
      const cid = await window.Account.cloud.put(rec, (n, total) => { if (total) say(tr`Envoi de « ${it.title} » dans votre compte : ${n} / ${total} fichiers…`, p1 + (p2 - p1) * (n / total)); });
      say(tr`Envoi de « ${it.title} » dans votre compte…`, 1); // (fini : la barre pleine, puis elle s'efface)
      const all = loadCart(), x = all.find((y) => y.id === it.id);
      if (x) { x.recId = cid; x.refs = []; saveCart(all); } else { window.Account.cloud.del(cid).catch(() => {}); return; } // retiré entre-temps
      // (la quantité a changé pendant l'envoi : le compte la prend aussi)
      if (x.qty !== rec.cart.qty) await window.Account.cloud.cartSet(cid, cartMeta(x)).catch((e) => console.error(e));
      dbDel(it.recId).catch(() => {});
      sent = true;
    } catch (e) { console.error(e); cartStatus(tr`Panier non envoyé dans votre compte : ${(e && e.message) || ''}`); } finally {
      cartUploading.delete(it.id);
      // envoi fini (et plus aucun en cours) : le message et la barre de progression disparaissent
      // (la barre pleine se voit un instant avant de s'effacer)
      // (seulement si le message est encore le sien : la commande a pu en afficher un autre entre-temps)
      if (sent) setTimeout(() => { const st = $('cart').querySelector('.cart-status'); if (!cartUploading.size && !$('cart').hidden && st && st.textContent === said) cartStatus(''); }, 500);
    }
  }
  let cartSyncing = null;
  function syncCloudCart() {
    if (!cloudCartOn()) return Promise.resolve();
    if (cartSyncing) return cartSyncing;
    cartSyncing = (async () => {
      const remote = await window.Account.cloud.cart();
      const byRec = new Map(remote.map((r) => [r.recId, r]));
      const merged = [];
      for (const it of loadCart()) {
        if (isCloudItem(it)) {
          const r = byRec.get(it.recId);
          if (r) { merged.push(Object.assign({}, it, { qty: r.qty })); byRec.delete(it.recId); }
          continue; // retiré sur un autre appareil : il disparaît ici aussi
        }
        merged.push(it);
      }
      byRec.forEach((r) => merged.push(r)); // ajoutés sur un autre appareil
      saveCart(merged);
      for (const it of merged.filter((x) => !isCloudItem(x))) await cartItemToCloud(it);
    })().catch((e) => console.error(e)).finally(() => { cartSyncing = null; });
    return cartSyncing;
  }
  if (window.Account && window.Account.enabled) {
    window.Account.onChange((u) => {
      if (u) syncCloudCart();
      else { const kept = loadCart().filter((it) => !isCloudItem(it)); if (kept.length !== loadCart().length) saveCart(kept); }
    });
  }
  document.querySelectorAll('.cart-btn').forEach((b) => (b.onclick = () => openCart()));
  // venu du menu du compte du site (« Mon panier », ?panier) : le panier s'ouvre à l'arrivée (une fois la
  // session connue, pour qu'il soit relu depuis le compte), puis l'adresse l'oublie
  if (/[?&]panier\b/.test(location.search)) {
    const go = () => {
      openCart();
      try { const url = new URL(location.href); url.searchParams.delete('panier'); window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* ignoré */ }
    };
    const A = window.Account;
    if (A && A.enabled) { let once = false; A.onChange(() => { if (once) return; once = true; setTimeout(go, 0); }); } else setTimeout(go, 0);
  }

  // ---------- Partager une œuvre ----------
  // Un lien (valable 7 jours, désactivable) : la personne qui l'ouvre crée son compte ou se connecte et
  // reçoit sa propre copie de l'œuvre, à modifier ; l'œuvre partagée ne change pas (voir la fonction
  // « partage » du serveur). Le lien mène à cet atelier : ?partage=…
  const SHARE_PENDING_KEY = 'atelier.partage-en-attente'; // (un lien ouvert sans compte : reçu à la connexion)
  const shareUrl = (token) => new URL(`./?partage=${encodeURIComponent(token)}`, location.href).href;
  // le message de la fenêtre, et sa barre d'attente pendant que ça travaille (busy)
  function shareSay(box, text, err, busy) {
    const el = box.querySelector('.share-status'), bar = box.querySelector('.share-progress');
    el.textContent = text || ''; el.hidden = !text; el.classList.toggle('err', !!err);
    if (bar) bar.hidden = !(text && busy);
  }
  function shareThumb(box, src) { const p = box.querySelector('.share-thumb'), ok = safeData(src); p.hidden = !ok; if (ok) p.querySelector('img').src = ok; }
  async function openShare(e) {
    const box = $('share-modal'), A = window.Account;
    $('share-title').textContent = tr`Partager « ${e.info.name} »`;
    shareThumb(box, e.info.thumb);
    box.querySelector('.share-link').hidden = true;
    openModal(box);
    shareSay(box, tr('Préparation du lien…'), false, true);
    try {
      // (l'œuvre affichée part d'abord dans le compte, telle qu'elle est maintenant)
      if (e.current || !e.cloud) await syncCloud();
      const t = await A.share.create(e.workId);
      showShareLink(box, e, t);
    } catch (err) { console.error(err); shareSay(box, tr`Le lien n’a pas pu être créé : ${(err && err.message) || err}`, true); }
  }
  function showShareLink(box, e, t) {
    const url = shareUrl(t.token);
    shareSay(box, '');
    box.querySelector('.share-link').hidden = false;
    $('share-url').value = url;
    box.querySelector('.share-expires').textContent = tr`Le lien fonctionne jusqu’au ${new Date(t.expires).toLocaleDateString(I18n.locale, { day: 'numeric', month: 'long', year: 'numeric' })}, pour autant de personnes que vous voulez.`;
    const send = $('share-send');
    send.hidden = !navigator.share;
    // (lien envoyé : la fenêtre se ferme ; partage annulé, elle reste ouverte)
    send.onclick = () => navigator.share({ title: e.info.name, text: tr`« ${e.info.name} », une œuvre faite avec Atelier Gribouille : ouvrez-la et modifiez-la à votre tour.`, url }).then(() => closeModal(box), () => {});
    $('share-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(url); } catch (err) { $('share-url').select(); try { document.execCommand('copy'); } catch (x) { /* ignoré */ } }
      shareSay(box, tr('Lien copié : collez-le dans un message.'));
    };
    const rev = $('share-revoke');
    rev.classList.remove('confirm'); rev.textContent = tr('Désactiver le lien');
    rev.onclick = async () => {
      if (!rev.classList.contains('confirm')) { rev.classList.add('confirm'); rev.textContent = tr('Désactiver le lien ? Il ne mènera plus à rien'); return; }
      const idle = btnBusy(rev, tr('Désactivation du lien…'));
      try {
        await window.Account.share.revoke(e.workId);
        idle();
        rev.textContent = tr('Lien désactivé');
        rev.disabled = true;
        box.querySelector('.share-link').hidden = true;
        shareSay(box, tr('Lien désactivé. Les copies déjà reçues restent à leurs destinataires.'));
      } catch (err) { idle(); shareSay(box, tr`Le lien n’a pas pu être désactivé : ${(err && err.message) || err}`, true); }
    };
  }
  // l'arrivée par un lien de partage : l'œuvre (nom, vignette, qui la partage), puis « Recevoir l'œuvre »
  async function shareArrival(token) {
    forgetParam('partage');
    const box = $('share-receive'), A = window.Account;
    const ok = $('share-receive-ok');
    box.querySelector('.share-receive-text').textContent = '';
    shareThumb(box, '');
    ok.disabled = true;
    openModal(box);
    shareSay(box, tr('Lecture de l’œuvre partagée…'), false, true);
    let info;
    try { info = await A.share.see(token); } catch (err) { shareSay(box, (err && err.message) || String(err), true); ok.hidden = true; return; }
    shareSay(box, '');
    ok.hidden = false; ok.disabled = false;
    $('share-receive-title').textContent = tr`« ${info.name} »`;
    shareThumb(box, info.thumb);
    box.querySelector('.share-receive-text').textContent = info.from ? tr`${info.from} vous partage cette œuvre.` : tr('Quelqu’un vous partage cette œuvre.');
    const go = requireAccount(tr('ouvrir cette œuvre'), () => receiveShared(token));
    ok.onclick = () => {
      if (A && A.enabled && !A.user()) { lsSet(SHARE_PENDING_KEY, token); closeModal(box); }
      go();
    };
  }
  async function receiveShared(token) {
    const box = $('share-receive'), A = window.Account;
    lsSet(SHARE_PENDING_KEY, null);
    openModal(box);
    $('share-receive-ok').disabled = true;
    shareSay(box, tr('Copie de l’œuvre dans votre compte…'), false, true);
    let res;
    try { res = await A.share.receive(token); } catch (err) { $('share-receive-ok').disabled = false; shareSay(box, tr`L’œuvre n’a pas pu être reçue : ${(err && err.message) || err}`, true); return; }
    closeModal(box);
    window.Atelier.track('Œuvre reçue');
    await renderSaved({ refresh: true });
    await openWork({ workId: res.id, cloud: { id: `cloud:${res.id}`, workId: res.id, date: new Date().toISOString() } });
    saveStatus(res.own ? tr('C’est votre propre œuvre : la voici.') : tr('L’œuvre est dans Mes œuvres : modifiez-la comme vous voulez.'));
  }
  if (SHARE_TOKEN) {
    const A = window.Account;
    if (A && A.enabled) { let once = false; A.onChange(() => { if (once) return; once = true; setTimeout(() => shareArrival(SHARE_TOKEN), 0); }); }
  } else if (lsGet(SHARE_PENDING_KEY) && window.Account && window.Account.enabled) {
    // un lien ouvert sans compte, puis le compte créé (retour du lien de confirmation) : l'œuvre arrive
    window.Account.onChange((u) => { const t = lsGet(SHARE_PENDING_KEY); if (u && t && /^[A-Za-z0-9_-]{16,64}$/.test(t)) receiveShared(t); });
  }

  // Recommander (?recommander=<composition commandée>&taille=…&finition=…&cadre=…&pp=…&bord=…, depuis la page
  // Mes commandes) : l'œuvre commandée se rouvre (en copie, comme toute œuvre commandée) et la fenêtre
  // d'ajout au panier s'ouvre, l'article commandé déjà choisi ; seuls la taille, l'encadrement, la bordure
  // blanche et le passe-partout s'y changent. Les fichiers de l'œuvre restent ceux du compte : rien ne
  // repart de l'appareil
  async function reorderFromUrl(id, q) {
    try { const url = new URL(location.href); ['recommander', 'taille', 'finition', 'cadre', 'pp', 'bord'].forEach((k) => url.searchParams.delete(k)); window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* ignoré */ }
    await shelveCurrent();
    clearStage();
    state.resuming = true;
    let rec = null;
    try { rec = await restoreComposition(`cloud:${id}`); } finally { state.resuming = false; }
    if (!rec || !state.comp) { renderSaved(); notice(tr('Cette œuvre n’a pas pu être rouverte pour la recommander.')); return; }
    beginCopy(rec);
    if (!printMode()) { notice(tr('Seuls les tableaux imprimés se recommandent depuis Mes commandes.')); return; }
    const st = STYLES.find((x) => x.id === state.comp.style);
    const title = (rec.name || '').replace(/^AG-\d{6}-[A-Z0-9]{4} · /, '') || (st ? st.name : tr('Composition'));
    openCartAdd(state.comp, title, st ? st.name : '', { reorder: { fromWork: rec.fromWork || null, finish: q.get('finition'), size: q.get('taille'), frame: q.get('cadre'), mat: q.get('pp') === '1', margin: q.get('bord') === '1' } });
  }
  {
    const q = new URLSearchParams(location.search), id = q.get('recommander');
    if (id && /^[0-9a-f-]{8,40}$/.test(id)) {
      const go = requireAccount(tr('recommander une œuvre'), () => reorderFromUrl(id, q));
      const A = window.Account;
      if (A && A.enabled) { let once = false; A.onChange(() => { if (once) return; once = true; setTimeout(go, 0); }); }
    }
  }

  // L'équipe, depuis la page Gestion des commandes du site : ?commande-oeuvre=<œuvre commandée> la rouvre (en
  // copie, pour l'exporter et l'imprimer) ; ?fichier-hd=<commande>&article=<n> fait en plus le fichier
  // d'impression HD de cet article — PDF à 300 dpi, aux options commandées (taille, bordure blanche,
  // passe-partout : la même feuille que l'export de l'atelier) — et le range avec la commande (espace
  // « impressions », que seule l'équipe lit ; jamais le client). Le serveur vérifie l'équipe et la double
  // authentification ; sans elle, l'atelier renvoie à la page Gestion des commandes.
  // l'œuvre mise aux dimensions w × h (cm), sur une copie (l'œuvre affichée ne change pas)
  function printCopy(comp, w, h) {
    const layer = (L) => Object.assign({}, L, L.clip ? { clip: L.clip.map((q) => q.slice()) } : {});
    const copy = Object.assign({}, comp, {
      items: comp.items.map(layer), bg: comp.bg.map(layer),
      frames: comp.frames && comp.frames.map((x) => Object.assign({}, x)),
      tiles: comp.tiles && comp.tiles.map((x) => Object.assign({}, x)),
      lines: comp.lines && comp.lines.map((x) => x.slice()),
    });
    const r = w / h;
    if (Math.abs(r - comp.W / comp.H) >= 0.002) { const W0 = Math.sqrt(comp.W * comp.H * r); fitCompTo(copy, W0, W0 / r); }
    fitCompTo(copy, w, h);
    return copy;
  }
  // la feuille imprimée d'un article commandé : l'œuvre (w × h), et la feuille autour (cadre entier avec le
  // passe-partout, papier avec la bordure blanche), comme framePlan côté serveur et exportComp ici
  function orderSheet(it) {
    const [pw, ph] = printAreaOf(it);
    const f = PRINT_FRAMES.find((x) => x.key === it.size) || PRINT_FRAMES[1];
    const land = pw >= ph, or = ([a, b]) => (land ? [Math.max(a, b), Math.min(a, b)] : [Math.min(a, b), Math.max(a, b)]);
    const mat = it.finish === 'cadre' && !!it.mat, m = it.margin && !mat ? MARGIN_CM : 0;
    const [W, H] = mat ? or([f.w, f.h]) : [pw + 2 * m, ph + 2 * m];
    return { w: pw, h: ph, sheet: mat || m ? { W, H, ox: (W - pw) / 2, oy: (H - ph) / 2 } : null };
  }
  // fichier-hd=…&coulisse=1 : l'atelier travaille dans un cadre invisible de la page Gestion des commandes
  // (même site) ; il lui dit où il en est (étape, pourcentage), puis le résultat, et ne montre rien
  const BACKSTAGE = /[?&]coulisse=1\b/.test(location.search) && window.parent !== window;
  function backstage(msg) {
    if (!BACKSTAGE) return;
    try { window.parent.postMessage(Object.assign({ atelier: 'fichier-hd' }, msg), location.origin); } catch (e) { /* page fermée */ }
  }
  // un message de la tâche de l'équipe : dans l'atelier, une notice ; en coulisse, à la page de la commande
  function staffSay(text, kind) {
    if (BACKSTAGE) backstage({ kind: kind || 'error', text });
    else notice(text);
  }
  async function makeOrderHD(order, index, it) {
    const A = window.Account;
    busyOn(tr`Fichier HD de ${order.ref}`);
    const step = (text, pct) => { busyStep(text, pct, 100); backstage({ kind: 'progress', text, pct }); };
    try {
      const { w, h, sheet } = orderSheet(it);
      const comp = printCopy(state.comp, w, h);
      const W = sheet ? sheet.W : w, H = sheet ? sheet.H : h;
      // 300 dpi, dans la limite de la mémoire de cet appareil (sur un ordinateur : jusqu'à 180 Mpx)
      let s = 300 / 2.54;
      if (W * H * s * s > MAX_PIXELS()) s = Math.sqrt(MAX_PIXELS() / (W * H));
      const dpi = Math.round(s * 2.54);
      step(tr('Images en haute définition…'), 20);
      await hydrateHD(comp, s);
      step(tr('Netteté des dessins…'), 45);
      await sharpenHD(comp, s);
      step(tr('Assemblage du PDF…'), 60);
      await tick();
      const blob = await exportPdf(comp, s, sheet);
      releaseHD();
      step(tr('Envoi du fichier avec la commande…'), 80);
      await A.orders.hdPut(order.id, index, blob);
      // (l'historique de la commande : qui l'a fait ; un échec ici ne gâche pas le fichier)
      try { await A.orders.hdLogged(order.id, index, dpi); } catch (e) { console.error(e); }
      step('', 100);
      const msg = dpi < 290
        ? tr`Fichier HD de ${order.ref} (article ${index + 1}) rangé avec la commande, mais à ${dpi} dpi seulement : cet appareil manque de mémoire, refaites-le depuis un ordinateur.`
        : tr`Fichier HD de ${order.ref} (article ${index + 1}) prêt, à ${dpi} dpi : il est rangé avec la commande, sur la page Gestion des commandes.`;
      if (BACKSTAGE) backstage({ kind: 'done', text: msg, dpi, size: blob.size });
      else notice(msg);
      window.Atelier.track('Fichier HD commande');
    } catch (e) {
      console.error(e);
      releaseHD();
      staffSay(tr`Le fichier HD de ${order.ref} n’a pas pu être fait : ${(e && e.message) || ''}`);
    } finally { busyOff(); }
  }
  async function staffTask(q) {
    try { const url = new URL(location.href); ['commande-oeuvre', 'fichier-hd', 'article'].forEach((k) => url.searchParams.delete(k)); window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash); } catch (e) { /* ignoré */ }
    const A = window.Account;
    if (!(A && A.canDashboard && A.canDashboard())) { staffSay(tr('Réservé à l’équipe du site.')); return; }
    let st = 'ok';
    try { st = await A.mfaState(); } catch (e) { console.error(e); }
    if (st !== 'ok') { staffSay(tr('Validez d’abord la double authentification sur la page Gestion des commandes, puis réessayez.')); return; }
    const orderId = q.get('fichier-hd'), index = Math.max(0, Math.floor(Number(q.get('article')) || 0));
    // le fichier HD (qui remplace le précédent) ne se fait que depuis la page Gestion des commandes, dans son
    // cadre : un lien ouvert ailleurs (reçu par e-mail, piégé) n'écrase rien
    if (orderId && !BACKSTAGE) { staffSay(tr('Le fichier HD se fait depuis la page Gestion des commandes.')); return; }
    // (les commandes lues d'abord : leurs œuvres deviennent ouvrables, voir Account.orders.admin)
    let rows = [];
    try { rows = await A.orders.admin(); } catch (e) { console.error(e); staffSay(tr`Commandes indisponibles : ${e.message}`); return; }
    let compId = q.get('commande-oeuvre'), order = null, it = null;
    if (orderId) {
      order = rows.find((o) => o.id === orderId) || null;
      it = order && (order.items || [])[index];
      if (!it || !it.compId || it.product !== 'print') { staffSay(tr('Cet article de commande est introuvable.')); return; }
      compId = it.compId;
    }
    if (!compId || !/^[0-9a-f-]{8,40}$/.test(compId)) return;
    if (order) backstage({ kind: 'progress', text: tr('Ouverture de l’œuvre…'), pct: 5 });
    await openAdminCopy({ id: `cloud:${compId}` });
    if (!state.comp) { staffSay(tr('Cette œuvre n’a pas pu être rouverte.')); return; }
    if (order) await makeOrderHD(order, index, it);
  }
  if (STAFF_TASK) {
    backstage({ kind: 'progress', text: tr('Ouverture de l’atelier…'), pct: 2 });
    if (BACKSTAGE && !(window.Account && window.Account.enabled)) staffSay(tr('Comptes indisponibles : rechargez la page.'));
    const q = new URLSearchParams(location.search);
    const go = requireAccount(tr('gérer les commandes'), () => staffTask(q));
    const A = window.Account;
    if (A && A.enabled) { let once = false; A.onChange(() => { if (once) return; once = true; setTimeout(go, 0); }); }
  }

  // Le fichier HD acheté seul (article « Fichier HD ») : depuis Mes commandes, dans un cadre invisible de
  // la page (?mon-fichier-hd=<commande>&article=<n>&format=jpg|png|pdf&coulisse=1). L'œuvre commandée (dans
  // le compte du client) est relue sans rien toucher sur cet appareil (ni œuvre en cours, ni Mes œuvres :
  // state.resuming reste levé), mise à la taille achetée (avec la bordure blanche choisie), à 300 dpi
  // dans la limite de la mémoire de l'appareil, puis rendue à la page, qui la télécharge.
  const HD_TYPES = { jpg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf' };
  const HD_PAID = ['payee', 'en_preparation', 'expediee', 'livree'];
  async function clientHD(q) {
    const A = window.Account;
    const orderId = q.get('mon-fichier-hd') || '', index = Math.max(0, Math.floor(Number(q.get('article')) || 0));
    const fmt = HD_TYPES[q.get('format')] ? q.get('format') : 'jpg';
    if (!BACKSTAGE) { notice(tr('Le fichier HD se télécharge depuis Mes commandes.')); return; }
    if (!(A && A.enabled && A.user())) { staffSay(tr('Connectez-vous pour télécharger votre fichier HD.')); return; }
    let rows = [];
    try { rows = await A.orders.list(); } catch (e) { console.error(e); staffSay(tr`Commandes indisponibles : ${e.message}`); return; }
    const order = rows.find((o) => o.id === orderId) || null;
    const it = order && (order.items || [])[index];
    if (!it || it.product !== 'hd' || !it.compId || !HD_PAID.includes(order.status)) { staffSay(tr('Ce fichier HD est introuvable.')); return; }
    backstage({ kind: 'progress', text: tr('Ouverture de votre œuvre…'), pct: 5 });
    clearStage();
    state.resuming = true; // (et le reste : rien de ce qui suit ne s'enregistre ici)
    const rec = await restoreComposition(`cloud:${it.compId}`);
    if (!rec || !state.comp) { staffSay(tr('Votre œuvre n’a pas pu être rouverte. Réessayez dans un instant.')); return; }
    busyOn(tr`Fichier HD de ${order.ref}`);
    try {
      const { blob, dpi } = await buildHD(it, fmt, (text, pct) => backstage({ kind: 'progress', text, pct }));
      backstage({ kind: 'progress', text: tr('Fichier prêt…'), pct: 95 });
      backstage({ kind: 'done', blob, name: hdFileName(order.ref, it, fmt), dpi, format: fmt, text: tr`Votre fichier HD est prêt (${dpi} dpi).` });
      window.Atelier.track('Fichier HD client', { format: fmt });
    } catch (e) {
      console.error(e);
      releaseHD();
      staffSay(tr`Le fichier HD n’a pas pu être fait sur cet appareil : ${(e && e.message) || ''}`);
    } finally { busyOff(); }
  }
  // le fichier d'un article « Fichier HD » (l'œuvre ouverte, state.comp) : à la taille achetée (bordure
  // blanche comprise), à 300 dpi dans la limite de la mémoire de l'appareil ; { blob, dpi }
  async function buildHD(it, fmt, step) {
    const { w, h, sheet } = orderSheet(it);
    const comp = printCopy(state.comp, w, h);
    const W = sheet ? sheet.W : w, H = sheet ? sheet.H : h;
    let s = 300 / 2.54;
    if (W * H * s * s > MAX_PIXELS()) s = Math.sqrt(MAX_PIXELS() / (W * H));
    try {
      if (fmt === 'pdf') {
        step(tr('Images en haute définition…'), 20);
        await hydrateHD(comp, s);
        step(tr('Netteté des dessins…'), 45);
        await sharpenHD(comp, s);
        step(tr('Assemblage du PDF…'), 65);
        await tick();
        return { blob: await exportPdf(comp, s, sheet), dpi: Math.round(s * 2.54) };
      }
      step(tr('Images en haute définition…'), 20);
      const r = await renderRaster({ comp, W, H, ox: sheet ? sheet.ox : 0, oy: sheet ? sheet.oy : 0 }, s, HD_TYPES[fmt], (text) => step(text, 60));
      return { blob: r.blob, dpi: Math.round(r.scale * 2.54) };
    } finally { releaseHD(); }
  }
  const hdFileName = (ref, it, fmt) => `${ref}-${(it.title || 'oeuvre').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'oeuvre'}-HD.${fmt}`;
  // L'imprimerie : la tâche « Fichier HD » de GitHub Actions (tools/imprimerie.js) ouvre l'atelier dans un
  // navigateur sans écran (?imprimerie=1, piloté par Playwright : navigator.webdriver), relit l'œuvre
  // commandée (l'outil donne à cette page l'accès du serveur) et fait chaque format, téléchargé ; l'outil
  // les range ensuite avec la commande. Rien ne s'enregistre ici (state.resuming reste levé).
  const IMPRIMERIE = /[?&]imprimerie=1\b/.test(location.search) && navigator.webdriver === true;
  if (IMPRIMERIE) {
    window.AtelierImprimerie = async (compId, it, formats, ref) => {
      if (!/^[0-9a-f-]{8,40}$/.test(String(compId))) throw new Error('œuvre inconnue');
      clearStage();
      state.resuming = true;
      const rec = await restoreComposition(`cloud:${compId}`);
      if (!rec || !state.comp) throw new Error('œuvre impossible à rouvrir');
      const out = [];
      for (const fmt of formats) {
        if (!HD_TYPES[fmt]) continue;
        const { blob, dpi } = await buildHD(it, fmt, () => {});
        const name = hdFileName(ref || 'AG', it, fmt);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 120000);
        out.push({ format: fmt, name, dpi, size: blob.size });
      }
      return out;
    };
  }
  if (CLIENT_HD) {
    backstage({ kind: 'progress', text: tr('Ouverture de l’atelier…'), pct: 2 });
    const q = new URLSearchParams(location.search);
    const A = window.Account;
    if (!(A && A.enabled)) staffSay(tr('Comptes indisponibles : rechargez la page.'));
    else { let once = false; A.onChange(() => { if (once) return; once = true; setTimeout(() => clientHD(q), 0); }); }
  }

  // Retour de la page de paiement (?commande=REF) d'une commande partie avant la page « Mes commandes » du
  // site : on y va (le merci, la commande et le panier vidé y sont)
  {
    const m = /[?&]commande=([A-Z0-9-]{4,40})\b/.exec(location.search);
    if (m) location.replace(`../commandes.html?commande=${encodeURIComponent(m[1])}`);
  }

  // Commander : compositions sauvegardées dans le compte, puis message de commande prêt à envoyer.
  async function placeOrder() {
    if (!loadCart().length) return;
    const btn = $('cart-order');
    btn.disabled = true;
    try {
      const A = window.Account;
      const cloud = cloudCartOn();
      // connecté : le panier du compte fait foi (articles ajoutés ailleurs, ou ici hors connexion)
      if (cloud) {
        const key = () => loadCart().map((it) => `${it.id}:${it.qty}`).join(',');
        const before = key();
        cartStatus(tr('Panier mis à jour depuis votre compte…'), 'busy');
        await settled(0); // (le message et la barre affichés d'abord, avant le travail)
        await syncCloudCart();
        if (key() !== before) renderCart(); // (redessiné seulement s'il a changé)
      }
      const items = loadCart();
      if (!items.length) { renderCart(); return; }
      const consentOnline = !!$('cart-consent').checked;
      if (payOnline() && cloud) {
        // la commande et la page de paiement sont préparées par le serveur, qui relit le panier du compte
        // et en recalcule les prix ; le panier ne se vide qu'une fois le paiement reçu
        cartStatus(tr('Préparation du paiement sécurisé…'), 'busy');
        const res = await A.orders.checkout(consentOnline);
        window.Atelier.track('Commande', { articles: items.length, total: Math.round(items.reduce((s, it) => s + it.unit * it.qty, 0) + (shippingOf(items) || 0)), paiement: 'stripe' });
        cartStatus(tr('Ouverture de la page de paiement…'), 1);
        location.href = res.url;
        return;
      }
      // sans paiement en ligne : le récapitulatif part par la messagerie de l'appareil. Rien ne quitte le panier
      // tant que le client ne dit pas l'avoir envoyé (sans messagerie, il le copie et l'envoie lui-même)
      const now = new Date();
      const ref = `AG-${now.toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      // l'accord (facultatif) pour montrer l'œuvre sur les réseaux et en publicité : dans le message, la
      // trace de la commande gardée dans le compte et l'historique du navigateur, daté
      const consent = !!$('cart-consent').checked;
      const toShip = items.some((it) => it.product === 'print' || it.product === 'kit');
      const home = shippingOf(items, 'domicile') || 0;
      const lines = items.map((it, i) => `${i + 1}. ${it.title} (${it.styleName}) — ${productLabel(it)} × ${it.qty} = ${euros(it.unit * it.qty)}${cloud && isCloudItem(it) && it.recId ? ` [${it.recId}]` : ''}`);
      const total = items.reduce((s, it) => s + it.unit * it.qty, 0) + home;
      const who = cloud ? (A.user().email || '') : '';
      const body = [
        tr`Bonjour,`, '', tr`Je souhaite commander :`, '', ...lines, '',
        home ? tr`Livraison à domicile (France métropolitaine) : ${euros(home)}` : '',
        tr`Total TTC : ${euros(total)}`,
        tr`Référence : ${ref}`, who ? tr`Compte : ${who}` : '',
        consent ? tr('Diffusion de l’œuvre (réseaux sociaux, communication et publicité, sans nom ni prénom ou visage d’enfant) : j’accepte.') : tr('Diffusion de l’œuvre (réseaux sociaux, communication et publicité) : je n’accepte pas.'),
        ...(toShip ? ['', tr`Adresse de livraison :`, '', ''] : ['']), tr`Merci !`,
      ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');
      setMailOrder({ ref, at: now.toISOString(), consent, total, body, key: cartKey(items) });
      renderCart();
      cartStatus(toShip
        ? tr`Commande ${ref} prête : votre messagerie s’ouvre avec le récapitulatif. Ajoutez l’adresse de livraison et envoyez le message, puis touchez « J’ai envoyé l’e-mail ».`
        : tr`Commande ${ref} prête : votre messagerie s’ouvre avec le récapitulatif. Envoyez le message, puis touchez « J’ai envoyé l’e-mail ».`);
      location.href = `mailto:${ORDER_MAIL}?subject=${encodeURIComponent(tr`Commande ${ref}`)}&body=${encodeURIComponent(body)}`;
    } catch (e) {
      console.error(e);
      cartStatus(tr`La commande n’a pas pu être préparée : ${(e && e.message) || e}`);
    } finally { btn.disabled = false; }
  }
  function cartKey(items) { return items.map((it) => `${it.id}:${it.qty}:${it.unit}`).join(','); }
  $('cart-mail-copy').onclick = async () => {
    if (!mailOrder) return;
    const text = `${tr('À :')} ${ORDER_MAIL}\n${tr('Objet :')} ${tr`Commande ${mailOrder.ref}`}\n\n${mailOrder.body}`;
    try { await navigator.clipboard.writeText(text); cartStatus(tr`Récapitulatif copié : collez-le dans un e-mail à ${ORDER_MAIL}, puis touchez « J’ai envoyé l’e-mail ».`); } catch (e) {
      cartStatus(tr`Copie impossible sur cet appareil : écrivez-nous à ${ORDER_MAIL} en indiquant la référence ${mailOrder.ref}.`);
    }
  };
  // l'e-mail envoyé : les œuvres commandées rangées dans le compte (hors du panier, avec la trace de la
  // commande), l'historique du navigateur, puis le panier vidé
  $('cart-mail-sent').onclick = async () => {
    const p = mailOrder;
    if (!p) return;
    const btn = $('cart-mail-sent');
    btn.disabled = true;
    try {
      const A = window.Account;
      const cloud = cloudCartOn();
      const items = loadCart();
      const orderOf = (it) => ({ ref: p.ref, at: p.at, product: productLabel(it), W: it.W, H: it.H, qty: it.qty, unit: it.unit, consent: p.consent });
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!cloud) continue;
        cartStatus(tr`Enregistrement des compositions dans votre compte : ${i + 1} / ${items.length}…`, i / items.length);
        const name = `${p.ref} · ${it.title}`.slice(0, 80);
        if (isCloudItem(it)) {
          // déjà dans le compte : la composition prend le nom de la commande et quitte le panier
          await A.cloud.cartSet(it.recId, null, name, orderOf(it));
        } else {
          const rec = await cartRecForCloud(it);
          if (rec) { rec.name = name; delete rec.cart; rec.ordered = true; rec.order = orderOf(it); await A.cloud.put(rec, (n, total) => cartStatus(tr`Envoi de « ${it.title} » dans votre compte : ${n} / ${total} fichiers…`, total ? n / total : 'busy')); }
        }
      }
      const orders = (() => { try { return JSON.parse(localStorage.getItem(ORDERS_KEY) || '[]'); } catch (e) { return []; } })();
      orders.push({ ref: p.ref, date: p.at, total: p.total, consent: p.consent, items: items.map((it) => ({ title: it.title, product: productLabel(it), qty: it.qty, unit: it.unit })) });
      try { localStorage.setItem(ORDERS_KEY, JSON.stringify(orders.slice(-30))); } catch (e) { /* ignoré */ }
      window.Atelier.track('Commande', { articles: items.length, total: Math.round(p.total) });
      // panier vidé (les compositions commandées sont dans le compte, et dans « Mes œuvres »)
      items.forEach((it) => { if (!isCloudItem(it)) dbDel(it.recId).catch(() => {}); });
      setMailOrder(null);
      saveCart([]);
      $('cart-consent').checked = false; // (demandé de nouveau à la prochaine commande)
      if (cloud) renderSaved({ refresh: true });
      renderCart();
      $('cart').querySelector('.cart-empty').hidden = true;
      cartStatus(tr`Merci ! Commande ${p.ref} envoyée : nous vous répondons par e-mail pour la confirmer.`);
    } catch (e) {
      console.error(e);
      cartStatus(tr`La commande n’a pas pu être rangée dans votre compte : ${(e && e.message) || e}. Votre e-mail est bien parti : réessayez dans un instant.`);
    } finally { btn.disabled = false; }
  };
  // (le panier déjà ouvert n'est pas redessiné : tout reconstruire au moment de commander occupait l'iPhone,
  // qui affichait alors un voile pâle sur le panier ; après la connexion, il se rouvre)
  const orderFlow = requireAccount(tr('commander'), () => { if ($('cart').hidden) openCart(); placeOrder(); });
  $('cart-order').onclick = () => {
    // la fenêtre de connexion passe devant : le panier se rouvre ensuite de lui-même
    const A = window.Account;
    if (A && A.enabled && !A.user()) closeModal($('cart'));
    orderFlow();
  };

  // ajouter la composition en cours (étape Exporter)
  $('add-cart').onclick = () => {
    if (!state.comp) return;
    const st = STYLES.find((x) => x.id === state.comp.style);
    openCartAdd(state.comp, titleFor(state.comp.style) || (st ? st.name : tr('Composition')), st ? st.name : '');
  };
  renderCartButton();

  // accès pour le débogage depuis la console
  // (en ligne, avec les comptes : rien de l'atelier n'est exposé aux curieux, seulement « une œuvre est en
  // cours ? » pour le changement de langue ; sans comptes — essais, atelier hors ligne — tout, pour les tests)
  const OPEN_API = (() => { const c = window.ATELIER_CONFIG || {}; return c.exportForAll === true || !(c.supabaseUrl && c.supabaseAnonKey); })();
  const hasWork = () => state.drawings.length > 0;
  window.AtelierGribouille = !OPEN_API ? Object.freeze({ hasWork }) : { hasWork, act, state, writingTurn, cropOf, setCrop, options, pickGround, printCount, kitPrice, sourceMax, savedOf, restoreAnalysis, replaceDrawing, syncCloud, checkWorks, checkCurrentWork, freezeWork, selectProposal, curate, planCoverage, regenerate, hydrateHD, sharpenHD, releaseHD, exportSize, exportComp, editPiece, estimateSizes, render, renderRect, layerRect, undo, redo, setMode, scale, formatCm, renderSaved, get view() { return view; }, sceneZoom, cartStatus };
  // Dessins d'exemple : proposés (jamais chargés d'office) s'ils sont fournis avec la page ou
  // présents dans samples/manifest.json à côté de l'app ; un clic sur « exemple » les importe.
  (async function offerSamples() {
    let m = window.COLLAGE_SAMPLES || null;
    if (!m) {
      try { const r = await fetch('samples/manifest.json', { cache: 'no-store' }); if (r.ok) m = await r.json(); } catch (e) { m = null; }
    }
    if (!m || !m.pages || !m.pages.length) return;
    state.sampleManifest = m;
    if (!state.resuming && !$('mode-pick').hidden) $('empty-sample').hidden = false; // pas pendant la réouverture, ni une fois le type choisi
    let busy = false;
    const go = async () => { if (busy) return; busy = true; try { await loadSamples(m); } finally { busy = false; } };
    $('empty-sample').onclick = go;
    if (window.COLLAGE_AUTOLOAD || /[?&]exemple\b/.test(location.search)) go();
  })();

  render();
})();
