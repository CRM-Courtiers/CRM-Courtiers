// Endpoint GET /api/download?os=win|mac|mac-arm — Étape 34b, [LIEN-1]
// Lien de téléchargement STABLE et convivial : redirige directement vers le DERNIER
// installateur (un clic → le fichier se télécharge), sans jamais montrer la page
// GitHub Releases (jargon technique, assets multiples — pas pour les courtiers).
//
//   Windows          : https://license-server-ebon-xi.vercel.app/api/download
//   Mac Intel        : https://license-server-ebon-xi.vercel.app/api/download?os=mac
//   Mac à puce Apple : https://license-server-ebon-xi.vercel.app/api/download?os=mac-arm
//   Page à deux boutons, PC et Mac (à donner aux gens) : https://license-server-ebon-xi.vercel.app/installer
//
// Les deux premiers liens sont cités par l'application et déjà distribués : leur réponse ne
// change pas. Le choix de l'installateur vit dans lib/installeurs.js.
// Cache CDN 10 min (ménage le rate-limit GitHub). En cas de pépin : page releases.
//
// Cette fonction sert AUSSI la page /installer (vercel.json réécrit /installer vers
// /api/download?page=installer) : le forfait Vercel du projet accepte 12 fonctions, api/ en
// compte 12, la page ne peut donc pas avoir sa propre fonction. Son contenu : lib/page-installation.js.

const { FALLBACK, lireReleases, choisir } = require('../lib/installeurs');
const { servirPage } = require('../lib/page-installation');

module.exports = async (req, res) => {
  if ((((req.query || {}).page) || '').toString().toLowerCase() === 'installer') return servirPage(req, res);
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
