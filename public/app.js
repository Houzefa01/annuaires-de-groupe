'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const TEXTES = [{ n: 'nom', l: 'Nom', a: 'family-name', cap: 'characters', max: 60 }, { n: 'prenom', l: 'Prénom', a: 'given-name', cap: 'words', max: 80 }];
  const LISTES = [
    { n: 'telephones', l: 'Numéro de téléphone', court: 'Numéro', a: 'tel', t: 'tel', max: 25, plus: 'Ajouter un autre numéro' },
    { n: 'emails', l: 'Adresse e-mail', court: 'Adresse e-mail', a: 'email', t: 'email', max: 120, plus: 'Ajouter une autre adresse' }];
  const PLUSIEURS = 5;
  const slug = /^\/g\/([a-z0-9-]+)/.exec(location.pathname)?.[1] || null, G = `/api/g/${slug}`, pageAdmin = /^\/admin\/?$/.test(location.pathname);     // page d'un groupe, administration, ou accueil
  let etat = { acces: false }, enEdition = null;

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
    try { r = await fetch(url, methode === 'GET' ? { cache: 'no-store' } : { method: methode, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps || {}) }); }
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
      if (o.avant) o.avant(n); d.scrollTop = 0; zones[n - 1].querySelector('input').focus();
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
  function agirCopier(v, quoi) { const b = bouton('agir souris', 'Copier', () => copier(v, `${quoi} copié${quoi === 'Adresse' ? 'e' : ''} : ${v}`), 'i-copier'); b.title = `Copier ${v}`; b.setAttribute('aria-label', `Copier ${v}`); return b; }
  function ligne(c) {
    const mienne = c.id === etat.moi, nom = `${c.nom} ${c.prenom}`;
    const p = el('span', { class: 'pastille', 'aria-hidden': 'true' }, initiales(c)); p.style.setProperty('--c', `var(--c${c.id % 6})`);
    const tr = el('tr', { role: 'row', class: mienne ? 'moi' : false },
      el('td', { role: 'cell' }, el('div', { class: 'personne' }, p, el('div', { class: 'nom' }, `${c.nom} `, el('span', {}, c.prenom), ...(mienne ? [el('small', {}, 'Vous')] : []), ...(c.gestionnaire ? [role()] : [])))),
      el('td', { role: 'cell' }, ...c.telephones.map((t) => el('div', { class: 'coord' }, el('span', {}, t.affiche), el('div', { class: 'gestes' },
        agir(`tel:${t.numero}`, 'i-tel', 'Appeler', `Appeler ${nom} au ${t.affiche}`, 'toucher'), agir(`https://wa.me/${t.numero.slice(1)}`, 'i-wa', 'WhatsApp', `Écrire à ${nom} sur WhatsApp au ${t.affiche}`, '', true), agirCopier(t.affiche, 'Numéro'))))),
      el('td', { role: 'cell' }, ...c.emails.map((m) => el('div', { class: 'coord' }, el('span', {}, m), el('div', { class: 'gestes' }, agir(`mailto:${m}`, 'i-mail', 'Écrire', `Écrire à ${nom} : ${m}`), agirCopier(m, 'Adresse'))))));
    if (etat.admin) { const b = bouton('agir', 'Modifier', () => editer(c), 'i-crayon'); b.setAttribute('aria-label', `Modifier la fiche de ${nom}`); tr.append(el('td', { role: 'cell', class: 'gerer-fiche' }, b)); }
    return tr;
  }
  function lister() {
    const cherche = $('recherche').value.trim(), mots = plat(cherche).split(/\s+/).filter(Boolean), chiffres = cherche.replace(/[\s.-]/g, '');
    const vus = etat.contacts.filter((c) => mots.every((m) => plat(`${c.nom} ${c.prenom} ${c.emails.join(' ')}`).includes(m)) || (/^\+?\d{2,}$/.test(chiffres) && c.telephones.some((t) => t.affiche.replace(/ /g, '').includes(chiffres) || t.numero.includes(chiffres))));
    const n = etat.contacts.length, liste = document.querySelector('.liste');
    $('compte').textContent = mots.length ? (vus.length > 1 ? `${vus.length} personnes trouvées` : vus.length ? '1 personne trouvée' : 'Personne trouvée') : n === 1 ? '1 personne dans la liste' : `${n} personnes dans la liste`;
    if (mots.length && !vus.length) $('compte').textContent = 'Aucun résultat';
    if (!n) $('compte').textContent = 'La liste est vide';
    liste.classList.toggle('admin', !!etat.admin); liste.hidden = !vus.length; $('vide').hidden = !!vus.length; $('vide-effacer').hidden = !mots.length;
    $('vide-texte').textContent = n ? `Personne ne correspond à « ${cherche} ».` : 'Ajoutez votre fiche, puis invitez les autres membres.';
    $('liste').replaceChildren(...vus.map(ligne));
  }
  const role = (t = 'Gestionnaire') => el('span', { class: 'role' }, t);
  function afficher(e) {
    etat = e;
    const moi = e.acces && e.contacts.find((c) => c.id === e.moi), vide = e.acces && !e.contacts.length;
    $('patience').hidden = true; $('connexion').hidden = e.acces; $('invite').hidden = !e.acces || !!moi || !!e.site; $('mafiche').hidden = !moi; $('accueil').hidden = true;
    document.querySelector('.tete-in').classList.toggle('ferme', !e.acces || vide); document.querySelector('.tete-in').classList.toggle('seul', !!e.site && !moi); $('zone-recherche').hidden = !e.acces || vide;
    $('corps').hidden = !e.acces; $('gerer').hidden = !e.admin && !e.nomme; $('quitter').hidden = !e.acces; $('vers-accueil').hidden = false;
    if (e.site) { $('vers-accueil').href = '/admin'; $('vers-accueil').textContent = 'Administration'; $('quitter').hidden = true; }
    if (e.acces) {
      document.title = `${e.groupe.nom}, annuaire`; $('titre').textContent = e.groupe.nom;
      $('chapo').replaceChildren(e.groupe.detail || 'Annuaire privé du groupe', ...(e.admin || e.nomme ? [role(e.site ? 'Administrateur' : 'Gestionnaire')] : [])); $('exporter').href = `${G}/export.csv`; $('exporter').hidden = vide;
    }
    if (moi) {
      const plusDe = (l, mot) => (l.length > 1 ? `${l.length} ${mot}s` : l[0]);
      $('mf-nom').textContent = `${moi.nom} ${moi.prenom}`; $('mf-detail').textContent = `${plusDe(moi.telephones.map((t) => t.affiche), 'numéro')}, ${plusDe(moi.emails, 'adresse')}`;
    }
    if (e.acces) {
      $('ge-wa').href = versWhatsApp(e.groupe, e.invitation); $('ge-moi').hidden = !e.createur; $('ge-fin').hidden = !e.createur;
      const r = e.reprise; $('iv-texte').textContent = r ? `Vous avez déjà une fiche dans ${r.groupe} : inutile de tout réécrire.` : 'Nom, numéros et e-mails : cela prend une minute.';
      $('ajouter').replaceChildren(...(r ? ['Reprendre ma fiche'] : [pictogramme('i-plus'), 'Ajouter ma fiche'])); $('deja').textContent = r ? 'Écrire une nouvelle fiche' : 'J’ai déjà une fiche';
    }
    if (e.acces) lister(); else $('liste').replaceChildren();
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
  return assistant($('inscription'), {
    fin: 'Ajouter ma fiche', bas: basInscription,
    etapes: [
      { t: 'Comment vous appelez-vous ?', c: 'Écrivez votre nom comme vous voulez le voir dans la liste.', cles: /^(nom|prenom)$/, contenu: [el('div', { class: 'champs' }, ...TEXTES.map((c) => champTexte(c, `in-${c.n}`)))] },
      { t: 'Comment vous joindre ?', c: 'Vous pouvez mettre plusieurs numéros et plusieurs adresses.', cles: /^(telephones|emails)\./, contenu: [el('div', { class: 'champs' }, inTel.bloc, inMail.bloc)] },
      { t: 'Créez votre code personnel', c: 'Il protège votre fiche : les autres membres ne peuvent pas la modifier sans lui.', cles: /^nouveauCode$/, contenu: [resume, champCode('nouveauCode', 'in-code', 'Votre code personnel', 'Au moins 6 caractères. Choisissez un code que vous retiendrez, différent du mot de passe de votre e-mail.', true)] }],
    avant: (n) => { if (n !== 3) return; const v = inValeurs(), garder = (l) => l.map((x) => x.trim()).filter(Boolean).join(', '); resume.replaceChildren(el('b', {}, `${v.nom.trim().toLocaleUpperCase('fr')} ${v.prenom.trim()}`), garder(v.telephones), el('br'), garder(v.emails)); },
    verifier: async () => { const r = await demander('POST', `${G}/verifier`, inValeurs()); return { erreurs: r.erreurs, message: r.doublon ? 'Si c’est votre fiche, choisissez « J’ai déjà une fiche » ci-dessous.' : '' }; },
    envoyer: async () => {
      afficher(await demander('POST', `${G}/fiche`, inValeurs())); inTel.poser([]); inMail.poser([]);
      return [el('h2', {}, 'Votre fiche est ajoutée'), el('p', {}, 'Le groupe peut maintenant vous joindre. Retenez votre code personnel : il sera demandé pour modifier votre fiche.'),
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
    zoneCode.hidden = !!etat.admin && !liee; zoneCode.querySelector('label').textContent = etat.admin ? 'Votre code personnel, pour mettre à jour vos autres groupes' : 'Votre code personnel, pour enregistrer'; $('ed-oubli').hidden = !etat.admin || mienne;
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
    try { afficher(await demander('POST', `${G}/gerer`, { codeActuel: $('ac-code').value })); $('activer').close(); $('ac-form').reset(); ouvrirGestion(); }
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
  $('gerer').addEventListener('click', () => { if (etat.admin) { ouvrirGestion(); return; } champsActiver(); $('ac-form').reset(); montrerErreurs($('ac-form')); $('activer').showModal(); $('ac-code').focus(); });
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
    if (location.hash) history.replaceState(null, '', location.pathname);     // l'invitation ne reste pas dans la barre d'adresse
    const d = depart; depart = null;
    try {
      if (pageAdmin) return await administration(d);
      if (!slug) {
        if (ancien) { const r = await demander('POST', '/api/entrer', { motdepasse: ancien }); location.replace(`/g/${r.slug}`); return; }       // premiers liens envoyés
        return await accueil(d);
      }
      let e = d || await demander('GET', `${G}/etat`);
      if (!e.acces && cle) e = (await demander('POST', '/api/entrer', { groupe: slug, invitation: cle })).etat;
      afficher(e); if (!e.acces) { $('co-groupe').value = slug; $('co-mdp').focus(); }
    } catch (e) {
      if (e.reseau) { $('patience').textContent = e.message; setTimeout(ouvrir, 5000); return; }
      cle = null; ancien = null;
      if (pageAdmin) { fermerSite(); montrerErreurs($('connexion-site'), e); return; }
      if (slug) { afficher({ acces: false }); $('co-groupe').value = slug; } else await accueil().catch(() => {});
      $('patience').hidden = true; montrerErreurs($('connexion'), e);
    }
  }
  window.addEventListener('hashchange', () => { if (/^#(code|invitation)=/.test(location.hash)) ouvrir(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) ouvrir(); });
  document.addEventListener('visibilitychange', async () => {                  // retour sur la page : liste à jour
    if (document.hidden || !etat.acces || document.querySelector('dialog[open]')) return;
    try { afficher(await demander('GET', `${G}/etat`)); } catch (e) { /* on garde la liste affichée */ }
  });
  ouvrir(); ronde();
})();
