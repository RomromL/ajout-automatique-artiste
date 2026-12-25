// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: plus-circle;

// RANGER CE TITRE : un appui (widget, Siri, bouton Action) range le titre en cours chez l'artiste principal et dans le genre le plus proche.
// Tout reste sur ce telephone. Les cles d'acces sont dans le trousseau iOS.

// Mets false pour ranger seulement chez l'artiste, sans playlist de genre.
const GENRE_AUTO = true;
// Raccourci, Siri : jours entre deux recherches de mise a jour. Ouvrir le script dans Scriptable verifie toujours.
const JOURS_ENTRE_VERIFS = 30;
const VERSION = 4;
const SOURCE = 'https://romroml.github.io/ajout-automatique-artiste/Ranger%20ce%20titre.js';

const RETOUR = 'http://127.0.0.1:8888/callback';
const DROITS = 'user-read-playback-state user-modify-playback-state user-library-read playlist-read-private playlist-modify-private playlist-modify-public';
const K_ID = 'ranger.client', K_JETON = 'ranger.jeton', K_PKCE = 'ranger.pkce';
const fm = FileManager.local();
const FICHIER = fm.joinPath(fm.documentsDirectory(), 'ranger-etat.json');

// ---------- Outils ----------
function sha256(texte) {
  const K = [], H = []; let n = 2;
  const frac = (x) => ((x - Math.floor(x)) * 4294967296) | 0;
  while (K.length < 64) { let p = true; for (let i = 2; i * i <= n; i++) if (n % i === 0) { p = false; break; } if (p) { if (H.length < 8) H.push(frac(Math.sqrt(n))); K.push(frac(Math.cbrt(n))); } n++; }
  const o = Array.from(texte, (c) => c.charCodeAt(0)), bits = o.length * 8;
  o.push(128); while (o.length % 64 !== 56) o.push(0);
  o.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
  const r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let i = 0; i < o.length; i += 64) {
    const w = []; for (let j = 0; j < 16; j++) w[j] = (o[i + 4 * j] << 24) | (o[i + 4 * j + 1] << 16) | (o[i + 4 * j + 2] << 8) | o[i + 4 * j + 3];
    for (let j = 16; j < 64; j++) { const a = w[j - 15], b = w[j - 2]; w[j] = (w[j - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[j - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) | 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let j = 0; j < 64; j++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, k) => { H[k] = (H[k] + v) | 0; });
  }
  const s = []; H.forEach((v) => s.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)); return s;
}
function base64url(o) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'; let s = '';
  for (let i = 0; i < o.length; i += 3) { const v = (o[i] << 16) | ((o[i + 1] || 0) << 8) | (o[i + 2] || 0); s += A[(v >> 18) & 63] + A[(v >> 12) & 63] + (i + 1 < o.length ? A[(v >> 6) & 63] : '') + (i + 2 < o.length ? A[v & 63] : ''); }
  return s;
}
const formulaire = (o) => Object.keys(o).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('&');
const parametre = (url, nom) => { const m = url.match(new RegExp('[?&]' + nom + '=([^&#]*)')); return m ? decodeURIComponent(m[1]) : null; };
async function message(titre, texte, boutons) {
  const a = new Alert(); a.title = titre; a.message = texte; (boutons || ['OK']).forEach((b) => a.addAction(b)); return a.presentAlert();
}

