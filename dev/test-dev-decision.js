// [DEV-1] Test isolé de la décision du mode DEV, extraite TELLE QUELLE de electron-app/main.js.
//   node dev\test-dev-decision.js
// Prouve : version empaquetée = jamais DEV ; valeurs interdites refusées ; bonne valeur acceptée.
// [DEV-1c] Emplacements RÉELS : nom court, jonction, \\?\, chemin réseau, casse. Les noms courts et les jonctions
// sont fabriqués par le test dans des dossiers LEURRES (dossier temporaire, supprimé à la fin) ; les vrais chemins
// ne servent qu'à la décision (lecture du chemin réel, aucune écriture, aucun lancement).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const src = fs.readFileSync(path.join(__dirname, '..', 'electron-app', 'main.js'), 'utf8');
function extraire(nom) {
  const i = src.indexOf('function ' + nom + '(');
  if (i < 0) throw new Error(nom + ' introuvable dans main.js');
  let n = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}' && --n === 0) return src.slice(i, k + 1); }
  throw new Error(nom + ' mal formée');
}
const code = ['_devReel', '_devReseau', '_devEstDans', '_devABackup', '_devDecision', '_devHors'].map(extraire).join('\n') +
  '\nreturn { _devDecision, _devEstDans, _devABackup, _devHors, _devReel };';
const charger = (racine) => new Function('path', 'fs', 'DEV_RACINE', code)(path.win32, fs, racine || null);
const { _devDecision, _devEstDans, _devABackup } = charger(null);

const PROFIL = os.homedir();
const DOCS = path.join(PROFIL, 'Documents');
const APPDATA = process.env.APPDATA || path.join(PROFIL, 'AppData', 'Roaming');
const UD = path.join(APPDATA, 'crm-pro-courtage');
const interdits = () => [DOCS, UD, path.join(APPDATA, 'TRI-ANGLE'), UD];
let ok = 0, ko = 0, na = 0;
function verifie(nom, obtenu, attendu) {
  const bon = attendu(obtenu);
  console.log((bon ? 'OK  ' : 'ÉCHEC ') + nom + ' → ' + JSON.stringify(obtenu));
  bon ? ok++ : ko++;
}
function sansObjet(nom, pourquoi) { console.log('S.O. ' + nom + ' (' + pourquoi + ')'); na++; }
const actif = r => r.actif === true && !r.erreur, inactif = r => r.actif === false && !r.erreur, refus = r => !!r.erreur && !r.actif;
// Nom court 8.3 d'un dossier existant (Windows) ; null s'il n'y en a pas.
function nomCourt(p) {
  try {
    const r = execFileSync('cmd.exe', ['/d', '/s', '/c', '"for %I in ("' + p + '") do @echo %~sI"'],
      { encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true }).trim();
    return r && r.toLowerCase() !== p.toLowerCase() && r.includes('~') ? r : null;
  } catch (e) { return null; }
}

// P6 — version empaquetée : JAMAIS DEV, quelle que soit la valeur (bonne ou interdite), et sans même consulter les dossiers.
let consulte = false;
const espion = () => { consulte = true; return interdits(); };
for (const v of ['C:\\Tri-Angle-DEV\\donnees', 'relatif', DOCS + '\\TRI-ANGLE Backup', UD, 'C:\\', '\\\\?\\C:\\x', 'C:\\Users\\Client\\DOCUME~1\\TRI-AN~1']) {
  verifie('empaquetée + TRIANGLE_DEV=' + v, _devDecision(v, true, espion), inactif);
}
verifie('empaquetée : dossiers jamais consultés', consulte, c => c === false);

// Sans variable : rien
verifie('code source sans variable', _devDecision(undefined, false, interdits), inactif);
verifie('code source, variable vide', _devDecision('', false, interdits), inactif);

// Bonne valeur
verifie('C:\\Tri-Angle-DEV\\donnees', _devDecision('C:\\Tri-Angle-DEV\\donnees', false, interdits), actif);
verifie('casse : C:\\TRI-ANGLE-DEV\\DONNEES', _devDecision('C:\\TRI-ANGLE-DEV\\DONNEES', false, interdits), actif);

// [FIN-2b] B1 — app.getPath lève (vu par LP : « Failed to get 'appData' path ») : refus propre avec une raison courte,
// au lieu de l'erreur brute d'Electron ; version empaquetée : la fonction n'est jamais appelée.
const leve = () => { throw new Error("Failed to get 'appData' path"); };
verifie("B1 refus propre : app.getPath('appData') lève", _devDecision('C:\\Tri-Angle-DEV\\donnees', false, leve), (r) => refus(r) && /illisible/.test(r.erreur) && /appData/.test(r.erreur) && r.erreur.length < 200);
verifie('B1 empaquetée : même avec un emplacement illisible, rien ne change', _devDecision('C:\\Tri-Angle-DEV\\donnees', true, leve), inactif);

