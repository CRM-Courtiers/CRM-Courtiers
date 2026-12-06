// [DEV-1] Prépare la copie d'essai « TRI-ANGLE DEV » sur le poste.
//
//   node dev\preparer-dev.js            → C:\Tri-Angle-DEV
//   node dev\preparer-dev.js D:\Autre   → un autre dossier (absolu)
//
// Crée :
//   <racine>\moteur\      Electron + dépendances (copiés depuis electron-app\node_modules ; recopiés quand package-lock.json change), et une copie
//                         des fichiers source, rafraîchie par le lanceur à chaque démarrage. Jetable : jamais de git
//                         ici, jamais de code modifié ici. La seule copie de travail du code reste le dépôt.
//   <racine>\donnees\     données d'essai (userData + sauvegardes). Créé s'il manque, JAMAIS touché s'il existe.
//   <racine>\Lancer TRI-ANGLE DEV.cmd   recopie les sources depuis le dépôt, pose TRIANGLE_DEV, démarre.
//   + un raccourci « TRI-ANGLE DEV » sur le Bureau (si possible).
//
// Peut être relancé sans danger. Ne lit ni n'écrit aucune vraie donnée.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

if (process.platform !== 'win32') { console.error('Ce script vise Windows (poste de LP).'); process.exit(1); }

const DEPOT = path.resolve(__dirname, '..');
const RACINE = path.resolve(process.argv[2] || 'C:\\Tri-Angle-DEV');
if (!path.isAbsolute(process.argv[2] || 'C:\\Tri-Angle-DEV')) { console.error('Le dossier doit être absolu.'); process.exit(1); }
if (/tri-angle backup/i.test(RACINE)) { console.error('Refusé : un dossier « TRI-ANGLE Backup » ne peut pas servir de copie d\'essai.'); process.exit(1); }
if (path.resolve(RACINE).toLowerCase().startsWith(DEPOT.toLowerCase())) { console.error('Refusé : la copie d\'essai ne va pas dans le dépôt.'); process.exit(1); }

const MOTEUR = path.join(RACINE, 'moteur');
const APP = path.join(MOTEUR, 'electron-app');
const DONNEES = path.join(RACINE, 'donnees');
const LANCEUR = path.join(RACINE, 'Lancer TRI-ANGLE DEV.cmd');
const MARQUE = path.join(MOTEUR, '.dependances-copiees');

function etape(m) { console.log('• ' + m); }

// 1. Dossiers
fs.mkdirSync(APP, { recursive: true });
if (fs.existsSync(DONNEES)) etape('donnees existe déjà : laissé tel quel → ' + DONNEES);
else { fs.mkdirSync(DONNEES, { recursive: true }); etape('donnees créé → ' + DONNEES); }

// [DEV-1c] C4 — la copie d'essai ne doit pas tourner pendant qu'on remplace ses fichiers.
function devOuverte() {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "@(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '" + MOTEUR + "\\*' }).Count"],
      { encoding: 'utf8', windowsHide: true }).trim();
    return parseInt(out, 10) > 0;
  } catch (e) { return false; }
}
if (devOuverte()) { console.error('TRI-ANGLE DEV est ouverte : ferme-la, puis relance ce script.'); process.exit(1); }

