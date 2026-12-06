// Endpoint GET /api/download?os=win|mac|mac-arm — Étape 34b, [LIEN-1]
// Lien de téléchargement STABLE et convivial : redirige directement vers le DERNIER
// installateur (un clic → le fichier se télécharge), sans jamais montrer la page
// GitHub Releases (jargon technique, assets multiples — pas pour les courtiers).
//
//   Windows          : https://license-server-ebon-xi.vercel.app/api/download
//   Mac Intel        : https://license-server-ebon-xi.vercel.app/api/download?os=mac
//   Mac à puce Apple : https://license-server-ebon-xi.vercel.app/api/download?os=mac-arm
//   Page à trois boutons (à donner aux gens) : https://license-server-ebon-xi.vercel.app/installer
//
// Les deux premiers liens sont cités par l'application et déjà distribués : leur réponse ne
// change pas. Le choix de l'installateur vit dans lib/installeurs.js.
// Cache CDN 10 min (ménage le rate-limit GitHub). En cas de pépin : page releases.

const { FALLBACK, lireReleases, choisir } = require('../lib/installeurs');

module.exports = async (req, res) => {
  const os = (((req.query || {}).os) || 'win').toString().toLowerCase();
  try {
    const trouve = choisir(await lireReleases(), os);
    if (!trouve) throw new Error('aucun installateur trouvé');
    res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
    res.redirect(302, trouve.url);
  } catch (e) {
    console.error('[download]', e && e.message);
    res.redirect(302, FALLBACK);
  }
};
