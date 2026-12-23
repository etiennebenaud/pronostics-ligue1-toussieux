// ============================================================
// APP.JS — Logique principale (version propre, sans conflits)
// ============================================================

const APP = {
  db: null, joueurActif: null, joueurs: [],
  estAdmin: false, journeeActive: 1,
  ecouteurs: [], deferredInstall: null,
  autoRefreshTimer: null, // interval auto-refresh ESPN
  argentActif: false, // affichage des gains en € — désactivé par défaut
  saisonAffichee: null,  // null = saison courante
  listeSaisons: [],
  saisonEstCloturee: false, // true si la saison affichée est clôturée
  equipesL1: [],  // chargées dynamiquement depuis TheSportsDB
};

// ── Convertit un timestamp (ou Date) en valeur pour <input type="datetime-local">
// en utilisant l'heure LOCALE du navigateur (jamais UTC), pour éviter tout décalage
// horaire lors de la relecture par new Date(valeur) qui traite la chaîne comme locale.
function datetimeLocalValue(msOuDate) {
  if (!msOuDate) return '';
  const d = (msOuDate instanceof Date) ? msOuDate : new Date(msOuDate);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}


// ── Démarrage ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  console.log('DOMContentLoaded déclenché');
  document.documentElement.style.setProperty('--orange', CONFIG.theme.couleurPrimaire);
  document.documentElement.style.setProperty('--bleu',   CONFIG.theme.couleurSecondaire);
  document.documentElement.style.setProperty('--vert',   CONFIG.theme.couleurVert);
  // ── Appliquer le thème depuis config.js ────────────────────
  const nomApp  = CONFIG.theme.nomApp  || "Pronostics L1";
  const sousNom = CONFIG.theme.descriptionApp?.split(' · ')[0] || nomApp;

  // Titre principal header
  const h1El = document.querySelector('.app-header h1');
  if (h1El) h1El.textContent = nomApp;

  // Sous-titre (nom du groupe)
  const subEl = document.getElementById('app-subtitle');
  if (subEl) subEl.textContent = sousNom;

  // Titre login
  const loginTitleEl = document.getElementById('login-title');
  if (loginTitleEl) loginTitleEl.textContent = nomApp;

  // Titre de page (onglet navigateur)
  document.title = '⚽ ' + nomApp;

  // Meta PWA
  const metaTitleEl = document.getElementById('meta-app-title');
  if (metaTitleEl) metaTitleEl.setAttribute('content', nomApp);

  // Saison dans header
  const headerSaisonEl = document.getElementById('header-saison');
  if (headerSaisonEl) headerSaisonEl.textContent = CONFIG.saison;

  initFirebase();
  console.log('Après initFirebase - APP.db:', !!APP.db);

  // Restaurer session
  const savedAdmin = localStorage.getItem('pronostics_admin');
  const savedId    = localStorage.getItem('pronostics_joueur_id');
  if (savedAdmin === '1') { APP.estAdmin = true; await demarrerApp(); return; }
  if (savedId) {
    await initJoueurs();
    const j = APP.joueurs.find(j => j.id === savedId);
    if (j) { APP.joueurActif = j; await demarrerApp(); return; }
  }
  // Attacher les listeners du formulaire login
  document.getElementById('login-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    await traiterConnexion(document.getElementById('login-input').value.trim().toUpperCase());
  });
  document.getElementById('login-input')?.addEventListener('input', () => {
    document.getElementById('login-error')?.classList.remove('show');
  });

  afficherLogin();

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault(); APP.deferredInstall = e;
    const b = document.getElementById('install-banner');
    if (b) b.style.display = 'flex';
  });
  document.getElementById('btn-install')?.addEventListener('click', async () => {
    if (!APP.deferredInstall) return;
    APP.deferredInstall.prompt();
    const { outcome } = await APP.deferredInstall.userChoice;
    if (outcome === 'accepted') document.getElementById('install-banner').style.display = 'none';
  });
  document.getElementById('btn-close-install')?.addEventListener('click', () => {
    document.getElementById('install-banner').style.display = 'none';
  });
});

function initFirebase() {
  try {
    // Vérifier si une app Firebase existe déjà
    const existingApp = firebase.apps && firebase.apps.length > 0
      ? firebase.apps[0]
      : firebase.initializeApp(CONFIG.firebase);
    APP.db = firebase.firestore();
    APP.db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
    console.log('Firebase OK - db:', !!APP.db);
  } catch(e) {
    console.error('Firebase init error:', e);
    // Tenter de récupérer l'app existante
    try {
      APP.db = firebase.firestore();
      console.log('Firebase récupéré - db:', !!APP.db);
    } catch(e2) {
      console.error('Firebase récupération impossible:', e2);
    }
  }
}

// ── Login ────────────────────────────────────────────────────
function afficherLogin() {
  console.log('afficherLogin appelé');
  document.getElementById('section-login').style.display = 'flex';
  document.getElementById('section-app').style.display   = 'none';
  setTimeout(() => document.getElementById('login-input')?.focus(), 100);
}


async function traiterConnexion(code) {
  console.log('traiterConnexion:', code, '| APP.db:', !!APP.db);
  if (!code) return;

  // Guard : si Firebase pas initialisé, réessayer
  if (!APP.db) {
    console.warn('APP.db null, réinitialisation Firebase...');
    initFirebase();
    if (!APP.db) {
      showToast('Erreur de connexion Firebase. Rechargez la page.', 'error');
      return;
    }
  }

  if (code === CONFIG.codeAdmin.toUpperCase()) {
    APP.estAdmin = true; APP.joueurActif = null;
    localStorage.setItem('pronostics_admin', '1');
    localStorage.removeItem('pronostics_joueur_id');
    await demarrerApp(); showToast('Mode admin activé 🔧', 'warning'); return;
  }
  await initJoueurs();
  console.log('Joueurs chargés:', APP.joueurs.length, APP.joueurs.map(j=>j.code));
  const joueur = APP.joueurs.find(j => j.code.toUpperCase() === code);
  if (joueur) {
    APP.joueurActif = joueur; APP.estAdmin = false;
    localStorage.setItem('pronostics_joueur_id', joueur.id);
    localStorage.removeItem('pronostics_admin');
    await demarrerApp(); return;
  }
  const err = document.getElementById('login-error');
  if (err) { err.textContent = '❌ Code incorrect.'; err.classList.add('show'); }
  const inp = document.getElementById('login-input');
  if (inp) { inp.value = ''; inp.focus(); }
}

// ── App principale ────────────────────────────────────────────
async function demarrerApp() {
  if (APP.joueurs.length === 0) await initJoueurs();
  document.getElementById('section-login').style.display = 'none';
  document.getElementById('section-app').style.display   = 'block';

  const btnAdmin = document.getElementById('tab-admin-btn');
  if (btnAdmin) {
    if (APP.estAdmin) {
      btnAdmin.removeAttribute('style');
    } else {
      btnAdmin.setAttribute('style', 'display:none !important');
    }
  }

  const banner = document.getElementById('user-banner');
  if (banner) {
    const jo = APP.joueurActif;
    banner.innerHTML = jo
      ? `<div class="user-avatar">${jo.emoji}</div>
         <div class="user-info"><div class="user-name">${jo.nom}</div><div class="user-team">${jo.equipe||''}</div></div>
         <div style="display:flex;gap:8px;align-items:center;margin-left:auto">
           <a href="regles_toussipronos.pdf" target="_blank"
             style="display:flex;align-items:center;gap:5px;font-size:12px;font-weight:500;
                    color:rgba(255,255,255,0.75);text-decoration:none;padding:6px 10px;
                    background:rgba(255,255,255,0.1);border-radius:8px;
                    border:1px solid rgba(255,255,255,0.15);transition:all .2s;white-space:nowrap"
             onmouseover="this.style.background='rgba(255,255,255,0.18)'"
             onmouseout="this.style.background='rgba(255,255,255,0.1)'">
             📖 Règles
           </a>
           <button class="btn-logout" onclick="deconnexion()">Se déconnecter</button>
         </div>`
      : `<div class="user-avatar">🔧</div>
         <div class="user-info"><div class="user-name">Administrateur</div><div class="user-team">Mode admin</div></div>
         <div style="display:flex;gap:8px;align-items:center;margin-left:auto">
           <a href="regles_toussipronos.pdf" target="_blank"
             style="display:flex;align-items:center;gap:5px;font-size:12px;font-weight:500;
                    color:rgba(255,255,255,0.75);text-decoration:none;padding:6px 10px;
                    background:rgba(255,255,255,0.1);border-radius:8px;
                    border:1px solid rgba(255,255,255,0.15);transition:all .2s;white-space:nowrap"
             onmouseover="this.style.background='rgba(255,255,255,0.18)'"
             onmouseout="this.style.background='rgba(255,255,255,0.1)'">
             📖 Règles
           </a>
           <button class="btn-logout" onclick="deconnexion()">Se déconnecter</button>
         </div>`;
  }
  APP.journeeActive  = CONFIG.regles.journeeDefaut > 0 ? CONFIG.regles.journeeDefaut : 1;
  APP.saisonAffichee = saisonKey(CONFIG.saison);
  // La saison courante n'est jamais clôturée par définition
  APP.saisonEstCloturee = false;

  // Charger le réglage "argent en jeu" (désactivé par défaut) et écouter les changements
  try {
    const argentSnap = await APP.db.collection('config').doc('general').get();
    APP.argentActif = argentSnap.exists ? (argentSnap.data().argentActif === true) : false;
    APP.penaliteRetardActive = (argentSnap.exists && typeof argentSnap.data().penaliteRetardActive === 'boolean')
      ? argentSnap.data().penaliteRetardActive : (CONFIG.regles.penaliteRetardActive === true);
  } catch(e) { APP.argentActif = false; APP.penaliteRetardActive = (CONFIG.regles.penaliteRetardActive === true); }
  // Écouteur dédié et permanent (PAS dans APP.ecouteurs, qui est vidé à chaque changement d'onglet)
  if (APP._argentUnsub) APP._argentUnsub();
  APP._argentUnsub = APP.db.collection('config').doc('general').onSnapshot(snap => {
    const nouvelleValeur = snap.exists ? (snap.data().argentActif === true) : false;
    const nouvellePen = (snap.exists && typeof snap.data().penaliteRetardActive === 'boolean')
      ? snap.data().penaliteRetardActive : (CONFIG.regles.penaliteRetardActive === true);
    if (nouvelleValeur !== APP.argentActif || nouvellePen !== APP.penaliteRetardActive) {
      APP.argentActif = nouvelleValeur;
      APP.penaliteRetardActive = nouvellePen;
      // Re-render l'onglet actif pour refléter le changement immédiatement
      const activeTab = document.querySelector('.nav-tab.active')?.dataset?.tab;
      if (activeTab) chargerTab(activeTab);
    }
  });

  await chargerListeSaisons();
  await initialiserSaison(APP.saisonAffichee);
  // Charger les équipes en arrière-plan (non-bloquant)
  fetchEquipesSaison(saisonApiFormat(CONFIG.saison))
    .then(eq => { if (eq && eq.length > 0) APP.equipesL1 = eq; })
    .catch(() => {}); // silencieux si indispo
  // Détection automatique : Résultats si un match de la journée active se joue
  // dans moins de 24h (et que tout n'est pas déjà passé), sinon Grille.
  let onglet = 'grille';
  try {
    const etat = await detecterEtatDemarrage();
    APP.journeeActive = etat.journee;
    onglet = etat.onglet;
  } catch(e) {
    APP.journeeActive = CONFIG.regles.journeeDefaut > 0 ? CONFIG.regles.journeeDefaut : 1;
  }
  const jBadge = document.getElementById('header-journee-badge');
  if (jBadge) jBadge.textContent = 'J.' + APP.journeeActive;
  chargerTab(onglet);
  verifierMessageFinJournee().catch(e => console.warn('verifierMessageFinJournee', e));
}

function deconnexion() {
  APP.ecouteurs.forEach(fn => fn()); APP.ecouteurs = [];
  // Arrêter l'auto-refresh ESPN si on quitte Résultats
  if (APP.autoRefreshTimer) {
    clearInterval(APP.autoRefreshTimer);
    APP.autoRefreshTimer = null;
  }
  if (APP._argentUnsub) { APP._argentUnsub(); APP._argentUnsub = null; }
  APP.joueurActif = null; APP.estAdmin = false; APP.joueurs = [];
  localStorage.removeItem('pronostics_joueur_id');
  localStorage.removeItem('pronostics_admin');
  afficherLogin();
}

// ── Navigation ────────────────────────────────────────────────
function chargerTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabId));
  document.querySelectorAll('.tab-content').forEach(s => s.classList.toggle('active', s.id === 'tab-' + tabId));
  APP.ecouteurs.forEach(fn => fn()); APP.ecouteurs = [];
  // Arrêter l'auto-refresh ESPN si on quitte Résultats
  if (APP.autoRefreshTimer) {
    clearInterval(APP.autoRefreshTimer);
    APP.autoRefreshTimer = null;
  }
  const fns = { grille: chargerGrille, resultats: chargerResultats, classement: chargerClassement,
                bonus: chargerBonus, profil: chargerProfil, admin: chargerAdmin, palmares: chargerPalmares };
  fns[tabId]?.();
}
document.querySelectorAll('.nav-tab').forEach(tab => tab.addEventListener('click', () => chargerTab(tab.dataset.tab)));

// ── Admin ────────────────────────────────────────────────────
function chargerAdmin() {
  // Construire les options de la liste déroulante journées
  const nbJ = CONFIG.nbJournees;
  const optionsJournees = Array.from({length: nbJ}, (_, i) => {
    const j = i + 1;
    const isCourante = j === APP.journeeActive;
    return `<option value="${j}" ${isCourante ? 'selected' : ''}>
      Journée ${j}${isCourante ? ' (courante)' : ''}
    </option>`;
  }).join('');

  document.getElementById('tab-admin').innerHTML = `
    <div style="padding:16px">

      <!-- ── Journée ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:12px">📅 Gestion d'une journée</div>

        <label class="profil-label">Sélectionner la journée</label>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:12px">
          <select id="admin-select-journee"
            onchange="adminMettreAJourBoutonJournee()"
            style="flex:1;padding:10px 12px;border:2px solid var(--color-border-primary);
                   border-radius:10px;font-size:14px;font-weight:500;
                   background:var(--color-background-primary);
                   color:var(--color-text-primary);outline:none;cursor:pointer">
            ${optionsJournees}
          </select>
          <button onclick="adminNaviguerVersJournee()"
            style="background:var(--bleu-l);color:var(--bleu);border:none;
                   border-radius:8px;padding:10px 12px;font-size:12px;
                   font-weight:500;cursor:pointer;white-space:nowrap">
            🎯 Aller à cette journée
          </button>
        </div>

        <button class="btn-primary" id="btn-gerer-journee"
          onclick="adminOuvrirJourneeSelectionnee()"
          style="width:100%;margin-bottom:4px">
          ✏️ Gérer la Journée ${APP.journeeActive}
        </button>
        <p class="text-sm text-muted">
          Saisir / modifier les matchs, dates, scores et deadline.
        </p>
      </div>

      <!-- ── Calendrier ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">🔄 Calendrier & équipes</div>
        <button class="btn-primary" onclick="ouvrirCalendrierAdmin()" style="width:100%;margin-bottom:8px">
          📡 Charger depuis TheSportsDB
        </button>
        <p class="text-sm text-muted" style="margin-bottom:10px">Charge les matchs et scores pour une plage de journées.</p>
        <div style="background:var(--color-background-secondary);border-radius:var(--border-radius-md);
                    padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div>
            <p style="font-size:12px;font-weight:500;color:var(--color-text-primary);margin:0 0 2px">
              Équipes ${CONFIG.saison}
            </p>
            <p style="font-size:11px;color:var(--color-text-secondary);margin:0">
              ${APP.equipesL1.length > 0
                ? APP.equipesL1.slice(0,3).join(', ') + (APP.equipesL1.length > 3 ? ` +${APP.equipesL1.length-3}` : '')
                : 'Non chargées'}
            </p>
          </div>
          <button id="btn-refresh-equipes" onclick="rafraichirEquipes().then(()=>chargerAdmin())"
            style="background:var(--bleu-l);color:var(--bleu);border:none;
                   border-radius:var(--border-radius-md);padding:7px 10px;
                   font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap;flex-shrink:0">
            🔄 Rafraîchir
          </button>
        </div>
      </div>

      <!-- ── Joueurs ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">👥 Joueurs</div>
        <button class="btn-primary" onclick="chargerAdminJoueurs()" style="width:100%;margin-bottom:4px">
          👥 Gérer les joueurs (${APP.joueurs.length} actif${APP.joueurs.length>1?'s':''})
        </button>
        <p class="text-sm text-muted">Ajouter, modifier ou retirer des participants.</p>
      </div>

      <!-- ── Messages de fin de journée ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">💬 Messages de fin de journée</div>
        <p class="text-sm text-muted" style="margin-bottom:10px">
          Un message est tiré au sort selon le classement de chacun à la fin de chaque journée. Un message par ligne, autant que vous voulez par catégorie.
        </p>
        <div id="zone-messages-classement"><div class="loading"><div class="spinner"></div></div></div>
        <button class="btn-primary mt-8" onclick="sauverMessagesClassement()" style="width:100%">💾 Enregistrer les messages</button>
      </div>

      <!-- ── Rafraîchir les horaires (toutes journées à venir) ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">🕐 Horaires des matchs</div>
        <button class="btn-secondary" id="btn-refresh-horaires" onclick="rafraichirHorairesTouteSaison()" style="width:100%">
          🔄 Rafraîchir les horaires
        </button>
        <p class="text-sm text-muted">
          Met à jour date/heure de tous les matchs des journées pas encore jouées, en cas de changement TV.
          Ne touche jamais aux noms d'équipe, à l'ordre, ni aux pronostics déjà soumis. Les scores ne sont pas concernés (voir "Rafraîchir les scores" dans Résultats).
        </p>
      </div>

      <!-- ── Argent en jeu ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">💰 Argent en jeu</div>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;
                      padding:10px 12px;background:var(--color-background-secondary);
                      border-radius:var(--border-radius-md);cursor:pointer">
          <span style="font-size:13px;font-weight:500">
            Afficher les gains en € aux joueurs
          </span>
          <input type="checkbox" id="admin-argent-actif" ${APP.argentActif ? 'checked' : ''}
            onchange="toggleArgentActif(this.checked)"
            style="width:20px;height:20px;cursor:pointer">
        </label>
        <p class="text-sm text-muted mt-8">
          ${APP.argentActif
            ? 'Les gains (mise, 1er/2e/3e) sont visibles par tous les joueurs.'
            : 'Désactivé par défaut : seuls les points sont affichés, aucune somme d\'argent n\'apparaît dans l\'app.'}
          Ce réglage s'applique instantanément à tout le monde.
        </p>
      </div>

      <!-- ── Règles soumissions tardives ── -->
      <div class="card" style="margin-bottom:12px">
        <div class="card-title" style="margin-bottom:8px">⚙️ Règles soumissions tardives</div>
        <label class="profil-label">Points pour non-soumis</label>
        <select class="profil-input" id="admin-sans-prono" style="margin-bottom:10px"
          onchange="sauverRegleSansProno(this.value)">
          <option value="demi_minimum" ${CONFIG.regles.sansPronostic==='demi_minimum'?'selected':''}>
            Moitié du minimum (recommandé)
          </option>
          <option value="demi_moyenne" ${CONFIG.regles.sansPronostic==='demi_moyenne'?'selected':''}>
            Moitié de la moyenne
          </option>
          <option value="zero" ${CONFIG.regles.sansPronostic==='zero'?'selected':''}>
            0 point
          </option>
        </select>
        <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;
                      padding:10px 12px;background:var(--color-background-secondary);
                      border-radius:var(--border-radius-md);cursor:pointer;margin-bottom:6px">
          <span style="font-size:13px;font-weight:500">Activer la pénalité de retard</span>
          <input type="checkbox" id="admin-penalite-active" ${penaliteRetardActive() ? 'checked' : ''}
            onchange="togglePenaliteRetard(this.checked)"
            style="width:20px;height:20px;cursor:pointer">
        </label>
        <p class="text-sm text-muted" style="margin:0 0 10px">
          ${penaliteRetardActive()
            ? 'Active : les retards au-delà des retards offerts retirent des points.'
            : 'Désactivée : un retard ne retire aucun point (les matchs déjà joués restent à 0 pt). Les réglages ci-dessous sont sans effet.'}
          S'applique instantanément à tout le monde, y compris aux soumissions tardives déjà enregistrées.
        </p>
        <div style="${penaliteRetardActive() ? '' : 'opacity:.5'}">
        <label class="profil-label">Pénalité retard (pts)</label>
        <input type="number" class="profil-input" id="admin-penalite"
          value="${CONFIG.regles.penaliteRetard}" max="0" min="-20"
          style="margin-bottom:10px"
          onchange="sauverPenalite(parseInt(this.value))">
        <label class="profil-label">Retards offerts par joueur et par saison</label>
        <input type="number" class="profil-input" id="admin-retards-offerts"
          value="${CONFIG.regles.retardsSansPenalite ?? 0}" min="0" max="10"
          style="margin-bottom:10px"
          onchange="sauverRetardsOfferts(parseInt(this.value))">
        <button class="btn-secondary" id="btn-recalc-retards" onclick="recalculerPenalitesRetard()" style="width:100%;margin-bottom:6px">
          🔁 Recalculer les pénalités de retard
        </button>
        <p class="text-sm text-muted" style="margin:0 0 10px">
          Applique la règle (retards offerts, puis pénalité) à toutes les soumissions tardives déjà enregistrées. À lancer après un changement de règle.
        </p>
        </div>
        <div id="resultat-recalc-retards"></div>
        <label class="profil-label">Délai réouverture (heures)</label>
        <input type="number" class="profil-input" id="admin-delai-reouverture"
          value="${CONFIG.regles.delaiReouvretureHeures}" min="1" max="72"
          onchange="sauverDelaiReouverture(parseInt(this.value))">
        <p class="text-sm text-muted mt-8">
          Ces réglages s'appliquent à toutes les journées. Modifiez aussi config.js pour les rendre permanents.
        </p>
      </div>

      <!-- ── Saison ── -->
      <div class="card">
        <div class="card-title" style="margin-bottom:8px">🏁 Clôturer une saison</div>
        <label class="profil-label">Sélectionner la saison à clôturer</label>
        <select id="admin-select-cloture" class="profil-input" style="margin-bottom:10px">
          ${(APP.listeSaisons && APP.listeSaisons.length > 0
            ? APP.listeSaisons
            : [saisonKey(CONFIG.saison)]
          ).map(k =>
            '<option value="' + k + '">' + saisonLabel(k)
            + (k === saisonKey(CONFIG.saison) ? ' (courante)' : '') + '</option>'
          ).join('')}
        </select>
        <button onclick="confirmerClotureSaisonSelectionnee()"
          style="width:100%;padding:12px;background:#C00000;color:white;border:none;
                 border-radius:10px;font-size:14px;font-weight:500;cursor:pointer">
          🏁 Clôturer la saison sélectionnée
        </button>
        <p class="text-sm text-muted" style="margin-top:4px">
          Archive la saison et calcule le palmarès final. Action irréversible.
        </p>
      </div>

    </div>`;
  chargerMessagesClassementAdmin();
}

