// Recherche du dernier installateur publié — partagé par /api/download et /api/install ([LIEN-1]).
//
// Parcourt les releases publiées (ni brouillon ni préversion), de la plus récente à la plus
// ancienne, et prend le premier installateur trouvé pour le système demandé :
//   'win' (défaut)  → TRI-ANGLE-Setup-*.exe
//   'mac'           → .dmg Intel de préférence (comportement d'origine, liens déjà distribués)
//   'mac-arm'       → .dmg arm64 (puce Apple) ; si la release n'en a pas, son .dmg Intel
//                     (qui fonctionne aussi sur un Mac à puce Apple)
// Une release sans installateur pour ce système est sautée (ex. build Mac en échec) : on
// retombe sur la précédente.

const REPO = 'CRM-Courtiers/CRM-Courtiers';
const FALLBACK = 'https://github.com/' + REPO + '/releases/latest';

async function lireReleases() {
  const r = await fetch('https://api.github.com/repos/' + REPO + '/releases?per_page=15', {
    headers: { 'User-Agent': 'tri-angle-download', 'Accept': 'application/vnd.github+json' }
  });
  if (!r.ok) throw new Error('GitHub ' + r.status);
  return r.json();
}

// Renvoie { url, version } ou null. `version` = étiquette de la release sans le « v ».
function choisir(rels, os) {
  for (const rel of (rels || [])) {
    if (!rel || rel.draft || rel.prerelease) continue;
    const assets = rel.assets || [];
    let a = null;
    if (os === 'mac') {
      a = assets.find(x => /\.dmg$/i.test(x.name) && !/arm64/i.test(x.name))
        || assets.find(x => /\.dmg$/i.test(x.name));
    } else if (os === 'mac-arm') {
      a = assets.find(x => /\.dmg$/i.test(x.name) && /arm64/i.test(x.name))
        || assets.find(x => /\.dmg$/i.test(x.name));
    } else {
      a = assets.find(x => /^TRI-ANGLE-Setup-.*\.exe$/i.test(x.name));
    }
    if (a) return { url: a.browser_download_url, version: String(rel.tag_name || '').replace(/^v/i, '') };
  }
  return null;
}

module.exports = { REPO, FALLBACK, lireReleases, choisir };