// P4 — valeurs interdites (E3)
const interditesE3 = {
  'chemin relatif': 'donnees',
  'chemin relatif avec point': '.\\donnees',
  'contient TRI-ANGLE Backup': 'C:\\Tri-Angle-DEV\\TRI-ANGLE Backup\\x',
  'TRI-ANGLE Backup (casse différente)': 'D:\\tri-angle backup',
  'vrai dossier H:': 'H:\\Mon disque\\TRI-ANGLE Backup',
  'dans Documents': DOCS + '\\essai',
  'Documents lui-même': DOCS,
  'Documents en majuscules': DOCS.toUpperCase() + '\\essai',
  'parent de Documents (C:\\)': 'C:\\',
  'parent de Documents (profil)': PROFIL,
  'dans le userData normal': UD + '\\dev',
  'userData de l\'app installée': path.join(APPDATA, 'TRI-ANGLE'),
  'remontée ..': 'C:\\Tri-Angle-DEV\\..\\Users\\Client\\Documents\\x',
  // [DEV-1c] C1 — réseau et préfixes
  'préfixe \\\\?\\': '\\\\?\\C:\\Tri-Angle-DEV\\donnees',
  'préfixe \\\\?\\ vers Documents': '\\\\?\\' + DOCS + '\\x',
  'préfixe \\\\.\\': '\\\\.\\C:\\Tri-Angle-DEV\\donnees',
  'réseau \\\\localhost\\C$': '\\\\localhost\\C$\\Tri-Angle-DEV\\donnees',
  'réseau //127.0.0.1/C$': '//127.0.0.1/C$/Tri-Angle-DEV/donnees',
  'point final (Documents.)': DOCS + '.\\x',
  'espace final (Documents )': DOCS + ' \\x',
  'points et espaces (Documents. .)': DOCS + '. .\\x',
  'lecteur absent': 'Q:\\essai-dev1c'
};
for (const [nom, v] of Object.entries(interditesE3)) verifie('refus : ' + nom, _devDecision(v, false, interdits), refus);

// [DEV-1c] C1 — VRAIS chemins courts (décision seule, rien lancé, rien écrit)
const vraisCourts = [
  ['nom court du vrai Documents', DOCS, '\\essai'],
  ['nom court du vrai Documents\\TRI-ANGLE Backup', path.join(DOCS, 'TRI-ANGLE Backup'), ''],
  ['nom court du userData crm-pro-courtage', UD, '\\x']
];
for (const [nom, long, suite] of vraisCourts) {
  const c = fs.existsSync(long) ? nomCourt(long) : null;
  if (!c) { sansObjet(nom, 'pas de nom court sur ce poste'); continue; }
  verifie('refus : ' + nom + ' (' + c + suite + ')', _devDecision(c + suite, false, interdits), refus);
}