// 2. Dépendances. robocopy : codes 0-7 = réussite, 8+ = échec.
// [DEV-1c] C4 — refaites quand electron-app\package-lock.json du dépôt diffère de la copie gardée dans le moteur
// (le lanceur compare les deux à chaque démarrage et prévient).
const electronExe = path.join(APP, 'node_modules', 'electron', 'dist', 'electron.exe');
const LOCK_DEPOT = path.join(DEPOT, 'electron-app', 'package-lock.json');
const LOCK_MOTEUR = path.join(APP, 'package-lock.json');
const memeLock = fs.existsSync(LOCK_MOTEUR) && fs.readFileSync(LOCK_MOTEUR).equals(fs.readFileSync(LOCK_DEPOT));
if (fs.existsSync(MARQUE) && fs.existsSync(electronExe) && memeLock) {
  etape('dépendances déjà en place et à jour (copie faite le ' + fs.readFileSync(MARQUE, 'utf8').trim() + ')');
} else {
  const src = path.join(DEPOT, 'electron-app', 'node_modules');
  if (fs.existsSync(MARQUE) && !memeLock) etape('package-lock.json a changé (ou copie jamais notée) : les dépendances sont recopiées');
  etape('copie des dépendances depuis ' + src + ' (long depuis le disque H:)…');
  const t0 = Date.now();
  // /MIR : le node_modules du MOTEUR (jetable, sous <racine>\moteur) devient identique à celui du dépôt.
  const r = spawnSync('robocopy', [src, path.join(APP, 'node_modules'), '/MIR', '/MT:16', '/R:2', '/W:2', '/NFL', '/NDL', '/NP', '/NJH'], { stdio: 'inherit' });
  let ok = r.status !== null && r.status < 8 && fs.existsSync(electronExe);
  if (!ok) {
    etape('copie incomplète (code ' + r.status + ') → npm ci dans le moteur');
    fs.copyFileSync(path.join(DEPOT, 'electron-app', 'package.json'), path.join(APP, 'package.json'));
    fs.copyFileSync(path.join(DEPOT, 'electron-app', 'package-lock.json'), path.join(APP, 'package-lock.json'));
    const n = spawnSync('npm.cmd', ['ci'], { cwd: APP, stdio: 'inherit', shell: true });
    ok = n.status === 0 && fs.existsSync(electronExe);
  }
  if (!ok) { console.error('ÉCHEC : Electron introuvable dans le moteur. Rien d\'autre n\'a été touché.'); process.exit(2); }
  fs.copyFileSync(LOCK_DEPOT, LOCK_MOTEUR); // [DEV-1c] C4 — référence pour le lanceur
  fs.writeFileSync(MARQUE, new Date().toISOString() + '\n');
  etape('dépendances copiées en ' + Math.round((Date.now() - t0) / 1000) + ' s');
}

