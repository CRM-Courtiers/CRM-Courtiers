#!/usr/bin/env node
/**
 * verif-avant-publish.js — Garde-fou anti-régression pour TRI-ANGLE.
 *
 * À LANCER AVANT CHAQUE PUBLISH :  node verif-avant-publish.js
 * Si ça affiche "❌", NE PAS PUBLIER tant que ce n'est pas réglé.
 *
 * Ce script attrape les erreurs que le simple check de syntaxe NE VOIT PAS :
 *  1. Syntaxe JS de chaque bloc <script>
 *  2. COHÉRENCE onglets ↔ tables DOM (le bug v0.3.35 : archac/archvc dans TABS
 *     mais pas de <table id="tbl-archac">) → crash au démarrage
 *  3. Patterns dangereux au démarrage (localStorage.clear, etc.)
 *  4. package.json : version présente, pas de BOM, JSON valide
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const HTML = path.join(ROOT, 'crm-pro.html');
const PKG  = path.join(ROOT, 'electron-app', 'package.json');

let errors = 0, warnings = 0;
const fail = (m) => { console.log('❌ ' + m); errors++; };
const warn = (m) => { console.log('⚠️  ' + m); warnings++; };
const ok   = (m) => console.log('✅ ' + m);

const html = fs.readFileSync(HTML, 'utf8');

// ── 1. Syntaxe de chaque bloc <script> ──────────────────────────────
(() => {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m, i = 0, bad = 0;
  while ((m = re.exec(html))) {
    i++; if (!m[1].trim()) continue;
    try { new Function(m[1]); }
    catch (e) { fail('Syntaxe bloc <script> #' + i + ' : ' + e.message); bad++; }
  }
  if (!bad) ok('Syntaxe JS : ' + i + ' bloc(s), 0 erreur');
})();

// ── 2. COHÉRENCE onglets ↔ tables DOM (LE bug v0.3.35) ──────────────
(() => {
  // Extraire TABS = [...] et le .concat([...]) de TABS_UI
  const tabsM = html.match(/var\s+TABS\s*=\s*\[([^\]]*)\]/);
  const uiM   = html.match(/var\s+TABS_UI\s*=\s*TABS\.concat\(\[([^\]]*)\]/);
  if (!tabsM) { warn('Impossible de localiser `var TABS = [...]` — vérif onglets sautée'); return; }
  const parseList = (s) => (s.match(/'([^']+)'|"([^"]+)"/g) || []).map(x => x.replace(/['"]/g, ''));
  const tabs = parseList(tabsM[1]);
  const ui   = uiM ? parseList(uiM[1]) : [];
  const allTabs = tabs.concat(ui);

  // Tables réellement présentes dans le DOM
  const domTables = new Set((html.match(/id="tbl-([a-z0-9-]+)"/g) || []).map(x => x.replace(/id="tbl-|"/g, '')));
  // Définitions de colonnes COLS (clé: [ ... )
  const colsKeys = new Set();
  const colsBlock = html.match(/var\s+COLS\s*=\s*\{([\s\S]*?)\n\s*\};/);
  // fallback : repérer "xxx: [" en début de ligne dans tout le fichier (COLS est gros)
  (html.match(/^\s{2,}([a-z0-9_-]+)\s*:\s*\[/gim) || []).forEach(l => {
    const k = l.trim().split(':')[0]; colsKeys.add(k);
  });

  let problems = 0;
  allTabs.forEach(t => {
    const hasTable = domTables.has(t);
    if (!hasTable) {
      // buildHeaders/renderTab bouclent sur TABS_UI → si pas de table, risque de crash
      // (sauf si le code a une garde — mais on signale quand même comme incohérence à vérifier)
      fail('Onglet "' + t + '" est dans TABS/TABS_UI mais AUCUNE <table id="tbl-' + t + '"> dans le HTML → risque de crash au démarrage (buildHeaders/null.parentElement)');
      problems++;
    }
  });
  if (!problems) ok('Cohérence onglets ↔ tables DOM : ' + allTabs.length + ' onglet(s), tous ont leur table');
})();

// ── 2b. Appels de fonctions NON DÉFINIES dans la zone d'init (bug checkExportWarning) ──
(() => {
  const m = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return;
  const code = m[1];
  const defined = new Set();
  let r;
  let re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g;            while ((r = re.exec(code))) defined.add(r[1]);
  re = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*function/g; while ((r = re.exec(code))) defined.add(r[1]);
  re = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g; while ((r = re.exec(code))) defined.add(r[1]);
  const initIdx = code.indexOf('─── Init');
  if (initIdx < 0) { warn('Zone Init introuvable — vérif appels init sautée'); return; }
  const initZone = code.slice(initIdx);
  const builtins = new Set(['if','for','while','switch','function','return','catch','setTimeout','setInterval','require','parseInt','parseFloat','alert','confirm','typeof']);
  const reCall = /^([A-Za-z_$][\w$]*)\s*\(/gm;
  const missing = new Set();
  while ((r = reCall.exec(initZone))) { const fn = r[1]; if (!builtins.has(fn) && !defined.has(fn)) missing.add(fn); }
  if (missing.size) fail('Fonction(s) appelée(s) au démarrage mais NON définie(s) → ReferenceError au lancement : ' + [...missing].join(', '));
  else ok('Appels de démarrage : toutes les fonctions appelées sont définies');
})();

// ── 3. Patterns dangereux ───────────────────────────────────────────
(() => {
  let bad = 0;
  if (/localStorage\.clear\s*\(/.test(html)) { fail('localStorage.clear() présent — risque d\'effacer licence/données'); bad++; }
  // removeItem licence : OK si dans une fonction _licClear, mais alerter si appelé au top-level d'init
  if (!bad) ok('Patterns dangereux : aucun localStorage.clear()');
})();

// ── 3b. Bandeau « PA Acceptée — Conditions » : groupe cond CONTIGU ([BAN-1]) ──
// Le rendu pose UN seul <th colspan> à partir de la 1re colonne grp:'cond' : une colonne étrangère
// au milieu du groupe fait glisser le bandeau (vu sur v, pa et pa-en-vente avant 0.3.55).
(() => {
  const start = html.indexOf('var COLS = {');
  if (start < 0) { fail('Bandeau conditions : déclaration « var COLS = { » introuvable'); return; }
  const m = /\r?\n\};/.exec(html.slice(start));
  if (!m) { fail('Bandeau conditions : fin de COLS introuvable'); return; }
  let COLS;
  try { COLS = new Function(html.slice(start, start + m.index + m[0].length) + '\nreturn COLS;')(); }
  catch (e) { fail('Bandeau conditions : COLS illisible — ' + e.message); return; }
  let bad = 0, n = 0;
  Object.keys(COLS).forEach((tab) => {
    const idx = [];
    (COLS[tab] || []).forEach((c, i) => { if (c && c.grp === 'cond') idx.push(i); });
    if (!idx.length) return;
    n++;
    if (idx[idx.length - 1] - idx[0] + 1 !== idx.length) {
      const trou = COLS[tab].slice(idx[0], idx[idx.length - 1] + 1).filter((c) => c.grp !== 'cond').map((c) => c.lbl);
      fail('Bandeau conditions : onglet "' + tab + '" — colonnes grp:\'cond\' NON contiguës (intruse(s) : ' + trou.join(', ') + ') → le bandeau sera décalé');
      bad++;
    }
  });
  // [COND-5] Mes inscriptions (v) n'a plus de bandeau : les conditions se suivent sur la promesse reçue.
  if ((COLS.v || []).some((c) => c && c.grp === 'cond')) { fail('Bandeau conditions : l\'onglet "v" porte encore une colonne grp:\'cond\' (retirées par [COND-5])'); bad++; }
  if (!bad) ok('Bandeau conditions : groupe contigu sur ' + n + ' onglet(s) (Mes inscriptions n\'en a plus)');
})();

// ── 3c. Bandeau de mise à jour : _updModalOpen ne compte que les fenêtres OUVERTES ([MAJ-1]) ──
// Les .tpl-modal-ov restent dans le DOM, cachées ; seul .on les affiche. Le sélecteur nu
// '.tpl-modal-ov' est toujours vrai → faux « formulaire ouvert » à chaque mise à jour obligatoire,
// compte à rebours jamais lancé (vu en 0.3.55).
(() => {
  const m = /function _updModalOpen\s*\(\)\s*\{[\s\S]*?\n\}/.exec(html);
  if (!m) { fail('Bandeau MAJ : fonction _updModalOpen introuvable'); return; }
  const body = m[0];
  if (!body.includes(".tpl-modal-ov.on")) { fail('Bandeau MAJ : _updModalOpen ne teste pas \'.tpl-modal-ov.on\''); return; }
  if (/['"]\.tpl-modal-ov['"]/.test(body)) { fail('Bandeau MAJ : _updModalOpen contient encore le sélecteur nu \'.tpl-modal-ov\' (toujours vrai : fenêtres cachées présentes dans le DOM)'); return; }
  if (!body.includes("getElementById('c2-pick-ov')")) { fail('Bandeau MAJ : _updModalOpen ne compte pas la fenêtre de choix de la promesse retenue (#c2-pick-ov) — [COND-6] J'); return; }
  ok('Bandeau MAJ : _updModalOpen ne compte que les fenêtres ouvertes (.tpl-modal-ov.on, + #c2-pick-ov)');
})();

// ── 3d. Statuts de promesse renommés ([TERM-2b]) ──
// STATUT_PA ne doit plus offrir « Déposée » / « Contre-offre », et _migrerStatutPa doit suivre CHAQUE
// appel de _migrerPrequal (chargement ET fusion d'import) : une migration non rejouée après import
// réinjecte les anciennes valeurs (leçon COR-7).
(() => {
  const m = /var STATUT_PA\s*=\s*\[([^\]]*)\]/.exec(html);
  if (!m) { fail('Statuts PA : déclaration STATUT_PA introuvable'); return; }
  if (/D(é|\\u00e9)pos(é|\\u00e9)e|Contre-offre/.test(m[1])) { fail('Statuts PA : STATUT_PA contient encore « Déposée » ou « Contre-offre »'); return; }
  if (!/function _migrerStatutPa\s*\(/.test(html)) { fail('Statuts PA : fonction _migrerStatutPa introuvable'); return; }
  const lines = html.split(/\r?\n/);
  let appels = 0, orphelins = [];
  lines.forEach((l, i) => {
    if (!/^\s*_migrerPrequal\(\);/.test(l)) return;
    appels++;
    const suite = lines.slice(i + 1, i + 4).join('\n');
    if (!/^\s*_migrerStatutPa\(\);/m.test(suite)) orphelins.push(i + 1);
  });
  if (!appels) { fail('Statuts PA : aucun appel de _migrerPrequal() trouvé'); return; }
  if (orphelins.length) { fail('Statuts PA : _migrerStatutPa() absent après _migrerPrequal() ligne(s) ' + orphelins.join(', ')); return; }
  // [TERM-2c] La restauration d'une sauvegarde remplace db : elle doit rejouer les trois migrations
  // AVANT sdb() (sinon une sauvegarde ancienne garde ses anciennes valeurs jusqu'au lancement suivant).
  const rp = /async function _applyRestorePayload\s*\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(html);
  if (!rp) { fail('Statuts PA : fonction _applyRestorePayload introuvable'); return; }
  const corps = rp[0], iSdb = corps.search(/\bsdb\(\);/);
  const manque = ['_migrerPrequal', '_migrerStatutPa', '_migrerCentrisV'].filter((f) => {
    const i = corps.search(new RegExp('^\\s*' + f + '\\(\\);', 'm'));
    return i < 0 || iSdb < 0 || i > iSdb;
  });
  if (manque.length) { fail('Statuts PA : _applyRestorePayload ne rejoue pas ' + manque.join(', ') + '() avant sdb()'); return; }
  ok('Statuts PA : liste à jour, _migrerStatutPa suit les ' + appels + ' appel(s) de _migrerPrequal ; restauration : 3 migrations rejouées avant sdb()');
})();

// ── 3e. Conclusion d'une vente : l'acheteur vient de la promesse RETENUE ([COND-2]) ──
// Une inscription peut porter plusieurs promesses reçues. Reprendre « la première promesse trouvée »
// pour la propriété donnait à la vente le mauvais acheteur et archivait toutes les promesses « Acceptée ».
(() => {
  const m = /function transferToConclus\s*\([^)]*\)\s*\{[\s\S]*?\n\}/.exec(html);
  if (!m) { fail('Conclusion : fonction transferToConclus introuvable'); return; }
  const corps = m[0];
  if (/\.find\(\s*function\s*\(\s*p\s*\)\s*\{\s*return\s+p\.propertyId\s*===\s*r\.id/.test(corps) || /acheteurPA/.test(corps)) { fail('Conclusion : transferToConclus reprend l\'acheteur par la « première promesse trouvée » (db.pa.find sur propertyId)'); return; }
  if (!/_promesseRetenue\s*\(/.test(corps) || !/function _promesseRetenue\s*\(/.test(html)) { fail('Conclusion : transferToConclus n\'applique plus la règle de la promesse retenue (_promesseRetenue)'); return; }
  if (!/baseEntry\.acheteurId\s*=\s*_P\.id/.test(corps)) { fail('Conclusion : l\'acheteur de la vente ne vient plus de la promesse retenue'); return; }
  if (!/"Non retenue"/.test(corps)) { fail('Conclusion : les promesses non retenues ne sont plus archivées « Non retenue »'); return; }
  const st = /var STATUT_PA\s*=\s*\[([^\]]*)\]/.exec(html);
  if (st && /Non retenue/.test(st[1])) { fail('Conclusion : « Non retenue » ne doit pas entrer dans STATUT_PA (statut d\'archive seulement)'); return; }
  ok('Conclusion : acheteur et notaire pris sur la promesse retenue ; autres promesses archivées « Non retenue »');
})();

// ── 3f. Colonne « Préqualif. » insérée dans Promesses reçues : étape des préférences ([COND-3]) ──
// Largeurs, colonnes masquées et filtres sont rangés par POSITION. L'étape crmpro-cols-cond3 doit exister
// et tourner APRÈS crmpro-cols-term2d, AVANT crmpro-cols-fosse-masq et AVANT la lecture de COL_VIS.
(() => {
  const iT = (html.indexOf('localStorage.setItem("crmpro-cols-term2d","1")') >= 0 ? html.indexOf('localStorage.setItem("crmpro-cols-term2d","1")') : html.indexOf('_colEtape("crmpro-cols-term2d"'));
  const iG = html.indexOf('localStorage.getItem("crmpro-cols-cond3")');
  const iS = (html.indexOf('localStorage.setItem("crmpro-cols-cond3","1")') >= 0 ? html.indexOf('localStorage.setItem("crmpro-cols-cond3","1")') : html.indexOf('_colEtape("crmpro-cols-cond3"'));
  const iF = html.indexOf('localStorage.getItem("crmpro-cols-fosse-masq")');
  const iV = html.indexOf('TABS_UI.forEach(function(tab){try{var x=localStorage.getItem("crmprovis"+tab);COL_VIS[tab]=');
  if (iG < 0 || iS < 0) { fail('Préqualif. promesses reçues : drapeau crmpro-cols-cond3 introuvable (lecture ou pose)'); return; }
  if (iT < 0 || iF < 0 || iV < 0) { fail('Préqualif. promesses reçues : repères term2d / fosse-masq / lecture de COL_VIS introuvables'); return; }
  if (!(iT < iG && iG < iS && iS < iF && iF < iV)) { fail('Préqualif. promesses reçues : l\'étape crmpro-cols-cond3 n\'est pas entre term2d et fosse-masq (puis COL_VIS)'); return; }
  const m = /"pa-en-vente"\s*:\s*\[([\s\S]*?)\n\s*\],/.exec(html);
  if (!m) { fail('Préqualif. promesses reçues : COLS["pa-en-vente"] introuvable'); return; }
  const fs2 = (m[1].match(/f:"[^"]*"/g) || []);
  const iP = fs2.indexOf('f:"prequal"'), iI = fs2.indexOf('f:"inspection"');
  if (iP < 0 || iI !== iP + 1) { fail('Préqualif. promesses reçues : f:"prequal" doit précéder immédiatement f:"inspection" dans pa-en-vente'); return; }
  if (!/_t2dApres\s*=\s*\{\s*"pa-en-vente"\s*:\s*1\s*\}/.test(html)) { fail('Préqualif. promesses reçues : term2d ne tient plus compte de la colonne ajoutée après lui (_t2dApres)'); return; }
  ok('Préqualif. promesses reçues : étape crmpro-cols-cond3 entre term2d et fosse-masq, colonne en tête des conditions');
})();

// ── 3g. Migration des conditions : inscription → promesse reçue ([COND-4]) ──
// _migrerConditions doit suivre _migrerStatutPa à CHACUN de ses appels (lancement, fichier partagé,
// restauration), la restauration doit la rejouer AVANT sdb(), et le passage des journaux des autres
// postes (_syncPull) doit la rejouer aussi. Les lecteurs de l'Accueil et de l'agenda ne lisent plus les
// 8 conditions sur l'inscription.
(() => {
  const L = 'Migration des conditions : ';
  if (!/function _migrerConditions\(opts\)\{/.test(html)) { fail(L + 'function _migrerConditions introuvable'); return; }
  const re = /_migrerStatutPa\(\);/g; let m, n = 0, manque = 0;
  while ((m = re.exec(html))) {
    n++;
    const suite = html.slice(m.index, m.index + 600);
    const iC = suite.indexOf('_migrerConditions('), iS = suite.indexOf('sdb()');
    if (iC < 0 || (iS >= 0 && iS < iC)) manque++;
  }
  if (n < 3) { fail(L + 'moins de 3 appels à _migrerStatutPa() trouvés (' + n + ') — repères déplacés ?'); return; }
  if (manque) { fail(L + manque + ' appel(s) à _migrerStatutPa() non suivi(s) de _migrerConditions( avant sdb()'); return; }
  const iR = html.indexOf('async function _applyRestorePayload(');
  const iRm = html.indexOf('_migrerConditions(', iR), iRs = html.indexOf('sdb();sthr();fullRender();', iR);
  if (iR < 0 || iRm < 0 || iRs < 0 || iRm > iRs) { fail(L + 'la restauration ne rejoue pas la migration avant sdb()'); return; }
  const iP = html.indexOf('async function _syncPull('), iPf = html.indexOf('function _syncStartLoop(');
  if (iP < 0 || iPf < 0 || html.slice(iP, iPf).indexOf('_migrerConditions()') < 0) { fail(L + '_syncPull ne rejoue pas la migration après les données d\'un autre poste'); return; }
  if (/\n\s*v:\s*\[[^\]]*["'](inspection|financement|notaire)["'][^\]]*\]\s*(,|\n\};| \/\/)/.test(
        (html.match(/var COND_FIELDS_BY_TAB=\{[\s\S]*?\n\};/) || [''])[0]
      + (html.match(/var RDV_FIELDS_BY_TAB=\{[\s\S]*?\n\};/) || [''])[0]
      + (html.match(/var GCAL_FIELDS_BY_TAB=\{[\s\S]*?\n\};/) || [''])[0])) {
    fail(L + 'un lecteur (COND_FIELDS_BY_TAB, RDV_FIELDS_BY_TAB ou GCAL_FIELDS_BY_TAB) lit encore une condition sur l\'inscription'); return;
  }
  if (!/\['_condMig','_condConflits','_condVus'\]\.forEach/.test(html)) { fail(L + 'saveEntry ne préserve plus _condMig / _condConflits / _condVus (le formulaire les effacerait)'); return; }
  // Le formulaire réécrit une date seule avec midi : la comparaison au mémo doit le tolérer, sinon un
  // conflit réglé revient au premier « Enregistrer » de l'inscription.
  if (html.indexOf('if(_cond4Meme(val,m))return;') < 0) { fail(L + 'la comparaison au mémo ne passe plus par _cond4Meme (un conflit réglé reviendrait après un « Enregistrer »)'); return; }
  // Les deux fenêtres doivent être des .tpl-modal-ov (comptées par _updModalOpen : le bandeau de mise à jour attend).
  if (!/<div class="tpl-modal-ov" id="c4VerifOv"/.test(html) || !/<div class="tpl-modal-ov" id="c4AnnonceOv"/.test(html)) { fail(L + 'fenêtre « Dates à vérifier » ou message de mise à jour hors .tpl-modal-ov'); return; }
  // [COND-6] A — un conflit NON réglé n'est jamais inscrit au mémo (il revient si un poste 0.3.55 efface _condConflits) ;
  // seul « Garder celle de la promesse » inscrit la valeur au mémo des fiches d'inscription.
  const mc = (html.match(/function _migrerConditions\(opts\)\{[\s\S]*?\n\}/) || [''])[0];
  if (mc.indexOf('memo=false;') < 0 || mc.indexOf('if(memo)memoSet(t.v,t.f,t.val);') < 0 || mc.indexOf('dejaPorte') < 0) { fail(L + 'un conflit non réglé est de nouveau inscrit au mémo (_condMig) — [COND-6] A'); return; }
  const gd = (html.match(/function _cond4Garder\(paId,champ\)\{[\s\S]*?\n\}/) || [''])[0];
  if (gd.indexOf('x._condMig=n') < 0) { fail(L + '« Garder celle de la promesse » n\'inscrit plus la valeur au mémo de l\'inscription — [COND-6] A'); return; }
  // [COND-6] B — message décidé sur une trace durable, sans plafond d'essais
  const ab = (html.match(/function _cond4AnnonceBientot\(\)\{[\s\S]*?\n\}/) || [''])[0];
  if (ab.indexOf('_cond4Trace()') < 0 || /Essais|<60/.test(ab)) { fail(L + 'le message unique ne se décide plus sur une trace durable, ou a retrouvé un plafond — [COND-6] B'); return; }
  // [COND-7] R5b — un conflit non réglé laisse sa trace (_condVus) ; sans promesse, une valeur déjà vue en conflit
  // passe au mémo et ne crée pas de promesse « Acheteur à préciser » fantôme.
  if (mc.indexOf('memo=false;vuSet(t.v,t.f,t.val);') < 0 || !/if\(!pas\.length\)\{[\s\S]{0,200}_condVus[\s\S]{0,200}memoSet\(t\.v,t\.f,t\.val\);return false;/.test(mc)) { fail(L + 'la trace des valeurs vues en conflit (_condVus) n\'empêche plus la promesse fantôme — [COND-7]'); return; }
  if (!/function _paCourtierAPreciser\(rec\)/.test(html)) { fail(L + '_paCourtierAPreciser introuvable (badge « À préciser ») — [COND-6] C'); return; }
  ok('Migration des conditions : rejouée après _migrerStatutPa (' + n + ' appels), avant sdb() à la restauration, après _syncPull ; lecteurs débranchés ; conflit non réglé hors mémo, « Garder » seul l\'inscrit ; pas de promesse fantôme (_condVus) ; message sur trace durable');
})();

// ── 3h. Les conditions quittent Mes inscriptions ([COND-5]) ──
// Les 12 champs (préqualification, 8 conditions, notaire choisi, échéance PA) ne sont plus des colonnes de v,
// mais restent sur la fiche : saveEntry REMPLACE l'objet, ils doivent donc être remplis-si-absents, sinon le
// premier « Enregistrer » les efface. Et l'étape des préférences crmpro-cols-cond5 doit tourner après cond3,
// avant fosse-masq et avant la lecture de COL_VIS.
(() => {
  const L = 'Conditions hors de Mes inscriptions : ';
  const CH = ['inspection','financement','r21','r22','assurImm','fosseSept','testEau','notaire','notaireId','prequal','prequalMnt','paExterneEcheance'];
  const m = /\n  v: \[([\s\S]*?)\n  \],/.exec(html);
  if (!m) { fail(L + 'COLS.v introuvable'); return; }
  const vCode = m[1].split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n'); // les commentaires ne comptent pas
  const dansV = CH.filter((f) => vCode.indexOf('f:"' + f + '"') >= 0);
  if (dansV.length) { fail(L + 'COLS.v contient encore : ' + dansV.join(', ')); return; }
  const d = /var _C5_CHAMPS_V=\[([^\]]*)\];/.exec(html);
  if (!d) { fail(L + 'liste _C5_CHAMPS_V introuvable'); return; }
  const liste = (d[1].match(/"([A-Za-z0-9_]+)"/g) || []).map((x) => x.slice(1, -1));
  const manque = CH.filter((f) => liste.indexOf(f) < 0);
  if (manque.length || liste.length !== CH.length) { fail(L + '_C5_CHAMPS_V incomplète ou différente (manque : ' + manque.join(', ') + ')'); return; }
  const iSE = html.indexOf('function saveEntry(');
  const iUse = html.indexOf('_C5_CHAMPS_V.forEach(function(_c5k){if(oldRec[_c5k]!==undefined&&entry[_c5k]===undefined)entry[_c5k]=', iSE);
  if (iSE < 0 || iUse < 0) { fail(L + 'saveEntry ne remplit plus les 12 champs si absents (le premier « Enregistrer » les effacerait)'); return; }
  if (html.indexOf('for(var k in oldRec){if(k.indexOf(\'_evt_\')===0)entry[k]=oldRec[k];}', iSE) < 0) { fail(L + 'saveEntry ne reprend plus les _evt_<champ>'); return; }
  const iS3 = (html.indexOf('localStorage.setItem("crmpro-cols-cond3","1")') >= 0 ? html.indexOf('localStorage.setItem("crmpro-cols-cond3","1")') : html.indexOf('_colEtape("crmpro-cols-cond3"'));
  const iG = html.indexOf('localStorage.getItem("crmpro-cols-cond5")');
  const iS = (html.indexOf('localStorage.setItem("crmpro-cols-cond5","1")') >= 0 ? html.indexOf('localStorage.setItem("crmpro-cols-cond5","1")') : html.indexOf('_colEtape("crmpro-cols-cond5"'));
  const iF = html.indexOf('localStorage.getItem("crmpro-cols-fosse-masq")');
  const iV = html.indexOf('TABS_UI.forEach(function(tab){try{var x=localStorage.getItem("crmprovis"+tab);COL_VIS[tab]=');
  if (iG < 0 || iS < 0) { fail(L + 'drapeau crmpro-cols-cond5 introuvable (lecture ou pose)'); return; }
  if (!(iS3 < iG && iG < iS && iS < iF && iF < iV)) { fail(L + 'l\'étape crmpro-cols-cond5 n\'est pas entre cond3 et fosse-masq (puis COL_VIS)'); return; }
  if (!/var _c5Retires=\{v:10\};/.test(html)) { fail(L + 'l25-1 ne tient plus compte des 10 colonnes retirées après lui (_c5Retires)'); return; }
  ok('Conditions hors de Mes inscriptions : aucun des 12 champs dans COLS.v, les 12 remplis-si-absents par saveEntry, étape crmpro-cols-cond5 à sa place');
})();

// ── 3i. La promesse reçue suit son inscription partagée ([COND-8]) ──
// Une promesse reçue dont l'inscription est partagée part dans le même canal (marque automatique, 0 %), posée par
// une normalisation qui tourne AVANT l'écriture de sdb() ; un partage voulu n'est jamais touché. Dans la vue d'un
// canal, la fiche d'acheteur mise de côté (_srcAcheteur) et les conflits (_condConflits) de MES dossiers ne partent pas.
(() => {
  const L = 'Promesse reçue partagée avec son inscription : ';
  const iN = html.indexOf('function _collabNormPromesses(){');
  if (iN < 0) { fail(L + '_collabNormPromesses introuvable — [COND-8]'); return; }
  const norm = html.slice(iN, html.indexOf('\n}', iN));
  if (norm.indexOf('if(p._collab&&!p._collab.auto)return;') < 0 || norm.indexOf('{ch:v._collab.ch,pct:0,auto:true}') < 0 || norm.indexOf('_collabRecu(p)') < 0) { fail(L + 'la normalisation ne distingue plus la marque automatique (pct 0, auto) d\'un partage voulu, ou traite un dossier reçu — [COND-8]'); return; }
  const iS = html.indexOf('function sdb(){');
  const iSet = html.indexOf('localStorage.setItem("crmpro-"+t', iS);
  const iCall = html.indexOf('_collabNormPromesses()', iS);
  if (iS < 0 || iCall < 0 || iCall > iSet) { fail(L + 'sdb() n\'appelle plus la normalisation AVANT d\'écrire (la marque ne serait ni enregistrée ni journalisée) — [COND-8]'); return; }
  const iOC = html.indexOf('function _collabOnChange(){');
  if (html.slice(iOC, html.indexOf('\n}', iOC)).indexOf('_collabNormPromesses()') < 0) { fail(L + '_collabOnChange (connexion d\'un canal) ne normalise plus — [COND-8]'); return; }
  const iPl = html.indexOf('async function _collabPull(){');
  if (html.slice(iPl, html.indexOf('\n}', iPl)).indexOf('_collabNormPromesses()') < 0) { fail(L + '_collabPull (lancement, données reçues) ne normalise plus — [COND-8]'); return; }
  const iV = html.indexOf('function _collabView(chId){');
  const vue = html.slice(iV, html.indexOf('\n}', iV));
  const iDel = vue.indexOf('delete o._srcAcheteur;'), iPush = vue.indexOf('view[c].push(o);');
  if (iV < 0 || iDel < 0 || iPush < 0 || iDel > iPush || vue.indexOf('delete o._condConflits;') < 0) { fail(L + '_srcAcheteur ou _condConflits partent de nouveau dans le canal — [COND-8]'); return; }
  if (vue.indexOf('view[c].push(_collabSanitize(') >= 0) { fail(L + 'une copie part dans le canal sans passer par le retrait de _srcAcheteur — [COND-8]'); return; }
  ok('Promesse reçue partagée avec son inscription : marque automatique (0 %) normalisée avant sdb(), à la connexion et au tirage ; _srcAcheteur et _condConflits ne partent pas');
})();

// ── 3j. Le retour du collègue ([COND-9]) ──
// Chaque courtier crée SON canal (newId) : la fiche reçue porte l'identifiant du canal du propriétaire. Elle doit être
// rattachée au canal LOCAL par lequel elle est arrivée (table apprise du dossier), sinon ce que le collègue modifie ne
// revient jamais. Contrôle du code ET petit essai : les fonctions de la table sont extraites du fichier et exécutées.
(() => {
  const L = 'Retour du collègue : ';
  const iV = html.indexOf('function _collabView(chId){');
  const vue = iV < 0 ? '' : html.slice(iV, html.indexOf('\n}', iV));
  if (vue.indexOf('_collabChLocal(r,_loc)===chId') < 0 || /r\._collabCh===chId/.test(vue)) { fail(L + '_collabView ne rattache plus une fiche reçue à mon canal par la table (seul le même identifiant marcherait) — [COND-9]'); return; }
  const iP = html.indexOf('async function _collabPull(){');
  const pull = iP < 0 ? '' : html.slice(iP, html.indexOf('\n}', iP));
  if (pull.indexOf('_collabAliasApprendre(ch.id,allOps)') < 0 || pull.indexOf('collabRead(p,sf.name,0)') < 0) { fail(L + '_collabPull n\'apprend plus le canal d\'origine (tirage courant ou lecture complète unique pour les fiches déjà reçues) — [COND-9]'); return; }
  const a = html.indexOf('var _collabAliasCache=null;');
  const b0 = html.indexOf('function _collabChLocal(r,loc){');
  const b = b0 < 0 ? -1 : html.indexOf('\n}', b0);
  if (a < 0 || b < 0 || b < a) { fail(L + 'table de correspondance des canaux introuvable — [COND-9]'); return; }
  let res;
  try {
    const store = {};
    const ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const code = html.slice(a, b + 2) + '\nreturn {apprendre:_collabAliasApprendre,local:_collabChLocal};';
    const t = new Function('localStorage', '_collabConfigured', code)(ls, () => [{ id: 'chB1' }, { id: 'chB2' }]);
    t.apprendre('chB1', [{ op: 'up', d: { _collabCh: 'chA' } }]);
    t.apprendre('chB1', [{ op: 'up', d: { _collabCh: 'chX' } }]);
    t.apprendre('chB2', [{ op: 'up', d: { _collabCh: 'chX' } }]);
    res = { a: t.local({ _collabCh: 'chA' }), meme: t.local({ _collabCh: 'chB2' }), ambigu: t.local({ _collabCh: 'chX' }), inconnu: t.local({ _collabCh: 'chZ' }) };
  } catch (e) { fail(L + 'essai de la table impossible : ' + e.message + ' — [COND-9]'); return; }
  if (res.a !== 'chB1') { fail(L + 'une fiche reçue d\'un canal d\'identifiant différent n\'est plus reconnue pour le retour (' + res.a + ') — [COND-9]'); return; }
  if (res.meme !== 'chB2' || res.ambigu !== null || res.inconnu !== null) { fail(L + 'la table devine (même id, ambigu ou inconnu) : ' + JSON.stringify(res) + ' — [COND-9]'); return; }
  // [COND-10] Une fiche reçue qui entre dans la vue de retour n'émet AUCUN champ que le collègue n'a pas changé (sinon
  // sa vieille valeur, datée de maintenant, écrase la dernière modification du propriétaire). Contrôle du code ET essai :
  // _syncDiffOps (moteur) et _collabGraineRecus sont extraits du fichier et exécutés.
  const iO = html.indexOf('function _collabOnChange(){');
  const onch = iO < 0 ? '' : html.slice(iO, html.indexOf('\n}', iO));
  const iG = onch.indexOf('_collabGraineRecus(st.shadow,cur,'), iD = onch.indexOf('_syncDiffOps(');
  if (iG < 0 || iD < 0 || iG > iD) { fail(L + '_collabOnChange ne pose plus la fiche reçue telle quelle dans l\'ombre avant le calcul des changements : elle repartirait en entier, datée de maintenant — [COND-10]'); return; }
  const fn = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf('\n', i)); };
  const morceaux = [ligne('var COLLAB_COLLS='), ligne('var COLLAB_PROPRIO_SEUL='), fn('function _syncTick('), fn('function _syncMetaFts('), fn('function _syncDiffOps('), fn('function _collabGraineRecus(')];
  if (morceaux.some((m) => !m)) { fail(L + 'fonctions du retour introuvables (_collabGraineRecus, _syncDiffOps) — [COND-10]'); return; }
  let r1;
  try {
    const t = new Function(morceaux.join('\n') + '\nreturn {diff:_syncDiffOps,graine:_collabGraineRecus,colls:COLLAB_COLLS};')();
    const e = { id: 'x', prix: '500000', notes: 'note de B', _collabCh: 'chB', _collabPct: 20, _collabMontant: 4000, _ownerDev: 'devA' };
    const cur = { v: [e] }, recus = { 'v|x': 1 };
    const sh1 = {}; t.graine(sh1, cur, recus, null);
    const ops1 = t.diff(sh1, cur, 'devB', { tomb: {}, fts: {} }, { v: 0 }, t.colls);
    const base = { v: { x: { id: 'x', prix: '500000', notes: '', _collabCh: 'chA', _collabPct: 99, _collabMontant: 1, _ownerDev: 'devA' } } };
    const sh2 = {}; t.graine(sh2, cur, recus, base);
    const ops2 = t.diff(sh2, cur, 'devB', { tomb: {}, fts: {} }, { v: 0 }, t.colls);
    r1 = { telle: ops1.length, ecarts: ops2.length === 1 ? Object.keys(ops2[0].d).sort().join(',') : 'ops=' + ops2.length };
  } catch (e) { fail(L + 'essai du retour impossible : ' + e.message + ' — [COND-10]'); return; }
  if (r1.telle !== 0 || r1.ecarts !== 'notes') { fail(L + 'une fiche reçue qui entre dans la vue de retour émet des champs que le collègue n\'a pas changés : ' + JSON.stringify(r1) + ' — [COND-10]'); return; }
  ok('Retour du collègue : fiche reçue d\'un autre identifiant de canal rattachée à mon canal (essai exécuté) ; ambigu et inconnu non devinés ; apprentissage au tirage et lecture complète unique ; fiche qui entre dans la vue : aucun champ non modifié ne repart (essai exécuté)');
})();

// ── 3k. Fiches d'exemple : promesses reçues avec et sans courtier ([DEMO-2] A) ──
// Le semis d'une installation neuve est extrait du fichier et EXÉCUTÉ (faux db, faux localStorage) : le courtier
// d'exemple existe, les deux promesses reçues sont rattachées aux deux inscriptions d'exemple, une seule porte un
// courtier, aucune entité HTML ni « % »/« $ » dans les données, et le nombre d'appels db.pa.push du fichier reste 5.
(() => {
  const L = 'Fiches d\'exemple : ';
  const nPa = (html.match(/db\.pa\.push\(/g) || []).length;
  if (nPa !== 5) { fail(L + 'db.pa.push( apparaît ' + nPa + ' fois (attendu 5 : les promesses d\'exemple vont DANS l\'appel existant du semis) — [DEMO-2]'); return; }
  const i = html.indexOf('function _maybeSeedExamples(){');
  if (i < 0) { fail(L + '_maybeSeedExamples introuvable — [DEMO-2]'); return; }
  const src = html.slice(i, html.indexOf('\n}', i) + 2);
  if ((src.match(/db\.pa\.push\(/g) || []).length !== 1) { fail(L + 'le semis doit garder UN seul db.pa.push( — [DEMO-2]'); return; }
  let db, r;
  try {
    const store = {}, ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
    db = { cp: [], vp: [], a: [], pa: [], v: [], ac: [], vc: [], ca: [], demandes: [], courtiers: [] };
    let n = 0;
    new Function('db', 'localStorage', 'newId', '_todayStr', 'sdb', 'console', 'window', 'SYNC_COLLS', src + '\n_maybeSeedExamples();')(
      db, ls, () => 'id' + (++n), () => '2026-12-03', () => {}, { log() {}, warn(m) { throw new Error(String(m)); } }, {}, Object.keys(db));
    const cou = db.courtiers.filter((c) => c.prenom === 'Carole' && c.nom === 'Collègue' && c.agence === 'Agence Exemple');
    const pr = db.pa.filter((p) => p.propertyId);
    const emile = pr.filter((p) => p.prenom === 'Émile' && p.nom === 'Inventé')[0];
    const rose = pr.filter((p) => p.prenom === 'Rose' && p.nom === 'Modèle')[0];
    const vids = db.v.map((v) => v.id);
    const json = JSON.stringify(db);
    r = { cou: cou.length, recues: pr.length, emile: !!emile, rose: !!rose,
      emileOk: !!emile && !emile.courtierId && emile.statutPa === 'Présentée' && emile.viFait === true && vids.indexOf(emile.propertyId) === 0,
      roseOk: !!rose && cou.length === 1 && rose.courtierId === cou[0].id && rose.statutPa === 'CP' && rose.prequal === 'Oui' && /^\d+$/.test(String(rose.prequalMnt)) && vids.indexOf(rose.propertyId) === 1,
      ex: !!emile && !!rose && emile.notes.indexOf('EXEMPLE') === 0 && rose.notes.indexOf('EXEMPLE') === 0,
      entites: /&[a-z]+;|&#\d+;/i.test(json), unites: pr.some((p) => /[%$]/.test(String(p.prequalMnt) + String(p.montant) + String(p.commission))),
      total: Object.keys(db).reduce((s, k) => s + db[k].length, 0) };
  } catch (e) { fail(L + 'essai du semis impossible : ' + e.message + ' — [DEMO-2]'); return; }
  if (r.cou !== 1 || r.recues !== 2 || !r.emileOk || !r.roseOk || !r.ex) { fail(L + 'promesses reçues ou courtier d\'exemple non conformes : ' + JSON.stringify(r) + ' — [DEMO-2]'); return; }
  if (r.entites || r.unites) { fail(L + 'entité HTML ou « % »/« $ » dans les données d\'exemple — [DEMO-1]'); return; }
  ok('Fiches d\'exemple : courtier Carole Collègue, promesses reçues Émile Inventé (sans courtier) et Rose Modèle (avec courtier, préqualifiée) rattachées aux inscriptions d\'exemple (essai exécuté, ' + r.total + ' fiches) ; db.pa.push = 5');
})();

// ── 3l. Pas de semis en double au deuxième poste ([DEMO-2] B) ──
// Un poste neuf qui rejoint un dossier déjà utilisé retire SES exemples restés intacts avant la fusion ; le premier
// poste d'un dossier garde les siens ; une fiche modifiée n'est jamais retirée. Contrôle du code (empreinte posée au
// semis, appel avant la fusion du fichier et avant syncEnable) ET essai : _exemplesAuDossier est extraite et exécutée.
// L'essai est asynchrone : le verdict l'attend (_essaiSemis).
const _essaiSemis = (() => {
  const L = 'Semis au deuxième poste : ';
  const fn = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n}', i) + 2); };
  const seed = fn('function _maybeSeedExamples(){');
  if (seed.indexOf("localStorage.setItem('crmpro-seed-ex'") < 0) { fail(L + 'le semis ne pose plus l\'empreinte des exemples de ce poste — [DEMO-2]'); return; }
  const imp = fn('async function autoImportFromFile(){');
  const iX = imp.indexOf('await _exemplesAuDossier(_exIdsEtrangers(imported))'), iM = imp.indexOf('mergeArray(db[t],imported[t])');
  if (iX < 0 || iM < 0 || iX > iM) { fail(L + 'autoImportFromFile ne retire plus mes exemples AVANT la fusion du fichier — [DEMO-2]'); return; }
  const auto = fn('async function _autoSyncIfOtherPoste(){');
  const iA = auto.indexOf('await _exemplesAuDossier(true)'), iE = auto.indexOf('syncEnable()');
  if (iA < 0 || iE < 0 || iA > iE) { fail(L + '_autoSyncIfOtherPoste ne retire plus mes exemples avant de publier tout l\'état (syncEnable) — [DEMO-2]'); return; }
  const lig = (() => { const i = html.indexOf('var EX_COLLS='); return i < 0 ? '' : html.slice(i, html.indexOf('\n', i)); })();
  const f = fn('async function _exemplesAuDossier(etranger){');
  if (!lig || !f) { fail(L + '_exemplesAuDossier ou EX_COLLS introuvable — [DEMO-2]'); return; }
  const essai = async (kDir, etranger, journaux) => {
    const store = {}, ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
    const ex1 = { id: 'e1', prenom: 'Luc', notes: 'EXEMPLE' }, ex2 = { id: 'e2', prenom: 'Marie', notes: 'EXEMPLE' }, c1 = { id: 'k1', prenom: 'Carole' };
    const db = { cp: [ex1, ex2, { id: 'u1', prenom: 'Fiche de l\'utilisateur' }], vp: [], a: [], pa: [], v: [], demandes: [], courtiers: [c1] };
    ls.setItem('crmpro-seed-ex', JSON.stringify({ ids: { cp: { e1: JSON.stringify(ex1), e2: JSON.stringify(ex2) }, courtiers: { k1: JSON.stringify(c1) } }, dir: kDir }));
    db.cp[1] = Object.assign({}, ex2, { notes: 'modifiée par l\'utilisateur' });
    const win = { electronAPI: { getAutosavePath: async () => 'X/CRM-Pro-autosauve.json', syncList: async () => ({ ok: true, files: journaux.map((n) => ({ name: n })) }) } };
    const t = new Function('localStorage', 'window', 'db', '_syncJournalName', 'rall', 'console', lig + '\n' + f + '\nreturn _exemplesAuDossier;')(ls, win, db, () => 'journal-moi.jsonl', () => {}, { log() {} });
    const n = await t(etranger);
    const cle = ls.getItem('crmpro-seed-ex');
    return { n, cp: db.cp.map((r) => r.id).join(','), courtiers: db.courtiers.length, cle: cle ? JSON.parse(cle).dir : null };
  };
  return Promise.all([
    essai(null, true, []),                               // poste neuf qui rejoint (fichier d'un autre poste)
    essai(null, false, ['journal-moi.jsonl', 'journal-autre.jsonl']), // rejoint par le journal d'un autre poste
    essai(null, false, ['journal-moi.jsonl']),           // seul dans son dossier : il en devient le premier poste
    essai('X/CRM-Pro-autosauve.json', true, [])          // premier poste du dossier : un autre le rejoint
  ]).then((r) => {
    const [rej, jour, seul, prem] = r;
    if (rej.n !== 2 || rej.cp !== 'e2,u1' || rej.courtiers !== 0 || rej.cle !== null) { fail(L + 'le poste qui rejoint ne retire pas exactement ses exemples intacts : ' + JSON.stringify(rej) + ' — [DEMO-2]'); return; }
    if (jour.n !== 2 || jour.cp !== 'e2,u1') { fail(L + 'le journal d\'un autre poste n\'est pas reconnu : ' + JSON.stringify(jour) + ' — [DEMO-2]'); return; }
    if (seul.n !== 0 || seul.cp !== 'e1,e2,u1' || seul.cle !== 'X/CRM-Pro-autosauve.json') { fail(L + 'un poste seul perd ses exemples ou ne note pas son dossier : ' + JSON.stringify(seul) + ' — [DEMO-2]'); return; }
    if (prem.n !== 0 || prem.cp !== 'e1,e2,u1' || prem.cle !== null) { fail(L + 'le premier poste du dossier perd ses exemples quand un autre le rejoint : ' + JSON.stringify(prem) + ' — [DEMO-2]'); return; }
    ok('Semis au deuxième poste : mes exemples intacts retirés avant la fusion et avant syncEnable quand un autre poste utilise le dossier ; fiche modifiée et fiches de l\'utilisateur gardées ; premier poste et poste seul gardent les leurs (essai exécuté, 4 cas)');
  }, (e) => fail(L + 'essai impossible : ' + e.message + ' — [DEMO-2]'));
})();

// ── 3m. Les repères de migration ne voyagent plus entre courtiers ([DEMO-2] C) ──
// _condMig / _condVus (et _condConflits) restent sur le poste du propriétaire : absents de la vue publiée (mes dossiers
// ET les dossiers reçus), retirés de toute ligne reçue d'un canal avant application, retirés des copies reçues.
// Contrôle du code ET essai : _collabView et ses aides sont extraites du fichier et exécutées sur un faux db.
(() => {
  const L = 'Repères de migration : ';
  const fn = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf('\n', i)); };
  const pull = fn('async function _collabPull(){') || '';
  const iS = pull.indexOf('allOps=_collabSansReperes(allOps)'), iF = pull.indexOf('_collabFilterIncoming(allOps');
  if (iS < 0 || iF < 0 || iS > iF) { fail(L + '_collabPull n\'enlève plus les repères des lignes reçues AVANT de les appliquer (un collègue pourrait les effacer chez le propriétaire) — [DEMO-2]'); return; }
  if ((fn('function _collabBaseDepuis(') || '').indexOf('COLLAB_REPERES.forEach(function(k){delete e[k];})') < 0) { fail(L + '_collabBaseDepuis garde les repères : le collègue renverrait leur effacement — [DEMO-2]'); return; }
  if ((fn('function _collabNormPromesses(){') || '').indexOf('_collabReperesRecusOte()') < 0) { fail(L + 'les copies reçues ne sont plus nettoyées des repères — [DEMO-2]'); return; }
  const morceaux = [ligne('var COLLAB_COLLS='), ligne('var COLLAB_STRIP='), ligne('var COLLAB_REPERES='), fn('function _collabSanitize('), fn('function _collabBase('),
    fn('function _collabView('), fn('function _collabRecu('), fn('function _collabSansReperes('), fn('function _collabReperesRecusOte(')];
  if (morceaux.some((m) => !m)) { fail(L + 'fonctions introuvables (_collabView, _collabSansReperes, _collabReperesRecusOte, COLLAB_REPERES) — [DEMO-2]'); return; }
  let r;
  try {
    const db = { a: [], pa: [], ac: [], vc: [], v: [
      { id: 'm1', prenom: 'Mien', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA', _condMig: { inspection: '2027-01-20' }, _condVus: { inspection: '2027-01-20' }, _condConflits: { inspection: 'x' } },
      { id: 'r1', prenom: 'Reçu', _collabCh: 'chA', _collabPct: 20, _ownerDev: 'devZ', _condMig: { inspection: '2027-02-10' }, _condVus: { r21: '2027-03-01' } }] };
    const t = new Function('db', '_syncDeviceId', '_collabConfigured', '_collabChLocal', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName',
      morceaux.join('\n') + '\nreturn {vue:_collabView,sans:_collabSansReperes,ote:_collabReperesRecusOte};')(
      db, () => 'devA', () => [{ id: 'chA' }], (rec) => rec._collabCh || null, () => null, () => null, () => '', () => '');
    const vue = t.vue('chA');
    const fuite = JSON.stringify(vue).match(/_cond(Mig|Vus|Conflits)/g);
    const ops = t.sans([{ op: 'up', c: 'v', id: 'm1', ts: 2, d: { _condMig: '__DEL__', _condVus: '__DEL__' } }, { op: 'up', c: 'v', id: 'm1', ts: 3, d: { notes: 'note de B', _condMig: '__DEL__' } }, { op: 'del', c: 'v', id: 'r1', ts: 4 }]);
    const n = t.ote();
    r = { vue: vue.v.length, fuite: fuite ? fuite.length : 0, ops: ops.map((o) => o.op + ':' + Object.keys(o.d || {}).join('+')).join(','), ote: n,
      mienGarde: !!(db.v[0]._condMig && db.v[0]._condVus && db.v[0]._condConflits), recuPropre: db.v[1]._condMig === undefined && db.v[1]._condVus === undefined };
  } catch (e) { fail(L + 'essai impossible : ' + e.message + ' — [DEMO-2]'); return; }
  if (r.vue !== 2 || r.fuite) { fail(L + 'un repère part dans la vue publiée : ' + JSON.stringify(r) + ' — [DEMO-2]'); return; }
  if (r.ops !== 'up:notes,del:') { fail(L + 'une ligne reçue peut encore écrire ou effacer un repère : ' + JSON.stringify(r) + ' — [DEMO-2]'); return; }
  if (r.ote !== 2 || !r.mienGarde || !r.recuPropre) { fail(L + 'nettoyage des copies reçues incorrect (ou mes propres repères touchés) : ' + JSON.stringify(r) + ' — [DEMO-2]'); return; }
  ok('Repères de migration : _condMig / _condVus absents de la vue publiée (mes dossiers et dossiers reçus), retirés des lignes reçues avant application et des copies reçues ; les miens intacts (essai exécuté)');
})();

// ── 3n. Le premier poste arrive en retard ([DEMO-3]) ──
// Un poste neuf a démarré sur un dossier encore vide pour lui (fichier ou journal du premier poste pas encore descendu
// du nuage) et s'est cru premier. Quand les fiches de l'autre poste arrivent, l'ancienneté décide (identifiants
// newId) : le client établi ou le semis le plus ancien garde ; l'autre retire ses exemples intacts. Contrôle du code
// (décision et filtre AVANT la fusion du fichier, décision après les fiches reçues par le journal, hors
// _syncApplyingRemote) ET essai : les fonctions sont extraites et exécutées sur deux postes simulés qui échangent
// leur fichier (situations a et b, dans les deux ordres d'arrivée), puis par le journal (suppression par sdb).
const _essaiTardif = (() => {
  const L = 'Arrivée tardive du premier poste : ';
  const fn = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n', i)); };
  const imp = fn('async function autoImportFromFile(){');
  const iD = imp.indexOf('await _exemplesAuDossier(_exIdsEtrangers(imported))'), iF = imp.indexOf('_exemplesFiltre(imported)'), iM = imp.indexOf('mergeArray(db[t],imported[t])');
  if (iD < 0 || iF < iD || iM < 0 || iM < iF) { fail(L + 'autoImportFromFile ne décide plus sur le contenu du fichier ni ne filtre avant la fusion — [DEMO-3]'); return; }
  const pull = fn('async function _syncPull(){');
  const iP = pull.indexOf('finally{_syncApplyingRemote=false;}'), iH = pull.indexOf('await _exemplesAuDossier(allOps');
  if (iP < 0 || iH < iP) { fail(L + '_syncPull ne fait plus décider un poste indécis sur les fiches reçues (hors _syncApplyingRemote) — [DEMO-3]'); return; }
  const parts = [ligne('var EX_COLLS='), ligne('var EX_VUES='), fn('async function _exemplesAuDossier(etranger){'), fn('function _exIdsEtrangers(imported){'), fn('function _exForme(r){'), fn('function _exemplesFiltre(imported){')];
  if (parts.some((p) => !p)) { fail(L + 'EX_VUES, _exIdsEtrangers, _exForme ou _exemplesFiltre introuvable — [DEMO-3]'); return; }
  const TABS = ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca'];
  const COLLS = ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca', 'demandes', 'courtiers'];
  const cp = (o) => JSON.parse(JSON.stringify(o));
  // Semis simulé : 4 exemples (dont une promesse rattachée à l'inscription) ; identifiants = heure du semis + suffixe.
  const semis = (t, jour) => {
    const d = (n) => '2026-12-' + String(jour + n).padStart(2, '0');
    return { cp: [{ id: t + 'a', prenom: 'Luc', nom: 'Sansnom', dateContact: d(0), notes: 'EXEMPLE' }, { id: t + 'b', prenom: 'Marie', nom: 'Bidonneau', dateContact: d(1), notes: 'EXEMPLE' }],
      v: [{ id: t + 'c', prenom: 'François', nom: 'Fictif', prix: '475000', notes: 'EXEMPLE' }], pa: [{ id: t + 'd', propertyId: t + 'c', prenom: 'Émile', statutPa: 'Présentée', paEcheance: d(4) + 'T17:00', notes: 'EXEMPLE' }] };
  };
  const poste = (nom, o) => {
    const store = {}, ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
    const db = {}; COLLS.forEach((c) => { db[c] = []; });
    if (o.semis) {
      const s = semis(o.semis, o.jour || 1), ids = {};
      Object.keys(s).forEach((c) => { db[c] = cp(s[c]); ids[c] = {}; s[c].forEach((r) => { ids[c][r.id] = JSON.stringify(r); }); });
      ls.setItem('crmpro-seed-ex', JSON.stringify({ ids, dir: o.dir === undefined ? 'D/CRM-Pro-autosauve.json' : o.dir }));
    }
    (o.reelles || []).forEach((r) => db[r.c].push({ id: r.id, prenom: r.prenom, notes: 'vraie fiche' }));
    const P = { nom, db, ls, sync: !!o.sync, sdb: 0, journaux: o.journaux || {} };
    const win = { electronAPI: { getAutosavePath: async () => 'D/CRM-Pro-autosauve.json',
      syncList: async () => ({ ok: true, files: Object.keys(P.journaux).map((n) => ({ name: n })) }),
      syncRead: async (n) => ({ ok: true, data: P.journaux[n] }) } };
    const api = new Function('localStorage', 'window', 'db', '_syncJournalName', 'rall', 'console', 'TABS', '_syncOn', 'sdb',
      parts.join('\n') + '\nreturn {dec:_exemplesAuDossier, ids:_exIdsEtrangers, filtre:_exemplesFiltre};')(
      ls, win, db, () => 'journal-' + nom + '.jsonl', () => {}, { log() {} }, TABS, () => P.sync, () => { P.sdb++; });
    return Object.assign(P, api);
  };
  // Mode fichier : lecture du fichier partagé = décision, filtre, puis fusion additive (comme autoImportFromFile).
  const importe = async (P, fichier) => {
    if (!fichier) return;
    const imported = cp(fichier);
    await P.dec(P.ids(imported));
    P.filtre(imported);
    COLLS.forEach((c) => { const chez = {}; P.db[c].forEach((r) => { chez[r.id] = 1; }); (imported[c] || []).forEach((r) => { if (!chez[r.id]) P.db[c].push(r); }); });
  };
  const fichierDe = (P) => cp(P.db);
  const ex = (P) => COLLS.reduce((n, c) => n + P.db[c].filter((r) => r.notes === 'EXEMPLE').length, 0);
  const noms = (P) => COLLS.map((c) => P.db[c].map((r) => r.id).sort().join(',')).join('|');
  const reelles = [{ c: 'cp', id: 'k0aaaaaa1', prenom: 'Réel1' }, { c: 'v', id: 'k0aaaaaa2', prenom: 'Réel2' }, { c: 'a', id: 'k0aaaaaa3', prenom: 'Réel3' }];
  const echange = async (A, B, premier) => { // premier lit le fichier de l'autre, puis l'autre lit le sien (3 tours)
    for (let i = 0; i < 3; i++) { const [x, y] = premier === 'A' ? [A, B] : [B, A]; await importe(x, fichierDe(y)); await importe(y, fichierDe(x)); }
  };
  return (async () => {
    const r = {};
    // a) client établi (fiches anciennes, plus d'exemple, empreinte encore là) — le poste neuf lit d'abord (naturel)
    let P1 = poste('p1', { reelles, semis: 'k0aaaaab', dir: 'D/CRM-Pro-autosauve.json' }); P1.db.cp = P1.db.cp.filter((x) => x.notes !== 'EXEMPLE'); P1.db.v = P1.db.v.filter((x) => x.notes !== 'EXEMPLE'); P1.db.pa = [];
    let P2 = poste('p2', { semis: 'm5bbbbbb' });
    await echange(P1, P2, 'B'); r.aNat = { p1: ex(P1), p2: ex(P2), egal: noms(P1) === noms(P2), reel: P2.db.cp.length + P2.db.v.length + P2.db.a.length };
    // a) ordre inverse : le client établi lit d'abord le fichier du poste neuf
    P1 = poste('p1', { reelles, semis: 'k0aaaaab' }); P1.db.cp = P1.db.cp.filter((x) => x.notes !== 'EXEMPLE'); P1.db.v = []; P1.db.pa = [];
    P2 = poste('p2', { semis: 'm5bbbbbb' });
    await echange(P1, P2, 'A'); r.aInv = { p1: ex(P1), p2: ex(P2), egal: noms(P1) === noms(P2) };
    // b) deux postes neufs, semés deux jours différents (dates différentes), dans les deux ordres
    P1 = poste('p1', { semis: 'm1aaaaaa', jour: 1 }); P2 = poste('p2', { semis: 'm2bbbbbb', jour: 3 });
    await echange(P1, P2, 'B'); r.bNat = { p1: ex(P1), p2: ex(P2), egal: noms(P1) === noms(P2), garde: P1.db.cp.map((x) => x.id).join(',') };
    // E5 en mode fichier : P1 supprime ensuite « Luc », que P2 détient encore (le fichier n'a pas de suppressions) : il ne revient pas chez P1
    P1.db.cp = P1.db.cp.filter((x) => x.prenom !== 'Luc'); await echange(P1, P2, 'A'); r.e5 = { lucP1: P1.db.cp.filter((x) => x.prenom === 'Luc').length };
    P1 = poste('p1', { semis: 'm1aaaaaa', jour: 1 }); P2 = poste('p2', { semis: 'm2bbbbbb', jour: 3 });
    await echange(P1, P2, 'A'); r.bInv = { p1: ex(P1), p2: ex(P2), egal: noms(P1) === noms(P2), garde: P2.db.cp.map((x) => x.id).join(',') };
    // E3 : le nouveau venu avait modifié « Marie » : elle reste ; E5 : le premier avait supprimé « Luc » : il ne revient pas
    P1 = poste('p1', { semis: 'm1aaaaaa', jour: 1 }); P1.db.cp = P1.db.cp.filter((x) => x.prenom !== 'Luc');
    P2 = poste('p2', { semis: 'm2bbbbbb', jour: 3 }); P2.db.cp[1] = Object.assign({}, P2.db.cp[1], { notes: 'modifiée' });
    await echange(P1, P2, 'A'); r.e35 = { luc: P1.db.cp.concat(P2.db.cp).filter((x) => x.prenom === 'Luc').length, marie2: P2.db.cp.filter((x) => x.notes === 'modifiée').length, marie1: P1.db.cp.filter((x) => x.notes === 'modifiée').length };
    // Travail à deux : P1 indécis, ses exemples déjà au journal, reçoit les fiches plus anciennes d'un autre poste → sdb()
    P1 = poste('p1', { semis: 'm5bbbbbb', sync: true });
    const n1 = await P1.dec(['k0aaaaaa1', 'k0aaaaaa2']); r.jour = { n: n1, sdb: P1.sdb, ex: ex(P1), ecritDirect: P1.ls.getItem('crmpro-cp') !== null };
    // Activation automatique : le contenu du journal de l'autre poste est lu (fiches anciennes → je retire)
    const jr = ['{"ts":1,"dev":"x","op":"up","c":"cp","id":"k0aaaaaa1","d":{"prenom":"Réel1"}}', '{"ts":2,"dev":"x","op":"del","c":"cp","id":"zz"}', ''].join('\n');
    P2 = poste('p2', { semis: 'm5bbbbbb', journaux: { 'journal-x.jsonl': jr } });
    r.lu = { n: await P2.dec(true), ex: ex(P2) };
    // … et un journal d'un poste plus récent ne me fait rien perdre
    P2 = poste('p2', { semis: 'm1aaaaaa', journaux: { 'journal-x.jsonl': jr.replace('k0aaaaaa1', 'm9zzzzzz1') } });
    r.luRecent = { n: await P2.dec(true), ex: ex(P2) };
    return r;
  })().then((r) => {
    if (r.aNat.p1 || r.aNat.p2 || !r.aNat.egal || r.aNat.reel !== 3) { fail(L + 'a) des exemples restent chez le client établi ou le nouveau poste : ' + JSON.stringify(r.aNat) + ' — [DEMO-3]'); return; }
    if (r.aInv.p1 || r.aInv.p2 || !r.aInv.egal) { fail(L + 'a) ordre inverse : ' + JSON.stringify(r.aInv) + ' — [DEMO-3]'); return; }
    if (r.bNat.p1 !== 4 || r.bNat.p2 !== 4 || !r.bNat.egal || r.bNat.garde !== 'm1aaaaaaa,m1aaaaaab') { fail(L + 'b) chaque exemple n\'existe pas une seule fois (semis le plus ancien gardé) : ' + JSON.stringify(r.bNat) + ' — [DEMO-3]'); return; }
    if (r.e5.lucP1) { fail(L + 'un exemple supprimé revient par le fichier d\'un autre poste : ' + JSON.stringify(r.e5) + ' — [DEMO-3]'); return; }
    if (r.bInv.p1 !== 4 || r.bInv.p2 !== 4 || !r.bInv.egal || r.bInv.garde !== 'm1aaaaaaa,m1aaaaaab') { fail(L + 'b) ordre inverse : ' + JSON.stringify(r.bInv) + ' — [DEMO-3]'); return; }
    if (r.e35.luc || r.e35.marie2 !== 1 || r.e35.marie1 !== 1) { fail(L + 'exemple supprimé revenu ou exemple modifié perdu : ' + JSON.stringify(r.e35) + ' — [DEMO-3]'); return; }
    if (r.jour.n !== 4 || r.jour.sdb !== 1 || r.jour.ex || r.jour.ecritDirect) { fail(L + 'travail à deux : la suppression ne passe pas par sdb() (journal) : ' + JSON.stringify(r.jour) + ' — [DEMO-3]'); return; }
    if (r.lu.n !== 4 || r.lu.ex || r.luRecent.n !== 0 || r.luRecent.ex !== 4) { fail(L + 'le contenu des journaux n\'est pas lu ou mal départagé : ' + JSON.stringify([r.lu, r.luRecent]) + ' — [DEMO-3]'); return; }
    ok('Arrivée tardive du premier poste : a) aucun exemple chez le client établi ni chez le nouveau poste, b) le semis le plus ancien reste, une fois, des deux côtés — dans les deux ordres d\'arrivée ; exemple supprimé ne revient pas, exemple modifié gardé ; au journal, suppression par sdb() (essai exécuté, mode fichier et travail à deux)');
  }, (e) => fail(L + 'essai impossible : ' + e.message + ' — [DEMO-3]'));
})();

// ── 3o. La pastille 📩 amène à la fiche de la propriété ([DEM-1]) ──
// jumpToDemandes cherchait l'id « dem-group-<id> », que plus rien ne fabrique : le rendu de Demandes produit
// « dem-prop-<id> ». L'onglet s'ouvrait, sans jamais amener ni surligner la fiche (vu en 0.3.55 et 0.3.56).
// Contrôle : le préfixe d'id que jumpToDemandes passe à getElementById est bien un id fabriqué par renderDemandes,
// et une fiche repliée est dépliée AVANT le clic sur l'onglet (qui déclenche le rendu).
(() => {
  const L = 'Saut vers Demandes : ';
  const m = /function jumpToDemandes\s*\(vId\)\s*\{[\s\S]*?\n(?=function )/.exec(html);
  if (!m) { fail(L + 'fonction jumpToDemandes introuvable — [DEM-1]'); return; }
  const corps = m[0];
  const vise = /getElementById\(\s*'([\w-]+)'\s*\+\s*vId\s*\)/.exec(corps);
  if (!vise) { fail(L + 'jumpToDemandes ne cherche pas un élément d\'id « préfixe + vId » — [DEM-1]'); return; }
  const r = /function renderDemandes\s*\(\)\s*\{[\s\S]*?\n\}/.exec(html);
  if (!r) { fail(L + 'fonction renderDemandes introuvable — [DEM-1]'); return; }
  const fabrique = new RegExp('id="' + vise[1].replace(/[-]/g, '\\-') + '\'\\s*\\+\\s*v\\.id').test(r[0]);
  if (!fabrique) { fail(L + 'jumpToDemandes cherche l\'id « ' + vise[1] + '<id> » que renderDemandes ne fabrique pas (attendu : celui de ses fiches dem-prop) — [DEM-1]'); return; }
  const iDeplie = corps.indexOf('_demExpanded[vId]=true'), iClic = corps.indexOf('.click()');
  if (iDeplie < 0 || iClic < 0 || iDeplie > iClic) { fail(L + 'une fiche repliée n\'est pas dépliée avant l\'ouverture de l\'onglet — [DEM-1]'); return; }
  ok('Saut vers Demandes : jumpToDemandes vise l\'id « ' + vise[1] + '<id> » que renderDemandes fabrique, et déplie la fiche avant le rendu');
})();

// ── 3p. Le propriétaire d'un dossier partagé est un courtier, pas un poste ([COND-11]) ──
// Trois défauts vus en 0.3.56 (revue [SAFE-8]) : 1) partagé depuis l'autre poste du courtier (_ownerDev = ce poste-là),
// la suppression d'un collègue effaçait le dossier chez le propriétaire, et un dossier NEUF ou un changement de part
// publié par un autre poste du propriétaire n'arrivait pas chez le collègue ; 2) Ctrl+Z ou une restauration chez le
// collègue renvoyait chez le propriétaire l'ancienne valeur (500 000 au lieu de 475 000) ; 3) un collègue resté en
// 0.3.55 effaçait VI, CVAN, lastModified et vidait le statut chez le propriétaire à sa mise à jour.
// Essais exécutés : les vraies fonctions sont extraites du fichier (accolades équilibrées) et rejouées.
(() => {
  const L = 'Propriétaire = courtier : ';
  const fnB = (nom) => {
    let i = html.indexOf('function ' + nom + '(');
    if (i < 0) return null;
    if (html.substr(i - 6, 6) === 'async ') i -= 6;
    let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return html.slice(i, j + 1);
  };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf(';', i) + 1); };
  const BASE = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre',
    '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase', '_collabGraineRecus', '_collabRecusSet', '_collabBaseDepuis'];
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES='];
  const C5 = ['a', 'pa', 'v', 'ac', 'vc'];
  const monter = (noms) => {
    const morceaux = noms.map(fnB).concat(VARS.map(ligne));
    const manque = noms.filter((n, k) => !morceaux[k]);
    if (manque.length || morceaux.some((m) => !m)) return { manque: manque.join(', ') || 'constantes' };
    const code = morceaux.join('\n');
    return {
      poste: (dev, chans, alias, st) => {
        const db = { cp: [], vp: [], a: [], pa: [], v: [], ac: [], vc: [], archac: [], archvc: [], archpa: [], ca: [] };
        const ctx = { db, UNDO: [], UNDO_MAX: 10, TABS: ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca'] };
        const f = new Function('ctx', '_syncDeviceId', '_collabConfigured', '_collabAliasLire', '_collabStateFor', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName', 'toast', 'sdb', 'rall',
          'var db=ctx.db,UNDO=ctx.UNDO,UNDO_MAX=ctx.UNDO_MAX,TABS=ctx.TABS;\n' + code + '\nreturn {' + noms.map((n) => n + ':' + n).join(',') + ',db:function(){return db;},setDb:function(x){db=x;},UNDO:UNDO};');
        const P = f(ctx, () => dev, () => chans.map((id) => ({ id })), () => ({ map: alias || {}, vus: {} }), () => st, () => null, () => null, () => '', () => '', () => {}, () => {}, () => {});
        P.dev = dev; return P;
      },
    };
  };
  const clock = { v: 1000 };
  // chaîne de _collabPull : relais → sans repères → protection → application (→ _collabAnnulSuit si présent)
  const tirer = (P, ops, auteurs, meta) => {
    const att = []; let o = P._collabRelaisFiltre(ops, auteurs, att); o = P._collabSansReperes(o); o = P._collabFilterIncoming(o, P.db(), P.dev);
    P._syncApplyOps(P.db(), meta, o, null, clock); if (P._collabAnnulSuit) P._collabAnnulSuit(o, meta); return att.length;
  };
  // ── Essai 1 : propriétaire sur deux postes (adj.js de la revue, lignes 2, 4, 5, 7, 9, 10) ──
  const M1 = monter(BASE);
  if (M1.manque) { fail(L + 'fonctions introuvables : ' + M1.manque + ' — [COND-11]'); return; }
  let r1;
  try {
    const A = M1.poste('devA', ['chA']);
    A.db().v = [{ id: 'V1', prenom: 'Vendeur', adresse: '12 rue Réelle', prix: '500000', commTot: '5', commAutre: '2', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' }];
    const mA = { tomb: {}, fts: {} }; const opsA = A._syncDiffOps({}, A._collabView('chA'), 'devA', mA, clock, C5);
    const B = M1.poste('devB', ['chB'], { chA: 'chB' }); const mB = { tomb: {}, fts: {} };
    const att = tirer(B, opsA, opsA.map(() => 'devA'), mB);
    const l2 = B.db().v.length === 1 ? 'reçu' : 'attente:' + att;
    if (!B.db().v.length) B._syncApplyOps(B.db(), mB, B._collabFilterIncoming(opsA, B.db(), 'devB'), null, clock);
    const sh = JSON.parse(JSON.stringify(A._collabView('chA'))); A.db().v[0]._collab.pct = 5; A.db().v[0].prix = '480000';
    const opsP = A._syncDiffOps(sh, A._collabView('chA'), 'devA', mA, clock, C5); tirer(B, opsP, opsP.map(() => 'devA'), mB);
    const l4 = B.db().v[0]._collabPct + '/' + B.db().v[0].prix;
    const sh2 = JSON.parse(JSON.stringify(A._collabView('chA'))); delete A.db().v[0]._collab;
    const opsD = A._syncDiffOps(sh2, A._collabView('chA'), 'devA', mA, clock, C5); tirer(B, opsD, opsD.map(() => 'devA'), mB);
    const l5 = B.db().v.length ? 'gardé' : 'retiré';
    // B supprime sa copie
    const B3 = M1.poste('devB', ['chB'], { chA: 'chB' }); B3.db().v = [Object.assign({}, opsA[0].d, { id: 'V1' })];
    const shB = B3._collabView('chB'); B3.db().v = []; const opsB = B3._syncDiffOps(shB, B3._collabView('chB'), 'devB', { tomb: {}, fts: {} }, clock, C5);
    const A3 = M1.poste('devA', ['chA']); A3.db().v = [{ id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' }];
    tirer(A3, opsB.slice(), opsB.map(() => 'devB'), { tomb: {}, fts: {} });
    const A2 = M1.poste('devA2', ['chA']); A2.db().v = [{ id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
    tirer(A2, opsB.slice(), opsB.map(() => 'devB'), { tomb: {}, fts: {} });
    const A5 = M1.poste('devA', ['chA']); A5.db().v = [{ id: 'V1', prenom: 'Vendeur', prix: '500000', commTot: '5', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' }];
    tirer(A5, [{ ts: clock.v + 50, dev: 'devB', op: 'up', c: 'v', id: 'V1', d: { prix: '1', _collab: { ch: 'chX', pct: 95 }, _ownerDev: 'devB', _collabPct: 95, _collabCh: 'chX', commTot: '0' } }], ['devB'], { tomb: {}, fts: {} });
    const v5 = A5.db().v[0];
    // R3 : relais d'un troisième courtier C (copie reçue, il republie le nom du propriétaire) : ni part ni existence
    const C = M1.poste('devC', ['chC'], { chA: 'chC' }); C.db().v = [Object.assign({}, opsA[0].d, { id: 'V1', _collabPct: 20 })];
    const B4 = M1.poste('devB', ['chB'], { chA: 'chB' }); B4.db().v = [Object.assign({}, opsA[0].d, { id: 'V1', _collabPct: 20 })];
    const shC = C._collabView('chC'); C.db().v[0]._collabPct = 99; C.db().v[0].notes = 'note de C';
    const opsC = C._syncDiffOps(shC, C._collabView('chC'), 'devC', { tomb: {}, fts: {} }, clock, C5);
    tirer(B4, opsC.slice(), opsC.map(() => 'devC'), { tomb: {}, fts: {} });
    const shC2 = C._collabView('chC'); C.db().v = []; const opsC2 = C._syncDiffOps(shC2, C._collabView('chC'), 'devC', { tomb: {}, fts: {} }, clock, C5);
    tirer(B4, opsC2.slice(), opsC2.map(() => 'devC'), { tomb: {}, fts: {} });
    const b4 = B4.db().v[0];
    r1 = { l2, l4, l5, l7: A3.db().v.length, l9: A2.db().v.length,
      l10: v5 ? JSON.stringify({ collab: v5._collab, own: v5._ownerDev, comm: v5.commTot, pct: v5._collabPct, ch: v5._collabCh, prix: v5.prix }) : 'supprimée',
      r3: b4 ? JSON.stringify({ pct: b4._collabPct, own: b4._ownerDev, notes: b4.notes }) : 'supprimée' };
  } catch (e) { fail(L + 'essai 1 impossible : ' + e.message + ' — [COND-11]'); return; }
  const l10ok = r1.l10 === JSON.stringify({ collab: { ch: 'chA', pct: 20 }, own: 'devA2', comm: '5', prix: '1' });
  if (r1.l2 !== 'reçu' || r1.l4 !== '5/480000' || r1.l5 !== 'retiré') { fail(L + 'un autre poste du propriétaire n\'est pas reconnu par le collègue (dossier neuf, part, retrait) : ' + JSON.stringify(r1) + ' — [COND-11]'); return; }
  if (r1.l7 !== 1 || r1.l9 !== 1 || !l10ok) { fail(L + 'sur un poste du propriétaire, un collègue supprime le dossier ou touche _collab / _ownerDev / la part / les commissions : ' + JSON.stringify(r1) + ' — [COND-11]'); return; }
  if (r1.r3 !== JSON.stringify({ pct: 20, own: 'devA', notes: 'note de C' })) { fail(L + 'le relais d\'un troisième courtier change la part ou l\'existence : ' + r1.r3 + ' — [COND-11]'); return; }
  // ── Essai 2 : Ctrl+Z et restauration chez le collègue (c2.js de la revue, par le vrai undo() et la vraie restauration) ──
  const pull = fnB('_collabPull') || '';
  const iAp = pull.indexOf('_syncApplyOps(db,st.meta,filtered'), iSu = pull.indexOf('_collabAnnulSuit(filtered,st.meta'); // [UNDO-2] l'appel peut porter le relevé d'avant
  if (iAp < 0 || iSu < 0 || iSu < iAp || iSu > pull.indexOf('st.shadow=_collabView(ch.id)', iAp)) { fail(L + '_collabPull ne porte plus ce que le propriétaire publie dans les instantanés d\'annulation (Ctrl+Z renverrait ses anciennes valeurs) — [COND-11]'); return; }
  const rest = fnB('_applyRestorePayload') || '';
  const iRr = rest.indexOf('_collabRecusRestaures(UNDO[UNDO.length-1])'), iPu = rest.indexOf('pushUndo('), iSd = rest.indexOf('sdb();');
  if (iRr < 0 || iPu < 0 || iRr < iPu || iRr > iSd) { fail(L + 'la restauration remet de nouveau les copies reçues de la sauvegarde avant sdb() (leurs vieilles valeurs repartiraient) — [COND-11]'); return; }
  const M2 = monter(BASE.concat(['pushUndo', 'undo', '_collabAnnulSuit', '_collabRecusRestaures']));
  if (M2.manque) { fail(L + 'fonctions introuvables : ' + M2.manque + ' — [COND-11]'); return; }
  let r2;
  try {
    const sc = (mode) => {
      const A = M2.poste('devA', ['chA']); A.db().v = [{ id: 'V1', prenom: 'Vend', prix: '500000', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
      const mA = { tomb: {}, fts: {} }; let shA = A._collabView('chA'); const o1 = A._syncDiffOps({}, shA, 'devA', mA, clock, C5);
      const mB = { tomb: {}, fts: {} }; const B = M2.poste('devB', ['chB'], { chA: 'chB' }, { meta: mB }); tirer(B, o1, o1.map(() => 'devA'), mB);
      B.db().ca = [{ id: 'K1', prenom: 'Contact' }];
      let shB = B._collabView('chB'); B._collabGraineRecus(shB, B._collabView('chB'), B._collabRecusSet(), null);
      const sauvegarde = JSON.parse(JSON.stringify(B.db()));
      if (mode === 'propre') { B.pushUndo('Modification'); B.db().v[0].prix = '460000'; const oB = B._syncDiffOps(shB, B._collabView('chB'), 'devB', mB, clock, C5); shB = B._collabView('chB'); tirer(A, oB, oB.map(() => 'devB'), mA); shA = A._collabView('chA'); }
      else { B.pushUndo('Suppression'); B.db().ca = []; }
      A.db().v[0].prix = mode === 'propre' ? A.db().v[0].prix : '475000';
      const o2 = A._syncDiffOps(shA, A._collabView('chA'), 'devA', mA, clock, C5); shA = A._collabView('chA');
      tirer(B, o2, o2.map(() => 'devA'), mB); shB = B._collabView('chB');
      if (mode === 'restau') { B.pushUndo('Import JSON'); Object.keys(sauvegarde).forEach((k) => { B.db()[k] = JSON.parse(JSON.stringify(sauvegarde[k])); }); B._collabRecusRestaures(B.UNDO[B.UNDO.length - 1]); }
      else B.undo();
      const o3 = B._syncDiffOps(shB, B._collabView('chB'), 'devB', mB, clock, C5); tirer(A, o3, o3.map(() => 'devB'), mA);
      return mode + ':' + B.db().v[0].prix + '/' + A.db().v[0].prix + '/' + o3.length + (mode === 'z' ? '/' + B.db().ca.length : '');
    };
    r2 = [sc('z'), sc('restau'), sc('propre')].join(' ');
  } catch (e) { fail(L + 'essai 2 impossible : ' + e.message + ' — [COND-11]'); return; }
  if (r2 !== 'z:475000/475000/0/1 restau:475000/475000/0 propre:500000/500000/1') { fail(L + 'Ctrl+Z ou la restauration chez le collègue renvoie ce qu\'il n\'a pas tapé (attendu : copie et propriétaire à 475 000, rien d\'émis ; son propre geste annulé repart) : ' + r2 + ' — [COND-11]'); return; }
  // ── Essai 3 : collègue resté en 0.3.55 puis mis à jour (c3.js de la revue) ; collègue 0.3.56 qui décoche vraiment ──
  let r3;
  try {
    const A = M1.poste('devA', ['chA']);
    A.db().v = [{ id: 'V1', prenom: 'Vend', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
    A.db().pa = [{ id: 'P1', propertyId: 'V1', prenom: 'Ach', statutPa: 'CP', viFait: true, cvanRemis: true, courtierId: '', inspection: '2027-01-10', notes: 'n', lastModified: '2026-12-04', _collab: { ch: 'chA', pct: 0, auto: true }, _ownerDev: 'devA' }];
    const mA = { tomb: {}, fts: {} }; const opsA = A._syncDiffOps({}, A._collabView('chA'), 'devA', mA, clock, C5);
    const B = M1.poste('devB', ['chB'], { chA: 'chB' }); const mB = { tomb: {}, fts: {} };
    B._syncApplyOps(B.db(), mB, B._collabFilterIncoming(opsA, B.db(), 'devB'), null, clock);
    const p = B.db().pa.find((x) => x.id === 'P1');
    const entry = { prenom: p.prenom, nom: '', statutPa: '', telephone: '', courriel: '', courtierId: p.courtierId, notes: 'n — note de B', mls: false, declVend: false, inspection: p.inspection, financement: '', r21: '', r22: '', assurImm: '', fosseSept: '', testEau: '', notaire: '', ged: false };
    ['propertyId', 'adresse', 'montant', 'commission', 'linkId', 'noCentris', '_collab', '_ownerDev', '_collabCh', '_collabPct', '_collabMontant', 'alerte', 'cca', 'loi25', 'consSec', 'canafe', 'prequal', 'prequalMnt', 'typeBat', 'prixMin', 'prixMax', 'secteur', 'prequal2', 'paEcheance', 'interets', 'notaireId'].forEach((k) => { if (p[k] !== undefined && entry[k] === undefined) entry[k] = p[k]; });
    entry.id = 'P1'; B.db().pa = [entry];
    const shB = {}; B._collabGraineRecus(shB, B._collabView('chB'), B._collabRecusSet(), B._collabBaseDepuis('chB', opsA));
    const opsB = B._syncDiffOps(shB, B._collabView('chB'), 'devB', mB, clock, C5);
    tirer(A, opsB, opsB.map(() => 'devB'), mA);
    const pa = A.db().pa[0];
    const vieux = JSON.stringify({ s: pa.statutPa, vi: pa.viFait, cv: pa.cvanRemis, lm: pa.lastModified, n: pa.notes });
    // collègue 0.3.56 : sa copie à jour ; il décoche VI et CVAN (le formulaire écrit false) et passe le statut à « Acceptée »
    const B2 = M1.poste('devB', ['chB'], { chA: 'chB' }); const mB2 = { tomb: {}, fts: {} };
    const A2 = M1.poste('devA', ['chA']); A2.db().v = JSON.parse(JSON.stringify(A.db().v)); A2.db().pa = [{ id: 'P1', propertyId: 'V1', prenom: 'Ach', statutPa: 'CP', viFait: true, cvanRemis: true, courtierId: '', notes: 'n', lastModified: '2026-12-04', _collab: { ch: 'chA', pct: 0, auto: true }, _ownerDev: 'devA' }];
    const mA2 = { tomb: {}, fts: {} }; const o1 = A2._syncDiffOps({}, A2._collabView('chA'), 'devA', mA2, clock, C5);
    tirer(B2, o1, o1.map(() => 'devA'), mB2);
    const shB2 = B2._collabView('chB'); const q = B2.db().pa.find((x) => x.id === 'P1'); q.viFait = false; q.cvanRemis = false; q.statutPa = 'Acceptée'; delete q.lastModified;
    const oB2 = B2._syncDiffOps(shB2, B2._collabView('chB'), 'devB', mB2, clock, C5); tirer(A2, oB2, oB2.map(() => 'devB'), mA2);
    const pa2 = A2.db().pa[0];
    r3 = { vieux, neuf: JSON.stringify({ s: pa2.statutPa, vi: pa2.viFait, cv: pa2.cvanRemis, lm: pa2.lastModified }) };
  } catch (e) { fail(L + 'essai 3 impossible : ' + e.message + ' — [COND-11]'); return; }
  if (r3.vieux !== JSON.stringify({ s: 'CP', vi: true, cv: true, lm: '2026-12-04', n: 'n — note de B' })) { fail(L + 'un collègue resté en 0.3.55 efface VI / CVAN / lastModified ou vide le statut chez le propriétaire : ' + r3.vieux + ' — [COND-11]'); return; }
  if (r3.neuf !== JSON.stringify({ s: 'Acceptée', vi: false, cv: false, lm: '2026-12-04' })) { fail(L + 'un collègue 0.3.56 ne peut plus vraiment décocher VI / CVAN ou changer le statut : ' + r3.neuf + ' — [COND-11]'); return; }
  ok('Propriétaire = courtier : dossier partagé depuis l\'autre poste protégé de la suppression et des champs du propriétaire, reconnu chez le collègue (neuf, part, retrait), relais d\'un tiers sans effet ; Ctrl+Z et restauration du collègue ne renvoient rien qu\'il n\'a pas tapé ; collègue 0.3.55 sans effet sur VI / CVAN / statut, collègue 0.3.56 décoche toujours (3 essais exécutés)');
})();

// ── 3q. Propriétaire = courtier, suite ([COND-12]) ──
// Trois défauts vus en 0.3.56 (vérification de [COND-11]) : 1) RETIRER LE PARTAGE avec le canal connecté sur les deux
// postes du courtier supprimait le dossier (et sa promesse) sur l'autre poste, puis partout par le travail à deux ;
// 2) quand le canal arrivait avant le travail à deux, la fiche partagée depuis l'autre poste devenait une copie « reçue »
// de mon propre dossier (puis hybride, non signée : ma part changée était ignorée chez le collègue) ; 3) sur un poste
// du courtier, un dossier partagé depuis son autre poste était traité comme reçu d'un collègue (menu, apparence, refus
// de conclure, tableau de bord à 0 $). Essais exécutés : vraies fonctions extraites (accolades équilibrées), rejouées.
(() => {
  const L = 'Propriétaire = courtier, suite : ';
  const fnB = (nom) => {
    let i = html.indexOf('function ' + nom + '(');
    if (i < 0) return null;
    if (html.substr(i - 6, 6) === 'async ') i -= 6;
    let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return html.slice(i, j + 1);
  };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf(';', i) + 1); };
  const NOMS = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre',
    '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase', '_collabGraineRecus', '_collabRecusSet', '_collabSigne',
    '_collabOmbreMienne', '_collabReperesRecusOte', '_collabNormPromesses'];
  const FACULT = ['_collabMesPostes', '_collabHybridesRepare']; // absentes avant [COND-12] : l'essai doit alors échouer sur le comportement
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES='];
  const C5 = ['a', 'pa', 'v', 'ac', 'vc'];
  const morceaux = NOMS.map(fnB), vars = VARS.map(ligne);
  const manque = NOMS.filter((n, k) => !morceaux[k]);
  if (manque.length || vars.some((m) => !m)) { fail(L + 'fonctions introuvables : ' + (manque.join(', ') || 'constantes') + ' — [COND-12]'); return; }
  const fac = FACULT.filter((n) => fnB(n));
  const code = morceaux.concat(fac.map(fnB), vars).join('\n');
  const noms = NOMS.concat(fac);
  const clock = { v: 1000 };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const poste = (dev, chans, alias, mesPostes) => {
    const db = { cp: [], vp: [], a: [], pa: [], v: [], ac: [], vc: [], archac: [], archvc: [], archpa: [], ca: [] };
    const cur = {}; (mesPostes || []).forEach((d) => { cur['journal-' + d + '.jsonl'] = { c: 0, h: null }; });
    const f = new Function('db', '_syncDeviceId', '_collabConfigured', '_collabAliasLire', '_syncCursors', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName',
      code + '\nreturn {' + noms.map((n) => n + ':' + n).join(',') + '};');
    const P = f(db, () => dev, () => chans.map((id) => ({ id })), () => ({ map: alias || {}, vus: {} }), cur, () => null, () => null, () => '', () => '');
    Object.assign(P, { dev, ch: chans[0], db, cur, shadow: {}, meta: { tomb: {}, fts: {} }, pmeta: { tomb: {}, fts: {} }, envoye: {} });
    return P;
  };
  // _collabOnChange (le sdb() qui suit une normalisation est la même émission)
  const emettre = (P) => {
    P._collabNormPromesses();
    const cur = P._collabView(P.ch);
    P._collabGraineRecus(P.shadow, cur, P._collabRecusSet(), null); P._collabOmbreMienne(P.shadow);
    const ops = P._syncDiffOps(P.shadow, cur, P.dev, P.meta, clock, C5); P._collabSigne(ops, P.shadow, cur);
    P.shadow = cur; return clone(ops);
  };
  // _collabPull : relais → sans repères → protection → application
  const tirer = (P, ops, auteur) => {
    P._collabNormPromesses();
    let o = P._collabRelaisFiltre(clone(ops), ops.map(() => auteur), []); o = P._collabSansReperes(o); o = P._collabFilterIncoming(o, P.db, P.dev);
    if (o.length) { P._syncApplyOps(P.db, P.meta, o, null, clock); P.shadow = P._collabView(P.ch); }
  };
  // travail à deux : le vrai moteur (diff de ce qui a changé depuis le dernier envoi, application champ par champ)
  const aDeux = (de, vers) => {
    const cur = clone(de.db), ops = de._syncDiffOps(de.envoye, cur, de.dev, de.pmeta, clock, C5); de.envoye = cur;
    vers._syncApplyOps(vers.db, vers.pmeta, ops, null, clock);
  };
  const tri = (o) => JSON.stringify(Object.keys(o || {}).sort().reduce((a, k) => { a[k] = o[k]; return a; }, {}));
  const V = (P, id) => P.db.v.find((r) => r.id === (id || 'V1'));
  const PA = (P) => P.db.pa.find((r) => r.id === 'P1');
  const fiche = (owner) => ({ id: 'V1', prenom: 'Vendeur', adresse: '12 rue Essai', prix: '500000', commTot: '5', commAutre: '2', _collab: { ch: 'chA', pct: 20 }, _ownerDev: owner });
  const promesse = () => ({ id: 'P1', propertyId: 'V1', prenom: 'Acheteur', statutPa: 'CP', montant: '480000', commission: '2' });

  // ── Essai 1 : retirer le partage (8 combinaisons) — la fiche et sa promesse restent chez le propriétaire, partent chez B
  const r1 = [];
  try {
    ['devA', 'devA2'].forEach((par) => ['devA', 'devA2'].forEach((ret) => ['travail-avant', 'canal-avant'].forEach((ordre) => {
      const A = poste('devA', ['chA'], null, ['devA2']), A2 = poste('devA2', ['chA'], null, ['devA']), B = poste('devB', ['chB'], { chA: 'chB' });
      A.db.v = [fiche(par)]; A.db.pa = [promesse()]; A2.db.v = [fiche(par)]; A2.db.pa = [promesse()];
      const P = { devA: A, devA2: A2 };
      const o1 = emettre(A), o2 = emettre(A2); aDeux(A, A2); aDeux(A2, A);
      tirer(B, o1, 'devA'); tirer(B, o2, 'devA2'); tirer(A, o2, 'devA2'); tirer(A2, o1, 'devA');
      emettre(A); emettre(A2); emettre(B);
      const R = P[ret], X = ret === 'devA' ? A2 : A;
      delete V(R)._collab; const od = emettre(R);
      if (ordre === 'travail-avant') { aDeux(R, X); const ox = emettre(X); tirer(X, od, R.dev); tirer(R, ox, X.dev); tirer(B, ox, X.dev); }
      else { tirer(X, od, R.dev); aDeux(R, X); const ox = emettre(X); tirer(R, ox, X.dev); tirer(B, ox, X.dev); }
      tirer(B, od, R.dev); aDeux(X, R); emettre(A); emettre(A2);
      const bon = (Q) => !!(V(Q) && PA(Q) && V(Q).commTot === '5' && V(Q).commAutre === '2' && V(Q)._ownerDev === par && PA(Q).commission === '2' && !Q._collabRecu(V(Q)) && !Q._collabRecu(PA(Q)));
      if (!bon(A) || !bon(A2) || V(B) || PA(B)) r1.push('partagé par ' + par.slice(3) + ', retiré par ' + ret.slice(3) + ', ' + ordre + ' : ' + [['A', A], ['A2', A2]].map((x) => x[0] + (V(x[1]) ? (bon(x[1]) ? ' intacte' : ' ABÎMÉE ' + JSON.stringify({ _ownerDev: V(x[1])._ownerDev, commTot: V(x[1]).commTot, recue: x[1]._collabRecu(V(x[1])), promesse: !!PA(x[1]) })) : ' SUPPRIMÉE')).join(', ') + (V(B) || PA(B) ? ', B ENCORE LÀ' : ''));
    })));
  } catch (e) { r1.push('erreur ' + e.message); }
  if (r1.length) fail(L + 'retirer le partage, canal sur les deux postes : ' + r1.length + ' combinaison(s) sur 8 fausses (' + r1.join(' ; ') + ') — [COND-12]');
  else ok(L + 'retirer le partage (8 combinaisons : partagé par A ou A2, retiré par A ou A2, canal lu avant ou après le travail à deux) — la fiche et sa promesse restent sur les deux postes du propriétaire, intactes, et partent chez le collègue');

  // ── Essai 2 : canal lu avant le travail à deux — a) fiche existante, b) fiche neuve (poste connu, puis poste inconnu)
  const r2 = [];
  try {
    const PROP = ['_collabCh', '_collabPct', '_collabMontant'];
    const scen = (cas, connu) => {
      const A = poste('devA', ['chA'], null, connu ? ['devA2'] : []), A2 = poste('devA2', ['chA'], null, ['devA']), B = poste('devB', ['chB'], { chA: 'chB' });
      const nue = { id: 'V1', prenom: 'Vendeur', adresse: '12 rue Essai', prix: '500000', commTot: '5', commAutre: '2' };
      if (cas === 'a') A.db.v = [clone(nue)];
      A2.db.v = [Object.assign(clone(nue), { _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' })];
      const o2 = emettre(A2); tirer(B, o2, 'devA2');
      tirer(A, o2, 'devA2');
      const apresCanal = V(A);
      const tag = cas + (connu ? '' : ' (poste inconnu)');
      if (cas === 'a' && (PROP.concat('_ownerDev').some((k) => k in apresCanal) || apresCanal.commTot !== '5' || A._collabRecu(apresCanal))) r2.push(tag + ' : après le canal ' + JSON.stringify(apresCanal));
      if (cas === 'b' && connu && apresCanal) r2.push(tag + ' : copie créée par le canal ' + JSON.stringify(apresCanal));
      aDeux(A2, A); A.cur['journal-devA2.jsonl'] = { c: 0, h: null }; emettre(A); // le travail à deux arrive : A2 est connu tirer(A, [], 'devA2'); emettre(A);
      if (A.db.v.length !== 1) r2.push(tag + ' : ' + A.db.v.length + ' exemplaires');
      if (tri(V(A)) !== tri(V(A2))) r2.push(tag + ' : A ' + JSON.stringify(V(A)) + ' ≠ A2 ' + JSON.stringify(V(A2)));
      tirer(B, emettre(A), 'devA');
      V(A)._collab.pct = 5; aDeux(A, A2); const oa = emettre(A); emettre(A2); tirer(B, oa, 'devA');
      const p1 = V(B) && V(B)._collabPct;
      V(A2)._collab.pct = 7; aDeux(A2, A); const ob = emettre(A2); emettre(A); tirer(B, ob, 'devA2');
      const p2 = V(B) && V(B)._collabPct;
      if (p1 !== 5 || p2 !== 7) r2.push(tag + ' : part chez B ' + p1 + ' puis ' + p2 + ' (attendu 5 puis 7)');
    };
    scen('a', true); scen('b', true); scen('b', false);
  } catch (e) { r2.push('erreur ' + e.message); }
  if (r2.length) fail(L + 'canal lu avant le travail à deux : ' + r2.join(' ; ') + ' — [COND-12]');
  else ok(L + 'canal lu avant le travail à deux — ma fiche (existante ou neuve) ne devient jamais une copie reçue ni hybride, existe une fois, identique sur mes deux postes, et la part changée depuis l\'un ou l\'autre arrive chez le collègue (poste inconnu : hybride réparée)');

  // ── Essai 3 : « reçu » ne dépend plus du poste (tableau de bord au niveau des fonctions ; menu, apparence, conclusion au niveau du code)
  const r3 = [];
  try {
    const dash = ['_collabRecu', '_dashCommVend', '_dashCommAch'].map(fnB);
    if (dash.some((m) => !m)) r3.push('fonctions du tableau de bord introuvables');
    else {
      const mk = (dev) => new Function('_syncDeviceId', dash.join('\n') + '\nreturn {v:_dashCommVend,a:_dashCommAch};')(() => dev);
      const surA = mk('devA'), surB2 = mk('devB2');
      const mienV = { id: 'V1', montant: '500000', commTot: '5', commAutre: '2', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' };
      const mienA = { id: 'P1', montant: '400000', commission: '2', _collab: { ch: 'chA', pct: 25 }, _ownerDev: 'devA2' };
      const retire = { id: 'V2', montant: '500000', commTot: '5', commAutre: '2', _ownerDev: 'devA2' };
      const recuV = { id: 'V1', montant: '500000', _collabCh: 'chA', _collabPct: 20, _collabMontant: 3000, _ownerDev: 'devA2' };
      const recuA = { id: 'P1', montant: '400000', _collabCh: 'chA', _collabPct: 25, _collabMontant: 2000, _ownerDev: 'devA' };
      const vals = { 'mien (A2) vu sur A': [surA.v(mienV), 12000], 'promesse à moi (A2) vue sur A': [surA.a(mienA), 6000], 'partage retiré, vu sur A': [surA.v(retire), 15000],
        'reçu chez B2': [surB2.v(recuV), 3000], 'conclu reçu chez B2': [surB2.a(recuA), 2000], 'reçu chez A (copie d\'un collègue)': [surA.v(Object.assign({}, recuV, { _ownerDev: 'devB' })), 3000] };
      Object.keys(vals).forEach((k) => { if (Math.round(vals[k][0]) !== vals[k][1]) r3.push(k + ' = ' + vals[k][0] + ' $ (attendu ' + vals[k][1] + ')'); });
    }
    const reste = (html.match(/_ownerDev&&rec\._ownerDev!==_syncDeviceId\(\)/g) || []).length;
    if (reste) r3.push(reste + ' test(s) « _ownerDev ≠ ce poste » encore dans l\'interface');
    ['var isReceived=_collabRecu(rec);', 'if(_collabRecu(rec))clsArr.push("collab-in");', 'if(_collabRecu(rec)){toast(\'⚠ Ce dossier appartient à ton/ta collègue'].forEach((s) => { if (html.indexOf(s) < 0) r3.push('absent : ' + s.slice(0, 50)); });
  } catch (e) { r3.push('erreur ' + e.message); }
  if (r3.length) fail(L + 'interface : ' + r3.join(' ; ') + ' — [COND-12]');
  else ok(L + 'un dossier partagé par moi ou mon adjointe est le mien sur tous mes postes (tableau de bord = ma rétribution moins la part ; menu, apparence et conclusion testent _collabRecu) ; la copie reçue reste reçue chez le collègue et son adjointe');
})();

// ── 3r. Ctrl+Z ne défait que MES gestes ([UNDO-1]) ──
// undo() remettait tout db tel qu'à l'instantané du geste : ce qui était arrivé d'un collègue (sa note sur mon dossier)
// ou de mon autre poste en travail à deux (un prix changé, une fiche créée, une fiche supprimée) entre mon geste et mon
// Ctrl+Z était défait chez moi, puis repartait comme une modification de ma part et disparaissait aussi chez l'autre.
// Essais exécutés avec les vraies pushUndo() / undo() extraites ; le tirage du travail à deux suit _syncPull (l'appel à
// _collabAnnulSuit n'est fait que si _syncPull le fait).
(() => {
  const L = 'Ctrl+Z ne défait que mes gestes : ';
  const fnB = (nom) => {
    let i = html.indexOf('function ' + nom + '(');
    if (i < 0) return null;
    if (html.substr(i - 6, 6) === 'async ') i -= 6;
    let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return html.slice(i, j + 1);
  };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf(';', i) + 1); };
  const NOMS = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre',
    '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase', '_collabGraineRecus', '_collabRecusSet', '_collabSigne',
    '_collabOmbreMienne', '_collabAnnulSuit', 'pushUndo', 'undo'];
  if (html.indexOf('function _annulAvant(') >= 0) NOMS.push('_annulAvant'); // [UNDO-2]
  NOMS.push('_syncCompactOps'); // [UNDO-2] U5 : compaction de l'autre poste
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES=', 'var TABS ='];
  const C5 = ['a', 'pa', 'v', 'ac', 'vc'];
  const morceaux = NOMS.map(fnB), vars = VARS.map(ligne), pull = fnB('_syncPull');
  const manque = NOMS.filter((n, k) => !morceaux[k]);
  if (manque.length || vars.some((m) => !m) || !pull) { fail(L + 'fonctions introuvables : ' + (manque.join(', ') || 'constantes ou _syncPull') + ' — [UNDO-1]'); return; }
  const pullSuit = /_collabAnnulSuit\(allOps,_syncMeta,SYNC_COLLS(,_av)?\)/.test(pull);
  // [UNDO-2] _syncPull et _collabPull relèvent l'état d'avant (_annulAvant) AVANT d'appliquer et le passent : les
  // tirages simulés font de même quand le code le fait
  const pullAvant = /_av=_annulAvant\(allOps,_syncMeta,SYNC_COLLS\);[\s\S]{0,300}_syncApplyOps\(db,_syncMeta,allOps[\s\S]{0,300}_collabAnnulSuit\(allOps,_syncMeta,SYNC_COLLS,_av\)/.test(pull);
  const cpull = fnB('_collabPull') || '';
  const canalAvant = /_av=_annulAvant\(filtered,st\.meta\);[\s\S]{0,300}_syncApplyOps\(db,st\.meta,filtered[\s\S]{0,300}_collabAnnulSuit\(filtered,st\.meta,undefined,_av\)/.test(cpull);
  const code = morceaux.concat(vars).join('\n') + '\nvar UNDO=[],UNDO_MAX=10;';
  const clock = { v: 1000 };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const poste = (dev, chans, alias) => {
    const db = { demandes: [], templates: [], courtiers: [], refs: [], notaires: [], taches: [], financiers: [], refsh: [], collabChannels: [] };
    const P = { dev, ch: chans[0], shadow: {}, meta: { tomb: {}, fts: {} }, pmeta: { tomb: {}, fts: {} }, envoye: null, canal: [] };
    const f = new Function('ctx', '_syncDeviceId', '_collabConfigured', '_collabAliasLire', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName', 'toast', 'sdb', 'rall',
      'var db=ctx.db;\n' + code + '\nTABS.forEach(function(t){db[t]=db[t]||[];});\nreturn {' + NOMS.map((n) => n + ':' + n).join(',') + ',SYNC_COLLS:SYNC_COLLS,db:function(){return db;}};');
    Object.assign(P, f({ db }, () => dev, () => chans.map((id) => ({ id })), () => ({ map: alias || {}, vus: {} }), () => null, () => null, () => '', () => '', () => {}, () => { P.canal.push(emettre(P)); }, () => {}));
    return P;
  };
  const emettre = (P) => {
    const cur = P._collabView(P.ch);
    P._collabGraineRecus(P.shadow, cur, P._collabRecusSet(), null); P._collabOmbreMienne(P.shadow);
    const ops = P._syncDiffOps(P.shadow, cur, P.dev, P.meta, clock, C5); P._collabSigne(ops, P.shadow, cur);
    P.shadow = cur; return clone(ops);
  };
  const tirer = (P, ops, auteur) => {
    let o = P._collabRelaisFiltre(clone(ops), ops.map(() => auteur), []); o = P._collabSansReperes(o); o = P._collabFilterIncoming(o, P.db(), P.dev);
    if (o.length) { const cs = P.SYNC_COLLS.filter((c) => C5.indexOf(c) >= 0); const av = canalAvant ? P._annulAvant(o, P.meta, cs) : undefined;
      P._syncApplyOps(P.db(), P.meta, o, null, clock); P._collabAnnulSuit(o, P.meta, cs, av); P.shadow = P._collabView(P.ch); }
  };
  // travail à deux : diff de ce qui a changé depuis le dernier envoi ; chez l'autre, application puis ce que fait _syncPull
  const envoi = (de) => { const cur = {}; de.SYNC_COLLS.forEach((c) => { cur[c] = clone(de.db()[c] || []); }); const ops = de._syncDiffOps(de.envoye || {}, cur, de.dev, de.pmeta, clock, de.SYNC_COLLS); de.envoye = cur; return ops; };
  const recoit = (vers, ops) => {
    const av = pullAvant ? vers._annulAvant(ops, vers.pmeta, vers.SYNC_COLLS) : undefined;
    vers._syncApplyOps(vers.db(), vers.pmeta, clone(ops), [], clock); if (pullSuit) vers._collabAnnulSuit(ops, vers.pmeta, vers.SYNC_COLLS, av);
    const cur = {}; vers.SYNC_COLLS.forEach((c) => { cur[c] = clone(vers.db()[c] || []); }); vers.envoye = cur; // _syncShadow=_syncSnapshotDb()
  };
  const aDeux = (de, vers) => recoit(vers, envoi(de));
  const R = (P, c, id) => (P.db()[c] || []).find((r) => r.id === id);

  // ── Essai 1 (Z1) : le propriétaire fait un geste, la note du collègue arrive, il fait Ctrl+Z
  let r1 = '';
  try {
    const A = poste('devA', ['chA']), B = poste('devB', ['chB'], { chA: 'chB' });
    A.db().v = [{ id: 'V1', prenom: 'Vendeur', prix: '500000', notes: 'n', commTot: '5', commAutre: '2', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
    tirer(B, emettre(A), 'devA'); emettre(B);
    A.pushUndo('geste de A'); A.db().demandes.push({ id: 'D1' }); A.canal.push(emettre(A));
    R(B, 'v', 'V1').notes = 'n + note du collègue'; tirer(A, emettre(B), 'devB');
    A.canal = []; A.undo(); const out = (A.canal[0] || []).filter((o) => o.id === 'V1'); tirer(B, out, 'devA');
    r1 = [R(A, 'v', 'V1').notes, R(B, 'v', 'V1').notes, out.length, A.db().demandes.length].join('/');
  } catch (e) { r1 = 'erreur ' + e.message; }
  const a1 = 'n + note du collègue/n + note du collègue/0/0';
  if (r1 !== a1) fail(L + 'propriétaire : après son Ctrl+Z, note chez A / note chez B / lignes renvoyées / geste annulé = ' + r1 + ' (attendu ' + a1 + ') — [UNDO-1]');
  else ok(L + 'propriétaire — après son Ctrl+Z la note du collègue reste chez lui et chez le collègue, rien ne repart, son propre geste est annulé');

  // ── Essai 2 (Z2) : A fait un geste ; A2 (travail à deux) change un prix, crée une fiche, en supprime une autre ; A fait Ctrl+Z
  let r2 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    const base = () => ({ v: [{ id: 'V5', prenom: 'Vendeur', prix: '500000' }], ca: [{ id: 'K1', nom: 'à supprimer' }], demandes: [{ id: 'D0', texte: 'demande' }] });
    Object.assign(A.db(), base()); Object.assign(A2.db(), base()); aDeux(A, A2); aDeux(A2, A);
    A.pushUndo('Suppression demande'); A.db().demandes = []; aDeux(A, A2);
    R(A2, 'v', 'V5').prix = '475000'; A2.db().cp.push({ id: 'C1', nom: 'créée sur A2' }); A2.db().ca = []; aDeux(A2, A);
    A.undo(); aDeux(A, A2);
    const etat = (P) => [(R(P, 'v', 'V5') || {}).prix, R(P, 'cp', 'C1') ? 'créée' : 'PERDUE', R(P, 'ca', 'K1') ? 'REVENUE' : 'supprimée', R(P, 'demandes', 'D0') ? 'demande' : 'sans demande'].join(',');
    r2 = 'A ' + etat(A) + ' ; A2 ' + etat(A2);
  } catch (e) { r2 = 'erreur ' + e.message; }
  const a2 = 'A 475000,créée,supprimée,demande ; A2 475000,créée,supprimée,demande';
  if (r2 !== a2) fail(L + 'travail à deux : après Ctrl+Z sur A — ' + r2 + ' (attendu ' + a2 + ') — [UNDO-1]');
  else ok(L + 'travail à deux — après Ctrl+Z sur A, le prix changé, la fiche créée et la fiche supprimée par A2 tiennent sur les deux postes ; seul le geste de A est annulé');

  // ── Essai 3 (Z4) : mon geste reste annulable quand l'autre change un AUTRE champ ; s'il change le MÊME champ après moi, sa valeur reste
  let r3 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    A.db().v = [{ id: 'V4', prenom: 'Vendeur', montant: '300000', adresse: 'adresse 1' }]; aDeux(A, A2);
    A.pushUndo('Modification'); R(A, 'v', 'V4').montant = '310000'; aDeux(A, A2);
    R(A2, 'v', 'V4').adresse = 'adresse 2'; aDeux(A2, A);
    A.undo(); aDeux(A, A2);
    const x1 = [R(A, 'v', 'V4').montant, R(A, 'v', 'V4').adresse, R(A2, 'v', 'V4').montant, R(A2, 'v', 'V4').adresse].join(',');
    A.pushUndo('Modification'); R(A, 'v', 'V4').montant = '320000'; aDeux(A, A2);
    R(A2, 'v', 'V4').montant = '330000'; aDeux(A2, A);
    A.undo(); aDeux(A, A2);
    const x2 = [R(A, 'v', 'V4').montant, R(A2, 'v', 'V4').montant].join(',');
    r3 = x1 + ' | ' + x2;
  } catch (e) { r3 = 'erreur ' + e.message; }
  const a3 = '300000,adresse 2,300000,adresse 2 | 330000,330000';
  if (r3 !== a3) fail(L + 'même fiche : ' + r3 + ' (attendu ' + a3 + ' : mon montant annulé, l\'adresse de A2 gardée | le montant de A2, écrit après le mien, gardé) — [UNDO-1]');
  else ok(L + 'même fiche — mon geste s\'annule quand l\'autre poste a changé un autre champ ; s\'il a changé le même champ après moi, sa valeur reste');

  // ── [UNDO-2] U5 — Relecture complète d'un journal : elle redit MES champs (même version) et les tombes de MES
  // suppressions ; seul ce que le tirage change vraiment doit suivre dans les instantanés d'annulation.
  const compacte = (P) => (P._syncCompactOps ? P._syncCompactOps(P.db(), P.pmeta, P.dev) : []);
  const etatU = (P) => ['C1:' + ((R(P, 'cp', 'C1') || {}).telephone || '(absente)'), R(P, 'cp', 'C2') ? 'C2' : 'C2 ABSENTE', 'notes:' + ((R(P, 'cp', 'C1') || {}).notes || '')].join(' ');
  const gestesU = (A, A2) => {
    const b = () => ({ cp: [{ id: 'C1', prenom: 'Un', telephone: '111', notes: 'n' }, { id: 'C2', prenom: 'Deux', telephone: '222' }] });
    Object.assign(A.db(), b()); Object.assign(A2.db(), b()); aDeux(A, A2); aDeux(A2, A);
    A.pushUndo('Suppression'); A.db().cp = A.db().cp.filter((r) => r.id !== 'C2'); aDeux(A, A2);   // suppression par erreur
    A.pushUndo('Édition cellule'); R(A, 'cp', 'C1').telephone = '999'; aDeux(A, A2);                 // valeur écrasée par erreur
    R(A2, 'cp', 'C1').notes = 'n2 (A2)'; aDeux(A2, A);                                                // vrai changement de l'autre poste
  };
  const attenduU = 'A C1:111 C2 notes:n2 (A2) ; A2 C1:111 C2 notes:n2 (A2)';
  // Essai 4 : l'autre poste compacte son journal (au démarrage) ; je le relis en entier ; deux Ctrl+Z
  let r4 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']); gestesU(A, A2);
    recoit(A, compacte(A2));
    A.undo(); aDeux(A, A2); A.undo(); aDeux(A, A2);
    r4 = 'A ' + etatU(A) + ' ; A2 ' + etatU(A2);
  } catch (e) { r4 = 'erreur ' + e.message; }
  if (r4 !== attenduU) fail(L + 'après la compaction du journal de l\'autre poste, Ctrl+Z ne rétablit pas mes gestes : ' + r4 + ' (attendu ' + attenduU + ') — [UNDO-2]');
  else ok(L + 'compaction du journal de l\'autre poste relue en entier — Ctrl+Z rétablit la fiche supprimée et la valeur écrasée, sur les deux postes ; le changement de l\'autre poste reste');
  // Essai 5 : un nouveau fichier lu depuis le début (copie « en conflit » du nuage) après le journal lui-même, puis le
  // même contenu relu encore (fichier raccourci) ; deux Ctrl+Z
  let r5 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']); gestesU(A, A2);
    const c = compacte(A2); recoit(A, clone(c)); recoit(A, clone(c)); recoit(A, clone(c));
    A.undo(); aDeux(A, A2); A.undo(); aDeux(A, A2);
    r5 = 'A ' + etatU(A) + ' ; A2 ' + etatU(A2);
  } catch (e) { r5 = 'erreur ' + e.message; }
  if (r5 !== attenduU) fail(L + 'après la relecture d\'un nouveau fichier depuis le début, Ctrl+Z ne rétablit pas mes gestes : ' + r5 + ' (attendu ' + attenduU + ') — [UNDO-2]');
  else ok(L + 'nouveau fichier lu depuis le début, puis relu encore — Ctrl+Z rétablit mes gestes sur les deux postes');
  // Essai 6 : par un canal. Mon autre poste A2 lit aussi le canal : quand il reçoit ma suppression d'un dossier partagé
  // par le travail à deux, il la publie au canal sous son nom ; je relis tout le canal (canal reconnecté) ; Ctrl+Z
  let r6 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    const b = () => ({ v: [{ id: 'V9', prenom: 'Vendeur', prix: '500000', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }] });
    Object.assign(A.db(), b()); Object.assign(A2.db(), b()); aDeux(A, A2); aDeux(A2, A);
    const ca = []; ca.push(...emettre(A)); emettre(A2);
    A.pushUndo('Suppression'); A.db().v = []; ca.push(...emettre(A)); aDeux(A, A2);
    A.pushUndo('Édition cellule'); A.db().cp.push({ id: 'X1', nom: 'autre geste' }); aDeux(A, A2);
    const c2 = emettre(A2); tirer(A, clone(c2), 'devA2'); tirer(A, clone(c2), 'devA2');
    A.undo(); aDeux(A, A2); A.undo(); aDeux(A, A2);
    r6 = ['A ' + (R(A, 'v', 'V9') ? 'V9' : 'V9 ABSENTE'), 'A2 ' + (R(A2, 'v', 'V9') ? 'V9' : 'V9 ABSENTE'), R(A, 'cp', 'X1') ? 'X1 encore là' : 'X1 annulé'].join(' ; ');
  } catch (e) { r6 = 'erreur ' + e.message; }
  const a6 = 'A V9 ; A2 V9 ; X1 annulé';
  if (r6 !== a6) fail(L + 'canal relu en entier : après Ctrl+Z — ' + r6 + ' (attendu ' + a6 + ') — [UNDO-2]');
  else ok(L + 'canal relu en entier (ma suppression republiée par mon autre poste) — Ctrl+Z rétablit le dossier sur les deux postes');
  // ── [UNDO-3] V3 — Essai 7 : l'autre poste crée deux fiches (une avec des champs, une sans aucun champ) ; je ne lis pas
  // ses lignes normales (délai du nuage) mais son journal COMPACTÉ (lignes sans « id », ligne d'existence à d vide) ;
  // puis mon Ctrl+Z d'un geste plus ancien : les deux fiches restent, sur les deux postes ; mon geste est annulé.
  let r7 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    const b = () => ({ cp: [{ id: 'C1', prenom: 'Un', telephone: '111' }] });
    Object.assign(A.db(), b()); Object.assign(A2.db(), b()); aDeux(A, A2); aDeux(A2, A);
    A.pushUndo('Édition cellule'); R(A, 'cp', 'C1').telephone = '999'; aDeux(A, A2);
    A2.db().cp.push({ id: 'C4', prenom: 'Quatre', telephone: '444' }); envoi(A2); // ligne normale, jamais lue par A
    A2.db().cp.push({ id: 'C5' }); envoi(A2);                                      // fiche sans champ
    const c = compacte(A2); if (!c.length) throw new Error('_syncCompactOps introuvable');
    recoit(A, c);
    A.undo(); aDeux(A, A2);
    const et = (P) => ['C1:' + ((R(P, 'cp', 'C1') || {}).telephone || '(absente)'), R(P, 'cp', 'C4') ? 'C4' : 'C4 RETIRÉE', R(P, 'cp', 'C5') ? 'C5' : 'C5 RETIRÉE'].join(' ');
    r7 = 'A ' + et(A) + ' ; A2 ' + et(A2);
  } catch (e) { r7 = 'erreur ' + e.message; }
  const a7 = 'A C1:111 C4 C5 ; A2 C1:111 C4 C5';
  if (r7 !== a7) fail(L + 'fiches créées par l\'autre poste et vues d\'abord par son journal compacté : après mon Ctrl+Z — ' + r7 + ' (attendu ' + a7 + ') — [UNDO-3]');
  else ok(L + 'fiches créées par l\'autre poste vues d\'abord par son journal compacté (sans « id », ou sans aucun champ) — mon Ctrl+Z d\'un geste plus ancien les laisse sur les deux postes');
})();

// ── 3s. Ce que je refuse d'un collègue lui est renvoyé ([COND-13]) ──
// N1 : le nom en clair du courtier effacé par un collègue revient sur sa copie (jamais sur ma fiche ; ni écho ni boucle entre
// mes deux postes). N2 : l'effacement de VI / CVAN / date et le statut vidé que je refuse sur MON dossier : ma valeur lui est
// renvoyée, une fois. N3 : la suppression de mon dossier est signée même en toute première émission, quel que soit celui de
// mes postes qui l'avait partagé (jamais pour une copie reçue). N4 : la file d'attente compte 60 jours depuis l'ARRIVÉE.
// Essais exécutés avec les vraies fonctions extraites ; le tirage suit _collabPull (renvoi et heure d'arrivée seulement si
// _collabPull les fait).
(() => {
  const L = 'Renvoi au collègue : ';
  const fnB = (nom) => {
    let i = html.indexOf('function ' + nom + '(');
    if (i < 0) return null;
    if (html.substr(i - 6, 6) === 'async ') i -= 6;
    let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return html.slice(i, j + 1);
  };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf(';', i) + 1); };
  const NOMS = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre',
    '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase', '_collabGraineRecus', '_collabRecusSet', '_collabSigne',
    '_collabOmbreMienne', '_collabAnnulSuit', '_collabMesPostes', '_collabAttentePrendre'];
  const OPT = ['_collabRenvoiOmbre', '_collabNomsRepare', '_collabBaseDepuis'];
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES='];
  const morceaux = NOMS.map(fnB), vars = VARS.map(ligne), pull = fnB('_collabPull');
  const manque = NOMS.filter((n, k) => !morceaux[k]);
  if (manque.length || vars.some((m) => !m) || !pull) { fail(L + 'fonctions introuvables : ' + (manque.join(', ') || 'constantes ou _collabPull') + ' — [COND-13]'); return; }
  const optN = OPT.filter((n) => fnB(n)), opt = optN.map(fnB);
  const pullRenvoi = /_collabRenvoiOmbre\(st\.shadow,_rv\)/.test(pull) && /_rv=allOps\.renvoi/.test(pull);
  const pullArr = /_collabRelaisFiltre\(allOps,allAut,st\.attente,_arr\)/.test(pull);
  const pullRepare = /_collabNomsRepare\(bops\)/.test(pull);
  const pullNoms = /\['_collabCourtierNom','_collabNotaireNom'\]\.filter/.test(pull);
  const code = morceaux.concat(opt, vars).join('\n') + '\nvar UNDO=[];';
  const toutes = NOMS.concat(optN);
  const clock = { v: Date.now() };
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const C5 = ['a', 'pa', 'v', 'ac', 'vc'];
  const poste = (dev, chans, alias, mes) => {
    const db = { a: [], pa: [], v: [], ac: [], vc: [] }, cur = {};
    (mes || []).forEach((d) => { cur['journal-' + d + '.jsonl'] = { c: 0, h: null }; });
    const f = new Function('ctx', '_syncDeviceId', '_syncCursors', '_collabConfigured', '_collabAliasLire', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName',
      'var db=ctx.db;\n' + code + '\nreturn {' + toutes.map((n) => n + ':' + n).join(',') + '};');
    const P = f({ db }, () => dev, cur, () => chans.map((id) => ({ id })), () => ({ map: alias || {}, vus: {} }), (id) => (id === 'C1' ? { id: 'C1' } : null), () => null, () => 'Carole Courtière', () => '');
    Object.assign(P, { db, dev, ch: chans[0], st: { shadow: {}, meta: { tomb: {}, fts: {} }, attente: [] } });
    return P;
  };
  const emettre = (P) => {
    const st = P.st, cur = P._collabView(P.ch);
    P._collabGraineRecus(st.shadow, cur, P._collabRecusSet(), null); P._collabOmbreMienne(st.shadow);
    const ops = P._syncDiffOps(st.shadow, cur, P.dev, st.meta, clock, C5); P._collabSigne(ops, st.shadow, cur); st.shadow = cur; return clone(ops);
  };
  const tirer = (P, ops, auteur) => {
    const st = P.st; let o = clone(ops), aut = o.map(() => auteur), arr = o.map(() => Date.now());
    const att = P._collabAttentePrendre(st);
    if (att.ops.length) { o = att.ops.concat(o); aut = att.aut.concat(aut); arr = (att.arr || att.ops.map(() => undefined)).concat(arr); }
    let rv = [];
    if (o.length) { o = pullArr ? P._collabRelaisFiltre(o, aut, st.attente, arr) : P._collabRelaisFiltre(o, aut, st.attente); rv = (pullRenvoi && o.renvoi) || []; }
    if (o.length) o = P._collabSansReperes(o);
    if (o.length) {
      const f = P._collabFilterIncoming(o, P.db, P.dev);
      if (f.length) {
        P._syncApplyOps(P.db, st.meta, f, null, clock); P._collabAnnulSuit(f, st.meta); st.shadow = P._collabView(P.ch);
        if (pullNoms) f.forEach((x) => { if (x.op !== 'up' || x.c !== 'pa' || !x.d) return; const nk = ['_collabCourtierNom', '_collabNotaireNom'].filter((k) => x.d[k] === '__DEL__'); (st.shadow.pa || []).forEach((r) => { if (r.id === x.id) nk.forEach((k) => { delete r[k]; }); }); });
      }
    }
    if (rv.length && P._collabRenvoiOmbre) P._collabRenvoiOmbre(st.shadow, rv);
  };
  const R = (P, c, id) => P.db[c].find((r) => r.id === id);
  // mon dossier sur mes deux postes (A, A2 : canal connecté sur les deux), le collègue B l'a reçu
  const trio = () => {
    const A = poste('devA', ['chA'], null, ['devA2']), A2 = poste('devA2', ['chA'], null, ['devA']), B = poste('devB', ['chB'], { chA: 'chB' });
    const v = { id: 'V1', prenom: 'Vendeur', prix: '500000', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' };
    const p = { id: 'P1', propertyId: 'V1', prenom: 'Acheteur', courtierId: 'C1', statutPa: 'CP', viFait: true, cvanRemis: true, notes: 'n', lastModified: '2026-12-04', _collab: { ch: 'chA', pct: 0, auto: true }, _ownerDev: 'devA' };
    [A, A2].forEach((P) => { P.db.v = [clone(v)]; P.db.pa = [clone(p)]; });
    const oA = emettre(A); emettre(A2); tirer(B, oA, 'devA'); emettre(B); A.st.pubs = oA;
    return { A, A2, B };
  };
  // ── Essai 1 (N1)
  let r1 = '';
  try {
    const { A, A2, B } = trio();
    const avant = R(B, 'pa', 'P1')._collabCourtierNom || '(absent)';
    const ob = [{ ts: clock.v + 60000, dev: 'devB', op: 'up', c: 'pa', id: 'P1', d: { notes: 'note de B', _collabCourtierNom: '__DEL__' } }];
    delete R(B, 'pa', 'P1')._collabCourtierNom; clock.v += 60000;
    tirer(A, ob, 'devB'); tirer(A2, ob, 'devB'); const eA = emettre(A), eA2 = emettre(A2);
    tirer(B, eA, 'devA'); tirer(B, eA2, 'devA2'); tirer(A, eA2, 'devA2'); tirer(A2, eA, 'devA');
    const rep = [emettre(A).length, emettre(A2).length, emettre(B).length];
    r1 = [avant, R(B, 'pa', 'P1')._collabCourtierNom || 'PERDU', ('_collabCourtierNom' in R(A, 'pa', 'P1')) || ('_collabCourtierNom' in R(A2, 'pa', 'P1')) ? 'nom sur ma fiche' : 'pas sur ma fiche', R(A, 'pa', 'P1').notes, rep.join('+')].join('/');
  } catch (e) { r1 = 'erreur ' + e.message; }
  // 1b : B (0.3.55) a perdu le nom par son formulaire, puis passe en 0.3.56 : lecture complète unique du dossier
  try {
    const { A, B } = trio(); const bops = clone(A.st.pubs || []);
    delete R(B, 'pa', 'P1')._collabCourtierNom; B.st.shadow = {}; // poste resté en 0.3.55 : pas d'ombre de retour
    if (pullRepare && B._collabNomsRepare) B._collabNomsRepare(bops);
    B._collabGraineRecus(B.st.shadow, B._collabView('chB'), B._collabRecusSet(), B._collabBaseDepuis ? B._collabBaseDepuis('chB', bops) : null);
    const eb = emettre(B);
    r1 += ' | mise à jour : ' + (R(B, 'pa', 'P1')._collabCourtierNom || 'PERDU') + '/' + eb.length;
  } catch (e) { r1 += ' | erreur ' + e.message; }
  const a1 = 'Carole Courtière/Carole Courtière/pas sur ma fiche/note de B/0+0+0 | mise à jour : Carole Courtière/0';
  if (r1 !== a1) fail(L + 'nom du courtier effacé par un collègue : ' + r1 + ' (attendu ' + a1 + ' : reçu / chez B à la fin / ma fiche / note / émissions au repos A+A2+B | nom chez B après sa mise à jour / lignes émises) — [COND-13]');
  else ok(L + 'nom du courtier effacé par un collègue 0.3.55 : renvoyé, revient chez lui ; perdu par son formulaire 0.3.55, repris à sa mise à jour sans rien émettre ; jamais écrit sur ma fiche ; canal sur mes deux postes : ni écho ni boucle');
  // ── Essai 2 (N2)
  let r2 = '';
  try {
    const { A, A2, B } = trio();
    const pb = R(B, 'pa', 'P1'); pb.statutPa = ''; delete pb.viFait; delete pb.cvanRemis; delete pb.lastModified; pb.notes = 'n — note de B';
    const ob = emettre(B);
    tirer(A, ob, 'devB'); tirer(A2, ob, 'devB'); const eA = emettre(A), eA2 = emettre(A2);
    tirer(B, eA, 'devA'); tirer(B, eA2, 'devA2'); tirer(A, eA2, 'devA2'); tirer(A2, eA, 'devA');
    const rep = [emettre(A).length, emettre(A2).length, emettre(B).length];
    const q = R(B, 'pa', 'P1'), a = R(A, 'pa', 'P1');
    r2 = 'B ' + [q.statutPa || '(vide)', q.viFait, q.cvanRemis, q.lastModified || '(absent)', q.notes].join(',') + ' ; A ' + [a.statutPa, a.viFait, a.cvanRemis, a.notes].join(',') + ' ; repos ' + rep.join('+') + ' ; renvoi ' + (eA.length ? 1 : 0) + (eA2.length ? 1 : 0);
  } catch (e) { r2 = 'erreur ' + e.message; }
  const a2 = 'B CP,true,true,2026-12-04,n — note de B ; A CP,true,true,n — note de B ; repos 0+0+0 ; renvoi 11';
  if (r2 !== a2) fail(L + 'effacement refusé sur mon dossier : ' + r2 + ' (attendu ' + a2 + ') — [COND-13]');
  else ok(L + 'VI, CVAN, date et statut que je refuse sur mon dossier : ma valeur lui est renvoyée (sa copie redevient juste), sa note arrive, puis plus rien ne s\'écrit');
  // ── Essai 3 (N3)
  let r3 = '';
  try {
    const res = [];
    ['devA2', 'devA'].forEach((qui) => {
      const A = poste('devA', ['chA'], null, ['devA2']), B = poste('devB', ['chB'], { chA: 'chB' });
      const v = { id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: qui };
      const cop = A._collabSanitize(clone(v), 'chA', 20, null, qui);
      A.st.shadow = { a: [], pa: [], v: [clone(cop)], ac: [], vc: [] }; B.db.v = [clone(cop)]; B.st.shadow = B._collabView('chB');
      const oa = emettre(A); tirer(B, oa, 'devA'); res.push('partagé par ' + qui + ' : ' + (R(B, 'v', 'V1') ? 'COPIE PÉRIMÉE' : 'retirée'));
    });
    { // retrait du partage en toute première émission, partagé depuis A2 (la fiche reste chez moi, sans _collab)
      const A = poste('devA', ['chA'], null, ['devA2']), B = poste('devB', ['chB'], { chA: 'chB' });
      const v = { id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA2' };
      const cop = A._collabSanitize(clone(v), 'chA', 20, null, 'devA2');
      A.db.v = [{ id: 'V1', prenom: 'Vendeur', _ownerDev: 'devA2' }]; A.st.shadow = { a: [], pa: [], v: [clone(cop)], ac: [], vc: [] }; B.db.v = [clone(cop)]; B.st.shadow = B._collabView('chB');
      const oa = emettre(A); tirer(B, oa, 'devA'); res.push('retrait : ' + (R(B, 'v', 'V1') ? 'COPIE PÉRIMÉE' : 'retirée') + (R(A, 'v', 'V1') ? '' : ' MAIS SUPPRIMÉE CHEZ MOI'));
    }
    const B2 = poste('devB', ['chB'], { chA: 'chB' }, ['devB2']), cop2 = { id: 'V9', prenom: 'Reçue', _collabCh: 'chA', _collabPct: 20, _ownerDev: 'devA' };
    B2.st.shadow = { a: [], pa: [], v: [clone(cop2)], ac: [], vc: [] }; const ob = emettre(B2);
    res.push('copie reçue supprimée : ' + (ob.length && ob[0].d && ob[0].d._ownerDev ? 'SIGNÉE' : 'non signée'));
    r3 = res.join(' ; ');
  } catch (e) { r3 = 'erreur ' + e.message; }
  const a3 = 'partagé par devA2 : retirée ; partagé par devA : retirée ; retrait : retirée ; copie reçue supprimée : non signée';
  if (r3 !== a3) fail(L + 'suppression en toute première émission : ' + r3 + ' (attendu ' + a3 + ') — [COND-13]');
  else ok(L + 'suppression de mon dossier (et retrait du partage) en toute première émission : signée, le collègue la reçoit, quel que soit le poste qui avait partagé ; une copie reçue n\'est jamais signée');
  // ── Essai 4 (N4)
  let r4 = '';
  try {
    const j = 86400000, B = poste('devB', ['chB'], { chA: 'chB' });
    const proprio = [{ ts: Date.now() - 90 * j, dev: 'devA', op: 'up', c: 'v', id: 'V1', d: { id: 'V1', prenom: 'Vendeur', notes: 'n', _collabCh: 'chA', _collabPct: 20, _ownerDev: 'devA' } }];
    const relais = [{ ts: Date.now() - 70 * j, dev: 'devC', op: 'up', c: 'v', id: 'V1', d: { notes: 'n + note du relais', _ownerDev: 'devA', _collabCh: 'chA' } }];
    tirer(B, relais, 'devC'); const enAtt = B.st.attente.length; tirer(B, proprio, 'devA');
    const s1 = { attente: [{ o: relais[0], a: 'devC', t: Date.now() - 61 * j }] }, s2 = { attente: [{ o: relais[0], a: 'devC' }] };
    r4 = [enAtt, (R(B, 'v', 'V1') || {}).notes, B._collabAttentePrendre(s1).ops.length, B._collabAttentePrendre(s2).ops.length].join('/');
  } catch (e) { r4 = 'erreur ' + e.message; }
  const a4 = '1/n + note du relais/0/1';
  if (r4 !== a4) fail(L + 'file d\'attente : ' + r4 + ' (attendu ' + a4 + ' : en attente / note chez B / arrivée il y a 61 jours reprise / ligne sans heure d\'arrivée reprise) — [COND-13]');
  else ok(L + 'file d\'attente — 60 jours comptés depuis l\'arrivée : la modification d\'un relais vieille de 70 jours, lue avant le propriétaire, s\'applique ; une ligne déjà en attente sans heure d\'arrivée repart pour 60 jours');
})();

// ── 3t. Chaque ligne dit sa version ([MIXTE-1]) ──
// M1 : toute ligne écrite par cette version porte la marque (travail à deux : émission, activation, sauvetage, compaction ;
// canaux), sauf l'écart d'avant la mise à jour d'un collègue. M2 : mon poste resté en 0.3.55 (ligne SANS marque) n'efface
// plus chez mon poste à jour ce qu'il ne connaît pas, ne vide pas un statut qu'il ne connaît pas ; le reste s'applique ;
// ma valeur lui revient. M3 : entre mes postes à jour (ligne marquée), tout s'applique comme avant. M4 : un collègue à
// jour qui vide un statut l'obtient ; sans marque, encore refusé et renvoyé. Essais exécutés avec les vraies fonctions
// extraites (_syncMaybeCompact rendue synchrone pour l'essai : ses appels à l'app sont simulés sans attente).
(() => {
  const L = 'Version des lignes : ';
  const fnB = (nom) => {
    let i = html.indexOf('function ' + nom + '(');
    if (i < 0) return null;
    if (html.substr(i - 6, 6) === 'async ') i -= 6;
    let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return html.slice(i, j + 1);
  };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? null : html.slice(i, html.indexOf(';', i) + 1); };
  const S_NOMS = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_syncCompactOps', '_syncRescueOps', '_syncOn', '_syncJournalName', '_syncSnapshotDb',
    '_syncQueueOps', '_syncFlushQueue', '_syncOnLocalChange', '_syncUtf8Len', '_syncMaybeCompact', '_collabRenvoiOmbre'];
  const C_NOMS = ['_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre', '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase',
    '_collabGraineRecus', '_collabRecusSet', '_collabSigne', '_collabOmbreMienne', '_collabAnnulSuit', '_collabMesPostes', '_collabAttentePrendre', '_collabQueue', '_collabFlush'];
  const OPT = ['_mixteMarque', '_mixteFiltre', '_renvoiTrier', '_renvoiDater']; // [RENV-1] _syncOnLocalChange appelle _renvoiDater
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES='];
  const OPTV = ['var MIXTE_MARQUE=', 'var MIXTE_INCONNUS=', 'var MIXTE_STATUTS=', 'var _mixteVieux=', 'var _renvoiAttente='];
  const tous = S_NOMS.concat(C_NOMS), morceaux = tous.map(fnB), vars = VARS.map(ligne), pull = fnB('_syncPull'), cpull = fnB('_collabPull'), save = fnB('saveEntry');
  const manque = tous.filter((n, k) => !morceaux[k]);
  if (manque.length || vars.some((m) => !m) || !pull || !cpull || !save) { fail(L + 'fonctions introuvables : ' + (manque.join(', ') || 'constantes, _syncPull, _collabPull ou saveEntry') + ' — [MIXTE-1]'); return; }
  const optN = OPT.filter((n) => fnB(n)), optV = OPTV.map(ligne).filter(Boolean);
  const pullFiltre = /allOps=_mixteFiltre\(allOps,db\)/.test(pull), pullRenvoi = /_collabRenvoiOmbre\(_syncShadow,_mrv\)\)_syncOnLocalChange\(\)/.test(pull);
  const pullTrier = /_mrv=_renvoiTrier\('S',_mrv,_syncMeta,_syncShadow\)/.test(pull), cpullTrier = /_rv=_renvoiTrier\(ch\.id,_rv,st\.meta,st\.shadow\)/.test(cpull); // [RENV-1]
  const synchro = (t) => t.replace(/^async function/, 'function').replace(/await /g, '');
  const code = morceaux.map((m, k) => (tous[k] === '_syncMaybeCompact' ? synchro(m) : m)).concat(optN.map(fnB), vars, optV).join('\n');
  const noms = tous.concat(optN);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const ok1 = (v) => ({ then: (f) => { f(v); } }); // promesse résolue sur-le-champ
  const poste = (dev, chans, alias, mes) => {
    const db = {}, ecrit = { S: [], K: [] }, cur = {};
    (mes || []).forEach((d) => { cur['journal-' + d + '.jsonl'] = { c: 0, h: null }; });
    const win = { electronAPI: {
      syncAppend: (f, t) => { ecrit.S.push(t); return ok1({ ok: true }); }, collabAppend: (p, f, t) => { ecrit.K.push(t); return ok1({ ok: true }); },
      syncList: () => ({ ok: true, files: [{ name: 'journal-' + dev + '.jsonl', size: 9e9 }] }), syncRewrite: (f, t) => { ecrit.S.push(t); return { ok: true }; } } };
    const ls = { getItem: (k) => (k === 'crmpro-sync-on' ? '1' : null), setItem: () => {} };
    const f = new Function('ctx', 'console', 'window', 'localStorage', '_syncDeviceId', '_syncCursors', '_collabConfigured', '_collabAliasLire', '_collabPaths', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName', '_syncSetStatus', '_syncSaveState',
      'var db=ctx.db;var _syncShadow=null,_syncClock={v:5000},_syncMeta={tomb:{},fts:{}},_syncApplyingRemote=false,_syncWriteQueue="",_syncWriting=false,_collabQueues={},_collabWriting={},SYNC_COMPACT_SEUIL=10,UNDO=[];\n' + code +
      '\nSYNC_COLLS.forEach(function(c){db[c]=db[c]||[];});\nreturn {' + noms.map((n) => n + ':' + n).join(',') + ',SYNC_COLLS:SYNC_COLLS,etat:function(){return {shadow:_syncShadow,meta:_syncMeta,clock:_syncClock};},ombre:function(s){_syncShadow=s;}};');
    const P = f({ db }, { log: () => {}, warn: () => {} }, win, ls, () => dev, cur, () => chans.map((id) => ({ id })), () => ({ map: alias || {}, vus: {} }), () => { const o = {}; chans.forEach((c) => { o[c] = 'K'; }); return o; },
      (id) => (id === 'C1' ? { id: 'C1' } : null), () => null, () => 'Carole Courtière', () => '', () => {}, () => {});
    Object.assign(P, { db, dev, ecrit, ch: chans[0], st: { shadow: {}, meta: { tomb: {}, fts: {} }, attente: [] } });
    return P;
  };
  const lignes = (arr) => { const o = []; arr.forEach((t) => t.split('\n').forEach((l) => { l = l.trim(); if (!l) return; try { const x = JSON.parse(l); if (x && x.op && x.c && x.id && x.ts) o.push(x); } catch (e) {} })); return o; };
  const prendre = (P, q) => { const t = P.ecrit[q].slice(); P.ecrit[q] = []; return lignes(t); };
  // _syncPull, après lecture des journaux : filtre des lignes sans marque, application, ombre, renvoi
  const recoit = (P, ops) => {
    let a = clone(ops); if (pullFiltre) a = P._mixteFiltre(a, P.db); let mrv = (a && a.renvoi) || [];
    const e = P.etat(); if (!e.shadow) P.ombre(P._syncSnapshotDb());
    if (a.length) { P._syncApplyOps(P.db, P.etat().meta, a, [], P.etat().clock); P.ombre(P._syncSnapshotDb()); }
    if (mrv.length && pullTrier && P.etat().shadow) mrv = P._renvoiTrier('S', mrv, P.etat().meta, P.etat().shadow); // [RENV-1] comme _syncPull
    if (mrv.length && pullRenvoi && P._collabRenvoiOmbre(P.etat().shadow, mrv)) P._syncOnLocalChange();
  };
  const R = (P, c, id) => (P.db[c] || []).find((r) => r.id === id);
  // ── Essai 1 (M1) : toutes les voies d'écriture
  let r1 = '';
  try {
    const A = poste('devA', ['chA']); A.db.v = [{ id: 'V1', prenom: 'Vendeur' }];
    const m = (q) => { const x = prendre(A, q); return x.length ? (x.every((o) => o.mv === 1) ? 'marquées' : x.filter((o) => !o.mv).length + ' SANS marque') : 'rien'; };
    A.ombre({}); A._syncOnLocalChange(); const act = m('S');
    R(A, 'v', 'V1').prix = '1'; A._syncOnLocalChange(); const emi = m('S');
    A._syncQueueOps(A._syncRescueOps(A.db, A.etat().meta, 'devA', A.etat().clock, [{ c: 'v', id: 'V1' }])); const sauv = m('S');
    A._syncMaybeCompact(); const comp = m('S');
    A._collabQueue({ id: 'chA' }, [{ ts: 9, dev: 'devA', op: 'up', c: 'v', id: 'V1', d: { notes: 'x' } }]); const can = m('K');
    A._collabQueue({ id: 'chA' }, [{ ts: 9, dev: 'devA', op: 'up', c: 'v', id: 'V1', d: { notes: 'x' }, mv: 0 }]); const vieux = prendre(A, 'K').map((o) => ('mv' in o ? 'mv=' + o.mv : 'sans marque')).join();
    r1 = ['activation ' + act, 'émission ' + emi, 'sauvetage ' + sauv, 'compaction ' + comp, 'canal ' + can, 'écart d\'avant la mise à jour ' + vieux].join(' ; ');
  } catch (e) { r1 = 'erreur ' + e.message; }
  const a1 = 'activation marquées ; émission marquées ; sauvetage marquées ; compaction marquées ; canal marquées ; écart d\'avant la mise à jour sans marque';
  if (r1 !== a1) fail(L + 'voies d\'écriture : ' + r1 + ' (attendu ' + a1 + ') — [MIXTE-1]');
  else ok(L + 'marque posée sur toutes les voies d\'écriture (activation, émission, sauvetage, compaction, canal) ; l\'écart d\'avant la mise à jour d\'un collègue part sans marque');
  // ── Essai 2 (M2) : mon poste resté en 0.3.55 enregistre ses formulaires (lignes constatées dans l'app, sans marque)
  let r2 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    const base = () => ({ pa: [{ id: 'P1', propertyId: 'V1', statutPa: 'CP', viFait: true, cvanRemis: true, notes: 'n', lastModified: '2026-12-01', _condConflits: { inspection: '2027-01-10' } },
      { id: 'P2', statutPa: 'En cours', notes: 'n2' }],
      v: [{ id: 'V1', prenom: 'Vendeur', inspection: '2027-01-10', lastModified: '2026-12-01', _condVus: { inspection: '2027-01-10' }, _condMig: { notaire: 'x' } }], refsh: [{ id: 'H1', divulgFaite: true, notes: 'r' }] });
    Object.assign(A.db, base()); Object.assign(A2.db, base()); A.ombre(A._syncSnapshotDb());
    const t = 9000, v55 = [
      { ts: t, dev: 'devA2', op: 'up', c: 'pa', id: 'P1', d: { statutPa: '', notes: 'n — A2', viFait: '__DEL__', cvanRemis: '__DEL__', lastModified: '__DEL__', _condConflits: '__DEL__' } },
      { ts: t, dev: 'devA2', op: 'up', c: 'v', id: 'V1', d: { inspection: '2027-01-11', lastModified: '__DEL__', _condVus: '__DEL__', _condMig: '__DEL__' } },
      { ts: t, dev: 'devA2', op: 'up', c: 'refsh', id: 'H1', d: { divulgFaite: '__DEL__', notes: 'r — A2' } },
      { ts: t, dev: 'devA2', op: 'up', c: 'pa', id: 'P2', d: { statutPa: '' } }];
    v55.forEach((o) => { const x = R(A2, o.c, o.id); for (const k in o.d) { if (o.d[k] === '__DEL__') delete x[k]; else x[k] = o.d[k]; } });
    recoit(A, v55);
    const p = R(A, 'pa', 'P1'), v = R(A, 'v', 'V1'), h = R(A, 'refsh', 'H1');
    const chezA = [p.statutPa, p.viFait, p.cvanRemis, p.lastModified, !!p._condConflits, p.notes, v.inspection, v.lastModified, !!v._condVus, !!v._condMig, h.divulgFaite, h.notes, R(A, 'pa', 'P2').statutPa || '(vide)'].join(',');
    const rv = prendre(A, 'S'); A2._syncApplyOps(A2.db, A2.etat().meta, clone(rv).map((o) => { delete o.mv; return o; }), [], A2.etat().clock);
    const q = R(A2, 'pa', 'P1'), w = R(A2, 'v', 'V1');
    const chezA2 = [q.statutPa, q.viFait, q.cvanRemis, q.lastModified, !!q._condConflits, !!w._condVus, R(A2, 'refsh', 'H1').divulgFaite].join(',');
    r2 = 'A ' + chezA + ' ; renvoi ' + rv.length + (rv.every((o) => o.mv === 1) ? ' marquées' : ' NON marquées') + ' ; A2 ' + chezA2;
  } catch (e) { r2 = 'erreur ' + e.message; }
  const a2 = 'A CP,true,true,2026-12-01,true,n — A2,2027-01-11,2026-12-01,true,true,true,r — A2,(vide) ; renvoi 3 marquées ; A2 CP,true,true,2026-12-01,true,true,true';
  if (r2 !== a2) fail(L + 'mon poste resté en 0.3.55 : ' + r2 + ' (attendu ' + a2 + ' : promesse, inscription, référence chez A — sa note arrive, sa date d\'inscription aussi, « En cours » vidé passe | ce qui repart | chez A2 ensuite) — [MIXTE-1]');
  else ok(L + 'mon poste resté en 0.3.55 : ses effacements de champs inconnus et son statut vidé sur « CP » ne s\'appliquent pas ; sa note et sa date arrivent ; un statut qu\'il connaît, vidé, passe ; mes valeurs lui reviennent');
  // ── Essai 3 (M3) : entre mes postes à jour, tout s'applique (lignes marquées)
  let r3 = '';
  try {
    const A = poste('devA', ['chA']), A2 = poste('devA2', ['chA']);
    const base = () => ({ pa: [{ id: 'P1', statutPa: 'CP', viFait: true, cvanRemis: true, notes: 'n', _condConflits: { inspection: '2027-01-10' } }], v: [{ id: 'V1', _condVus: { inspection: '2027-01-10' }, _condMig: { notaire: 'x' } }], refsh: [{ id: 'H1', divulgFaite: true }] });
    Object.assign(A.db, base()); Object.assign(A2.db, base()); A.ombre(A._syncSnapshotDb()); A2.ombre(A2._syncSnapshotDb());
    const p = R(A2, 'pa', 'P1'); p.viFait = false; p.cvanRemis = false; p.statutPa = ''; delete p._condConflits; delete R(A2, 'v', 'V1')._condVus; delete R(A2, 'v', 'V1')._condMig; delete R(A2, 'refsh', 'H1').divulgFaite;
    A2._syncOnLocalChange(); const l = prendre(A2, 'S'); recoit(A, l);
    const q = R(A, 'pa', 'P1');
    r3 = [l.length && l.every((o) => o.mv === 1) ? 'marquées' : 'SANS marque', q.viFait, q.cvanRemis, q.statutPa || '(vide)', '_condConflits' in q, '_condVus' in R(A, 'v', 'V1'), '_condMig' in R(A, 'v', 'V1'), 'divulgFaite' in R(A, 'refsh', 'H1'), prendre(A, 'S').length].join(',');
  } catch (e) { r3 = 'erreur ' + e.message; }
  const a3 = 'marquées,false,false,(vide),false,false,false,false,0';
  if (r3 !== a3) fail(L + 'entre mes postes à jour : ' + r3 + ' (attendu ' + a3 + ' : lignes / VI / CVAN / statut / repères et Divulg. retirés / rien renvoyé) — [MIXTE-1]');
  else ok(L + 'entre mes postes à jour (lignes marquées) : VI et CVAN décochées, statut vidé, repères de la migration et Divulg. retirés — tout s\'applique, rien n\'est renvoyé');
  // ── Essai 4 (M4) : collègue à jour qui vide un statut ; sans marque, refusé
  let r4 = '';
  try {
    const C5 = ['a', 'pa', 'v', 'ac', 'vc'], clock = { v: 20000 };
    const emettre = (P) => { const st = P.st, cur = P._collabView(P.ch); P._collabGraineRecus(st.shadow, cur, P._collabRecusSet(), null); P._collabOmbreMienne(st.shadow);
      let ops = P._syncDiffOps(st.shadow, cur, P.dev, st.meta, clock, C5); P._collabSigne(ops, st.shadow, cur); if (P._renvoiDater) ops = P._renvoiDater(P.ch, ops, st.meta); st.shadow = cur; P._collabQueue({ id: P.ch }, ops); return prendre(P, 'K'); };
    const tirer = (P, ops, aut) => { const st = P.st; let o = P._collabRelaisFiltre(clone(ops), ops.map(() => aut), st.attente); const rv = o.renvoi || []; o = P._collabSansReperes(o);
      const f = P._collabFilterIncoming(o, P.db, P.dev); if (f.length) { P._syncApplyOps(P.db, st.meta, f, null, clock); st.shadow = P._collabView(P.ch); } let rv2 = rv; if (rv2.length && cpullTrier) rv2 = P._renvoiTrier(P.ch, rv2, st.meta, st.shadow); if (rv2.length && P._collabRenvoiOmbre) P._collabRenvoiOmbre(st.shadow, rv2); }; // [RENV-1] comme _collabPull
    const essai = (sansMarque) => {
      const A = poste('devA', ['chA']), B = poste('devB', ['chB'], { chA: 'chB' });
      A.db.v = [{ id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
      A.db.pa = [{ id: 'P1', propertyId: 'V1', statutPa: 'CP', notes: 'n', _collab: { ch: 'chA', pct: 0, auto: true }, _ownerDev: 'devA' }];
      tirer(B, emettre(A), 'devA'); emettre(B);
      R(B, 'pa', 'P1').statutPa = ''; let ob = emettre(B); if (sansMarque) ob = ob.map((o) => { delete o.mv; return o; });
      tirer(A, ob, 'devB'); const ea = emettre(A); tirer(B, ea, 'devA');
      return [ob.every((o) => o.mv === 1) ? 'marquée' : 'sans marque', R(A, 'pa', 'P1').statutPa || '(vide)', R(B, 'pa', 'P1').statutPa || '(vide)'].join('/');
    };
    const formu = /entry\.lastModified=_todayStr\(\);/.test(save.slice(save.indexOf('ctab==="pa-en-vente"'), save.indexOf('else if(ctab==="vp")'))) && /'_collabMontant','_collabCourtierNom','_collabNotaireNom'\]/.test(save);
    r4 = 'à jour ' + essai(false) + ' ; sans marque ' + essai(true) + ' ; formulaire promesse reçue garde date et noms : ' + (formu ? 'oui' : 'NON');
  } catch (e) { r4 = 'erreur ' + e.message; }
  const a4 = 'à jour marquée/(vide)/(vide) ; sans marque sans marque/CP/CP ; formulaire promesse reçue garde date et noms : oui';
  if (r4 !== a4) fail(L + 'collègue qui vide un statut : ' + r4 + ' (attendu ' + a4 + ' : ligne / chez le propriétaire / chez le collègue ensuite) — [MIXTE-1]');
  else ok(L + 'collègue à jour qui vide un statut : il l\'obtient chez le propriétaire ; la même ligne sans marque reste refusée et lui est renvoyée ; le formulaire de la promesse reçue pose la date et garde les noms (code)');
})();

// ── 3u. Données : exemple qui porte une vraie fiche, préqualification vidée, date de modification, dates à midi ([DIV-1]) ──
// D1 : une vraie fiche (demande, promesse) saisie SUR une inscription d'exemple intacte : l'exemple n'est plus retiré
// (_exemplesAuDossier) ni écarté de la fusion du fichier (_exemplesFiltre) — deux postes simulés, dans les deux ordres
// d'arrivée, puis par le journal. D2 : _prRamener respecte une préqualification vidée exprès sur la promesse ; une promesse
// qui n'a jamais porté le champ n'efface rien. D3 / D4 : _formGarde (appelée par saveEntry avant le remplacement de la
// fiche et avant l'agenda) garde la date de modification et l'écriture « date seule » d'une date réaffichée à midi.
// Essais exécutés avec les vraies fonctions extraites ; asynchrone : le verdict l'attend (_essaiDiv1).
const _essaiDiv1 = (() => {
  const L = 'Données [DIV-1] : ';
  const fn = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n', i)); };
  const parts = [ligne('var EX_COLLS='), ligne('var EX_VUES='), fn('async function _exemplesAuDossier(etranger){'), fn('function _exIdsEtrangers(imported){'), fn('function _exForme(r){'), fn('function _exemplesFiltre(imported){')];
  const pr = fn('function _prRamener(id){'), garde = fn('function _formGarde(oldRec,entry){'), save = fn('function saveEntry(){');
  if (parts.some((p) => !p) || !pr || !save) { fail(L + 'fonctions des exemples, _prRamener ou saveEntry introuvables — [DIV-1]'); return; }
  const TABS = ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca'], COLLS = TABS.concat(['demandes', 'courtiers']);
  const cp = (o) => JSON.parse(JSON.stringify(o));
  const semis = (t, jour) => { const d = (n) => '2026-12-' + String(jour + n).padStart(2, '0');
    return { cp: [{ id: t + 'a', prenom: 'Luc', dateContact: d(0), notes: 'EXEMPLE' }], v: [{ id: t + 'c', prenom: 'François', prix: '475000', notes: 'EXEMPLE' }],
      pa: [{ id: t + 'd', propertyId: t + 'c', prenom: 'Émile', statutPa: 'Présentée', notes: 'EXEMPLE' }], demandes: [{ id: t + 'e', propertyId: t + 'c', prenom: 'Marie', date: d(0), notes: 'EXEMPLE' }] }; };
  const poste = (nom, o) => {
    const store = {}, ls = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
    const db = {}; COLLS.forEach((c) => { db[c] = []; });
    const s = semis(o.semis, o.jour), ids = {};
    Object.keys(s).forEach((c) => { db[c] = cp(s[c]); ids[c] = {}; s[c].forEach((r) => { ids[c][r.id] = JSON.stringify(r); }); });
    ls.setItem('crmpro-seed-ex', JSON.stringify({ ids, dir: 'D/CRM-Pro-autosauve.json' }));
    const P = { nom, db, ls, sync: !!o.sync, sdb: 0 };
    const win = { electronAPI: { getAutosavePath: async () => 'D/CRM-Pro-autosauve.json', syncList: async () => ({ ok: true, files: [] }), syncRead: async () => ({ ok: true, data: '' }) } };
    return Object.assign(P, new Function('localStorage', 'window', 'db', '_syncJournalName', 'rall', 'console', 'TABS', '_syncOn', 'sdb',
      parts.join('\n') + '\nreturn {dec:_exemplesAuDossier, ids:_exIdsEtrangers, filtre:_exemplesFiltre};')(
      ls, win, db, () => 'journal-' + nom + '.jsonl', () => {}, { log() {} }, TABS, () => P.sync, () => { P.sdb++; }));
  };
  const importe = async (P, fichier) => { const imported = cp(fichier); await P.dec(P.ids(imported)); P.filtre(imported);
    COLLS.forEach((c) => { const chez = {}; P.db[c].forEach((r) => { chez[r.id] = 1; }); (imported[c] || []).forEach((r) => { if (!chez[r.id]) P.db[c].push(r); }); }); };
  const echange = async (A, B, premier) => { for (let i = 0; i < 3; i++) { const [x, y] = premier === 'A' ? [A, B] : [B, A]; await importe(x, cp(y.db)); await importe(y, cp(x.db)); } };
  const vraies = (P) => { P.db.demandes.push({ id: 'm3zzzzzz1', propertyId: 'm2bbbbbbc', prenom: 'Vraie demande' }); P.db.pa.push({ id: 'm3zzzzzz2', propertyId: 'm2bbbbbbc', prenom: 'Vraie promesse' }); };
  const orph = (P) => { const v = {}; P.db.v.forEach((x) => { v[x.id] = 1; }); return P.db.demandes.concat(P.db.pa).filter((r) => /^m3/.test(r.id) && !v[r.propertyId]).length
    + (2 - P.db.demandes.concat(P.db.pa).filter((r) => /^m3/.test(r.id)).length); };
  const exV = (P) => P.db.v.filter((x) => x.notes === 'EXEMPLE').length;
  return (async () => {
    const r = {};
    for (const premier of ['B', 'A']) {
      const P1 = poste('p1', { semis: 'm1aaaaaa', jour: 1 }), P2 = poste('p2', { semis: 'm2bbbbbb', jour: 3 }); vraies(P2);
      await echange(P1, P2, premier); r['fichier' + premier] = { p1: orph(P1), p2: orph(P2), vP1: exV(P1), vP2: exV(P2) };
    }
    const P2 = poste('p2', { semis: 'm2bbbbbb', jour: 3, sync: true }); vraies(P2);
    const n = await P2.dec(['m1aaaaaac']); r.journal = { n, sdb: P2.sdb, orph: orph(P2), cp: P2.db.cp.length };
    // sans vraie fiche : les exemples partent comme avant
    const P3 = poste('p3', { semis: 'm2bbbbbb', jour: 3, sync: true }); r.sans = { n: await P3.dec(['m1aaaaaac']), v: P3.db.v.length };
    // D2
    const ram = (promesse) => { const db = { pa: [promesse], a: [], cp: [], demandes: [] };
      new Function('db', 'confirm', 'pushUndo', '_storeTab', 'sdb', 'rall', 'toast', 'setTimeout', 'window', '_todayStr', '_calDeleteEvent', pr + '\n_prRamener("P1");')(
        db, () => true, () => {}, (t) => t, () => {}, () => {}, () => {}, () => {}, {}, () => '2026-12-05', () => Promise.resolve());
      return db.a[0] ? [db.a[0].prequal, db.a[0].prequalMnt].join('|') : '(aucune fiche)'; };
    const src = () => ({ tab: 'a', id: 'A1', fiche: { id: 'A1', prenom: 'Paul', prequal: 'Oui', prequalMnt: '375000' } });
    r.d2 = { vide: ram({ id: 'P1', propertyId: 'V1', prequal: '', prequalMnt: '', _srcAcheteur: src() }), jamais: ram({ id: 'P1', propertyId: 'V1', _srcAcheteur: src() }),
      change: ram({ id: 'P1', propertyId: 'V1', prequal: 'En attente', prequalMnt: '400000', _srcAcheteur: src() }) };
    // D3 / D4
    if (garde) {
      const g = new Function(garde + '\nreturn _formGarde;')();
      const vieux = { id: 'X', lastModified: '2026-11-20', inspection: '2026-12-10', evalVM: '2026-12-10', financement: '2026-12-20T09:00', notaire: '2027-01-04' };
      const e1 = g(vieux, { inspection: '2026-12-10T12:00', evalVM: '2026-12-11T12:00', financement: '2026-12-20T09:00', notaire: '2027-01-04T15:00' });
      const e2 = g(vieux, { lastModified: '2026-12-05', inspection: '' });
      r.d34 = { lm1: e1.lastModified, insp: e1.inspection, eval: e1.evalVM, fin: e1.financement, not: e1.notaire, lm2: e2.lastModified, insp2: e2.inspection };
    }
    const iG = save.indexOf('_formGarde(oldRec,entry)'), iR = save.indexOf('db[_stc]=db[_stc].map('), iC = save.indexOf('syncCalendarRecord(');
    r.appel = iG > 0 && iG < iR && iG < iC;
    return r;
  })().then((r) => {
    let k = 0; const ko = (m) => { k++; fail(L + m + ' — [DIV-1]'); };
    if (r.fichierB.p1 || r.fichierB.p2 || r.fichierA.p1 || r.fichierA.p2) ko('D1 une vraie fiche saisie sur un exemple intact pointe vers une inscription retirée (fichier, deux ordres) : ' + JSON.stringify([r.fichierB, r.fichierA]));
    if (r.journal.orph || r.journal.n !== 3 || r.journal.sdb !== 1 || r.journal.cp) ko('D1 par le journal : ' + JSON.stringify(r.journal));
    if (r.sans.n !== 4 || r.sans.v) ko('D1 sans vraie fiche, les exemples ne partent plus comme avant : ' + JSON.stringify(r.sans));
    if (r.d2.vide !== '|' || r.d2.jamais !== 'Oui|375000' || r.d2.change !== 'En attente|400000') ko('D2 préqualification au retour de l\'acheteur : ' + JSON.stringify(r.d2) + ' (attendu « | », « Oui|375000 », « En attente|400000 »)');
    const d = r.d34;
    if (!d) ko('D3 / D4 _formGarde introuvable : les formulaires effacent la date de modification et réécrivent les dates à midi');
    else if (d.lm1 !== '2026-11-20' || d.lm2 !== '2026-12-05' || d.insp !== '2026-12-10' || d.eval !== '2026-12-11T12:00' || d.fin !== '2026-12-20T09:00' || d.not !== '2027-01-04T15:00' || d.insp2 !== '') ko('D3 / D4 _formGarde : ' + JSON.stringify(d));
    if (!r.appel) ko('D3 / D4 saveEntry n\'appelle pas _formGarde avant le remplacement de la fiche et l\'agenda');
    if (!k) ok('Données [DIV-1] : D1 exemple qui porte une vraie fiche gardé (fichier dans les deux ordres, journal), les autres partent ; D2 préqualification vidée respectée, absente sans effet ; D3 date de modification gardée ; D4 date seule non réécrite à midi (essais exécutés)');
  }, (e) => fail(L + 'essai impossible : ' + e.message + ' — [DIV-1]'));
})();

// ── 3v. Affichage : étapes de colonnes sûres quand le stockage est plein, colonne réaffichée, aucune saisie perdue ([DIV-1]) ──
// A1 a) le bloc des étapes de colonnes (extrait du démarrage) est rejoué avec un stockage simulé qui lève une erreur à
// chaque position de setItem (une seule fois, ou capacité dépassée, ou plein à trois lancements de suite) : une fois la
// place revenue, deux lancements redonnent EXACTEMENT le résultat sans panne (rien de fait à moitié ni deux fois).
// c) sans panne, _colEtape écrit exactement ce qu'écrivaient les étapes avant elle (même bloc, _colEtape remplacée par
// l'écriture directe d'avant) ; rejouer 2 et 3 fois ne change rien. b) filterData : un filtre posé sur une colonne sans
// case de filtre (case à cocher, calcul, condition) ne cache aucune fiche. A2 : _fosseAuto exécutée (colonne masquée
// d'office réaffichée quand une fiche avec échéance arrive ; masquée par l'utilisateur : reste) + appels présents.
// A3 : _updModalOpen exécutée (chaque micro-éditeur et bulle retient le compte à rebours) ; _updValideSaisies appelée
// par la sauvegarde finale et avant l'installation ; repères posés sur les bulles (contrôle de présence).
(() => {
  const L = 'Affichage [DIV-1] : ';
  let k = 0; const ko = (m) => { k++; fail(L + m + ' — [DIV-1]'); };
  const accol = (debut) => { const i = html.indexOf(debut); if (i < 0) return null; let j = html.indexOf('{', i), d = 0;
    for (; j < html.length; j++) { const c = html[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } } return html.slice(i, j + 1); };
  const ligne = (debut) => { const i = html.indexOf(debut); return i < 0 ? '' : html.slice(i, html.indexOf('\n', i)); };
  const a = html.indexOf('try{if(!localStorage.getItem("crmpro-cols-cp-al1b"))'), b = html.indexOf('TABS_UI.forEach(function(tab){try{var x=localStorage.getItem("crmprovis"+tab)');
  const P = { cols: accol('var COLS = {'), tabs: ligne('var TABS = ') || ligne('var TABS='), tabsui: ligne('var TABS_UI = '), ren: ligne('var STATUT_PA_RENOMMES='),
    norm: ligne('function norm(s){'), st: accol('function _storeTab(tab){'), save: ligne('function saveFltState(){'), filtre: accol('function filterData(data,tab){') };
  if (a < 0 || b < 0 || Object.keys(P).some((x) => !P[x])) { ko('bloc des étapes de colonnes, COLS, filterData ou fonctions voisines introuvables'); return; }
  const etapes = [ligne('var _colEtapeKo='), accol('function _colEtape(') || '', html.slice(a, b)].join('\n');
  const vm = require('vm');
  const taille = (st) => Object.keys(st).reduce((t, x) => t + x.length + String(st[x]).length, 0);
  const lancer = (store, pol, trace, direct) => {
    let n = 0;
    const ls = { getItem: (x) => (x in store ? store[x] : null), removeItem: (x) => { delete store[x]; },
      setItem: (x, v) => { n++; const av = taille(store), ap = av - (x in store ? x.length + store[x].length : 0) + x.length + String(v).length;
        if (trace) trace.push([av, ap]);
        if (pol && ((pol.seule && n === pol.seule) || (pol.cap && ap > pol.cap))) throw new Error('QuotaExceededError');
        store[x] = String(v); } };
    const c = { localStorage: ls, db: { pa: [], v: [], refs: [], refsh: [] }, console: { log() {}, warn() {} } }; vm.createContext(c);
    // c) écriture directe (comportement d'avant _colEtape) : chaque écriture, puis le drapeau
    const avant = direct ? 'function _colEtape(d,fn){fn(function(x,v){if(v===null)localStorage.removeItem(x);else localStorage.setItem(x,v);});localStorage.setItem(d,"1");return true;}\n' : '';
    vm.runInContext([P.tabs, P.cols, P.tabsui, P.ren, P.norm, P.st, P.save, "var FLT={};try{var x=localStorage.getItem('crmproflt');if(x)FLT=JSON.parse(x);}catch(e){}",
      'TABS_UI.forEach(function(t){if(!FLT[t])FLT[t]={};});', direct ? etapes.replace(/function _colEtape\(drapeau,fn\)\{/, 'function _colEtape_vrai(drapeau,fn){') + '\n' + avant : etapes].join('\n'), c);
    return n;
  };
  const c0 = { console }; vm.createContext(c0); vm.runInContext(P.tabs + '\n' + P.cols + '\nthis.COLS=COLS;', c0); const G = c0.COLS;
  // États de départ : préférences d'avant les étapes (grilles attendues par chaque étape), sans drapeau / avec les drapeaux de 0.3.55
  const depart = (drapeaux) => { const st = {}, flt = {};
    drapeaux.forEach((d) => { st[d] = '1'; });
    const lon = { v: 39, 'pa-en-vente': (G['pa-en-vente'] || []).length - 3, reh: (G.reh || []).length - 1, reharch: (G.reharch || []).length - 1 };
    Object.keys(G).forEach((t) => { const N = lon[t] || G[t].length; if (!N) return;
      st['crmprocw' + t] = JSON.stringify(Array.from({ length: N }, (x, i) => 80 + (i % 7)));
      st['crmprovis' + t] = JSON.stringify([...new Set([1, Math.min(4, N - 1), N - 2])]);
      const f = {}; [2, 6, N - 1].forEach((i, j) => { if (i >= 0) f[String(i)] = ['ab', 'cd', 'zz'][j]; });
      G[t].forEach((c, i) => { if (c.f === 'statutPa' && i < N) f[String(i)] = 'contre'; });
      flt[t] = f; });
    st.crmproflt = JSON.stringify(flt); return st; };
  const PREF = (st) => { const o = {}; Object.keys(st).sort().forEach((x) => { if (/^crmprocw|^crmprovis|^crmproflt$|^crmpro-cols-|^crmpro-flt-/.test(x)) o[x] = st[x]; }); return JSON.stringify(o); };
  const cp = (o) => JSON.parse(JSON.stringify(o));
  const r = { pannes: 0, ecarts: [], normal: [] };
  try {
    for (const dr of [[], ['crmpro-cols-cp-al1b', 'crmpro-cols-l25-1']]) {
      const st0 = depart(dr), nom = dr.length ? 'départ 0.3.55' : 'départ ancien';
      const fin = []; const s = cp(st0); for (let i = 0; i < 3; i++) { lancer(s); fin.push(PREF(s)); }
      if (fin[1] !== fin[0] || fin[2] !== fin[0]) r.normal.push(nom + ' : rejouer change le résultat');
      const d = cp(st0); lancer(d, null, null, true);
      const sansNote = (x) => { const o = JSON.parse(x); delete o['crmpro-cols-fosse-auto']; return JSON.stringify(o); };
      if (sansNote(PREF(d)) !== sansNote(fin[0])) r.normal.push(nom + ' : sans panne, les écritures diffèrent de celles d\'avant _colEtape');
      const tr = []; const total = lancer(cp(st0), null, tr);
      const plein = (N) => { const [av, ap] = tr[N - 1]; if (ap <= av) return null; for (let j = 0; j < N - 1; j++) if (tr[j][1] > ap - 1) return null; return ap - 1; };
      for (let N = 1; N <= total; N++) for (const mode of ['seule', 'plein', 'plein-toujours']) {
        const cap = mode === 'seule' ? null : plein(N); if (mode !== 'seule' && cap === null) continue;
        const pol = mode === 'seule' ? { seule: N } : { cap };
        const s2 = cp(st0); lancer(s2, pol); if (mode === 'plein-toujours') { lancer(s2, pol); lancer(s2, pol); }
        lancer(s2); lancer(s2); r.pannes++;
        if (PREF(s2) !== fin[0] && r.ecarts.length < 4) r.ecarts.push(nom + ', setItem n°' + N + ' (' + mode + ')');
        else if (PREF(s2) !== fin[0]) r.ecarts.push('…');
      }
    }
  } catch (e) { ko('A1 essai impossible : ' + e.message); return; }
  if (r.ecarts.length) ko('A1 a) stockage plein : ' + r.ecarts.length + ' panne(s) sur ' + r.pannes + ' laissent une étape à moitié ou faite deux fois : ' + r.ecarts.slice(0, 4).join(' ; '));
  if (r.normal.length) ko('A1 c) cas normal : ' + r.normal.join(' ; '));
  if (!/function _colEtape\(drapeau,fn\)/.test(html)) ko('A1 a) _colEtape introuvable');
  // b)
  try {
    const c = { console }; vm.createContext(c);
    vm.runInContext([P.tabs, P.cols, P.norm, 'var SEARCH={pa:""};var FLT={pa:{}};', P.filtre, 'this.f=filterData;this.COLS=COLS;this.FLT=FLT;'].join('\n'), c);
    const sans = c.COLS.pa.map((x, i) => [x, i]).filter(([x]) => x.f && ['bool', 'calc', 'cond', 'action'].indexOf(x.t) >= 0);
    const caches = sans.filter(([col, i]) => { c.FLT.pa = { [String(i)]: 'ab' }; return c.f([{ id: 'P1', prenom: 'Paul', [col.f]: true }], 'pa').length !== 1; }).map(([col]) => col.lbl);
    c.FLT.pa = { 0: 'zz' }; const avecCase = c.f([{ id: 'P1', prenom: 'Paul' }], 'pa').length;
    if (!sans.length || caches.length) ko('A1 b) un filtre sur une colonne sans case de filtre cache la fiche : ' + caches.join(', '));
    if (avecCase !== 0) ko('A1 b) un filtre sur une colonne AVEC case de filtre ne filtre plus');
  } catch (e) { ko('A1 b) essai impossible : ' + e.message); }
  // A2
  const fa = accol('function _fosseAuto('), fo = accol('function _fosseAutoOte(');
  if (!fa || !fo) ko('A2 _fosseAuto / _fosseAutoOte introuvables : la colonne masquée d\'office ne revient pas quand les données arrivent');
  else {
    try {
      const essai = (note, visPev) => {
        const store = { 'crmpro-cols-fosse-auto': JSON.stringify(note) }, c = { console, setTimeout() {}, _toastCourant: null, toast() {}, applyColVisCSS() {}, buildHeaders() {},
          document: { querySelector: () => null }, localStorage: { getItem: (x) => (x in store ? store[x] : null), setItem: (x, v) => { store[x] = String(v); }, removeItem: (x) => { delete store[x]; } } };
        vm.createContext(c);
        vm.runInContext([P.tabs, P.cols, P.st, 'var _fosseAutoTabs=' + JSON.stringify(note) + ';', fo, fa,
          'var ci=COLS["pa-en-vente"].findIndex(function(x){return x.f==="fosseSept";});var COL_VIS={"pa-en-vente":' + visPev + '==="cache"?[3,ci]:[3],pa:[]};',
          'var db={pa:[{id:"P1",propertyId:"V1",fosseSept:"2027-02-01"}]};', '_fosseAuto();',
          'this.r={masquee:COL_VIS["pa-en-vente"].indexOf(ci)>=0,note:localStorage.getItem("crmpro-cols-fosse-auto"),vis:localStorage.getItem("crmprovispa-en-vente")};'].join('\n'), c);
        return c.r; };
      const auto = essai(['pa-en-vente'], '"cache"'), user = essai([], '"cache"');
      if (auto.masquee || auto.note !== null || !auto.vis) ko('A2 colonne masquée d\'office non réaffichée à l\'arrivée d\'une fiche avec échéance : ' + JSON.stringify(auto));
      if (!user.masquee) ko('A2 colonne masquée par l\'utilisateur réaffichée : ' + JSON.stringify(user));
    } catch (e) { ko('A2 essai impossible : ' + e.message); }
    if (!/function rall\(\)\{_fosseAuto\(\);/.test(html)) ko('A2 rall() n\'appelle pas _fosseAuto (restauration, fusion du fichier, autre poste)');
    // [DIV-2] J1 : toggleCol ne retire la note que pour la case d'« Install. sept. » (essai exécuté en 3y) ; « Tout afficher » la retire toujours
    if (html.indexOf('function toggleCol(tab,ci){if(((COLS[tab]||[])[ci]||{}).f==="fosseSept")_fosseAutoOte(tab);') < 0 || html.indexOf('onclick="_fosseAutoOte(') < 0) ko('A2 un geste de l\'utilisateur sur la colonne Install. sept. ne retire pas l\'onglet de la note');
    if (!/if\(auto\.length\)ecr\("crmpro-cols-fosse-auto"/.test(html)) ko('A2 l\'étape fosse-masq ne note pas les onglets qu\'elle masque');
  }
  // A3
  const um = accol('function _updModalOpen(');
  if (!um) ko('A3 _updModalOpen introuvable');
  else {
    try {
      const present = (sels) => { const c = { console, document: { getElementById: (id) => (sels.indexOf('#' + id) >= 0 ? {} : null),
        querySelector: (s) => (s.split(',').some((x) => sels.indexOf(x.trim()) >= 0) ? {} : null),
        // formulaire « ajouter une demande » : champs dem-f-…, remplis (« tapé ») ou laissés à leurs valeurs de départ
        querySelectorAll: (s) => (/dem-f-/.test(s) ? (sels.indexOf('dem-f tapé') >= 0 ? [{ type: 'date', value: '2026-12-05' }, { type: 'text', value: 'Marie' }] : (sels.indexOf('dem-f vide') >= 0 ? [{ type: 'date', value: '2026-12-05' }, { type: 'text', value: '' }] : [])) : []) } };
        vm.createContext(c); vm.runInContext(um + '\nthis.r=_updModalOpen();', c); return c.r; };
      const EDIT = ['.cond-menu', '#ie-notes-ov', 'td .iinp', 'td.editing', '.todo-row input[type=text]', '#acte-pick-ov', 'dem-f tapé'];
      const pas = EDIT.filter((s) => !present([s]));
      if (pas.length) ko('A3 le compte à rebours ne compte pas : ' + pas.join(', '));
      if (present([]) || present(['td.ei', '.todo-row input[type=checkbox]', 'dem-f vide'])) ko('A3 le compte à rebours attend sans saisie ouverte (case de demande au repos, case de tâche, formulaire de demande vide)');
    } catch (e) { ko('A3 essai impossible : ' + e.message); }
    const sv = accol('function _updSaveAndInstall('), vs = accol('function _updValideSaisies(');
    if (!vs || !sv || sv.indexOf('_updValideSaisies()') < 0 || !/_updValideSaisies\(\); \/\/ \[DIV-1\] A3 — bulles encore ouvertes/.test(html)) ko('A3 _updValideSaisies absente ou non appelée par la sauvegarde finale et avant l\'installation');
    const reperes = ['overlay.id="ie-notes-ov";btnSave.setAttribute("data-upd-ok","1")', "saveDate.setAttribute('data-upd-ok','1')", "btnOk.setAttribute('data-upd-ok','1')", "ov.id='acte-pick-ov'"];
    const manquent = reperes.filter((x) => html.indexOf(x) < 0);
    if (manquent.length) ko('A3 repères absents sur les bulles : ' + manquent.join(' ; '));
  }
  if (!k) ok('Affichage [DIV-1] : A1 a) ' + r.pannes + ' pannes de stockage simulées, aucune étape à moitié ni faite deux fois ; c) sans panne, mêmes écritures qu\'avant, rejouer ne change rien ; b) filtre sans case ignoré ; A2 colonne masquée d\'office réaffichée, masquée par l\'utilisateur gardée ; A3 micro-éditeurs et bulles comptés, sauvegarde finale par leur bouton (essais exécutés + présence)');
})();

// ── 3w. Sauvegarde : le retrait des exemples ne bloque plus les sauvegardes ([DIV-1] S4) ──
// Le gestionnaire « save-json » est EXTRAIT de electron-app/main.js (avec ses aides) et exécuté sur un disque simulé.
// a) fichier de poste neuf (exemples seuls, > 2 000 octets) → exemples retirés d'un coup : acceptée, et les trois
//    sauvegardes suivantes aussi ; b) cas d'origine de la garde (v0.3.41) : vraies fiches, puis base vidée ou fiches
//    d'exemple seules (semis refait) → refusée, fichier intact ; c) le message de refus dit quoi faire.
const _essaiGarde = (async () => {
  const MJ = path.join(ROOT, 'electron-app', 'main.js');
  const src = fs.readFileSync(MJ, 'utf8').replace(/\r\n/g, '\n');
  const accolM = (debut) => { const k = src.indexOf(debut); if (k < 0) return null; let i = src.indexOf('{', k), d = 0, j = i;
    for (; j < src.length; j++) { const ch = src[j]; if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; } } return src.substring(k, j + 1); };
  const ligneM = (debut) => { const k = src.indexOf(debut); return k < 0 ? '' : src.substring(k, src.indexOf('\n', k)); };
  let k = 0; const ko = (m) => { fail('Sauvegarde [DIV-1] : ' + m); k++; };
  try {
    const h = accolM("ipcMain.handle('save-json'");
    if (!h) throw new Error("gestionnaire save-json introuvable dans main.js");
    const aides = [ligneM('const CRM_TABS'), accolM('function _isHealthyBackupContent('), ligneM('const EXEMPLE_NOTE'),
      accolM('function _octetsSansExemples('), accolM('function _MSG_CHUTE(')].filter(Boolean).join('\n');
    const disque = {};
    const fsM = { existsSync: (p) => p in disque || p === 'D', mkdirSync: () => {}, readFileSync: (p) => { if (!(p in disque)) throw new Error('absent'); return disque[p]; },
      writeFileSync: (p, t) => { disque[p] = String(t); }, statSync: (p) => ({ size: Buffer.byteLength(disque[p], 'utf8') }),
      unlinkSync: (p) => { delete disque[p]; }, renameSync: (a, b) => { disque[b] = disque[a]; delete disque[a]; } };
    let fn = null; const ipcMain = { handle: (n, f) => { fn = f; } };
    new Function('fs', 'ipcMain', 'AUTOSAVE_DIR', 'AUTOSAVE_PATH', '_backupBeforeOverwrite', 'Buffer', aides + '\n' + h + ');')(fsM, ipcMain, 'D', 'F', () => {}, Buffer);
    const EXN = 'EXEMPLE — supprime cette fiche après avoir parcouru l\'app';
    const ex = (i) => ({ id: 'ex' + i, prenom: 'Exemple' + i, nom: 'Fictif', telephone: '514-555-01' + i, adresse: i + ' rue Imaginaire, Longueuil', notes: EXN, inspection: '2027-01-0' + (i % 9 + 1) });
    const vrai = (i) => ({ id: 'v' + i, prenom: 'Vrai' + i, nom: 'Client', telephone: '418-555-' + (1000 + i), adresse: i + ' rue des Vrais, Québec', notes: 'vraie note de suivi ' + i });
    const base = (o) => JSON.stringify(Object.assign({ version: 1, cp: [], vp: [], a: [], pa: [], v: [], demandes: [], courtiers: [] }, o), null, 2);
    // a) poste neuf : exemples seuls, puis retirés d'un coup, puis trois sauvegardes
    disque.F = base({ cp: [0, 1].map(ex), vp: [2, 3].map(ex), a: [4, 5].map(ex), pa: [6, 7, 8, 9].map(ex), v: [10, 11].map(ex), demandes: [12, 13].map(ex) });
    const taille0 = Buffer.byteLength(disque.F);
    if (taille0 <= 2000) throw new Error('fichier d\'exemples trop petit pour l\'essai (' + taille0 + ')');
    const reels = [];
    let r = await fn(null, base({}));
    if (!r.ok) ko('a) exemples retirés d\'un coup : sauvegarde refusée (' + taille0 + ' octets → vide) — ' + r.error);
    for (let n = 1; n <= 3; n++) { reels.push(vrai(n)); r = await fn(null, base({ cp: reels.slice() }));
      if (!r.ok || JSON.parse(disque.F).cp.length !== n) { ko('a) sauvegarde ' + n + ' après le retrait des exemples refusée ou non écrite'); break; } }
    // a) bis : un vrai client garde un exemple (désigné) et en retire d'autres
    disque.F = base({ cp: [vrai(1)], v: [10, 11].map(ex), pa: [6, 7, 8, 9].map(ex), demandes: [12, 13].map(ex) });
    r = await fn(null, base({ cp: [vrai(1)], v: [ex(10)] }));
    if (!r.ok) ko('a) retrait partiel des exemples à côté d\'une vraie fiche refusé');
    // b) cas d'origine : 40 vraies fiches, puis base vidée / semis refait / moitié perdue
    const vrais = base({ cp: Array.from({ length: 40 }, (_, i) => vrai(i)) });
    const cas = [['base vidée', base({})], ['exemples seuls (semis refait)', base({ cp: [0, 1].map(ex), vp: [2, 3].map(ex), a: [4, 5].map(ex), pa: [6, 7, 8, 9].map(ex), v: [10, 11].map(ex), demandes: [12, 13].map(ex) })],
      ['13 vraies fiches sur 40, le reste en exemples', base({ cp: Array.from({ length: 13 }, (_, i) => vrai(i)).concat(Array.from({ length: 30 }, (_, i) => ex(i))) })]];
    let msg = '';
    for (const [nom, contenu] of cas) { disque.F = vrais; r = await fn(null, contenu);
      if (r.ok || disque.F !== vrais) ko('b) cas d\'origine non refusé : ' + nom); else msg = r.error; }
    disque.F = vrais; r = await fn(null, base({ cp: Array.from({ length: 30 }, (_, i) => vrai(i)) }));
    if (!r.ok) ko('b) baisse ordinaire (40 → 30 vraies fiches) refusée');
    // c) le message dit quoi faire
    if (!/rouvre l'app/.test(msg) || !/renomme le fichier CRM-Pro-autosauve\.json/.test(msg)) ko('c) le message de refus ne dit pas quoi faire : « ' + msg.slice(0, 120) + ' »');
    if (!k) ok('Sauvegarde [DIV-1] : garde extraite de main.js — exemples retirés d\'un coup acceptés (puis 3 sauvegardes), cas d\'origine refusé (base vidée, semis refait, vraies fiches perdues), message qui dit quoi faire');
  } catch (e) { ko('essai impossible : ' + e.message); }
})();

// ── 3x. Sauvegarde : un geste voulu passe la garde de taille ; le refus se voit ([DIV-2] V7) ──
// main.js : gestionnaire « save-json » EXTRAIT et exécuté sur un disque simulé — geste voulu accepté avec copie de
// l'ancien fichier ; cas d'origine refusé (chute:true) ; ancien appel (sans opts) inchangé ; signal mal formé ignoré.
// Page : pushUndo + writeAutoSave EXTRAITS — le signal n'est posé que par les étiquettes des gestes voulus et
// consommé par UNE écriture. Bandeau : _sauvRefus / _sauvRefusFin EXTRAITS sur un DOM simulé — un seul par épisode,
// fermé = pas de rappel, retiré à la sauvegarde réussie ; texte court, sans octets ni doublon. Présence : chaque geste
// voulu pose son étiquette APRÈS sa confirmation ; l'effacement lance une sauvegarde ; preload passe opts.
const _essaiDiv2 = (async () => {
  let k = 0; const ko = (m) => { fail('Sauvegarde [DIV-2] : ' + m); k++; };
  const ac = (src, debut) => { const i0 = src.indexOf(debut); if (i0 < 0) return null; let i = src.indexOf('{', i0), d = 0, j = i;
    for (; j < src.length; j++) { const ch = src[j]; if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; } } return src.substring(i0, j + 1); };
  const li = (src, debut) => { const i0 = src.indexOf(debut); return i0 < 0 ? '' : src.substring(i0, src.indexOf('\n', i0)); };
  // 1) main.js
  try {
    const src = fs.readFileSync(path.join(ROOT, 'electron-app', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
    const h = ac(src, "ipcMain.handle('save-json'");
    const aides = [li(src, 'const CRM_TABS'), ac(src, 'function _isHealthyBackupContent('), li(src, 'const EXEMPLE_NOTE'), ac(src, 'function _octetsSansExemples('),
      ac(src, 'function _MSG_CHUTE('), ac(src, 'function _copieAvantGeste(')].filter(Boolean).join('\n');
    const disque = {};
    const fsM = { existsSync: (p) => p in disque || p === 'D' || p === 'BK', mkdirSync: () => {}, readFileSync: (p) => { if (!(p in disque)) throw new Error('absent'); return disque[p]; },
      writeFileSync: (p, t) => { disque[p] = String(t); }, statSync: (p) => ({ size: Buffer.byteLength(disque[p], 'utf8') }), copyFileSync: (a, b) => { disque[b] = disque[a]; },
      unlinkSync: (p) => { delete disque[p]; }, renameSync: (a, b) => { disque[b] = disque[a]; delete disque[a]; } };
    let fn = null; const ipcMain = { handle: (n, f) => { fn = f; } };
    new Function('fs', 'ipcMain', 'AUTOSAVE_DIR', 'AUTOSAVE_PATH', 'BACKUP_DIR', 'path', '_backupBeforeOverwrite', 'Buffer', aides + '\n' + h + ');')(fsM, ipcMain, 'D', 'F', 'BK', { join: (a, b) => a + '/' + b }, () => {}, Buffer);
    const vrai = (i) => ({ id: 'v' + i, prenom: 'Vrai' + i, nom: 'Client', telephone: '418-555-' + (1000 + i), adresse: i + ' rue des Vrais, Québec', notes: 'vraie note de suivi ' + i });
    const base = (n) => JSON.stringify({ version: 1, cp: Array.from({ length: n }, (_, i) => vrai(i)), vp: [], a: [], pa: [], v: [], demandes: [] }, null, 2);
    const copies = () => Object.keys(disque).filter((p) => /^BK\/CRM-Pro-avant-import-/.test(p));
    const essai = async (n0, n1, opts) => { Object.keys(disque).forEach((p) => delete disque[p]); disque.F = base(n0); const r = await (opts === 'absent' ? fn(null, base(n1)) : fn(null, base(n1), opts));
      return { r, fichier: JSON.parse(disque.F).cp.length, copies: copies().map((p) => JSON.parse(disque[p]).cp.length) }; };
    let e = await essai(40, 0, { voulu: 'Effacer les dossiers clients' });
    if (!e.r.ok || e.fichier !== 0) ko('V1 geste voulu (40 → 0) refusé ou non écrit');
    if (e.copies.length !== 1 || e.copies[0] !== 40 || !e.r.copie) ko('V3 pas de copie de l\'ancien fichier (40 fiches) avant le geste voulu');
    e = await essai(20, 9, { voulu: 'Import JSON' }); if (!e.r.ok || e.fichier !== 9) ko('V1 restauration / Import JSON (20 → 9) refusé');
    e = await essai(40, 0, 'absent'); if (e.r.ok || e.fichier !== 40 || !e.r.chute || e.copies.length) ko('V2/V4 base vidée sans signal (ancien appel) non refusée, ou sans chute:true');
    e = await essai(20, 9, undefined); if (e.r.ok || e.fichier !== 20) ko('V4 ancien appel (20 → 9) n\'est plus refusé comme avant');
    for (const mal of [{ voulu: true }, { voulu: '' }, { voulu: 1 }, {}, null]) { e = await essai(40, 0, mal); if (e.r.ok) { ko('V2 signal mal formé accepté : ' + JSON.stringify(mal)); break; } }
    e = await essai(20, 11, undefined); if (!e.r.ok || e.copies.length) ko('V4 baisse ordinaire (20 → 11) refusée ou copiée');
    e = await essai(10, 30, { voulu: 'Ctrl+Z' }); if (!e.r.ok || e.copies.length) ko('V3 la base qui regrossit (Ctrl+Z) n\'est pas acceptée sans copie');
  } catch (er) { ko('main.js : essai impossible : ' + er.message); }
  // 2) page : signal posé par les seuls gestes voulus, consommé par UNE écriture
  try {
    const H = html.replace(/\r\n/g, '\n');
    const si = li(H, 'function pushUndo(label){'), w = ac(H, 'async function writeAutoSave(');
    if (!si || !w) throw new Error('pushUndo ou writeAutoSave introuvable');
    const appels = [];
    const ctx = new Function('window', 'showSaveStatus', '_sauvRefus', '_sauvRefusFin', 'var _sauvVoulue=null,_autoDir=null,TABS=["cp"],db={cp:[]},THR={},UNDO=[],UNDO_MAX=10,_sauvRefusEpisode=false,toast=function(){};' /* [SAUV-2] writeAutoSave lit l'épisode et annonce la copie */ + si + '\n' + w +
      '\nreturn {si:pushUndo,w:writeAutoSave,get:function(){return _sauvVoulue;}};')(
      { electronAPI: { saveJSON: (j, o) => { appels.push(o); return Promise.resolve({ ok: true, time: '' }); } } }, () => {}, () => {}, () => {});
    const voulus = ['Effacer les dossiers clients', 'Import JSON', "Annuler l'import contacts.csv", 'Suppression', 'Suppression demande', 'Suppression template', 'Suppr courtier', 'Suppr tâche'];
    const autres = ['Import Centris', 'Modifier', 'Montant/rétribution', 'Promesse retirée', 'Pancarte retirée', 'Import JSON bis', 'Effacer', '', undefined];
    for (const l of voulus) { appels.length = 0; ctx.si(l); await ctx.w(); await ctx.w();
      if (!appels[0] || appels[0].voulu !== l || appels[1] !== undefined) { ko('V2 « ' + l + ' » : signal non posé, ou pas consommé par une seule écriture'); break; } }
    for (const l of autres) { appels.length = 0; ctx.si(l); await ctx.w(); if (appels[0] !== undefined) { ko('V2 « ' + l + ' » pose le signal'); break; } }
  } catch (er) { ko('page : essai impossible : ' + er.message); }
  // 3) bandeau
  try {
    const H = html.replace(/\r\n/g, '\n');
    const code = [li(H, 'var _sauvOkHeure='), ac(H, 'function _sauvRefusTexte('), ac(H, 'function _sauvRefus('), ac(H, 'function _sauvRefusFin('), ac(H, 'function _sauvOuvrirDossier(')].join('\n');
    const corps = [];
    const el = (tag) => { const o = { tag, style: {}, children: [], attrs: {}, parentNode: null, textContent: '', setAttribute(a, v) { this.attrs[a] = v; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; }, removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; } }; return o; };
    const body = el('body');
    const document = { createElement: el, body, getElementById: (id) => body.children.find((c) => c.id === id) || null };
    const ouverts = [];
    const B = new Function('document', 'window', code + '\nreturn {r:_sauvRefus,f:_sauvRefusFin,t:_sauvRefusTexte};')(document,
      { electronAPI: { openExternal: (u) => { ouverts.push(u); }, getAutosavePath: () => Promise.resolve('C:\\Users\\X\\Mon dossier #1\\CRM-Pro-autosauve.json') } });
    const nb = () => body.children.filter((c) => c.id === 'save-refus-banner').length;
    B.r(); B.r(); B.r();
    if (nb() !== 1) ko('V5 bandeau : ' + nb() + ' au lieu d\'un seul pour un épisode');
    const ban = document.getElementById('save-refus-banner');
    const txt = ban ? ban.children.map((c) => c.textContent).join(' ') : '';
    if (/octets/.test(txt) || /Erreur sauvegarde/.test(txt) || /refusée : le fichier/.test(txt)) ko('V5 texte avec octets ou doublon');
    if (!/intact/.test(txt) || !/Ferme et rouvre/.test(txt) || !/renomme le fichier CRM-Pro-autosauve\.json/.test(txt) || !/modifications faites depuis/.test(txt)) ko('V5 le texte ne dit pas : fichier intact, quoi faire dans les deux cas, ce que la relance fait perdre');
    if (txt.split(/\s+/).length > 76) ko('V5 texte trop long : ' + txt.split(/\s+/).length + ' mots'); // [SAUV-3] S5 : l exemple de nom ajoute 4 mots
    const bt = ban && ban.children.find((c) => c.attrs['data-sauv-dossier']), x = ban && ban.children.find((c) => c.attrs['data-sauv-fermer']);
    if (!bt || !x) ko('V6 bouton « Ouvrir le dossier » ou bouton Fermer absent');
    else { bt.onclick(); await new Promise((r) => setTimeout(r, 0));
      if (ouverts[0] !== 'file:///C:/Users/X/Mon%20dossier%20%231') ko('V6 le bouton n\'ouvre pas le dossier de sauvegarde : ' + ouverts[0]);
      x.onclick(); B.r(); if (nb() !== 0) ko('V5 bandeau fermé puis réaffiché à la sauvegarde automatique suivante (rappel)'); }
    B.f(); B.r(); if (nb() !== 1) ko('V5 après une sauvegarde réussie, un nouveau refus ne montre pas le bandeau');
    B.f(); if (nb() !== 0) ko('V5 le bandeau reste après une sauvegarde réussie');
  } catch (er) { ko('bandeau : essai impossible : ' + er.message); }
  // 4) présence : étiquettes après confirm, effacement écrit, consommation dans writeAutoSave, preload
  try {
    const H = html.replace(/\r\n/g, '\n');
    // [FIN-1a] pushUndo lit d'abord le signal précédent (un « Effacer » pas encore écrit), puis pose le sien : on cherche la pose sur SA ligne.
    if (((H.match(/^function pushUndo\(label\)\{.*$/m) || [''])[0]).indexOf("if(/^(Suppression|Suppr |Import JSON$|Annuler l'import |Effacer les dossiers clients$)/.test(String(label||'')))_sauvVoulue=String(label);") < 0) ko('V1 pushUndo ne pose pas le signal');
    if (!/var snap=UNDO\.pop\(\);_sauvVoulue='Ctrl\+Z';/.test(H)) ko('V1 Ctrl+Z ne pose pas le signal');
    const rc = ac(H, 'function _resetConfirm(') || ''; if (rc.indexOf('scheduleAutoSave(); // [DIV-2] V1') < 0) ko('V1 « Effacer les dossiers clients » ne lance pas de sauvegarde');
    const apres = [['function _applyRestorePayload(', 'if(!confirm(msg))return false;', 'pushUndo("Import JSON")'], ['function _impAnnulerLot(', 'if(!confirm(msg))return;', "pushUndo(\"Annuler l'import "]];
    apres.forEach(([f, cf, pu]) => { const b = ac(H, f) || ''; const i = b.indexOf(cf), j = b.indexOf(pu); if (i < 0 || j < 0 || j < i) ko('V2 ' + f + ' : l\'étiquette n\'est pas posée après la confirmation'); });
    const w = ac(H, 'async function writeAutoSave(') || ''; if (w.indexOf('var _voulu=_sauvVoulue;_sauvVoulue=null;') < 0 || w.indexOf('_sauvRefus();') < 0 || w.indexOf('_sauvRefusFin();') < 0) ko('V5 writeAutoSave ne consomme pas le signal ou ne pilote pas le bandeau');
    const pl = fs.readFileSync(path.join(ROOT, 'electron-app', 'preload.js'), 'utf8');
    if (pl.indexOf("saveJSON: (jsonString, opts) => ipcRenderer.invoke('save-json', jsonString, opts)") < 0) ko('V4 preload ne passe pas opts (saveJSON(jsonString) doit rester valide)');
  } catch (er) { ko('présence : ' + er.message); }
  if (!k) ok('Sauvegarde [DIV-2] : geste voulu accepté avec copie, cas d\'origine refusé, ancien appel inchangé, signal consommé par une seule écriture, bandeau unique par épisode avec bouton du dossier');
})();

