'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const TEXTES = [{ n: 'nom', l: 'Nom', a: 'family-name', cap: 'characters', max: 60 }, { n: 'prenom', l: 'Prénom', a: 'given-name', cap: 'words', max: 80 }];
  const LISTES = [
    { n: 'telephones', l: 'Numéro de téléphone', court: 'Numéro', a: 'tel', t: 'tel', max: 25, plus: 'Ajouter un autre numéro' },
    { n: 'emails', l: 'Adresse e-mail', court: 'Adresse e-mail', a: 'email', t: 'email', max: 120, plus: 'Ajouter une autre adresse' }];
  const PLUSIEURS = 5;
  const slug = /^\/g\/([a-z0-9-]+)/.exec(location.pathname)?.[1] || null, G = `/api/g/${slug}`, pageAdmin = /^\/admin\/?$/.test(location.pathname);     // page d'un groupe, administration, ou accueil
  let etat = { acces: false }, enEdition = null; const VERSION = new URL(document.currentScript.src).search;

  // ---- petits outils -------------------------------------------------------------
  const el = (b, attrs = {}, ...enfants) => { const e = document.createElement(b); for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v); e.append(...enfants); return e; };
  function pictogramme(id) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', `#${id}`); s.append(u); return s;
  }
  let minuterie;
  function annoncer(t) { clearTimeout(minuterie); $('annonce').textContent = t; minuterie = setTimeout(() => { $('annonce').textContent = ''; }, 5000); }
  async function demander(methode, url, corps) {
    let r;
    try { r = await fetch(url, methode === 'GET' ? { cache: 'no-store' } : { method: methode, headers: { 'Content-Type': corps instanceof Blob ? 'application/octet-stream' : 'application/json' }, body: corps instanceof Blob ? corps : JSON.stringify(corps || {}) }); }
    catch (e) { throw Object.assign(new Error('Pas de connexion internet. Réessayez dans un instant.'), { reseau: true }); }
    const d = await r.json().catch(() => ({ message: 'Le site ne répond pas correctement. Réessayez dans un instant.' }));
    if (!r.ok) throw Object.assign(new Error(d.message), { statut: r.status, erreurs: d.erreurs });
    return d;
  }
  async function copier(texte, dit) {
    try { await navigator.clipboard.writeText(texte); annoncer(dit); }
    catch (e) { window.prompt('Copiez ce texte :', texte); }
  }

  const lienInvitation = (g, cle) => `${location.origin}/g/${g.slug}#invitation=${cle}`;
  const texteInvitation = (g, cle) => `Annuaire du groupe ${g.nom} : ajoutez votre nom, vos numéros et vos e-mails ici.\n${lienInvitation(g, cle)}`;
  const versWhatsApp = (g, cle) => `https://wa.me/?text=${encodeURIComponent(texteInvitation(g, cle))}`;

  /** Construit au premier usage seulement : la page s'ouvre plus vite sur un petit téléphone. */
  const auBesoin = (faire) => { let f; return (...a) => (f ||= faire())(...a); };

  // ---- fenêtres --------------------------------------------------------------------
  document.addEventListener('click', (e) => e.target.closest?.('[data-fermer]')?.closest('dialog').close());
  $('a-propos').addEventListener('click', () => $('propos').showModal());
  document.querySelectorAll('dialog:not(.feuille)').forEach((d) => {        // un formulaire en feuille ne se ferme pas par un clic à côté
    d.addEventListener('mousedown', (e) => { const r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close(); });
  });
  function confirmer(titre, detail, oui) {
    const d = $('question'); $('qu-texte').textContent = titre; $('qu-detail').textContent = detail; $('qu-oui').textContent = oui;
    return new Promise((ok) => {
      let choix = false;
      const valider = () => { choix = true; d.close(); };
      $('qu-oui').addEventListener('click', valider, { once: true });
      d.addEventListener('close', () => { $('qu-oui').removeEventListener('click', valider); ok(choix); }, { once: true });
      d.showModal();
    });
  }

  // ---- champs ------------------------------------------------------------------------
  let suivant = 0;
  function saisie(attrs, ...boutons) {        // un champ, ses boutons, et sa ligne d'erreur
    const id = attrs.id || `c${++suivant}`, i = el('input', { type: 'text', autocapitalize: 'none', spellcheck: 'false', ...attrs, id, 'aria-describedby': `${id}-e${attrs['aria-describedby'] ? ` ${attrs['aria-describedby']}` : ''}` });
    return { i, bloc: el('div', { class: 'valeur' }, el('div', { class: 'saisie' }, i, ...boutons), el('p', { class: 'erreur', id: `${id}-e` })) };
  }
  function bouton(classe, texte, faire, icone) { const b = el('button', { class: classe, type: 'button' }, ...(icone ? [pictogramme(icone)] : []), texte); b.addEventListener('click', () => faire(b)); return b; }
  function champTexte(c, id) {
    const s = saisie({ id, autocomplete: c.a, autocapitalize: c.cap, maxlength: c.max, 'data-cle': c.n, ...(c.aide ? { 'aria-describedby': `${id}-a` } : {}) });
    return el('div', { class: 'champ' }, el('label', { for: id }, c.l), s.bloc, ...(c.aide ? [el('p', { class: 'aide', id: `${id}-a` }, c.aide)] : []));
  }
  function basculer(b, i) { const m = i.type === 'password'; i.type = m ? 'text' : 'password'; b.lastChild.textContent = m ? 'Masquer' : 'Afficher'; b.firstElementChild.replaceWith(pictogramme(m ? 'i-oeil-non' : 'i-oeil')); }
  function champCode(cle, id, libelle, aide, neuf) {
    let i;
    const voir = bouton('bouton', 'Afficher', () => basculer(voir, i), 'i-oeil');
    const s = saisie({ id, type: 'password', maxlength: 60, autocomplete: neuf ? 'new-password' : 'current-password', 'data-cle': cle, ...(aide ? { 'aria-describedby': `${id}-a` } : {}) }, voir); i = s.i;
    return el('div', { class: 'champ' }, el('label', { for: id }, libelle), s.bloc, ...(aide ? [el('p', { class: 'aide', id: `${id}-a` }, aide)] : []));
  }
  function champListe(c) {                     // un ou plusieurs numéros, une ou plusieurs adresses
    const lignes = el('div'), plus = bouton('lien', c.plus, () => ajouter().focus(), 'i-plus');
    const renommer = () => { [...lignes.children].forEach((l, n) => { const i = l.querySelector('input'); i.dataset.cle = `${c.n}.${n}`; i.setAttribute('aria-label', n ? `${c.court} ${n + 1}` : c.l); const b = l.querySelector('button'); b.hidden = lignes.children.length === 1; b.setAttribute('aria-label', `Retirer : ${c.court.toLowerCase()} ${n + 1}`); }); plus.hidden = lignes.children.length >= PLUSIEURS; };
    function ajouter(v = '') { const s = saisie({ type: c.t, autocomplete: lignes.children.length ? 'off' : c.a, maxlength: c.max }, bouton('bouton', 'Retirer', () => { s.bloc.remove(); renommer(); plus.focus(); })); s.i.value = v; lignes.append(s.bloc); renommer(); return s.i; }
    return { bloc: el('fieldset', { class: 'champ' }, el('legend', {}, c.l), lignes, plus), poser: (l) => { lignes.replaceChildren(); (l.length ? l : ['']).forEach((v) => ajouter(v)); }, valeurs: () => [...lignes.querySelectorAll('input')].map((i) => i.value) };
  }
  document.addEventListener('input', (e) => { if (e.target.getAttribute('aria-invalid')) { e.target.removeAttribute('aria-invalid'); const m = $(`${e.target.id}-e`); if (m) m.textContent = ''; const g = e.target.form?.querySelector('[data-general]'); if (g) g.textContent = ''; } });
  function montrerErreurs(form, e) {
    const er = (e && e.erreurs) || {}; let premier = null;
    form.querySelectorAll('[data-cle]').forEach((i) => {
      const m = er[i.dataset.cle] || '';
      if (m) { i.setAttribute('aria-invalid', 'true'); premier = premier || i; const d = i.closest('details'); if (d) d.open = true; } else i.removeAttribute('aria-invalid');
      $(`${i.id}-e`).textContent = m;
    });
    // le message général ne sert que s'il apprend quelque chose de plus que les champs
    form.querySelector('[data-general]').textContent = e && !/^Vérifiez/.test(e.message) ? e.message : '';
    if (premier) premier.focus();
  }
  function envoi(form, faire) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); const b = form.querySelector('[type=submit]'); if (b.disabled) return;
      b.disabled = true;
      try { await faire(); } finally { b.disabled = false; }
    });
  }

  /** Formulaire en étapes dans une fenêtre. o : { etapes: [{ t, c, cles, contenu }], fin: texte du dernier bouton, verifier, envoyer, bas, avant(n) } */
  function assistant(d, o) {
    const id = d.id, titre = el('h2', { id: `${id}-titre`, tabindex: '-1' }), consigne = el('p', { class: 'consigne' }), avancee = el('p', { class: 'avancee' }), barres = el('div', { class: 'barres', 'aria-hidden': 'true' }, ...o.etapes.map(() => el('i')));
    const suite = el('button', { class: 'principal', type: 'submit' }), retour = bouton('bouton', 'Retour', () => { montrerErreurs(form); aller(etape - 1); }), zones = o.etapes.map((e, n) => el('div', { 'data-etape': n + 1 }, ...e.contenu));
    const form = el('form', { novalidate: true }, el('div', { class: 'fenetre-tete' }, avancee, el('button', { type: 'button', class: 'bouton', 'data-fermer': true }, 'Fermer')), barres, titre, consigne, ...zones, el('p', { class: 'erreur', 'data-general': true, role: 'alert' }), el('div', { class: 'actions bas' }, suite, retour), ...(o.bas ? [o.bas] : []));
    const fini = el('div', { class: 'fini' }); let etape = 1; fini.hidden = true; d.append(form, fini);
    function aller(n) {
      etape = n; const e = o.etapes[n - 1], N = o.etapes.length;
      zones.forEach((z, i) => { z.hidden = i !== n - 1; }); [...barres.children].forEach((b, i) => b.classList.toggle('fait', i < n));
      avancee.textContent = `Étape ${n} sur ${N}`; titre.textContent = e.t; consigne.textContent = e.c; suite.textContent = n === N ? o.fin : 'Continuer'; retour.hidden = n === 1; if (o.bas) o.bas.hidden = n !== 1;
      if (o.avant) o.avant(n); d.scrollTop = 0; const i = zones[n - 1].querySelector('input:not([type=file])'); if (i) i.focus(); else setTimeout(() => suite.focus());      // « Continuer » est encore bloqué par l'envoi en cours
    }
    envoi(form, async () => {
      try {
        if (etape < o.etapes.length) {
          const r = await o.verifier(), ici = Object.fromEntries(Object.entries(r.erreurs).filter(([k]) => o.etapes[etape - 1].cles.test(k)));
          if (Object.keys(ici).length) { montrerErreurs(form, { message: r.message || '', erreurs: ici }); if (r.message && o.bas) o.bas.hidden = false; return; }
          montrerErreurs(form); aller(etape + 1); return;
        }
        const contenu = await o.envoyer();
        form.hidden = true; fini.replaceChildren(el('p', { class: 'rond' }, pictogramme('i-ok')), ...contenu); fini.hidden = false; form.reset(); etape = 1; const h = fini.querySelector('h2'); h.tabIndex = -1; h.focus();
      } catch (e) {
        if (perdu(e)) return;
        const premiere = e.erreurs ? o.etapes.findIndex((x) => Object.keys(e.erreurs).some((k) => x.cles.test(k))) + 1 : 0;
        if (premiere && premiere !== etape) aller(premiere);
        montrerErreurs(form, e);
      }
    });
    return () => { form.hidden = false; fini.hidden = true; montrerErreurs(form); d.showModal(); aller(etape); };
  }

  // ---- affichage --------------------------------------------------------------------
  const plat = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const initiales = (c) => ([...c.nom][0] + [...c.prenom][0]).toLocaleUpperCase('fr');
  function agir(href, icone, texte, precis, classe = '', dehors = false) { return el('a', { class: `agir ${classe}`.trim(), href, 'aria-label': precis, title: precis, ...(dehors ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, pictogramme(icone), texte); }
  // portrait : la photo de profil, sinon les initiales
  const parFiche = (id) => (etat.contacts || []).find((c) => c.id === id);
  function habiller(p, c) {
    const v = c?.photo ? `${G}/photo/${c.id}?v=${c.photo}` : ''; if ((p.dataset.vue || '') === v && p.firstChild) return; p.dataset.vue = v; p.classList.toggle('photographie', !!v);
    p.replaceChildren(v ? el('img', { src: v, alt: '', width: 40, height: 40, decoding: 'async', draggable: 'false' }) : c ? initiales(c) : '');
  }
  function pastille(c, id) { const p = el('span', { class: 'pastille', 'aria-hidden': 'true', 'data-fiche': id || c?.id || false }); p.style.setProperty('--c', id || c?.id ? `var(--c${(id || c.id) % 6})` : 'var(--texte-3)'); habiller(p, c); return p; }
  function agirCopier(v, quoi) { const b = bouton('agir souris', 'Copier', () => copier(v, `${quoi} copié${quoi === 'Adresse' ? 'e' : ''} : ${v}`), 'i-copier'); b.title = `Copier ${v}`; b.setAttribute('aria-label', `Copier ${v}`); return b; }
  function dossierDe(c) { const b = bouton('porte-dossier', '', () => enGestion(() => ouvrirDossier(c)), 'i-dossier'), t = `Voir ${c.fichiers > 1 ? `les ${c.fichiers} fichiers` : 'le fichier'} de ${c.prenom} ${c.nom}`; b.append(String(c.fichiers)); b.title = t; b.setAttribute('aria-label', t); return b; }
  function ligne(c) {
    const mienne = c.id === etat.moi, nom = `${c.nom} ${c.prenom}`;
    const p = pastille(c);
    const tr = el('tr', { role: 'row', class: mienne ? 'moi' : false },
      el('td', { role: 'cell' }, el('div', { class: 'personne' }, p, el('div', { class: 'nom' }, `${c.nom} `, el('span', {}, c.prenom), ...(mienne ? [el('small', {}, 'Vous')] : []), ...(c.gestionnaire ? [role()] : []), ...(c.masque && (mienne || etat.admin || etat.nomme) ? [el('span', { class: 'masque', title: mienne ? 'Seuls les gestionnaires voient vos numéros et vos e-mails' : 'Ce membre a masqué ses numéros et ses e-mails au groupe' }, pictogramme('i-oeil-non'), 'Masqué')] : []), ...(c.fichiers && !mienne && (etat.admin || etat.nomme) ? [dossierDe(c)] : []), el('span', { class: 'cache en-ligne', 'data-de': c.id, hidden: true }, ' en ligne')))),
      el('td', { role: 'cell' }, ...(c.masque && !c.telephones.length ? [el('span', { class: 'tait' }, pictogramme('i-oeil-non'), 'Infos masquées')] : []), ...c.telephones.map((t) => el('div', { class: 'coord' }, el('span', {}, t.affiche), el('div', { class: 'gestes' },
        agir(`tel:${t.numero}`, 'i-tel', 'Appeler', `Appeler ${nom} au ${t.affiche}`, 'toucher'), agir(`https://wa.me/${t.numero.slice(1)}`, 'i-wa', 'WhatsApp', `Écrire à ${nom} sur WhatsApp au ${t.affiche}`, '', true), agirCopier(t.affiche, 'Numéro'))))),
      el('td', { role: 'cell' }, ...c.emails.map((m) => el('div', { class: 'coord' }, el('span', {}, m), el('div', { class: 'gestes' }, agir(`mailto:${m}`, 'i-mail', 'Écrire', `Écrire à ${nom} : ${m}`), agirCopier(m, 'Adresse'))))));
    if (etat.admin) { const b = bouton('agir', 'Modifier', () => editer(c), 'i-crayon'); b.setAttribute('aria-label', `Modifier la fiche de ${nom}`); tr.append(el('td', { role: 'cell', class: 'gerer-fiche' }, b)); }
    return tr;
  }
  function direVisible(moi) { const cache = !!moi.masque; $('mf-visible-icone').setAttribute('href', cache ? '#i-oeil' : '#i-oeil-non'); $('mf-visible').lastElementChild.textContent = cache ? 'Afficher mes infos' : 'Masquer mes infos'; $('mf-visible').title = cache ? 'Seuls les gestionnaires voient vos numéros et vos e-mails' : 'Tout le groupe voit vos numéros et vos e-mails'; $('mafiche').classList.toggle('masquee', cache); const n = moi.fichiers || 0; $('mf-fichiers').lastElementChild.textContent = n ? `Mes fichiers (${n})` : 'Mes fichiers'; $('mf-fichiers').classList.toggle('garni', !!n); }
  $('exporter').addEventListener('click', (e) => { if (!etat.admin) { e.preventDefault(); enGestion(() => $('exporter').click()); } });
  $('mf-visible').addEventListener('click', async () => {
    const cacher = !parFiche(etat.moi).masque, r = await tenter(() => demander('PUT', `${G}/visibilite`, { masque: cacher })); if (!r) return;
    recevoirGens(r.contacts); annoncer(cacher ? 'Vos numéros et e-mails sont masqués. Seuls les gestionnaires les voient.' : 'Vos numéros et e-mails sont de nouveau visibles par le groupe.');
  });
  function lister() {
    const cherche = $('recherche').value.trim(), mots = plat(cherche).split(/\s+/).filter(Boolean), chiffres = cherche.replace(/[\s.-]/g, '');
    const vus = etat.contacts.filter((c) => mots.every((m) => plat(`${c.nom} ${c.prenom} ${c.emails.join(' ')}`).includes(m)) || (/^\+?\d{2,}$/.test(chiffres) && c.telephones.some((t) => t.affiche.replace(/ /g, '').includes(chiffres) || t.numero.includes(chiffres))));
    const n = etat.contacts.length, liste = document.querySelector('.liste');
    $('compte').textContent = mots.length ? (vus.length > 1 ? `${vus.length} personnes trouvées` : vus.length ? '1 personne trouvée' : 'Personne trouvée') : n === 1 ? '1 personne dans la liste' : `${n} personnes dans la liste`;
    if (mots.length && !vus.length) $('compte').textContent = 'Aucun résultat';
    if (!n) $('compte').textContent = 'La liste est vide';
    $('compte').classList.toggle('cache', !mots.length); $('bord').hidden = !!mots.length || !n;
    liste.classList.toggle('admin', !!etat.admin); liste.hidden = !vus.length; $('vide').hidden = !!vus.length; $('vide-effacer').hidden = !mots.length;
    $('vide-texte').textContent = n ? `Personne ne correspond à « ${cherche} ».` : 'Ajoutez votre fiche, puis invitez les autres membres.';
    $('liste').replaceChildren(...vus.map(ligne)); marquerPresents();
  }
  const role = (t = 'Gestionnaire') => el('span', { class: 'role' }, t);
  function afficher(e) {
    etat = e;
    const moi = e.acces && e.contacts.find((c) => c.id === e.moi), vide = e.acces && !e.contacts.length;
    $('patience').hidden = true; $('connexion').hidden = e.acces; $('invite').hidden = !e.acces || !!moi || !!e.site; $('mafiche').hidden = !moi; $('accueil').hidden = true;
    document.querySelector('.tete-in').classList.toggle('ferme', !e.acces || vide); document.querySelector('.tete-in').classList.toggle('seul', !!e.site && !moi); $('zone-recherche').hidden = !e.acces || vide;
    $('corps').hidden = !e.acces; $('gerer').hidden = !e.admin && !e.nomme; $('gerer-etat').hidden = $('ge-faible').hidden = !e.motFaible; $('quitter').hidden = $('ouvrir-live').hidden = $('ouvrir-sondages').hidden = $('ouvrir-programme').hidden = !e.acces; $('vers-accueil').hidden = false;
    if (e.site) { $('vers-accueil').href = '/admin'; $('vers-accueil').textContent = 'Administration'; $('quitter').hidden = true; }
    if (e.acces) {
      $('titre').textContent = e.groupe.nom;
      $('chapo').replaceChildren(e.groupe.detail || 'Annuaire privé du groupe', ...(e.admin || e.nomme ? [role(e.site ? 'Administrateur' : 'Gestionnaire')] : [])); $('exporter').href = `${G}/export.csv`; $('exporter').hidden = vide || !(e.admin || e.nomme);
    }
    if (moi) {
      const plusDe = (l, mot) => (l.length > 1 ? `${l.length} ${mot}s` : l[0]);
      const mp = $('mf-pastille'); mp.style.setProperty('--c', `var(--c${moi.id % 6})`); habiller(mp, moi); $('mf-nom').textContent = `${moi.nom} ${moi.prenom}`; direVisible(moi); const cache = !!moi.masque; $('mf-detail').textContent = `${cache ? 'Masqués au groupe : ' : ''}${plusDe(moi.telephones.map((t) => t.affiche), 'numéro')}, ${plusDe(moi.emails, 'adresse')}`;
    }
    if (e.acces) {
      $('ge-wa').href = versWhatsApp(e.groupe, e.invitation); $('ge-moi').hidden = !e.createur; $('ge-fin').hidden = !e.createur;
      const r = e.reprise; $('iv-texte').textContent = r ? `Vous avez déjà une fiche dans ${r.groupe} : inutile de tout réécrire.` : 'Nom, numéros et e-mails : cela prend une minute.';
      $('ajouter').replaceChildren(...(r ? ['Reprendre ma fiche'] : [pictogramme('i-plus'), 'Ajouter ma fiche'])); $('deja').textContent = r ? 'Écrire une nouvelle fiche' : 'J’ai déjà une fiche';
    }
    if (e.acces) { document.title = `${e.groupe.nom}, annuaire`; lister(); } else $('liste').replaceChildren();
    discuter(e.acces);
  }
  function perdu(e) {                       // accès fermé entre-temps : retour à la connexion
    if (e.statut !== 401) return false;
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    if (pageAdmin) { fermerSite(); montrerErreurs($('connexion-site'), { message: 'Votre session est terminée. Reconnectez-vous.' }); return true; } afficher({ acces: false }); $('co-groupe').value = slug || ''; montrerErreurs($('connexion'), { message: 'Vous n’êtes plus connecté à ce groupe. Reconnectez-vous.' }); return true;
  }
  async function tenter(f) { try { return await f(); } catch (e) { if (!perdu(e)) annoncer(e.message); return null; } }

  // ---- se connecter à un groupe -----------------------------------------------------------
  $('co-voir').addEventListener('click', () => basculer($('co-voir'), $('co-mdp')));
  envoi($('connexion'), async () => {
    try {
      const { slug: ici, etat: neuf } = await demander('POST', '/api/entrer', { groupe: $('co-groupe').value, motdepasse: $('co-mdp').value });
      if (ici !== slug) { location.assign(`/g/${ici}`); return; }
      $('co-mdp').value = ''; montrerErreurs($('connexion')); afficher(neuf); $('titre').scrollIntoView();
    } catch (e) { montrerErreurs($('connexion'), e); if (!e.erreurs) $('co-mdp').select(); }
  });

  // ---- inscription en trois étapes ------------------------------------------------------
  const ouvrirInscription = auBesoin(() => {
  const inTel = champListe(LISTES[0]), inMail = champListe(LISTES[1]), resume = el('p', { class: 'resume' }), basInscription = el('p', { class: 'deja' }, bouton('lien', 'J’ai déjà une fiche', () => retrouver()));
  inTel.poser([]); inMail.poser([]);
  const inValeurs = () => ({ nom: $('in-nom').value, prenom: $('in-prenom').value, telephones: inTel.valeurs(), emails: inMail.valeurs(), nouveauCode: $('in-code').value });
  const joints = depot({ ...DEPOT_FICHE, tard: true });
  return assistant($('inscription'), {
    fin: 'Ajouter ma fiche', bas: basInscription,
    etapes: [
      { t: 'Comment vous appelez-vous ?', c: 'Écrivez votre nom comme vous voulez le voir dans la liste.', cles: /^(nom|prenom)$/, contenu: [el('div', { class: 'champs' }, ...TEXTES.map((c) => champTexte(c, `in-${c.n}`)))] },
      { t: 'Comment vous joindre ?', c: 'Vous pouvez mettre plusieurs numéros et plusieurs adresses.', cles: /^(telephones|emails)\./, contenu: [el('div', { class: 'champs' }, inTel.bloc, inMail.bloc)] },
      { t: 'Des fichiers à joindre ?', c: 'Facultatif : passez si vous n’en avez pas. Seuls les gestionnaires et vous pourrez les voir.', cles: /^$/, contenu: [joints.bloc] },
      { t: 'Créez votre code personnel', c: 'Il protège votre fiche : les autres membres ne peuvent pas la modifier sans lui.', cles: /^nouveauCode$/, contenu: [resume, champCode('nouveauCode', 'in-code', 'Votre code personnel', 'Au moins 6 caractères. Choisissez un code que vous retiendrez, différent du mot de passe de votre e-mail.', true)] }],
    avant: (n) => { if (n !== 4) return; const v = inValeurs(), garder = (l) => l.map((x) => x.trim()).filter(Boolean).join(', '); resume.replaceChildren(el('b', {}, `${v.nom.trim().toLocaleUpperCase('fr')} ${v.prenom.trim()}`), garder(v.telephones), el('br'), garder(v.emails), ...(joints.l.length ? [el('br'), `${joints.l.length} ${joints.l.length > 1 ? 'fichiers joints' : 'fichier joint'}`] : [])); },
    verifier: async () => { const r = await demander('POST', `${G}/verifier`, inValeurs()); return { erreurs: r.erreurs, message: r.doublon ? 'Si c’est votre fiche, choisissez « J’ai déjà une fiche » ci-dessous.' : '' }; },
    envoyer: async () => {
      afficher(await demander('POST', `${G}/fiche`, inValeurs())); inTel.poser([]); inMail.poser([]); const b = $('inscription').querySelector('[type=submit]'); if (joints.l.length) b.textContent = 'Envoi des fichiers…';
      const partis = await joints.tout(), rates = joints.l.filter((x) => x.etat !== 'pret').length, pourquoi = joints.mal.textContent; if (joints.l.length) relireGens(); joints.vider();
      return [el('h2', {}, 'Votre fiche est ajoutée'), el('p', {}, 'Le groupe peut maintenant vous joindre. Retenez votre code personnel : il sera demandé pour modifier votre fiche.'), ...(partis ? [] : [el('p', { class: 'erreur' }, `${rates > 1 ? `${rates} fichiers ne sont pas partis` : 'Un fichier n’est pas parti'}. ${pourquoi} Ajoutez-les de nouveau avec « Mes fichiers », en haut de la page.`)]),
        el('div', { class: 'actions bas' }, bouton('principal', 'Voir la liste', () => { $('inscription').close(); document.querySelector('tr.moi')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }))];
    } });
  });
  $('ajouter').addEventListener('click', () => (etat.reprise ? retrouver() : ouvrirInscription()));

  // ---- créer un groupe en trois étapes ----------------------------------------------------
  const ouvrirCreation = auBesoin(() => {
  const crValeurs = () => ({ nom: $('cr-nom').value, detail: $('cr-detail').value, motdepasse: $('cr-mdp').value, gestion: $('cr-gestion').value });
  return assistant($('creation'), {
    fin: 'Créer le groupe',
    etapes: [
      { t: 'Quel est votre groupe ?', c: 'Les membres écriront ce nom pour se connecter.', cles: /^(nom|detail)$/, contenu: [el('div', { class: 'champs' }, champTexte({ n: 'nom', l: 'Nom du groupe', a: 'off', cap: 'words', max: 60, aide: 'Court et facile à écrire. Exemple : MSI2026' }, 'cr-nom'), champTexte({ n: 'detail', l: 'Description (facultatif)', a: 'off', cap: 'sentences', max: 80, aide: 'Exemple : Master 2 MSI, ENSET d’Antsiranana' }, 'cr-detail'))] },
      { t: 'Le mot de passe du groupe', c: 'Vous le donnerez aux membres. Il permet de voir la liste et d’ajouter sa fiche.', cles: /^motdepasse$/, contenu: [champCode('motdepasse', 'cr-mdp', 'Mot de passe du groupe', 'Au moins 8 lettres ou chiffres. Les majuscules ne comptent pas.', true)] },
      { t: 'Votre mot de passe de gestionnaire', c: 'Pour vous seul. Il permet de modifier ou d’effacer toutes les fiches et de gérer le groupe.', cles: /^gestion$/, contenu: [champCode('gestion', 'cr-gestion', 'Mot de passe du gestionnaire', 'Au moins 8 lettres ou chiffres, différent de celui du groupe.', true)] }],
    verifier: () => demander('POST', '/api/groupes/verifier', crValeurs()),
    envoyer: async () => {
      const v = crValeurs(), r = await demander('POST', '/api/groupes', v);
      return [el('h2', {}, 'Votre groupe est créé'), el('p', {}, 'Envoyez l’invitation à vos membres : le lien fait entrer directement.'),
        el('dl', { class: 'acces' }, el('dt', {}, 'Groupe'), el('dd', {}, r.groupe.nom), el('dt', {}, 'Mot de passe'), el('dd', {}, v.motdepasse.trim())),
        el('div', { class: 'actions' }, bouton('principal', 'Copier l’invitation', () => copier(texteInvitation(r.groupe, r.invitation), 'Invitation copiée. Collez-la dans votre groupe.'), 'i-copier'), el('a', { class: 'bouton', href: versWhatsApp(r.groupe, r.invitation), target: '_blank', rel: 'noopener noreferrer' }, pictogramme('i-wa'), 'Envoyer sur WhatsApp')),
        el('p', { class: 'aide' }, 'Pour gérer le groupe plus tard, connectez-vous avec votre mot de passe de gestionnaire. Un groupe resté vide pendant 30 jours est effacé.'),
        el('div', { class: 'actions bas' }, el('a', { class: 'bouton', href: `/g/${r.groupe.slug}` }, 'Ouvrir mon groupe'))];
    } });
  });
  $('creer').addEventListener('click', ouvrirCreation);

  // ---- retrouver ma fiche ---------------------------------------------------------------
  const champsRetrouver = auBesoin(() => {
    const s = saisie({ id: 're-id', autocomplete: 'username', maxlength: 120, 'data-cle': 'identifiant' });
    $('re-form').querySelector('.champs').append(el('div', { class: 'champ' }, el('label', { for: 're-id' }, 'Un de vos numéros ou e-mails'), s.bloc), champCode('codeActuel', 're-code', 'Votre code personnel', 'Le code que vous avez créé en ajoutant votre fiche.', false));
    return () => {};
  });
  const retrouver = () => { champsRetrouver(); $('inscription').close(); $('re-form').reset(); montrerErreurs($('re-form')); $('retrouver').showModal(); if (etat.reprise) { $('re-id').value = etat.reprise.identifiant; $('re-code').focus(); } else $('re-id').focus(); };
  $('deja').addEventListener('click', () => (etat.reprise ? ouvrirInscription() : retrouver()));
  envoi($('re-form'), async () => {
    try { afficher(await demander('POST', `${G}/retrouver`, { identifiant: $('re-id').value, codeActuel: $('re-code').value })); $('retrouver').close(); $('re-form').reset(); annoncer('Votre fiche est dans la liste.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('re-form'), e); }
  });

  // ---- modifier -------------------------------------------------------------------------
  const edForm = $('ed-form'); let ed;
  const champsEdition = auBesoin(() => {
  const edTel = champListe(LISTES[0]), edMail = champListe(LISTES[1]);
  const zoneCode = champCode('codeActuel', 'ed-code', 'Votre code personnel, pour enregistrer', '', false);
  edForm.querySelector('.champs').append(...TEXTES.map((c) => champTexte(c, `ed-${c.n}`)), edTel.bloc, edMail.bloc); const partout = el('input', { type: 'checkbox', id: 'ed-partout', checked: true }), zonePartout = el('label', { class: 'case' }, partout, el('span', {})); $('ed-signature').append(zoneCode, zonePartout);
  const valeurs = () => ({ nom: $('ed-nom').value, prenom: $('ed-prenom').value, telephones: edTel.valeurs(), emails: edMail.valeurs(), codeActuel: $('ed-code').value, partout: !zonePartout.hidden && partout.checked });
    ed = { edTel, edMail, zoneCode, partout, zonePartout, valeurs }; return () => {};
  });
  function editer(c) {
    champsEdition(); const { edTel, edMail, zoneCode, partout, zonePartout } = ed;
    enEdition = c; const mienne = c.id === etat.moi;
    $('ed-titre').textContent = mienne ? 'Modifier ma fiche' : `Modifier la fiche de ${c.prenom}`;
    edForm.reset(); $('ed-nom').value = c.nom; $('ed-prenom').value = c.prenom; edTel.poser(c.telephones.map((t) => t.affiche)); edMail.poser(c.emails); montrerErreurs(edForm);
    const liee = mienne && etat.ailleurs; zonePartout.hidden = !liee; partout.checked = true; zonePartout.lastChild.textContent = liee > 1 ? `Mettre aussi à jour mes fiches dans mes ${liee} autres groupes` : 'Mettre aussi à jour ma fiche dans mon autre groupe';
    zoneCode.hidden = !!etat.admin && !liee; zoneCode.querySelector('label').textContent = etat.admin ? 'Votre code personnel, pour mettre à jour vos autres groupes' : 'Votre code personnel, pour enregistrer'; $('ed-oubli').hidden = !etat.admin || mienne; $('ed-code-perso').hidden = !mienne;
    $('ed-supprimer').textContent = mienne ? 'Supprimer ma fiche' : 'Supprimer cette fiche'; $('edition').showModal(); $('edition').scrollTop = 0;
  }
  envoi(edForm, async () => {
    try { afficher(await demander('PUT', `${G}/fiche/${enEdition.id}`, ed.valeurs())); $('edition').close(); edForm.reset(); annoncer('Modifications enregistrées.'); }
    catch (e) { if (!perdu(e)) montrerErreurs(edForm, e); }
  });
  $('ed-supprimer').addEventListener('click', async () => {
    const c = enEdition, mienne = c.id === etat.moi, codeActuel = $('ed-code').value;
    if (!etat.admin && !codeActuel) { montrerErreurs(edForm, { message: '', erreurs: { codeActuel: 'Écrivez votre code personnel pour supprimer la fiche.' } }); return; }
    if (!await confirmer(mienne ? 'Supprimer ma fiche ?' : `Supprimer la fiche de ${c.prenom} ?`, 'Le nom, les numéros et les adresses seront effacés de la liste.', 'Supprimer')) return;
    try { afficher(await demander('DELETE', `${G}/fiche/${c.id}`, { codeActuel })); $('edition').close(); edForm.reset(); annoncer('Fiche supprimée.'); }
    catch (e) { if (!perdu(e)) montrerErreurs(edForm, e); }
  });
  $('ed-oubli').addEventListener('click', async () => {
    const c = enEdition;
    if (!await confirmer(`Créer un nouveau code pour ${c.prenom} ?`, 'Son ancien code personnel ne marchera plus.', 'Créer le code')) return;
    const r = await tenter(() => demander('POST', `${G}/fiche/${c.id}/code`)); if (!r) return;
    if (await confirmer(`Nouveau code de ${c.prenom} : ${r.code}`, 'Donnez-le à cette personne seulement. Elle pourra le changer en modifiant sa fiche.', 'Copier le code')) copier(r.code, 'Code copié.');
  });
  $('mf-modifier').addEventListener('click', () => editer(etat.contacts.find((c) => c.id === etat.moi)));
  const champsCode = auBesoin(() => { $('cp-form').querySelector('.champs').append(champCode('codeActuel', 'cp-actuel', 'Code actuel', '', false), champCode('nouveauCode', 'cp-neuf', 'Nouveau code', 'Au moins 6 caractères.', true)); return () => {}; });
  $('ed-code-perso').addEventListener('click', () => { $('edition').close(); $('mf-code').click(); });
  $('mf-code').addEventListener('click', () => { champsCode(); $('cp-form').reset(); montrerErreurs($('cp-form')); $('code-perso').showModal(); $('cp-actuel').focus(); });
  envoi($('cp-form'), async () => {
    try { afficher(await demander('PUT', `${G}/fiche/${etat.moi}/code`, { codeActuel: $('cp-actuel').value, nouveauCode: $('cp-neuf').value })); $('code-perso').close(); $('cp-form').reset(); annoncer('Code personnel changé.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('cp-form'), e); }
  });

  // ---- gérer le groupe (gestionnaire) --------------------------------------------------------
  const champsDe = (id) => $(id).querySelector('.champs');
  const champsGestion = auBesoin(() => {
  champsDe('ge-reglages').append(champTexte({ n: 'nom', l: 'Nom du groupe', a: 'off', cap: 'words', max: 60 }, 'ge-nom'), champTexte({ n: 'detail', l: 'Description (facultatif)', a: 'off', cap: 'sentences', max: 80 }, 'ge-detail'),
    champCode('motdepasse', 'ge-mdp', 'Nouveau mot de passe du groupe', 'Laissez vide pour garder l’actuel. Un nouveau mot de passe annule l’ancienne invitation ; les personnes déjà inscrites gardent leur accès.', true));
  champsDe('ge-motdepasse').append(champCode('actuel', 'ge-actuel', 'Mot de passe actuel', '', false), champCode('nouveau', 'ge-nouveau', 'Nouveau mot de passe', 'Au moins 8 lettres ou chiffres.', true));
  champsDe('ge-supprimer').append(champCode('actuel', 'ge-confirme', 'Votre mot de passe de gestionnaire', '', false));
    return () => {};
  });
  const viderGestion = () => { champsGestion(); for (const f of ['ge-reglages', 'ge-motdepasse', 'ge-supprimer']) { $(f).reset(); montrerErreurs($(f)); } $('ge-nom').value = etat.groupe.nom; $('ge-detail').value = etat.groupe.detail; };
  const champsActiver = auBesoin(() => { champsDe('ac-form').append(champCode('codeActuel', 'ac-code', 'Votre code personnel', '', false)); return () => {}; });
  envoi($('ac-form'), async () => {
    try { afficher(await demander('POST', `${G}/gerer`, { codeActuel: $('ac-code').value })); $('activer').close(); $('ac-form').reset(); ensuite(); }
    catch (e) { if (!perdu(e)) montrerErreurs($('ac-form'), e); }
  });
  function montrerNommes() {
    const nom = (c) => `${c.nom} ${c.prenom}`, l = etat.contacts.filter((c) => c.gestionnaire), autres = etat.contacts.filter((c) => !c.gestionnaire);
    $('ge-nommes').replaceChildren(...l.map((c) => { const b = bouton('lien danger', 'Retirer', async () => {
      if (!await confirmer(`Retirer ${c.prenom} des gestionnaires ?`, 'Sa fiche reste dans la liste.', 'Retirer')) return;
      const e = await tenter(() => demander('DELETE', `${G}/gestionnaires/${c.id}`)); if (e) { afficher(e); if (e.admin) montrerNommes(); else $('gestion').close(); }
    }); b.setAttribute('aria-label', `Retirer ${nom(c)} des gestionnaires`); return el('li', {}, el('b', {}, nom(c)), b); }));
    $('ge-nommer').hidden = !autres.length; $('ge-qui').replaceChildren(el('option', { value: '' }, 'Choisir une personne'), ...autres.map((c) => el('option', { value: c.id }, nom(c))));
  }
  envoi($('ge-nommer'), async () => {
    const c = etat.contacts.find((x) => String(x.id) === $('ge-qui').value); if (!c) { $('ge-qui').focus(); return; }
    if (!await confirmer(`Nommer ${c.prenom} gestionnaire ?`, 'Cette personne pourra modifier toutes les fiches et le mot de passe du groupe, avec son propre code personnel.', 'Nommer gestionnaire')) return;
    const e = await tenter(() => demander('PUT', `${G}/gestionnaires/${c.id}`)); if (e) { afficher(e); montrerNommes(); annoncer(`${c.prenom} est gestionnaire.`); }
  });
  $('inviter').addEventListener('click', () => $('invitation').showModal());
  let ensuite = () => {};
  /** Fait l'action tout de suite, ou après le code personnel si le rôle de gestionnaire n'est pas encore ouvert sur cet appareil. */
  function enGestion(faire) { if (etat.admin) { faire(); return; } ensuite = faire; champsActiver(); $('ac-form').reset(); montrerErreurs($('ac-form')); $('activer').showModal(); $('ac-code').focus(); }
  $('gerer').addEventListener('click', () => enGestion(ouvrirGestion)); $('ge-changer').addEventListener('click', () => { $('ge-reglages').closest('details').open = true; $('ge-mdp').focus(); $('ge-mdp').scrollIntoView({ block: 'center' }); });
  function ouvrirGestion() { viderGestion(); montrerNommes(); $('gestion').querySelectorAll('details').forEach((d) => { d.open = false; }); $('gestion').showModal(); $('gestion').scrollTop = 0; }
  $('ge-inviter').addEventListener('click', () => copier(texteInvitation(etat.groupe, etat.invitation), 'Invitation copiée. Collez-la dans votre groupe.'));
  envoi($('ge-reglages'), async () => {
    try { afficher(await demander('PUT', `${G}/reglages`, { nom: $('ge-nom').value, detail: $('ge-detail').value, motdepasse: $('ge-mdp').value })); viderGestion(); annoncer('Réglages du groupe enregistrés.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('ge-reglages'), e); }
  });
  envoi($('ge-motdepasse'), async () => {
    try { afficher(await demander('PUT', `${G}/gestion`, { actuel: $('ge-actuel').value, nouveau: $('ge-nouveau').value })); viderGestion(); annoncer('Mot de passe de gestionnaire changé.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('ge-motdepasse'), e); }
  });
  envoi($('ge-supprimer'), async () => {
    const n = etat.contacts.length;
    if ($('ge-confirme').value && !await confirmer(`Supprimer le groupe ${etat.groupe.nom} ?`, n > 1 ? `Ses ${n} fiches seront effacées. C’est définitif.` : 'C’est définitif.', 'Supprimer le groupe')) return;
    try { await demander('DELETE', G, { actuel: $('ge-confirme').value }); location.assign('/'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('ge-supprimer'), e); }
  });
  // ---- administration du site (/admin) ---------------------------------------------------------
  let groupesSite = [];
  if (pageAdmin) $('connexion-site').querySelector('.champs').append(champTexte({ n: 'identifiant', l: 'Identifiant', a: 'username', max: 60 }, 'si-nom'), champCode('motdepasse', 'si-mdp', 'Mot de passe', '', false));
  let compte = null;
  const champsCompte = auBesoin(() => {
    $('cs-compte').querySelector('.champs').append(champTexte({ n: 'identifiant', l: 'Mon identifiant', a: 'username', max: 40 }, 'cs-nom'), champCode('nouveau', 'cs-neuf', 'Nouveau mot de passe', 'Laissez vide pour garder l’actuel. Au moins 8 caractères ; les majuscules comptent.', true), champCode('actuel', 'cs-actuel', 'Mot de passe actuel, pour confirmer', '', false));
    $('cs-ajouter').querySelector('.champs').append(champTexte({ n: 'identifiant', l: 'Identifiant du nouvel administrateur', a: 'off', max: 40 }, 'ca-nom'), champCode('motdepasse', 'ca-mdp', 'Son mot de passe', 'Au moins 8 caractères. Il pourra le changer ensuite.', true), champCode('actuel', 'ca-actuel', 'Votre mot de passe, pour confirmer', '', false));
    return () => {};
  });
  function montrerCompte() {
    champsCompte(); for (const f of ['cs-compte', 'cs-ajouter']) { $(f).reset(); montrerErreurs($(f)); } $('cs-nom').value = compte.moi.identifiant;
    $('cs-liste').replaceChildren(...compte.admins.map((a) => {
      const b = bouton('lien danger', 'Retirer', async () => {
        if (!await confirmer(`Retirer ${a.identifiant} ?`, 'Ce compte ne pourra plus ouvrir l’administration.', 'Retirer')) return;
        const r = await tenter(() => demander('DELETE', `/api/admin/admins/${a.id}`)); if (r) { montrerSite(r); montrerCompte(); }
      }); b.setAttribute('aria-label', `Retirer l’administrateur ${a.identifiant}`);
      return el('li', {}, el('b', {}, a.identifiant), a.id === compte.moi.id ? el('span', { class: 'role' }, 'Vous') : b);
    }));
  }
  function listerSite() {
    const mots = plat($('recherche').value).split(/\s+/).filter(Boolean), vus = groupesSite.filter((g) => mots.every((m) => plat(`${g.nom} ${g.detail}`).includes(m)));
    const date = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }), personnes = (n) => `${n} ${n > 1 ? 'personnes' : 'personne'}`;
    $('ad-titre').textContent = mots.length ? (vus.length ? `${vus.length} ${vus.length > 1 ? 'groupes trouvés' : 'groupe trouvé'}` : 'Aucun résultat') : 'Tous les groupes';
    $('ad-vide').hidden = !!vus.length; $('ad-vide').textContent = groupesSite.length ? 'Aucun groupe ne correspond.' : 'Aucun groupe pour l’instant.'; $('ad-liste').hidden = !vus.length;
    $('ad-liste').replaceChildren(...vus.map((g) => {
      const oubli = bouton('agir', 'Mot de passe oublié', async () => {
        if (!await confirmer(`Nouveau mot de passe de gestionnaire pour ${g.nom} ?`, 'L’ancien ne marchera plus.', 'Créer')) return;
        const r = await tenter(() => demander('POST', `/api/admin/g/${g.slug}/gestion`)); if (r && await confirmer(`Gestionnaire de ${g.nom} : ${r.code}`, 'Donnez-le au gestionnaire de ce groupe seulement.', 'Copier')) copier(r.code, 'Mot de passe copié.');
      }), effacer = bouton('agir danger', 'Supprimer', async () => {
        if (!await confirmer(`Supprimer le groupe ${g.nom} ?`, `${g.personnes ? `${personnes(g.personnes)} : toutes les fiches seront effacées. ` : ''}C’est définitif.`, 'Supprimer le groupe')) return;
        const r = await tenter(() => demander('DELETE', `/api/admin/g/${g.slug}`)); if (r) { montrerSite(r); annoncer('Groupe supprimé.'); }
      });
      oubli.setAttribute('aria-label', `Mot de passe oublié : ${g.nom}`); effacer.setAttribute('aria-label', `Supprimer ${g.nom}`);
      return el('li', {}, el('div', { class: 'nom' }, g.nom, el('span', {}, [g.detail, `${personnes(g.personnes)}, créé le ${date(g.cree)}`].filter(Boolean).join('. '))),
        el('div', { class: 'gestes' }, el('a', { class: 'agir', href: `/g/${g.slug}`, 'aria-label': `Ouvrir et gérer ${g.nom}` }, 'Ouvrir et gérer'), oubli, effacer));
    }));
  }
  function montrerSite(r) {
    const { groupes } = r; compte = { moi: r.moi, admins: r.admins }; groupesSite = groupes; const n = groupes.reduce((t, g) => t + g.personnes, 0);
    $('titre').textContent = 'Administration'; $('chapo').textContent = 'Tous les groupes du site.'; $('patience').hidden = true; $('connexion-site').hidden = true; $('bilan').hidden = false; $('admin').hidden = false; $('quitter').hidden = false;
    document.querySelector('.tete-in').classList.remove('ferme'); $('zone-recherche').hidden = false; $('recherche').placeholder = 'Chercher un groupe'; $('recherche').setAttribute('aria-label', 'Chercher un groupe');
    $('bi-titre').textContent = `${groupes.length} ${groupes.length > 1 ? 'groupes' : 'groupe'}, ${n} ${n > 1 ? 'personnes' : 'personne'}`; const der = Math.max(0, ...groupes.map((g) => g.vu || 0));
    $('bi-detail').textContent = der ? `Dernière fiche ajoutée ou modifiée le ${new Date(der).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.` : 'Aucune fiche pour l’instant.'; listerSite();
  }
  function fermerSite() { $('titre').textContent = 'Administration'; $('chapo').textContent = 'Réservée à l’administrateur du site.'; for (const i of ['patience', 'bilan', 'admin', 'zone-recherche', 'quitter']) $(i).hidden = true; document.querySelector('.tete-in').classList.add('ferme'); $('connexion-site').hidden = false; $('vers-accueil').hidden = false; $('vers-accueil').textContent = 'Accueil'; }
  async function administration(d) { try { if (d && d.acces === false) throw Object.assign(new Error(), { statut: 401 }); montrerSite(d || await demander('GET', '/api/admin')); } catch (e) { if (e.statut !== 401) throw e; fermerSite(); $('si-nom').focus(); } }
  envoi($('connexion-site'), async () => {
    try { await demander('POST', '/api/admin/entrer', { identifiant: $('si-nom').value, motdepasse: $('si-mdp').value }); $('connexion-site').reset(); montrerErreurs($('connexion-site')); await administration(); }
    catch (e) { montrerErreurs($('connexion-site'), e); $('si-mdp').select(); }
  });
  $('bi-mdp').addEventListener('click', () => { montrerCompte(); $('compte-site').querySelectorAll('details').forEach((d) => { d.open = false; }); $('compte-site').showModal(); $('compte-site').scrollTop = 0; });
  envoi($('cs-compte'), async () => {
    try { montrerSite(await demander('PUT', '/api/admin/compte', { identifiant: $('cs-nom').value, nouveau: $('cs-neuf').value, actuel: $('cs-actuel').value })); montrerCompte(); $('cs-moi').open = false; annoncer('Votre compte est à jour.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('cs-compte'), e); }
  });
  envoi($('cs-ajouter'), async () => {
    try { const n = $('ca-nom').value.trim(); montrerSite(await demander('POST', '/api/admin/admins', { identifiant: n, motdepasse: $('ca-mdp').value, actuel: $('ca-actuel').value })); montrerCompte(); $('cs-plus').open = false; annoncer(`${n} est administrateur.`); }
    catch (e) { if (!perdu(e)) montrerErreurs($('cs-ajouter'), e); }
  });

  // ---- infos importantes : les gestionnaires écrivent, tout le monde lit ---------------------------
  const CLE_VUES = `annuaire-infos-${slug}`; let vuesIci = 0, neuves = new Set(), infoEditee = null;
  const vues = () => { try { return Math.max(vuesIci, Number(localStorage.getItem(CLE_VUES)) || 0); } catch (e) { return vuesIci; } };
  const dateInfo = (t) => `${nomJour(t).replace(/^(Aujourd|Hier)/, (x) => x.toLowerCase()).replace(/^(?=\p{Lu})/u, 'le ').replace(/^le (\p{Lu})/u, (x) => x.toLowerCase())} à ${heure.format(t)}`;
  function carteInfo(i) {
    const outils = etat.admin || etat.nomme ? [el('div', { class: 'actions' }, bouton('bouton', 'Modifier', () => enGestion(() => editerInfo(i)), 'i-crayon'), bouton('lien danger', 'Supprimer', () => enGestion(() => supprimerInfo(i))))] : [];
    outils[0]?.querySelectorAll('button').forEach((b) => b.setAttribute('aria-label', `${b.textContent} : ${i.titre}`));
    return el('article', { class: neuves.has(i.id) ? 'neuve' : false, 'data-id': i.id }, el('h3', {}, i.titre, ...(neuves.has(i.id) ? [el('span', { class: 'role' }, 'Nouveau')] : [])), ...(i.texte ? [el('p', { class: 'texte' }, ...corpsDe(i.texte))] : []), ...mosaique(i),
      el('p', { class: 'signe' }, `Publié par ${i.par} ${dateInfo(i.date)}${i.modifie > i.date ? `, modifié ${dateInfo(i.modifie)}` : ''}`), lecteursDe(i), ...outils);
  }
  // photos d'une info : cinq au plus sur la page, les autres dans la visionneuse
  const adressePhoto = (p, plus = '') => `${G}/infos/photos/${p.id}${plus}`;
  function imageInfo(p, tailles) { const k = Math.min(1, 420 / Math.max(p.l || 1440, p.h || 1440)); return el('img', { src: adressePhoto(p, p.mini ? '/mini' : ''), ...(p.mini && p.l ? { srcset: `${adressePhoto(p, '/mini')} ${Math.max(1, Math.round(p.l * k))}w, ${adressePhoto(p)} ${p.l}w`, sizes: tailles } : {}), ...(p.l && p.h ? { width: p.l, height: p.h } : {}), alt: '', loading: 'lazy', decoding: 'async' }); }
  function mosaique(i) {
    const l = i.photos || [], n = Math.min(l.length, 5); if (!n) return []; const qui = `${i.par.replace(/^le g/, 'Le g')}, ${dateInfo(i.date)}`, serie = l.map((p, k) => ({ src: adressePhoto(p), l: p.l, h: p.h, qui, legende: p.legende, alt: p.legende || `${i.titre}, photo ${k + 1}` }));
    const z = el('div', { class: 'mosaique', 'data-n': n }, ...l.slice(0, n).map((p, k) => {
      const reste = k === n - 1 ? l.length - n : 0, b = bouton('photo-info', '', () => montrerSerie(serie, k)); b.append(imageInfo(p, n === 1 ? '(max-width:700px) 92vw, 640px' : '(max-width:700px) 48vw, 320px'), ...(reste ? [el('span', { class: 'en-plus' }, `+${reste}`)] : []));
      b.setAttribute('aria-label', `Agrandir la photo ${k + 1} sur ${l.length}${p.legende ? ` : ${p.legende}` : ''}${reste ? `, et ${reste} de plus` : ''}`); if (n === 1) { b.style.setProperty('--l', p.l || 4); b.style.setProperty('--h', p.h || 3); } return b;
    }));
    return [z, ...(l.length === 1 && l[0].legende ? [el('p', { class: 'legende' }, l[0].legende)] : [])];
  }
  /** Qui a vu l'info : les portraits seuls, avec l'insigne des gestionnaires et le point vert ; un toucher montre les noms. */
  function lecteursDe(i) {
    const l = (i.vus || []).map(parFiche).filter(Boolean), z = el('div', { class: 'lecteurs', hidden: !l.length }), au = matchMedia('(max-width:560px)').matches ? 7 : 18, nomDe = (c) => `${c.prenom} ${c.nom}${c.gestionnaire ? ', gestionnaire' : ''}`; if (!l.length) return z;
    const noms = el('p', { class: 'noms', hidden: true }, l.map(nomDe).join(' ; ')), b = bouton('rang', '', () => { noms.hidden = !noms.hidden; b.setAttribute('aria-expanded', String(!noms.hidden)); });
    b.setAttribute('aria-label', `Vue par ${l.length} ${l.length > 1 ? 'personnes' : 'personne'}`); b.setAttribute('aria-expanded', 'false');
    b.append(pictogramme('i-oeil'), ...l.slice(0, l.length > au + 1 ? au : l.length).map((c) => { const p = pastille(c); if (fil.presents.has(c.id)) p.classList.add('la'); const s = el('span', { class: 'lecteur', title: nomDe(c) }, p); if (c.gestionnaire) s.append(el('span', { class: 'insigne' }, pictogramme('r-bravo'))); return s; }), ...(l.length > au + 1 ? [el('span', { class: 'plusieurs' }, `+${l.length - au}`)] : []));
    z.append(b, noms); return z;
  }
  const dites = new Set();
  function direInfosVues() {
    if (onglet !== 'infos' || document.hidden || !etat.moi) return; const l = (etat.infos || []).filter((i) => i.fiche !== etat.moi && !i.vus.includes(etat.moi) && !dites.has(`${i.id}.${i.modifie}`)); if (!l.length) return;
    l.forEach((i) => dites.add(`${i.id}.${i.modifie}`)); demander('POST', `${G}/infos/vues`, { infos: l.map((i) => i.id) }).catch(() => l.forEach((i) => dites.delete(`${i.id}.${i.modifie}`)));
  }
  function recevoirInfosVues({ fiche, infos }) { for (const i of etat.infos || []) if (infos.includes(i.id) && !i.vus.includes(fiche)) { i.vus.push(fiche); $('infos').querySelector(`[data-id="${i.id}"] .lecteurs`)?.replaceWith(lecteursDe(i)); } }
  /** Fiches, rôles ou photos changés par quelqu'un : la liste et les portraits suivent, sans toucher à ce qui est en train d'être écrit. */
  async function relireGens() { try { recevoirGens((await demander('GET', `${G}/gens`)).contacts); } catch (e) { /* à la prochaine liaison */ } }
  function recevoirGens(contacts) {
    if (!etat.acces) return; if ($('dossier').open && deDossier !== etat.moi) { const c = contacts.find((y) => y.id === deDossier); if (!c) $('dossier').close(); else if ((c.fichiers || 0) !== (parFiche(deDossier)?.fichiers || 0)) ouvrirDossier(c); } etat.contacts = contacts; const moi = parFiche(etat.moi); lister(); marquerPresents(); if (moi) { habiller($('mf-pastille'), moi); direVisible(moi); }
    for (const p of document.querySelectorAll('.pastille[data-fiche]')) { const c = parFiche(Number(p.dataset.fiche)); if (c && !p.closest('.mien')) habiller(p, c); } for (const i of etat.infos || []) $('infos').querySelector(`[data-id="${i.id}"] .lecteurs`)?.replaceWith(lecteursDe(i));
  }
  function dessinerInfos() {
    const l = etat.infos || [], pasLues = l.filter((i) => i.modifie > vues());
    if (onglet === 'infos' && !document.hidden) { pasLues.forEach((i) => neuves.add(i.id)); if (l.length) { vuesIci = Math.max(...l.map((i) => i.modifie)); try { localStorage.setItem(CLE_VUES, String(vuesIci)); } catch (e) { /* stockage refusé */ } } }
    const n = onglet === 'infos' ? 0 : pasLues.length, gere = !!(etat.admin || etat.nomme);
    $('nouvelles').hidden = !n; $('nouvelles').replaceChildren(...(n ? [n > 9 ? '9+' : String(n), el('span', { class: 'cache' }, n > 1 ? ' nouvelles' : ' nouvelle')] : []));
    $('alerte').hidden = !n; if (n) $('al-titre').textContent = pasLues[0].titre;
    ajuster(); $('info-ajouter').hidden = !gere; $('infos').replaceChildren(...l.map(carteInfo)); $('infos').hidden = !l.length; $('infos-vide').hidden = !!l.length;
    $('infos-vide').textContent = gere ? 'Aucune info pour l’instant. Publiez ici ce que tout le groupe doit savoir : dates, salles, documents.' : 'Aucune info pour l’instant. Celles des gestionnaires s’afficheront ici.'; direInfosVues();
  }
  // ---- photo de profil : choisie, cadrée et réduite ici ; seul le carré final part au serveur
  const pr = { i: null, x: 0, y: 0, z: 1 };
  function ouvrirProfil() {
    pr.i?.close(); pr.i = null; const moi = parFiche(etat.moi), a = $('pr-actuelle'); a.style.setProperty('--c', `var(--c${moi.id % 6})`); habiller(a, moi); $('pr-retirer').hidden = !moi.photo; $('pr-erreur').textContent = ''; montrerCadrage(); if (!$('profil').open) $('profil').showModal();
  }
  function montrerCadrage() {
    const oui = !!pr.i, moi = parFiche(etat.moi); $('pr-toile').hidden = $('pr-zone-zoom').hidden = $('pr-valider').hidden = !oui; $('pr-actuelle').hidden = oui; $('pr-choisir').lastElementChild.textContent = oui || moi?.photo ? 'Choisir une autre photo' : 'Choisir une photo'; if (oui) $('pr-retirer').hidden = true;
    $('pr-aide').textContent = oui ? 'Glissez la photo pour la cadrer.' : `Visible par les membres de ${etat.ailleurs ? 'vos groupes' : 'ce groupe'} seulement.`;
  }
  function cadrer(toile) { const c = pr.i.width < pr.i.height ? pr.i.width : pr.i.height, k = c / pr.z, b = (v, max) => Math.max(k / 2, Math.min(max - k / 2, v)); pr.x = b(pr.x, pr.i.width); pr.y = b(pr.y, pr.i.height); const d = toile.getContext('2d'); d.imageSmoothingQuality = 'high'; d.fillStyle = '#fff'; d.fillRect(0, 0, toile.width, toile.height); d.drawImage(pr.i, pr.x - k / 2, pr.y - k / 2, k, k, 0, 0, toile.width, toile.height); return k; }
  $('mf-photo').addEventListener('click', ouvrirProfil); $('pr-choisir').addEventListener('click', () => $('pr-fichier').click()); $('profil').addEventListener('close', () => { pr.i?.close(); pr.i = null; });
  $('pr-fichier').addEventListener('change', async () => {
    const f = $('pr-fichier').files[0]; $('pr-fichier').value = ''; if (!f) return; $('pr-erreur').textContent = '';
    try { const i = await createImageBitmap(f); pr.i?.close(); Object.assign(pr, { i, x: i.width / 2, y: i.height / 2, z: 1 }); $('pr-zoom').value = 1; montrerCadrage(); cadrer($('pr-toile')); $('pr-valider').focus(); } catch (e) { $('pr-erreur').textContent = 'Cette image n’est pas lisible. Essayez une photo JPEG ou PNG.'; }
  });
  $('pr-zoom').addEventListener('input', () => { pr.z = Number($('pr-zoom').value); cadrer($('pr-toile')); });
  { const t = $('pr-toile'); let tenu = null; const bouger = (dx, dy) => { const k = Math.min(pr.i.width, pr.i.height) / pr.z / t.clientWidth; pr.x -= dx * k; pr.y -= dy * k; cadrer(t); };
    t.addEventListener('pointerdown', (e) => { tenu = [e.clientX, e.clientY]; t.setPointerCapture(e.pointerId); }); t.addEventListener('pointermove', (e) => { if (!tenu || !pr.i) return; bouger(e.clientX - tenu[0], e.clientY - tenu[1]); tenu = [e.clientX, e.clientY]; }); for (const n of ['pointerup', 'pointercancel']) t.addEventListener(n, () => { tenu = null; });
    t.addEventListener('keydown', (e) => { const v = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 12], ArrowDown: [0, -12] }[e.key]; if (v && pr.i) { e.preventDefault(); bouger(...v); } }); }
  $('pr-valider').addEventListener('click', async () => {
    const b = $('pr-valider'), t = document.createElement('canvas'); t.width = t.height = 256; cadrer(t); b.disabled = true; $('pr-erreur').textContent = '';
    try { const r = await demander('PUT', `${G}/photo`, await enOctets(t, .85)); recevoirGens(r.contacts); $('profil').close(); annoncer('Photo enregistrée.'); } catch (e) { if (!perdu(e)) $('pr-erreur').textContent = e.message; } finally { b.disabled = false; }
  });
  $('pr-retirer').addEventListener('click', async () => { const r = await tenter(() => demander('DELETE', `${G}/photo/${etat.moi}`)); if (r) { recevoirGens(r.contacts); $('profil').close(); annoncer('Photo retirée.'); } });
  /** Des fichiers à joindre : vignette, description, envoi avec avancement. o : { nom, ajouter, champ, aide, max, accept, ordre, base, lire, tard, change(x), retirer(x) } */
  function depot(o) {
    const l = [], liste = el('ul', { class: 'depots', hidden: true }), choix = el('input', { type: 'file', multiple: true, accept: o.accept, hidden: true }), mal = el('p', { class: 'erreur', role: 'alert' }), joindre = bouton('bouton', '', () => choix.click(), o.icone); let file = Promise.resolve(); joindre.append(el('span', {}, o.ajouter));
    const bloc = el('div', { class: 'champ', role: 'group', 'aria-label': o.nom }, ...(o.titre ? [el('p', { class: 'nom-champ' }, o.nom)] : []), liste, choix, joindre, mal, el('p', { class: 'aide' }, o.aide));
    function ranger() { liste.hidden = !l.length; l.forEach((x, k) => { if (liste.children[k] !== x.li) liste.insertBefore(x.li, liste.children[k] || null); if (x.avancer) x.avancer.disabled = !k; x.li.querySelector('input').setAttribute('aria-label', `${o.champ.split(',')[0]} : ${o.ordre ? `photo ${k + 1}` : x.nom}`); }); while (liste.children.length > l.length) liste.lastChild.remove(); joindre.disabled = l.length >= o.max; }
    function dire(x, part) { x.barre.parentElement.hidden = x.etat !== 'envoi'; x.barre.style.setProperty('--f', (part || 0).toFixed(3)); x.refaire.hidden = x.etat !== 'echec'; x.li.classList.toggle('ratee', x.etat === 'echec'); }
    function poser(x) {
      const t = el('input', { type: 'text', maxlength: 200, placeholder: o.champ, autocomplete: 'off', autocapitalize: 'sentences' }); t.value = x.legende ||= ''; t.addEventListener('input', () => { x.legende = t.value; }); t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } }); t.addEventListener('change', () => { if (x.etat === 'pret') o.change?.(x); });
      x.barre = el('i'); x.refaire = bouton('lien', 'Réessayer', () => partir(x)); const outils = [];
      if (o.ordre) { x.avancer = bouton('outil-photo monter', '', () => { const k = l.indexOf(x); l.splice(k, 1); l.splice(k - 1, 0, x); ranger(); (x.avancer.disabled ? t : x.avancer).focus(); }, 'i-fleche'); x.avancer.title = 'Placer avant'; x.avancer.setAttribute('aria-label', 'Placer cette photo avant la précédente'); outils.push(x.avancer); }
      const oter = bouton('outil-photo', '', async () => { if (x.id && o.retirer && !await o.retirer(x)) return; const k = l.indexOf(x); if (k >= 0) l.splice(k, 1); mal.textContent = ''; ranger(); joindre.focus(); }, 'i-croix'); oter.title = 'Retirer'; oter.setAttribute('aria-label', `Retirer ${x.nom || 'cette photo'}`); outils.push(oter);
      const image = x.dessin || (x.genre === 'image' ? el('img', { src: `${o.base}/${x.id}${x.mini ? '/mini' : ''}`, alt: '' }) : pictogramme('i-fichier')), vignette = x.id && o.voir ? bouton('feuillet', '', () => o.voir(x)) : el('span', { class: 'feuillet' }); if (x.id && o.voir) { vignette.title = 'Afficher'; vignette.setAttribute('aria-label', `Afficher ${x.nom}`); }
      vignette.append(image, el('span', { class: 'avance' }, x.barre)); x.li = el('li', {}, vignette, el('div', { class: 'saisie' }, t, ...outils), el('div', { class: 'sous' }, ...(o.ordre ? [] : [el('span', { class: 'poids' }, `${x.nom}, ${poids(x.taille)}`)]), x.refaire)); l.push(x); dire(x); ranger();
    }
    function partir(x) {
      x.etat = 'envoi'; dire(x); mal.textContent = '';
      file = file.then(async () => { if (!l.includes(x)) return; const envoyee = x.legende; try { const r = await envoyerPiece(x, o.ordre ? '' : envoyee.trim(), (f) => dire(x, f), o.base); x.id = r.id; x.etat = 'pret'; if (!l.includes(x)) o.retirer?.(x, true); else if (x.legende !== envoyee) o.change?.(x); } catch (e) { x.etat = 'echec'; if (l.includes(x)) mal.textContent = e.message; } dire(x); });
    }
    async function ajouter(fichiers) {
      mal.textContent = ''; for (const f of fichiers) { if (l.length >= o.max) { mal.textContent = `${o.max} au plus.`; break; } try { const x = await o.lire(f); x.etat = 'attente'; poser(x); if (!o.tard) partir(x); } catch (e) { mal.textContent = e.clair || `« ${f.name} » n’est pas lisible.`; } }
    }
    choix.addEventListener('change', () => { const t = [...choix.files]; choix.value = ''; ajouter(t); });
    bloc.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); }); bloc.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { e.preventDefault(); ajouter([...e.dataTransfer.files]); } });
    return { bloc, l, mal, ajouter, vider(deja = []) { l.length = 0; mal.textContent = ''; ranger(); for (const x of deja) { x.etat = 'pret'; poser(x); } }, async tout() { for (const x of l) if (x.etat === 'attente') partir(x); await file; return l.every((x) => x.etat === 'pret'); }, occupe: () => l.some((x) => x.etat === 'envoi') };
  }
  // chaque photo part dès qu'elle est choisie, puis l'info est publiée d'un coup avec toutes ses photos
  const photosIf = depot({ nom: 'Photos', titre: true, ajouter: 'Ajouter des photos', icone: 'i-photo', champ: 'Légende', aide: 'Jusqu’à 10. Les légendes sont facultatives.', max: 10, accept: 'image/*', ordre: true, base: `${G}/infos/photos`, lire: (f) => preparerPhoto(f) }); $('if-depot').replaceWith(photosIf.bloc);
  $('if-texte').addEventListener('paste', (e) => { const l = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/')); if (l.length) { e.preventDefault(); photosIf.ajouter(l); } });

  // ---- fichiers d'une fiche : images et PDF, chacun avec sa description ; vus par leur propriétaire et par les gestionnaires, personne d'autre
  const clair = (t) => Object.assign(new Error(t), { clair: t }), LOURD_FICHE = 5 * 1048576;
  async function lireFichier(f) {
    if (/^image\/(?!svg)/.test(f.type)) { const x = await preparerPhoto(f, 2000); if (x.taille > LOURD_FICHE) throw clair(`« ${f.name} » est trop lourd : 5 Mo au plus.`); return x; }
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) throw clair(`« ${f.name} » n’est ni une image ni un PDF.`); if (!f.size) throw clair(`« ${f.name} » est vide.`); if (f.size > LOURD_FICHE) throw clair(`« ${f.name} » est trop lourd : 5 Mo au plus.`); return { genre: 'fichier', nom: f.name, corps: f, taille: f.size };
  }
  const adresseFichier = (x, plus = '') => `${G}/fichiers/${x.id}${plus}`;
  function voirFichier(x, qui) { if (x.genre === 'image') montrerSerie([{ src: adresseFichier(x), l: x.l, h: x.h, qui, legende: x.description ?? x.legende, alt: x.description || x.nom }], 0); else window.open(adresseFichier(x), '_blank', 'noopener'); }
  const DEPOT_FICHE = { nom: 'Mes fichiers', ajouter: 'Ajouter une image ou un PDF', icone: 'i-trombone', champ: 'Description', aide: '10 fichiers au plus, 5 Mo chacun. La description est facultative.', max: 10, accept: 'image/*,application/pdf', base: `${G}/fichiers`, lire: lireFichier };
  const ranges = (l) => l.map((x) => ({ ...x, legende: x.description }));
  let monDepot = null; const monDossier = () => (monDepot ||= depot({ ...DEPOT_FICHE, voir: (x) => voirFichier(x, 'Mes fichiers'), change: async (x) => { const r = await tenter(() => demander('PUT', adresseFichier(x), { description: x.legende })); if (r) annoncer('Description enregistrée.'); },
    retirer: async (x, sans) => { if (!sans && !await confirmer('Effacer ce fichier ?', `« ${x.nom} » est retiré de votre fiche.`, 'Effacer')) return false; return !!await tenter(() => demander('DELETE', adresseFichier(x))); } }));
  let deDossier = null;
  async function ouvrirDossier(c) {
    const mien = c.id === etat.moi, r = await tenter(() => demander('GET', `${G}/fiche/${c.id}/fichiers`)); if (!r) return; deDossier = c.id; $('do-nom').textContent = mien ? 'Mes fichiers' : `Fichiers de ${c.prenom} ${c.nom}`;
    $('do-aide').textContent = mien ? 'Seuls les gestionnaires et vous pouvez les voir.' : 'Réservés aux gestionnaires. Les autres membres ne savent pas qu’ils existent.';
    if (mien) { const d = monDossier(); d.vider(ranges(r.fichiers)); $('do-corps').replaceChildren(d.bloc); } else { const qui = `${c.prenom} ${c.nom}`; $('do-corps').replaceChildren(r.fichiers.length ? el('ul', { class: 'recus' }, ...r.fichiers.map((x) => {
      const voir = bouton('bouton', 'Afficher', () => voirFichier(x, qui), 'i-oeil'), v = el('span', { class: 'feuillet' }, x.genre === 'image' ? el('img', { src: adresseFichier(x, x.mini ? '/mini' : ''), alt: '', loading: 'lazy' }) : pictogramme('i-fichier')), t = el('a', { class: 'bouton', href: adresseFichier(x, '?telecharger'), download: x.nom }, pictogramme('i-telecharger'), 'Télécharger'); for (const [b, m] of [[voir, 'Afficher'], [t, 'Télécharger']]) b.setAttribute('aria-label', `${m} : ${x.description || x.nom}`);
      return el('li', {}, v, el('div', { class: 'quoi' }, el('b', {}, x.description || x.nom), el('span', { class: 'poids' }, x.description ? `${x.nom}, ${poids(x.taille)}` : poids(x.taille))), el('div', { class: 'actions' }, voir, t));
    })) : el('p', { class: 'vide' }, 'Aucun fichier.')); }
    if (!$('dossier').open) $('dossier').showModal();
  }
  $('mf-fichiers').addEventListener('click', () => ouvrirDossier(parFiche(etat.moi)));
  function editerInfo(i) {
    photosIf.vider((i?.photos || []).map((p) => ({ ...p, genre: 'image' })));
    infoEditee = i || null; $('if-form').reset(); montrerErreurs($('if-form')); $('if-titre').textContent = i ? 'Modifier l’info' : 'Publier une info importante'; $('if-valider').textContent = i ? 'Enregistrer' : 'Publier';
    if (i) { $('if-nom').value = i.titre; $('if-texte').value = i.texte; } $('info').showModal(); $('if-nom').focus();
  }
  async function supprimerInfo(i) {
    if (!await confirmer('Supprimer cette info ?', `« ${i.titre} » disparaît pour tout le groupe.`, 'Supprimer')) return;
    const e = await tenter(() => demander('DELETE', `${G}/infos/${i.id}`)); if (e) { afficher(e); annoncer('Info supprimée.'); }
  }
  envoi($('if-form'), async () => {
    const i = infoEditee, v = $('if-valider'), mot = v.textContent; if (photosIf.occupe()) v.textContent = 'Envoi des photos…'; const pretes = await photosIf.tout(); v.textContent = mot;
    if (!pretes) { photosIf.mal.textContent ||= 'Une photo n’est pas partie. Réessayez, ou retirez-la.'; photosIf.bloc.scrollIntoView({ block: 'nearest' }); return; }
    try { const e = await demander(i ? 'PUT' : 'POST', i ? `${G}/infos/${i.id}` : `${G}/infos`, { titre: $('if-nom').value, texte: $('if-texte').value, photos: photosIf.l.map((x) => ({ id: x.id, legende: x.legende || '' })) }); vuesIci = Math.max(vues(), ...e.infos.map((x) => x.modifie)); $('info').close(); afficher(e); annoncer(i ? 'Info enregistrée.' : 'Info publiée.'); }
    catch (e) { if (!perdu(e)) montrerErreurs($('if-form'), e); }
  });
  $('info-ajouter').addEventListener('click', () => enGestion(() => editerInfo())); $('al-lire').addEventListener('click', () => montrerOnglet('infos', true));

  // ---- lives : ici, seulement l'annonce ; tout le reste (live.js, live.css) se charge quand on en ouvre un -------------
  let salleLive = null, progr = null, feuilleLive = null, liveTic = 0;
  const chargerFeuille = () => (feuilleLive ||= new Promise((ok, non) => { const f = el('link', { rel: 'stylesheet', href: `/live.css${VERSION}` }); f.onload = ok; f.onerror = () => { feuilleLive = null; f.remove(); non(new Error('style')); }; document.head.append(f); }));
  const charger = async (quoi) => {
    const [m] = await Promise.all([import(`/${quoi}.js${VERSION}`), chargerFeuille()]);
    return m.default({ el, bouton, pictogramme, demander, tenter, annoncer, confirmer, pastille, parFiche, etat: () => etat, G, enGestion, envoi, montrerErreurs, heure, jourLong, corpsDe, recevoirLives, recevoirEvenements, recevoirSondages, avecLive, faireSilence, montrerPiece, preparerPhoto, envoyerPiece, poids, version: VERSION });
  };
  async function avecProgramme(faire) { try { faire(await (progr ||= charger('programme'))); } catch (e) { progr = null; annoncer('Le programme ne s’ouvre pas. Vérifiez votre connexion, puis réessayez.'); } }
  async function avecLive(faire) { try { faire(await (salleLive ||= charger('live'))); } catch (e) { salleLive = null; annoncer('Le live ne s’ouvre pas. Vérifiez votre connexion, puis réessayez.'); } }
  function recevoirLives(l) { if (!etat.acces) return; etat.lives = l; dessinerLives(); salleLive?.then((m) => m.rafraichir()).catch(() => {}); progr?.then((m) => m.rafraichir()).catch(() => {}); }
  function recevoirEvenements(l) { if (!etat.acces) return; etat.evenements = l; dessinerLives(); progr?.then((m) => m.rafraichir()).catch(() => {}); }
  // sondages : tout le monde est prévenu, puis chacun répond ou ignore ; le compte du menu ne garde que ce qui attend une réponse
  let sonde = null; async function avecSondages(faire) { try { faire(await (sonde ||= charger('sondages'))); } catch (e) { sonde = null; annoncer('Les sondages ne s’ouvrent pas. Vérifiez votre connexion, puis réessayez.'); } }
  const CLE_SOND = `annuaire-sondages-${slug}`; let sondVu = new Set(); try { sondVu = new Set(JSON.parse(localStorage.getItem(CLE_SOND)) || []); } catch (e) { /* stockage refusé */ }
  const aRepondre = () => (etat.moi ? (etat.sondages || []).filter((x) => x.etat === 'ouvert' && !x.repondu && !x.ignore) : []), aAutoriser = () => (etat.admin || etat.nomme ? (etat.sondages || []).filter((x) => x.etat === 'demande') : []), resultatsNeufs = () => (etat.sondages || []).filter((x) => x.etat === 'clos' && (x.repondu || x.mien) && x.clos > Date.now() - 3 * 864e5 && !sondVu.has(x.id));
  function recevoirSondages(l) {
    if (!etat.acces) return; const avant = etat.sondages && new Set(etat.sondages.filter((x) => x.etat === 'ouvert').map((x) => x.id)); etat.sondages = l; const neuf = avant && l.find((x) => x.etat === 'ouvert' && !avant.has(x.id) && !x.mien); if (neuf) annoncer(`${neuf.genre === 'vote' ? 'Nouveau vote' : 'Nouveau sondage'} : ${neuf.question}`);
    dessinerSondages(); dessinerLives(); compterNouveaux(); sonde?.then((m) => m.rafraichir()).catch(() => {});
  }
  function dessinerSondages() { const n = aRepondre().length + aAutoriser().filter((x) => !x.mien).length; $('sondages-etat').hidden = !n; $('sondages-etat').replaceChildren(...(n ? [n > 9 ? '9+' : String(n), el('span', { class: 'cache' }, ' à traiter')] : [])); }
  function ouvrirSondages(id) { avecSondages((m) => { m.ouvrir(id); sondVu = new Set((etat.sondages || []).filter((x) => x.etat === 'clos').map((x) => x.id)); try { localStorage.setItem(CLE_SOND, JSON.stringify([...sondVu])); } catch (e) { /* stockage refusé */ } dessinerLives(); }); }
  $('ouvrir-sondages').addEventListener('click', () => ouvrirSondages());
  /** Une seule annonce à la fois : le direct, puis une demande à autoriser, un sondage qui attend une réponse, un résultat, enfin ce qui vient dans les 24 heures. */
  const CLE_PROG = `annuaire-programme-${slug}`; let progVu = new Set(); try { progVu = new Set(JSON.parse(localStorage.getItem(CLE_PROG)) || []); } catch (e) { /* stockage refusé */ }
  function dessinerLives() {
    const l = etat.lives || [], n = Date.now(), direct = l.find((x) => x.etat === 'direct'), demande = etat.admin || etat.nomme ? l.find((x) => x.etat === 'demande') : null, fin = (x) => x.fin || x.debut + (x.journee ? 432e5 : 36e5);
    const avenir = [...l.filter((x) => x.etat === 'prevu' && x.prevu && x.prevu > n - 36e5).map((x) => ({ x, t: x.prevu, cle: `l${x.id}.${x.prevu}` })), ...(etat.evenements || []).filter((x) => fin(x) > n).map((x) => ({ x, t: x.debut, cle: `e${x.id}.${x.debut}`, ev: true }))].sort((a, b) => a.t - b.t);
    const suivant = avenir.find((a) => a.t - n < 864e5 && (!progVu.has(a.cle) || (!a.x.journee && a.t - n < 36e5 && a.t > n - 9e5))), dSond = !direct && !demande ? aAutoriser().find((y) => !y.mien) || aRepondre()[0] || resultatsNeufs()[0] : null, x = direct || demande || dSond || suivant?.x, ev = !direct && !demande && !dSond && suivant?.ev, mien = x && !ev && x.fiche === etat.moi, bientot = mien && x.prevu - n < 9e5;
    clearTimeout(liveTic); if (avenir.length) liveTic = setTimeout(dessinerLives, 30000); $('live-etat').hidden = !direct; $('live-etat').textContent = direct ? 'En direct' : ''; $('alerte-live').hidden = !x; $('alerte-live').classList.toggle('direct', !!direct);
    $('programme-etat').hidden = !avenir.length; $('programme-etat').replaceChildren(...(avenir.length ? [avenir.length > 9 ? '9+' : String(avenir.length), el('span', { class: 'cache' }, ' à venir')] : [])); $('ll-ignorer').hidden = !(dSond?.etat === 'ouvert'); if (!x) { ajuster(); return; }
    if (dSond) {
      const vote = x.genre === 'vote'; $('ll-quoi').textContent = x.etat === 'demande' ? `${x.qui} demande un ${vote ? 'vote' : 'sondage'}` : x.etat === 'clos' ? (vote ? 'Résultat du vote' : 'Résultat du sondage') : vote ? 'Vote' : 'Sondage'; $('ll-titre').textContent = x.question; $('ll-agir').textContent = x.etat !== 'ouvert' ? 'Voir' : vote ? 'Voter' : 'Répondre'; $('ll-agir').onclick = () => ouvrirSondages(x.id);
      $('ll-ignorer').onclick = async () => { const r = await tenter(() => demander('PUT', `${G}/sondages/${x.id}/reponse`, { ignorer: true })); if (r) { recevoirSondages(r.sondages); annoncer('Ignoré. Il reste dans « Sondages » si vous changez d’avis.'); } }; ajuster(); return;
    }
    const t = suivant?.t, jour = t && (jourDe(t) === jourDe(n) || t < n ? 'Aujourd’hui' : 'Demain'), heureDite = t ? `${jour} à ${heure.format(t)}` : ''; $('ll-quoi').textContent = direct ? 'En direct' : demande ? `${x.qui} demande un live` : ev ? (x.journee ? jour : t <= n ? 'En ce moment' : heureDite) : t <= n && mien ? 'C’est l’heure de votre live' : `Live ${heureDite.replace(/^A/, 'a').replace(/^D/, 'd')}`; $('ll-titre').textContent = x.titre;
    $('ll-agir').textContent = direct ? (mien ? 'Reprendre' : 'Regarder') : demande ? 'Répondre' : bientot ? 'Commencer' : 'Voir'; $('ll-agir').onclick = () => (direct ? avecLive((m) => m.regarder(x)) : demande ? avecLive((m) => m.ouvrir()) : bientot ? avecLive((m) => m.coulisses(x)) : ouvrirProgramme()); ajuster();
  }
  function ouvrirProgramme() { avecProgramme((m) => { m.ouvrir(); progVu = new Set([...(etat.lives || []).filter((x) => x.prevu).map((x) => `l${x.id}.${x.prevu}`), ...(etat.evenements || []).map((x) => `e${x.id}.${x.debut}`)]); try { localStorage.setItem(CLE_PROG, JSON.stringify([...progVu])); } catch (e) { /* stockage refusé */ } dessinerLives(); }); }
  $('ouvrir-programme').addEventListener('click', ouvrirProgramme);
  $('ouvrir-live').addEventListener('click', () => avecLive((m) => m.ouvrir()));

  // ---- discussion du groupe -------------------------------------------------------------------
  const fil = { messages: [], reste: false, direct: null, essai: 0, ouverte: false, charge: false, attente: [], ecrivent: new Map(), bas: true, vus: new Map(), presents: new Set(), moi: null }, CLE_LU = `annuaire-lu-${slug}`;
  let luIci = 0; const lu = () => { try { return Math.max(luIci, Number(localStorage.getItem(CLE_LU)) || 0); } catch (e) { return luIci; } };
  const mouvement = () => (matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth');
  const auPremier = (o) => { let f; return { format: (d) => (f ||= new Intl.DateTimeFormat('fr', o)).format(d) }; };      // préparés au premier message seulement : 30 ms de moins au démarrage, 100 sur un téléphone lent
  const heure = auPremier({ hour: '2-digit', minute: '2-digit' }), jourLong = auPremier({ weekday: 'long', day: 'numeric', month: 'long' });
  const jourDe = (t) => new Date(t).toDateString();
  function nomJour(t) { const j = jourDe(t); return j === jourDe(Date.now()) ? 'Aujourd’hui' : j === jourDe(Date.now() - 864e5) ? 'Hier' : jourLong.format(t).replace(/^./, (x) => x.toUpperCase()); }
  /** Texte d'un message : seules les adresses https deviennent des liens. Jamais de HTML. */
  function corpsDe(t) {
    return t.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/).map((x, i) => (i % 2 ? el('a', { href: x, target: '_blank', rel: 'noopener noreferrer nofollow' }, x) : x));
  }
  function bulle(m, avant) {
    const mien = m.id < 0 || (!!m.fiche && m.fiche === etat.moi), suite = avant && jourDe(avant.date) === jourDe(m.date) && avant.fiche === m.fiche && avant.nom === m.nom && m.date - avant.date < 3e5, nom = `${m.nom} ${m.prenom}`.trim();
    const p = pastille(mien ? null : m.fiche ? parFiche(m.fiche) || { ...m, id: m.fiche } : null, m.fiche); if (!mien && !m.fiche) p.textContent = m.nom[0]; if (fil.presents.has(m.fiche)) { p.classList.add('la'); p.title = 'En ligne'; }
    const pied = m.id < 0 ? el('div', { class: 'quand' }, 'Envoi…') : el('div', { class: 'quand', 'aria-live': 'off' }, el('time', { datetime: new Date(m.date).toISOString(), title: `${nomJour(m.date)} à ${heure.format(m.date)}` }, heure.format(m.date)));
    if (m.modifie) pied.append(el('span', { class: 'modifie' }, 'modifié'));
    if (m.id > 0 && (mien || (m.site && etat.site))) { const b = bouton('plus', '', () => menuMessage(b, m), 'i-plus-points'); b.title = 'Modifier ou effacer'; b.setAttribute('aria-label', `Modifier ou effacer votre message de ${heure.format(m.date)}`); b.setAttribute('aria-expanded', 'false'); pied.append(b); }
    if (m.id > 0) { pied.children[0].after(marqueVu(m)); pied.append(marqueReactions(m)); if (etat.moi) pied.append(boutonReagir(m)); const plus = pied.querySelector('.plus'); if (plus) pied.append(plus); }
    const li = el('li', { class: `${mien ? 'mien' : ''}${suite ? ' suite' : ''}`.trim() || false, 'data-id': m.id }, ...(mien ? [] : [p]),
      el('div', { class: `message${m.piece ? ` avec-${m.piece.genre}` : ''}` }, el('b', { class: mien || suite ? 'cache' : 'qui' }, mien ? 'Vous' : nom), ...(m.piece ? [montrerPiece(m, mien ? 'vous' : nom)] : []), ...(m.texte ? [el('p', {}, ...corpsDe(m.texte))] : []), pied));
    return avant && jourDe(avant.date) === jourDe(m.date) ? [li] : [el('li', { class: 'jour' }, nomJour(m.date)), li];
  }
  // ---- photos, vocaux et fichiers dans la discussion
  const POIDS = 15 * 1048576, minutes = (ms) => { const n = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const poids = (n) => (n < 1000 ? `${n} octets` : n < 1e6 ? `${Math.round(n / 1000)} Ko` : `${(n / 1e6).toFixed(1).replace('.', ',')} Mo`), adressePiece = (x, plus = '') => `${x.base || `${G}/pieces`}/${x.id}${plus}`;
  function montrerPiece(m, qui) {
    const x = m.piece, avance = m.id < 0 ? el('span', { class: 'avance' }, el('i')) : null;
    if (x.genre === 'image') {
      const l = x.l || 4, h = x.h || 3, cadre = m.id < 0 ? el('span', { class: 'photo' }, x.dessin, avance) : bouton('photo', '', () => agrandir(m, qui)); cadre.style.setProperty('--l', l); cadre.style.setProperty('--h', h);
      if (m.id > 0) { cadre.setAttribute('aria-label', `Agrandir la photo de ${qui}`); cadre.append(el('img', { src: adressePiece(x, x.mini ? '/mini' : ''), width: l, height: h, alt: '', loading: 'lazy', decoding: 'async' })); } return cadre;
    }
    if (x.genre === 'video') {
      const cadre = el('div', { class: 'video' }); cadre.style.setProperty('--l', x.l || 16); cadre.style.setProperty('--h', x.h || 9); if (m.id < 0) { cadre.append(x.dessin || pictogramme('i-video'), avance); return cadre; }
      if (lecteurs.has(x.id)) return lecteurs.get(x.id); const v = el('video', { controls: true, preload: 'none', playsinline: true, src: adressePiece(x), width: x.l || 16, height: x.h || 9, 'aria-label': `Vidéo de ${qui}, ${minutes(x.duree || 0)}` }); if (x.mini) v.poster = adressePiece(x, '/mini');
      const t = el('span', { class: 'duree', 'aria-hidden': 'true' }, `${minutes(x.duree || 0)}, ${poids(x.taille)}`); v.addEventListener('play', () => { t.remove(); faireSilence(v); }); v.addEventListener('error', () => { if (!v.getAttribute('src')) return; t.remove(); cadre.querySelector('.illisible')?.remove(); cadre.append(el('p', { class: 'illisible' }, 'Lecture impossible ici.', el('a', { href: adressePiece(x, '?telecharger') }, 'Télécharger'))); }); cadre.append(v, t); lecteurs.set(x.id, cadre); return cadre;
    }
    if (x.genre === 'voix') { if (m.id < 0) return el('div', { class: 'son' }, el('span', { class: 'jouer' }, pictogramme('i-micro')), onde(x.onde), el('span', { class: 'temps' }, minutes(x.duree)), avance); if (!lecteurs.has(x.id)) lecteurs.set(x.id, lecteur(m, qui)); return lecteurs.get(x.id); }
    const dedans = [pictogramme('i-fichier'), el('span', {}, el('b', {}, x.nom), el('span', { class: 'poids' }, poids(x.taille)))];
    return m.id < 0 ? el('span', { class: 'fichier' }, ...dedans, avance) : el('a', { class: 'fichier', href: adressePiece(x), download: x.nom, title: 'Télécharger' }, ...dedans, pictogramme('i-telecharger'));
  }
  // une photo en grand, ou toute une série : flèches, clavier ou glissement du doigt
  const vi = { l: [], k: 0, x: null };
  function montrerVue(k) {
    if (k < 0 || k >= vi.l.length) return; vi.k = k; const x = vi.l[k], i = $('vi-image'), n = vi.l.length, legende = [n > 1 ? `${k + 1} sur ${n}` : '', x.legende || ''].filter(Boolean).join(' : ');
    i.src = x.src; i.alt = x.alt; if (x.l) { i.width = x.l; i.height = x.h; } $('vi-qui').textContent = x.qui; $('vi-telecharger').href = `${x.src}?telecharger`; $('vi-bas').textContent = legende; $('vi-bas').hidden = !legende;
    $('vi-avant').hidden = $('vi-apres').hidden = n < 2; $('vi-avant').disabled = !k; $('vi-apres').disabled = k === n - 1; if (k < n - 1) new Image().src = vi.l[k + 1].src;
  }
  function montrerSerie(l, k) { vi.l = l; montrerVue(k); $('visionneuse').showModal(); }
  function agrandir(m, qui) { const x = m.piece; montrerSerie([{ src: adressePiece(x), l: x.l, h: x.h, alt: m.texte || `Photo de ${qui}`, qui: `${qui === 'vous' ? 'Vous' : qui}, ${nomJour(m.date).toLowerCase()} à ${heure.format(m.date)}` }], 0); }
  $('visionneuse').addEventListener('click', (e) => { if (e.target === e.currentTarget || e.target.classList.contains('vi-scene')) e.currentTarget.close(); }); $('visionneuse').addEventListener('close', () => $('vi-image').removeAttribute('src'));
  $('vi-avant').addEventListener('click', () => montrerVue(vi.k - 1)); $('vi-apres').addEventListener('click', () => montrerVue(vi.k + 1)); $('visionneuse').addEventListener('keydown', (e) => { const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (n) { e.preventDefault(); montrerVue(vi.k + n); } });
  $('vi-image').addEventListener('touchstart', (e) => { vi.x = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true }); $('vi-image').addEventListener('touchend', (e) => { const d = vi.x === null ? 0 : e.changedTouches[0].clientX - vi.x; vi.x = null; if (Math.abs(d) > 50 && !(visualViewport?.scale > 1.05)) montrerVue(vi.k + (d < 0 ? 1 : -1)); }, { passive: true });
  function voirVideo(m, qui) {                  // la visionneuse accueille aussi une vidéo, le temps de la regarder
    const x = m.piece, v = el('video', { controls: true, playsinline: true, autoplay: true, src: adressePiece(x), width: x.l || 16, height: x.h || 9, 'aria-label': `Vidéo de ${qui}` }); if (x.mini) v.poster = adressePiece(x, '/mini'); v.addEventListener('error', () => { if (v.getAttribute('src')) annoncer('Lecture impossible ici. Utilisez Télécharger.'); }); faireSilence(); vi.l = []; vi.k = 0; $('vi-image').hidden = $('vi-avant').hidden = $('vi-apres').hidden = $('vi-bas').hidden = true; $('vi-image').after(v);
    $('vi-qui').textContent = `${qui.replace(/^./, (c) => c.toUpperCase())}, ${nomJour(m.date).toLowerCase()} à ${heure.format(m.date)}`; $('vi-telecharger').href = adressePiece(x, '?telecharger'); $('visionneuse').showModal(); $('visionneuse').addEventListener('close', () => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); $('vi-image').hidden = false; }, { once: true });
  }
  // onglet « Fichiers » : tout ce qui a été envoyé, à télécharger
  const envoyees = { l: [], reste: false, genre: '', combien: {}, auteurs: [], tour: 0 };
  const FILTRES = [['', 'Tout'], ['fichier', 'Documents'], ['image', 'Photos'], ['video', 'Vidéos'], ['voix', 'Vocaux']];
  function lignePiece(m) {
    const x = m.piece, qui = m.fiche === etat.moi && etat.moi ? 'vous' : `${m.prenom.split(' ')[0]} ${m.nom}`.trim(), nom = x.genre === 'voix' ? `Message vocal, ${minutes(x.duree)}` : x.nom; let devant;
    if (x.genre === 'image') { devant = bouton('vignette', '', () => agrandir(m, qui)); devant.setAttribute('aria-label', `Voir ${x.nom}`); devant.append(el('img', { src: adressePiece(x, x.mini ? '/mini' : ''), alt: '', width: 48, height: 48, loading: 'lazy', decoding: 'async' })); } else if (x.genre === 'video') { devant = bouton('vignette', '', () => voirVideo(m, qui)); devant.setAttribute('aria-label', `Voir ${x.nom}`); devant.title = 'Voir'; devant.append(x.mini ? el('img', { src: adressePiece(x, '/mini'), alt: '', width: 48, height: 48, loading: 'lazy', decoding: 'async' }) : pictogramme('i-video')); } else devant = el('span', { class: 'vignette' }, pictogramme(x.genre === 'voix' ? 'i-micro' : 'i-fichier'));
    return el('li', {}, devant, el('div', { class: 'quoi' }, el('b', {}, nom), el('span', {}, `${poids(x.taille)}, par ${qui}, ${nomJour(m.date).toLowerCase()} à ${heure.format(m.date)}`)), el('a', { class: 'bouton', href: adressePiece(x, '?telecharger'), download: x.nom, title: 'Télécharger', 'aria-label': `Télécharger ${nom}` }, pictogramme('i-telecharger'), el('span', {}, 'Télécharger')));
  }
  const filtrees = () => !!(envoyees.genre || $('pi-de').value || $('pi-cherche').value.trim());
  function dessinerPieces() {
    const n = Object.values(envoyees.combien).reduce((x, y) => x + y, 0), choisi = $('pi-de').value, vide = !envoyees.l.length; $('tri').hidden = !n && !filtrees();
    $('filtres').replaceChildren(...FILTRES.map(([g, t]) => { const b = bouton('filtre', `${t} `, () => { envoyees.genre = g; chargerPieces(true).then(() => $('filtres').querySelector('[aria-pressed=true]')?.focus()); }); b.append(el('span', {}, g ? envoyees.combien[g] || 0 : n)); b.setAttribute('aria-pressed', String(g === envoyees.genre)); return b; }));
    $('pi-de').replaceChildren(el('option', { value: '' }, 'Tous'), ...envoyees.auteurs.map((x) => el('option', { value: x.id }, x.id === etat.moi ? 'Moi' : `${x.prenom} ${x.nom}`))); $('pi-de').value = envoyees.auteurs.some((x) => String(x.id) === choisi) ? choisi : '';
    $('pieces').replaceChildren(...envoyees.l.map(lignePiece)); $('pieces').hidden = vide; $('pi-suite').hidden = !envoyees.reste; $('pi-vide').hidden = !vide; $('pi-tout').hidden = !(vide && filtrees()); $('pi-vide').textContent = filtrees() ? 'Aucun fichier ne correspond.' : 'Aucun fichier pour l’instant. Envoyez une photo ou un document depuis la discussion.';
  }
  async function chargerPieces(debut) {
    const p = new URLSearchParams(), q = $('pi-cherche').value.trim(), tour = ++envoyees.tour; if (envoyees.genre) p.set('genre', envoyees.genre); if (q) p.set('q', q); if ($('pi-de').value) p.set('de', $('pi-de').value); if (!debut && envoyees.l.length) p.set('avant', envoyees.l.at(-1).id);
    const r = await tenter(() => demander('GET', `${G}/pieces?${p}`)); if (!r || tour !== envoyees.tour) return;      // seule la dernière demande compte
    envoyees.l = debut ? r.pieces : [...envoyees.l, ...r.pieces]; envoyees.reste = r.reste; envoyees.combien = r.combien; envoyees.auteurs = r.auteurs; dessinerPieces();
  }
  let piTic = 0; $('pi-cherche').addEventListener('input', () => { clearTimeout(piTic); piTic = setTimeout(() => chargerPieces(true), 220); }); $('pi-de').addEventListener('change', () => chargerPieces(true));
  $('pi-tout').addEventListener('click', () => { envoyees.genre = ''; $('pi-cherche').value = ''; $('pi-de').value = ''; chargerPieces(true).then(() => $('pi-cherche').focus()); });
  $('pi-suite').addEventListener('click', () => chargerPieces(false));
  let piecesTic = 0; const piecesAJour = () => { if (onglet === 'fichiers') { clearTimeout(piecesTic); piecesTic = setTimeout(() => chargerPieces(true), 400); } };
  // un seul son à la fois ; le lecteur garde sa place quand la discussion est redessinée
  const lecteurs = new Map(); let audio = null, joue = null;
  function onde(v) { const n = (v || '3'.repeat(32)).split('').map(Number), s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', `0 0 ${n.length * 4} 24`); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'onde'); p.setAttribute('d', n.map((x, i) => `M${i * 4 + 2} ${11 - x}v${2 + x * 2}`).join('')); s.append(p); return s; }
  function lecteur(m, qui) {
    const x = m.piece, b = bouton('jouer', '', () => ecouter(l)), c = el('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position dans le message vocal' }), t = el('span', { class: 'temps' }, minutes(x.duree)), fait = onde(x.onde); fait.classList.add('fait');
    const l = { x, qui, b, c, t, boite: el('div', { class: 'son' }, b, el('span', { class: 'piste' }, onde(x.onde), fait, c), t), ou: 0 }; etatLecteur(l, false);
    c.addEventListener('input', () => { l.ou = c.value / 1000 * x.duree; placer(l); if (joue === l && audio.readyState) audio.currentTime = l.ou / 1000; }); return l.boite;
  }
  function etatLecteur(l, oui) { l.b.replaceChildren(pictogramme(oui ? 'i-pause' : 'i-jouer')); l.b.setAttribute('aria-label', oui ? 'Mettre en pause' : `Écouter le message vocal de ${l.qui}, ${minutes(l.x.duree)}`); l.boite.classList.toggle('joue', oui); }
  function placer(l) { const f = Math.min(1, l.ou / (l.x.duree || 1)); l.c.value = Math.round(f * 1000); l.c.setAttribute('aria-valuetext', `${minutes(l.ou)} sur ${minutes(l.x.duree)}`); l.boite.style.setProperty('--fait', `${(f * 100).toFixed(1)}%`); l.t.textContent = minutes(l.ou ? l.ou : l.x.duree); }
  function ecouter(l) {
    if (!audio) {
      audio = new Audio(); audio.preload = 'auto'; let image = 0; const suivre = () => { if (!joue || audio.paused) return; joue.ou = audio.currentTime * 1000; placer(joue); image = requestAnimationFrame(suivre); };
      audio.addEventListener('playing', () => { cancelAnimationFrame(image); etatLecteur(joue, true); suivre(); }); audio.addEventListener('pause', () => { if (joue) etatLecteur(joue, false); });
      audio.addEventListener('ended', () => { if (joue) { joue.ou = 0; placer(joue); etatLecteur(joue, false); } }); audio.addEventListener('error', () => { if (!joue || !audio.src) return; etatLecteur(joue, false); joue = null; annoncer('Ce message vocal ne peut pas être lu sur cet appareil.'); });
    }
    if (joue === l && !audio.paused) { audio.pause(); return; }
    if (joue !== l) { if (joue) etatLecteur(joue, false); joue = l; audio.src = adressePiece(l.x); }
    const ou = l.ou / 1000; if (Math.abs(audio.currentTime - ou) > .3) { if (audio.readyState) audio.currentTime = ou; else audio.addEventListener('loadedmetadata', () => { audio.currentTime = ou; }, { once: true }); }
    audio.play().catch(() => {});
  }

  /** Point vert des membres en ligne, dans la liste et dans la discussion. */
  function marquerPresents() {
    for (const p of document.querySelectorAll('.pastille[data-fiche]')) { const oui = fil.presents.has(Number(p.dataset.fiche)); if (p.classList.contains('la') === oui) continue; p.classList.toggle('la', oui); if (oui) p.title = 'En ligne'; else p.removeAttribute('title'); }
    for (const e of document.querySelectorAll('.en-ligne[data-de]')) e.hidden = !fil.presents.has(Number(e.dataset.de));
    const c = etat.contacts || [], g = c.filter((x) => x.gestionnaire).length;      // petit tableau de bord
    $('bo-membres').textContent = c.length; $('bo-membres-nom').textContent = c.length > 1 ? 'Membres' : 'Membre'; $('bo-ligne').textContent = c.filter((x) => fil.presents.has(x.id)).length; $('bo-gere').hidden = !g; $('bo-gerants').textContent = g; $('bo-gerants-nom').textContent = g > 1 ? 'Gestionnaires' : 'Gestionnaire';
  }
  // « vu » : l'œil et le nombre de personnes ; au survol, au clavier ou au toucher, leurs noms
  const vuPar = (m) => [...fil.vus.values()].filter((v) => v.message >= m.id && v.fiche !== m.fiche && v.fiche !== etat.moi);
  function marqueVu(m) {
    const b = el('button', { class: 'vu', type: 'button', 'aria-describedby': 'vu-bulle' }, pictogramme('i-oeil'), el('span')); poserVu(b, m);
    ecouterBulle(b, m); return b;
  }
  function ecouterBulle(b, m) {
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') montrerVu(b, m); }); b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') cacherVu(160); });
    b.addEventListener('focus', () => { if (b.matches(':focus-visible')) montrerVu(b, m); }); b.addEventListener('blur', () => cacherVu(0)); b.addEventListener('click', () => montrerVu(b, m));
  }
  function poserVu(b, m) { const n = vuPar(m).length; if (b.hidden === !n && b.lastChild.textContent === String(n)) return; b.hidden = !n; b.lastChild.textContent = n; b.setAttribute('aria-label', `Vu par ${n} ${n > 1 ? 'personnes' : 'personne'}`); }
  let vuOuvert = null, vuFin = 0;
  /** Place une petite fenêtre au-dessus d'un bouton (ou dessous s'il n'y a pas la place), toujours entière à l'écran. */
  function placerPres(t, b) { const r = b.getBoundingClientRect(), c = t.getBoundingClientRect(), haut = r.top - c.height - 6; t.style.left = `${Math.round(Math.max(10, Math.min(innerWidth - c.width - 10, r.left + r.width / 2 - c.width / 2)))}px`; t.style.top = `${Math.round(haut > 8 ? haut : r.bottom + 6)}px`; }
  /** Le fil bouge (défilement, clavier du téléphone) : la petite fenêtre suit son bouton, et se ferme s'il sort de l'écran. */
  function suivreAncres() { const z = $('fil-zone').getBoundingClientRect(); for (const [o, t, fermer] of [[vuOuvert?.[0], 'vu-bulle', () => cacherVu(0)], [choisi?.b, 'menu-message', fermerMenuMessage], [reagit?.b, 'choix-reaction', fermerReactions]]) { if (!o) continue; const r = o.getBoundingClientRect(); if (o.isConnected && r.bottom > z.top + 8 && r.top < z.bottom - 8) placerPres($(t), o); else fermer(); } }
  window.addEventListener('resize', suivreAncres);
  // ses propres messages : modifier ou effacer
  let choisi = null, enReprise = null;
  function menuMessage(b, m) { if (choisi) { const meme = choisi.m.id === m.id; fermerMenuMessage(); if (meme) return; } choisi = { b, m }; b.setAttribute('aria-expanded', 'true'); $('me-modifier').lastChild.textContent = m.piece && !m.texte ? 'Ajouter un texte' : 'Modifier'; $('menu-message').hidden = false; placerPres($('menu-message'), b); $('me-modifier').focus({ preventScroll: true }); }
  function fermerMenuMessage(rendre) { if (!choisi) return; $('menu-message').hidden = true; choisi.b.setAttribute('aria-expanded', 'false'); if (rendre && choisi.b.isConnected) choisi.b.focus(); choisi = null; }
  $('me-effacer').addEventListener('click', () => { const { m } = choisi; fermerMenuMessage(true); effacer(m); }); $('me-modifier').addEventListener('click', () => { const { m } = choisi; fermerMenuMessage(); reprendreMessage(m); });
  document.addEventListener('pointerdown', (e) => { if (choisi && !e.target.closest?.('#menu-message,.plus')) fermerMenuMessage(); }); document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && choisi) { fermerMenuMessage(true); e.stopPropagation(); } }, true);
  function reprendreMessage(m) { enReprise = { id: m.id, avant: enReprise ? enReprise.avant : $('ec-texte').value }; $('re-extrait').textContent = m.texte || m.piece?.nom || ''; $('reprise').hidden = false; $('ecrire').classList.add('reprend'); $('ec-envoyer').lastChild.textContent = 'Enregistrer'; const t = $('ec-texte'); t.value = m.texte; pret(); t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  function finirReprise(texte) { if (!enReprise) return; $('ec-texte').value = texte ?? enReprise.avant; enReprise = null; $('reprise').hidden = true; $('ecrire').classList.remove('reprend'); $('ec-envoyer').lastChild.textContent = 'Envoyer'; $('ec-erreur').textContent = ''; pret(); $('ec-texte').focus(); }
  function changerMessage(n) { const i = fil.messages.findIndex((x) => x.id === n.id); if (i < 0) return; fil.messages[i] = n; const z = $('fil-zone'), y = z.scrollTop; dessiner(); z.scrollTop = y; if (fil.bas) descendre(); }
  async function enregistrerReprise() {
    const { id } = enReprise, texte = $('ec-texte').value.trim(), b = $('ec-envoyer'); b.disabled = true;
    try { const n = await demander('PUT', `${G}/messages/${id}`, { texte }); changerMessage(n); finirReprise(); annoncer('Message modifié.'); } catch (e) { if (!perdu(e)) $('ec-erreur').textContent = e.message; } finally { b.disabled = false; }
  }
  // réactions : dessins du site, une par personne ; la petite pastille dit combien, la bulle dit qui
  const REACTIONS = [['flamme', 'Au top'], ['coeur', 'J’adore'], ['pouce', 'D’accord'], ['rire', 'Drôle'], ['etonne', 'Étonnant'], ['bravo', 'Bravo']], NOMS_R = new Map(REACTIONS);
  const dessinR = (g) => { const i = pictogramme(`r-${g}`); i.setAttribute('class', `r r-${g}`); return i; }, laMienne = (m) => (m.reactions || []).find((r) => r.fiche === etat.moi)?.genre;
  function marqueReactions(m) {
    const b = el('button', { class: 'reac', type: 'button', 'aria-describedby': 'vu-bulle' }); poserReactions(b, m); ecouterBulle(b, m); return b;
  }
  function poserReactions(b, m) {
    const l = m.reactions || [], parGenre = REACTIONS.map(([g]) => [g, l.filter((r) => r.genre === g).length]).filter(([, n]) => n).sort((x, y) => y[1] - x[1]); b.hidden = !l.length; b.classList.toggle('mienne', !!laMienne(m));
    b.replaceChildren(...parGenre.slice(0, 3).map(([g]) => dessinR(g)), el('span', {}, String(l.length))); b.setAttribute('aria-label', `${l.length} ${l.length > 1 ? 'réactions' : 'réaction'} : ${parGenre.map(([g, n]) => `${NOMS_R.get(g)} ${n}`).join(', ')}`);
  }
  let reagit = null;
  function boutonReagir(m) { const b = bouton('reagir', '', () => ouvrirReactions(b, m), 'i-reagir'); b.title = 'Réagir'; b.setAttribute('aria-label', `Réagir au message de ${m.fiche === etat.moi ? 'vous' : `${m.prenom} ${m.nom}`.trim()}, ${heure.format(m.date)}`); b.setAttribute('aria-expanded', 'false'); return b; }
  function ouvrirReactions(b, m) {
    if (reagit) { const meme = reagit.b === b; fermerReactions(); if (meme) return; } fermerMenuMessage(); cacherVu(0); reagit = { b, m }; b.setAttribute('aria-expanded', 'true'); const t = $('choix-reaction'), a = laMienne(m);
    t.replaceChildren(...REACTIONS.map(([g, nom]) => { const c = bouton('', '', () => envoyerReaction(m, a === g ? '' : g)); c.append(dessinR(g)); c.title = a === g ? `${nom} (retirer)` : nom; c.setAttribute('aria-label', nom); c.setAttribute('aria-pressed', String(a === g)); return c; })); t.hidden = false; placerPres(t, b); (t.querySelector('[aria-pressed=true]') || t.firstChild).focus({ preventScroll: true });
  }
  function fermerReactions(rendre) { if (!reagit) return; const { b } = reagit; reagit = null; $('choix-reaction').hidden = true; b.setAttribute('aria-expanded', 'false'); if (rendre && b.isConnected) b.focus({ preventScroll: true }); }
  async function envoyerReaction(m, genre) { fermerReactions(true); const r = await tenter(() => demander('PUT', `${G}/messages/${m.id}/reaction`, { genre })); if (r) recevoirReactions(r); }
  function recevoirReactions({ id, reactions }) {
    const m = fil.messages.find((x) => x.id === id); if (!m) return; const avant = (m.reactions || []).map((r) => r.fiche + r.genre).join(); m.reactions = reactions; if (avant === reactions.map((r) => r.fiche + r.genre).join()) return;
    const b = $('fil').querySelector(`[data-id="${id}"] .reac`); if (!b) return; poserReactions(b, m); b.classList.remove('saute'); void b.offsetWidth; b.classList.add('saute'); if (vuOuvert?.[0] === b) montrerVu(b, m); if (fil.bas) descendre();
  }
  $('choix-reaction').addEventListener('keydown', (e) => { const l = [...$('choix-reaction').children], n = l.indexOf(document.activeElement), v = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: l.length - 1 }[e.key]; if (v === undefined) return; e.preventDefault(); l[(v + l.length) % l.length].focus(); });
  document.addEventListener('pointerdown', (e) => { if (reagit && !e.target.closest?.('#choix-reaction,.reagir')) fermerReactions(); }); document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && reagit) { fermerReactions(true); e.stopPropagation(); } }, true);
  function montrerVu(b, m) {
    clearTimeout(vuFin); vuOuvert = [b, m];
    if (b.classList.contains('reac')) {
      const l = m.reactions || [], t = $('vu-bulle'); if (!l.length) { cacherVu(0); return; }
      t.replaceChildren(el('ul', { class: 'qui-reagit' }, ...l.slice(0, 14).map((r) => el('li', {}, dessinR(r.genre), el('span', { class: 'cache' }, `${NOMS_R.get(r.genre)} : `), r.fiche === etat.moi ? 'Vous' : r.qui)), ...(l.length > 14 ? [el('li', { class: 'reste' }, `et ${l.length - 14} ${l.length > 15 ? 'autres' : 'autre'}`)] : []))); t.hidden = false; placerPres(t, b); return;
    }
    const l = vuPar(m), t = $('vu-bulle'), moi = etat.moi && m.fiche !== etat.moi; if (!l.length) { cacherVu(0); return; }
    t.replaceChildren(el('b', {}, l.length > 1 ? `Vu par ${l.length} personnes` : 'Vu par'), el('ul', {}, ...l.slice(0, 12).map((v) => el('li', {}, `${v.prenom} ${v.nom}`)), ...(l.length > 12 ? [el('li', { class: 'reste' }, `et ${l.length - 12} ${l.length > 13 ? 'autres' : 'autre'}`)] : []), ...(moi ? [el('li', { class: 'reste' }, 'et vous')] : [])));
    t.hidden = false; placerPres(t, b);
  }
  function cacherVu(delai) { clearTimeout(vuFin); vuFin = setTimeout(() => { $('vu-bulle').hidden = true; vuOuvert = null; }, delai); }
  function recevoirVus(l) {
    let depuis = Infinity; for (const v of l) { const a = fil.vus.get(v.fiche)?.message || 0; if (v.message >= a) { fil.vus.set(v.fiche, v); if (v.message > a) depuis = Math.min(depuis, a); } }
    for (let i = fil.messages.length - 1; i >= 0 && fil.messages[i].id > depuis; i--) { const b = $('fil').querySelector(`[data-id="${fil.messages[i].id}"] .vu`); if (b) poserVu(b, fil.messages[i]); }
    if (vuOuvert?.[0].isConnected) montrerVu(...vuOuvert);
  }
  let vuDit = 0, vuAttente = 0;
  function direVu(id) {                        // groupé et légèrement décalé : tout un groupe qui lit en même temps ne presse pas le serveur
    if (!etat.moi || id <= Math.max(vuDit, fil.vus.get(etat.moi)?.message || 0)) return; vuDit = id; clearTimeout(vuAttente);
    vuAttente = setTimeout(() => demander('POST', `${G}/vu`, { message: id }).catch(() => { vuDit = 0; }), 200 + Math.random() * 600);
  }
  function dessiner() {
    cacherVu(0); fermerMenuMessage(); fermerReactions(); $('fil').replaceChildren(...fil.messages.flatMap((m, i) => bulle(m, fil.messages[i - 1])), ...fil.attente.flat());
    $('fil-avant').hidden = !fil.reste; $('fil-vide').hidden = !!fil.messages.length; $('fil-vide').textContent = fil.charge ? 'Aucun message pour l’instant. Dites bonjour au groupe.' : 'Ouverture de la discussion…';
  }
  const enBas = () => { const z = $('fil-zone'); return z.scrollHeight - z.scrollTop - z.clientHeight < 80; };
  function descendre(doux) { const z = $('fil-zone'); fil.bas = true; z.scrollTo({ top: z.scrollHeight, behavior: doux ? mouvement() : 'auto' }); $('fil-bas').hidden = true; }
  /** La discussion remplit l'écran jusqu'en bas, quelle que soit la hauteur de ce qui est au-dessus. */
  function ajuster() { if (fil.ouverte) document.querySelector('.fil').style.setProperty('--haut', `${Math.ceil(document.querySelector('.fil').getBoundingClientRect().top + scrollY + (telephone.matches ? parseFloat(getComputedStyle(document.body).paddingBottom) : 14))}px`); }
  const telephone = matchMedia('(max-width:560px)');
  function compterNouveaux() {
    const visible = fil.ouverte && !document.hidden, dernier = fil.messages.at(-1)?.id || 0;
    if (visible && fil.bas && dernier > lu()) { luIci = dernier; try { localStorage.setItem(CLE_LU, String(dernier)); } catch (e) { /* stockage refusé */ } }
    if (visible && fil.bas && dernier) direVu(dernier);
    const n = fil.messages.filter((m) => m.id > lu() && !(m.fiche && m.fiche === etat.moi)).length, b = $('nouveaux');
    b.hidden = !n; b.replaceChildren(...(n ? [n > 9 ? '9+' : String(n), el('span', { class: 'cache' }, n > 1 ? ' nouveaux messages' : ' nouveau message')] : []));
    if (!etat.acces) return; const t = n + aRepondre().length; document.title = `${t ? `(${t > 9 ? '9+' : t}) ` : ''}${etat.groupe.nom}, annuaire`;
  }
  function recevoir(m) {
    if (fil.messages.some((x) => x.id === m.id)) return;
    const deMoi = m.fiche === etat.moi, suivre = !fil.ouverte || fil.bas || deMoi; if (deMoi) fil.attente.shift()?.forEach((x) => x.remove()); else finEcrit(m.fiche);
    const avant = fil.messages.at(-1);
    if (avant && avant.id > m.id) { fil.messages.push(m); fil.messages.sort((a, b) => a.id - b.id); dessiner(); } else {
      const neufs = bulle(m, avant); fil.messages.push(m); if (fil.attente.length) fil.attente[0][0].before(...neufs); else $('fil').append(...neufs); $('fil-vide').hidden = true; if (!deMoi && fil.ouverte) neufs.at(-1).classList.add('arrive'); }
    if (suivre) descendre(); else $('fil-bas').hidden = false;
    compterNouveaux();
  }
  // « Soa écrit… » : signalé au plus toutes les 3,5 secondes, effacé au bout de 6 ou dès que le message arrive
  function montrerEcrit() {
    const l = [...fil.ecrivent.values()].map((x) => x.prenom); $('ecrit').classList.toggle('la', !!l.length);
    const vocal = fil.ecrivent.size === 1 && [...fil.ecrivent.values()][0].voix;
    if (l.length) $('ecrit-qui').textContent = vocal ? `${l[0]} enregistre un vocal` : l.length === 1 ? `${l[0]} écrit` : l.length === 2 ? `${l[0]} et ${l[1]} écrivent` : 'Plusieurs personnes écrivent';
  }
  const faireSilence = (sauf) => { if (audio && !audio.paused) audio.pause(); for (const v of document.querySelectorAll('#fil video,#visionneuse video')) if (v !== sauf && !v.paused) v.pause(); };
  function finEcrit(id) { const x = fil.ecrivent.get(id); if (x) { clearTimeout(x.fin); fil.ecrivent.delete(id); montrerEcrit(); } }
  function voirEcrit({ fiche, prenom, voix }) {
    if (fiche === etat.moi) return; clearTimeout(fil.ecrivent.get(fiche)?.fin);
    fil.ecrivent.set(fiche, { prenom, voix, fin: setTimeout(() => finEcrit(fiche), 6000) }); montrerEcrit();
  }
  let prochainSigne = 0;
  function signalerEcrit(voix) {
    if (Date.now() < prochainSigne || !etat.moi) return; prochainSigne = Date.now() + 3500;
    demander('POST', `${G}/ecrit`, voix ? { voix: true } : {}).then((r) => { if (!r.autres) prochainSigne = Date.now() + 12000; }).catch(() => {});     // personne d'autre en ligne : presque rien n'est envoyé
  }
  function oter(id) { if (enReprise?.id === id) finirReprise(); const n = fil.messages.length; fil.messages = fil.messages.filter((m) => m.id !== id); if (fil.messages.length !== n) { dessiner(); compterNouveaux(); } }
  async function effacer(m) {
    if (!await confirmer('Effacer ce message ?', 'Il disparaît pour tout le groupe.', 'Effacer')) return;
    if (await tenter(() => demander('DELETE', `${G}/messages/${m.id}`))) { oter(m.id); annoncer('Message effacé.'); $('fil-zone').focus(); }
  }
  async function chargerFil() {                // les derniers messages ; ceux déjà remontés sont gardés
    const suivre = !fil.charge || fil.bas, r = await demander('GET', `${G}/messages`), premier = r.messages[0]?.id || 0, anciens = r.reste ? fil.messages.filter((m) => m.id < premier) : [];
    if (!anciens.length) fil.reste = r.reste;
    if (etat.acces) { etat.infos = r.infos; dessinerInfos(); etat.evenements = r.evenements; recevoirLives(r.lives); recevoirSondages(r.sondages); } fil.vus = new Map(r.vus.map((v) => [v.fiche, v]));
    fil.messages = [...anciens, ...r.messages]; fil.charge = true; dessiner(); if (suivre) descendre(); compterNouveaux();
  }
  async function remonter() {
    const z = $('fil-zone'), haut = z.scrollHeight, r = await tenter(() => demander('GET', `${G}/messages?avant=${fil.messages[0].id}`)); if (!r) return;
    fil.messages = [...r.messages, ...fil.messages]; fil.reste = r.reste; dessiner(); z.scrollTop = z.scrollHeight - haut; if (!fil.reste) z.focus();
  }
  function fermerDirect() { clearTimeout(fil.essai); fil.direct?.close(); fil.direct = null; }
  function ouvrirDirect(attente = 4000) {
    if (fil.direct || !etat.acces) return;
    const d = fil.direct = new EventSource(`${G}/direct`);
    d.addEventListener('open', () => { attente = 4000; chargerFil().catch(() => {}); });
    d.addEventListener('message', (e) => { const m = JSON.parse(e.data); recevoir(m); if (m.piece) piecesAJour(); });
    d.addEventListener('ecrit', (e) => voirEcrit(JSON.parse(e.data)));
    d.addEventListener('infovues', (e) => recevoirInfosVues(JSON.parse(e.data)));
    d.addEventListener('gens', () => { clearTimeout(fil.gens); fil.gens = setTimeout(relireGens, Math.random() * 1200); });
    d.addEventListener('infos', async () => { try { const r = await demander('GET', `${G}/infos`); etat.infos = r.infos; dessinerInfos(); } catch (e) { /* à la prochaine liaison */ } });
    d.addEventListener('sondages', () => { clearTimeout(fil.sondages); fil.sondages = setTimeout(async () => { try { recevoirSondages((await demander('GET', `${G}/sondages`)).sondages); } catch (e) { /* à la prochaine liaison */ } }, Math.random() * 600); });
    d.addEventListener('evenements', () => { clearTimeout(fil.programme); fil.programme = setTimeout(async () => { try { recevoirEvenements((await demander('GET', `${G}/evenements`)).evenements); } catch (e) { /* à la prochaine liaison */ } }, Math.random() * 400); });
    d.addEventListener('lives', () => { clearTimeout(fil.lives); fil.lives = setTimeout(async () => { try { recevoirLives((await demander('GET', `${G}/lives`)).lives); } catch (e) { /* à la prochaine liaison */ } }, Math.random() * 400); });
    d.addEventListener('presents', (e) => { fil.presents = new Set(JSON.parse(e.data)); marquerPresents(); });
    d.addEventListener('vu', (e) => recevoirVus(JSON.parse(e.data)));
    d.addEventListener('reaction', (e) => recevoirReactions(JSON.parse(e.data)));
    d.addEventListener('modifie', (e) => changerMessage(JSON.parse(e.data)));
    d.addEventListener('efface', (e) => { const { id } = JSON.parse(e.data); oter(id); if (envoyees.l.some((m) => m.id === id)) piecesAJour(); });
    d.addEventListener('error', () => {        // coupure courte : le navigateur recommence seul ; refus : on vérifie l'accès, puis on réessaie de moins en moins souvent
      if (d.readyState !== 2 || fil.direct !== d) return;
      fermerDirect(); fil.essai = setTimeout(async () => {
        try { const e = await demander('GET', `${G}/etat`); if (!e.acces) { perdu({ statut: 401 }); return; } } catch (e) { /* serveur injoignable : on réessaie */ }
        ouvrirDirect(Math.min(attente * 2, 60000));
      }, attente);
    });
  }
  function discuter(acces) {                   // appelé à chaque affichage du groupe
    const muet = !etat.moi && !etat.site; $('ecrire').hidden = muet || !$('vocal').hidden; $('ecrire-sans').hidden = !muet; $('es-ajouter').textContent = etat.reprise ? 'Reprendre ma fiche' : 'Ajouter ma fiche'; $('es-deja').hidden = !!etat.reprise;
    if (!acces) { fermerDirect(); fil.presents.clear(); fil.messages = []; fil.vus.clear(); vuDit = 0; fil.charge = false; if (onglet !== 'liste') montrerOnglet('liste'); return; }
    dessinerInfos(); dessinerLives();
    if (fil.charge) { const z = $('fil-zone').scrollTop; dessiner(); $('fil-zone').scrollTop = z; compterNouveaux(); }
    if (fil.direct && fil.moi !== etat.moi) { fermerDirect(); fil.essai = 0; } fil.moi = etat.moi; marquerPresents();      // fiche ajoutée ou reprise : la liaison repart sous ce nom
    if (!fil.direct && !fil.essai) fil.essai = setTimeout(ouvrirDirect, 250);       // après l'affichage de la liste
  }
  const ONGLETS = ['liste', 'infos', 'discussion', 'fichiers']; let onglet = 'liste';
  function montrerOnglet(nom, curseur) {
    if (nom !== 'discussion' && nom !== 'fichiers') faireSilence(); if (nom === 'fichiers' && etat.acces) chargerPieces(true);
    onglet = nom; fil.ouverte = nom === 'discussion'; neuves = new Set();
    document.body.classList.toggle('discute', nom !== 'liste'); document.body.classList.toggle('discussion', nom === 'discussion');
    for (const o of ONGLETS) { const b = $(`on-${o}`), ici = o === nom; b.setAttribute('aria-selected', String(ici)); b.tabIndex = ici ? 0 : -1; $(`p-${o}`).hidden = !ici; if (ici && curseur) b.focus(); }
    const h = nom === 'liste' ? '' : `#${nom}`; if (location.hash !== h) history.replaceState(null, '', location.pathname + h);
    if (etat.acces) dessinerInfos(); if (fil.ouverte) { ajuster(); descendre(); compterNouveaux(); }
  }
  for (const o of ONGLETS) $(`on-${o}`).addEventListener('click', () => montrerOnglet(o));
  document.querySelector('.onglets').addEventListener('keydown', (e) => {
    const n = ONGLETS.indexOf(onglet), v = { ArrowLeft: n - 1, ArrowRight: n + 1, Home: 0, End: 3 }[e.key]; if (v === undefined) return; e.preventDefault(); montrerOnglet(ONGLETS[(v + 4) % 4], true);
  });
  $('fil-avant').addEventListener('click', remonter); $('fil-bas').addEventListener('click', () => { descendre(true); $('ec-texte').focus(); });
  new ResizeObserver(() => { if (fil.ouverte && fil.bas) descendre(); }).observe($('fil-zone')); window.addEventListener('resize', ajuster);
  $('vu-bulle').addEventListener('pointerenter', () => clearTimeout(vuFin)); $('vu-bulle').addEventListener('pointerleave', () => cacherVu(160));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && vuOuvert) cacherVu(0); }); document.addEventListener('pointerdown', (e) => { if (vuOuvert && !e.target.closest?.('.vu,.reac,#vu-bulle')) cacherVu(0); });
  $('fil-zone').addEventListener('scroll', () => { suivreAncres(); fil.bas = enBas(); if (fil.bas) { $('fil-bas').hidden = true; if (!$('nouveaux').hidden || !vuDit) compterNouveaux(); } }, { passive: true });
  $('es-ajouter').addEventListener('click', () => $('ajouter').click()); $('es-deja').addEventListener('click', () => $('deja').click());
  const auDoigt = matchMedia('(pointer:coarse)');
  // la barre du bas ne revient qu'un instant après la frappe : rien ne bouge sous le doigt. « Envoyer » garde le clavier ouvert.
  let repos = 0; const taper = (oui) => { document.body.classList.toggle('tape', oui); ajuster(); };
  $('ec-texte').addEventListener('focus', () => { clearTimeout(repos); taper(true); }); $('ec-texte').addEventListener('blur', () => { clearTimeout(repos); repos = setTimeout(() => taper(false), 350); });
  $('ec-envoyer').addEventListener('mousedown', (e) => e.preventDefault());
  $('ec-texte').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !auDoigt.matches) { e.preventDefault(); $('ecrire').requestSubmit(); } });
  $('ec-texte').addEventListener('input', () => { $('ec-erreur').textContent = ''; pret(); if ($('ec-texte').value.trim()) signalerEcrit(); });
  // ---- joindre : photos réduites et sans position GPS, fichiers jusqu'à 15 Mo, message vocal
  const jointes = [], AU_PLUS = 5; let numero = 0;
  function pret() { $('ecrire').classList.toggle('pret', !!enReprise || !!jointes.length || !!$('ec-texte').value.trim()); }
  const dessinerSur = (source, l, h) => { const c = el('canvas'); c.width = l; c.height = h; const d = c.getContext('2d'); d.fillStyle = '#fff'; d.fillRect(0, 0, l, h); d.imageSmoothingQuality = 'high'; d.drawImage(source, 0, 0, l, h); return c; };
  const enOctets = (c, q) => new Promise((ok) => { c.toBlob((b) => (b && b.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/jpeg', q)), 'image/webp', q); });
  /** Une photo est redessinée : plus légère, et sans les données cachées de l'appareil (lieu, modèle). */
  async function preparerPhoto(f, cote = 1440) {
    const i = await createImageBitmap(f), r = (max) => { const k = Math.min(1, max / Math.max(i.width, i.height)); return [Math.max(1, Math.round(i.width * k)), Math.max(1, Math.round(i.height * k))]; };
    const [l, h] = r(cote), [pl, ph] = r(420), grande = dessinerSur(i, l, h), petite = dessinerSur(grande, pl, ph); i.close();
    const anime = f.type === 'image/gif' && f.size <= POIDS, corps = anime ? f : await enOctets(grande, .72), mini = await enOctets(petite, .6);
    return { genre: 'image', nom: anime ? f.name : `${f.name.replace(/\.\w{1,5}$/, '') || 'photo'}.${corps.type === 'image/webp' ? 'webp' : 'jpg'}`, l, h, corps, mini: mini.size <= 120000 ? mini : null, dessin: petite, taille: corps.size };
  }
  function dessinerJointes() {
    $('jointes').hidden = !jointes.length; $('jointes').replaceChildren(...jointes.map((x) => { const b = bouton('oter', '', () => { x.arret = true; jointes.splice(jointes.indexOf(x), 1); $('ec-erreur').textContent = ''; dessinerJointes(); $('ec-texte').focus(); }, 'i-croix'); b.setAttribute('aria-label', `Retirer ${x.nom}`); b.title = 'Retirer'; if (x.genre === 'video') { const p = el('span', { class: 'poids' }), li = el('li', { class: 'fichier-v' }, x.dessin || pictogramme('i-video'), el('span', {}, el('b', {}, x.nom), p), b); if (x.faite) p.textContent = `${minutes(x.duree)}, ${poids(x.taille)}${x.avant > x.taille * 1.1 ? ` au lieu de ${poids(x.avant)}` : ''}`; else { const a = el('i'); li.append(el('span', { class: 'avance' }, a)); x.suivre = (q) => { p.textContent = `Compression… ${Math.floor(q * 100)} %`; a.style.setProperty('--f', q.toFixed(3)); }; x.suivre(x.part); } return li; }
      return el('li', { class: x.genre }, ...(x.genre === 'image' ? [x.dessin] : [pictogramme('i-fichier'), el('span', {}, el('b', {}, x.nom), el('span', { class: 'poids' }, poids(x.taille)))]), b); })); pret();
  }
  async function ajouterFichiers(l) {
    const e = $('ec-erreur'); e.textContent = '';
    for (const f of l) {
      if (jointes.length >= AU_PLUS) { e.textContent = `${AU_PLUS} pièces au plus par envoi.`; break; } let x = estVideo(f) && f.size ? preparerJointe(f) : null;
      if (!x && f.type.startsWith('image/') && f.type !== 'image/svg+xml') try { x = await preparerPhoto(f); } catch (y) { /* format inconnu de ce navigateur : envoyé comme un fichier */ }
      if (!x) { if (!f.size) { e.textContent = `« ${f.name} » est vide.`; continue; } if (f.size > POIDS) { e.textContent = `« ${f.name} » est trop lourd : 15 Mo au plus.`; continue; } x = { genre: 'fichier', nom: f.name, corps: f, taille: f.size }; }
      x.n = ++numero; jointes.push(x); dessinerJointes();
    }
    if (!auDoigt.matches) $('ec-texte').focus();
  }
  function ouvrirMenu(oui) { $('menu-joindre').hidden = !oui; $('joindre').setAttribute('aria-expanded', String(oui)); if (oui) $('jo-photo').focus(); }
  $('joindre').addEventListener('click', () => ouvrirMenu($('menu-joindre').hidden));
  for (const [b, c] of [['jo-photo', 'ch-photo'], ['jo-video', 'ch-video'], ['jo-fichier', 'ch-fichier']]) { $(b).addEventListener('click', () => { ouvrirMenu(false); $(c).click(); }); $(c).addEventListener('change', () => { const l = [...$(c).files]; $(c).value = ''; ajouterFichiers(l); }); }
  document.addEventListener('pointerdown', (e) => { if (!$('menu-joindre').hidden && !e.target.closest?.('#menu-joindre,#joindre')) ouvrirMenu(false); });
  $('re-annuler').addEventListener('click', () => finirReprise());
  $('ecrire').addEventListener('keydown', (e) => { if (e.key === 'Escape' && enReprise) finirReprise(); else if (e.key === 'Escape' && !$('menu-joindre').hidden) { ouvrirMenu(false); $('joindre').focus(); } });
  $('ec-texte').addEventListener('paste', (e) => { const l = [...(e.clipboardData?.files || [])]; if (l.length) { e.preventDefault(); ajouterFichiers(l); } });
  { const z = document.querySelector('.fil'), depot = (e) => !$('ecrire').hidden && [...(e.dataTransfer?.types || [])].includes('Files');
    z.addEventListener('dragover', (e) => { if (depot(e)) { e.preventDefault(); z.classList.add('depot'); } }); z.addEventListener('dragleave', (e) => { if (!z.contains(e.relatedTarget)) z.classList.remove('depot'); });
    z.addEventListener('drop', (e) => { z.classList.remove('depot'); if (depot(e)) { e.preventDefault(); ajouterFichiers([...e.dataTransfer.files]); } }); }
  /** Envoi d'une pièce avec son avancement (fetch ne le donne pas). */
  function envoyerPiece(x, texte, avance, base = `${G}/pieces`) {
    return new Promise((ok, non) => {
      const p = new URLSearchParams({ genre: x.genre, nom: x.nom }); if (texte) p.set('texte', texte); if (x.mini) p.set('mini', x.mini.size); for (const k of ['l', 'h', 'duree', 'onde']) if (x[k]) p.set(k, x[k]);
      const r = new XMLHttpRequest(); r.open('POST', `${base}?${p}`); r.setRequestHeader('Content-Type', 'application/octet-stream'); r.responseType = 'json';
      r.upload.addEventListener('progress', (e) => { if (e.lengthComputable) avance(e.loaded / e.total); });
      r.addEventListener('load', () => (r.status === 201 && r.response ? ok(r.response) : non(Object.assign(new Error(r.response?.message || 'Le site ne répond pas correctement. Réessayez dans un instant.'), { statut: r.status }))));
      r.addEventListener('error', () => non(Object.assign(new Error('L’envoi a été coupé. Vérifiez votre connexion, puis réessayez.'), { reseau: true }))); r.send(x.mini ? new Blob([x.mini, x.corps]) : x.corps);
    });
  }
  // vidéo : réduite sur l'appareil, une à la fois ; on peut appuyer sur Envoyer sans attendre la fin
  let moulinVideo = Promise.resolve(); const estVideo = (f) => f.type.startsWith('video/') || (!f.type && /\.(mp4|m4v|mov|webm|3gp|mkv|avi)$/i.test(f.name));
  function preparerJointe(f) {
    const x = { genre: 'video', nom: f.name, taille: f.size, part: 0, suivre: null }; x.prete = moulinVideo = moulinVideo.catch(() => {}).then(async () => {
      if (x.arret) throw new Error('arrêt'); let m; try { m = await import(`/video.js${VERSION}`); } catch (e) { throw new Error('La vidéo ne peut pas être préparée. Vérifiez votre connexion, puis réessayez.'); }
      Object.assign(x, await m.preparerVideo(f, (p) => { x.part = p; x.suivre?.(p); }, () => !!x.arret), { faite: true }); if (jointes.includes(x)) dessinerJointes(); if (x.muet) annoncer('Vidéo prête, mais sans le son : son format n’est pas reconnu.');
    });
    x.prete.catch((e) => { const k = jointes.indexOf(x); if (k >= 0) { jointes.splice(k, 1); dessinerJointes(); $('ec-erreur').textContent = e.message; } }); return x;
  }
  function envoyerJointe(x, texte) {
    const traits = bulle({ id: -1, fiche: etat.moi, nom: '', prenom: '', texte, date: Date.now(), piece: x }, fil.messages.at(-1)), pied = traits.at(-1).querySelector('.quand'), barre = traits.at(-1).querySelector('.avance i');
    fil.attente.push(traits); $('fil').append(...traits); $('fil-vide').hidden = true; descendre();
    suite = suite.then(async () => {
      try {
        if (x.genre === 'video' && !x.faite) { x.suivre = (p) => { barre.style.setProperty('--f', p.toFixed(3)); pied.textContent = `Compression… ${Math.floor(p * 100)} %`; }; x.suivre(x.part); await x.prete; if (x.dessin) traits.at(-1).querySelector('.video')?.prepend(x.dessin); }
        recevoir(await envoyerPiece(x, texte, (f) => { barre.style.setProperty('--f', f.toFixed(3)); pied.textContent = f < 1 ? `Envoi… ${Math.floor(f * 100)} %` : 'Envoi…'; })); }
      catch (e) {                              // la pièce revient au-dessus du champ, prête à repartir
        fil.attente = fil.attente.filter((l) => l !== traits); traits.forEach((l) => l.remove()); $('fil-vide').hidden = !!fil.messages.length; if (perdu(e)) return;
        if (x.genre === 'voix') { vocalGarde = x; montrerVocal('garde'); $('vo-dit').textContent = e.message; } else { if (x.genre !== 'video' || x.faite) jointes.push(x); if (texte && !$('ec-texte').value.trim()) $('ec-texte').value = texte; dessinerJointes(); $('ec-erreur').textContent = e.message; }
      }
    });
  }

  // ---- message vocal : on parle, puis on envoie ou on annule
  const micro = { flux: null, rec: null, son: null, debut: 0, niveaux: [], tic: 0, bouts: [] }, LONGUEUR = 300000; let vocalGarde = null;
  const TYPE_SON = window.MediaRecorder && navigator.mediaDevices?.getUserMedia ? ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) : null;
  if (!TYPE_SON) { $('parler').hidden = true; $('ecrire').classList.add('sans-micro'); }
  function montrerVocal(quoi) { const oui = quoi !== 'non'; $('vocal').hidden = !oui; $('vocal').classList.toggle('garde', quoi === 'garde'); $('ecrire').hidden = oui || (!etat.moi && !etat.site); document.body.classList.toggle('parle', oui); if (oui) { $('vo-dit').textContent = ''; $('vo-envoyer').focus(); } else if (!auDoigt.matches) $('parler').focus(); }
  function resume(n) { const k = 40, m = Math.max(.05, ...n); return Array.from({ length: k }, (_, i) => { const a = Math.floor(i * n.length / k), b = Math.max(a + 1, Math.floor((i + 1) * n.length / k)); return Math.min(9, Math.round(Math.max(0, ...n.slice(a, b)) / m * 9)); }).join(''); }
  function lacherMicro() { clearInterval(micro.tic); micro.flux?.getTracks().forEach((p) => p.stop()); micro.son?.close().catch(() => {}); micro.flux = micro.son = null; }
  async function parler() {
    if (micro.flux || micro.demande) return; micro.demande = true; faireSilence(); $('ec-erreur').textContent = '';
    try { micro.flux = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch (e) { $('ec-erreur').textContent = e.name === 'NotAllowedError' ? 'Le micro est bloqué. Autorisez-le pour ce site dans les réglages du navigateur.' : e.name === 'NotFoundError' ? 'Aucun micro sur cet appareil.' : 'Le micro ne répond pas. Il est peut-être utilisé par une autre application.'; return; }
    finally { micro.demande = false; }
    const rec = micro.rec = new MediaRecorder(micro.flux, { mimeType: TYPE_SON, audioBitsPerSecond: 32000 }); micro.bouts = []; micro.niveaux = []; micro.garder = false; vocalGarde = null;
    const A = window.AudioContext || window.webkitAudioContext, son = micro.son = new A(), an = son.createAnalyser(), d = new Float32Array(an.fftSize = 1024); son.createMediaStreamSource(micro.flux).connect(an);
    rec.addEventListener('dataavailable', (e) => { if (e.data.size) micro.bouts.push(e.data); });
    rec.addEventListener('stop', () => {
      const duree = Math.round(micro.duree || performance.now() - micro.debut); lacherMicro(); if (!micro.garder) return; const corps = new Blob(micro.bouts, { type: TYPE_SON });
      if (duree < 700 || !corps.size) { montrerVocal('non'); $('ec-erreur').textContent = 'Message trop court. Parlez, puis touchez Envoyer.'; return; }
      vocalGarde = { genre: 'voix', nom: `vocal.${TYPE_SON.slice(6, 9) === 'mp4' ? 'm4a' : TYPE_SON.slice(6).split(';')[0]}`, corps, taille: corps.size, duree, onde: resume(micro.niveaux) }; if (micro.garder === 'envoyer') envoyerVocal(); else { montrerVocal('garde'); $('vo-dit').textContent = '5 minutes : c’est la durée maximale.'; }
    });
    micro.duree = 0; micro.debut = performance.now(); rec.start(); $('vo-temps').textContent = '0:00'; $('vo-onde').replaceChildren(); montrerVocal('enregistre'); prochainSigne = 0; signalerEcrit(true);
    micro.tic = setInterval(() => {
      const t = performance.now() - micro.debut; an.getFloatTimeDomainData(d); let x = 0; for (const v of d) x += v * v; const n = Math.sqrt(x / d.length); micro.niveaux.push(n); $('vo-temps').textContent = minutes(Math.floor(t / 1000) * 1000);
      const i = el('i'); i.style.setProperty('--n', Math.min(1, n * 5).toFixed(2)); const z = $('vo-onde'); z.append(i); if (z.childElementCount > 60) z.firstChild.remove(); signalerEcrit(true); if (t >= LONGUEUR) finirVocal('garder');
    }, 100);
  }
  function finirVocal(quoi) { if (micro.rec?.state === 'recording') { micro.garder = quoi; micro.duree = performance.now() - micro.debut; clearInterval(micro.tic); micro.rec.stop(); } }
  function envoyerVocal() { const x = vocalGarde; vocalGarde = null; montrerVocal('non'); if (x) envoyerJointe(x, ''); }
  $('parler').addEventListener('click', parler); $('vo-envoyer').addEventListener('click', () => (vocalGarde ? envoyerVocal() : finirVocal('envoyer')));
  $('vo-annuler').addEventListener('click', () => { finirVocal(false); lacherMicro(); vocalGarde = null; montrerVocal('non'); });

  let suite = Promise.resolve();
  $('ecrire').addEventListener('submit', (e) => {           // le message s'affiche tout de suite ; les envois partent dans l'ordre
    e.preventDefault(); const t = $('ec-texte'), texte = t.value.trim(); if (enReprise) { enregistrerReprise(); return; } t.focus(); if (!texte && !jointes.length) return;
    t.value = ''; $('ec-erreur').textContent = ''; prochainSigne = Date.now() + 1000;
    if (jointes.length) { jointes.splice(0).forEach((x, i) => envoyerJointe(x, i ? '' : texte)); dessinerJointes(); return; } pret();
    const traits = bulle({ id: -1, fiche: etat.moi, nom: '', prenom: '', texte, date: Date.now() }, fil.messages.at(-1)); fil.attente.push(traits); $('fil').append(...traits); $('fil-vide').hidden = true; descendre();
    suite = suite.then(async () => {
      try { recevoir(await demander('POST', `${G}/messages`, { texte })); }
      catch (x) {                              // rien n'est perdu : le texte revient dans le champ
        fil.attente = fil.attente.filter((l) => l !== traits); traits.forEach((l) => l.remove()); $('fil-vide').hidden = !!fil.messages.length;
        if (!perdu(x)) { t.value = t.value.trim() ? `${texte}\n${t.value}` : texte; pret(); $('ec-erreur').textContent = x.message; }
      }
    });
  });
  window.addEventListener('pagehide', () => { fermerDirect(); lacherMicro(); });

  // ---- se déconnecter, chercher ----------------------------------------------------------------
  $('quitter').addEventListener('click', async () => {
    if (pageAdmin) { if (await tenter(() => demander('POST', '/api/admin/sortir'))) location.reload(); return; }
    if (!await confirmer('Se déconnecter de ce groupe ?', etat.moi ? 'Votre fiche reste dans la liste. Pour revenir, il faudra l’invitation ou le mot de passe du groupe.' : 'Pour revenir, il faudra l’invitation ou le mot de passe du groupe.', 'Se déconnecter')) return;
    if (await tenter(() => demander('POST', `${G}/sortir`))) location.assign('/');
  });
  $('recherche').addEventListener('input', () => (pageAdmin ? listerSite() : lister()));
  $('vide-effacer').addEventListener('click', () => { $('recherche').value = ''; lister(); $('recherche').focus(); });
  const menu = (o) => { $('outils').classList.toggle('ouvert', o); $('menu').setAttribute('aria-expanded', String(o)); };
  $('menu').addEventListener('click', (e) => { e.stopPropagation(); menu(!$('outils').classList.contains('ouvert')); });
  document.addEventListener('click', () => menu(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('outils').classList.contains('ouvert')) { menu(false); $('menu').focus(); } });

  // ---- thème --------------------------------------------------------------------------
  const racine = document.documentElement, sombre = () => racine.dataset.theme === 'sombre';
  function majTheme() { $('theme-texte').textContent = sombre() ? 'Mode clair' : 'Mode sombre'; $('theme-icone').setAttribute('href', sombre() ? '#i-soleil' : '#i-lune'); document.querySelector('meta[name=theme-color]').content = sombre() ? '#121110' : '#e6dfd6'; }
  $('theme').addEventListener('click', () => { racine.dataset.theme = sombre() ? 'clair' : 'sombre'; try { localStorage.setItem('annuaire-theme', racine.dataset.theme); } catch (e) { /* stockage refusé */ } majTheme(); });
  majTheme();

  // ---- ouverture : accueil, invitation ou retour dans un groupe ------------------------------
  // « La ronde » : les membres arrivent, puis l'un écrit à un autre toutes les 4 secondes. Entre deux, rien ne tourne :
  // seulement transform et opacity (carte graphique), arrêt si l'onglet est caché, la page quittée ou les animations refusées.
  function ronde() {
    const r = $('ronde'), membres = [...r.querySelectorAll('i')], lettre = r.querySelector('b');
    if (matchMedia('(prefers-reduced-motion:reduce)').matches || !r.animate || r.hidden) return;
    membres.forEach((m, i) => m.animate([{ transform: `translate(${(i - 2.5) * 26}px, ${i % 2 ? 30 : 16}px) rotate(${i % 2 ? 14 : -12}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 620, delay: 110 * i, easing: 'cubic-bezier(.2,.9,.3,1.15)', fill: 'backwards' }));
    let de = 0;
    const ecrire = () => {
      if (document.hidden || r.hidden || !r.isConnected) return;
      let a; do { a = Math.floor(Math.random() * membres.length); } while (a === de);
      const x = (m) => m.offsetLeft + m.offsetWidth / 2, x0 = x(membres[de]), x1 = x(membres[a]), saut = 12 + Math.min(12, Math.abs(x1 - x0) * .06), pas = [0, .25, .5, .75, 1];
      membres[de].animate([{ transform: 'none' }, { transform: 'translateY(-5px)' }, { transform: 'none' }], { duration: 360, easing: 'ease-out' });
      lettre.animate(pas.map((t) => ({ transform: `translate(${x0 + (x1 - x0) * t}px, ${-saut * 4 * t * (1 - t)}px)`, opacity: t === 0 || t === 1 ? 0 : 1 })), { duration: 820, delay: 140, easing: 'ease-in-out' });
      membres[a].animate([{ transform: 'none' }, { transform: 'translateY(4px) scale(.96)' }, { transform: 'none' }], { duration: 340, delay: 900, easing: 'ease-out' }); de = a;
    };
    setTimeout(ecrire, 1500); setInterval(ecrire, 4000);
  }

  let depart = JSON.parse($('depart').textContent);             // contenu arrivé avec la page : utilisé une fois
  async function accueil(d) {
    const { groupes } = d || await demander('GET', '/api/accueil');
    $('patience').hidden = true; $('connexion').hidden = false; $('accueil').hidden = false; $('mes-groupes').hidden = !groupes.length;
    $('mg-liste').replaceChildren(...groupes.map((g) => el('li', {}, el('a', { href: `/g/${g.slug}` }, el('div', { class: 'nom' }, g.nom, ...(g.gestion ? [role()] : []), el('span', {}, g.detail)), el('span', { class: 'nombre' }, `${g.personnes} ${g.personnes > 1 ? 'personnes' : 'personne'}`), el('span', { class: 'ouvrir' }, 'Ouvrir', pictogramme('i-fleche'))))));
  }
  let cle = null, ancien = null;             // gardés si la connexion coupe pendant l'ouverture
  async function ouvrir() {
    const h = new URLSearchParams(location.hash.slice(1)); cle = h.get('invitation') || cle; ancien = h.get('code') || ancien;
    const voulu = slug && ['#infos', '#discussion', '#fichiers'].includes(location.hash) ? location.hash.slice(1) : null;
    if (location.hash && !voulu) history.replaceState(null, '', location.pathname);     // l'invitation ne reste pas dans la barre d'adresse
    const d = depart; depart = null;
    try {
      if (pageAdmin) return await administration(d);
      if (!slug) {
        if (ancien) { const r = await demander('POST', '/api/entrer', { motdepasse: ancien }); location.replace(`/g/${r.slug}`); return; }       // premiers liens envoyés
        return await accueil(d);
      }
      let e = d || await demander('GET', `${G}/etat`);
      if (!e.acces && cle) e = (await demander('POST', '/api/entrer', { groupe: slug, invitation: cle })).etat;
      afficher(e); if (e.acces && voulu) montrerOnglet(voulu); if (!e.acces) { $('co-groupe').value = slug; $('co-mdp').focus(); }
    } catch (e) {
      if (e.reseau) { $('patience').textContent = e.message; setTimeout(ouvrir, 5000); return; }
      cle = null; ancien = null;
      if (pageAdmin) { fermerSite(); montrerErreurs($('connexion-site'), e); return; }
      if (slug) { afficher({ acces: false }); $('co-groupe').value = slug; } else await accueil().catch(() => {});
      $('patience').hidden = true; montrerErreurs($('connexion'), e);
    }
  }
  window.addEventListener('hashchange', () => { if (/^#(code|invitation)=/.test(location.hash)) ouvrir(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { fil.essai = 0; ouvrir(); } });
  document.addEventListener('visibilitychange', async () => {                  // retour sur la page : liste à jour
    if (document.hidden || !etat.acces || document.querySelector('dialog[open]')) return;
    compterNouveaux(); dessinerInfos(); if (!fil.direct) { clearTimeout(fil.essai); fil.essai = 0; }
    try { afficher(await demander('GET', `${G}/etat`)); } catch (e) { /* on garde la liste affichée */ }
  });
  ouvrir(); ronde();
})();
