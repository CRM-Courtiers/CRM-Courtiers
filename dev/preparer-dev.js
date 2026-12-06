// [DEV-1] Prépare la copie d'essai « TRI-ANGLE DEV » sur le poste.
//
//   node dev\preparer-dev.js            → C:\Tri-Angle-DEV
//   node dev\preparer-dev.js D:\Autre   → un autre dossier (absolu)
//
// Crée :
//   <racine>\moteur\      Electron + dépendances (copiés UNE fois depuis electron-app\node_modules), et une copie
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

// 2. Dépendances (une seule fois). robocopy : codes 0-7 = réussite, 8+ = échec.
const electronExe = path.join(APP, 'node_modules', 'electron', 'dist', 'electron.exe');
if (fs.existsSync(MARQUE) && fs.existsSync(electronExe)) {
  etape('dépendances déjà en place (copie faite le ' + fs.readFileSync(MARQUE, 'utf8').trim() + ')');
} else {
  const src = path.join(DEPOT, 'electron-app', 'node_modules');
  etape('copie des dépendances depuis ' + src + ' (long depuis le disque H:)…');
  const t0 = Date.now();
  const r = spawnSync('robocopy', [src, path.join(APP, 'node_modules'), '/E', '/MT:16', '/R:2', '/W:2', '/NFL', '/NDL', '/NP', '/NJH'], { stdio: 'inherit' });
  let ok = r.status !== null && r.status < 8 && fs.existsSync(electronExe);
  if (!ok) {
    etape('copie incomplète (code ' + r.status + ') → npm ci dans le moteur');
    fs.copyFileSync(path.join(DEPOT, 'electron-app', 'package.json'), path.join(APP, 'package.json'));
    fs.copyFileSync(path.join(DEPOT, 'electron-app', 'package-lock.json'), path.join(APP, 'package-lock.json'));
    const n = spawnSync('npm.cmd', ['ci'], { cwd: APP, stdio: 'inherit', shell: true });
    ok = n.status === 0 && fs.existsSync(electronExe);
  }
  if (!ok) { console.error('ÉCHEC : Electron introuvable dans le moteur. Rien d\'autre n\'a été touché.'); process.exit(2); }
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