// Met à jour le texte du bouton quand on change la sélection
function adminMettreAJourBoutonJournee() {
  const sel = document.getElementById('admin-select-journee');
  const btn = document.getElementById('btn-gerer-journee');
  if (sel && btn) {
    btn.textContent = `✏️ Gérer la Journée ${sel.value}`;
  }
}

// Navigue vers la journée sélectionnée dans la Grille
function adminNaviguerVersJournee() {
  const sel = document.getElementById('admin-select-journee');
  if (!sel) return;
  APP.journeeActive = parseInt(sel.value);
  const badge = document.getElementById('header-journee-badge');
  if (badge) badge.textContent = `J.${APP.journeeActive}`;
  chargerTab('grille');
}

// Ouvre le gestionnaire pour la journée sélectionnée dans la liste
function adminOuvrirJourneeSelectionnee() {
  const sel = document.getElementById('admin-select-journee');
  const j   = sel ? parseInt(sel.value) : APP.journeeActive;
  APP.journeeActive = j;
  ouvrirAdminJournee();
}


// ── Grille ────────────────────────────────────────────────────
function chargerGrille() {
  document.getElementById('tab-grille').innerHTML = `
    <div style="padding:16px">
      <div id="bonus-reminder-banner"></div>
      <div class="journee-nav">
        <button onclick="changerJournee(-1)" ${APP.journeeActive<=1?'disabled':''}>‹</button>
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px;position:relative">
          <div onclick="toggleSelectJournee()" id="journee-display"
            style="font-size:14px;font-weight:700;color:white;cursor:pointer;
                   display:flex;align-items:center;gap:6px;padding:4px 8px;
                   border-radius:8px;background:rgba(255,255,255,0.1)">
            <span id="journee-display-text">Journée ${APP.journeeActive}</span>
            <span style="font-size:10px;opacity:0.7">▾</span>
          </div>
          <div id="journee-dropdown" style="display:none;position:absolute;top:32px;
               background:#1F4E79;border-radius:10px;
               box-shadow:0 4px 20px rgba(0,0,0,0.4);z-index:200;
               max-height:240px;overflow-y:auto;min-width:140px;
               border:1px solid rgba(255,255,255,0.15)">
            ${genOptionsJourneesHTML(APP.journeeActive, CONFIG.nbJournees)}
          </div>
          <div class="journee-deadline" id="deadline-label">Chargement...</div>
        </div>
        <button onclick="changerJournee(1)" ${APP.journeeActive>=CONFIG.nbJournees?'disabled':''}>›</button>
      </div>
      <div class="statut-bar" id="statut-bar"></div>
      <div id="grille-matchs"><div class="loading"><div class="spinner"></div>Chargement...</div></div>
      <div id="btn-soumettre-container"></div>
    </div>`;
  const unsub = dbSaison('journees', `j${APP.journeeActive}`)
    .onSnapshot(snap => renderGrille(APP.journeeActive, snap.exists ? snap.data() : {}));
  APP.ecouteurs.push(unsub);
  injecterBanniereBonus();
}