// [DEV-1c] C1 — LEURRES : jonctions et noms courts fabriqués ici
const L = fs.mkdtempSync(path.join(os.tmpdir(), 'tri-dev1c-'));
try {
  const DOCS_L = path.join(L, 'Documents Leurre Tres Long');
  const BACKUP_L = path.join(DOCS_L, 'TRI-ANGLE Backup');
  const UD_L = path.join(L, 'userData Leurre Tres Long');
  const RAC = path.join(L, 'racine essai longue');
  for (const d of [BACKUP_L, UD_L, RAC]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(BACKUP_L, 'CRM-Pro-autosauve.json'), '{"leurre":true}');
  const avant = fs.readFileSync(path.join(BACKUP_L, 'CRM-Pro-autosauve.json'), 'utf8');
  const interditsL = () => [DOCS_L, UD_L];
  const jonction = (cible, lien) => fs.symlinkSync(cible, lien, 'junction');
  jonction(DOCS_L, path.join(L, 'jonction vers documents'));
  jonction(BACKUP_L, path.join(L, 'jonction vers backup'));
  jonction(DOCS_L, path.join(RAC, 'lien'));          // jonction DANS la racine, vers dehors
  jonction(BACKUP_L, path.join(RAC, 'lien backup'));  // jonction DANS la racine, vers un « TRI-ANGLE Backup »

  verifie('leurre : bonne racine', _devDecision(RAC, false, interditsL), actif);
  verifie('refus : leurre Documents (long)', _devDecision(path.join(DOCS_L, 'x'), false, interditsL), refus);
  verifie('refus : jonction vers leurre Documents', _devDecision(path.join(L, 'jonction vers documents', 'x'), false, interditsL), refus);
  verifie('refus : jonction vers leurre TRI-ANGLE Backup', _devDecision(path.join(L, 'jonction vers backup'), false, interditsL), refus);
  verifie('refus : jonction dans la racine (racine\\lien\\x)', _devDecision(path.join(RAC, 'lien', 'x'), false, interditsL), refus);
  const cDocs = nomCourt(DOCS_L), cBackup = nomCourt(BACKUP_L);
  if (cDocs) verifie('refus : nom court du leurre Documents (' + cDocs + '\\x)', _devDecision(cDocs + '\\x', false, interditsL), refus);
  else sansObjet('nom court du leurre Documents', 'noms courts désactivés sur ce disque');
  if (cBackup) verifie('refus : nom court du leurre TRI-ANGLE Backup (' + cBackup + ')', _devDecision(cBackup, false, interditsL), refus);
  else sansObjet('nom court du leurre TRI-ANGLE Backup', 'noms courts désactivés sur ce disque');
  verifie('refus : leurre Documents en majuscules', _devDecision(DOCS_L.toUpperCase() + '\\x', false, interditsL), refus);

  // racine dont « userData » ou « sauvegardes » est une jonction vers dehors
  const RAC2 = path.join(L, 'racine piegee');
  fs.mkdirSync(RAC2);
  jonction(path.join(L, 'dehors'), path.join(RAC2, 'sauvegardes')); // cible absente : lien cassé
  verifie('refus : racine\\sauvegardes = jonction cassée', _devDecision(RAC2, false, interditsL), refus);
  fs.mkdirSync(path.join(L, 'dehors'));
  verifie('refus : racine\\sauvegardes = jonction vers dehors', _devDecision(RAC2, false, interditsL), refus);
  const RAC3 = path.join(L, 'racine piegee 2');
  fs.mkdirSync(RAC3);
  jonction(UD_L, path.join(RAC3, 'userData'));
  verifie('refus : racine\\userData = jonction vers le leurre userData', _devDecision(RAC3, false, interditsL), refus);

  // _devEstDans / _devABackup / _devHors : la jonction DANS la racine est « dehors » pour tous les canaux
  verifie('_devEstDans(racine\\lien\\x, racine) = faux', _devEstDans(path.join(RAC, 'lien', 'x'), RAC), r => r === false);
  verifie('_devEstDans(racine\\sauvegardes\\x, racine) = vrai', _devEstDans(path.join(RAC, 'sauvegardes', 'x'), RAC), r => r === true);
  verifie('_devABackup(racine\\lien backup) = vrai', _devABackup(path.join(RAC, 'lien backup')), r => r === true);
  const H = charger(RAC)._devHors;
  verifie('_devHors(racine\\sauvegardes) = faux', H(path.join(RAC, 'sauvegardes')), r => r === false);
  verifie('_devHors(RACINE en majuscules\\sauvegardes) = faux', H(path.join(RAC.toUpperCase(), 'sauvegardes')), r => r === false);
  verifie('_devHors(racine\\lien) = vrai', H(path.join(RAC, 'lien')), r => r === true);
  verifie('_devHors(racine\\lien\\PiecesJointes\\x.txt) = vrai', H(path.join(RAC, 'lien', 'PiecesJointes', 'x.txt')), r => r === true);
  verifie('_devHors(racine\\lien backup) = vrai', H(path.join(RAC, 'lien backup')), r => r === true);
  verifie('_devHors(\\\\?\\racine\\sauvegardes) = vrai', H('\\\\?\\' + path.join(RAC, 'sauvegardes')), r => r === true);
  verifie('_devHors(\\\\localhost\\…) = vrai', H('\\\\localhost\\C$\\x'), r => r === true);
  const cRac = nomCourt(RAC);
  if (cRac) verifie('_devHors(nom court de la racine\\sauvegardes) = faux', H(cRac + '\\sauvegardes'), r => r === false);
  verifie('leurre TRI-ANGLE Backup inchangé', fs.readFileSync(path.join(BACKUP_L, 'CRM-Pro-autosauve.json'), 'utf8'), t => t === avant);
} finally {
  // les jonctions d'abord (rmdir enlève le lien sans toucher la cible), puis le reste
  (function enleveLiens(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) fs.rmdirSync(p);
      else if (e.isDirectory()) enleveLiens(p);
    }
  })(L);
  fs.rmSync(L, { recursive: true, force: true });
}

console.log('\n' + ok + ' OK, ' + ko + ' ÉCHEC, ' + na + ' sans objet');
process.exit(ko ? 1 : 0);