// 3. Lanceur. ASCII seulement (cmd.exe). Les fichiers source sont recopiés à CHAQUE lancement.
const d = DEPOT, m = MOTEUR;
const cmd = [
  '@echo off',
  'rem TRI-ANGLE DEV - copie d\'essai. Genere par dev\\preparer-dev.js (depot TRI-ANGLE). Ne pas modifier ici.',
  'setlocal',
  'set "DEPOT=' + d + '"',
  'set "MOTEUR=' + m + '"',
  'set "ELECTRON_RUN_AS_NODE="',
  'set "TRIANGLE_TEST_USERDATA="',
  'set "TRIANGLE_DEV=' + DONNEES + '"',
  // [DEV-1c] C4 — déjà ouverte : l'ancienne fenêtre garderait l'ancien code. On le dit, on ne recopie rien.
  'powershell -NoProfile -NonInteractive -Command "if (@(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like \'%MOTEUR%\\*\' }).Count) { exit 3 } else { exit 0 }"',
  'if errorlevel 3 goto :ouverte',
  // [DEV-1c] C4 — dépendances du dépôt changées depuis la copie : on le dit et on indique quoi faire.
  'fc /b "%DEPOT%\\electron-app\\package-lock.json" "%MOTEUR%\\electron-app\\package-lock.json" >nul 2>&1',
  'if errorlevel 1 goto :dependances',
  ':copier',
  'copy /Y "%DEPOT%\\crm-pro.html" "%MOTEUR%\\crm-pro.html" >nul || goto :erreur',
  'copy /Y "%DEPOT%\\triangle-logo-full.png" "%MOTEUR%\\triangle-logo-full.png" >nul',
  'copy /Y "%DEPOT%\\triangle-logo-light.png" "%MOTEUR%\\triangle-logo-light.png" >nul',
  // Les 4 fichiers de la liste blanche build.files, nommés un par un (le joker *.js échoue sur le disque Google Drive)
  'copy /Y "%DEPOT%\\electron-app\\main.js" "%MOTEUR%\\electron-app\\main.js" >nul || goto :erreur',
  'copy /Y "%DEPOT%\\electron-app\\preload.js" "%MOTEUR%\\electron-app\\preload.js" >nul || goto :erreur',
  'copy /Y "%DEPOT%\\electron-app\\google-calendar.js" "%MOTEUR%\\electron-app\\google-calendar.js" >nul || goto :erreur',
  'copy /Y "%DEPOT%\\electron-app\\outlook-calendar.js" "%MOTEUR%\\electron-app\\outlook-calendar.js" >nul || goto :erreur',
  'copy /Y "%DEPOT%\\electron-app\\package.json" "%MOTEUR%\\electron-app\\package.json" >nul || goto :erreur',
  'robocopy "%DEPOT%\\electron-app\\build" "%MOTEUR%\\electron-app\\build" /E /NFL /NDL /NJH /NJS /NP >nul',
  'if errorlevel 8 goto :erreur',
  'start "" "%MOTEUR%\\electron-app\\node_modules\\electron\\dist\\electron.exe" "%MOTEUR%\\electron-app" %*',
  'exit /b 0',
  ':ouverte',
  'echo.',
  'echo   TRI-ANGLE DEV est deja ouverte.',
  'echo   Ferme sa fenetre, puis relance ce raccourci pour charger le nouveau code.',
  'echo   (Rien n\'a ete recopie ni demarre.)',
  'echo.',
  'pause',
  'exit /b 2',
  ':dependances',
  'echo.',
  'echo   Les dependances du depot ont change (electron-app\\package-lock.json).',
  'echo   Pour les mettre a jour : ferme TRI-ANGLE DEV, puis, dans le depot, lance :',
  'echo       node dev\\preparer-dev.js',
  'echo.',
  'choice /c ON /n /m "  Demarrer quand meme avec les anciennes dependances ? [O = oui, N = non] "',
  'if errorlevel 2 exit /b 3',
  'goto :copier',
  ':erreur',
  'echo Copie des fichiers source impossible depuis %DEPOT% (Google Drive en pause ?).',
  'pause',
  'exit /b 1',
  ''
].join('\r\n');
fs.writeFileSync(LANCEUR, cmd, 'latin1');
etape('lanceur écrit → ' + LANCEUR);

// 4. Raccourci sur le Bureau (best effort)
try {
  const ps = [
    '$b=[Environment]::GetFolderPath("Desktop")',
    '$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $b "TRI-ANGLE DEV.lnk"))',
    '$s.TargetPath=' + JSON.stringify(LANCEUR).replace(/\\\\/g, '\\'),
    '$s.WorkingDirectory=' + JSON.stringify(RACINE).replace(/\\\\/g, '\\'),
    '$s.IconLocation=' + JSON.stringify(electronExe + ',0').replace(/\\\\/g, '\\'),
    '$s.WindowStyle=1', // fenêtre normale : un message d'erreur du lanceur reste visible
    '$s.Description="TRI-ANGLE DEV - copie d\'essai, donnees de test"',
    '$s.Save()',
    'Write-Output (Join-Path $b "TRI-ANGLE DEV.lnk")'
  ].join('; ');
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).trim();
  etape('raccourci créé → ' + out);
} catch (e) {
  etape('raccourci NON créé (' + String(e.message).split('\n')[0] + ') — lancer « ' + LANCEUR + ' » directement.');
}

console.log('\nPrêt. Pour démarrer : « ' + LANCEUR + ' » (ou le raccourci TRI-ANGLE DEV du Bureau).');
