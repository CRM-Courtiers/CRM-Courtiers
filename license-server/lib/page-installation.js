// Page d'installation, servie sous /installer — [LIEN-1]
// Elle vit dans lib/ et NON dans api/ : le forfait Vercel du projet accepte 12 fonctions et
// api/ en compte déjà 12. Elle est donc servie par api/download.js (?page=installer), vers
// lequel vercel.json réécrit /installer. Ne pas la remettre dans api/.
// UNE page à donner aux gens : DEUX boutons (PC, Mac) qui mènent à /api/download. Le bouton Mac
// donne la version Intel, qui fonctionne sur tous les Mac (Rosetta sur les Mac à puce Apple) :
// personne n'a à savoir quel Mac il a. Quand le navigateur dit avec certitude « puce Apple »,
// le script fait pointer le bouton vers la version puce Apple. Un lien discret reste pour qui sait.
// Un petit script DANS la page met en avant le bon bouton selon l'appareil ;
// sur téléphone, il dit d'ouvrir le lien sur un ordinateur (les boutons restent visibles,
// atténués). Sans script, les deux boutons et le lien « puce Apple » restent affichés.
// Page autonome : aucun fichier externe, aucun témoin, aucune mesure d'audience. La même
// page est servie à tout le monde (cache CDN 10 min, comme /api/download).
// Si GitHub ne répond pas, la page s'affiche quand même, sans numéro de version.
// Les libellés entre guillemets du « premier lancement » sont ceux de l'assistant de bienvenue
// de l'application (crm-pro.html) : les garder identiques.