// ---------- Connexion a Spotify ----------
async function clientId() {
  if (Keychain.contains(K_ID)) return Keychain.get(K_ID);
  while (true) {
    const a = new Alert(); a.title = 'Client ID Spotify';
    a.message = 'Colle ici le Client ID de ton appli Spotify (32 caractères). Ne colle jamais le Client Secret.';
    a.addTextField('Client ID', ''); a.addAction('Continuer'); a.addCancelAction('Annuler');
    if (await a.presentAlert() === -1) return null;
    const v = a.textFieldValue(0).trim();
    if (/^[0-9a-f]{32}$/i.test(v)) { Keychain.set(K_ID, v); return v; }
    await message('Ce n’est pas un Client ID', 'Il doit faire 32 caractères, avec seulement des chiffres et des lettres de a à f.');
  }
}
async function demanderJeton(corps) {
  const r = new Request('https://accounts.spotify.com/api/token');
  r.method = 'POST'; r.timeoutInterval = 15; r.headers = { 'Content-Type': 'application/x-www-form-urlencoded' }; r.body = formulaire(corps);
  const texte = await r.loadString(); let j = {}; try { j = JSON.parse(texte); } catch (e) { j = {}; }
  return { status: r.response.statusCode, j };
}
function garderJeton(j, ancien) {
  const t = { access: j.access_token, expire: Date.now() + (j.expires_in || 3600) * 1000, refresh: j.refresh_token || ancien };
  Keychain.set(K_JETON, JSON.stringify(t)); return t;
}
const lireJeton = () => (Keychain.contains(K_JETON) ? JSON.parse(Keychain.get(K_JETON)) : null);

async function connexion(id) {
  const choix = await message('Se connecter à Spotify', 'Connecte-toi avec ton compte Spotify, puis accepte. Si la page de connexion se bloque, reviens et choisis Safari.', ['Se connecter', 'Passer par Safari', 'Annuler']);
  if (choix === 2) return false;
  const verif = UUID.string() + UUID.string(), marque = UUID.string();
  Keychain.set(K_PKCE, JSON.stringify({ verif, marque }));
  const url = 'https://accounts.spotify.com/authorize?' + formulaire({ client_id: id, response_type: 'code', redirect_uri: RETOUR, scope: DROITS, state: marque, code_challenge_method: 'S256', code_challenge: base64url(sha256(verif)) });
  let retour = null;
  if (choix === 0) {
    const wv = new WebView();
    wv.shouldAllowRequest = (req) => {
      if (!req.url.startsWith(RETOUR)) return true;
      if (!retour) {
        retour = req.url;
        Timer.schedule(300, false, () => { wv.loadHTML('<meta name="viewport" content="width=device-width"><body style="margin:0;padding:70px 28px;background:#1c1e1e;color:#f0f0ec;font:20px/1.4 -apple-system"><b style="font-size:28px">C’est fait</b><p>Ferme cette fenêtre avec le bouton en haut pour ouvrir l’appli.</p>').catch(() => {}); });
      }
      return false;
    };
    wv.loadURL(url).catch(() => {});
    await wv.present(false);
  } else {
    await message('Avec Safari', 'Safari va s’ouvrir. Après avoir accepté, une page d’erreur s’affiche : c’est normal. Copie son adresse complète, puis reviens dans Scriptable pour la coller.', ['Ouvrir Safari']);
    Safari.open(url);
    const a = new Alert(); a.title = 'Adresse copiée'; a.message = 'Colle l’adresse qui commence par http://127.0.0.1:8888';
    a.addTextField('http://127.0.0.1:8888/callback?code=…', ''); a.addAction('Valider'); a.addCancelAction('Annuler');
    if (await a.presentAlert() === -1) return false;
    retour = a.textFieldValue(0).trim();
  }
  if (!retour) return false;
  const code = parametre(retour, 'code');
  if (!code) { await message('Connexion refusée', parametre(retour, 'error') === 'access_denied' ? 'Tu as refusé l’accès. Relance l’appli pour recommencer.' : 'Spotify n’a pas renvoyé d’accès. Relance l’appli pour recommencer.'); return false; }
  if (parametre(retour, 'state') !== marque) { await message('Connexion interrompue', 'Cette réponse ne vient pas de la bonne demande. Relance l’appli.'); return false; }
  const r = await demanderJeton({ grant_type: 'authorization_code', code, redirect_uri: RETOUR, client_id: id, code_verifier: verif });
  Keychain.remove(K_PKCE);
  if (r.status !== 200 || !r.j.access_token) {
    if (r.j.error === 'invalid_client') Keychain.remove(K_ID);
    await message('Connexion impossible', 'Réponse de Spotify : ' + (r.j.error_description || r.j.error || r.status)); return false;
  }
  garderJeton(r.j, null); return true;
}