// ── 3y. Affichage : Install. sept. garde son retour automatique ; heure limite ; montant non validé d'office ([DIV-2] J5) ──
// J1 exécuté (toggleCol + _fosseAutoOte extraits) ; J3 exécuté (_updValideSaisies extraite, DOM simulé) ; J2 et J4 :
// contrôles de présence (texte du bandeau, heure envoyée par main.js avec repli côté page, délai inchangé ; toast).
(() => {
  let k = 0; const ko = (m) => { fail('Affichage [DIV-2] : ' + m); k++; };
  const H = html.replace(/\r\n/g, '\n');
  const ac = (debut) => { const i0 = H.indexOf(debut); if (i0 < 0) return null; let i = H.indexOf('{', i0), d = 0, j = i;
    for (; j < H.length; j++) { const ch = H[j]; if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; } } return H.substring(i0, j + 1); };
  const li = (debut) => { const i0 = H.indexOf(debut); return i0 < 0 ? '' : H.substring(i0, H.indexOf('\n', i0)); };
  // J1
  try {
    const code = li('function toggleCol(tab,ci){') + '\n' + ac('function _fosseAutoOte(');
    const essai = (champ) => { const st = { 'crmpro-cols-fosse-auto': '["pa","pa-en-vente"]' };
      const r = new Function('localStorage', 'COLS', 'COL_VIS', 'applyColVisCSS', 'buildHeaders', 'updateStickyOffsets',
        'var _fosseAutoTabs=["pa","pa-en-vente"];' + code + '\nvar ci=COLS.pa.findIndex(function(c){return c.f===' + JSON.stringify(champ) + ';});toggleCol("pa",ci);toggleCol("pa",ci);return _fosseAutoTabs.slice();')(
        { getItem: (x) => st[x] || null, setItem: (x, v) => { st[x] = String(v); }, removeItem: (x) => { delete st[x]; } },
        { pa: [{ f: 'prenom' }, { f: 'telephone' }, { f: 'fosseSept' }, { f: 'testEau' }] }, { pa: [2] }, () => {}, () => {}, () => {});
      return { tabs: r, note: st['crmpro-cols-fosse-auto'] || null }; };
    const autre = essai('telephone'), eau = essai('testEau'), fosse = essai('fosseSept');
    if (autre.tabs.indexOf('pa') < 0 || eau.tabs.indexOf('pa') < 0) ko('J1 une autre case du menu Colonnes efface la note « masquée d\'office » : ' + JSON.stringify([autre, eau]));
    if (fosse.tabs.indexOf('pa') >= 0 || fosse.note !== '["pa-en-vente"]') ko('J1 la case d\'Install. sept. n\'efface plus la note : ' + JSON.stringify(fosse));
    if (H.indexOf('onclick="_fosseAutoOte(') < 0) ko('J1 « Tout afficher » n\'efface plus la note');
  } catch (e) { ko('J1 essai impossible : ' + e.message); }
  // J3
  try {
    const vs = ac('function _updValideSaisies(');
    const clics = [];
    const bt = (nom, attrs, cls) => ({ nom, attrs, cls, click: () => clics.push(nom) });
    const tous = [bt('notes', { 'data-upd-ok': '1' }, ''), bt('condition', { 'data-upd-ok': '1' }, ''), bt('tache', { 'data-upd-ok': '1' }, ''), bt('montant', {}, 'mny-pop-ok')];
    const document = { querySelectorAll: (sel) => tous.filter((b) => sel.split(',').some((s) => { s = s.trim(); const m = /^\[([a-z-]+)\]$/.exec(s);
      return m ? b.attrs[m[1]] !== undefined : (s[0] === '.' && b.cls.split(' ').indexOf(s.slice(1)) >= 0); })) };
    new Function('document', vs + '\n_updValideSaisies();')(document);
    if (clics.indexOf('montant') >= 0) ko('J3 la bulle du montant est validée d\'office à l\'installation');
    if (['notes', 'condition', 'tache'].some((n) => clics.indexOf(n) < 0)) ko('J3 Notes, date d\'une condition ou tâche ne sont plus validées : ' + clics.join(','));
    if (H.indexOf("pop.className='cond-menu open mny-pop'") < 0 || !/function _updModalOpen\(\)[\s\S]{0,1500}querySelector\('\.cond-menu,/.test(H)) ko('J3 la bulle du montant ne retient plus le compte à rebours');
  } catch (e) { ko('J3 essai impossible : ' + e.message); }
  // J2 (présence)
  try {
    const mj = fs.readFileSync(path.join(ROOT, 'electron-app', 'main.js'), 'utf8');
    if (mj.indexOf("sendUpdateStatus('force-install', { version: info.version, seconds: delaySec, limite: Date.now() + 10 * 60 * 1000 });") < 0) ko('J2 main.js n\'envoie pas l\'heure limite avec force-install');
    if (!/\}, 10 \* 60 \* 1000\);\r?\n\}\);/.test(mj)) ko('J2 le délai de 10 minutes de main.js a changé');
    if (H.indexOf("_updLimite=(d&&typeof d.limite==='number'&&d.limite>0)?d.limite:(Date.now()+10*60*1000);") < 0) ko('J2 pas de repli côté page quand l\'heure manque');
    if (H.indexOf("dès que tu auras terminé ta saisie, au plus tard à '+esc(_lim)+'. Enregistre avant.") < 0 || H.indexOf('terminé ton formulaire (Enregistrer ou Annuler)') >= 0) ko('J2 le bandeau d\'attente ne dit pas l\'heure limite ni « saisie »');
  } catch (e) { ko('J2 ' + e.message); }
  // J4 (présence)
  if (H.indexOf('toast("Install. sept. réaffichée"+(_nomO?" dans "+_nomO:"")+" : des fiches y ont une date");') < 0) ko('J4 le toast du retour de colonne ne dit pas pourquoi');
  if (!k) ok('Affichage [DIV-2] : J1 seule la case d\'Install. sept. efface la note (essai) ; J3 montant non validé d\'office, les autres bulles oui (essai) ; J2 heure limite dans le bandeau ; J4 toast qui dit pourquoi');
})();