const { lireReleases, choisir } = require('./installeurs');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(version) {
  const v = /^\d+\.\d+\.\d+$/.test(version || '') ? '<p class="version">Version ' + esc(version) + '</p>' : '';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Installer TRI-ANGLE</title>
<meta name="description" content="Télécharge TRI-ANGLE pour ton PC ou ton Mac.">
<meta property="og:title" content="Installer TRI-ANGLE">
<meta property="og:description" content="Télécharge TRI-ANGLE pour ton PC ou ton Mac.">
<meta property="og:type" content="website">
<meta name="robots" content="noindex">
<style>
*{box-sizing:border-box}
html,body{margin:0}
body{background:#10151B;color:#F2F4F6;font-family:"Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;font-size:16px;line-height:1.5;min-height:100vh;display:flex;align-items:flex-start;justify-content:center;padding:32px 16px}
main{width:100%;max-width:560px}
.marque{display:flex;align-items:center;justify-content:center;gap:14px;margin:8px 0 24px}
.marque svg{width:44px;height:40px;flex-shrink:0}
.marque span{font-size:22px;font-weight:700;letter-spacing:.32em}
.marque i{font-style:normal;color:#FF3158}
.panneau{background:#1C232B;border:1px solid #424B54;border-radius:14px;padding:26px 22px}
h1{font-size:24px;line-height:1.25;margin:0 0 6px}
.intro{color:#A0AAB5;margin:0 0 4px}
.sur-tel{display:none}
.tel .sur-ordi{display:none}
.tel .sur-tel{display:inline}
.version{color:#A0AAB5;font-size:14px;margin:0}
.mobile{display:none;background:#10151B;border:1px solid #B6F000;border-radius:10px;padding:14px 16px;margin:18px 0 0}
.tel .mobile{display:block}
.mobile p{margin:0 0 10px}
.mobile input{width:100%;background:#1C232B;border:1px solid #424B54;border-radius:8px;color:#F2F4F6;font:inherit;font-size:14px;padding:9px 10px;margin:0 0 10px}
.actions{display:flex;flex-wrap:wrap;gap:10px}
.copier{background:#B6F000;color:#161C23;border:1px solid #B6F000;border-radius:8px;font:inherit;font-weight:700;padding:10px 16px;cursor:pointer}
.courriel{display:inline-block;background:transparent;color:#F2F4F6;border:1px solid #424B54;border-radius:8px;font-weight:700;padding:10px 16px;text-decoration:none}
.copie-ko{display:none;color:#A0AAB5;font-size:14px;margin:10px 0 0}
.choix{display:grid;gap:12px;margin:20px 0 0}
.choix>a{display:block;text-decoration:none;color:#F2F4F6;background:#10151B;border:1px solid #424B54;border-radius:10px;padding:14px 16px}
.choix>a b{display:block;font-size:17px}
.choix>a small{display:block;color:#A0AAB5;font-size:14px}
.choix>a:hover,.choix>a:focus-visible{border-color:#B6F000;outline:none}
.choix>a.avant{background:#B6F000;border-color:#B6F000;color:#161C23}
.choix>a.avant small{color:#161C23}
.choix>a.avant:hover,.choix>a.avant:focus-visible{background:#A5DB00;border-color:#A5DB00}
.tel .choix>a{opacity:.6}
.aide{color:#A0AAB5;font-size:14px;margin:6px 0 0}
.aide a{color:#F2F4F6}
h2{font-size:15px;letter-spacing:.06em;text-transform:uppercase;color:#A0AAB5;margin:26px 0 8px}
.apres{margin:0;padding:0;list-style:none}
.apres li{border-top:1px solid #424B54;padding:10px 0;font-size:15px;color:#A0AAB5}
.apres b{color:#F2F4F6}
</style>
</head>
<body>
<main>
<div class="marque">
<svg viewBox="0 0 44 40" aria-hidden="true"><path d="M22 3 4 36" stroke="#00C8E8" stroke-width="4" stroke-linecap="round"/><path d="M22 3 40 36" stroke="#B6F000" stroke-width="4" stroke-linecap="round"/><path d="M4 36h36" stroke="#FF3158" stroke-width="4" stroke-linecap="round"/><path d="M22 19l7 12H15z" fill="#F2F4F6"/></svg>
<span>TRI<i>-</i>ANGLE</span>
</div>
<div class="panneau">
<h1>Installer TRI-ANGLE</h1>
<p class="intro"><span class="sur-ordi">Choisis ton ordinateur&nbsp;: le téléchargement démarre tout de suite.</span><span class="sur-tel">Les boutons ci-dessous sont à utiliser sur ton ordinateur.</span></p>
${v}
<div class="mobile">
<p><b>TRI-ANGLE s’installe sur un ordinateur (PC ou Mac).</b> Le plus simple&nbsp;: ouvre Messenger sur ton ordinateur et clique le même lien. Sinon, envoie-le-toi par courriel.</p>
<input id="lien" type="text" readonly aria-label="Lien de cette page">
<div class="actions">
<button class="copier" id="copier" type="button">Copier le lien</button>
<a class="courriel" id="courriel" href="mailto:?subject=Installer%20TRI-ANGLE">M’envoyer le lien par courriel</a>
</div>
<p class="copie-ko" id="copie-ko">Appuie longuement sur le lien pour le copier.</p>
</div>
<div class="choix">
<a id="b-win" href="/api/download"><b>Windows (PC)</b><small>Windows affichera un avertissement bleu&nbsp;: c’est prévu, la marche à suivre est plus bas.</small></a>
<a id="b-mac" href="/api/download?os=mac"><b>Mac</b><small>Convient à tous les Mac.</small></a>
<p class="aide" id="aide-mac">Tu sais que ton Mac a une puce Apple (M1, M2, M3…)&nbsp;? Tu peux prendre la <a href="/api/download?os=mac-arm">version pour puce Apple</a>. Dans le doute, garde le bouton «&nbsp;Mac&nbsp;»&nbsp;: il convient à tous.</p>
</div>
<h2>Après le téléchargement</h2>
<ul class="apres">
<li><b>Windows&nbsp;:</b> ouvre le fichier téléchargé (dossier Téléchargements). Si ton navigateur hésite à garder le fichier, choisis «&nbsp;Conserver&nbsp;». Si un écran bleu «&nbsp;Windows a protégé votre ordinateur&nbsp;» apparaît, c’est normal&nbsp;: Windows ne connaît pas encore TRI-ANGLE. Clique «&nbsp;Informations complémentaires&nbsp;», puis «&nbsp;Exécuter quand même&nbsp;».</li>
<li><b>Mac&nbsp;:</b> ouvre le fichier téléchargé, glisse TRI-ANGLE dans le dossier Applications, puis ouvre-le à partir d’Applications. Si le Mac propose d’installer «&nbsp;Rosetta&nbsp;», c’est normal sur un Mac récent&nbsp;: clique «&nbsp;Installer&nbsp;».</li>
<li><b>Au premier lancement&nbsp;:</b> si on t’a envoyé une clé, choisis «&nbsp;J’ai reçu une clé&nbsp;». Sinon, choisis «&nbsp;Démarrer mon essai gratuit&nbsp;».</li>
</ul>
</div>
</main>
<script>
(function(){
  try{
    var ua=navigator.userAgent||'';
    var tactileMac=/Macintosh/.test(ua)&&navigator.maxTouchPoints>1; // iPad qui se présente comme un Mac
    var mobile=/Android|iPhone|iPad|iPod|Mobile/i.test(ua)||tactileMac;
    var win=document.getElementById('b-win'),mac=document.getElementById('b-mac'),aide=document.getElementById('aide-mac');
    if(mobile){
      var champ=document.getElementById('lien'),bouton=document.getElementById('copier'),ko=document.getElementById('copie-ko');
      document.body.className='tel';
      champ.value=location.href;
      document.getElementById('courriel').href='mailto:?subject='+encodeURIComponent('Installer TRI-ANGLE')+'&body='+encodeURIComponent(location.href);
      champ.addEventListener('focus',function(){champ.select();});
      bouton.addEventListener('click',function(){
        var fait=function(){bouton.textContent='Lien copié ✓';ko.style.display='none';};
        var rate=function(){ko.style.display='block';};
        var aLaMain=function(){var ok=false;champ.focus();champ.select();try{ok=document.execCommand('copy');}catch(e){}if(ok)fait();else rate();};
        if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(location.href).then(fait,aLaMain);}else{aLaMain();}
      });
      return;
    }
    if(/Windows/i.test(ua)){win.className='avant';aide.style.display='none';return;}
    if(/Macintosh|Mac OS X/i.test(ua)){
      mac.className='avant';
      var d=navigator.userAgentData;
      if(d&&d.getHighEntropyValues){d.getHighEntropyValues(['architecture']).then(function(r){
        if(r&&r.architecture==='arm'){mac.href='/api/download?os=mac-arm';aide.style.display='none';} // certitude : on sert la bonne version sans rien demander
        else if(r&&r.architecture==='x86'){aide.style.display='none';}
      },function(){});}
    }
  }catch(e){}
})();
</script>
</body>
</html>
`;
}

async function servirPage(req, res) {
  let version = '';
  try {
    const trouve = choisir(await lireReleases(), 'win');
    if (trouve) version = trouve.version;
  } catch (e) {
    console.error('[install]', e && e.message);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=600, stale-while-revalidate=3600');
  res.status(200).send(page(version));
}

module.exports = { page, servirPage };
