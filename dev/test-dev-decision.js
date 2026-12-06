// [DEV-1] Test isolé de la décision du mode DEV, extraite TELLE QUELLE de electron-app/main.js.
//   node dev\test-dev-decision.js
// Prouve : version empaquetée = jamais DEV ; valeurs interdites refusées ; bonne valeur acceptée.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'electron-app', 'main.js'), 'utf8');
function extraire(nom) {
  const i = src.indexOf('function ' + nom + '(');
  if (i < 0) throw new Error(nom + ' introuvable dans main.js');
  let n = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) { if (src[k] === '{') n++; else if (src[k] === '}' && --n === 0) return src.slice(i, k + 1); }
  throw new Error(nom + ' mal formée');
}
const code = ['_devEstDans', '_devABackup', '_devDecision'].map(extraire).join('\n') + '\nreturn { _devDecision, _devEstDans };';
const { _devDecision } = new Function('path', code)(path.win32);

const DOCS = 'C:\\Users\\Client\\Documents';
const UD = 'C:\\Users\\Client\\AppData\\Roaming\\crm-pro-courtage';
const interdits = () => [DOCS, UD, 'C:\\Users\\Client\\AppData\\Roaming\\TRI-ANGLE', UD];
let ok = 0, ko = 0;
function verifie(nom, obtenu, attendu) {
  const bon = attendu(obtenu);
  console.log((bon ? 'OK  ' : 'ÉCHEC ') + nom + ' → ' + JSON.stringify(obtenu));
  bon ? ok++ : ko++;
}
const actif = r => r.actif === true && !r.erreur, inactif = r => r.actif === false && !r.erreur, refus = r => !!r.erreur && !r.actif;

// P6 — version empaquetée : JAMAIS DEV, quelle que soit la valeur (bonne ou interdite), et sans même consulter les dossiers.
let consulte = false;
const espion = () => { consulte = true; return interdits(); };
for (const v of ['C:\\Tri-Angle-DEV\\donnees', 'relatif', DOCS + '\\TRI-ANGLE Backup', UD, 'C:\\']) {
  verifie('empaquetée + TRIANGLE_DEV=' + v, _devDecision(v, true, espion), inactif);
}
verifie('empaquetée : dossiers jamais consultés', consulte, c => c === false);

// Sans variable : rien
verifie('code source sans variable', _devDecision(undefined, false, interdits), inactif);
verifie('code source, variable vide', _devDecision('', false, interdits), inactif);

// Bonne valeur
verifie('C:\\Tri-Angle-DEV\\donnees', _devDecision('C:\\Tri-Angle-DEV\\donnees', false, interdits), actif);

// P4 — valeurs interdites (E3)
const interditesE3 = {
  'chemin relatif': 'donnees',
  'chemin relatif avec point': '.\\donnees',
  'contient TRI-ANGLE Backup': 'C:\\Tri-Angle-DEV\\TRI-ANGLE Backup\\x',
  'TRI-ANGLE Backup (casse différente)': 'D:\\tri-angle backup',
  'vrai dossier H:': 'H:\\Mon disque\\TRI-ANGLE Backup',
  'dans Documents': DOCS + '\\essai',
  'Documents lui-même': DOCS,
  'parent de Documents (C:\\)': 'C:\\',
  'parent de Documents (profil)': 'C:\\Users\\Client',
  'dans le userData normal': UD + '\\dev',
  'userData de l\'app installée': 'C:\\Users\\Client\\AppData\\Roaming\\TRI-ANGLE',
  'remontée ..': 'C:\\Tri-Angle-DEV\\..\\Users\\Client\\Documents\\x'
};
for (const [nom, v] of Object.entries(interditesE3)) verifie('refus : ' + nom, _devDecision(v, false, interdits), refus);

console.log('\n' + ok + ' OK, ' + ko + ' ÉCHEC');
process.exit(ko ? 1 : 0);