// ── Bannière de rappel bonus (haut de la Grille) ────────────────
// Affichée uniquement tant qu'il reste du temps et que le joueur n'a pas
// encore soumis ses pronostics de fin de saison. Silencieuse une fois le
// délai dépassé (l'onglet Bonus affiche alors le message "trop tard").
async function injecterBanniereBonus() {
  const zone = document.getElementById('bonus-reminder-banner');
  if (!zone || !APP.joueurActif) return;
  try {
    const [bonusSnap, deadlineBonus] = await Promise.all([
      dbSaison('bonus', 'saison').get(),
      recupererDeadlineBonus(),
    ]);
    const bonusData = bonusSnap.exists ? bonusSnap.data() : {};
    const dejaSoumis = !!bonusData[APP.joueurActif.id + '_soumis'];
    const delaiDepasse = deadlineBonus && Date.now() >= deadlineBonus;

    if (dejaSoumis || delaiDepasse) { zone.innerHTML = ''; return; }

    const deadlineTxt = deadlineBonus
      ? new Date(deadlineBonus).toLocaleString('fr-FR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })
      : null;

    zone.innerHTML = '<div onclick="chargerTab(\'bonus\')" style="cursor:pointer;'
      + 'background:var(--or-l);border:1px solid var(--or);border-radius:10px;'
      + 'padding:10px 12px;margin-bottom:12px;display:flex;align-items:center;gap:8px">'
      + '<span style="font-size:18px">🏆</span>'
      + '<span style="font-size:12px;color:#5A4300;line-height:1.4;flex:1">'
      + '<strong>Pronostics de fin de saison à compléter</strong><br>'
      + 'Avant le début de la Journée ' + CONFIG.regles.bonusSaisonAvantJournee
      + (deadlineTxt ? ' (' + deadlineTxt + ')' : '') + '. On y va →'
      + '</span></div>';
  } catch(e) { zone.innerHTML = ''; }
}

function genOptionsJournees(active, total) {
  let opts = '';
  for (let i = 1; i <= total; i++) {
    opts += '<option value="' + i + '"' + (i === active ? ' selected' : '') + '>'
          + 'Journée ' + i + '</option>';
  }
  return opts;
}

function genOptionsJourneesHTML(active, total) {
  let html = '';
  for (let i = 1; i <= total; i++) {
    const bg = (i === active) ? 'rgba(255,255,255,0.18)' : 'transparent';
    const fw = (i === active) ? '700' : '400';
    html += '<div onclick="allerJournee(' + i + ')" class="dd-journee-item"'
          + ' style="padding:8px 16px;cursor:pointer;font-size:13px;'
          + 'font-weight:' + fw + ';color:white;background:' + bg + ';white-space:nowrap">'
          + 'Journée ' + i + '</div>';
  }
  return html;
}


function toggleSelectJournee() {
  const dd = document.getElementById('journee-dropdown');
  if (!dd) return;
  const isOpen = dd.style.display !== 'none';
  dd.style.display = isOpen ? 'none' : 'block';
  // Scroller sur la journée active
  if (!isOpen) {
    const items = dd.querySelectorAll('div');
    if (items[APP.journeeActive - 1]) {
      items[APP.journeeActive - 1].scrollIntoView({ block: 'center' });
    }
  }
  // Fermer si clic ailleurs
  if (!isOpen) {
    setTimeout(() => {
      document.addEventListener('click', function closeDD(e) {
        const dd2 = document.getElementById('journee-dropdown');
        const btn = document.getElementById('journee-display');
        if (dd2 && btn && !dd2.contains(e.target) && !btn.contains(e.target)) {
          dd2.style.display = 'none';
          document.removeEventListener('click', closeDD);
        }
      });
    }, 10);
  }
}

function allerJournee(j) {
  // Fermer le dropdown
  const dd = document.getElementById('journee-dropdown');
  if (dd) dd.style.display = 'none';
  if (j >= 1 && j <= CONFIG.nbJournees && j !== APP.journeeActive) {
    APP.journeeActive = j;
    const badge = document.getElementById('header-journee-badge');
    if (badge) badge.textContent = 'J.' + j;
    chargerTab('grille');
  }
}

function changerJournee(d) {
  const n = APP.journeeActive + d;
  if (n >= 1 && n <= CONFIG.nbJournees) { APP.journeeActive = n; chargerTab('grille'); }
}


// ── Points par défaut pour les non-soumis ────────────────────
// Appelé après clôture d'une journée, pour les joueurs sans soumission
// ── Départage à points égaux : validation la plus tôt gagne ────
// (heure + jour de soumission de la grille, via statuts[joueurId].soumisAt).
// Les joueurs n'ayant pas soumis passent après tous ceux qui ont soumis,
// à points égaux entre eux.
function comparerAvecDepartage(ptsMap, statutsMap) {
  return (a, b) => {
    const diff = (ptsMap[b.id] || 0) - (ptsMap[a.id] || 0);
    if (diff !== 0) return diff;
    const soumisA = statutsMap?.[a.id]?.soumisAt;
    const soumisB = statutsMap?.[b.id]?.soumisAt;
    if (soumisA == null && soumisB == null) return 0;
    if (soumisA == null) return 1;
    if (soumisB == null) return -1;
    return soumisA - soumisB; // le plus petit timestamp (= soumis le plus tôt) d'abord
  };
}

// ── Bonus "8 ou 9 bons pronos sur 9" ────────────────────────────
// "Bon" au sens large : bon sens (3 pts) OU score exact (5/7 pts), donc
// tout match où calculerPoints() renvoie un total strictement positif.
// Ne s'applique que si TOUS les matchs de la journée ont un score connu
// (sinon on ne peut pas encore savoir si le seuil est atteint).
// Renvoie { nbBons, nbJoues, bonusObtenu, ptsBonus } pour un joueur donné.
function calculerBonusJournee(prono, matchs) {
  let nbBons = 0, nbJoues = 0;
  matchs.forEach((match, idx) => {
    if (!match.scoreReel) return;
    nbJoues++;
    const p = prono?.[idx];
    if (!p) return;
    const pts = calculerPoints(p, match.scoreReel);
    if (pts && pts > 0) nbBons++;
  });
  const tousJoues = matchs.length > 0 && nbJoues === matchs.length;
  const bonusObtenu = tousJoues && nbBons >= (CONFIG.bareme.bonusJourneeSeuil || 8);
  return {
    nbBons, nbJoues, tousJoues, bonusObtenu,
    ptsBonus: bonusObtenu ? (CONFIG.bareme.bonusJourneePoints || 10) : 0,
  };
}

// Points offerts par l'admin à un joueur arrivé en cours de saison : X pts pour chaque
// journée jusqu'à la journée N (incluse) où il n'a pas de pronostics. Renvoie null sinon.
function ptsOffertsJournee(jo, numJournee) {
  const pts = Number(jo?.ptsOffertsParJournee);
  const jusqua = Number(jo?.ptsOffertsJusquaJournee);
  if (!(pts > 0) || !(jusqua >= 1)) return null;
  return numJournee <= jusqua ? pts : null;
}

function calculerPointsDefaut(totauxSoumettants) {
  const regle = CONFIG.regles.sansPronostic || 'demi_minimum';
  const pts   = Object.values(totauxSoumettants).filter(p => p > 0);
  if (pts.length === 0) return 0;
  switch (regle) {
    case 'zero':
      return 0;
    case 'demi_moyenne':
      return Math.round((pts.reduce((a,b) => a+b, 0) / pts.length) / 2);
    case 'demi_minimum':
    default:
      return Math.round(Math.min(...pts) / 2);
  }
}

// ── Vérifier si un match est déjà joué (basé sur timestamp) ──
// ── État d'un match d'après les données enregistrées ────────────
//  'termine'  : score FINAL enregistré (ESPN une fois le match fini, ou saisie admin)
//  'en_cours' : score en direct (scoreEnCours), ou match commencé dont le score n'a
//               pas encore été récupéré (dans les 3 h qui suivent le coup d'envoi)
//  null       : match pas encore commencé (ou état inconnu)
// Un match EN COURS a déjà un score (provisoire) : « avoir un score » ne suffit donc
// pas à dire qu'un match est terminé.
function etatMatch(m) {
  if (!m) return null;
  if (m.scoreReel && m.scoreEnCours !== true) return 'termine';
  if (m.scoreEnCours === true) return 'en_cours';
  const t = m.timestamp, now = Date.now();
  if (t && now >= t && now < t + 3 * 3600000) return 'en_cours';
  return null;
}
function matchTermine(m) { return etatMatch(m) === 'termine'; }

function matchDejaJoue(match) {
  if (!match.timestamp) return false;
  return Date.now() > match.timestamp;
}

// ── Vérifier si une réouverture est encore possible ──────────
function peutReouvrir(deadline) {
  if (!deadline) return false;
  const delaiMs = (CONFIG.regles.delaiReouvretureHeures || 24) * 3600000;
  return Date.now() < deadline + delaiMs;
}

// ── Vérifier si une soumission est tardive ───────────────────
function estSoumissionTardive(deadline) {
  if (!deadline) return false;
  return Date.now() > deadline;
}

function renderGrille(j, data) {
  const matchs = data.matchs || genererMatchsVides();

  // Reconstruire soumissions : supporte les deux formats
  // Format correct (imbriqué) : { soumissions: { etienne: {...} } }
  // Format legacy (plat) : { 'soumissions.etienne': {...} }
  let soumissions = data.soumissions || {};
  if (Object.keys(soumissions).length === 0) {
    // Chercher les champs plats "soumissions.xxx"
    Object.keys(data).forEach(key => {
      if (key.startsWith('soumissions.')) {
        const joueurId = key.replace('soumissions.', '');
        soumissions[joueurId] = data[key];
      }
    });
  }
  const deadline = data.deadline || null;
  const now = Date.now();
  let saisieOuverte = true, deadlineLabel = 'Saisie ouverte';
  if (deadline) {
    const diff = deadline - now;
    if (diff <= 0) { saisieOuverte = false; deadlineLabel = '⛔ Saisie fermée'; }
    else if (diff < 3600000) deadlineLabel = `⏰ Fermeture dans ${Math.floor(diff/60000)} min`;
    else deadlineLabel = `⏰ Fermeture dans ${Math.floor(diff/3600000)}h`;
  }
  const dl = document.getElementById('deadline-label');
  if (dl) dl.textContent = deadlineLabel;

  const sb = document.getElementById('statut-bar');
  if (sb) sb.innerHTML = APP.joueurs.map(jo => {
    const soumis   = !!soumissions[jo.id];
    const statut2  = data.statuts?.[jo.id];
    const tardif2  = statut2?.tardif === true;
    const joker2   = statut2?.joker  === true;
    const cls      = soumis ? (tardif2 ? 'en-cours' : 'soumis') : '';
    const label    = soumis
      ? (joker2 ? ' 🃏' : '') + (tardif2 ? ' ⚠️' : ' ✓')
      : '';
    return '<div class="statut-joueur ' + cls + '"><div class="statut-dot"></div>'
      + jo.emoji + ' ' + jo.nom.split(' ')[0] + label + '</div>';
  }).join('');

  const monId = APP.joueurActif?.id;
  const jaiSoumis  = monId ? !!soumissions[monId] : false;
  const peutVoir   = APP.estAdmin || jaiSoumis;
  // Lecture seule si saison CLÔTURÉE (pas juste si différente de la courante)
  // Une saison non courante mais non clôturée reste modifiable
  const saisonRO = APP.saisonEstCloturee === true;

  // ── Réouverture tardive pour non-soumis ─────────────────
  const tardif       = deadline ? estSoumissionTardive(deadline) : false;
  const peutRouvrir  = deadline ? peutReouvrir(deadline) : true;
  const modeRetard   = tardif && peutRouvrir && !jaiSoumis && !!monId;

  const mc = document.getElementById('grille-matchs');
  if (!mc) return;
  const nowGrille = Date.now();
  // Une mise à jour temps réel du document (score en direct toutes les minutes,
  // soumission d'un autre joueur...) reconstruit TOUS les champs de la grille et
  // effaçait ce que le joueur était en train de saisir. On met donc de côté les
  // champs éditables non vides (et le champ actif) pour les remettre juste après.
  const saisieEnCours = {};
  mc.querySelectorAll('.score-input:not([readonly])').forEach(inp => {
    if (inp.value !== '') saisieEnCours[inp.id] = inp.value;
  });
  const idChampActif = (document.activeElement && mc.contains(document.activeElement))
    ? document.activeElement.id : null;

  mc.innerHTML = matchs.map((match, idx) => {
    const sr = match.scoreReel || null;
    const pts = (prono, reel) => reel ? calculerPoints(prono, reel) : null;
    // En mode retard : saisie autorisée uniquement sur matchs futurs
  const locked = jaiSoumis || (!saisieOuverte && !modeRetard) || saisonRO;
    const monProno = soumissions[monId]?.[idx] || { dom:'', ext:'' };
    const mesPoints = monId && sr ? calculerPoints(monProno, sr) : null;

    // En mode retard : match passé = forcément verrouillé (0 pt)
    const matchPasse   = modeRetard && matchDejaJoue(match);

    // Réouverture admin d'un match spécifique : reste modifiable jusqu'à 1h avant le coup d'envoi,
    // même si la journée est déjà verrouillée dans son ensemble
    const reouvertActif = !saisonRO && match.reouvert === true
      && match.timestamp && nowGrille < (match.timestamp - 3600000);

    const lockedMatch  = (locked || matchPasse) && !reouvertActif;
    const modifBtn = (reouvertActif && locked)
      ? '<button onclick="sauverPronoMatchReouvert(' + j + ',' + idx + ')"'
        + ' style="margin-left:6px;font-size:11px;background:var(--or);color:white;border:none;'
        + 'border-radius:6px;padding:5px 9px;cursor:pointer;font-weight:500;white-space:nowrap">'
        + '💾 Enregistrer</button>'
      : '';
    const badgeRouvert = (reouvertActif && locked)
      ? '<div style="font-size:10px;color:var(--or);font-weight:600;margin-top:2px">🔓 Rouvert par l\'admin</div>'
      : '';
    const inputs = monId ? '<div class="score-inputs">'
      + '<input type="number" min="0" max="20" class="score-input ' + (lockedMatch?'locked':'') + '"'
      + ' id="sc-' + idx + '-dom" value="' + (monProno.dom!==''?monProno.dom:'') + '"'
      + (lockedMatch?' readonly':'') + ' onchange="sauverPronoTemp(' + idx + ')" placeholder="—">'
      + '<span class="score-separator">-</span>'
      + '<input type="number" min="0" max="20" class="score-input ' + (lockedMatch?'locked':'') + '"'
      + ' id="sc-' + idx + '-ext" value="' + (monProno.ext!==''?monProno.ext:'') + '"'
      + (lockedMatch?' readonly':'') + ' onchange="sauverPronoTemp(' + idx + ')" placeholder="—">'
      + modifBtn
      + (matchPasse ? '<span style="font-size:10px;color:var(--gris);margin-left:4px">0pt</span>' : '')
      + (mesPoints!==null ? '<div class="points-badge points-' + mesPoints + '">' + mesPoints + '</div>' : '')
      + badgeRouvert
      + '</div>' : '';

    const autres = peutVoir && APP.joueurs.length > 1 ? `
      <div class="mt-8" style="display:flex;flex-wrap:wrap;gap:4px">
        ${APP.joueurs.filter(jo=>jo.id!==monId).map(jo=>{
          const p = soumissions[jo.id]?.[idx];
          const pj = p && sr ? calculerPoints(p, sr) : null;
          if (!soumissions[jo.id]) return `<span class="badge" style="opacity:0.3">${jo.emoji}</span>`;
          if (!p) return `<span class="badge badge-bleu">${jo.emoji} —</span>`;
          const cls = pj===7?'badge-or':pj===5?'badge-vert':pj===3?'badge-bleu':'';
          return `<span class="badge ${cls}">${jo.emoji} ${p.dom}-${p.ext}${pj!==null?` (${pj})`:''}</span>`;
        }).join('')}
      </div>` : '';

    return `<div class="match-row">
      <div class="match-date">${match.date||`Match ${idx+1}`}</div>
      <div class="match-teams">
        <span class="team-name">${match.domicile||`Éq.${idx+1}D`}</span>
        ${sr?`<div class="score-reel"><strong>${sr.dom}</strong><span class="sep"> - </span><strong>${sr.ext}</strong></div>`:'<span class="vs-badge">VS</span>'}
        <span class="team-name ext">${match.exterieur||`Éq.${idx+1}E`}</span>
      </div>${inputs}${autres}</div>`;
  }).join('');

  // Remettre la saisie en cours — jamais par-dessus une valeur déjà enregistrée
  // ni dans un champ devenu verrouillé (match commencé, journée soumise...).
  Object.entries(saisieEnCours).forEach(([id, v]) => {
    const el = document.getElementById(id);
    if (el && !el.readOnly && el.value === '') el.value = v;
  });
  if (idChampActif) document.getElementById(idChampActif)?.focus();

  const bc = document.getElementById('btn-soumettre-container');
  if (!bc) return;
  if (APP.estAdmin) {
    bc.innerHTML = '<button class="btn-primary mt-8" onclick="ouvrirAdminJournee()">⚙️ Admin — Gérer cette journée</button>';
  } else if (!monId) {
    bc.innerHTML = '';
  } else if (jaiSoumis) {
    // Vérifier si c'était une soumission tardive
    const statut = data.statuts?.[monId];
    const etaitTardif = statut?.tardif === true;
    bc.innerHTML = etaitTardif
      ? '<button class="btn-soumettre locked" disabled style="background:var(--or)">'
        + '⚠️ Pronostics soumis en retard' + (penaliteEffective(statut) ? ' (pénalité ' + penaliteEffective(statut) + ' pts)' : '') + '</button>'
      : '<button class="btn-soumettre locked" disabled>✅ Pronostics soumis et verrouillés</button>';
  } else if (modeRetard) {
    // Réouverture possible : saisie tardive avec avertissement
    bc.innerHTML = '<div style="background:var(--or-l);border:1px solid var(--or);border-radius:10px;'
      + 'padding:12px;margin-top:8px">'
      + '<p style="font-size:13px;font-weight:600;color:var(--or);margin-bottom:6px">⚠️ Saisie tardive</p>'
      + '<p class="text-sm" style="margin-bottom:8px;color:var(--gris)">'
      + 'Les matchs déjà joués rapportent <strong>0 point</strong>.<br>'
      + texteRegleRetard()
      + '</p>'
      + '<button class="btn-soumettre" onclick="soumettreTardif(' + j + ')"'
      + ' style="background:var(--or)">⚠️ Soumettre en retard</button>'
      + '</div>';
  } else if (!saisieOuverte && !peutRouvrir) {
    bc.innerHTML = '<button class="btn-soumettre" disabled>⛔ Délai dépassé — saisie impossible</button>';
  } else if (!saisieOuverte) {
    bc.innerHTML = '<button class="btn-soumettre" disabled>⛔ Saisie fermée</button>';
  } else {
    // Vérifier le joker du joueur
    const monJoker   = APP.joueurActif?.joker;
    const jokerDispo = !monJoker && !!monId;
    const jokerSurJ  = monJoker?.journee === j;

    let jokerHtml = '';
    if (jokerDispo) {
      jokerHtml = '<button onclick="poserJoker(' + j + ')"'
        + ' style="width:100%;padding:9px;background:transparent;color:var(--or);'
        + 'border:1.5px solid var(--or);border-radius:10px;font-size:13px;'
        + 'font-weight:500;cursor:pointer;margin-top:8px">'
        + '🃏 Activer mon joker sur cette journée (×2 pts)</button>';
    } else if (jokerSurJ) {
      jokerHtml = '<div style="background:var(--or-l);border:1.5px solid var(--or);'
        + 'border-radius:10px;padding:8px 12px;margin-top:8px;'
        + 'display:flex;align-items:center;justify-content:space-between;gap:8px">'
        + '<span style="font-size:13px;font-weight:600;color:var(--or)">🃏 Joker activé — points ×2</span>'
        + '<button onclick="annulerJoker()" style="font-size:11px;color:var(--gris);'
        + 'background:none;border:none;cursor:pointer;text-decoration:underline">Annuler</button>'
        + '</div>';
    } else if (monJoker) {
      jokerHtml = '<p class="text-sm text-muted text-center" style="margin-top:8px">'
        + '🃏 Joker déjà utilisé (J' + monJoker.journee + ')</p>';
    }

    bc.innerHTML = '<button class="btn-soumettre" onclick="soumettre(' + j + ')">✅ Soumettre mes pronostics</button>'
      + jokerHtml
      + '<p class="text-sm text-center mt-8">Une fois soumis, vous verrez les pronostics des autres joueurs ayant déjà joué.</p>';
  }
}

const pronoTemp = {};
function sauverPronoTemp(idx) {
  const d = document.getElementById(`sc-${idx}-dom`)?.value;
  const e = document.getElementById(`sc-${idx}-ext`)?.value;
  pronoTemp[idx] = { dom: d!==''?parseInt(d):'', ext: e!==''?parseInt(e):'' };
}

async function soumettre(j) {
  if (!APP.joueurActif) return;
  const pronostics = {};
  let complets = 0;
  for (let i = 0; i < CONFIG.nbMatchsParJournee; i++) {
    const d = document.getElementById(`sc-${i}-dom`)?.value;
    const e = document.getElementById(`sc-${i}-ext`)?.value;
    pronostics[i] = { dom: d!==''?parseInt(d):'', ext: e!==''?parseInt(e):'' };
    if (d!=='' && e!=='') complets++;
  }
  if (complets < CONFIG.nbMatchsParJournee && !confirm(`${CONFIG.nbMatchsParJournee-complets} match(s) sans pronostic. Soumettre quand même ?`)) return;
  if (!confirm(`Confirmer pour la Journée ${j} ?\n⚠️ Non modifiable ensuite.`)) return;
  try {
    // Lire d'abord le doc pour merger manuellement les soumissions
    const ref  = dbSaison('journees', `j${j}`);
    const snap = await ref.get();
    const existing = snap.exists ? snap.data() : {};
    const soumissions = existing.soumissions || {};
    const statuts     = existing.statuts     || {};
    soumissions[APP.joueurActif.id] = pronostics;
    const aJoker = APP.joueurActif.joker?.journee === j;
    statuts[APP.joueurActif.id]     = { soumisAt: Date.now(), complets, joker: aJoker };
    await ref.set({ ...existing, soumissions, statuts }, { merge: true });
    showToast(`✅ ${APP.joueurActif.nom} — pronostics soumis !`, 'success');
  } catch(e) { console.error(e); showToast('Erreur soumission. Réessayez.', 'error'); }
}

// ── Soumission tardive ────────────────────────────────────────
// ── Retards "offerts" ─────────────────────────────────────────────
// Les N premiers retards de la saison (CONFIG.regles.retardsSansPenalite) ne
// coûtent rien ; la pénalité ne s'applique qu'à partir du (N+1)e.
function penaliteRetardActive() {
  return (APP.penaliteRetardActive !== undefined)
    ? APP.penaliteRetardActive === true
    : CONFIG.regles.penaliteRetardActive === true;
}
function penaliteDuRetard(numeroRetard) {
  if (!penaliteRetardActive()) return 0;
  const offerts = CONFIG.regles.retardsSansPenalite ?? 0;
  return numeroRetard > offerts ? CONFIG.regles.penaliteRetard : 0;
}
// Pénalité réellement appliquée pour un statut : 0 si la règle est désactivée,
// même si une valeur (ex. -5) est restée enregistrée en base.
function penaliteEffective(st) {
  if (!penaliteRetardActive() || !st?.tardif) return 0;
  return st.penalite || 0;
}

// Nombre de soumissions tardives déjà faites par ce joueur AVANT la journée j
async function compterRetardsAvant(joueurId, j) {
  const lectures = await Promise.all(Array.from({ length: Math.max(0, j - 1) }, (_, i) =>
    dbSaison('journees', `j${i + 1}`).get().catch(() => null)));
  return lectures.filter(s => s && s.exists && s.data().statuts?.[joueurId]?.tardif === true).length;
}

// Phrase de règle affichée au joueur au moment de soumettre en retard
function texteRegleRetard() {
  if (!penaliteRetardActive()) return 'Aucune pénalité de points cette saison : seuls les matchs déjà joués ne rapportent rien (0 pt).';
  const n = CONFIG.regles.retardsSansPenalite || 0;
  const p = CONFIG.regles.penaliteRetard;
  return n > 0
    ? 'Vos <strong>' + n + ' premiers retards</strong> de la saison sont sans pénalité ; à partir du ' + (n + 1) + 'e : <strong>' + p + ' pts</strong> sur votre total.'
    : 'Pénalité : <strong>' + p + ' pts</strong> sur votre total.';
}

async function soumettreTardif(j) {
  if (!APP.joueurActif) return;

  const ref      = dbSaison('journees', `j${j}`);
  const snap     = await ref.get();
  const data     = snap.exists ? snap.data() : {};
  const matchs   = data.matchs || [];
  const deadline = data.deadline || null;
  const now      = Date.now();

  // Combien de retards ce joueur a-t-il déjà eus cette saison ? Les premiers
  // sont "offerts" : la pénalité ne démarre qu'au (N+1)e.
  const numeroRetard = (await compterRetardsAvant(APP.joueurActif.id, j)) + 1;
  const penalite     = penaliteDuRetard(numeroRetard);

  const pronostics = {};
  let complets = 0;

  for (let i = 0; i < CONFIG.nbMatchsParJournee; i++) {
    const match = matchs[i] || {};
    const dejaJoue = match.timestamp && now > match.timestamp;

    if (dejaJoue) {
      // Match passé : pronostic vide (0 pt automatiquement)
      pronostics[i] = { dom: '', ext: '', passé: true };
    } else {
      const d = document.getElementById(`sc-${i}-dom`)?.value;
      const e = document.getElementById(`sc-${i}-ext`)?.value;
      pronostics[i] = { dom: d!==''?parseInt(d):'', ext: e!==''?parseInt(e):'' };
      if (d!=='' && e!=='') complets++;
    }
  }

  const nbFuturs = matchs.filter(m => m.timestamp && now <= m.timestamp).length;
  if (nbFuturs > 0 && complets < nbFuturs) {
    if (!confirm(`${nbFuturs - complets} match(s) futur(s) sans pronostic. Soumettre quand même ?`)) return;
  }

  const infoPenalite = !penaliteRetardActive()
    ? '• Aucune pénalité de points (règle désactivée cette saison)'
    : penalite === 0
    ? '• Retard n°' + numeroRetard + ' de la saison : sans pénalité (' + (CONFIG.regles.retardsSansPenalite || 0) + ' retards offerts)'
    : '• Retard n°' + numeroRetard + ' de la saison : pénalité de ' + penalite + ' pts sur votre total de journée';
  if (!confirm('Confirmer la soumission tardive pour J' + j + ' ?\n'
    + '• Matchs passés : 0 pt automatiquement\n'
    + infoPenalite)) return;

  try {
    const existing = snap.exists ? snap.data() : {};
    const soumissions = existing.soumissions || {};
    const statuts     = existing.statuts     || {};

    soumissions[APP.joueurActif.id] = pronostics;
    const aJokerT = APP.joueurActif.joker?.journee === j;
    statuts[APP.joueurActif.id]     = {
      soumisAt:  now,
      complets,
      tardif:    true,
      penalite,
      numeroRetard,
      joker:     aJokerT,
    };

    await ref.set({ ...existing, soumissions, statuts }, { merge: true });
    showToast(penalite === 0 ? (penaliteRetardActive() ? `⚠️ Soumission tardive enregistrée (retard n°${numeroRetard}, sans pénalité)` : '⚠️ Soumission tardive enregistrée') : `⚠️ Soumission tardive enregistrée (${penalite} pts)`, 'warning');
  } catch(e) {
    console.error(e);
    showToast('Erreur soumission tardive', 'error');
  }
}


function calculerPoints(prono, reel) {
  // Match passé en soumission tardive → 0 pt
  if (prono && prono.passé === true) return 0;
  const pd=parseInt(prono.dom), pe=parseInt(prono.ext), rd=parseInt(reel.dom), re=parseInt(reel.ext);
  if ([pd,pe,rd,re].some(isNaN)) return null;
  if (pd===rd && pe===re) return (rd+re>=4) ? CONFIG.bareme.exact4b : CONFIG.bareme.exact;
  return Math.sign(pd-pe)===Math.sign(rd-re) ? CONFIG.bareme.bonSens : CONFIG.bareme.mauvais;
}

// ── Points d'une journée avec pénalité tardive ───────────────
function calculerPointsJournee(soumissions, matchs, joueurId) {
  const prono  = soumissions[joueurId];
  if (!prono) return null; // pas soumis
  const statut = null; // statuts gérés au niveau du doc
  let total = matchs.reduce((acc, match, idx) => {
    const p = prono[idx];
    if (!p || !match.scoreReel) return acc;
    return acc + (calculerPoints(p, match.scoreReel) || 0);
  }, 0);
  return total;
}

// ── Résultats ─────────────────────────────────────────────────
function chargerResultats() {
  document.getElementById('tab-resultats').innerHTML = '<div style="padding:16px">'
    + '<button onclick="rafraichirScoresESPN(' + APP.journeeActive + ')"'
    + ' id="btn-refresh-scores"'
    + ' style="width:100%;padding:11px 16px;background:var(--or);color:white;border:none;'
    + 'border-radius:10px;font-size:13px;font-weight:600;cursor:pointer;margin-bottom:12px;'
    + 'display:flex;align-items:center;justify-content:center;gap:8px;'
    + 'box-shadow:0 2px 8px rgba(232,80,10,0.25);transition:opacity .15s">'
    + '⚽ Rafraîchir les scores</button>'
    + '<div class="journee-nav">'
    + '<button onclick="changerJourneeR(-1)" ' + (APP.journeeActive<=1?'disabled':'') + '>‹</button>'
    + '<div style="display:flex;flex-direction:column;align-items:center;gap:4px;position:relative">'
    + '<div onclick="toggleSelectResultats()" id="resultats-display"'
    + ' style="font-size:14px;font-weight:700;color:white;cursor:pointer;'
    + 'display:flex;align-items:center;gap:6px;padding:4px 8px;'
    + 'border-radius:8px;background:rgba(255,255,255,0.1)">'
    + '<span id="resultats-display-text">Journée ' + APP.journeeActive + '</span>'
    + '<span style="font-size:10px;opacity:0.7">▾</span></div>'
    + '<div id="resultats-dropdown" style="display:none;position:absolute;top:32px;'
    + 'background:#1F4E79;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,0.4);z-index:200;'
    + 'max-height:240px;overflow-y:auto;min-width:140px;border:1px solid rgba(255,255,255,0.15)">'
    + genOptionsResultatsHTML(APP.journeeActive, CONFIG.nbJournees)
    + '</div></div>'
    + '<button onclick="changerJourneeR(1)" ' + (APP.journeeActive>=CONFIG.nbJournees?'disabled':'') + '>›</button>'
    + '</div>'
    + '<div id="resultats-content"><div class="loading"><div class="spinner"></div></div></div>'
    + '</div>';
  const jActive = APP.journeeActive;
  const unsub = dbSaison('journees', `j${jActive}`)
    .onSnapshot(snap => {
      const data = snap.exists ? snap.data() : {};
      renderResultats(jActive, data);
      // Démarrer ou arrêter l'auto-refresh selon si des matchs sont en cours
      gererAutoRefreshESPN(jActive, data);
    });
  APP.ecouteurs.push(unsub);
}

function genOptionsResultatsHTML(active, total) {
  let html = '';
  for (let i = 1; i <= total; i++) {
    const bg = (i === active) ? 'rgba(255,255,255,0.18)' : 'transparent';
    const fw = (i === active) ? '700' : '400';
    html += '<div onclick="allerJourneeResultats(' + i + ')" class="dd-journee-item"'
          + ' style="padding:8px 16px;cursor:pointer;font-size:13px;'
          + 'font-weight:' + fw + ';color:white;background:' + bg + ';white-space:nowrap">'
          + 'Journée ' + i + '</div>';
  }
  return html;
}

function toggleSelectResultats() {
  const dd = document.getElementById('resultats-dropdown');
  if (!dd) return;
  const isOpen = dd.style.display !== 'none';
  dd.style.display = isOpen ? 'none' : 'block';
  if (!isOpen) {
    const items = dd.querySelectorAll('.dd-journee-item');
    if (items[APP.journeeActive - 1]) items[APP.journeeActive - 1].scrollIntoView({ block: 'center' });
    setTimeout(() => {
      document.addEventListener('click', function closeR(e) {
        const dd2 = document.getElementById('resultats-dropdown');
        const btn = document.getElementById('resultats-display');
        if (dd2 && btn && !dd2.contains(e.target) && !btn.contains(e.target)) {
          dd2.style.display = 'none';
          document.removeEventListener('click', closeR);
        }
      });
    }, 10);
  }
}

function allerJourneeResultats(j) {
  const dd = document.getElementById('resultats-dropdown');
  if (dd) dd.style.display = 'none';
  if (j === APP.journeeActive) return;
  APP.journeeActive = j;
  const badge = document.getElementById('header-journee-badge');
  if (badge) badge.textContent = 'J.' + j;
  chargerTab('resultats');
}

function changerJourneeR(d) {
  const n = APP.journeeActive + d;
  if (n>=1 && n<=CONFIG.nbJournees) {
    APP.journeeActive = n;
    const badge = document.getElementById('header-journee-badge');
    if (badge) badge.textContent = 'J.' + n;
    chargerTab('resultats');
  }
}

// ── Ordre des colonnes joueurs dans le tableau Résultats ──────
// Le joueur connecté est toujours affiché en première colonne (et mis en
// évidence), suivi de tous les autres dans leur ordre habituel. Aucun
// plafond : tous les joueurs restent affichés, on scrolle pour les voir.
function joueursOrdreResultats() {
  const tous  = APP.joueurs;
  const monId = APP.joueurActif?.id;
  if (!monId) return tous;
  const moi    = tous.find(j => j.id === monId);
  if (!moi) return tous;
  const autres = tous.filter(j => j.id !== monId);
  return [moi, ...autres];
}

// ── Alias d'affichage court pour les noms d'équipe trop longs ─────
// PUREMENT VISUEL : n'affecte jamais match.domicile/match.exterieur en base,
// donc la récupération automatique des scores et des journées (matching par
// nom complet contre ESPN/TheSportsDB) continue de fonctionner normalement.
const ALIAS_AFFICHAGE_EQUIPE = {
  'Paris Saint-Germain': 'PSG',
  'Paris Saint Germain': 'PSG',
};
function nomCourtEquipe(nom) {
  return ALIAS_AFFICHAGE_EQUIPE[nom] || nom || '?';
}

function renderResultats(j, data) {
  const matchs = data.matchs || genererMatchsVides();

  // Reconstruire soumissions (support format plat legacy)
  let soumissions = data.soumissions || {};
  if (Object.keys(soumissions).length === 0) {
    Object.keys(data).forEach(key => {
      if (key.startsWith('soumissions.')) {
        soumissions[key.replace('soumissions.', '')] = data[key];
      }
    });
  }
  const deadline    = data.deadline    || null;

  // Une journée est "fermée" si sa deadline est passée OU si tous ses scores sont entrés
  const now           = Date.now();
  const deadlinePassee = deadline && deadline < now;
  const tousScores     = matchs.length > 0 && matchs.every(m => m.scoreReel !== null);
  const journeeFermee  = deadlinePassee || tousScores;

  // En saison archivée : jamais de points ni gains
  const afficherPtsGains = estSaisonCourante() && journeeFermee;

  // Admin peut saisir les scores seulement si journée PAS encore fermée
  // (ou si saison courante et scores manquants)
  const adminPeutSaisir = APP.estAdmin && estSaisonCourante();

  const el = document.getElementById('num-j-r');
  if (el) el.textContent = j;

  const totaux = Object.fromEntries(APP.joueurs.map(jo => [jo.id, 0]));

  const monIdRes    = APP.joueurActif?.id;
  const joueursOrd  = joueursOrdreResultats();

  let htmlFrozen = `<table class="rt-frozen"><thead><tr>
    <th class="match-col">Match</th>
    <th style="min-width:54px">Score</th>
  </tr></thead><tbody>`;
  let htmlScroll = `<table class="rt-scroll"><thead><tr>
    ${joueursOrd.map(jo => `<th class="${jo.id===monIdRes?'col-moi':''}" title="${jo.nom}">${jo.emoji}</th>`).join('')}
  </tr></thead><tbody>`;

  matchs.forEach((match, idx) => {
    const sr = match.scoreReel || null;
    const bgRow = idx % 2 === 0 ? '' : 'style="background:var(--color-background-secondary)"';

    // Cellule score
    let scoreHtml;
    if (sr) {
      if (adminPeutSaisir) {
        // Admin + saison courante : inputs éditables
        scoreHtml = `
          <input type="number"
            style="width:26px;border:1px solid var(--vert);border-radius:4px;
                   text-align:center;font-size:12px;font-weight:700;color:var(--vert)"
            value="${sr.dom}" onchange="saisirScore(${j},${idx},'dom',this.value)" min="0" max="20">
          <span style="font-weight:700;color:var(--gris)">-</span>
          <input type="number"
            style="width:26px;border:1px solid var(--vert);border-radius:4px;
                   text-align:center;font-size:12px;font-weight:700;color:var(--vert)"
            value="${sr.ext}" onchange="saisirScore(${j},${idx},'ext',this.value)" min="0" max="20">`;
      } else {
        // Journée fermée OU saison archivée : score grisé, non éditable
        scoreHtml = `
          <span style="font-size:13px;font-weight:700;
                       color:${journeeFermee ? 'var(--gris)' : 'var(--vert)'};
                       background:${journeeFermee ? 'var(--gris-l)' : 'var(--vert-l)'};
                       padding:2px 7px;border-radius:6px">
            ${sr.dom} - ${sr.ext}
          </span>`;
      }
    } else if (adminPeutSaisir) {
      // Pas encore de score + admin saison courante : inputs vides
      scoreHtml = `
        <input type="number"
          style="width:26px;border:1px solid #ddd;border-radius:4px;
                 text-align:center;font-size:12px"
          value="" onchange="saisirScore(${j},${idx},'dom',this.value)" min="0" max="20" placeholder="—">
        <span style="color:var(--gris)">-</span>
        <input type="number"
          style="width:26px;border:1px solid #ddd;border-radius:4px;
                 text-align:center;font-size:12px"
          value="" onchange="saisirScore(${j},${idx},'ext',this.value)" min="0" max="20" placeholder="—">`;
    } else {
      scoreHtml = '<span style="color:var(--gris-l);font-size:13px">—</span>';
    }

    const bgCellMatch = idx % 2 === 0 ? '#fff' : 'var(--color-background-secondary)';
    const etatDuMatch = etatMatch(match);
    const statutHtml = etatDuMatch === 'termine'
      ? '<span class="statut-match statut-termine">✓ Terminé</span>'
      : etatDuMatch === 'en_cours'
        ? '<span class="statut-match statut-encours"><span class="pastille-live"></span>En cours</span>'
        : '';
    htmlFrozen += `<tr ${bgRow}>
      <td class="match-col" style="font-size:11px;background:${bgCellMatch}">
        ${nomCourtEquipe(match.domicile)} - ${nomCourtEquipe(match.exterieur)}${statutHtml}
      </td>
      <td class="score-cell" style="white-space:nowrap;background:${bgCellMatch}">${scoreHtml}</td>
    </tr>`;

    htmlScroll += `<tr ${bgRow}>`;

    // Colonnes pronostics par joueur — tous les joueurs, toujours, moi en premier
    joueursOrd.forEach(jo => {
      const p   = soumissions[jo.id]?.[idx];
      // Toujours calculer les points si scores disponibles
      const pts = (p && sr) ? calculerPoints(p, sr) : null;
      if (pts !== null) totaux[jo.id] += pts;

      const vis = APP.estAdmin
        || APP.joueurActif?.id === jo.id
        || (APP.joueurActif && soumissions[APP.joueurActif.id] && soumissions[jo.id]);

      const colCls = jo.id === monIdRes ? ' col-moi' : '';

      if (!vis) {
        htmlScroll += `<td class="hidden-cell${colCls}">?</td>`;
      } else if (!p) {
        htmlScroll += `<td class="${colCls.trim()}" style="color:var(--gris-l)">—</td>`;
      } else if (!sr) {
        // Score pas encore entré : afficher le prono sans couleur
        htmlScroll += `<td class="prono-cell${colCls}" style="color:var(--gris)">${p.dom}-${p.ext}</td>`;
      } else if (pts !== null) {
        // Scores disponibles : toujours afficher avec couleur et points, prono puis points en dessous
        const cls = pts === 7 ? 'pts-7' : pts === 5 ? 'pts-5' : pts === 3 ? 'pts-3' : 'pts-0';
        // ⚠️ seulement sur le match déjà joué au moment de la soumission tardive
        const tardifCell = p.passé ? ' ⚠️' : '';
        const pronoStr = p.passé ? '— (passé)' : p.dom + '-' + p.ext;
        htmlScroll += '<td class="prono-cell ' + cls + colCls + '">'
          + pronoStr + tardifCell + '<br><small>' + pts + 'pt</small></td>';
      } else {
        // Pas encore de score : prono visible, grisé
        htmlScroll += `<td class="prono-cell${colCls}" style="color:var(--gris)">${p.dom}-${p.ext}</td>`;
      }
    });

    htmlScroll += '</tr>';
  });

  // Ligne totaux (seulement si points affichés)
  if (afficherPtsGains) {
    htmlFrozen += `<tr style="background:var(--color-background-secondary);font-weight:500">
      <td colspan="2" style="text-align:right;padding-right:8px;font-size:12px;background:var(--color-background-secondary)">Total</td>
    </tr>`;
    htmlScroll += `<tr style="background:var(--color-background-secondary);font-weight:500">
      ${joueursOrd.map(jo => {
        // Le total du tableau est la somme des matchs AVANT pénalité de retard et
        // joker (appliqués ensuite au classement) : on l'indique sous le total.
        const st = data.statuts?.[jo.id];
        const hints = [];
        if (penaliteEffective(st)) hints.push(String(penaliteEffective(st)).replace('-', '−') + ' ⚠️');
        if (st?.joker === true) hints.push('×2 🃏');
        const hint = hints.length
          ? '<br><small style="font-size:9px;font-weight:400;color:var(--gris);white-space:nowrap">' + hints.join('<br>') + '</small>'
          : '';
        return `<td class="${jo.id===monIdRes?'col-moi':''}" style="font-size:13px;color:var(--orange);font-weight:700">${totaux[jo.id] || '—'}${hint}</td>`;
      }).join('')}
    </tr>`;
  }

  htmlFrozen += '</tbody></table>';
  htmlScroll += '</tbody></table>';

  let html = `<div class="resultats-table">
    ${htmlFrozen}
    <div class="rt-scroll-outer">${htmlScroll}</div>
  </div>`;

  // Appliquer pénalités tardives
  APP.joueurs.forEach(jo => {
    const statut = data.statuts?.[jo.id];
    if (penaliteEffective(statut)) {
      totaux[jo.id] = Math.max(0, totaux[jo.id] + penaliteEffective(statut));
    }
  });

  // Appliquer le joker (×2)
  APP.joueurs.forEach(jo => {
    const statut = data.statuts?.[jo.id];
    if (statut?.joker === true) {
      totaux[jo.id] = totaux[jo.id] * 2;
    }
  });

  // Appliquer points par défaut aux non-soumis (si tous les scores sont entrés)
  const tousScores2 = matchs.length > 0 && matchs.every(m => m.scoreReel !== null);
  if (tousScores2) {
    const totauxSoumettants = Object.fromEntries(
      APP.joueurs.filter(jo => soumissions[jo.id]).map(jo => [jo.id, totaux[jo.id]])
    );
    const ptsDefaut = calculerPointsDefaut(totauxSoumettants);
    APP.joueurs.forEach(jo => {
      if (!soumissions[jo.id]) {
        const offert = ptsOffertsJournee(jo, j);
        totaux[jo.id] = offert !== null ? offert : ptsDefaut;
      }
    });
  }

  // Bonus "8 ou 9 bons pronos sur 9" — calculé par joueur, appliqué en +10 pts
  // fixe (après pénalité/joker), une fois tous les scores de la journée connus.
  const bonusInfoParJoueur = {};
  APP.joueurs.forEach(jo => {
    const info = calculerBonusJournee(soumissions[jo.id], matchs);
    bonusInfoParJoueur[jo.id] = info;
    if (info.bonusObtenu) totaux[jo.id] = (totaux[jo.id] || 0) + info.ptsBonus;
  });

  // Classement journée — tous les joueurs, même sans pronostic
  // Les non-soumis ont déjà leurs points par défaut dans totaux (calculés ci-dessus)
  // Si les scores ne sont pas encore tous là, on affiche quand même avec les pts actuels

  const tousJoueursTriees = APP.joueurs.slice()
    .sort(comparerAvecDepartage(totaux, data.statuts));

  // Toujours afficher le classement (même journée vide = tous à 0)
  {
    const monId2 = APP.joueurActif?.id;
    const medals = { 1:'🥇', 2:'🥈', 3:'🥉' };
    let ptsPrecedents = -1, rangCourant = 1;

    // Indicateur si points par défaut appliqués
    const avecPtsDefaut = tousScores2 && APP.joueurs.some(jo => !soumissions[jo.id]);
    const ptsDefautVal  = avecPtsDefaut
      ? calculerPointsDefaut(Object.fromEntries(
          APP.joueurs.filter(jo => soumissions[jo.id]).map(jo => [jo.id, totaux[jo.id]])
        ))
      : 0;

    html += '<div class="card mt-12">';
    html += '<div class="card-title">📊 Classement Journée ' + j + '</div>';

    if (avecPtsDefaut && ptsDefautVal > 0) {
      html += '<p class="text-sm text-muted" style="margin-bottom:8px">'
        + '⚙️ Non-soumis : ' + ptsDefautVal + ' pts par défaut (moitié du minimum)</p>';
    }
    if (!tousScores2 && tousJoueursTriees.some(jo => soumissions[jo.id])) {
      html += '<p class="text-sm text-muted" style="margin-bottom:8px">'
        + '⏳ Scores incomplets — classement provisoire</p>';
    }

    tousJoueursTriees.forEach((jo, i) => {
      const pts       = totaux[jo.id] || 0;
      const aSoumis   = !!soumissions[jo.id];
      const statJo    = data.statuts?.[jo.id];
      const estTardif = statJo?.tardif === true;
      const estJoker  = statJo?.joker  === true;
      const rang      = (pts !== ptsPrecedents) ? i + 1 : rangCourant;
      rangCourant = rang; ptsPrecedents = pts;

      const afficherGains = afficherPtsGains && APP.argentActif;
      const gain = afficherGains
        ? ([CONFIG.gains.premier, CONFIG.gains.deuxieme, CONFIG.gains.troisieme][rang - 1] || 0)
        : 0;
      const isMe = jo.id === monId2;

      // Badge rang
      const rangClass = (aSoumis && rang <= 3) ? 'rang-' + rang : 'rang-other';
      const rangLabel = (aSoumis && medals[rang]) ? medals[rang] : rang;

      // Sous-label pour non-soumis ou tardif
      const subLabel = !aSoumis
        ? (tousScores2 ? '<br><small class="ligne-supplement">par défaut</small>' : '')
        : ((estTardif ? '<br><small class="ligne-supplement">⚠️ tardif' + (penaliteEffective(statJo) ? ' (' + String(penaliteEffective(statJo)).replace('-', '−') + ')' : '') + '</small>' : '')
          + (estJoker  ? '<br><small class="ligne-supplement">🃏 joker ×2</small>' : ''));

      // Compteur "bons pronos" en direct (icône seule), et badge si bonus obtenu.
      const bInfo = bonusInfoParJoueur[jo.id];
      const compteurBons = (aSoumis && bInfo.nbJoues > 0)
        ? '<br><small class="compteur-bons">🎯 ' + bInfo.nbBons + '/' + bInfo.nbJoues + '</small>'
        : '';
      const badgeBonus = bInfo.bonusObtenu
        ? '<br><small class="ligne-supplement" style="color:var(--vert)">🎁 +' + bInfo.ptsBonus + ' pts bonus</small>'
        : '';

      html += '<div class="classement-row' + (isMe ? ' moi' : '') + '"'
        + (!aSoumis && !tousScores2 ? ' style="opacity:0.45"' : '') + '>'
        + '<div class="rang-badge ' + rangClass + '">' + rangLabel + '</div>'
        + '<div class="classement-nom">' + jo.emoji + ' ' + jo.nom + compteurBons + '</div>'
        + '<div class="classement-pts"><span class="pts-nombre">' + pts + '<span>pts</span></span>' + subLabel + badgeBonus + '</div>'
        + (afficherGains && gain > 0 ? '<div class="classement-gains">+' + gain + '€</div>' : '<div></div>')
        + '</div>';
    });

    html += '</div>';
  }

  // La Gazette : commentaire de la journée, en toute fin de page — masquée si vide
  const commentaireJournee = (data.commentaire || '').trim();
  if (commentaireJournee) {
    html += '<div class="card mt-12">';
    html += '<div class="card-title" style="justify-content:center">🗞️ LA GAZETTE DE TOUSSI\'PRONOS</div>';
    html += '<p style="font-size:13px;line-height:1.6;margin:0;white-space:pre-wrap">' + commentaireJournee + '</p>';
    html += '</div>';
  }

  const rc = document.getElementById('resultats-content');
  if (rc) rc.innerHTML = html;
}

async function saisirScore(j,idx,cote,val) {
  if(!APP.estAdmin) return;
  try {
    const ref=dbSaison('journees', `j${j}`);
    const snap=await ref.get();
    const matchs=snap.exists?(snap.data().matchs||genererMatchsVides()):genererMatchsVides();
    if(!matchs[idx].scoreReel) matchs[idx].scoreReel={};
    matchs[idx].scoreReel[cote]=val!==''?parseInt(val):'';
    await ref.set({matchs},{merge:true});
  } catch(e) { showToast('Erreur sauvegarde score','error'); }
}

// ── Classement ────────────────────────────────────────────────
function chargerClassement() {
  const container = document.getElementById('tab-classement');
  const saison = saisonLabel(APP.saisonAffichee || saisonKey(CONFIG.saison));
  const avecBonus = APP.journeeActive >= CONFIG.regles.bonusSaisonDepuisJournee;

  container.innerHTML = '<div style="padding:16px">'
    + (avecBonus
      ? '<label style="display:flex;align-items:center;gap:10px;font-size:13px;cursor:pointer;'
        + 'padding:10px 14px;background:var(--or-l);border:1px solid var(--or);'
        + 'border-radius:10px;margin-bottom:14px">'
        + '<input type="checkbox" id="cl-avec-bonus" onchange="chargerClassementSaison()"'
        + ' style="width:16px;height:16px;cursor:pointer">'
        + '<div><div style="font-weight:600;color:var(--or)">Inclure les bonus fin de saison</div>'
        + '<div class="text-sm" style="color:var(--gris)">Charge le classement réel + meilleur buteur depuis ESPN</div>'
        + '</div></label>'
      : '')
    + '<div id="classement-content"><div class="loading"><div class="spinner"></div>Calcul...</div></div>'
    + '</div>';

  chargerClassementSaison();
}


function genOptionsClassementHTML(active, total) {
  const isSaison = active === 'saison';
  const items = [{ val: 'saison', label: '🏆 Saison complète' }];
  for (let i = 1; i <= total; i++) items.push({ val: i, label: 'Journée ' + i });

  return items.map(item => {
    const isActive = item.val === active;
    const bg = isActive ? 'rgba(255,255,255,0.18)' : 'transparent';
    const fw = isActive ? '700' : '400';
    const valStr = typeof item.val === 'string' ? JSON.stringify(item.val) : item.val;
    return '<div onclick="selectionnerClassement(' + valStr + ')" class="dd-journee-item"'
         + ' style="padding:8px 16px;cursor:pointer;font-size:13px;'
         + 'font-weight:' + fw + ';color:white;background:' + bg + ';white-space:nowrap">'
         + item.label + '</div>';
  }).join('');
}


function toggleSelectClassement() {
  const dd = document.getElementById('classement-dropdown');
  if (!dd) return;
  const isOpen = dd.style.display !== 'none';
  dd.style.display = isOpen ? 'none' : 'block';
  if (!isOpen) {
    // Scroller sur la sélection active
    const items = dd.querySelectorAll('.dd-journee-item');
    const idx = APP._classementSelection === 'saison' ? 0 : APP._classementSelection;
    if (items[idx]) items[idx].scrollIntoView({ block: 'center' });
    setTimeout(() => {
      document.addEventListener('click', function closeCL(e) {
        const dd2 = document.getElementById('classement-dropdown');
        const btn = document.getElementById('classement-display');
        if (dd2 && btn && !dd2.contains(e.target) && !btn.contains(e.target)) {
          dd2.style.display = 'none';
          document.removeEventListener('click', closeCL);
        }
      });
    }, 10);
  }
}

function selectionnerClassement(val) {
  const dd = document.getElementById('classement-dropdown');
  if (dd) dd.style.display = 'none';
  // Normaliser : 0 et 'saison' sont équivalents
  const normalized = (val === 'saison' || val === 0 || val === '0') ? 'saison' : parseInt(val);
  APP._classementSelection = normalized;
  updateNavClassement();
  if (dd) dd.innerHTML = genOptionsClassementHTML(normalized, CONFIG.nbJournees);
  if (normalized === 'saison') {
    const el = document.getElementById('classement-display-text');
    if (el) el.textContent = '🏆 Saison complète';
    chargerClassementSaison();
  } else {
    const el = document.getElementById('classement-display-text');
    if (el) el.textContent = 'Journée ' + normalized;
    chargerClassementJournee(normalized);
  }
}

function changerTypeClassement(delta) {
  const cur = APP._classementSelection;
  let next;
  // Toujours travailler avec des entiers pour les journées
  const curNum = (cur === 'saison') ? 0 : parseInt(cur);
  if (delta === -1) {
    next = curNum <= 1 ? 'saison' : curNum - 1;
  } else {
    next = curNum === 0 ? 1 : Math.min(curNum + 1, CONFIG.nbJournees);
  }
  selectionnerClassement(next);
}

function updateNavClassement() {
  const cur = APP._classementSelection;
  const curNum = (cur === 'saison') ? 0 : parseInt(cur);
  const prev = document.getElementById('cl-prev');
  const next = document.getElementById('cl-next');
  if (prev) prev.disabled = (cur === 'saison');
  if (next) next.disabled = (curNum >= CONFIG.nbJournees);
  const sub = document.getElementById('cl-subtitle');
  if (sub) sub.textContent = cur === 'saison'
    ? saisonLabel(APP.saisonAffichee || saisonKey(CONFIG.saison))
    : '';
}


function changerTypeClassement() {
  const val = document.getElementById('select-classement-type')?.value;
  if (val === 'saison') chargerClassementSaison();
  else chargerClassementJournee(parseInt(val));
}

// ── Comparaison floue d'un nom de joueur saisi à la main (meilleur buteur) ──
// "Thauvin" doit retrouver "Florian Thauvin" : un mot de plus de 3 lettres
// en commun suffit.
function memeJoueur(pronoNom, reelNom) {
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, ' ').trim();
  const pw = norm(pronoNom).split(' '), rw = norm(reelNom).split(' ');
  return pw.some(w => w.length > 3 && rw.some(rw2 => rw2.includes(w) || w.includes(rw2)));
}