async function jetonValable(force, marge) {
  const t = lireJeton(); if (!t) throw { message: 'Connexion à Spotify nécessaire.', reconnexion: true };
  if (!force && t.expire > Date.now() + marge) return { access: t.access, expire: t.expire };
  const r = await demanderJeton({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: Keychain.get(K_ID) });
  if (r.status === 200 && r.j.access_token) { const n = garderJeton(r.j, t.refresh); return { access: n.access, expire: n.expire }; }
  if (r.j.error === 'invalid_grant') { Keychain.remove(K_JETON); throw { message: 'La connexion à Spotify a expiré.', reconnexion: true }; }
  throw { message: 'Spotify ne répond pas (' + r.status + ').', status: r.status };
}

// ---------- Reponses a la page ----------
async function traiter(m) {
  const d = m.data || {};
  switch (m.type) {
    case 'sauver': fm.writeString(FICHIER, JSON.stringify(m.data)); return true;
    case 'ouvrir': Safari.open('spotify://'); return true;
    case 'deconnexion': if (Keychain.contains(K_JETON)) Keychain.remove(K_JETON); if (fm.fileExists(FICHIER)) { const e = JSON.parse(fm.readString(FICHIER)); e.moi = null; e.dernier = null; fm.writeString(FICHIER, JSON.stringify(e)); } return true;
    case 'jeton': return jetonValable(d.force, 60000);
    case 'api': {
      if (!d.url.startsWith('https://api.spotify.com/v1/')) throw { message: 'Adresse refusée.' };
      const r = new Request(d.url); r.method = d.methode; r.timeoutInterval = 12; r.headers = { Authorization: 'Bearer ' + d.acces };
      if (d.corps) { r.headers = { Authorization: 'Bearer ' + d.acces, 'Content-Type': 'application/json' }; r.body = JSON.stringify(d.corps); }
      const o = await r.load(); const h = r.response.headers || {};
      const k = Object.keys(h).find((x) => x.toLowerCase() === 'retry-after');
      return { status: r.response.statusCode, texte: (o && o.toRawString()) || '', attente: k ? Number(h[k]) || 0 : 0 };
    }
  }
  throw { message: 'Demande inconnue.' };
}

// ---------- Widgets : un appui lance ce script ----------
function dessinDisque(cote, monochrome) {
  const c = new DrawContext(); c.size = new Size(cote, cote); c.opaque = false; c.respectScreenScale = true;
  const rond = (r) => new Rect(cote * (0.5 - r), cote * (0.5 - r), cote * 2 * r, cote * 2 * r);
  if (!monochrome) { c.setFillColor(new Color('#0d0d0d')); c.fillEllipse(rond(0.49)); }
  c.setStrokeColor(new Color(monochrome ? '#ffffff' : '#4a4c4b'));
  c.setLineWidth(cote * (monochrome ? 0.05 : 0.012));
  (monochrome ? [0.45, 0.32] : [0.44, 0.38, 0.32, 0.26]).forEach((r) => c.strokeEllipse(rond(r)));
  c.setFillColor(new Color(monochrome ? '#ffffff' : '#e6e7e3')); c.fillEllipse(rond(0.17));
  c.setFillColor(new Color(monochrome ? '#000000' : '#ff5a36')); c.fillEllipse(rond(0.045));
  return c.getImage();
}
function widget(famille) {
  const w = new ListWidget(); w.url = URLScheme.forRunningScript();
  if (famille === 'accessoryInline') { w.addText('Ranger ce titre'); return w; }
  if (famille === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true; const i = w.addImage(dessinDisque(120, true)); i.imageSize = new Size(38, 38); i.centerAlignImage(); return w;
  }
  if (famille === 'accessoryRectangular') {
    const l = w.addStack(); l.centerAlignContent(); const i = l.addImage(dessinDisque(120, true)); i.imageSize = new Size(38, 38); l.addSpacer(8);
    const v = l.addStack(); v.layoutVertically(); const a = v.addText('Ranger'); a.font = Font.semiboldSystemFont(17); const b = v.addText('le titre en cours'); b.font = Font.systemFont(13); return w;
  }
  w.backgroundColor = new Color('#1c1e1e'); const i = w.addImage(dessinDisque(300, false)); i.imageSize = new Size(88, 88); i.centerAlignImage(); w.addSpacer(8);
  const t = w.addText('Ranger'); t.font = Font.semiboldSystemFont(16); t.textColor = new Color('#f0f0ec'); t.centerAlignText(); return w;
}