// ── 3z. Sauvegarde : un refus ne cède plus à une suppression unitaire ; copie d'avant toujours faite, annoncée, datée du jour ([SAUV-2] G8) ──
// Essais EXÉCUTÉS : vrais gestionnaires save-json et backup-now, vraies _copieAvantGeste et _backupBeforeOverwrite de main.js
// sur un disque simulé (dates de fichier comprises) ; vraies pushUndo / undo / writeAutoSave / _sauvRefus* /
// _sauvVoulueAvant / _sauvVoulueApres de la page. G1 refus tenu, G2 signal effacé par une suppression reçue, G4 copie
// de l'effacement toujours faite et pas de double copie, G5 copies datées de maintenant, G7 gestes voulus et ancien appel.
const _essaiSauv2 = (async () => {
  let k = 0; const ko = (m) => { fail('Sauvegarde [SAUV-2] : ' + m); k++; };
  const ac = (src, debut) => { const i0 = src.indexOf(debut); if (i0 < 0) return null; let i = src.indexOf('{', i0), d = 0, j = i;
    for (; j < src.length; j++) { const ch = src[j]; if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; } } return src.substring(i0, j + 1); };
  const li = (src, debut) => { const i0 = src.indexOf(debut); return i0 < 0 ? '' : src.substring(i0, src.indexOf('\n', i0)); };
  try {
    const mj = fs.readFileSync(path.join(ROOT, 'electron-app', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
    const H = html.replace(/\r\n/g, '\n');
    const hSave = ac(mj, "ipcMain.handle('save-json'"), hNow = ac(mj, "ipcMain.handle('backup-now'");
    const aidesM = [li(mj, 'const CRM_TABS'), ac(mj, 'function _isHealthyBackupContent('), li(mj, 'const EXEMPLE_NOTE'), ac(mj, 'function _octetsSansExemples('),
      ac(mj, 'function _MSG_CHUTE('), ac(mj, 'function _copieAvantGeste('), ac(mj, 'function _backupBeforeOverwrite(')];
    const pageF = [li(H, 'var _sauvVoulue='), li(H, 'function pushUndo(label){'), li(H, 'function undo(){'), ac(H, 'async function writeAutoSave('), li(H, 'var _sauvOkHeure='),
      ac(H, 'function _sauvRefusTexte('), ac(H, 'function _sauvRefus('), ac(H, 'function _sauvRefusFin(')];
    // sur un code sans [SAUV-2] : fonctions de G2 absentes → remplaçants sans effet (l'essai G2 échoue à sa place)
    pageF.push(ac(H, 'function _sauvVoulueAvant(') || 'function _sauvVoulueAvant(){return null;}', ac(H, 'function _sauvVoulueApres(') || 'function _sauvVoulueApres(){}');
    if (!hSave || !hNow || aidesM.some((x) => !x) || pageF.some((x) => !x)) throw new Error('fonctions introuvables (save-json, backup-now, _copieAvantGeste, _backupBeforeOverwrite, writeAutoSave…)');
    const JOUR = 86400000;
    const monter = () => {
      let horloge = Date.now();
      const disque = {}; // chemin → { t, m }
      const fsM = { existsSync: (p) => p in disque || p === 'D' || p === 'BK', mkdirSync: () => {},
        readFileSync: (p) => { if (!(p in disque)) throw new Error('absent'); return disque[p].t; },
        writeFileSync: (p, t) => { disque[p] = { t: String(t), m: horloge }; }, statSync: (p) => ({ size: Buffer.byteLength(disque[p].t, 'utf8'), mtimeMs: disque[p].m }),
        copyFileSync: (a, b) => { disque[b] = { t: disque[a].t, m: disque[a].m }; }, // comme le vrai : garde la date de la source
        utimesSync: (p, at, mt) => { disque[p].m = +mt; }, unlinkSync: (p) => { delete disque[p]; },
        renameSync: (a, b) => { disque[b] = disque[a]; delete disque[a]; },
        readdirSync: (d) => Object.keys(disque).filter((p) => p.indexOf(d + '/') === 0).map((p) => p.slice(d.length + 1)) };
      const RealDate = Date;
      const FDate = function (...a) { return a.length ? new RealDate(...a) : new RealDate(horloge); }; FDate.now = () => horloge;
      const ipc = {}; const ipcMain = { handle: (n, f) => { ipc[n] = f; } };
      new Function('fs', 'ipcMain', 'AUTOSAVE_DIR', 'AUTOSAVE_PATH', 'BACKUP_DIR', 'BACKUP_KEEP_DAYS', 'path', 'Buffer', 'Date',
        'let _backupDoneThisSession=false;\n' + aidesM.join('\n') + '\n' + hSave + ');\n' + hNow + ');\nipcMain.handle("_reset",function(){_backupDoneThisSession=false;});')(
        fsM, ipcMain, 'D', 'D/CRM-Pro-autosauve.json', 'BK', 14, { join: (a, b) => a + '/' + b }, Buffer, FDate);
      const toasts = [], corps = [];
      const el = () => ({ style: {}, setAttribute() {}, appendChild() {}, parentNode: null });
      const document = { getElementById: (id) => corps.find((x) => x.id === id) || null, createElement: el, body: { appendChild: (x) => { x.parentNode = { removeChild: () => { corps.splice(corps.indexOf(x), 1); } }; corps.push(x); } } };
      const P = new Function('window', 'document', 'toast', 'showSaveStatus', '_syncOn', 'sdb', 'rall',
        'var _autoDir=null,TABS=["cp","vp","a","pa","v","ac","vc"],db={},THR={},UNDO=[],UNDO_MAX=10;TABS.forEach(function(t){db[t]=[];});\n' + pageF.join('\n') +
        '\nreturn {db:function(){return db;},pushUndo:pushUndo,undo:undo,w:writeAutoSave,av:_sauvVoulueAvant,ap:_sauvVoulueApres,sig:function(){return _sauvVoulue;},ep:function(){return _sauvRefusEpisode;}};')(
        { electronAPI: { saveJSON: (j, o) => ipc['save-json'](null, j, o) } }, document, (m) => toasts.push(String(m)), () => {}, () => false, () => {}, () => {});
      const vrai = (i) => ({ id: 'v' + i, prenom: 'Vrai' + i, nom: 'Client', telephone: '418-555-' + (1000 + i), adresse: i + ' rue des Vrais, Québec', notes: 'vraie note de suivi ' + i });
      const fichier = () => (disque['D/CRM-Pro-autosauve.json'] ? JSON.parse(disque['D/CRM-Pro-autosauve.json'].t).cp.length : -1);
      const copies = () => Object.keys(disque).filter((p) => /^BK\/CRM-Pro-avant-import-/.test(p));
      const bandeau = () => !!document.getElementById('save-refus-banner');
      return { P, ipc, disque, toasts, vrai, fichier, copies, bandeau, avance: (ms) => { horloge += ms; }, now: () => horloge };
    };
    // G1 — refus, puis suppression d'UNE fiche, puis Ctrl+Z : le refus tient, le bandeau reste ; Import JSON passe
    {
      const E = monter(); const db = E.P.db();
      for (let i = 0; i < 40; i++) db.cp.push(E.vrai(i)); await E.P.w();
      db.cp = db.cp.slice(0, 8); E.P.db().cp = db.cp; await E.P.w(); // fondue par erreur
      const r0 = [E.fichier(), E.bandeau()];
      E.P.pushUndo('Suppression'); E.P.db().cp.pop(); await E.P.w();
      const r1 = [E.fichier(), E.bandeau(), E.copies().length];
      E.P.pushUndo('Modifier'); E.P.db().cp[0].notes = 'x'; E.P.undo(); await E.P.w();
      const r2 = [E.fichier(), E.bandeau()];
      E.P.pushUndo('Import JSON'); E.P.db().cp = E.P.db().cp.slice(0, 5); await E.P.w();
      const r3 = [E.fichier(), E.bandeau(), E.copies().length, E.toasts.some((t) => /Copie de ton fichier d’avant gardée : Paramètres → Sauvegarde → Restaurer une sauvegarde/.test(t))]; // [SAUV-3] S3 : chemin complet
      if (JSON.stringify(r0) !== '[40,true]') ko('G1 base fondue par erreur non refusée : ' + JSON.stringify(r0));
      if (JSON.stringify(r1) !== '[40,true,0]') ko('G1 pendant un refus, la suppression d\'UNE fiche fait passer la base fondue : fichier, bandeau, copies = ' + JSON.stringify(r1));
      if (JSON.stringify(r2) !== '[40,true]') ko('G1 pendant un refus, un Ctrl+Z fait passer la base fondue : ' + JSON.stringify(r2));
      if (JSON.stringify(r3) !== '[5,false,1,true]') ko('G1 pendant un refus, Import JSON (« je veux cette base-là ») ne passe pas, sans copie ou sans annonce : ' + JSON.stringify(r3));
      // hors épisode : comme en 0912bb5 (une suppression voulue qui fait fondre passe, avec copie annoncée)
      const F = monter(); for (let i = 0; i < 40; i++) F.P.db().cp.push(F.vrai(i)); await F.P.w();
      F.P.pushUndo('Suppression'); F.P.db().cp = F.P.db().cp.slice(0, 9); await F.P.w();
      if (F.fichier() !== 9 || F.copies().length !== 1 || F.bandeau()) ko('G1 hors épisode, une suppression voulue n\'est plus acceptée comme avant (avec copie) : fichier ' + F.fichier());
    }
    // G2 — une suppression reçue entre le geste et l'écriture efface le signal
    {
      const E = monter(); for (let i = 0; i < 40; i++) E.P.db().cp.push(E.vrai(i)); await E.P.w();
      E.P.pushUndo('Suppression'); E.P.db().cp.pop();
      const ops = E.P.db().cp.slice(0, 30).map((r) => ({ op: 'del', c: 'cp', id: r.id })).concat([{ op: 'del', c: 'cp', id: 'absente' }]);
      const l = E.P.av(ops); const ids = ops.map((o) => o.id); E.P.db().cp = E.P.db().cp.filter((r) => ids.indexOf(r.id) < 0); E.P.ap(l);
      const sig = E.P.sig(); await E.P.w();
      if (sig !== null || E.fichier() !== 40 || !E.bandeau()) ko('G2 le signal survit à une suppression reçue (signal ' + sig + ', fichier ' + E.fichier() + ', bandeau ' + E.bandeau() + ')');
      const F = monter(); F.P.db().cp.push(F.vrai(1)); F.P.pushUndo('Suppression'); const l2 = F.P.av([{ op: 'del', c: 'cp', id: 'absente' }]); F.P.ap(l2);
      if (F.P.sig() !== 'Suppression') ko('G2 une suppression reçue qui ne retire rien efface le signal');
      const pull = ac(H, 'async function _syncPull('), cpull = ac(H, 'async function _collabPull(');
      if (!/_sauvVoulueAvant\(allOps\)[\s\S]{0,200}_syncApplyOps\(db,_syncMeta,allOps[^\n]*\n\s*_sauvVoulueApres\(_sv\)/.test(pull || '')) ko('G2 _syncPull ne relève pas les suppressions reçues autour de _syncApplyOps');
      if (!/_sauvVoulueAvant\(filtered\)[\s\S]{0,200}_syncApplyOps\(db,st\.meta,filtered[^\n]*\n\s*_sauvVoulueApres\(_sv\)/.test(cpull || '')) ko('G2 _collabPull ne relève pas les suppressions reçues autour de _syncApplyOps');
    }
    // G4 — effacement : copie TOUJOURS faite (gabarits gardés, petite base) et annoncée ; restauration : pas de double copie
    {
      // gabarits volumineux gardés (dans l'app ET dans le fichier) : la chute est petite, la garde ne joue pas
      const E = monter(); for (let i = 0; i < 20; i++) E.P.db().cp.push(E.vrai(i));
      E.P.db().templates = Array.from({ length: 6 }, (_, i) => ({ id: 't' + i, corps: 'Bonjour, voici un gabarit de courriel assez long. '.repeat(40) })); await E.P.w();
      E.P.pushUndo('Effacer les dossiers clients'); E.P.db().cp = []; await E.P.w();
      const c1 = E.copies(); const r1 = [E.fichier(), c1.length, c1.length ? JSON.parse(E.disque[c1[0]].t).cp.length : -1, E.toasts.filter((t) => /Copie de ton fichier d’avant gardée/.test(t)).length];
      if (JSON.stringify(r1) !== '[0,1,20,1]') ko('G4 « Effacer » sans chute (gabarits gardés) : fichier, copies, fiches dans la copie, annonces = ' + JSON.stringify(r1));
      const F = monter(); for (let i = 0; i < 3; i++) F.P.db().cp.push(F.vrai(i)); await F.P.w();
      F.P.pushUndo('Effacer les dossiers clients'); F.P.db().cp = []; await F.P.w();
      if (F.fichier() !== 0 || F.copies().length !== 1) ko('G4 « Effacer » d\'une petite base (≤ 2 000 octets) sans copie : copies ' + F.copies().length);
      // restauration : backup-now (copie d'avant) puis écriture voulue qui fait fondre → une seule copie, pas d'annonce en double
      const G = monter(); for (let i = 0; i < 40; i++) G.P.db().cp.push(G.vrai(i)); await G.P.w();
      const bk = await G.ipc['backup-now'](); G.P.pushUndo('Import JSON'); G.P.db().cp = G.P.db().cp.slice(0, 9); await G.P.w();
      if (!bk.ok || G.fichier() !== 9 || G.copies().length !== 1 || G.toasts.some((t) => /Copie de ton fichier/.test(t))) ko('G4 restauration : double copie ou annonce en double (copies ' + G.copies().length + ', fichier ' + G.fichier() + ')');
    }
    // G5 — copies datées du moment où elles sont faites : 15 jours sans ouvrir l'app, puis une sauvegarde
    {
      const E = monter(); for (let i = 0; i < 10; i++) E.P.db().cp.push(E.vrai(i)); await E.P.w();
      Object.keys(E.disque).filter((p) => p.indexOf('BK/') === 0).forEach((p) => delete E.disque[p]);
      E.disque['D/CRM-Pro-autosauve.json'].m = E.now() - 15 * JOUR; await E.ipc._reset();
      E.P.db().cp.push(E.vrai(99)); await E.P.w();
      const q = Object.keys(E.disque).filter((p) => /^BK\/CRM-Pro-autosauve-/.test(p));
      if (q.length !== 1 || E.disque[q[0]].m < E.now() - JOUR) ko('G5 la copie quotidienne faite après 15 jours sans ouvrir l\'app est supprimée ou mal datée : ' + q.length);
      E.P.pushUndo('Effacer les dossiers clients'); E.P.db().cp = []; E.disque['D/CRM-Pro-autosauve.json'].m = E.now() - 20 * JOUR; await E.P.w();
      const c = E.copies(); if (c.length !== 1 || E.disque[c[0]].m < E.now() - JOUR) ko('G5 la copie d\'avant un geste porte la date du fichier source (rotation de 14 jours sur cette date)');
      const n = await E.ipc['backup-now'](); if (!n.ok || E.disque['BK/' + n.file].m < E.now() - JOUR) ko('G5 la copie de backup-now porte la date du fichier source');
    }
    // G7 — base vidée par erreur refusée ; trois gestes voulus de [DIV-2] passent ; ancien appel saveJSON(json)
    {
      for (const geste of ['Effacer les dossiers clients', 'Import JSON', "Annuler l'import contacts.csv"]) {
        const E = monter(); for (let i = 0; i < 40; i++) E.P.db().cp.push(E.vrai(i)); await E.P.w();
        E.P.pushUndo(geste); E.P.db().cp = E.P.db().cp.slice(0, 2); await E.P.w();
        if (E.fichier() !== 2 || E.bandeau()) ko('G7 geste voulu « ' + geste + ' » refusé : fichier ' + E.fichier());
      }
      const E = monter(); for (let i = 0; i < 40; i++) E.P.db().cp.push(E.vrai(i)); await E.P.w();
      E.P.db().cp = []; await E.P.w();
      if (E.fichier() !== 40 || !E.bandeau()) ko('G7 base vidée par erreur non refusée');
      const base = (n) => JSON.stringify({ version: 1, cp: Array.from({ length: n }, (_, i) => E.vrai(i)), vp: [], a: [], pa: [], v: [], demandes: [] }, null, 2);
      const a = await E.ipc['save-json'](null, base(0)), b = await E.ipc['save-json'](null, base(30));
      if (a.ok || !a.chute || !b.ok || E.fichier() !== 30) ko('G7 ancien appel saveJSON(json) : refus de la chute ou écriture ordinaire changés');
    }
  } catch (er) { ko('essai impossible : ' + er.message); }
  if (!k) ok('Sauvegarde [SAUV-2] : G1 refus tenu malgré une suppression ou un Ctrl+Z, Import JSON passe ; G2 signal effacé par une suppression reçue ; G4 effacement toujours copié et annoncé, pas de double copie à la restauration ; G5 copies datées du jour ; G7 gestes voulus et ancien appel (essais exécutés)');
})();

// ── 3za. Données : exemple désigné par un intérêt ou une référence hypothécaire ; étape de colonnes cp-al1b sûre ([DIV-3] D3) ──
// D1 : une vraie fiche d'acheteur dont un intérêt (interets[].courtierId) nomme le courtier d'exemple, et une vraie
// référence hypothécaire (refsh.sourceId, « Voir la fiche d'origine ») qui désigne un prospect d'exemple : ces exemples
// restent, au retrait (_exemplesAuDossier) comme à la fusion du fichier (_exemplesFiltre). Les exemples que rien ne
// désigne partent toujours. D2 : une valeur crmproviscp illisible ne fait plus échouer l'étape cp-al1b ni sauter les
// suivantes. Essais exécutés avec les vraies fonctions extraites ; asynchrone : le verdict l'attend (_essaiDiv3).
const _essaiDiv3 = (async () => {
  let k = 0; const ko = (m) => { fail('Données [DIV-3] : ' + m); k++; };
  const H = html.replace(/\r\n/g, '\n');
  const fn = (debut) => { const i = H.indexOf(debut); return i < 0 ? '' : H.slice(i, H.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = H.indexOf(debut); return i < 0 ? '' : H.slice(i, H.indexOf('\n', i)); };
  // D1
  try {
    const parts = [ligne('var EX_COLLS='), ligne('var EX_VUES='), fn('async function _exemplesAuDossier(etranger){'), fn('function _exIdsEtrangers(imported){'), fn('function _exForme(r){'), fn('function _exemplesFiltre(imported){')];
    if (parts.some((p) => !p)) throw new Error('fonctions des exemples introuvables');
    const TABS = ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca'], COLLS = TABS.concat(['demandes', 'courtiers', 'refsh']);
    const cp = (o) => JSON.parse(JSON.stringify(o));
    const semis = (t) => ({ cp: [{ id: t + 'a', prenom: 'Luc', notes: 'EXEMPLE' }, { id: t + 'b', prenom: 'Sans lien', notes: 'EXEMPLE' }],
      courtiers: [{ id: t + 'k', prenom: 'Carole', agence: 'Agence Exemple' }, { id: t + 'l', prenom: 'Personne', agence: 'Agence Exemple' }] });
    const poste = (nom, t, sync) => {
      const store = {}, ls = { getItem: (x) => (x in store ? store[x] : null), setItem: (x, v) => { store[x] = String(v); }, removeItem: (x) => { delete store[x]; } };
      const db = {}; COLLS.forEach((c) => { db[c] = []; });
      const s = semis(t), ids = {};
      Object.keys(s).forEach((c) => { db[c] = cp(s[c]); ids[c] = {}; s[c].forEach((r) => { ids[c][r.id] = JSON.stringify(r); }); });
      ls.setItem('crmpro-seed-ex', JSON.stringify({ ids, dir: 'D/CRM-Pro-autosauve.json' }));
      const P = { nom, t, db, sync: !!sync };
      const win = { electronAPI: { getAutosavePath: async () => 'D/CRM-Pro-autosauve.json', syncList: async () => ({ ok: true, files: [] }), syncRead: async () => ({ ok: true, data: '' }) } };
      return Object.assign(P, new Function('localStorage', 'window', 'db', '_syncJournalName', 'rall', 'console', 'TABS', '_syncOn', 'sdb',
        parts.join('\n') + '\nreturn {dec:_exemplesAuDossier, ids:_exIdsEtrangers, filtre:_exemplesFiltre};')(
        ls, win, db, () => 'journal-' + nom + '.jsonl', () => {}, { log() {} }, TABS, () => P.sync, () => {}));
    };
    // vraies fiches du poste P2 qui désignent SES exemples : un acheteur (intérêt → courtier d'exemple), une référence
    // hypothécaire (fiche d'origine → prospect d'exemple)
    const vraies = (P) => { P.db.a.push({ id: 'm3zzzzzz1', prenom: 'Vrai acheteur', interets: [{ id: 'i1', adresse: '1 rue', courtierId: P.t + 'k' }] });
      P.db.refsh.push({ id: 'm3zzzzzz2', prenom: 'Vraie référence', sourceTab: 'cp', sourceId: P.t + 'a' }); };
    const etat = (P, t) => [P.db.courtiers.some((r) => r.id === t + 'k') ? 'courtier gardé' : 'COURTIER RETIRÉ', P.db.cp.some((r) => r.id === t + 'a') ? 'prospect gardé' : 'PROSPECT RETIRÉ',
      P.db.cp.some((r) => r.id === t + 'b') ? 'sans lien GARDÉ' : 'sans lien retiré', P.db.courtiers.some((r) => r.id === t + 'l') ? 'courtier sans lien GARDÉ' : 'courtier sans lien retiré'].join(', ');
    const att = 'courtier gardé, prospect gardé, sans lien retiré, courtier sans lien retiré';
    // a) _exemplesAuDossier : P2 (semis plus récent) rejoint un dossier dont les fiches sont plus anciennes → il retire ses
    //    exemples intacts, sauf ceux que ses vraies fiches désignent
    const P2 = poste('p2', 'm2bbbbbb'); vraies(P2); await P2.dec(['m1aaaaaaz']);
    const ra = etat(P2, 'm2bbbbbb');
    if (ra !== att) ko('D1 retrait des exemples (_exemplesAuDossier) : ' + ra + ' (attendu ' + att + ')');
    // b) _exemplesFiltre : P1 (semis plus ancien, garde les siens) fusionne le fichier de P2 → les exemples de P2 sont
    //    écartés, sauf ceux que les vraies fiches du fichier désignent
    const P1 = poste('p1', 'm1aaaaaa'), Q = poste('q2', 'm2bbbbbb'); vraies(Q);
    const imported = cp(Q.db); await P1.dec(P1.ids(imported)); P1.filtre(imported);
    COLLS.forEach((c) => { const chez = {}; P1.db[c].forEach((r) => { chez[r.id] = 1; }); (imported[c] || []).forEach((r) => { if (!chez[r.id]) P1.db[c].push(r); }); });
    const rb = etat(P1, 'm2bbbbbb');
    if (rb !== att) ko('D1 fusion du fichier (_exemplesFiltre) : ' + rb + ' (attendu ' + att + ')');
  } catch (e) { ko('D1 essai impossible : ' + e.message); }
  // D2
  try {
    const i0 = H.indexOf('try{if(!localStorage.getItem("crmpro-cols-cp-al1b"))'), i1 = H.indexOf('});}catch(e){}', i0);
    const etape = fn('function _colEtape(drapeau,fn){');
    if (i0 < 0 || i1 < 0 || !etape) throw new Error('étape cp-al1b ou _colEtape introuvable');
    const al1b = H.slice(i0, i1 + '});}catch(e){}'.length);
    const essai = (vis) => {
      const store = { crmprocwcp: '[1,2,3]' }; if (vis !== null) store.crmproviscp = vis;
      const ls = { getItem: (x) => (x in store ? store[x] : null), setItem: (x, v) => { store[x] = String(v); }, removeItem: (x) => { delete store[x]; } };
      const r = new Function('localStorage', 'FLT', 'var _colEtapeKo=false;\n' + etape + '\n' + al1b +
        '\nvar suivante=_colEtape("crmpro-cols-suivante",function(ecr){ecr("crmprovisv","[1]");});\nreturn {ko:_colEtapeKo,suivante:suivante};')(ls, {});
      return { ko: r.ko, suivante: r.suivante, drapeau: store['crmpro-cols-cp-al1b'] || null, vis: store.crmproviscp === undefined ? null : store.crmproviscp, cw: store.crmprocwcp === undefined ? null : store.crmprocwcp };
    };
    const ill = essai('{illisible'), bon = essai('[2,5]'), autre = essai('"texte"');
    if (ill.ko || !ill.suivante || ill.drapeau !== '1' || ill.vis !== '{illisible') ko('D2 une valeur crmproviscp illisible fait échouer l\'étape cp-al1b ou sauter les suivantes : ' + JSON.stringify(ill));
    if (autre.ko || !autre.suivante || autre.drapeau !== '1') ko('D2 une valeur crmproviscp lisible mais pas une liste fait échouer l\'étape : ' + JSON.stringify(autre));
    if (bon.ko || !bon.suivante || bon.vis !== '[2,6]' || bon.cw !== null || bon.drapeau !== '1') ko('D2 l\'étape cp-al1b ne décale plus les colonnes masquées comme avant : ' + JSON.stringify(bon));
  } catch (e) { ko('D2 essai impossible : ' + e.message); }
  if (!k) ok('Données [DIV-3] : D1 exemple désigné par un intérêt (courtier) ou une référence hypothécaire (fiche d\'origine) gardé, au retrait comme à la fusion du fichier ; les autres partent ; D2 étape cp-al1b sûre devant une préférence illisible, les suivantes tournent (essais exécutés)');
})();

// ── 3zb. Le renvoi d'une valeur refusée ne l'emporte plus sur un geste voulu plus récent ([RENV-1] R4) ──
// Une ligne sans marque (poste ou collègue encore en 0.3.55) efface VI ; je la refuse et je renvoie ma valeur. Entre-temps,
// l'autre côté, mis à jour, décoche VI exprès (ligne marquée, plus récente) ; elle m'arrive après mon renvoi, ou dans le même
// tirage. R1 : le geste voulu gagne partout, dans tous les ordres ; le renvoi bat toujours la ligne refusée (poste resté en
// 0.3.55). R2 : ma version = celle que les autres appliquent ; au repos et à la relecture du journal, rien ne s'écrit.
// Essais exécutés avec les vraies fonctions extraites : émission du travail à deux = vrai _syncOnLocalChange, émission du
// canal = vrai _collabOnChange ; les tirages suivent _syncPull et _collabPull (filtre, application, ombre, renvoi), avec
// l'appel _renvoiTrier quand la page le fait.
(() => {
  const L = 'Renvoi [RENV-1] : ';
  const H = html.replace(/\r\n/g, '\n');
  const fnB = (nom) => {
    let i = H.indexOf('\nfunction ' + nom + '(');
    if (i < 0) return null; i++;
    let j = H.indexOf('{', i), d = 0;
    for (; j < H.length; j++) { const c = H[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) break; } }
    return H.slice(i, j + 1);
  };
  const asy = (n) => { const i = H.indexOf('\nasync function ' + n + '('); return i < 0 ? '' : H.slice(i, H.indexOf('\n}', i)); };
  const ligne = (debut) => { const i = H.indexOf('\n' + debut); return i < 0 ? null : H.slice(i + 1, H.indexOf(';', i) + 1); };
  const NOMS = ['_syncTick', '_syncMetaFts', '_syncDiffOps', '_syncApplyOps', '_syncOn', '_syncSnapshotDb', '_syncQueueOps', '_syncOnLocalChange', '_collabRenvoiOmbre',
    '_mixteMarque', '_mixteFiltre', '_collabSanitize', '_collabFilterIncoming', '_collabRelaisFiltre', '_collabSansReperes', '_collabRecu', '_collabChLocal', '_collabView', '_collabBase',
    '_collabGraineRecus', '_collabRecusSet', '_collabSigne', '_collabOmbreMienne', '_collabMesPostes', '_collabStateFor', '_collabOnChange', '_collabQueue'];
  const OPT = ['_renvoiTrier', '_renvoiDater'];
  const VARS = ['var SYNC_COLLS=', 'var COLLAB_COLLS=', 'var COLLAB_STRIP=', 'var COLLAB_PROPRIO_SEUL=', 'var COLLAB_REPERES=', 'var MIXTE_MARQUE=', 'var MIXTE_INCONNUS=', 'var MIXTE_STATUTS=', 'var _mixteVieux=', 'var _renvoiAttente='];
  const manque = NOMS.filter((n) => !fnB(n));
  if (manque.length) { fail(L + 'fonctions introuvables : ' + manque.join(', ')); return; }
  const optN = OPT.filter((n) => fnB(n));
  const code = NOMS.concat(optN).map(fnB).concat(VARS.map(ligne).filter(Boolean)).join('\n');
  const pull = asy('_syncPull'), cpull = asy('_collabPull');
  const pullTrier = /_mrv=_renvoiTrier\('S',_mrv,_syncMeta,_syncShadow\)/.test(pull), cpullTrier = /_rv=_renvoiTrier\(ch\.id,_rv,st\.meta,st\.shadow\)/.test(cpull);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const lignes = (arr) => { const o = []; arr.forEach((t) => t.split('\n').forEach((l) => { l = l.trim(); if (l) o.push(JSON.parse(l)); })); return o; };
  const poste = (dev, chans, alias) => {
    const db = { collabChannels: chans.map((id) => ({ id })) }, ecrit = { S: [], K: [] };
    const ls = { getItem: (k) => (k === 'crmpro-sync-on' ? '1' : null), setItem: () => {} };
    const win = { electronAPI: { syncAppend: () => {}, collabAppend: () => ({ then() {} }) } };
    const pre = 'var db=ctx.db;var _syncShadow=null,_syncClock={v:0},_syncMeta={tomb:{},fts:{}},_syncApplyingRemote=false,_syncWriteQueue="",_collabQueues={},_collabState={},UNDO=[];\n' +
      'function _syncFlushQueue(){ctx.ecrit.S.push(_syncWriteQueue);_syncWriteQueue="";}\nfunction _collabFlush(ch){ctx.ecrit.K.push(_collabQueues[ch.id]||"");_collabQueues[ch.id]="";}\n' +
      'function _syncSaveState(){}\nfunction _collabSaveState(){}\nfunction _collabNormPromesses(){return 0;}\nfunction _collabPaths(){var o={};(db.collabChannels||[]).forEach(function(c){o[c.id]="K";});return o;}\n' +
      'function _collabConfigured(){var p=_collabPaths();return (db.collabChannels||[]).filter(function(c){return !!p[c.id];});}\nfunction sdb(){}\n';
    const f = new Function('ctx', 'console', 'window', 'localStorage', '_syncDeviceId', '_collabAliasLire', '_courtierById', '_notaireById', '_courtierFullName', '_notaireFullName',
      pre + code + '\nSYNC_COLLS.forEach(function(c){db[c]=db[c]||[];});\nreturn {' + NOMS.concat(optN).map((n) => n + ':' + n).join(',') +
      ',etat:function(){return {shadow:_syncShadow,meta:_syncMeta,clock:_syncClock};},ombre:function(s){_syncShadow=s;}};');
    const P = f({ db, ecrit }, { log() {}, warn() {} }, win, ls, () => dev, () => ({ map: alias || {}, vus: {} }), () => null, () => null, () => '', () => '');
    return Object.assign(P, { db, dev, ecrit, ch: chans[0] });
  };
  const prendre = (P, q) => { const t = P.ecrit[q].slice(); P.ecrit[q] = []; return lignes(t); };
  const R = (P, c, id) => (P.db[c] || []).find((r) => r.id === id);
  const vi = (P) => { const r = R(P, 'pa', 'P1'); return !r ? 'absente' : ('viFait' in r ? String(r.viFait) : 'effacé'); };
  const T = Date.now() - 600000; // la ligne refusée et le geste datent d'il y a 10 minutes ; le renvoi part maintenant
  const ver = (m) => { const x = ((m.fts.pa || {}).P1 || {}).viFait; return x ? (x.t - T) + '/' + x.d : '-'; };
  let k = 0; const ko = (m) => { fail(L + m); k++; };
  // ── travail à deux : _syncPull après lecture
  const recoit = (P, ops, vieux) => {
    let a = clone(ops); let mrv = [];
    if (!vieux) { a = P._mixteFiltre(a, P.db); mrv = a.renvoi || []; }
    if (!P.etat().shadow) P.ombre(P._syncSnapshotDb());
    if (a.length) { P._syncApplyOps(P.db, P.etat().meta, a, [], P.etat().clock); P.ombre(P._syncSnapshotDb()); }
    if (mrv.length && P.etat().shadow && pullTrier) mrv = P._renvoiTrier('S', mrv, P.etat().meta, P.etat().shadow);
    if (mrv.length && P.etat().shadow && P._collabRenvoiOmbre(P.etat().shadow, mrv)) P._syncOnLocalChange();
  };
  const deux = (ordre) => {
    const A = poste('devA', []), B = poste('devB', []), A3 = poste('devA3', []);
    const cree = { ts: T, dev: 'devA', op: 'up', c: 'pa', id: 'P1', d: { id: 'P1', statutPa: 'CP', viFait: true, notes: 'n' }, mv: 1 };
    [A, B, A3].forEach((P) => { P._syncApplyOps(P.db, P.etat().meta, [clone(cree)], [], P.etat().clock); P.ombre(P._syncSnapshotDb()); });
    // B en 0.3.55 : son formulaire efface VI (ligne sans marque)
    const L1 = { ts: T + 1000, dev: 'devB', op: 'up', c: 'pa', id: 'P1', d: { viFait: '__DEL__', notes: 'note de B' } };
    B._syncApplyOps(B.db, B.etat().meta, [clone(L1)], [], B.etat().clock); B.ombre(B._syncSnapshotDb());
    if (ordre === 'vieux') { // B reste en 0.3.55 : le renvoi bat toujours la ligne refusée
      recoit(A, [L1]); const RS = prendre(A, 'S'); recoit(B, clone(RS).map((o) => { delete o.mv; return o; }), true); recoit(A3, [L1]); recoit(A3, RS);
      return [vi(A), vi(B), vi(A3)].join('/');
    }
    // B se met à jour et décoche VI exprès (ligne marquée, plus récente que la ligne refusée)
    const L2 = { ts: T + 2000, dev: 'devB', op: 'up', c: 'pa', id: 'P1', d: { viFait: false }, mv: 1 };
    B._syncApplyOps(B.db, B.etat().meta, [clone(L2)], [], B.etat().clock); B.ombre(B._syncSnapshotDb());
    let RS = [], vA = null;
    const renvoi = () => { RS = prendre(A, 'S'); vA = RS.length ? ver(A.etat().meta) : null; }; // R2 : ma version juste après le renvoi
    if (ordre === 'renvoi, puis le geste') { recoit(A, [L1]); renvoi(); recoit(B, RS); recoit(A, [L2]); }
    else if (ordre === 'le geste avant que B ait le renvoi') { recoit(A, [L1]); renvoi(); recoit(A, [L2]); recoit(B, RS); }
    else { recoit(A, [L1, L2]); renvoi(); recoit(B, RS); }
    const ecritA = prendre(A, 'S').length;
    recoit(A3, [L1]); recoit(A3, RS); recoit(A3, [L2]); const R3 = prendre(A3, 'S'); recoit(A, R3); recoit(B, R3);
    const plus = [A, B, A3].map((P) => { recoit(P, P === A3 ? [L1] : [L1, L2]); P._syncOnLocalChange(); return prendre(P, 'S').length; }).reduce((x, y) => x + y, 0); // relecture du journal, puis repos
    const vs = [ver(A.etat().meta), ver(B.etat().meta), ver(A3.etat().meta)];
    return [vi(A), vi(B), vi(A3)].join('/') + ' ; versions ' + (vs.every((v) => v === vs[0]) ? 'pareilles' : 'DIFFÉRENTES ' + vs.join(' | ')) +
      ' ; renvoi de A ' + (RS.length ? (RS.every((o) => o.ts < L2.ts && o.ts > L1.ts) ? 'entre la ligne refusée et le geste' : 'APRÈS LE GESTE') + (vA === (RS[0].ts - T) + '/devA' ? ', ma version = sa date' : ', MA VERSION ' + vA) : 'aucun') +
      ' ; écrit ensuite ' + (ecritA + plus);
  };
  try {
    const att = 'false/false/false ; versions pareilles ; renvoi de A entre la ligne refusée et le geste, ma version = sa date ; écrit ensuite 0';
    ['renvoi, puis le geste', 'le geste avant que B ait le renvoi'].forEach((o) => { const r = deux(o); if (r !== att) ko('travail à deux, ' + o + ' : ' + r + ' (attendu ' + att + ' : VI chez A / B / A3)'); });
    const m = deux('même tirage'), attM = 'false/false/false ; versions pareilles ; renvoi de A aucun ; écrit ensuite 0';
    if (m !== attM) ko('travail à deux, la ligne refusée et le geste dans le même tirage : ' + m + ' (attendu ' + attM + ')');
    const v = deux('vieux');
    if (v !== 'true/true/true') ko('travail à deux, mon poste resté en 0.3.55 : VI ' + v + ' (attendu true/true/true : le renvoi bat la ligne refusée)');
  } catch (e) { ko('travail à deux : essai impossible : ' + e.message); }
  // ── canal : A propriétaire du dossier, B collègue (0.3.55, puis à jour)
  const canal = (ordre) => {
    const A = poste('devA', ['chA']), B = poste('devB', ['chB'], { chA: 'chB' });
    const emettre = (P) => { P._collabOnChange(); return prendre(P, 'K'); };
    const tirer = (P, ops, aut) => { const st = P._collabStateFor(P.ch); let o = P._collabRelaisFiltre(clone(ops), ops.map(() => aut), st.attente); let rv = o.renvoi || []; o = P._collabSansReperes(o);
      const f = P._collabFilterIncoming(o, P.db, P.dev); if (f.length) { P._syncApplyOps(P.db, st.meta, f, null, P.etat().clock); st.shadow = P._collabView(P.ch); }
      if (rv.length && cpullTrier) rv = P._renvoiTrier(P.ch, rv, st.meta, st.shadow);
      if (rv.length && P._collabRenvoiOmbre(st.shadow, rv)) return emettre(P); return []; };
    A.db.v = [{ id: 'V1', prenom: 'Vendeur', _collab: { ch: 'chA', pct: 20 }, _ownerDev: 'devA' }];
    A.db.pa = [{ id: 'P1', propertyId: 'V1', statutPa: 'CP', viFait: true, notes: 'n', _collab: { ch: 'chA', pct: 0, auto: true }, _ownerDev: 'devA' }];
    const e0 = emettre(A); e0.forEach((o) => { o.ts = T + (o.c === 'v' ? 0 : 1); });
    const fa = A._collabStateFor('chA').meta.fts; Object.keys(fa).forEach((c) => Object.keys(fa[c]).forEach((id) => Object.keys(fa[c][id]).forEach((x) => { fa[c][id][x].t = T + (c === 'v' ? 0 : 1); })));
    tirer(B, e0, 'devA'); emettre(B);
    const bst = B._collabStateFor(B.ch);
    const L1 = { ts: T + 1000, dev: 'devB', op: 'up', c: 'pa', id: 'P1', d: { viFait: '__DEL__', notes: 'note de B' } };
    B._syncApplyOps(B.db, bst.meta, [clone(L1)], null, B.etat().clock); bst.shadow = B._collabView(B.ch);
    const L2 = { ts: T + 2000, dev: 'devB', op: 'up', c: 'pa', id: 'P1', d: { viFait: false }, mv: 1 };
    B._syncApplyOps(B.db, bst.meta, [clone(L2)], null, B.etat().clock); bst.shadow = B._collabView(B.ch);
    let RS = [], apres = [];
    if (ordre === 'renvoi, puis le geste') { RS = tirer(A, [L1], 'devB'); apres = apres.concat(tirer(B, RS, 'devA'), tirer(A, [L2], 'devB')); }
    else if (ordre === 'le geste avant que B ait le renvoi') { RS = tirer(A, [L1], 'devB'); apres = apres.concat(tirer(A, [L2], 'devB'), tirer(B, RS, 'devA')); }
    else { RS = tirer(A, [L1, L2], 'devB'); apres = apres.concat(tirer(B, RS, 'devA')); }
    apres = apres.concat(tirer(A, [L1, L2], 'devB')); // relecture du journal de B
    const repos = emettre(A).length + emettre(B).length;
    const vs = [ver(A._collabStateFor('chA').meta), ver(bst.meta)];
    return [vi(A), vi(B)].join('/') + ' ; versions ' + (vs[0] === vs[1] ? 'pareilles' : 'DIFFÉRENTES ' + vs.join(' | ')) +
      ' ; renvoi de A ' + (RS.length ? (RS.every((o) => o.ts < L2.ts && o.ts > L1.ts) ? 'entre la ligne refusée et le geste' : 'APRÈS LE GESTE') : 'aucun') + ' ; écrit ensuite ' + (apres.length + repos);
  };
  try {
    const att = 'false/false ; versions pareilles ; renvoi de A entre la ligne refusée et le geste ; écrit ensuite 0';
    ['renvoi, puis le geste', 'le geste avant que B ait le renvoi'].forEach((o) => { const r = canal(o); if (r !== att) ko('canal, ' + o + ' : ' + r + ' (attendu ' + att + ' : VI chez A / chez le collègue B)'); });
    const m = canal('même tirage'), attM = 'false/false ; versions pareilles ; renvoi de A aucun ; écrit ensuite 0';
    if (m !== attM) ko('canal, la ligne refusée et le geste dans le même tirage : ' + m + ' (attendu ' + attM + ')');
  } catch (e) { ko('canal : essai impossible : ' + e.message); }
  if (!k) ok(L + 'un geste voulu fait après la ligne refusée gagne partout, dans tous les ordres d\'arrivée (travail à deux et canal) ; le renvoi bat toujours la ligne refusée ; ma version = celle des autres ; rien ne s\'écrit au repos ni à la relecture (essais exécutés)');
})();

// ── 3zc. Sauvegarde : l'effacement n'est jamais écrit sans sa copie ; copies à la seconde ; copie toujours annoncée ; bandeaux ([SAUV-3] S7) ──
// Essais EXÉCUTÉS : vrais gestionnaires save-json et backup-now et vraie _copieAvantGeste de main.js sur un disque simulé ;
// vraies pushUndo / writeAutoSave / _sauvRefus* de la page. S1 « Effacer » dont la copie échoue : rien n'est écrit, la
// raison est dite, l'écriture suivante réessaie la copie ; une fois la copie possible, effacement écrit avec la copie.
// S2 deux backup-now dans la même seconde : deux copies, aucune écrasée, toutes vues par la liste. S3 à S5 : textes.
// [SAUV-4] (vraie undo en plus) : l'attente d'« Effacer » tombe quand l'effacement est défait (Ctrl+Z) ou remplacé
// (restauration / Import JSON) ; elle reste tant que l'effacement tient.
// [SAUV-5] écritures qui se chevauchent (réponse de saveJSON différée, servie dans l'ordre des appels) : la réussite d'une
// écriture ordinaire partie avant « Effacer » ne lève pas l'attente.
const _essaiSauv3 = (async () => {
  let k = 0; const ko = (m) => { fail('Sauvegarde [SAUV-3] : ' + m); k++; };
  const vm = require('vm');
  const ac = (src, debut) => { const i0 = src.indexOf(debut); if (i0 < 0) return null; let i = src.indexOf('{', i0), d = 0, j = i;
    for (; j < src.length; j++) { const ch = src[j]; if (ch === '{') d++; else if (ch === '}') { d--; if (d === 0) break; } } return src.substring(i0, j + 1); };
  const fnS = (src, n) => { const i0 = src.indexOf('function ' + n + '('); if (i0 < 0) return ''; const a = src.substr(i0 - 6, 6) === 'async ' ? i0 - 6 : i0; return ac(src, src.substring(a, i0 + 9 + n.length)) + '\n'; };
  const mj = fs.readFileSync(path.join(ROOT, 'electron-app', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const H = html.replace(/\r\n/g, '\n');
  const monter = () => {
    const disk = {}; let echec = false, horloge = Date.parse('2026-12-05T10:20:30');
    const fsS = { existsSync: (p) => p in disk || p === 'DIR' || p === 'BK', mkdirSync() {}, readFileSync: (p) => disk[p].t, writeFileSync(p, t) { disk[p] = { t, m: horloge }; },
      statSync: (p) => ({ size: Buffer.byteLength(disk[p].t), mtimeMs: disk[p].m }), unlinkSync: (p) => { delete disk[p]; }, renameSync(a, b) { disk[b] = disk[a]; delete disk[a]; disk[b].m = horloge; },
      copyFileSync(a, b) { if (echec && b.indexOf('BK/') === 0) throw new Error('disque plein'); disk[b] = { t: disk[a].t, m: disk[a].m }; }, utimesSync() {},
      readdirSync: () => Object.keys(disk).filter((x) => x.indexOf('BK/') === 0).map((x) => x.slice(3)) };
    const D = function (...a) { return a.length ? new Date(...a) : new Date(horloge); }; D.now = () => horloge; D.parse = Date.parse;
    const M = { fs: fsS, path: { join: (a, b) => a + '/' + b }, Buffer, JSON, console, Date: D, AUTOSAVE_DIR: 'DIR', AUTOSAVE_PATH: 'DIR/CRM-Pro-autosauve.json', BACKUP_DIR: 'BK',
      CRM_TABS: ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc'], BACKUP_KEEP_DAYS: 14, _backupDoneThisSession: true, ipcMain: { handle(n, f) { M['h_' + n] = f; } } };
    vm.createContext(M);
    vm.runInContext((mj.match(/const EXEMPLE_NOTE = [^\n]*/) || ['var EXEMPLE_NOTE="EXEMPLE";'])[0].replace('const ', 'var ') + '\n' + ['_octetsSansExemples', '_MSG_CHUTE', '_copieAvantGeste', '_isHealthyBackupContent', '_backupBeforeOverwrite'].map((n) => fnS(mj, n)).join('') +
      '\n' + ac(mj, "ipcMain.handle('save-json'") + ');\n' + ac(mj, "ipcMain.handle('backup-now'") + ');\n' + ac(mj, "ipcMain.handle('backup-list'") + ');', M);
    const toasts = [], etats = [];
    const P = { console, JSON, Date, TABS: ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc'], THR: {}, db: {}, toast(m) { toasts.push(String(m)); }, sdb() {}, rall() {},
      showSaveStatus(s) { etats.push(s); }, document: { getElementById: () => null, createElement: () => ({ style: {}, appendChild() {}, setAttribute() {} }), body: { appendChild() {} } },
      window: { electronAPI: { saveJSON: (j, o) => M.h_save_json_(j, o) } }, _collabRecusRestaures() {} };
    M.h_save_json_ = (j, o) => M['h_save-json'](null, j, o);
    vm.createContext(P);
    const v = (n) => { const i = H.indexOf('var ' + n + '='); return i < 0 ? '' : H.substring(i, H.indexOf(';', i) + 1) + '\n'; };
    vm.runInContext(v('_sauvVoulue') + 'var UNDO=[],UNDO_MAX=10,_sauvOkHeure=null,_sauvRefusEpisode=false;\n' + ['pushUndo', 'undo', 'writeAutoSave', '_sauvRefusTexte', '_sauvRefus', '_sauvRefusFin'].map((n) => fnS(H, n)).join('') + ac(H, 'function _sauvRefus(){') + '\n', P); // [SAUV-4] _sauvRefus elle-même (fnS s'arrête au préfixe commun)
    const fiche = (i) => ({ id: 'r' + i, prenom: 'Vraie' + i, nom: 'Fiche', telephone: '418-555-' + i, notes: 'vraie note ' + i });
    const nb = () => { const o = JSON.parse(disk['DIR/CRM-Pro-autosauve.json'].t); return P.TABS.reduce((s, t) => s + (o[t] || []).length, 0); };
    const copies = () => Object.keys(disk).filter((x) => x.indexOf('BK/') === 0);
    return { M, P, disk, toasts, etats, fiche, nb, copies, panne: (b) => { echec = b; }, avance: (ms) => { horloge += ms; } };
  };
  // S1
  try {
    const E = monter(); const P = E.P;
    P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 20; i++) P.db.cp.push(E.fiche(i));
    P.db.templates = []; for (let i = 0; i < 6; i++) P.db.templates.push({ id: 't' + i, corps: 'Bonjour, voici un gabarit de courriel assez long. '.repeat(40) }); // gabarits gardés : la garde de taille ne joue pas
    await P.writeAutoSave();
    E.panne(true);
    P.pushUndo('Effacer les dossiers clients'); P.TABS.forEach((t) => { P.db[t] = []; }); await P.writeAutoSave();
    const r1 = [E.nb(), E.copies().length, E.toasts.filter((t) => /Effacement pas encore écrit/.test(t)).length, /Effacement pas encore écrit/.test(E.etats.slice(-1)[0] || '')];
    E.avance(5000); await P.writeAutoSave(); // écriture suivante, copie toujours impossible
    const r2 = [E.nb(), E.copies().length, E.toasts.filter((t) => /Effacement pas encore écrit/.test(t)).length];
    E.panne(false); E.avance(5000); await P.writeAutoSave();                 // copie redevenue possible
    const r3 = [E.nb(), E.copies().length, E.copies().length ? JSON.parse(E.disk[E.copies()[0]].t).cp.length : -1, E.toasts.some((t) => /Copie de ton fichier d’avant gardée : Paramètres → Sauvegarde → Restaurer une sauvegarde/.test(t))];
    if (JSON.stringify(r1) !== '[20,0,1,true]') ko('S1 « Effacer » dont la copie échoue : fichier, copies, avis, ligne d\'état = ' + JSON.stringify(r1) + ' (attendu [20,0,1,true] : rien d\'écrit, la raison dite)');
    if (JSON.stringify(r2) !== '[20,0,1]') ko('S1 l\'écriture suivante, copie toujours impossible : ' + JSON.stringify(r2) + ' (attendu [20,0,1] : toujours rien d\'écrit, avis pas répété)');
    if (JSON.stringify(r3) !== '[0,1,20,true]') ko('S1 copie redevenue possible : ' + JSON.stringify(r3) + ' (attendu [0,1,20,true] : effacement écrit, copie des 20 fiches, annoncée)');
    // les autres gestes : un Import JSON qui ne fait pas fondre part comme avant (pas de copie demandée)
    const F = monter(); F.P.TABS.forEach((t) => { F.P.db[t] = []; }); for (let i = 0; i < 20; i++) F.P.db.cp.push(F.fiche(i)); await F.P.writeAutoSave();
    F.P.pushUndo('Import JSON'); F.P.db.cp.push(F.fiche(99)); await F.P.writeAutoSave(); F.P.db.cp.push(F.fiche(98)); await F.P.writeAutoSave();
    if (F.nb() !== 22 || F.copies().length !== 0) ko('S1 les autres gestes changent : Import JSON sans fonte → fichier ' + F.nb() + ', copies ' + F.copies().length + ' (attendu 22, 0)');
  } catch (e) { ko('S1 essai impossible : ' + e.message); }
  // [SAUV-4] A6 — l'attente d'« Effacer » suit la base
  try {
    const EFF = 'Effacer les dossiers clients', dit = /Effacement pas encore écrit/;
    const depart = async (gabarits) => { const E = monter(), P = E.P; P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 20; i++) P.db.cp.push(E.fiche(i));
      P.db.templates = []; if (gabarits) for (let i = 0; i < 6; i++) P.db.templates.push({ id: 't' + i, corps: 'Bonjour, voici un gabarit de courriel assez long. '.repeat(40) });
      await P.writeAutoSave(); E.avance(60000); E.panne(true);
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); await P.writeAutoSave(); E.avance(60000); return E; };
    const lu = (E) => JSON.parse(E.disk['DIR/CRM-Pro-autosauve.json'].t).cp;
    const etat = (E) => dit.test(E.etats.slice(-1)[0] || '') ? 'effacement' : /^✅/.test(E.etats.slice(-1)[0] || '') ? 'normal' : /Sauvegarde arrêtée/.test(E.etats.slice(-1)[0] || '') ? 'arrêtée' : 'autre';
    const refus = (E) => vm.runInContext('_sauvRefusEpisode', E.P);
    // a) Effacer, copie impossible, Ctrl+Z, une saisie → fichier écrit, ligne d'état normale ; puis fonte sans geste → refusée
    { const E = await depart(false), P = E.P;
      P.undo(); await P.writeAutoSave(); E.avance(60000);
      P.db.cp.find((x) => x.id === 'r3').telephone = '418-555-NOUVEAU'; await P.writeAutoSave(); E.avance(60000);
      const a = [E.nb(), (lu(E).find((x) => x.id === 'r3') || {}).telephone, E.copies().length, etat(E)];
      P.db.cp = P.db.cp.slice(0, 2); await P.writeAutoSave(); E.avance(60000);
      E.panne(false); P.db.cp[0].notes = 'retouche'; await P.writeAutoSave();
      const b = [E.nb(), E.copies().length, refus(E), etat(E)];
      if (JSON.stringify(a) !== '[20,"418-555-NOUVEAU",0,"normal"]') ko('[SAUV-4] A1 Effacer, copie impossible, Ctrl+Z, une saisie : fichier, téléphone corrigé, copies, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [20,"418-555-NOUVEAU",0,"normal"] : le fichier est écrit, sans copie forcée)');
      if (JSON.stringify(b) !== '[20,0,true,"arrêtée"]') ko('[SAUV-4] A4 après la levée, fonte sans geste (20 → 2), dossier des copies revenu : fichier, copies, bandeau, ligne d\'état = ' + JSON.stringify(b) + ' (attendu [20,0,true,"arrêtée"] : refusée avec le bandeau)'); }
    // b) l'effacement TIENT : Ctrl+Z d'un geste plus récent, nouvelle fiche, instantané sorti de la pile → toujours rien d'écrit
    { const E = await depart(true), P = E.P;
      P.db.ca = [{ id: 'c1', nom: 'Contact' }]; P.pushUndo('Édition cellule'); P.db.ca[0].nom = 'Contact modifié'; await P.writeAutoSave(); E.avance(60000);
      P.undo(); await P.writeAutoSave(); E.avance(60000);
      const a = [E.nb(), E.copies().length, etat(E)];
      P.db.cp.push(E.fiche(88)); await P.writeAutoSave(); E.avance(60000);
      for (let i = 0; i < 11; i++) P.pushUndo('Édition cellule'); await P.writeAutoSave(); E.avance(60000); // l'instantané de l'effacement sort de la pile (10 au plus)
      const sorti = !vm.runInContext('UNDO.some(function(s){return s.label==="Effacer les dossiers clients";})', P);
      P.undo(); await P.writeAutoSave(); E.avance(60000);
      const b = [E.nb(), E.copies().length, etat(E), sorti];
      E.panne(false); await P.writeAutoSave();
      const c = [E.nb(), E.copies().length, E.copies().length ? JSON.parse(E.disk[E.copies()[0]].t).cp.length : -1];
      if (JSON.stringify(a) !== '[20,0,"effacement"]') ko('[SAUV-4] A3 Effacer, copie impossible, Ctrl+Z d\'un geste PLUS RÉCENT : fichier, copies, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [20,0,"effacement"] : toujours rien d\'écrit)');
      if (JSON.stringify(b) !== '[20,0,"effacement",true]') ko('[SAUV-4] A3 nouvelle fiche, puis instantané de l\'effacement sorti de la pile, puis Ctrl+Z : ' + JSON.stringify(b) + ' (attendu [20,0,"effacement",true])');
      if (JSON.stringify(c) !== '[1,1,20]') ko('[SAUV-4] A3 copie redevenue possible : ' + JSON.stringify(c) + ' (attendu [1,1,20] : effacement écrit avec la copie des 20 fiches)'); }
    // c) restauration / Import JSON pendant l'attente (suite de _applyRestorePayload : photo, pushUndo("Import JSON"), base remplacée)
    { const E = await depart(true), P = E.P;
      await P.writeAutoSave(); const photo = [E.nb(), E.copies().length, etat(E)];
      P.pushUndo('Import JSON'); P.db.cp = Array.from({ length: 18 }, (_, i) => ({ id: 's' + i, prenom: 'Restaurée' + i, telephone: '418-555-2' + i, notes: 'note restaurée ' + i })); await P.writeAutoSave(); E.avance(60000);
      const a = [E.nb(), lu(E).some((x) => x.id === 's0'), E.copies().length, etat(E)];
      P.undo(); await P.writeAutoSave(); E.avance(60000); // Ctrl+Z de la restauration : la base effacée revient, l'attente aussi
      const b = [P.db.cp.length, E.nb(), lu(E).some((x) => x.id === 's0'), etat(E)];
      P.undo(); await P.writeAutoSave(); // Ctrl+Z de l'effacement
      const c = [P.db.cp.length, E.nb(), lu(E).some((x) => x.id === 'r0'), E.copies().length, etat(E)];
      if (JSON.stringify(photo) !== '[20,0,"effacement"]') ko('[SAUV-4] A2 la photo d\'avant la restauration (base effacée, copie impossible) : ' + JSON.stringify(photo) + ' (attendu [20,0,"effacement"] : pas écrite)');
      if (JSON.stringify(a) !== '[18,true,0,"normal"]') ko('[SAUV-4] A2 restauration pendant l\'attente (18 fiches, pas de fonte) : fichier, base restaurée, copies, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [18,true,0,"normal"] : écrite comme une restauration ordinaire)');
      if (JSON.stringify(b) !== '[0,18,true,"effacement"]') ko('[SAUV-4] A2 Ctrl+Z de la restauration (la base effacée revient) : app, fichier, base restaurée au fichier, ligne d\'état = ' + JSON.stringify(b) + ' (attendu [0,18,true,"effacement"] : la base effacée n\'est pas écrite sans copie)');
      if (JSON.stringify(c) !== '[20,20,true,0,"normal"]') ko('[SAUV-4] A1 puis Ctrl+Z de l\'effacement : ' + JSON.stringify(c) + ' (attendu [20,20,true,0,"normal"])'); }
    // d) deux « Effacer » pendant la panne, puis UN Ctrl+Z : le premier effacement tient toujours
    { const E = await depart(true), P = E.P;
      P.db.cp.push(E.fiche(77)); await P.writeAutoSave(); E.avance(60000);
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); await P.writeAutoSave(); E.avance(60000);
      P.undo(); await P.writeAutoSave(); E.avance(60000);
      const a = [P.db.cp.length, E.nb(), E.copies().length, etat(E)];
      P.undo(); await P.writeAutoSave();
      const b = [P.db.cp.length, E.nb(), E.copies().length, etat(E)];
      if (JSON.stringify(a) !== '[1,20,0,"effacement"]') ko('[SAUV-4] A3 deux « Effacer », un Ctrl+Z (retour à la première base effacée) : app, fichier, copies, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [1,20,0,"effacement"])');
      if (JSON.stringify(b) !== '[20,20,0,"normal"]') ko('[SAUV-4] A1 second Ctrl+Z (premier effacement défait) : ' + JSON.stringify(b) + ' (attendu [20,20,0,"normal"])'); }
    // h) [FIN-1a] A1 (cas Q3b de [SAFE-11]) — copie impossible, petite base (5 fiches : la garde de taille ne joue pas) ;
    //    « Effacer », 1 fiche saisie, « Effacer », SANS écriture entre les deux (moins d'une seconde), 1re écriture, Ctrl+Z :
    //    l'attente tient, rien n'est écrit sans la copie, la ligne d'état le dit ; le Ctrl+Z du premier la lève.
    { const E = monter(), P = E.P; P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 5; i++) P.db.cp.push(E.fiche(i));
      await P.writeAutoSave(); E.avance(60000); E.panne(true);
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; });
      P.db.cp.push(E.fiche(66));
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; });
      await P.writeAutoSave(); E.avance(60000);
      const attente = () => vm.runInContext('!!writeAutoSave.effacerDu', P);
      const a = [P.db.cp.length, E.nb(), E.copies().length, attente(), etat(E)];
      P.undo(); await P.writeAutoSave(); E.avance(60000);
      const b = [P.db.cp.length, E.nb(), E.copies().length, attente(), etat(E)];
      P.undo(); await P.writeAutoSave();
      const c = [P.db.cp.length, E.nb(), E.copies().length, attente(), etat(E)];
      if (JSON.stringify(a) !== '[0,5,0,true,"effacement"]') ko('[FIN-1a] deux « Effacer » en moins d\'une seconde, 1re écriture (copie impossible) : app, fichier, copies, attente, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [0,5,0,true,"effacement"])');
      if (JSON.stringify(b) !== '[1,5,0,true,"effacement"]') ko('[FIN-1a] Ctrl+Z du second « Effacer » : ' + JSON.stringify(b) + ' (attendu [1,5,0,true,"effacement"] : l\'attente tient, la base effacée n\'est pas écrite sans sa copie)');
      if (JSON.stringify(c) !== '[5,5,0,false,"normal"]') ko('[FIN-1a] Ctrl+Z du premier « Effacer » : ' + JSON.stringify(c) + ' (attendu [5,5,0,false,"normal"] : l\'attente tombe comme avant)'); }
    // i) [FIN-2a] A5 (🟡1 de [SAFE-13]) — petite base (5 fiches : la garde de taille ne joue pas) ; « Effacer », puis dans la même
    //    seconde la suppression d'un courtier de la banque (geste à signal qui remplaçait celui d'« Effacer »), écriture :
    //    copie possible → effacement écrit AVEC la copie des 5 fiches ; copie impossible → rien d'écrit, l'attente le dit.
    for (const pn of [false, true]) { const E = monter(), P = E.P; P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 5; i++) P.db.cp.push(E.fiche(i));
      P.db.courtiers = [{ id: 'c1', nom: 'Courtier banque' }]; await P.writeAutoSave(); E.avance(60000); E.panne(pn);
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; });
      P.pushUndo('Suppr courtier'); P.db.courtiers = [];
      await P.writeAutoSave();
      const attente = vm.runInContext('!!writeAutoSave.effacerDu', P), cop = E.copies().map((k) => JSON.parse(E.disk[k].t).cp.length);
      const a = [E.nb(), JSON.stringify(cop), attente, etat(E)], att = pn ? '[5,"[]",true,"effacement"]' : '[0,"[5]",false,"normal"]';
      if (JSON.stringify(a) !== att) ko('[FIN-2a] « Effacer » puis suppression d\'un courtier dans la même seconde, petite base, copie ' + (pn ? 'impossible' : 'possible') + ' : fichier, copies, attente, ligne d\'état = ' + JSON.stringify(a) + ' (attendu ' + att + ' : rien d\'écrit sans la copie)'); }
  } catch (e) { ko('[SAUV-4] essai impossible : ' + e.message); }
  // [SAUV-5] B5 — écritures qui se chevauchent : réponses de saveJSON différées, servies dans l'ordre des appels
  try {
    const EFF = 'Effacer les dossiers clients', dit = /Effacement pas encore écrit/;
    const depart = async () => { const E = monter(), P = E.P; P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 20; i++) P.db.cp.push(E.fiche(i));
      P.db.templates = []; for (let i = 0; i < 6; i++) P.db.templates.push({ id: 't' + i, corps: 'Bonjour, voici un gabarit de courriel assez long. '.repeat(40) }); // la garde de taille ne joue pas
      await P.writeAutoSave(); E.avance(60000);
      const file = [], direct = E.M.h_save_json_; let differe = true;
      E.M.h_save_json_ = (j, o) => (differe ? new Promise((res) => { file.push(() => direct(j, o).then(res)); }) : direct(j, o));
      E.servir = async () => { while (file.length) { await file.shift()(); await new Promise((r) => setTimeout(r, 0)); } };
      E.direct = () => { differe = false; };
      return E; };
    const etat = (E) => dit.test(E.etats.slice(-1)[0] || '') ? 'effacement' : /^✅/.test(E.etats.slice(-1)[0] || '') ? 'normal' : 'autre';
    const avis = (E) => E.toasts.filter((t) => dit.test(t)).length;
    // e) une écriture ordinaire encore en cours quand « Effacer » part ; la copie de l'effacement échoue
    { const E = await depart(), P = E.P; E.panne(true);
      P.db.cp[0].notes = 'retouche'; const w1 = P.writeAutoSave();
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); const w2 = P.writeAutoSave();
      await E.servir(); await w1; await w2; E.direct();
      const a = [E.nb(), E.copies().length, avis(E), etat(E)];
      E.avance(5000); await P.writeAutoSave();
      const b = [E.nb(), E.copies().length, avis(E), etat(E)];
      E.panne(false); E.avance(5000); await P.writeAutoSave();
      const c = [E.nb(), E.copies().length, E.copies().length ? JSON.parse(E.disk[E.copies()[0]].t).cp.length : -1, etat(E)];
      if (JSON.stringify(a) !== '[20,0,1,"effacement"]') ko('[SAUV-5] B1/B2 écriture ordinaire en cours, puis « Effacer » dont la copie échoue : fichier, copies, avis, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [20,0,1,"effacement"] : rien d\'écrit, l\'utilisateur averti)');
      if (JSON.stringify(b) !== '[20,0,1,"effacement"]') ko('[SAUV-5] B1 l\'écriture suivante, copie toujours impossible : ' + JSON.stringify(b) + ' (attendu [20,0,1,"effacement"] : l\'effacement n\'est pas écrit sans sa copie)');
      if (JSON.stringify(c) !== '[0,1,20,"normal"]') ko('[SAUV-5] B1 copie redevenue possible : ' + JSON.stringify(c) + ' (attendu [0,1,20,"normal"] : effacement écrit avec la copie des 20 fiches)'); }
    // j) [FIN-2a] A3 — une écriture « avec copie » (premier « Effacer ») est encore en route quand un second « Effacer » part, suivi dans la même seconde d'une suppression de courtier :
    //    sa réussite ne solde pas le second ; l'écriture suivante redemande la copie (copie impossible → rien d'écrit).
    { const E = await depart(), P = E.P;
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); P.db.cp.push(E.fiche(70)); const w1 = P.writeAutoSave();
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); P.pushUndo('Suppr courtier'); P.db.courtiers = [];
      await E.servir(); await w1; E.direct(); E.panne(true); E.avance(5000); await P.writeAutoSave();
      const a = [E.nb(), E.copies().length, vm.runInContext('!!writeAutoSave.effacerDu', P), etat(E)];
      E.panne(false); E.avance(5000); await P.writeAutoSave();
      const b = [E.nb(), E.copies().map((k) => JSON.parse(E.disk[k].t).cp.length).sort().join(','), vm.runInContext('!!writeAutoSave.effacerDu', P)];
      if (JSON.stringify(a) !== '[1,1,true,"effacement"]') ko('[FIN-2a] second « Effacer » pendant qu\'une écriture avec copie est en route, puis copie impossible : fichier, copies, attente, ligne d\'état = ' + JSON.stringify(a) + ' (attendu [1,1,true,"effacement"] : la fiche saisie entre les deux n\'est pas effacée du fichier sans copie)');
      if (JSON.stringify(b) !== '[0,"1,20",false]') ko('[FIN-2a] puis copie redevenue possible : ' + JSON.stringify(b) + ' (attendu [0,"1,20",false] : second effacement écrit avec la copie de la fiche saisie)'); }
    // f) « Effacer » en cours, Ctrl+Z avant sa réponse (copie impossible) : le fichier n'est pas figé, la ligne d'état finit juste
    { const E = await depart(), P = E.P; E.panne(true);
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); const w1 = P.writeAutoSave();
      P.undo(); const w2 = P.writeAutoSave();
      await E.servir(); await w1; await w2; E.direct();
      E.avance(5000); P.db.cp.find((x) => x.id === 'r3').telephone = '418-555-NOUVEAU'; await P.writeAutoSave();
      const a = [E.nb(), (JSON.parse(E.disk['DIR/CRM-Pro-autosauve.json'].t).cp.find((x) => x.id === 'r3') || {}).telephone, E.copies().length, avis(E), etat(E)];
      if (JSON.stringify(a) !== '[20,"418-555-NOUVEAU",0,0,"normal"]') ko('[SAUV-5] B3 « Effacer » en cours, Ctrl+Z avant sa réponse (copie impossible), une saisie : ' + JSON.stringify(a) + ' (attendu [20,"418-555-NOUVEAU",0,0,"normal"])'); }
    // g) « Effacer » en cours (copie possible), Ctrl+Z avant sa réponse : l'effacement part avec sa copie, puis le fichier reprend les fiches
    { const E = await depart(), P = E.P;
      P.pushUndo(EFF); P.TABS.forEach((t) => { P.db[t] = []; }); const w1 = P.writeAutoSave();
      P.undo(); const w2 = P.writeAutoSave();
      await E.servir(); await w1; await w2; E.direct();
      const a = [E.nb(), E.copies().length, E.copies().length ? JSON.parse(E.disk[E.copies()[0]].t).cp.length : -1, etat(E)];
      if (JSON.stringify(a) !== '[20,1,20,"normal"]') ko('[SAUV-5] B3 « Effacer » en cours (copie possible), Ctrl+Z avant sa réponse : ' + JSON.stringify(a) + ' (attendu [20,1,20,"normal"])'); }
  } catch (e) { ko('[SAUV-5] essai impossible : ' + e.message); }
  // S2
  try {
    const E = monter(); const P = E.P;
    P.TABS.forEach((t) => { P.db[t] = []; }); for (let i = 0; i < 10; i++) P.db.cp.push(E.fiche(i)); await P.writeAutoSave();
    const b1 = await E.M['h_backup-now'](); P.db.cp.push(E.fiche(99)); await P.writeAutoSave(); const b2 = await E.M['h_backup-now'](); const b3 = await E.M['h_backup-now']();
    const noms = [b1.file, b2.file, b3.file], liste = await E.M['h_backup-list']();
    const re = /^CRM-Pro-avant-import-\d{4}-\d\d-\d\d-\d{4}-\d\d(-\d+)?\.json$/;
    const pb = [];
    if (new Set(noms).size !== 3 || E.copies().length !== 3) pb.push('noms ' + JSON.stringify(noms) + ', copies sur le disque ' + E.copies().length);
    if (!noms.every((n) => re.test(n || ''))) pb.push('nom pas à la seconde : ' + JSON.stringify(noms));
    if (b1.file && E.disk['BK/' + b1.file] && JSON.parse(E.disk['BK/' + b1.file].t).cp.length !== 10) pb.push('la 1re copie a été réécrite');
    if (!liste.ok || liste.files.length !== 3 || !liste.files.every((f) => f.type === 'avant-import')) pb.push('liste « Restaurer » : ' + (liste.files || []).length + ' copie(s)');
    const nomRe = (mj.match(/const BACKUP_NAME_RE = (\/[^\n]*\/);/) || [])[1];
    if (!nomRe || !noms.every((n) => new Function('return ' + nomRe)().test(n))) pb.push('nom refusé à la lecture (BACKUP_NAME_RE)');
    if (!/\.filter\(f => \/\^CRM-Pro-\(autosauve\|avant-import\)-\.\*\\\.json\$\/\.test\(f\)\)\s*\.forEach/.test(mj)) pb.push('la rotation de 14 jours ne prend plus toutes les copies');
    if (pb.length) ko('S2 ' + pb.join(' ; '));
  } catch (e) { ko('S2 essai impossible : ' + e.message); }
  // S3 à S5, S8 (présence)
  const COPIE = 'Copie de ton fichier d’avant gardée : Paramètres → Sauvegarde → Restaurer une sauvegarde (étiquette « Avant import »)';
  const nCopie = H.split(COPIE).length - 1;
  if (nCopie < 5) ko('S3 l\'annonce de la copie (chemin complet, étiquette) n\'est pas partout : ' + nCopie + ' fois (attendu 5 : sauvegarde, notes de migration, fin d\'import JSON, restauration, import de contacts)');
  if (!/alert\("Données importées !\\n\\nMigration automatique :\\n• "\+migrNotes\.join\("\\n• "\)\+\(_restCopie\?"\\n\\nCopie de ton fichier/.test(H)) ko('S3 la fenêtre des notes de migration ne dit pas que la copie est gardée');
  if (/Copie de ton fichier d’avant gardée : Paramètres → Restaurer une sauvegarde/.test(H)) ko('S3 il reste une annonce au chemin incomplet');
  if (!/_impGo\(5\);\n\s*if\(_impCopie\)toast\("Copie de ton fichier/.test(H)) ko('S3 import de contacts : l\'annonce ne part pas après l\'écran de fin');
  if (H.indexOf('(cr&eacute;&eacute;e juste avant un import, une restauration ou un effacement)') < 0) ko('S3 la description de « Restaurer une sauvegarde » ne cite pas l\'effacement');
  const DEUX = 'Pas voulu ? Ne touche pas au fichier. Sur l’autre poste, Ctrl+Z défait le dernier geste : si c’était celui-là, les fiches reviennent ici aussi et la sauvegarde reprend ; sinon, là-bas : Paramètres → Sauvegarde → Restaurer une sauvegarde. ';
  if (H.indexOf(DEUX) < 0 || /Sur l’autre poste, fais Ctrl\+Z/.test(H)) ko('S4 le bandeau du travail à deux promet encore sans condition');
  if (H.split('renomme le fichier CRM-Pro-autosauve.json (par exemple en ancien-CRM-Pro-autosauve.json) : la sauvegarde reprend').length - 1 !== 2) ko('S5 les deux bandeaux ne donnent pas l\'exemple de nom');
  if (H.indexOf('juste avant un import</strong>, une restauration ou un effacement.') < 0) ko('S8 l\'aide ne cite pas l\'effacement');
  if (!k) ok('Sauvegarde [SAUV-3] : S1 « Effacer » jamais écrit sans sa copie, raison dite, nouvel essai à l\'écriture suivante (essai) ; S2 copies à la seconde, aucune écrasée, toutes listées (essai) ; S3 annonce complète partout, en toast long ou dans le message de fin ; S4 bandeau du travail à deux conditionnel ; S5 exemple de nom ; S8 aide alignée ; [SAUV-4] l\'attente d\'« Effacer » tombe quand l\'effacement est défait (Ctrl+Z) ou remplacé (restauration / Import JSON), reste tant qu\'il tient, et la garde de taille rejoue ensuite (essais) ; [SAUV-5] la réussite d\'une écriture ordinaire en cours ne lève pas l\'attente (essai, écritures qui se chevauchent)');
})();

// ── 3zd. Données : exemple (promesse) désigné par le acheteurId d'une vraie fiche ([DIV-4] D2) ──
// Un vrai acte vendu (vc) porte le badge 👤 de la double représentation : acheteurId désigne la promesse de l'acheteur.
// Si cette promesse est un exemple intact, elle reste, au retrait (_exemplesAuDossier) comme à la fusion du fichier
// (_exemplesFiltre) ; l'exemple que rien ne désigne part toujours. Essais exécutés avec les vraies fonctions extraites ;
// asynchrone : le verdict l'attend (_essaiDiv4).
const _essaiDiv4 = (async () => {
  let k = 0; const ko = (m) => { fail('Données [DIV-4] : ' + m); k++; };
  const H = html.replace(/\r\n/g, '\n');
  const fn = (debut) => { const i = H.indexOf(debut); return i < 0 ? '' : H.slice(i, H.indexOf('\n}', i) + 2); };
  const ligne = (debut) => { const i = H.indexOf(debut); return i < 0 ? '' : H.slice(i, H.indexOf('\n', i)); };
  try {
    const parts = [ligne('var EX_COLLS='), ligne('var EX_VUES='), fn('async function _exemplesAuDossier(etranger){'), fn('function _exIdsEtrangers(imported){'), fn('function _exForme(r){'), fn('function _exemplesFiltre(imported){')];
    if (parts.some((p) => !p)) throw new Error('fonctions des exemples introuvables');
    const TABS = ['cp', 'vp', 'a', 'pa', 'v', 'ac', 'vc', 'archac', 'archvc', 'archpa', 'ca'], COLLS = TABS.concat(['demandes', 'courtiers', 'refsh']);
    const cp = (o) => JSON.parse(JSON.stringify(o));
    const semis = (t) => ({ pa: [{ id: t + 'p', prenom: 'Luc', nom: 'Promesse', notes: 'EXEMPLE' }, { id: t + 'q', prenom: 'Sans', nom: 'Lien', notes: 'EXEMPLE' }] });
    const poste = (nom, t) => {
      const store = {}, ls = { getItem: (x) => (x in store ? store[x] : null), setItem: (x, v) => { store[x] = String(v); }, removeItem: (x) => { delete store[x]; } };
      const db = {}; COLLS.forEach((c) => { db[c] = []; });
      const s = semis(t), ids = {};
      Object.keys(s).forEach((c) => { db[c] = cp(s[c]); ids[c] = {}; s[c].forEach((r) => { ids[c][r.id] = JSON.stringify(r); }); });
      ls.setItem('crmpro-seed-ex', JSON.stringify({ ids, dir: 'D/CRM-Pro-autosauve.json' }));
      const P = { nom, t, db };
      const win = { electronAPI: { getAutosavePath: async () => 'D/CRM-Pro-autosauve.json', syncList: async () => ({ ok: true, files: [] }), syncRead: async () => ({ ok: true, data: '' }) } };
      return Object.assign(P, new Function('localStorage', 'window', 'db', '_syncJournalName', 'rall', 'console', 'TABS', '_syncOn', 'sdb',
        parts.join('\n') + '\nreturn {dec:_exemplesAuDossier, ids:_exIdsEtrangers, filtre:_exemplesFiltre};')(
        ls, win, db, () => 'journal-' + nom + '.jsonl', () => {}, { log() {} }, TABS, () => false, () => {}));
    };
    // vraie fiche : un acte vendu dont le badge 👤 (acheteurId) désigne la promesse d'exemple du poste
    const vraie = (P) => { P.db.vc.push({ id: 'm3zzzzzz3', adresse: '12 rue du Vrai Acte', acheteurNom: 'Luc Promesse', acheteurId: P.t + 'p' }); };
    const etat = (P, t) => [P.db.pa.some((r) => r.id === t + 'p') ? 'promesse désignée gardée' : 'PROMESSE DÉSIGNÉE RETIRÉE', P.db.pa.some((r) => r.id === t + 'q') ? 'promesse sans lien GARDÉE' : 'promesse sans lien retirée'].join(', ');
    const att = 'promesse désignée gardée, promesse sans lien retirée';
    // a) _exemplesAuDossier : P2 (semis plus récent) rejoint un dossier plus ancien → il retire ses exemples intacts,
    //    sauf la promesse que son vrai acte désigne
    const P2 = poste('p2', 'm2bbbbbb'); vraie(P2); await P2.dec(['m1aaaaaaz']);
    const ra = etat(P2, 'm2bbbbbb');
    if (ra !== att) ko('D1 retrait des exemples (_exemplesAuDossier) : ' + ra + ' (attendu ' + att + ')');
    // b) _exemplesFiltre : P1 (semis plus ancien, garde les siens) fusionne le fichier de P2 → les exemples de P2 sont
    //    écartés, sauf la promesse que le vrai acte du fichier désigne
    const P1 = poste('p1', 'm1aaaaaa'), Q = poste('q2', 'm2bbbbbb'); vraie(Q);
    const imported = cp(Q.db); await P1.dec(P1.ids(imported)); P1.filtre(imported);
    COLLS.forEach((c) => { const chez = {}; P1.db[c].forEach((r) => { chez[r.id] = 1; }); (imported[c] || []).forEach((r) => { if (!chez[r.id]) P1.db[c].push(r); }); });
    const rb = etat(P1, 'm2bbbbbb');
    if (rb !== att) ko('D1 fusion du fichier (_exemplesFiltre) : ' + rb + ' (attendu ' + att + ')');
  } catch (e) { ko('D1 essai impossible : ' + e.message); }
  if (!k) ok('Données [DIV-4] : D1 promesse d\'exemple désignée par le acheteurId d\'un vrai acte gardée, au retrait comme à la fusion du fichier ; l\'exemple sans lien part (essais exécutés)');
})();

// ── 4. package.json ─────────────────────────────────────────────────
(() => {
  const raw = fs.readFileSync(PKG);
  if (raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF) { fail('package.json a un BOM UTF-8 → electron-builder va crasher. Ré-écrire via node fs.writeFileSync.'); return; }
  let j;
  try { j = JSON.parse(raw.toString('utf8')); }
  catch (e) { fail('package.json JSON invalide : ' + e.message); return; }
  if (!j.version) { fail('package.json sans version'); return; }
  ok('package.json OK — version ' + j.version + ', pas de BOM');
})();

// ── Verdict ─────────────────────────────────────────────────────────
Promise.all([_essaiSemis, _essaiTardif, _essaiDiv1, _essaiGarde, _essaiDiv2, _essaiSauv2, _essaiDiv3, _essaiSauv3, _essaiDiv4]).catch((e) => fail('essai asynchrone : ' + e.message)).then(() => {
console.log('\n' + '─'.repeat(50));
if (errors > 0) {
  console.log('❌ ' + errors + ' ERREUR(S) — NE PAS PUBLIER avant correction.');
  process.exit(1);
} else {
  console.log('✅ Tout est bon' + (warnings ? ' (' + warnings + ' avertissement(s))' : '') + ' — publish autorisé.');
  process.exit(0);
}
});