// ── Comparaison d'équipes pour les pronos bonus ─────────────────
// Reprend la correspondance souple habituelle, mais sans confondre les deux
// clubs parisiens : "Paris SG" et "Paris FC" partagent le mot "paris", ce qui
// faisait passer l'un pour l'autre. Dès qu'un "Paris" est en jeu, seule
// l'égalité stricte (alias compris) compte.
function memeEquipeBonus(a, b) {
  const na = normaliserNomEquipe(a), nb = normaliserNomEquipe(b);
  if (!na || !nb) return false;
  const canon = s => ALIAS_EQUIPES_TOUSSIPRONOS[s] || s;
  if (canon(na) === canon(nb)) return true;
  if (na.includes('paris') || nb.includes('paris')) return false;
  return equipesCorrespondent(a, b);
}

// ── Situation actuelle ESPN : classement réel + meilleur buteur ──
// Mise en cache 5 minutes, partagée entre le classement général et l'onglet
// Bonus. Renvoie { classement: [{rang, nom, pts, joues}], buteur: {nom, buts,
// ex:[noms ex æquo]} | null, majAt }. Lève une erreur si ESPN est injoignable.
async function recupererSituationESPN(saison) {
  const cleSaison = saisonApiFormat(saison || CONFIG.saison);
  const c = APP._situationESPN;
  if (c && c.cle === cleSaison && Date.now() - c.at < 5 * 60 * 1000) return c.data;

  // 1) Classement réel
  const rStand = await fetch('https://site.api.espn.com/apis/v2/sports/soccer/fra.1/standings?groups=8');
  if (!rStand.ok) throw new Error('ESPN classement HTTP ' + rStand.status);
  const dStand = await rStand.json();
  const classement = (dStand.children?.[0]?.standings?.entries || []).map((e, i) => {
    const st = Object.fromEntries((e.stats || []).map(s => [s.name, s.value]));
    return {
      rang: st.rank ? Math.round(st.rank) : i + 1,
      nom: e.team?.displayName, abbr: e.team?.abbreviation,
      pts: st.points != null ? Math.round(st.points) : null,
      joues: st.gamesPlayed != null ? Math.round(st.gamesPlayed) : null,
    };
  }).sort((a, b) => a.rang - b.rang);

  // 2) Meilleur buteur : buts marqués sur les matchs de la saison, jusqu'à aujourd'hui.
  // On compte tout but "scoringPlay" (de la tête, penalty, volée... — pas seulement
  // le type exact "Goal"), sauf les contre son camp.
  let buteur = null;
  try {
    const [anneeDebut] = cleSaison.split('-');
    const anneeFin = parseInt(anneeDebut) + 1;
    const debut = new Date(`${anneeDebut}-08-01T00:00:00Z`);
    const fin = new Date(Math.min(new Date(`${anneeFin}-06-01T00:00:00Z`).getTime(), Date.now()));
    const events = await fetchESPNEvenements(debut, fin);
    const compte = {};
    events.forEach(ev => (ev.competitions?.[0]?.details || []).forEach(d => {
      if (d.scoringPlay === true && d.ownGoal !== true && d.athletesInvolved?.[0]) {
        const nom = d.athletesInvolved[0].displayName;
        compte[nom] = (compte[nom] || 0) + 1;
      }
    }));
    const tries = Object.entries(compte).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (tries.length > 0) {
      const max = tries[0][1];
      const ex = tries.filter(([, n]) => n === max).map(([nom]) => nom);
      buteur = { nom: ex[0], buts: max, ex };
    }
  } catch (e) {
    console.warn('Meilleur buteur ESPN indisponible:', e);
  }

  const data = { classement, buteur, majAt: Date.now() };
  APP._situationESPN = { cle: cleSaison, at: Date.now(), data };
  return data;
}