// ---------- Rangement direct ----------
const MEMO = fm.joinPath(fm.documentsDirectory(), 'ranger-rapide.json');
const lireFichier = (f) => { try { return fm.fileExists(f) ? JSON.parse(fm.readString(f)) : {}; } catch (e) { return {}; } };
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();
async function api(methode, chemin, corps) {
  let force = false;
  for (let essai = 0; ; essai++) {
    const acces = (await jetonValable(force, 60000)).access;
    const r = await traiter({ type: 'api', data: { methode, url: 'https://api.spotify.com/v1' + chemin, corps: corps || null, acces } });
    if (r.status >= 200 && r.status < 300) { try { return r.texte ? JSON.parse(r.texte) : null; } catch (e) { return null; } }
    if (r.status === 401 && !force) { force = true; continue; }
    if (r.status === 429 && r.attente <= 5 && essai < 2) { await new Promise((ok) => Timer.schedule((r.attente || 2) * 1000, false, ok)); continue; }
    throw { message: r.status === 429 ? 'Spotify demande de ralentir. Réessaie dans un moment.' : 'Erreur Spotify ' + r.status + '.' };
  }
}
async function pages(chemin, pas) {
  const l = [];
  for (let o = 0; ; o += pas) { const p = await api('GET', chemin + (chemin.includes('?') ? '&' : '?') + 'limit=' + pas + '&offset=' + o); l.push(...((p && p.items) || [])); if (!p || !p.next) return l; }
}
// ---------- Genre ----------
/* Retire les emojis a l'affichage seulement : la playlist garde son nom dans Spotify */
function sobre(nom) {
  const s = nom.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0e\ufe0f\u20e3]/gu, ' ');
  if (s === nom) return nom;
  return s.replace(/\s+/g, ' ').replace(/^[\s\-–—|·•:/]+|[\s\-–—|·•:/]+$/g, '') || nom;
}