function chargerClassementSaison() {
  const container = document.getElementById('classement-content');
  if (container) container.innerHTML = '<div class="loading"><div class="spinner"></div>Calcul...</div>';

  const avecBonus = document.getElementById('cl-avec-bonus')?.checked || false;

  Promise.all(Array.from({length: CONFIG.nbJournees}, (_, i) =>
    dbSaison('journees', `j${i+1}`).get()
  )).then(async snaps => {
    const totaux = Object.fromEntries(APP.joueurs.map(jo => [jo.id, { pts: 0, gains: 0 }]));

    // ── Statistiques de saison par joueur (clic sur une ligne du classement) ──
    const stats = Object.fromEntries(APP.joueurs.map(jo => [jo.id, {
      totalPronosJoues: 0, bonsPronostics: 0, scoresExacts: 0,
      journeesGagnees: 0, meilleureJournee: 0,
      journeesJouees: 0, journeesSoumises: 0, penalitesRetard: 0,
      bonusJourneeObtenus: 0,
    }]));

    snaps.forEach((snap, snapIdx) => {
      if (!snap.exists) return;
      const snapData = snap.data();
      snapData._journeeNum = snapIdx + 1; // numéro de journée (1-based)
      const matchs   = snapData.matchs || [];
      let soumissions = snapData.soumissions || {};
      if (Object.keys(soumissions).length === 0) {
        Object.keys(snapData).forEach(k => {
          if (k.startsWith('soumissions.')) soumissions[k.replace('soumissions.','')] = snapData[k];
        });
      }
      const statuts = snapData.statuts || {};
      const tousScores = matchs.length > 0 && matchs.every(m => m.scoreReel !== null);

      // Accumulation des statistiques individuelles (indépendant du calcul des points)
      const journeeAvecScores = matchs.some(m => m.scoreReel !== null);
      if (journeeAvecScores) {
        APP.joueurs.forEach(jo => {
          stats[jo.id].journeesJouees++;
          if (soumissions[jo.id]) stats[jo.id].journeesSoumises++;
          if (statuts[jo.id]?.tardif) stats[jo.id].penalitesRetard++;
        });
      }
      matchs.forEach((match, idxStat) => {
        if (!match.scoreReel) return;
        APP.joueurs.forEach(jo => {
          const p = soumissions[jo.id]?.[idxStat];
          if (!p || p.dom === '' || p.ext === '') return;
          const pts = calculerPoints(p, match.scoreReel) || 0;
          stats[jo.id].totalPronosJoues++;
          if (pts > 0) stats[jo.id].bonsPronostics++;
          if (pts === 5 || pts === 7) stats[jo.id].scoresExacts++;
        });
      });

      const ptsJ = Object.fromEntries(APP.joueurs.map(jo => [jo.id,
        matchs.reduce((acc, match, idx2) => {
          const p = soumissions[jo.id]?.[idx2];
          return acc + (p && match.scoreReel ? calculerPoints(p, match.scoreReel) || 0 : 0);
        }, 0)]));

      APP.joueurs.forEach(jo => {
        const st = statuts[jo.id];
        if (penaliteEffective(st)) ptsJ[jo.id] = Math.max(0, ptsJ[jo.id] + penaliteEffective(st));
        // Joker : doubler les points de la journée
        if (st?.joker === true) {
          const base = ptsJ[jo.id];
          ptsJ[jo.id] = base * 2;
          // Stocker le détail du joker pour l'affichage
          if (!totaux[jo.id].jokerDetail) {
            totaux[jo.id].jokerDetail = { journee: 0, ptsBase: 0, ptsDouble: 0 };
          }
          totaux[jo.id].jokerDetail.ptsBase   = base;
          totaux[jo.id].jokerDetail.ptsDouble  = ptsJ[jo.id];
          totaux[jo.id].jokerDetail.journee    = snapData._journeeNum || 0;
        }
      });

      if (tousScores) {
        const soumettants = Object.fromEntries(APP.joueurs.filter(jo => soumissions[jo.id]).map(jo => [jo.id, ptsJ[jo.id]]));
        const def = calculerPointsDefaut(soumettants);
        APP.joueurs.forEach(jo => {
          if (soumissions[jo.id]) return;
          const offert = ptsOffertsJournee(jo, snapData._journeeNum);
          ptsJ[jo.id] = offert !== null ? offert : def;
        });
      }

      // Bonus "8 ou 9 bons pronos sur 9" — compté aussi dans les stats de saison
      APP.joueurs.forEach(jo => {
        const info = calculerBonusJournee(soumissions[jo.id], matchs);
        if (info.bonusObtenu) {
          ptsJ[jo.id] = (ptsJ[jo.id] || 0) + info.ptsBonus;
          stats[jo.id].bonusJourneeObtenus++;
        }
      });

      const sorted = APP.joueurs.slice().sort(comparerAvecDepartage(ptsJ, statuts));
      APP.joueurs.forEach(jo => { totaux[jo.id].pts += ptsJ[jo.id]; });
      if (sorted[0] && ptsJ[sorted[0].id] > 0) totaux[sorted[0].id].gains += CONFIG.gains.premier;
      if (sorted[1] && ptsJ[sorted[1].id] > 0) totaux[sorted[1].id].gains += CONFIG.gains.deuxieme;
      if (sorted[2] && ptsJ[sorted[2].id] > 0) totaux[sorted[2].id].gains += CONFIG.gains.troisieme;

      // Journée(s) gagnée(s) : tous les joueurs à égalité du meilleur score du jour comptent
      const maxPtsJournee = Math.max(...APP.joueurs.map(jo => ptsJ[jo.id] || 0));
      if (maxPtsJournee > 0) {
        APP.joueurs.forEach(jo => {
          if (ptsJ[jo.id] === maxPtsJournee) stats[jo.id].journeesGagnees++;
          if (ptsJ[jo.id] > stats[jo.id].meilleureJournee) stats[jo.id].meilleureJournee = ptsJ[jo.id];
        });
      }
    });

    // ── Points de base (sans bonus) ──────────────────────────
    const ptsSansBonus = Object.fromEntries(APP.joueurs.map(jo => [jo.id, totaux[jo.id].pts]));

    // ── Bonus fin de saison (si cochés) ─────────────────────
    let bonusDetails = Object.fromEntries(APP.joueurs.map(jo => [jo.id, {}]));
    let classementReel = null;
    let buteurReel     = null;
    let espnErreur     = null;

    if (avecBonus) {
      try {
        // Charger pronostics bonus Firebase
        const bonusSnap = await dbSaison('bonus', 'saison').get();
        const bonusData = bonusSnap.exists ? bonusSnap.data() : {};

        // Classement réel + meilleur buteur ESPN (fonction partagée, mise en cache)
        const situation = await recupererSituationESPN(APP.saisonAffichee || CONFIG.saison);
        classementReel = situation.classement;
        buteurReel     = situation.buteur;

        const top3Reel = classementReel.slice(0, 3).map(e => e.nom);
        // 17e et 18e (avant-dernier, dernier), dans cet ordre précis
        const flop2Reel = classementReel.slice(-2).map(e => e.nom); // [17e, 18e]

        // Normaliser un nom pour comparaison floue
        const matchNom = memeJoueur;

        APP.joueurs.forEach(jo => {
          const b = bonusData[jo.id];
          if (!b) return;
          const det = {};

          // Champion
          if (b.champion && top3Reel[0] && memeEquipeBonus(b.champion, top3Reel[0])) {
            det.champion = CONFIG.bonusSaison.champion;
            totaux[jo.id].pts += CONFIG.bonusSaison.champion;
          }

          // Top 3 dans l'ordre
          const topProno = [b.champion, b.top2, b.top3];
          const matchesTop = topProno.map((t, i) => t && top3Reel[i] && memeEquipeBonus(t, top3Reel[i]));
          const nbMatchTop = matchesTop.filter(Boolean).length;
          // Compter aussi les équipes dans le désordre
          const inTopDesordre = topProno.filter(t => t && top3Reel.some(r => memeEquipeBonus(t, r))).length;
          if (nbMatchTop === 3 && !det.champion) {
            // Top 3 dans l'ordre exact
            det.top3Ordre = CONFIG.bonusSaison.top3Ordre;
            totaux[jo.id].pts += CONFIG.bonusSaison.top3Ordre;
          } else if (inTopDesordre === 3) {
            // Les 3 équipes sont là mais dans le désordre
            det.top3Desordre = CONFIG.bonusSaison.top3Desordre;
            totaux[jo.id].pts += CONFIG.bonusSaison.top3Desordre;
          } else if (inTopDesordre >= 2) {
            // 2 équipes sur 3 trouvées
            det.top2sur3 = CONFIG.bonusSaison.top2sur3;
            totaux[jo.id].pts += CONFIG.bonusSaison.top2sur3;
          }

          // 17e et 18e : 25 pts si les deux dans le bon ordre, 15 pts si trouvés mais dans le désordre
          const flopProno   = [b.flop1, b.flop2]; // [prono 17e, prono 18e]
          const nbFlopTrouves = flopProno.filter(f => f && flop2Reel.some(r => memeEquipeBonus(f, r))).length;
          if (nbFlopTrouves === 2) {
            const ordreCorrect = memeEquipeBonus(b.flop1, flop2Reel[0]) && memeEquipeBonus(b.flop2, flop2Reel[1]);
            if (ordreCorrect) {
              det.flop2Ordre = CONFIG.bonusSaison.flop2Ordre;
              totaux[jo.id].pts += CONFIG.bonusSaison.flop2Ordre;
            } else {
              det.flop2Desordre = CONFIG.bonusSaison.flop2Desordre;
              totaux[jo.id].pts += CONFIG.bonusSaison.flop2Desordre;
            }
          }

          // Buteur
          if (buteurReel && b.buteur && (buteurReel.ex || [buteurReel.nom]).some(n => matchNom(b.buteur, n))) {
            det.buteur = CONFIG.bonusSaison.buteur;
            totaux[jo.id].pts += CONFIG.bonusSaison.buteur;
            if (b.nbuts && parseInt(b.nbuts) === buteurReel.buts) {
              det.nbuts = CONFIG.bonusSaison.nbuts;
              totaux[jo.id].pts += CONFIG.bonusSaison.nbuts;
            }
          }

          bonusDetails[jo.id] = det;
        });

      } catch(e) {
        espnErreur = e.message;
        console.warn('ESPN bonus:', e);
      }
    }

    // ── Tri final ────────────────────────────────────────────
    const sorted    = APP.joueurs.slice().sort((a, b) => totaux[b.id].pts - totaux[a.id].pts);
    const monId     = APP.joueurActif?.id;
    const saisonKeyVal = APP.saisonAffichee || saisonKey(CONFIG.saison);
    const saison    = saisonLabel(saisonKeyVal);

    // Commentaire admin sur le classement général (stocké au niveau de la saison)
    let commentaireClassement = '';
    try {
      const saisonSnap = await APP.db.collection('saisons').doc(saisonKeyVal).get();
      commentaireClassement = saisonSnap.exists ? (saisonSnap.data().commentaireClassement || '') : '';
    } catch(e) { /* silencieux */ }

    let html = '<div class="card">';
    html += '<div class="card-title">🏆 Classement général — ' + saison + '</div>';



    // Bandeau ESPN (classement réel + buteur)
    if (avecBonus && classementReel && classementReel.length > 0) {
      const top3 = classementReel.slice(0,3).map(e => e.nom).join(', ');
      const flop2Aff = classementReel.slice(-2).map(e => e.nom).join(', ');
      html += '<div style="background:var(--bleu-l);border-radius:var(--border-radius-md);'
        + 'padding:10px 12px;margin-bottom:12px;font-size:12px;color:var(--bleu)">'
        + '<div style="margin-bottom:4px"><strong>🏆 Classement ESPN :</strong></div>'
        + '<div>Top 3 : <strong>' + top3 + '</strong></div>'
        + '<div>17e et 18e : <strong>' + flop2Aff + '</strong></div>'
        + (buteurReel ? '<div>⚽ Meilleur buteur : <strong>' + (buteurReel.ex || [buteurReel.nom]).join(' / ') + '</strong> (' + buteurReel.buts + ' but' + (buteurReel.buts > 1 ? 's' : '') + ')</div>' : '')
        + '</div>';
    } else if (avecBonus && espnErreur) {
      html += '<div style="background:var(--rouge-l);border-radius:8px;padding:8px 12px;'
        + 'margin-bottom:10px;font-size:12px;color:var(--rouge)">⚠️ ESPN indisponible</div>';
    }

    // En-tête colonnes
    html += '<div style="display:grid;grid-template-columns:32px 1fr '
      + (avecBonus ? '60px 60px' : '60px')
      + ' 40px;gap:4px;padding:4px 8px;font-size:10px;font-weight:500;'
      + 'color:var(--gris);text-transform:uppercase;margin-bottom:4px">'
      + '<div></div><div>Joueur</div>'
      + (avecBonus ? '<div style="text-align:right">Sans</div><div style="text-align:right">Avec</div>' : '<div style="text-align:right">Pts</div>')
      + (APP.argentActif ? '<div style="text-align:right">Gains</div>' : '<div></div>')
      + '</div>';

    sorted.forEach((jo, i) => {
      const rang     = i + 1;
      const ptsBase  = ptsSansBonus[jo.id] || 0;
      const ptsTotal = totaux[jo.id].pts || 0;
      const bonusPts = ptsTotal - ptsBase;
      const gains    = totaux[jo.id].gains || 0;
      const isMe     = jo.id === monId;
      const det      = bonusDetails[jo.id] || {};
      const hasDet   = Object.keys(det).length > 0;

      html += '<div class="classement-row' + (isMe ? ' moi' : '') + '"'
        + ' style="cursor:pointer" data-joueur-id="' + jo.id + '"'
        + ' onclick="toggleDetailJoueur(this.dataset.joueurId)"'
        + '>'
        + '<div class="rang-badge ' + (rang<=3?'rang-'+rang:'rang-other') + '">'
        + (rang<=3?['🥇','🥈','🥉'][i]:rang) + '</div>'
        + '<div class="classement-nom">' + jo.emoji + ' ' + jo.nom
        + (totaux[jo.id].jokerDetail ? ' <span title="Joker J' + totaux[jo.id].jokerDetail.journee
            + '" style="font-size:12px">🃏</span>' : '')
        + ' <span id="arrow-' + jo.id + '" style="display:inline-block;font-size:15px;font-weight:700;color:var(--orange);transition:transform .2s ease;margin-left:2px">▸</span>'
        + '</div>';

      if (avecBonus) {
        html += '<div style="text-align:right;font-size:13px;color:var(--gris)">'
          + ptsBase + '<span style="font-size:10px">pts</span></div>';
        html += '<div style="text-align:right">'
          + '<span style="font-size:15px;font-weight:700;color:var(--orange)">' + ptsTotal + '</span>'
          + '<span style="font-size:10px;color:var(--gris)">pts</span>'
          + (bonusPts > 0 ? '<br><span style="font-size:10px;color:var(--or)">+' + bonusPts + 'b</span>' : '')
          + '</div>';
      } else {
        html += '<div class="classement-pts">' + ptsTotal + '<span>pts</span></div>';
      }

      if (APP.argentActif) html += '<div class="classement-gains">' + gains + '€</div>';
      else html += '<div></div>';
      html += '</div>';

      // Panneau dépliable (toggle au clic sur la ligne) : stats de saison
      // toujours présentes, + joker et bonus s'il y en a.
      const jokerDet = totaux[jo.id].jokerDetail;
      const detLabels = {
        champion:     "Champion",
        top3Ordre:    "Top 3 dans l'ordre",
        top3Desordre: "Top 3 dans le désordre",
        top2sur3:     "2 équipes sur 3",
        flop2Ordre:   "17e et 18e dans l'ordre",
        flop2Desordre:"17e et 18e dans le désordre",
        buteur:       "Meilleur buteur",
        nbuts:        "Nombre de buts exact",
      };
      let detHtml = '<div id="detail-joueur-' + jo.id + '" style="display:none;'
        + 'background:var(--or-l);border-radius:8px;padding:10px 12px;'
        + 'margin:-6px 8px 6px 8px;font-size:12px">';

      // Ligne joker
      if (jokerDet) {
        detHtml += '<div style="display:flex;justify-content:space-between;padding:3px 0;'
          + 'border-bottom:1px dashed var(--or);margin-bottom:4px">'
          + '<span>🃏 Joker J' + jokerDet.journee + ' (×2)</span>'
          + '<span style="font-weight:600;color:var(--or)">'
          + jokerDet.ptsBase + ' → ' + jokerDet.ptsDouble + ' pts</span></div>';
      }

      // Lignes bonus
      if (avecBonus && hasDet) {
        Object.entries(det).forEach(([k, v]) => {
          detHtml += '<div style="display:flex;justify-content:space-between;padding:2px 0">'
            + '<span>🎯 ' + (detLabels[k] || k) + '</span>'
            + '<span style="font-weight:600;color:var(--or)">+' + v + ' pts</span></div>';
        });
        detHtml += '<div style="border-top:1px solid var(--or);margin-top:4px;padding-top:4px;'
          + 'display:flex;justify-content:space-between;font-weight:600">'
          + '<span>Total bonus</span>'
          + '<span style="color:var(--or)">+' + Object.values(det).reduce((a,b)=>a+b,0) + ' pts</span>'
          + '</div>';
      }

      // ── Statistiques de la saison ──────────────────────────
      const s = stats[jo.id];
      const pctBons = s.totalPronosJoues > 0
        ? Math.round((s.bonsPronostics / s.totalPronosJoues) * 100)
        : null;
      const pctParticipation = s.journeesJouees > 0
        ? Math.round((s.journeesSoumises / s.journeesJouees) * 100)
        : null;

      const statLigne = (icone, label, valeur) =>
        '<div style="display:flex;justify-content:space-between;padding:3px 0">'
        + '<span>' + icone + ' ' + label + '</span>'
        + '<span style="font-weight:600">' + valeur + '</span></div>';

      if (jokerDet || (avecBonus && hasDet)) {
        detHtml += '<div style="border-top:1px dashed var(--or);margin:6px 0 4px"></div>';
      }
      detHtml += '<div style="font-size:10px;font-weight:600;color:var(--or);text-transform:uppercase;margin-bottom:2px">📊 Statistiques de la saison</div>';
      detHtml += statLigne('🎯', 'Bons pronostics', pctBons !== null ? pctBons + '%' : '—');
      detHtml += statLigne('🏅', 'Journées gagnées', s.journeesGagnees);
      detHtml += statLigne('💯', 'Scores exacts', s.scoresExacts);
      detHtml += statLigne('🔥', 'Meilleure journée', s.meilleureJournee + ' pts');
      detHtml += statLigne('📝', 'Taux de participation', pctParticipation !== null ? pctParticipation + '%' : '—');
      if (s.bonusJourneeObtenus > 0) {
        detHtml += statLigne('🎁', 'Bonus 8/9 obtenus', s.bonusJourneeObtenus);
      }
      if (s.penalitesRetard > 0) {
        detHtml += statLigne('⚠️', 'Soumissions tardives', s.penalitesRetard);
      }

      detHtml += '</div>';
      html += detHtml;
    });

    html += '</div>';

    // ── La Gazette : commentaire sur le classement général, en fin de page ──
    // Masquée pour les joueurs si vide. Reste visible pour l'admin (seul endroit
    // pour rédiger un premier commentaire, pas de modal séparé ici).
    const aCommentaireClassement = commentaireClassement.trim().length > 0;
    if (aCommentaireClassement || APP.estAdmin) {
      html += '<div class="card mt-12">';
      html += '<div class="card-title" style="justify-content:center">🗞️ LA GAZETTE DE TOUSSI\'PRONOS</div>';
      if (aCommentaireClassement) {
        html += '<p style="font-size:13px;line-height:1.6;margin:0;white-space:pre-wrap">'
          + commentaireClassement.trim() + '</p>';
      }
      if (APP.estAdmin) {
        html += '<div style="margin-top:' + (aCommentaireClassement ? '12px' : '0') + '">'
          + '<textarea id="admin-commentaire-classement" class="profil-input" rows="4"'
          + ' placeholder="Le récap savoureux du classement général, avec ou sans emojis..."'
          + ' style="resize:vertical;font-family:inherit;font-size:13px">' + commentaireClassement + '</textarea>'
          + '<button class="btn-primary" onclick="sauverCommentaireClassement(\'' + saisonKeyVal + '\')" style="margin-top:6px;font-size:13px;padding:8px">'
          + '📝 Publier</button></div>';
      }
      html += '</div>';
    }

    if (container) container.innerHTML = html;
  }).catch(e => {
    console.error(e);
    if (container) container.innerHTML = '<div class="empty-state"><div class="icon">⚠️</div><p>Erreur</p></div>';
  });
}


function chargerClassementJournee(j) {
  const container = document.getElementById('classement-content');
  if (container) container.innerHTML = '<div class="loading"><div class="spinner"></div>Chargement J' + j + '...</div>';

  dbSaison('journees', `j${j}`).get().then(snap => {
    if (!snap.exists) {
      container.innerHTML = '<div class="empty-state"><div class="icon">📭</div><p>Journée ' + j + ' non disponible.</p></div>';
      return;
    }
    const snapData = snap.data();
    const matchs   = snapData.matchs || [];
    let soumissions = snapData.soumissions || {};
    if (Object.keys(soumissions).length === 0) {
      Object.keys(snapData).forEach(k => {
        if (k.startsWith('soumissions.')) soumissions[k.replace('soumissions.','')] = snapData[k];
      });
    }

    const statuts = snapData.statuts || {};

    // Calculer les points de chaque joueur pour cette journée
    const ptsJ  = Object.fromEntries(APP.joueurs.map(jo => [jo.id,
      matchs.reduce((acc, match, idx) => {
        const p = soumissions[jo.id]?.[idx];
        return acc + (p && match.scoreReel ? calculerPoints(p, match.scoreReel) || 0 : 0);
      }, 0)]));

    // Bonus "8 ou 9 bons pronos sur 9"
    const bonusInfoParJoueur = {};
    APP.joueurs.forEach(jo => {
      const info = calculerBonusJournee(soumissions[jo.id], matchs);
      bonusInfoParJoueur[jo.id] = info;
      if (info.bonusObtenu) ptsJ[jo.id] = (ptsJ[jo.id] || 0) + info.ptsBonus;
    });

    // Trier tous les joueurs (soumis ou non) par points décroissants,
    // et à égalité, par heure de soumission de la grille (le plus tôt gagne)
    const sorted = APP.joueurs.slice()
      .sort(comparerAvecDepartage(ptsJ, statuts));

    const monId   = APP.joueurActif?.id;
    const aTousScores = matchs.length > 0 && matchs.every(m => m.scoreReel !== null);

    let html = '<div class="card"><div class="card-title">📊 Classement Journée ' + j + '</div>';

    if (!aTousScores) {
      html += '<p class="text-sm text-muted" style="margin-bottom:10px">⏳ Scores pas encore tous entrés — points provisoires</p>';
    }

    const medals = { 1:'🥇', 2:'🥈', 3:'🥉' };
    let ptsPrecedents = -1, rangCourant = 1;

    sorted.forEach((jo, i) => {
      const pts  = ptsJ[jo.id] || 0;
      const rang = (pts !== ptsPrecedents) ? i + 1 : rangCourant;
      rangCourant = rang; ptsPrecedents = pts;
      const gain = [CONFIG.gains.premier, CONFIG.gains.deuxieme, CONFIG.gains.troisieme][rang-1] || 0;
      const isMe = jo.id === monId;

      const aSoumis2 = !!soumissions[jo.id];
      const bInfo = bonusInfoParJoueur[jo.id];
      const compteurBons = (aSoumis2 && bInfo.nbJoues > 0)
        ? '<br><small class="compteur-bons">🎯 ' + bInfo.nbBons + '/' + bInfo.nbJoues + '</small>'
        : '';
      const badgeBonus = bInfo.bonusObtenu
        ? '<br><small class="ligne-supplement" style="color:var(--vert)">🎁 +' + bInfo.ptsBonus + ' pts bonus</small>'
        : '';
      html += '<div class="classement-row' + (isMe ? ' moi' : '') + '"'
        + (aSoumis2 ? '' : ' style="opacity:0.4"') + '>'
        + '<div class="rang-badge ' + (aSoumis2 && rang <= 3 ? 'rang-' + rang : 'rang-other') + '">'
        + (aSoumis2 ? (medals[rang] || rang) : '—') + '</div>'
        + '<div class="classement-nom">' + jo.emoji + ' ' + jo.nom + compteurBons + '</div>'
        + '<div class="classement-pts"><span class="pts-nombre">' + (aSoumis2 ? pts : '0') + '<span>pts</span></span>' + badgeBonus + '</div>'
        + (APP.argentActif && aTousScores && gain > 0 && aSoumis2
            ? '<div class="classement-gains">+' + gain + '€</div>'
            : '<div></div>')
        + '</div>';
    });

    html += '</div>';

    if (container) container.innerHTML = html;
  }).catch(e => {
    console.error(e);
    if (container) container.innerHTML = '<div class="empty-state"><div class="icon">⚠️</div><p>Erreur</p></div>';
  });
}


// ── Bonus ─────────────────────────────────────────────────────
// Visible dès la Journée 1. Doit être soumis avant le début de la journée
// CONFIG.regles.bonusSaisonAvantJournee (deadline = celle de cette journée,
// déjà calculée comme 1h avant son premier match).
async function recupererDeadlineBonus() {
  try {
    const snap = await dbSaison('journees', `j${CONFIG.regles.bonusSaisonAvantJournee}`).get();
    return snap.exists ? (snap.data().deadline || null) : null;
  } catch(e) { return null; }
}

function chargerBonus() {
  const monId=APP.joueurActif?.id;
  const unsub=dbSaison('bonus', 'saison').onSnapshot(async snap => {
    const deadlineBonus = await recupererDeadlineBonus();
    renderBonus(snap.exists?snap.data():{}, monId, deadlineBonus);
  });
  APP.ecouteurs.push(unsub);
}

function renderBonus(data,monId,deadlineBonus) {
  const container = document.getElementById('tab-bonus');
  if (!container) return;

  const mb  = monId ? (data[monId] || {}) : {};
  const js  = !!data[monId + '_soumis'];
  const ro  = (js && !APP.estAdmin) ? 'readonly' : '';

  // Liste équipes dynamique ou fallback statique
  const eq = (APP.equipesL1 && APP.equipesL1.length > 0)
    ? APP.equipesL1
    : ['Angers','Auxerre','Brest','Le Havre','Le Mans','Lens','Lille',
       'Lorient','Lyon','Marseille','Monaco','Nice',
       'Paris FC','Paris SG','Rennes','Strasbourg','Toulouse','Troyes'].sort();

  const datalist = '<datalist id="eq-bonus-list">' +
    eq.map(e => '<option value="' + e + '">').join('') + '</datalist>';

  // En-tête de section coloré
  function secHdr(icon, titre, pts, bg, color) {
    return '<div style="display:flex;align-items:center;gap:8px;padding:8px 12px;' +
           'border-radius:var(--border-radius-md);margin-bottom:10px;background:' + bg + '">' +
           '<span style="font-size:16px">' + icon + '</span>' +
           '<span style="font-size:13px;font-weight:500;color:' + color + '">' + titre + '</span>' +
           '<span style="margin-left:auto;font-size:11px;font-weight:500;' +
           'background:var(--color-background-primary);color:' + color + ';' +
           'padding:2px 8px;border-radius:20px">' + pts + '</span></div>';
  }

  // Champ de saisie
  function inpF(id, label, placeholder, type) {
    type = type || 'text';
    var val = mb[id.replace('b-', '')] || '';
    return '<div style="display:flex;flex-direction:column;gap:2px">' +
           '<span style="font-size:11px;color:var(--color-text-secondary)">' + label + '</span>' +
           '<input list="eq-bonus-list" id="' + id + '" type="' + type + '" class="bonus-input"' +
           ' value="' + val + '" placeholder="' + placeholder + '" ' + ro + '></div>';
  }

  // Date limite formatée (deadline de la journée bonusSaisonAvantJournee)
  const now = Date.now();
  const delaiDepasse = deadlineBonus && now >= deadlineBonus;
  const deadlineTxt  = deadlineBonus
    ? new Date(deadlineBonus).toLocaleString('fr-FR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })
    : null;

  // Une fois le délai dépassé : plus de formulaire. On affiche les pronostics
  // de tout le monde + la situation actuelle (podium, 2 derniers, meilleur buteur).
  if (delaiDepasse) {
    afficherBonusApresCloture(container, data, monId, js);
    return;
  }

  // Message statut
  var statusMsg;
  if (js) {
    statusMsg = '<div style="background:var(--color-background-success);border-radius:8px;' +
                'padding:8px 12px;font-size:12px;color:var(--color-text-success);' +
                'margin-bottom:14px;display:flex;align-items:center;gap:6px">' +
                '&#10003; Vos pronostics sont soumis et verrouilles.</div>';
  } else if (delaiDepasse) {
    statusMsg = '<div style="background:var(--rouge-l);border-radius:8px;' +
                'padding:8px 12px;font-size:12px;color:var(--rouge);' +
                'margin-bottom:14px;display:flex;align-items:center;gap:6px">' +
                '⏱️ Le délai est dépassé (Journée ' + CONFIG.regles.bonusSaisonAvantJournee +
                ' déjà commencée) — les pronostics de fin de saison ne peuvent plus être soumis.</div>';
  } else {
    statusMsg = '<div style="background:var(--or-l);border:1px solid var(--or);border-radius:8px;' +
                'padding:8px 12px;margin-bottom:14px;font-size:12px;color:#5A4300;line-height:1.5">' +
                '⚠️ <strong>À compléter avant le début de la Journée ' + CONFIG.regles.bonusSaisonAvantJournee + '</strong>' +
                (deadlineTxt ? ' (' + deadlineTxt + ')' : '') +
                '. Soumis une seule fois, non modifiable ensuite.</div>';
  }

  // Bouton soumettre (désactivé une fois le délai dépassé)
  var btnSoumettre = (!js && monId && !delaiDepasse)
    ? '<button class="btn-soumettre" onclick="soumettreBonus()" style="margin-top:4px">' +
      '&#10003; Soumettre mes pronostics de fin de saison</button>'
    : '';

  // Construire le HTML
  var html = '<div style="padding:16px">' + datalist + statusMsg;

  // TOP 3
  html += '<div style="margin-bottom:16px">';
  html += secHdr("&#127942;", "Podium - Top 3", "jusqu'à 50 pts",
                 "var(--color-background-warning)", "var(--color-text-warning)");
  html += '<div style="display:grid;grid-template-columns:28px 1fr;gap:8px;' +
          'align-items:center;margin-bottom:8px">';
  html += '<div style="width:28px;height:28px;border-radius:50%;background:#FFD700;' +
          'color:#7B5C00;display:flex;align-items:center;justify-content:center;' +
          'font-size:16px;flex-shrink:0">&#129351;</div>';
  html += inpF('b-champion', 'Champion - 1er', 'Equipe gagnante du titre');
  html += '</div>';
  html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-left:36px">';
  html += inpF('b-top2', '&#129352; 2eme', 'Equipe');
  html += inpF('b-top3', '&#129353; 3eme', 'Equipe');
  html += '</div></div>';

  // 17e ET 18e (relégation)
  html += '<div style="margin-bottom:16px">';
  html += secHdr("&#128308;", "17e et 18e (relégation)", "jusqu'à 25 pts",
                 "var(--color-background-danger)", "var(--color-text-danger)");
  html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">';
  html += inpF('b-flop1', '17e (avant-dernier)', 'Equipe');
  html += inpF('b-flop2', '18e (dernier)', 'Equipe');
  html += '</div></div>';

  // BUTEUR
  html += '<div style="margin-bottom:16px">';
  html += secHdr("&#9917;", "Meilleur buteur", "jusqu'à 25 pts",
                 "var(--color-background-info)", "var(--color-text-info)");
  html += '<div style="display:grid;grid-template-columns:1fr 80px;gap:8px;align-items:end">';
  html += '<div style="display:flex;flex-direction:column;gap:2px">';
  html += '<span style="font-size:11px;color:var(--color-text-secondary)">Nom du joueur</span>';
  html += '<input id="b-buteur" class="bonus-input" value="' + (mb.buteur || '') + '"' +
          ' placeholder="Ex: Mbappe" ' + ro + ' style="font-size:13px"></div>';
  html += '<div style="display:flex;flex-direction:column;gap:2px">';
  html += '<span style="font-size:11px;color:var(--color-text-secondary)">Buts</span>';
  html += '<input id="b-nbuts" type="number" class="bonus-input" value="' + (mb.nbuts || '') + '"' +
          ' placeholder="22" min="0" ' + ro + ' style="font-size:13px;text-align:center"></div>';
  html += '</div></div>';

  html += btnSoumettre;

  // Une fois qu'on a soumis (et si le réglage l'autorise), on voit les
  // pronostics bonus de tous les autres joueurs ayant eux aussi soumis —
  // même principe que pour la grille hebdomadaire.
  if (js && CONFIG.regles.revelerApresSoumission !== false) {
    html += afficherBonusAutresJoueurs(data, monId);
  }

  html += '</div>';
  container.innerHTML = html;
}

// ── Onglet Bonus après clôture : tous les pronostics + situation actuelle ──
let _bonusRenderToken = 0;

async function afficherBonusApresCloture(container, data, monId, jaiSoumis) {
  const token = ++_bonusRenderToken;

  // Situation déjà en cache (< 5 min) : un seul rendu, sans clignotement
  const cache = APP._situationESPN;
  const enCache = cache && Date.now() - cache.at < 5 * 60 * 1000 ? cache.data : null;
  if (enCache) {
    container.innerHTML = htmlBonusApresCloture(data, monId, jaiSoumis, enCache, null);
    return;
  }

  // Sinon : premier rendu immédiat (sans surlignage), puis mise à jour quand ESPN répond
  container.innerHTML = htmlBonusApresCloture(data, monId, jaiSoumis, null, 'chargement');
  let situation = null, erreur = null;
  try { situation = await recupererSituationESPN(); }
  catch (e) { erreur = e.message || 'ESPN indisponible'; }
  if (token !== _bonusRenderToken) return; // un rendu plus récent a pris le relais
  container.innerHTML = htmlBonusApresCloture(data, monId, jaiSoumis, situation, erreur);
}

function htmlBonusApresCloture(data, monId, jaiSoumis, situation, etat) {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  let html = '<div style="padding:16px">';

  // ── Statut du joueur connecté ──
  if (monId) {
    html += jaiSoumis
      ? '<div style="background:var(--vert-l);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--vert);margin-bottom:12px">✓ Vos pronostics de fin de saison sont soumis et verrouillés.</div>'
      : '<div style="background:var(--rouge-l);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--rouge);margin-bottom:12px">⏱️ Le délai est dépassé : vous n\'avez pas soumis de pronostics de fin de saison.</div>';
  }

  // ── Situation actuelle (ESPN) ──
  const cl = situation?.classement || [];
  const n = cl.length;
  html += '<div class="card" style="margin-bottom:12px">';
  html += '<div class="card-title" style="margin-bottom:6px">📊 Situation actuelle'
        + (situation ? '<span style="margin-left:auto;font-size:10px;font-weight:400;color:var(--gris)">ESPN · maj '
          + new Date(situation.majAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '</span>' : '')
        + '</div>';

  if (!situation) {
    html += etat === 'chargement'
      ? '<p class="text-sm text-muted" style="margin:6px 0">Chargement du classement…</p>'
      : '<p class="text-sm" style="margin:6px 0;color:var(--rouge)">⚠️ Classement ESPN indisponible pour le moment — réessayez plus tard.</p>';
  } else {
    const ligne = (icone, nom, droite) =>
      '<div class="bs-ligne"><span>' + icone + ' <strong>' + esc(nom) + '</strong></span><span class="bs-droite">' + droite + '</span></div>';
    const pts = e => (e.pts != null ? e.pts + ' pts' : '');
    html += '<div class="bs-titre">Podium</div>';
    ['🥇', '🥈', '🥉'].forEach((m, i) => { if (cl[i]) html += ligne(m, cl[i].nom, pts(cl[i])); });
    if (n >= 2) {
      html += '<div class="bs-titre">Les 2 derniers</div>';
      html += ligne('🔴', cl[n - 2].rang + 'e · ' + cl[n - 2].nom, pts(cl[n - 2]));
      html += ligne('🔴', cl[n - 1].rang + 'e · ' + cl[n - 1].nom, pts(cl[n - 1]));
    }
    html += '<div class="bs-titre">Meilleur buteur</div>';
    const b = situation.buteur;
    if (!b) {
      html += '<p class="text-sm text-muted" style="margin:4px 0">Pas encore de buteur recensé.</p>';
    } else if (b.ex.length === 1) {
      html += ligne('⚽', b.nom, b.buts + ' but' + (b.buts > 1 ? 's' : ''));
    } else {
      html += ligne('⚽', b.ex.length + ' joueurs à égalité', b.buts + ' but' + (b.buts > 1 ? 's' : ''));
      html += '<div class="bs-ex-aequo">' + b.ex.map(esc).join(' · ') + '</div>';
    }
  }
  html += '</div>';

  // ── Tableau des pronostics de tous les joueurs ──
  const LIGNES = [
    { cle: 'champion', label: '🥇 Champion' },
    { cle: 'top2',     label: '🥈 2e' },
    { cle: 'top3',     label: '🥉 3e' },
    { cle: 'flop1',    label: '🔴 17e' },
    { cle: 'flop2',    label: '🔴 18e' },
    { cle: 'buteur',   label: '⚽ Buteur' },
    { cle: 'nbuts',    label: '⚽ Buts' },
  ];
  const reel = { champion: cl[0]?.nom, top2: cl[1]?.nom, top3: cl[2]?.nom, flop1: cl[n - 2]?.nom, flop2: cl[n - 1]?.nom };
  const groupePodium = cl.slice(0, 3).map(e => e.nom);
  const groupeFlop = n >= 2 ? cl.slice(-2).map(e => e.nom) : [];

  // Surlignage : 'bt-ok' = exact aujourd'hui, 'bt-proche' = bonne équipe mais pas à la bonne place
  const etatCellule = (cle, valeur, bPlayer) => {
    if (!situation || !valeur) return '';
    if (cle === 'champion' || cle === 'top2' || cle === 'top3') {
      if (reel[cle] && memeEquipeBonus(valeur, reel[cle])) return 'bt-ok';
      return groupePodium.some(t => memeEquipeBonus(valeur, t)) ? 'bt-proche' : '';
    }
    if (cle === 'flop1' || cle === 'flop2') {
      if (reel[cle] && memeEquipeBonus(valeur, reel[cle])) return 'bt-ok';
      return groupeFlop.some(t => memeEquipeBonus(valeur, t)) ? 'bt-proche' : '';
    }
    const buteurs = situation.buteur?.ex || [];
    if (cle === 'buteur') return buteurs.some(nom => memeJoueur(valeur, nom)) ? 'bt-ok' : '';
    if (cle === 'nbuts') {
      return (buteurs.some(nom => memeJoueur(bPlayer.buteur, nom)) && parseInt(valeur) === situation.buteur.buts) ? 'bt-ok' : '';
    }
    return '';
  };

  const joueurs = joueursOrdreResultats();
  let thFrozen = '<table class="rt-frozen"><thead><tr><th class="match-col" style="min-width:74px;width:74px">Pronostic</th></tr></thead><tbody>';
  LIGNES.forEach(l => { thFrozen += '<tr><td class="match-col bt-label">' + l.label + '</td></tr>'; });
  thFrozen += '</tbody></table>';

  let tScroll = '<table class="rt-scroll"><thead><tr>'
    + joueurs.map(jo => '<th class="bt-th' + (jo.id === monId ? ' col-moi' : '') + '" title="' + esc(jo.nom) + '">' + jo.emoji + ' ' + esc(jo.nom) + '</th>').join('')
    + '</tr></thead><tbody>';
  LIGNES.forEach(l => {
    tScroll += '<tr>' + joueurs.map(jo => {
      const soumis = !!data[jo.id + '_soumis'];
      const bp = data[jo.id] || {};
      const v = bp[l.cle];
      if (!soumis || v === undefined || v === '' || v === null) {
        return '<td class="bt-cell bt-vide' + (jo.id === monId ? ' col-moi' : '') + '">—</td>';
      }
      const classeEtat = etatCellule(l.cle, v, bp);
      return '<td class="bt-cell ' + classeEtat + (jo.id === monId ? ' col-moi' : '') + '">' + esc(v) + '</td>';
    }).join('') + '</tr>';
  });
  tScroll += '</tbody></table>';

  const nbSoumis = joueurs.filter(jo => data[jo.id + '_soumis']).length;
  html += '<div class="card" style="margin-bottom:12px">';
  html += '<div class="card-title" style="margin-bottom:8px">👀 Les pronostics de chacun'
        + '<span style="margin-left:auto;font-size:10px;font-weight:400;color:var(--gris)">' + nbSoumis + '/' + joueurs.length + ' soumis</span></div>';
  html += '<div class="resultats-table">' + thFrozen + '<div class="rt-scroll-outer">' + tScroll + '</div></div>';
  html += '<p class="text-sm text-muted" style="margin:8px 0 0;font-size:11px">'
        + '🟩 exact à ce jour · 🟨 bonne équipe, mais pas à la bonne place (podium / 2 derniers). Provisoire : ça évolue au fil de la saison.</p>';
  html += '</div></div>';
  return html;
}

function afficherBonusAutresJoueurs(data, monId) {
  const autresSoumis = APP.joueurs.filter(jo => jo.id !== monId && data[jo.id + '_soumis']);

  let html = '<div style="margin-top:18px">';
  html += '<div class="card-title" style="font-size:14px;margin-bottom:10px">👀 Les pronostics des autres</div>';

  if (autresSoumis.length === 0) {
    html += '<p class="text-sm text-muted">Personne d\'autre n\'a encore soumis ses pronostics de fin de saison.</p>';
    html += '</div>';
    return html;
  }

  html += autresSoumis.map(jo => {
    const b = data[jo.id] || {};
    return `
      <div style="background:var(--color-background-secondary);border-radius:10px;padding:10px 12px;margin-bottom:8px">
        <div style="font-size:13px;font-weight:600;margin-bottom:6px">${jo.emoji} ${jo.nom}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;font-size:12px;color:var(--color-text-secondary)">
          <div>🏆 Champion : <strong style="color:var(--color-text-primary)">${b.champion || '—'}</strong></div>
          <div>🥈 2e : <strong style="color:var(--color-text-primary)">${b.top2 || '—'}</strong></div>
          <div>🥉 3e : <strong style="color:var(--color-text-primary)">${b.top3 || '—'}</strong></div>
          <div>🔴 17e : <strong style="color:var(--color-text-primary)">${b.flop1 || '—'}</strong></div>
          <div>🔴 18e : <strong style="color:var(--color-text-primary)">${b.flop2 || '—'}</strong></div>
          <div>⚽ Buteur : <strong style="color:var(--color-text-primary)">${b.buteur || '—'}${b.nbuts ? ' (' + b.nbuts + ' buts)' : ''}</strong></div>
        </div>
      </div>`;
  }).join('');

  html += '</div>';
  return html;
}


async function soumettreBonus() {
  if(!APP.joueurActif||!confirm('Soumettre ? Non modifiable ensuite.')) return;
  const deadlineBonus = await recupererDeadlineBonus();
  if (deadlineBonus && Date.now() >= deadlineBonus) {
    showToast('⏱️ Trop tard, la Journée ' + CONFIG.regles.bonusSaisonAvantJournee + ' a déjà commencé', 'error');
    chargerTab('bonus');
    return;
  }
  try {
    await dbSaison('bonus', 'saison').set({
      [APP.joueurActif.id]: {
        champion:document.getElementById('b-champion').value, top2:document.getElementById('b-top2').value,
        top3:document.getElementById('b-top3').value, flop1:document.getElementById('b-flop1').value,
        flop2:document.getElementById('b-flop2').value,
        buteur:document.getElementById('b-buteur').value, nbuts:document.getElementById('b-nbuts').value,
      },
      [`${APP.joueurActif.id}_soumis`]:true,
    },{merge:true});
    showToast('✅ Pronostics fin de saison soumis !','success');
  } catch(e) { showToast('Erreur','error'); }
}

// ── Profil ─────────────────────────────────────────────────────
function chargerProfil() {
  const jo=APP.joueurActif;
  if(!jo&&!APP.estAdmin) { document.getElementById('tab-profil').innerHTML='<div style="padding:16px"><div class="empty-state"><p>Connectez-vous.</p></div></div>'; return; }
  if(APP.estAdmin&&!jo) { document.getElementById('tab-profil').innerHTML='<div style="padding:16px"><div class="empty-state"><div class="icon">🔧</div><p>Profil réservé aux joueurs.</p></div></div>'; return; }
  const emojis=['⚽','🦁','🐺','🦊','🐯','🦅','🦋','⚡','🌟','🔥','💎','🎯','🏆','🎭','🦄','🎸','🚀','🌈','⚓','🎪'];
  APP.db.collection('profils').doc(jo.id).get().then(snap=>{
    const p=snap.exists?snap.data():{emoji:jo.emoji,equipe:jo.equipe};
    document.getElementById('tab-profil').innerHTML=`<div style="padding:16px"><div class="card">
      <div class="card-title">👤 Mon Profil</div>
      <div style="text-align:center;margin-bottom:16px">
        <div style="font-size:56px" id="preview-emoji">${p.emoji||jo.emoji}</div>
        <div style="font-size:18px;font-weight:500">${jo.nom}</div></div>
      <label class="profil-label">Avatar</label>
      <div class="profil-avatar-picker">${emojis.map(e=>`<div class="avatar-option ${e===(p.emoji||jo.emoji)?'selected':''}" onclick="selEmoji('${e}')">${e}</div>`).join('')}</div>
      <div class="mt-12"><label class="profil-label">Équipe préférée</label>
        <input class="profil-input" id="input-equipe" value="${p.equipe||jo.equipe||''}" placeholder="Ex: Olympique Lyonnais"></div>
      <div class="mt-12"><label class="profil-label">Ma devise</label>
        <input class="profil-input" id="input-devise" value="${p.devise||''}" placeholder="Ex: Toujours premier !"></div>
      <button class="btn-primary mt-16" onclick="sauverProfil()">💾 Sauvegarder</button>
    </div></div>`;
  });
}

let emojiSelectionne=null;
function selEmoji(e) {
  emojiSelectionne=e;
  document.getElementById('preview-emoji').textContent=e;
  document.querySelectorAll('.avatar-option').forEach(el=>el.classList.toggle('selected',el.textContent.trim()===e));
}

async function sauverProfil() {
  if(!APP.joueurActif) return;
  const p={emoji:emojiSelectionne||APP.joueurActif.emoji,equipe:document.getElementById('input-equipe').value,devise:document.getElementById('input-devise').value,updatedAt:Date.now()};
  try {
    await APP.db.collection('profils').doc(APP.joueurActif.id).set(p,{merge:true});
    APP.joueurActif.emoji=p.emoji; APP.joueurActif.equipe=p.equipe;
    document.querySelector('.user-avatar').textContent=p.emoji;
    document.querySelector('.user-team').textContent=p.equipe;
    showToast('✅ Profil sauvegardé !','success');
  } catch(e) { showToast('Erreur','error'); }
}

// ── Admin journée ─────────────────────────────────────────────
async function ouvrirAdminJournee() {
  const j = APP.journeeActive;
  document.getElementById('modal-title').textContent = `📅 Admin — Journée ${j}`;
  document.getElementById('modal-body').innerHTML =
    `<div class="loading"><div class="spinner"></div>Chargement...</div>`;
  ouvrirModal();

  // Charger les données existantes de la journée
  let matchsActuels = [];
  let deadlineActuelle = '';
  let commentaireActuel = '';
  try {
    const snap = await dbSaison('journees', `j${j}`).get();
    if (snap.exists) {
      matchsActuels     = snap.data().matchs       || [];
      commentaireActuel = snap.data().commentaire  || '';
      const dl          = snap.data().deadline     || null;
      if (dl) {
        const d = new Date(dl);
        deadlineActuelle = datetimeLocalValue(d);
      }
    }
  } catch(e) { console.error(e); }

  // Compléter avec des matchs vides si moins de 9
  while (matchsActuels.length < CONFIG.nbMatchsParJournee) {
    matchsActuels.push({ domicile:'', exterieur:'', date:'', timestamp:null, scoreReel:null });
  }

  // Utiliser les équipes dynamiques si disponibles, sinon fallback statique
  const equipesL1 = (APP.equipesL1 && APP.equipesL1.length > 0)
    ? APP.equipesL1
    : ['Angers','Auxerre','Brest','Le Havre','Le Mans','Lens','Lille',
       'Lorient','Lyon','Marseille','Monaco','Nice',
       'Paris FC','Paris SG','Rennes','Strasbourg','Toulouse','Troyes'].sort();

  const datalistHtml = `<datalist id="eq-admin-list">${equipesL1.map(e => `<option value="${e}">`).join('')}</datalist>`;

  const matchsHtml = matchsActuels.map((m, idx) => {
    const uneHeureAvant   = m.timestamp ? m.timestamp - 3600000 : null;
    const encoreRouvrable = uneHeureAvant === null || Date.now() < uneHeureAvant;
    return `
    <div style="background:var(--color-background-secondary);border-radius:8px;
                padding:10px;margin-bottom:8px;border:1px solid var(--color-border-tertiary)">
      <div style="display:flex;align-items:center;gap:4px;margin-bottom:8px">
        <span style="font-size:11px;font-weight:500;color:var(--color-text-secondary);
                     min-width:20px">M${idx+1}</span>
        <input list="eq-admin-list" class="profil-input" id="m${idx}-dom"
          value="${m.domicile||''}" placeholder="Domicile"
          style="flex:1;font-size:13px;padding:7px 10px">
        <span style="font-weight:700;color:var(--gris);padding:0 4px">vs</span>
        <input list="eq-admin-list" class="profil-input" id="m${idx}-ext"
          value="${m.exterieur||''}" placeholder="Extérieur"
          style="flex:1;font-size:13px;padding:7px 10px">
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <input type="datetime-local" class="profil-input" id="m${idx}-date"
          value="${m.timestamp ? datetimeLocalValue(m.timestamp) : ''}"
          style="flex:1;font-size:12px;padding:6px 8px">
        <span style="font-size:11px;color:var(--gris);white-space:nowrap">Score :</span>
        <input type="number" id="m${idx}-sdom" min="0" max="20"
          value="${m.scoreReel?.dom ?? ''}" placeholder="—"
          style="width:36px;border:1px solid var(--color-border-tertiary);border-radius:6px;
                 text-align:center;font-size:13px;font-weight:700;padding:5px 2px">
        <span style="font-weight:700;color:var(--gris)">-</span>
        <input type="number" id="m${idx}-sext" min="0" max="20"
          value="${m.scoreReel?.ext ?? ''}" placeholder="—"
          style="width:36px;border:1px solid var(--color-border-tertiary);border-radius:6px;
                 text-align:center;font-size:13px;font-weight:700;padding:5px 2px">
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:8px;cursor:${encoreRouvrable?'pointer':'default'};
                    opacity:${encoreRouvrable?'1':'0.45'}">
        <input type="checkbox" id="m${idx}-reouvert" ${m.reouvert ? 'checked' : ''} ${encoreRouvrable?'':'disabled'}>
        <span style="font-size:12px;color:var(--or);font-weight:500">
          🔓 Rouvrir ce match (modifiable par les joueurs jusqu'à 1h avant le coup d'envoi)
        </span>
      </label>
      ${!encoreRouvrable ? '<p style="font-size:11px;color:var(--gris);margin:2px 0 0 24px">Coup d\'envoi trop proche ou déjà passé — réouverture impossible</p>' : ''}
    </div>`;
  }).join('');

  document.getElementById('modal-body').innerHTML = `
    ${datalistHtml}
    <div style="margin-bottom:12px">
      <label class="profil-label">⏰ Deadline de saisie des pronostics</label>
      <input type="datetime-local" class="profil-input" id="admin-deadline"
        value="${deadlineActuelle}" style="margin-bottom:4px">
      <p class="text-sm text-muted">= 1h avant le 1er match (auto si vous remplissez les dates)</p>
    </div>
    <hr class="divider">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
      <label class="profil-label" style="margin:0">⚽ Les 9 matchs</label>
      <button onclick="chargerDepuisAPI(${j}, this)"
        style="font-size:11px;background:var(--bleu-l);color:var(--bleu);
               border:none;border-radius:6px;padding:5px 10px;cursor:pointer;font-weight:500">
        🔄 Recharger depuis API
      </button>
    </div>
    ${matchsHtml}
    <button class="btn-primary" onclick="validerJourneeManuelle(${j})" style="margin-top:4px">
      ✅ Enregistrer la journée ${j}
    </button>
    <hr class="divider">
    <div style="margin-bottom:8px">
      <label class="profil-label">🗞️ La Gazette — commentaire de la journée (visible par tous, en bas de Résultats)</label>
      <textarea id="admin-commentaire-journee" class="profil-input" rows="8"
        placeholder="🚨 JOHANN PREND LES COMMANDES !&#10;&#10;Et c'est parti pour une nouvelle saison... Avec 20 points, il s'installe seul en tête..."
        style="resize:vertical;font-family:inherit;font-size:13px;line-height:1.5">${commentaireActuel}</textarea>
      <button class="btn-primary" onclick="sauverCommentaireJournee(${j})" style="margin-top:6px">
        📝 Publier dans la Gazette
      </button>
    </div>
    <hr class="divider">
    <button class="btn-danger" onclick="resetJournee(${j})">
      🗑️ Réinitialiser la journée ${j}
    </button>
    <p class="text-sm text-muted text-center mt-8">Efface tous les pronostics.</p>`;
}

// ── Sauvegarder uniquement le commentaire de la journée ────────
async function sauverCommentaireJournee(j) {
  const texte = document.getElementById('admin-commentaire-journee')?.value.trim() || '';
  try {
    await dbSaison('journees', `j${j}`).set({ commentaire: texte }, { merge: true });
    showToast(texte ? '💬 Commentaire publié' : '🗑️ Commentaire supprimé', 'success');
    chargerTab('resultats');
  } catch(e) {
    console.error(e);
    showToast('Erreur lors de la publication', 'error');
  }
}

// ── Sauvegarder le commentaire sur le classement général ────────
async function sauverCommentaireClassement(saisonKeyVal) {
  const texte = document.getElementById('admin-commentaire-classement')?.value.trim() || '';
  try {
    await APP.db.collection('saisons').doc(saisonKeyVal).set({ commentaireClassement: texte }, { merge: true });
    showToast(texte ? '💬 Commentaire publié' : '🗑️ Commentaire supprimé', 'success');
    chargerClassementSaison();
  } catch(e) {
    console.error(e);
    showToast('Erreur lors de la publication', 'error');
  }
}

// Recharger une journée depuis l'API et remplir les champs
// Recharge date/score depuis l'API, en retrouvant chaque match par NOM
// D'ÉQUIPE (jamais par position) — pour ne jamais désynchroniser l'ordre
// des matchs affichés avec les pronostics déjà soumis, qui sont, eux,
// stockés par position (index).
async function chargerDepuisAPI(j) {
  const saisonInput = CONFIG.saison;
  const btn = event.target;
  btn.textContent = '⏳ Chargement...';
  btn.disabled = true;

  const matchsAPI = await fetchJourneeAPI(j, saisonInput);
  if (!matchsAPI || matchsAPI.length === 0) {
    showToast(`Journée ${j} non trouvée sur TheSportsDB`, 'error');
    btn.textContent = '🔄 Recharger depuis API';
    btn.disabled = false;
    return;
  }

  let nbTrouves = 0, nbIntrouvables = 0;
  const utilises = new Set();

  for (let idx = 0; idx < CONFIG.nbMatchsParJournee; idx++) {
    const domInput = document.getElementById(`m${idx}-dom`);
    const extInput = document.getElementById(`m${idx}-ext`);
    if (!domInput || !domInput.value) continue; // slot vide, rien à faire

    // Retrouver, parmi les matchs API pas encore utilisés, celui qui
    // correspond à CE match déjà affiché (par nom d'équipe, jamais par position)
    const trouve = matchsAPI.find((m, i) =>
      !utilises.has(i) &&
      equipesCorrespondent(domInput.value, m.domicile) &&
      equipesCorrespondent(extInput.value, m.exterieur)
    );

    if (!trouve) { nbIntrouvables++; continue; }
    utilises.add(matchsAPI.indexOf(trouve));
    nbTrouves++;

    const date = document.getElementById(`m${idx}-date`);
    const sdom = document.getElementById(`m${idx}-sdom`);
    const sext = document.getElementById(`m${idx}-sext`);
    if (date && trouve.timestamp) date.value = datetimeLocalValue(trouve.timestamp);
    if (sdom && trouve.scoreReel?.dom !== undefined) sdom.value = trouve.scoreReel.dom ?? '';
    if (sext && trouve.scoreReel?.ext !== undefined) sext.value = trouve.scoreReel.ext ?? '';
  }

  // Auto-remplir deadline = 1h avant le 1er match (parmi ceux retrouvés)
  const premiersTs = Array.from({length: CONFIG.nbMatchsParJournee}, (_, idx) =>
    document.getElementById(`m${idx}-date`)?.value
  ).filter(Boolean).map(v => new Date(v).getTime());
  if (premiersTs.length > 0) {
    const dl = document.getElementById('admin-deadline');
    if (dl) dl.value = datetimeLocalValue(Math.min(...premiersTs) - 3600000);
  }

  btn.textContent = '✅ Rechargé';
  btn.disabled = false;
  if (nbIntrouvables > 0) {
    showToast(`${nbTrouves} match(s) mis à jour, ${nbIntrouvables} non retrouvé(s) sur l'API — vérifiez les noms d'équipe`, 'warning');
  } else {
    showToast(`${nbTrouves} match(s) mis à jour (dates/scores uniquement, ordre préservé)`, 'success');
  }
}

// Valider la journée saisie manuellement
async function validerJourneeManuelle(j) {
  const matchs = [];
  let premierTs = null;

  for (let idx = 0; idx < CONFIG.nbMatchsParJournee; idx++) {
    const dom  = document.getElementById(`m${idx}-dom`)?.value?.trim()  || '';
    const ext  = document.getElementById(`m${idx}-ext`)?.value?.trim()  || '';
    const dateV = document.getElementById(`m${idx}-date`)?.value        || '';
    const sdom = document.getElementById(`m${idx}-sdom`)?.value;
    const sext = document.getElementById(`m${idx}-sext`)?.value;

    const ts = dateV ? new Date(dateV).getTime() : null;
    if (ts && !premierTs) premierTs = ts;

    const scoreReel = (sdom !== '' && sext !== '' && sdom !== undefined && sext !== undefined)
      ? { dom: parseInt(sdom), ext: parseInt(sext) }
      : null;

    const reouvert = document.getElementById(`m${idx}-reouvert`)?.checked || false;

    matchs.push({
      domicile:  dom,
      exterieur: ext,
      date:      ts ? formaterDateFromDate(new Date(ts)) : '',
      timestamp: ts,
      scoreReel,
      idApi: null,
      reouvert,
    });
  }

  // Deadline : champ manuel OU 1h avant le 1er match
  const dlInput = document.getElementById('admin-deadline')?.value;
  const deadline = dlInput
    ? new Date(dlInput).getTime()
    : premierTs ? premierTs - (CONFIG.regles.delaiAvantMatchMinutes * 60000) : null;

  try {
    const ref = dbSaison('journees', `j${j}`);
    const snap = await ref.get();
    const soumissions = snap.exists ? (snap.data().soumissions || {}) : {};
    const statuts     = snap.exists ? (snap.data().statuts     || {}) : {};

    await ref.set({ matchs, deadline, soumissions, statuts, valideAt: Date.now(), valideAdmin: true });

    fermerModal();
    showToast(`✅ Journée ${j} enregistrée !`, 'success');

    // Mettre à jour la détection de journée courante
    APP.journeeActive = await detecterJourneeCouranteFirestore().catch(() => APP.journeeActive);
    const badge = document.getElementById('header-journee-badge');
    if (badge) badge.textContent = `J.${APP.journeeActive}`;

    chargerTab('grille');
  } catch(e) {
    console.error(e);
    showToast('Erreur enregistrement', 'error');
  }
}

async function saisirDeadline(j) {
  const val=document.getElementById('admin-deadline')?.value;
  if(!val) return;
  try { await dbSaison('journees', `j${j}`).set({deadline:new Date(val).getTime()},{merge:true}); fermerModal(); showToast(`⏰ Deadline J${j} enregistrée`,'success'); }
  catch(e) { showToast('Erreur','error'); }
}

async function resetJournee(j) {
  if(!confirm(`Réinitialiser la journée ${j} ?\nTous les pronostics seront effacés.`)) return;
  try { await dbSaison('journees', `j${j}`).set({soumissions:{},statuts:{}},{merge:true}); fermerModal(); showToast(`✅ Journée ${j} réinitialisée`,'warning'); chargerTab('grille'); }
  catch(e) { showToast('Erreur reset','error'); }
}

// ── Modal ────────────────────────────────────────────────────
function ouvrirModal() { document.getElementById('modal-overlay').classList.add('show'); }
function fermerModal()  { document.getElementById('modal-overlay').classList.remove('show'); }
document.getElementById('modal-overlay')?.addEventListener('click', e => {
  if(e.target===document.getElementById('modal-overlay')) fermerModal();
});

// ── Toast ────────────────────────────────────────────────────
let toastTimer=null;
function showToast(msg,type='default') {
  const el=document.getElementById('toast'); if(!el) return;
  el.textContent=msg; el.className=`toast ${type} show`;
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>el.classList.remove('show'),3000);
}

// ── Utilitaires ──────────────────────────────────────────────
function genererMatchsVides() {
  return Array.from({length:CONFIG.nbMatchsParJournee},(_,i)=>({domicile:`Équipe ${i+1} D`,exterieur:`Équipe ${i+1} E`,date:'',scoreReel:null}));
}

// ── Sauvegarde règles soumissions tardives (session uniquement) ─
// Pour rendre permanent : modifier config.js
function sauverRegleSansProno(val) {
  CONFIG.regles.sansPronostic = val;
  showToast('Règle mise à jour (non permanente — modifiez config.js)', 'warning');
}
function sauverPenalite(val) {
  if (isNaN(val) || val > 0) return;
  CONFIG.regles.penaliteRetard = val;
  showToast('Pénalité mise à jour (non permanente — modifiez config.js)', 'warning');
}
function sauverDelaiReouverture(val) {
  if (isNaN(val) || val < 1) return;
  CONFIG.regles.delaiReouvretureHeures = val;
  showToast('Délai mis à jour (non permanent — modifiez config.js)', 'warning');
}

function sauverRetardsOfferts(val) {
  if (isNaN(val) || val < 0) return;
  CONFIG.regles.retardsSansPenalite = val;
  showToast('Réglage mis à jour (non permanent — modifiez config.js)', 'warning');
}

// Recalcule le numéro de retard et la pénalité de TOUTES les soumissions tardives
// de la saison, joueur par joueur, dans l'ordre des journées.
async function recalculerPenalitesRetard() {
  if (!penaliteRetardActive()) { showToast('La pénalité de retard est désactivée : rien à recalculer', 'warning'); return; }
  const offerts = CONFIG.regles.retardsSansPenalite || 0;
  if (!confirm('Recalculer les pénalités de retard de toutes les journées ?\n'
    + '• Les ' + offerts + ' premiers retards de chaque joueur : sans pénalité\n'
    + '• À partir du ' + (offerts + 1) + 'e : ' + CONFIG.regles.penaliteRetard + ' pts\n\n'
    + 'Des points déjà affichés peuvent changer.')) return;

  const btn = document.getElementById('btn-recalc-retards');
  const zone = document.getElementById('resultat-recalc-retards');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Recalcul en cours…'; }

  try {
    const compteur = {};
    const modifs = [];
    for (let j = 1; j <= CONFIG.nbJournees; j++) {
      const ref = dbSaison('journees', `j${j}`);
      const snap = await ref.get();
      if (!snap.exists) continue;
      const statuts = snap.data().statuts || {};
      const nouveaux = { ...statuts };
      let change = false;
      Object.entries(statuts).forEach(([jid, st]) => {
        if (!st?.tardif) return;
        compteur[jid] = (compteur[jid] || 0) + 1;
        const numero = compteur[jid];
        const pen = penaliteDuRetard(numero);
        if (st.numeroRetard !== numero || st.penalite !== pen) {
          nouveaux[jid] = { ...st, numeroRetard: numero, penalite: pen };
          change = true;
          const nom = APP.joueurs.find(x => x.id === jid)?.nom || jid;
          modifs.push('J' + j + ' · ' + nom + ' : retard n°' + numero + ' → ' + (pen ? pen + ' pts' : 'sans pénalité'));
        }
      });
      if (change) await ref.set({ statuts: nouveaux }, { merge: true });
    }
    if (zone) {
      zone.innerHTML = modifs.length
        ? '<div class="text-sm" style="margin-bottom:10px;color:var(--vert)"><strong>' + modifs.length + ' soumission(s) mise(s) à jour :</strong><br>' + modifs.join('<br>') + '</div>'
        : '<div class="text-sm text-muted" style="margin-bottom:10px">Rien à modifier : tout est déjà conforme à la règle.</div>';
    }
    showToast(modifs.length ? '✅ ' + modifs.length + ' pénalité(s) recalculée(s)' : 'Rien à modifier', 'success');
  } catch (e) {
    console.error('recalculerPenalitesRetard:', e);
    showToast('Erreur : ' + (e.message || e), 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔁 Recalculer les pénalités de retard'; }
  }
}

// ── Rafraîchir les scores depuis ESPN ────────────────────────

// ── Auto-refresh ESPN quand des matchs sont en cours ─────────
function gererAutoRefreshESPN(j, data) {
  const matchs  = data.matchs || [];
  const now     = Date.now();

  // Détecter si des matchs sont en cours ou vont démarrer dans moins d'1h
  const enCours  = matchs.some(m => m.scoreEnCours === true);
  const bientot  = matchs.some(m => m.timestamp && m.timestamp > now && m.timestamp - now < 3600000);
  const aDejaCommence = matchs.some(m =>
    m.timestamp && m.timestamp <= now && (!m.scoreReel || m.scoreEnCours)
  );

  const doitAutoRefresh = enCours || aDejaCommence || bientot;

  if (doitAutoRefresh && !APP.autoRefreshTimer) {
    // Lancer un refresh immédiat silencieux puis toutes les 60 secondes
    console.log('Auto-refresh ESPN activé pour J' + j);
    rafraichirScoresESPN(j, true); // true = mode silencieux
    APP.autoRefreshTimer = setInterval(() => {
      // Vérifier qu'on est encore sur l'onglet Résultats et la même journée
      if (APP.journeeActive !== j) {
        clearInterval(APP.autoRefreshTimer);
        APP.autoRefreshTimer = null;
        return;
      }
      rafraichirScoresESPN(j, true);
    }, 60000); // toutes les 60 secondes

    // Mettre à jour l'indicateur dans le bouton
    const btn = document.getElementById('btn-refresh-scores');
    if (btn) {
      btn.innerHTML = '⚽ Rafraîchir les scores'
        + ' <span id="live-badge" style="background:rgba(255,255,255,0.25);'
        + 'border-radius:6px;padding:2px 6px;font-size:11px">🔴 EN DIRECT</span>';
    }

  } else if (!doitAutoRefresh && APP.autoRefreshTimer) {
    // Plus de matchs en cours → arrêter
    clearInterval(APP.autoRefreshTimer);
    APP.autoRefreshTimer = null;
    console.log('Auto-refresh ESPN arrêté — plus de matchs en cours');
  }
}

// ── Correspondance entre deux noms d'équipe (alias, casse, accents) ──
// Fonction partagée : utilisée pour retrouver un match par identité plutôt
// que par position, afin de ne jamais désynchroniser matchs et pronostics.
const ALIAS_EQUIPES_TOUSSIPRONOS = {
  'rennes':             'stade rennais',
  'paris sg':           'paris saint germain',
  'monaco':             'as monaco',
  'auxerre':            'aj auxerre',
  'le havre':           'le havre ac',
  'paris saint germain':'paris saint germain',
};
function normaliserNomEquipe(s) {
  return (s || '').toLowerCase().normalize('NFD')
    .replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
}
function equipesCorrespondent(nomA, nomB) {
  const na = normaliserNomEquipe(nomA);
  const nb = normaliserNomEquipe(nomB);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const naAlias = ALIAS_EQUIPES_TOUSSIPRONOS[na] || na;
  if (naAlias === nb || naAlias.includes(nb) || nb.includes(naAlias)) return true;
  const wa = na.split(' ').filter(w => w.length > 2);
  const wb = nb.split(' ').filter(w => w.length > 2);
  return wa.some(w => wb.some(w2 => w.includes(w2) || w2.includes(w)));
}

async function rafraichirScoresESPN(j, silencieux) {
  const btn = document.getElementById('btn-refresh-scores');
  if (!silencieux && btn) {
    btn.innerHTML = '<div class="ball-wrap" style="width:20px;height:20px;display:inline-block;vertical-align:middle;margin-right:6px"></div>Chargement...';
    btn.disabled = true;
  }

  try {
    const snap = await dbSaison('journees', `j${j}`).get();
    if (!snap.exists) { showToast('Journée non trouvée', 'error'); return; }
    const data   = snap.data();
    const matchs = data.matchs || [];

    // Fenêtre de dates calculée à partir des horaires stockés. L'API ESPN
    // n'accepte plus les plages natives (HTTP 400) : fetchESPNEvenements les
    // découpe en requêtes par jour. On ne regarde jamais plus loin que demain
    // (un match qui n'a pas commencé n'a pas encore de score à récupérer).
    const maintenant = Date.now();
    const timestamps = matchs.filter(m => m.timestamp).map(m => m.timestamp);
    let dateMin, dateMax;
    if (timestamps.length > 0) {
      dateMin = new Date(Math.min(...timestamps) - 86400000); // -1 jour
      dateMax = new Date(Math.max(...timestamps) + 86400000); // +1 jour
    } else {
      dateMin = new Date(maintenant - 86400000);
      dateMax = new Date(maintenant + 86400000);
    }
    dateMax = new Date(Math.max(Math.min(dateMax.getTime(), maintenant + 86400000), dateMin.getTime()));

    let events = await fetchESPNEvenements(dateMin, dateMax);

    // Filet de sécurité : si la fenêtre calculée à partir des horaires stockés
    // ne renvoie RIEN, c'est probablement que ces horaires sont périmés (match
    // reprogrammé, pas encore rafraîchi). On retente alors avec une fenêtre
    // centrée sur AUJOURD'HUI plutôt que sur les horaires stockés.
    if (events.length === 0) {
      try {
        events = await fetchESPNEvenements(new Date(maintenant - 4 * 86400000), new Date(maintenant + 86400000));
      } catch (eFallback) { /* on retombera sur le message ci-dessous */ }
    }

    if (events.length === 0) {
      showToast('Aucun match ESPN trouvé, même en élargissant la recherche', 'warning');
      return;
    }

    // Correspondance par nom d'équipe : fonction partagée (voir plus haut)
    const teamsMatch = equipesCorrespondent;

    let mises_a_jour = 0;
    const matchsUpdated = matchs.map(match => {
      const espnEvent = events.find(ev => {
        const teams = ev.competitions?.[0]?.competitors || [];
        const h = teams[0]?.team?.displayName || '';
        const a = teams[1]?.team?.displayName || '';
        return teamsMatch(match.domicile, h) && teamsMatch(match.exterieur, a);
      });

      if (!espnEvent) return match;

      const comp  = espnEvent.competitions?.[0];
      const teams = comp?.competitors || [];
      const scoreH = teams[0]?.score;
      const scoreA = teams[1]?.score;
      const status  = comp?.status?.type?.name || '';
      const completed = comp?.status?.type?.completed;
      const inProgress = status === 'STATUS_IN_PROGRESS'
                      || status === 'STATUS_HALFTIME'
                      || status === 'STATUS_SECOND_HALF'
                      || status === 'STATUS_FIRST_HALF'
                      || status === 'STATUS_END_PERIOD';

      if ((completed || inProgress) && scoreH !== undefined && scoreH !== null && scoreH !== '') {
        mises_a_jour++;
        return {
          ...match,
          scoreReel: { dom: parseInt(scoreH), ext: parseInt(scoreA) },
          scoreEnCours: inProgress && !completed,
          statutMatch: comp?.status?.displayClock || '',
        };
      }
      if (match.scoreEnCours && !inProgress && !completed) {
        return { ...match, scoreEnCours: false };
      }
      return match;
    });

    await dbSaison('journees', `j${j}`).set({ ...data, matchs: matchsUpdated }, { merge: false });

    if (!silencieux) {
      const msg = mises_a_jour > 0
        ? `✅ ${mises_a_jour} score(s) mis à jour`
        : '⚠️ Aucun score disponible pour l\'instant';
      showToast(msg, mises_a_jour > 0 ? 'success' : 'warning');
      chargerTab('resultats');
    }
    // En mode silencieux, Firebase onSnapshot se charge de re-rendre automatiquement

  } catch(e) {
    console.error('rafraichirScoresESPN:', e);
    showToast('Erreur ESPN : ' + e.message, 'error');
  } finally {
    if (!silencieux) {
      const btn2 = document.getElementById('btn-refresh-scores');
      if (btn2) { btn2.innerHTML = '⚽ Rafraîchir les scores'; btn2.disabled = false; }
    }
  }
}



// ── Joker ──────────────────────────────────────────────────────
// Vérifier si le joueur a déjà utilisé son joker cette saison
async function verifierJoker(joueurId) {
  const snap = await APP.db.collection('config').doc('joueurs').get();
  if (!snap.exists) return null;
  const liste = snap.data().liste || [];
  const jo = liste.find(j => j.id === joueurId);
  return jo?.joker || null; // { journee, utiliseA }
}

// Poser le joker (avant soumission)
async function poserJoker(numJournee) {
  if (!APP.joueurActif) return;
  const jokerExistant = await verifierJoker(APP.joueurActif.id);
  if (jokerExistant) {
    showToast('Joker déjà utilisé à la J' + jokerExistant.journee, 'error');
    return;
  }
  if (!confirm('🃏 Activer votre joker sur la Journée ' + numJournee + ' ?\n'
    + 'Vos points seront x2 sur cette journée.\n'
    + '⚠️ Non annulable une fois soumis.')) return;

  try {
    // Marquer le joker dans config/joueurs
    const snap = await APP.db.collection('config').doc('joueurs').get();
    const liste = snap.data().liste || [];
    const idx   = liste.findIndex(j => j.id === APP.joueurActif.id);
    if (idx < 0) { showToast('Joueur non trouvé', 'error'); return; }
    liste[idx].joker = { journee: numJournee, utiliseA: Date.now() };
    await APP.db.collection('config').doc('joueurs').set({ liste }, { merge: true });
    APP.joueurActif.joker = liste[idx].joker;
    showToast('🃏 Joker activé pour la J' + numJournee + ' !', 'success');
    chargerTab('grille');
  } catch(e) {
    console.error(e);
    showToast('Erreur joker', 'error');
  }
}

// Annuler le joker (avant soumission uniquement)
async function annulerJoker() {
  if (!APP.joueurActif || !confirm('Annuler votre joker ?')) return;
  try {
    const snap = await APP.db.collection('config').doc('joueurs').get();
    const liste = snap.data().liste || [];
    const idx   = liste.findIndex(j => j.id === APP.joueurActif.id);
    if (idx >= 0) {
      delete liste[idx].joker;
      await APP.db.collection('config').doc('joueurs').set({ liste }, { merge: true });
      delete APP.joueurActif.joker;
      showToast('Joker annulé', 'default');
      chargerTab('grille');
    }
  } catch(e) { showToast('Erreur annulation joker', 'error'); }
}

// Clôture d'une saison choisie via le sélecteur admin
async function confirmerClotureSaisonSelectionnee() {
  const sel   = document.getElementById('admin-select-cloture');
  const key   = sel ? sel.value : saisonKey(CONFIG.saison);
  const label = saisonLabel(key);

  if (!confirm('Cloture definitive : ' + label + ' ?\n'
    + 'Le palmares sera fige. Action irreversible.')) return;

  try {
    showToast('Calcul du palmares...', 'default');
    const avant = APP.saisonAffichee;
    APP.saisonAffichee = key;
    await cloturerSaison();
    APP.saisonAffichee = avant;
    showToast('Saison ' + label + ' cloturee !', 'success');
    chargerPalmares();
  } catch(e) {
    console.error(e);
    showToast('Erreur cloture', 'error');
  }
}

// ── Sauvegarder un pronostic modifié sur un match rouvert par l'admin ────
// Ne touche qu'à ce seul match, sans exiger de re-soumettre toute la grille.
async function sauverPronoMatchReouvert(j, idx) {
  if (!APP.joueurActif) return;
  const d = document.getElementById(`sc-${idx}-dom`)?.value;
  const e = document.getElementById(`sc-${idx}-ext`)?.value;
  if (d === '' || e === '') { showToast('Veuillez renseigner un score pour ce match', 'error'); return; }

  try {
    const ref  = dbSaison('journees', `j${j}`);
    const snap = await ref.get();
    const existing = snap.exists ? snap.data() : {};
    const matchs   = existing.matchs || [];
    const match    = matchs[idx];
    const now      = Date.now();

    // Sécurité : vérifier côté client que le match est toujours modifiable
    if (!match || match.reouvert !== true || !match.timestamp || now >= match.timestamp - 3600000) {
      showToast('Ce match n\'est plus modifiable (délai dépassé ou réouverture retirée)', 'error');
      chargerTab('grille');
      return;
    }

    const soumissions = existing.soumissions || {};
    if (!soumissions[APP.joueurActif.id]) soumissions[APP.joueurActif.id] = {};
    soumissions[APP.joueurActif.id][idx] = { dom: parseInt(d), ext: parseInt(e) };

    await ref.set({ ...existing, soumissions }, { merge: true });
    showToast('✅ Pronostic mis à jour pour ce match', 'success');
    chargerTab('grille');
  } catch(err) {
    console.error(err);
    showToast('Erreur lors de la mise à jour', 'error');
  }
}

// ── Messages de fin de journée (admin) ──────────────────────────
const CLES_MESSAGES = [
  { cle: 'premier',      label: '🥇 1er de la journée' },
  { cle: 'deuxieme',     label: '🥈 2e de la journée' },
  { cle: 'avantDernier', label: '😅 Avant-dernier' },
  { cle: 'dernier',      label: '😂 Dernier de la journée' },
  { cle: 'autres',       label: '💪 Tous les autres' },
];

async function chargerMessagesClassementAdmin() {
  const zone = document.getElementById('zone-messages-classement');
  if (!zone) return;
  const messages = await recupererMessagesClassement();

  zone.innerHTML = CLES_MESSAGES.map(({ cle, label }) => `
    <div style="margin-bottom:12px">
      <label class="text-sm" style="font-weight:600;display:block;margin-bottom:4px">${label}</label>
      <textarea id="msg-classement-${cle}" rows="3" style="width:100%;box-sizing:border-box;
        padding:8px;border:1px solid var(--gris-l);border-radius:8px;font-size:13px;font-family:inherit"
        placeholder="Un message par ligne">${(messages[cle] || []).join('\n')}</textarea>
    </div>`).join('');
}

async function recupererMessagesClassement() {
  try {
    const snap = await APP.db.collection('config').doc('general').get();
    const stocke = snap.exists ? snap.data().messagesClassement : null;
    return stocke || CONFIG.messagesClassementDefaut;
  } catch (e) {
    return CONFIG.messagesClassementDefaut;
  }
}

async function sauverMessagesClassement() {
  const messages = {};
  CLES_MESSAGES.forEach(({ cle }) => {
    const val = document.getElementById(`msg-classement-${cle}`)?.value || '';
    messages[cle] = val.split('\n').map(l => l.trim()).filter(Boolean);
  });
  // Sécurité : jamais de catégorie totalement vide (repli sur les valeurs par défaut)
  CLES_MESSAGES.forEach(({ cle }) => {
    if (messages[cle].length === 0) messages[cle] = CONFIG.messagesClassementDefaut[cle];
  });
  try {
    await APP.db.collection('config').doc('general').set({ messagesClassement: messages }, { merge: true });
    showToast('💬 Messages enregistrés', 'success');
  } catch (e) {
    showToast('Erreur lors de l\'enregistrement', 'error');
  }
}

// ── Détection et affichage du message de fin de journée ─────────
// Une journée est « terminée » quand TOUS ses matchs ont un score FINAL : un match
// en direct (score provisoire) ne compte pas. On cherche la DERNIÈRE journée
// terminée depuis la dernière annonce vue par ce joueur (mémorisée en local) :
// un seul message, celui de la journée la plus récente ; les journées
// intermédiaires sont considérées comme vues, sans jamais être affichées.
async function verifierMessageFinJournee() {
  if (!APP.joueurActif || !APP.db) return;
  const joueurId = APP.joueurActif.id;
  const cleStockage = `msgFinJournee_vu_${joueurId}_${saisonKey(CONFIG.saison)}`;
  let dernierVu = 0;
  try { dernierVu = parseInt(localStorage.getItem(cleStockage) || '0', 10) || 0; } catch(e) {}

  let j = dernierVu, data = null;
  for (let candidat = dernierVu + 1; candidat <= CONFIG.nbJournees; candidat++) {
    let snap;
    try { snap = await dbSaison('journees', `j${candidat}`).get(); }
    catch(e) { break; }
    if (!snap.exists) break; // journée pas encore créée : on s'arrête là

    const d = snap.data();
    const matchsCandidat = d.matchs || [];
    // Pas terminée tant qu'un match est en cours, pas commencé, ou sans score final
    if (!(matchsCandidat.length > 0 && matchsCandidat.every(matchTermine))) break;

    j = candidat;
    data = d;
  }
  if (data === null || j <= dernierVu) return; // rien de nouveau à annoncer

  const matchs = data.matchs || [];
  let soumissions = data.soumissions || {};
  if (Object.keys(soumissions).length === 0) {
    Object.keys(data).forEach(k => {
      if (k.startsWith('soumissions.')) soumissions[k.replace('soumissions.','')] = data[k];
    });
  }
  const statuts = data.statuts || {};

  // Reproduit exactement le calcul du classement journée (pénalité, joker, défaut, bonus)
  const ptsJ = Object.fromEntries(APP.joueurs.map(jo => [jo.id,
    matchs.reduce((acc, match, idx) => {
      const p = soumissions[jo.id]?.[idx];
      return acc + (p && match.scoreReel ? calculerPoints(p, match.scoreReel) || 0 : 0);
    }, 0)]));
  APP.joueurs.forEach(jo => {
    const st = statuts[jo.id];
    if (penaliteEffective(st)) ptsJ[jo.id] = Math.max(0, ptsJ[jo.id] + penaliteEffective(st));
    if (st?.joker === true) ptsJ[jo.id] = ptsJ[jo.id] * 2;
  });
  const soumettants = Object.fromEntries(APP.joueurs.filter(jo => soumissions[jo.id]).map(jo => [jo.id, ptsJ[jo.id]]));
  const def = calculerPointsDefaut(soumettants);
  APP.joueurs.forEach(jo => {
    if (soumissions[jo.id]) return;
    const offert = ptsOffertsJournee(jo, j);
    ptsJ[jo.id] = offert !== null ? offert : def;
  });
  APP.joueurs.forEach(jo => {
    const info = calculerBonusJournee(soumissions[jo.id], matchs);
    if (info.bonusObtenu) ptsJ[jo.id] = (ptsJ[jo.id] || 0) + info.ptsBonus;
  });

  const sorted = APP.joueurs.slice().sort(comparerAvecDepartage(ptsJ, statuts));
  // Même règle de rang que l'affichage à l'écran : à points égaux, même rang
  // partagé (1, 2, 2, 4...).
  let ptsPrecedentsMsg = -1, rangCourantMsg = 1, rang = 0;
  sorted.forEach((jo, i) => {
    const p = ptsJ[jo.id] || 0;
    const r = (p !== ptsPrecedentsMsg) ? i + 1 : rangCourantMsg;
    rangCourantMsg = r; ptsPrecedentsMsg = p;
    if (jo.id === joueurId) rang = r;
  });
  const nbJoueurs = sorted.length;

  if (rang < 1) { // le joueur actif n'est pas dans APP.joueurs (admin sans profil) : rien à afficher
    try { localStorage.setItem(cleStockage, String(j)); } catch(e) {}
    return;
  }

  let categorie;
  if (rang === nbJoueurs)          categorie = 'dernier';
  else if (rang === 1)             categorie = 'premier';
  else if (rang === 2)             categorie = 'deuxieme';
  else if (rang === nbJoueurs - 1) categorie = 'avantDernier';
  else                             categorie = 'autres';

  const messages = await recupererMessagesClassement();
  const pool = (messages[categorie]?.length ? messages[categorie] : CONFIG.messagesClassementDefaut[categorie]);
  const message = pool[Math.floor(Math.random() * pool.length)];

  afficherModalFinJournee(j, rang, nbJoueurs, ptsJ[joueurId] || 0, message);

  try { localStorage.setItem(cleStockage, String(j)); } catch(e) {}
}

function afficherModalFinJournee(j, rang, nbJoueurs, pts, message) {
  const titre = document.getElementById('modal-title');
  const body  = document.getElementById('modal-body');
  if (!titre || !body) return;
  titre.textContent = `Journée ${j} terminée`;
  body.innerHTML = `
    <div style="text-align:center;padding:8px 4px">
      <div style="font-size:40px;margin-bottom:10px">${rang===1?'🏆':rang===nbJoueurs?'😅':'⚽'}</div>
      <p style="font-size:15px;font-weight:600;margin:0 0 6px">
        ${rang}${rang===1?'er':'e'} sur ${nbJoueurs} — ${pts} pts
      </p>
      <p style="font-size:14px;color:var(--gris-fonce);line-height:1.5;margin:0 0 16px">${message}</p>
      <button class="btn-primary" onclick="fermerModal()" style="width:100%">C'est noté !</button>
    </div>`;
  ouvrirModal();
}

async function togglePenaliteRetard(val) {
  try {
    await APP.db.collection('config').doc('general').set({ penaliteRetardActive: !!val }, { merge: true });
    APP.penaliteRetardActive = !!val;
    showToast(val ? '⚠️ Pénalité de retard activée' : '✅ Pénalité de retard désactivée', 'success');
    chargerAdmin();
  } catch(e) {
    console.error(e);
    showToast('Erreur lors de la mise à jour', 'error');
  }
}

async function toggleArgentActif(val) {
  try {
    await APP.db.collection('config').doc('general').set({ argentActif: !!val }, { merge: true });
    APP.argentActif = !!val;
    showToast(val ? '💰 Affichage des gains activé' : '🚫 Affichage des gains désactivé', 'success');
    chargerAdmin();
  } catch(e) {
    console.error(e);
    showToast('Erreur lors de la mise à jour', 'error');
  }
}

// ── Dépliage du panneau détail d'un joueur dans le classement ──
function toggleDetailJoueur(joueurId) {
  const panel = document.getElementById('detail-joueur-' + joueurId);
  const arrow = document.getElementById('arrow-' + joueurId);
  if (!panel) return;
  const estOuvert = panel.style.display === 'block';
  panel.style.display = estOuvert ? 'none' : 'block';
  if (arrow) arrow.style.transform = estOuvert ? 'rotate(0deg)' : 'rotate(90deg)';
}

// ── Rafraîchir les horaires de TOUTES les journées à venir ──────
// Ne touche jamais aux noms d'équipe, à l'ordre, ni aux scores/pronostics.
// Retrouve chaque match par nom d'équipe (equipesCorrespondent), sur
// l'ensemble du calendrier ESPN de la saison — pas seulement le paquet
// correspondant au numéro de journée, pour rester robuste même si un
// match a été déplacé d'une journée à l'autre par la LFP.
async function rafraichirHorairesTouteSaison() {
  const btn = document.getElementById('btn-refresh-horaires');
  const texteOriginal = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '⏳ Chargement du calendrier ESPN...';

  try {
    const saisonKey = saisonApiFormat(CONFIG.saison);
    window._espnCalCache = null; // forcer un rechargement frais, pas l'ancien cache
    await chargerCacheESPN(saisonKey);
    const tousLesEvenements = Object.values(window._espnCalCache?.journees || {}).flat();

    if (tousLesEvenements.length === 0) {
      showToast('Aucune donnée ESPN récupérée, réessayez plus tard', 'error');
      return;
    }

    btn.innerHTML = '⏳ Mise à jour des journées...';
    const maintenant = Date.now();
    let journeesModifiees = 0, matchsModifies = 0, journeesVerifiees = 0;

    for (let j = 1; j <= CONFIG.nbJournees; j++) {
      const ref = dbSaison('journees', `j${j}`);
      const snap = await ref.get();
      if (!snap.exists) continue;
      const data = snap.data();
      const matchs = data.matchs || [];
      if (matchs.length === 0) continue;

      // Ignorer les journées déjà passées (deadline dépassée)
      if (data.deadline && data.deadline < maintenant) continue;
      journeesVerifiees++;

      const utilises = new Set();
      let modifie = false;

      const nouveauxMatchs = matchs.map(m => {
        if (!m.domicile || !m.exterieur) return m;
        const trouve = tousLesEvenements.find((e, i) =>
          !utilises.has(i) &&
          equipesCorrespondent(m.domicile, e.domicile) &&
          equipesCorrespondent(m.exterieur, e.exterieur)
        );
        if (!trouve) return m;
        utilises.add(tousLesEvenements.indexOf(trouve));
        if (m.timestamp === trouve.timestamp) return m; // déjà à jour

        modifie = true;
        matchsModifies++;
        return { ...m, date: trouve.date, timestamp: trouve.timestamp };
      });

      if (modifie) {
        await ref.set({ matchs: nouveauxMatchs }, { merge: true });
        journeesModifiees++;
      }
    }

    showToast(
      `✅ ${journeesVerifiees} journée(s) à venir vérifiée(s), ${journeesModifiees} mise(s) à jour (${matchsModifies} horaire${matchsModifies>1?'s':''} modifié${matchsModifies>1?'s':''})`,
      'success'
    );
  } catch (e) {
    console.error('rafraichirHorairesTouteSaison:', e);
    showToast('Erreur lors du rafraîchissement des horaires', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = texteOriginal;
  }
}