const PLAYLISTS_AUTO = { folk: ['folk'], heavy: ['heavy'], drone: ['drone'], avant: ['metal avant-garde', 'metal avant garde'], psyche: ['rock psyche'], metalcore: ['metalcore'], doom: ['doom'], deathcore: ['deathcore'], wave: ['my wave'], brutal: ['brutal death'], grind: ['grindcore'], indus: ['indus'], nu: ['nu-metal', 'nu metal'], hardcore: ['hardcore'], death: ['death'], black: ['black'], postblack: ['post-black/blackgaze', 'post-black', 'blackgaze'], synth: ['synth project'], rap: ['rap legends', 'raps legends', 'rap'], thrash: ['thrash', 'thrash metal'] };
const RAPPROCHER = {}; const famille = (cibles, noms) => noms.split(',').forEach((n) => { RAPPROCHER[n.trim()] = cibles; });
famille(['postblack', 'black'], 'blackgaze,post black metal,post black');
famille(['black', 'postblack'], 'atmospheric black metal,depressive black metal,dsbm,depressive suicidal black metal');
famille(['black'], 'black metal,symphonic black metal,melodic black metal,raw black metal,war metal,bestial black metal,progressive black metal,dissonant black metal,black n roll');
famille(['black', 'folk'], 'pagan black metal,viking black metal');
famille(['black', 'thrash', 'heavy'], 'black thrash,blackened thrash metal,blackened thrash');
famille(['death', 'black'], 'blackened death metal,black death metal');
famille(['death'], 'death metal,melodic death metal,technical death metal,progressive death metal,old school death metal,dissonant death metal,atmospheric death metal,death n roll,swedish death metal');
famille(['brutal', 'death'], 'brutal death metal,slam death metal,slam,slamming brutal death metal,technical brutal death metal');
famille(['doom', 'death'], 'death doom metal,death doom');
famille(['deathcore', 'death'], 'deathcore,blackened deathcore,symphonic deathcore,downtempo deathcore');
famille(['grind', 'brutal'], 'grindcore,goregrind,deathgrind,powerviolence,cybergrind,pornogrind,noisegrind');
famille(['doom'], 'doom metal,funeral doom metal,funeral doom,epic doom metal,traditional doom metal,sludge metal,atmospheric sludge metal,sludge,stoner metal,stoner doom,gothic doom metal,occult rock');
famille(['drone', 'doom'], 'drone,drone metal,drone doom,dark ambient,ritual ambient');
famille(['avant'], 'avant garde metal,experimental metal,avant garde');
famille(['avant', 'black'], 'avant garde black metal,experimental black metal');
famille(['psyche'], 'psychedelic rock,acid rock,space rock,neo psychedelia,psychedelic,heavy psych,stoner rock,krautrock,garage psych');
famille(['metalcore'], 'metalcore,melodic metalcore,progressive metalcore');
famille(['metalcore', 'hardcore'], 'mathcore');
famille(['hardcore', 'metalcore'], 'hardcore punk,hardcore,metallic hardcore,beatdown hardcore,beatdown,new york hardcore,nyhc,melodic hardcore,post hardcore');
famille(['hardcore', 'thrash', 'heavy'], 'crossover thrash');
famille(['indus'], 'industrial,industrial metal,industrial rock,neue deutsche harte,ebm,electro industrial,aggrotech,cyber metal,post industrial');
famille(['nu'], 'nu metal,rap metal,rapcore,funk metal');
famille(['heavy'], 'heavy metal,traditional heavy metal,nwobhm,new wave of british heavy metal,power metal,speed metal,us power metal,glam metal');
famille(['thrash', 'heavy'], 'thrash metal,technical thrash metal,thrash');
famille(['folk'], 'folk metal,folk,neofolk,dark folk,nordic folk,nordic folk music,celtic metal,medieval metal,medieval folk,pagan folk,folk black metal');
famille(['folk', 'black'], 'viking metal,pagan metal');
famille(['wave'], 'darkwave,dark wave,coldwave,cold wave,minimal wave,ethereal wave,gothic rock,post punk,goth rock,deathrock,minimal synth');
famille(['synth'], 'synthwave,retrowave,darksynth,dark synthwave,outrun,chillsynth');
famille(['rap'], 'hip hop,rap,hip hop rap,gangsta rap,boom bap,east coast hip hop,west coast hip hop,southern hip hop,midwest hip hop,hardcore hip hop,conscious hip hop,alternative hip hop,abstract hip hop,experimental hip hop,political hip hop,jazz rap,pop rap,horrorcore,memphis rap,trap,drill,uk drill,cloud rap,g funk,grime,french hip hop,french rap,rap francais,hip hop francais,uk hip hop,phonk');
const LARGES = new Set(['hip hop', 'black metal', 'death metal', 'heavy metal', 'doom metal', 'industrial', 'folk', 'hardcore', 'psychedelic']);
const PARENTS = { postblack: ['black'], brutal: ['death'], deathcore: ['death', 'metalcore'], drone: ['doom'], avant: ['black', 'death'], thrash: ['heavy'] };
const etiq = (s) => norm(s).replace(/[-–/']/g, ' ').replace(/\s+/g, ' ').trim();

/* genres : [[nom, votes]]. Rend la cle de la playlist la plus proche, ou null en cas de doute. */
function rapprocher(genres, dispo) {
  const pts = {};
  for (const [nom, n] of genres) {
    const e = etiq(nom), l = (RAPPROCHER[e] || []).filter((k) => dispo[k]), poids = Math.max(1, n) * (LARGES.has(e) ? 1 : 1.4);
    if (l[0]) pts[l[0]] = (pts[l[0]] || 0) + poids; if (l[1]) pts[l[1]] = (pts[l[1]] || 0) + poids * 0.3;
  }
  const t = Object.entries(pts).sort((a, b) => b[1] - a[1]); if (!t.length) return null;
  let [cle, score] = t[0]; const parent = cle;
  /* Le sous-genre l'emporte sur le genre large : blackgaze avant black */
  const enfant = t.find(([k, s]) => (PARENTS[k] || []).includes(parent) && s >= score * 0.4); if (enfant) [cle] = enfant;
  const rival = t.find(([k]) => k !== cle && k !== parent && !(PARENTS[cle] || []).includes(k) && !(PARENTS[k] || []).includes(cle));
  return rival && rival[1] > score * 0.87 ? null : cle;
}

/* Playlists de genre concernees : { cle: playlist } */
function playlistsAuto(miennes) {
  const r = {};
  for (const [k, noms] of Object.entries(PLAYLISTS_AUTO)) for (const n of noms) { const p = miennes.find((x) => norm(sobre(x.name)) === n); if (p) { r[k] = p; break; } }
  return r;
}
let derniereMB = 0;
async function demanderMB(chemin) {
  const d = 1100 - (Date.now() - derniereMB); if (d > 0) await new Promise((ok) => Timer.schedule(d, false, ok)); derniereMB = Date.now();
  const r = new Request('https://musicbrainz.org/ws/2/' + chemin + '&fmt=json'); r.timeoutInterval = 6;
  r.headers = { 'User-Agent': 'AjoutAutomatiqueArtiste/1.0 ( https://romroml.github.io/ajout-automatique-artiste/ )' };
  const t = await r.loadString(); if (r.response.statusCode === 404) return null; if (r.response.statusCode !== 200) throw new Error('MusicBrainz'); return JSON.parse(t);
}
async function genresMB(a, memo) {
  if (!memo.mb) memo.mb = {}; const c = memo.mb[a.id]; if (c && (c.g.length || Date.now() - c.le < 2592e6)) return c.g;
  const lire = (x) => { const m = {}; for (const g of (x.genres || []).concat(x.tags || [])) if (g.count > 0) m[g.name] = Math.max(m[g.name] || 0, g.count); return Object.entries(m); };
  let g = [];
  const u = await demanderMB('url?resource=' + encodeURIComponent('https://open.spotify.com/artist/' + a.id) + '&inc=artist-rels'), rel = u && (u.relations || []).find((x) => x.artist);
  if (rel) { const x = await demanderMB('artist/' + rel.artist.id + '?inc=genres+tags'); if (x) g = lire(x); }
  else { const s = await demanderMB('artist?limit=10&query=' + encodeURIComponent('artist:"' + a.name.replace(/["\\]/g, ' ') + '"')), m = ((s && s.artists) || []).filter((x) => norm(x.name) === norm(a.name)); if (m.length === 1) g = lire(m[0]); }
  memo.mb[a.id] = { g, le: Date.now() }; const k = Object.keys(memo.mb); if (k.length > 1500) delete memo.mb[k[0]]; return g;
}
/* Rend la playlist de genre la plus proche, ou null en cas de doute. N'en cree jamais. */
async function trouverGenre(a, miennes, memo) {
  const dispo = playlistsAuto(miennes), index = memo.index || {};
  const vus = Object.keys(dispo).map((k) => [k, ((index[dispo[k].id] || {}).a || {})[a.id] || 0]).filter((x) => x[1]).sort((x, y) => y[1] - x[1]);
  if (vus.length && (vus.length === 1 || vus[0][1] > vus[1][1])) return dispo[vus[0][0]];
  const parmi = vus.length ? Object.fromEntries(vus.filter((x) => x[1] === vus[0][1]).map(([k]) => [k, dispo[k]])) : dispo;
  const k = rapprocher(await genresMB(a, memo), parmi); return k ? dispo[k] : null;
}
/* Lit quels groupes sont deja dans tes playlists de genre. Seulement quand Scriptable est ouvert, car c'est long. */
async function analyser(miennes, memo) {
  if (!memo.index) memo.index = {}; const l = Object.values(playlistsAuto(miennes)); let n = 0;
  for (const p of l) {
    const v = memo.index[p.id]; if (v && v.snap === p.snapshot_id) continue;
    const a = {}; for (const x of await pages('/playlists/' + p.id + '/items?fields=' + encodeURIComponent('next,items(item(artists(id)))'), 100)) for (const y of (x.item && x.item.artists) || []) if (y.id) a[y.id] = (a[y.id] || 0) + 1;
    memo.index[p.id] = { snap: p.snapshot_id, a }; fm.writeString(MEMO, JSON.stringify(memo)); n++;
  }
  return n;
}
async function contientDeja(pl, x) {
  const uris = new Set();
  for (const i of await pages('/playlists/' + pl.id + '/items?fields=' + encodeURIComponent('next,items(item(uri,linked_from(uri)))'), 100)) if (i.item) { uris.add(i.item.uri); if (i.item.linked_from) uris.add(i.item.linked_from.uri); }
  return uris.has(x.uri) || !!(x.linked_from && uris.has(x.linked_from.uri));
}

async function rangerTitre() {
  const lu = await api('GET', '/me/player'), x = lu && lu.item;
  if (!x) return { texte: 'Rien en lecture sur Spotify.' };
  if (x.type !== 'track' || x.is_local || !x.id || !x.artists || !x.artists[0] || !x.artists[0].id) return { texte: 'Ce contenu ne peut pas être rangé.' };
  const a = x.artists[0], memo = lireFichier(MEMO), appli = lireFichier(FICHIER);
  if (!memo.artistes) memo.artistes = {};
  if (!memo.moi) memo.moi = (await api('GET', '/me')).id;
  const miennes = (await pages('/me/playlists', 50)).filter((p) => p && p.owner && p.owner.id === memo.moi);
  const lie = memo.artistes[a.id] || {}, connus = [lie.id, (appli.artistes || {})[a.id]].filter(Boolean);
  let pl = miennes.find((p) => connus.includes(p.id)) || miennes.find((p) => norm(p.name) === norm(a.name));
  /* Une playlist creee a l'instant peut manquer dans la liste */
  if (!pl && lie.id && Date.now() - lie.le < 600000) pl = { id: lie.id, name: a.name };
  let neuve = false;
  if (!pl) { pl = await api('POST', '/me/playlists', { name: a.name, public: false, description: 'Ajout automatique artiste' }); pl.name = a.name; neuve = true; }
  if (lie.id !== pl.id) { memo.artistes[a.id] = { id: pl.id, le: Date.now() }; fm.writeString(MEMO, JSON.stringify(memo)); }
  /* Le genre se cherche pendant le rangement chez l'artiste, 9 secondes au plus */
  const attente = new Promise((ok) => Timer.schedule(9000, false, () => ok(null)));
  const genre = GENRE_AUTO ? Promise.race([trouverGenre(a, miennes.filter((p) => p.id !== pl.id), memo).catch(() => null), attente]) : Promise.resolve(null);
  const mis = [], deja = [];
  const mettre = async (p, vide) => {
    if (!vide && await contientDeja(p, x)) { deja.push(p); return; }
    const r = await api('POST', '/playlists/' + p.id + '/items', { uris: [x.uri] }); mis.push(p);
    const v = (memo.index || {})[p.id]; if (v) { v.a[a.id] = (v.a[a.id] || 0) + 1; if (v.snap === p.snapshot_id && r && r.snapshot_id) v.snap = r.snapshot_id; }
  };
  await mettre(pl, neuve);
  const g = await genre; let souci = '';
  if (g) { try { await mettre(g, false); } catch (e) { souci = ' Genre non ajouté.'; } }
  fm.writeString(MEMO, JSON.stringify(memo));
  const noms = (l) => l.map((p) => sobre(p.name)).join(' + ');
  const suite = { titre: x.name, analyser: GENRE_AUTO ? () => analyser(miennes, memo) : null, premiere: GENRE_AUTO && !memo.index };
  if (!mis.length) return Object.assign(suite, { ok: true, texte: 'Déjà rangé chez ' + noms(deja) + '.' + souci });
  return Object.assign(suite, { texte: 'Rangé chez ' + noms(mis) + '.' + souci, annuler: async () => { for (const p of mis) await api('DELETE', '/playlists/' + p.id + '/items', { items: [{ uri: x.uri }] }); } });
}
// ---------- Mise a jour depuis GitHub ----------
/* Remplace ce fichier si la copie GitHub est differente, complete et lisible. Le reglage GENRE_AUTO est garde.
   Prend effet au lancement suivant. Rend le numero installe, ou 0. */
async function mettreAJour() {
  const REGLAGE = /^const GENRE_AUTO = (true|false);/m, VUE = fm.joinPath(fm.documentsDirectory(), 'ranger-maj.json');
  if (!(config.runsInApp || config.runsFromHomeScreen) && Date.now() - (lireFichier(VUE).le || 0) < JOURS_ENTRE_VERIFS * 86400000) return 0;
  const r = new Request(SOURCE + '?v=' + Date.now()); r.timeoutInterval = 6;
  let neuf = await r.loadString(); if (r.response.statusCode !== 200) return 0;
  fm.writeString(VUE, JSON.stringify({ le: Date.now() }));
  const version = Number((neuf.match(/^const VERSION = (\d+);/m) || [])[1]);
  if (!version || version < VERSION || !neuf.startsWith('// Variables used by Scriptable.') || !neuf.trim().endsWith('// FIN') || !REGLAGE.test(neuf)) return 0;
  neuf = neuf.replace(REGLAGE, 'const GENRE_AUTO = ' + GENRE_AUTO + ';');
  const chemin = module.filename; let disque = fm;
  try { const nuage = FileManager.iCloud(); if (chemin.startsWith(nuage.documentsDirectory())) disque = nuage; } catch (e) { disque = fm; }
  if (disque.readString(chemin) === neuf) return 0;
  try { new Function('return async () => {' + neuf + '\n};'); } catch (e) { return 0; }
  disque.writeString(chemin, neuf); return version;
}

async function direct() {
  const visible = config.runsInApp || config.runsFromHomeScreen;
  if (visible) { const id = await clientId(); if (!id) return; if (!lireJeton() && !(await connexion(id))) return; }
  let r;
  try { if (!lireJeton() || !Keychain.contains(K_ID)) throw { reconnexion: true }; r = await rangerTitre(); }
  catch (e) { r = { texte: e && e.reconnexion ? 'Ouvre d’abord ce script dans Scriptable pour te connecter à Spotify.' : e && e.message && !e.stack ? e.message : 'Connexion à Spotify impossible. Vérifie ton réseau.' }; }
  if (visible) {
    const boutons = r.annuler ? ['OK', 'Ouvrir Spotify', 'Annuler ce rangement'] : ['OK', 'Ouvrir Spotify'];
    const c = await message(r.texte.replace(/\.$/, ''), r.titre || '', boutons);
    if (c === 1) Safari.open('spotify://');
    if (c === 2) { try { await r.annuler(); await message('Rangement annulé', r.titre); } catch (e) { await message('Annulation impossible', (e && e.message) || ''); } }
    if (r.analyser && c !== 1) {
      if (r.premiere) await message('Première lecture', 'Je vais lire tes playlists de genre pour reconnaître les groupes déjà rangés. Garde Scriptable ouvert jusqu’au prochain message.');
      try { const n = await r.analyser(); if (r.premiere) await message('C’est prêt', n + ' playlists de genre lues.'); } catch (e) { if (r.premiere) await message('Lecture interrompue', 'Relance ce script pour la terminer.'); }
    }
    return;
  }
  const n = new Notification(); n.title = r.texte; n.sound = r.annuler || r.ok ? 'complete' : 'failure'; if (r.titre) n.body = r.titre; await n.schedule();
  Script.setShortcutOutput(r.texte);
}

if (config.runsInWidget || config.runsInAccessoryWidget) { Script.setWidget(widget(config.widgetFamily)); }
else {
  try { await direct(); } catch (e) { logError(e); }
  try { const v = await mettreAJour(); if (v && (config.runsInApp || config.runsFromHomeScreen)) await message('Script mis à jour', 'Version ' + v + ', utilisée dès le prochain lancement.'); } catch (e) { /* pas de reseau : on reessaiera */ }
}
Script.complete();
// FIN
