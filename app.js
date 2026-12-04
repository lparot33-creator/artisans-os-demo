(function () {
  'use strict';

  var AOS = window.AOS;
  var dates = AOS.dates;
  var money = AOS.money;
  var store = AOS.store.createStore();

  var EXAMPLE_TEXT = "Prépare un devis pour Monsieur Dupont : chauffe-eau 200 litres à 450 €, trois heures de main-d'œuvre à 65 € et déplacement à 40 €.";

  var STATUS_LABELS = { brouillon: 'Brouillon', envoye: 'Envoyé', accepte: 'Accepté', refuse: 'Refusé' };
  // §3.3 DESIGN.md — une pastille de statut porte toujours une couleur, une icône et un mot.
  var STATUS_ICONS = {
    brouillon: 'pencil', envoye: 'clock', envoyee: 'clock',
    accepte: 'check', payee: 'check', refuse: 'x', retard: 'triangle-alert',
  };
  function statusPill(status, label) {
    var icon = STATUS_ICONS[status] || 'clock';
    return '<span class="badge badge-' + status + '">' + AOS.icon(icon, 14) + ' ' + esc(label) + '</span>';
  }
  // §6.3 DESIGN.md — consignes neutres reformulant les raisons de canSend (pas de rouge)
  var REASON_NEUTRAL = {
    'Choisir un client': 'Choisissez un client pour continuer',
    'Ajouter au moins une ligne': 'Ajoutez au moins une ligne pour continuer',
    'Compléter les lignes surlignées': 'Complétez les lignes à vérifier pour continuer',
    'Choisir le taux de TVA': 'Choisissez la TVA pour continuer',
  };
  var FILTER_LABELS = { tous: 'Tous', brouillon: 'Brouillons', envoye: 'Envoyés', accepte: 'Acceptés', refuse: 'Refusés' };
  var INVOICE_STATUS_LABELS = { brouillon: 'Brouillon', envoyee: 'Envoyée', retard: 'En retard', payee: 'Payée' };
  var INVOICE_FILTER_LABELS = { tous: 'Toutes', brouillon: 'Brouillons', envoyee: 'Envoyées', retard: 'En retard', payee: 'Payées' };
  var PAYMENT_METHOD_LABELS = { virement: 'Virement', cheque: 'Chèque', cb: 'CB', especes: 'Espèces' };

  var TABS = [
    { seg: 'accueil', label: 'Accueil', href: '#/accueil', icon: 'home' },
    { seg: 'devis', label: 'Devis', href: '#/devis', icon: 'file-text' },
    { seg: 'factures', label: 'Factures', href: '#/factures', icon: 'receipt' },
    { seg: 'planning', label: 'Planning', href: '#/planning', icon: 'calendar' },
    { seg: 'plus', label: 'Plus', href: '#/plus', icon: 'menu' },
  ];

  // --- état d'interaction propre à app.js (pas persisté) ---
  var lastKPIValues = {};
  var currentFilters = { devis: 'tous' };
  var dictationState = { clientId: null, demandeId: null, text: '', listening: false, error: null, showTextarea: false, initialized: false };
  var currentQuoteId = null;
  var editingLineId = null;
  var newClientForm = { open: false, civilite: 'M.', nom: '', tel: '', email: '' };
  var currentInvoiceId = null;
  var paymentFormOpen = false;
  var paymentMethod = 'virement'; // §6.6 DESIGN.md — segmented, Virement présélectionné
  var envoiChannel = 'email'; // §6.4 DESIGN.md — canal choisi sur l'écran Aperçu et envoi
  var relanceChannel = 'email'; // §6.9 DESIGN.md — canal choisi sur la feuille de relance
  var currentRelance = null; // { kind, id, step } — contexte de la feuille de relance ouverte
  var relanceChain = null; // { ids, index, validatedCount } — enchaînement depuis « Préparer les relances » (§6.8)
  var copilotHistory = [];
  var recentInterventionIds = {}; // id -> timestamp (création), pour le .changed du planning (§11.10)
  var modalOpen = false;
  var recognition = null;
  var micTimeoutId = null;
  var listenStartTime = null;
  var listenIntervalId = null;

  // ---------------------------------------------------------------------
  // Petits utilitaires
  // ---------------------------------------------------------------------

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function findById(list, id) {
    for (var i = 0; i < (list || []).length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function foldKeepLength(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function formatQty(q) {
    if (q == null) return '—';
    return String(q).replace('.', ',');
  }

  function parseDecimalInput(s) {
    if (s == null) return null;
    var t = String(s).trim().replace(',', '.');
    if (t === '') return null;
    var n = Number(t);
    return isNaN(n) ? null : n;
  }

  function clientLabel(c) { return c ? (c.civilite + ' ' + c.nom) : '—'; }

  function parseLocalDate(isoDate) {
    var p = isoDate.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function truncate(s, max) {
    var t = String(s || '').trim();
    return t.length > max ? (t.slice(0, max).trim() + '…') : t;
  }

  // ---------------------------------------------------------------------
  // Toasts
  // ---------------------------------------------------------------------

  // §3.3/§3.6 DESIGN.md — un seul toast visible (le suivant remplace le précédent),
  // sauf pendant la cascade d'acceptation (opts.append) où ils se suivent ; 5 s,
  // avec une action « Annuler » optionnelle tant que le toast est affiché.
  function showToast(text, action, opts) {
    opts = opts || {};
    var container = document.getElementById('toasts');
    if (!opts.append) container.innerHTML = '';

    var el = document.createElement('div');
    el.className = 'toast';
    var span = document.createElement('span');
    span.textContent = text;
    el.appendChild(span);

    if (action) {
      var btn = document.createElement('button');
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', function () {
        action.onClick();
        el.classList.add('toast-out');
        setTimeout(function () { el.remove(); }, 200);
      });
      el.appendChild(btn);
    }

    container.appendChild(el);
    setTimeout(function () {
      el.classList.add('toast-out');
      setTimeout(function () { el.remove(); }, 200);
    }, opts.duration || 5000);
  }

  // ---------------------------------------------------------------------
  // Modale (une seule à la fois)
  // ---------------------------------------------------------------------

  function openModal(html) {
    if (modalOpen) return;
    modalOpen = true;
    document.getElementById('modal-root').innerHTML =
      '<div class="modal-backdrop"><div class="modal" role="dialog">' + html + '</div></div>';
  }

  function closeModal() {
    modalOpen = false;
    document.getElementById('modal-root').innerHTML = '';
  }

  // ---------------------------------------------------------------------
  // Routeur
  // ---------------------------------------------------------------------

  function parseRoute() {
    var hash = location.hash || '#/accueil';
    var raw = hash.replace(/^#/, '');
    var qIndex = raw.indexOf('?');
    var path = qIndex === -1 ? raw : raw.slice(0, qIndex);
    var queryStr = qIndex === -1 ? '' : raw.slice(qIndex + 1);
    var params = {};
    queryStr.split('&').forEach(function (pair) {
      if (!pair) return;
      var idx = pair.indexOf('=');
      var k = idx === -1 ? pair : pair.slice(0, idx);
      var v = idx === -1 ? '' : pair.slice(idx + 1);
      try { params[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { params[k] = v; }
    });
    var segments = path.split('/').filter(Boolean);
    return { segments: segments, params: params };
  }

  function renderScreen(route) {
    var seg = route.segments;
    if (seg.length === 0 || seg[0] === 'accueil') return renderAccueil();
    if (seg[0] === 'devis' && seg.length === 1) return renderDevisListe();
    if (seg[0] === 'devis' && seg[1] === 'nouveau') return renderDevisNouveau(route.params);
    if (seg[0] === 'devis' && seg.length === 2) return renderDevisDetail(seg[1]);
    if (seg[0] === 'devis' && seg.length === 3 && seg[2] === 'apercu') return renderApercu('devis', seg[1]);
    if (seg[0] === 'factures' && seg.length === 3 && seg[2] === 'apercu') return renderApercu('facture', seg[1]);
    if (seg[0] === 'devis' && seg.length === 3 && seg[2] === 'envoi') return renderApercuEnvoi('devis', seg[1]);
    if (seg[0] === 'factures' && seg.length === 3 && seg[2] === 'envoi') return renderApercuEnvoi('facture', seg[1]);
    if (seg[0] === 'factures' && seg.length === 1) return renderFacturesListe();
    if (seg[0] === 'factures' && seg.length === 2) return renderFactureDetail(seg[1]);
    if (seg[0] === 'planning') return renderPlanning(route.params);
    if (seg[0] === 'relances') return renderRelances();
    if (seg[0] === 'assistant' || seg[0] === 'copilote') return renderCopilote();
    if (seg[0] === 'demandes') return renderDemandes();
    if (seg[0] === 'clients' && seg.length === 2) return renderClientFiche(seg[1]);
    if (seg[0] === 'plus') return renderPlus();
    if (seg[0] === 'catalogue') return renderCatalogue();
    return renderAccueil();
  }

  // Ce que cet écran fixe en bas (DESIGN.md §3.1/§3.3) : le bouton Assistant,
  // une barre d'action collante, ou rien (dictée, Assistant lui-même).
  function screenLayoutInfo(route) {
    var seg = route.segments;
    // §6.8 DESIGN.md — feuille plein écran : pas de bouton Assistant, pas de barre d'onglets
    if (seg[0] === 'assistant' || seg[0] === 'copilote') return { fab: false, actionbar: false, fullscreen: true };
    if (seg[0] === 'devis' && seg[1] === 'nouveau') return { fab: false, actionbar: false };
    if (seg[0] === 'devis' && seg.length === 2) {
      var q = findById(store.getState().quotes, seg[1]);
      if (q && q.status === 'brouillon') return { fab: false, actionbar: true };
    }
    if ((seg[0] === 'devis' || seg[0] === 'factures') && seg.length === 3 && seg[2] === 'envoi') {
      return { fab: false, actionbar: true };
    }
    return { fab: true, actionbar: false };
  }

  function render() {
    var route = parseRoute();
    var html;
    try {
      html = renderScreen(route);
    } catch (e) {
      console.error(e);
      html = renderErrorScreen();
    }
    var screenEl = document.getElementById('screen');
    screenEl.innerHTML = html;
    var layout = screenLayoutInfo(route);
    screenEl.className = 'screen ' + (layout.fullscreen ? 'screen--fullscreen' : layout.actionbar ? 'screen--actionbar' : layout.fab ? 'screen--fab' : 'screen--plain');
    document.getElementById('tabbar').hidden = !!layout.fullscreen;
    renderTabbar(route);
    renderFab(layout);
    scheduleUnhighlight();
  }

  function renderTabbar(route) {
    var current = route.segments[0] || 'accueil';
    document.getElementById('tabbar').innerHTML = TABS.map(function (t) {
      var active = t.seg === current ? ' active' : '';
      return '<button class="tab' + active + '" data-testid="nav-' + t.seg + '" data-action="navigate" data-href="' + t.href +
        '"' + (t.seg === current ? ' aria-current="page"' : '') + '>' +
        AOS.icon(t.icon, 24) + '<span class="tab-label">' + esc(t.label) + '</span></button>';
    }).join('');
  }

  function renderFab(layout) {
    document.getElementById('fab-copilot').hidden = !layout.fab;
  }

  function scheduleUnhighlight() {
    // Ne vise que l'Accueil (§6.1 DESIGN.md) : le planning (§11.10 CLAUDE.md) réévalue
    // sa propre fenêtre de 10 s à chaque rendu, sans minuteur de suppression.
    var els = document.querySelectorAll('.kpi-card.changed, .hero-card.changed');
    els.forEach(function (el) {
      setTimeout(function () { el.classList.remove('changed'); }, 1500);
    });
  }

  function renderErrorScreen() {
    return '<div class="error-screen">' +
      '<p>Un problème est survenu sur cet écran</p>' +
      '<button class="btn btn-primary" data-action="navigate" data-href="#/accueil">Revenir à l’accueil</button>' +
      '<button class="btn btn-link" data-action="do-reset">Réinitialiser la démo</button>' +
      '</div>';
  }

  function renderPlaceholder(title) {
    return '<header class="page-header"><h1>' + esc(title) + '</h1></header>' +
      '<p class="muted">Bientôt disponible.</p>';
  }

  // §3.3 DESIGN.md — bouton retour des écrans non racine
  function backButton() {
    return '<button class="icon-btn" data-action="go-back" aria-label="Retour">' + AOS.icon('chevron-left', 24) + '</button>';
  }
  function pageHeaderBack(title, trailingHtml) {
    return '<header class="page-header"><div class="page-header-title">' + backButton() +
      '<h1>' + esc(title) + '</h1></div>' + (trailingHtml || '') + '</header>';
  }

  // ---------------------------------------------------------------------
  // §11.3 Demandes + fiche client
  // ---------------------------------------------------------------------

  var DEMANDE_STATUS_LABELS = {
    nouvelle: 'Nouvelle', devis_en_cours: 'Devis en cours', devis_envoye: 'Devis envoyé', gagne: 'Gagné', perdu: 'Perdu',
  };

  function renderDemandeRow(state, d) {
    var client = findById(state.clients, d.clientId);
    var html = '<li class="row demande-row">';
    html += '<div class="demande-main">';
    html += '<button class="btn btn-link" data-action="navigate" data-href="#/clients/' + d.clientId + '">' + esc(clientLabel(client)) + '</button>';
    html += '<span class="badge badge-demande-' + d.status + '">' + esc(DEMANDE_STATUS_LABELS[d.status] || d.status) + '</span>';
    html += '</div>';
    html += '<div class="muted small">' + esc(dates.formatDisplayDate(d.date)) + (d.heure ? (' ' + esc(d.heure)) : '') + ' — ' + esc(d.source) + '</div>';
    html += '<div>' + esc(d.message) + '</div>';
    if (d.status === 'nouvelle') {
      html += '<button class="btn btn-primary" data-action="navigate" data-href="#/devis/nouveau?client=' + d.clientId + '&demande=' + d.id + '">Préparer le devis</button>';
    }
    html += '</li>';
    return html;
  }

  function renderDemandes() {
    var state = store.getState();
    var list = state.demandes.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? 1 : -1;
      return (a.heure || '') < (b.heure || '') ? 1 : -1;
    });
    return pageHeaderBack('Demandes') +
      '<ul class="list">' + list.map(function (d) { return renderDemandeRow(state, d); }).join('') + '</ul>';
  }

  function renderClientFiche(clientId) {
    var state = store.getState();
    var client = findById(state.clients, clientId);
    if (!client) return '<p>Client introuvable.</p>';

    var quotes = state.quotes.filter(function (q) { return q.clientId === clientId; });
    var invoices = state.invoices.filter(function (f) { return f.clientId === clientId; });
    var interventions = state.interventions.filter(function (iv) { return iv.clientId === clientId; });

    var html = pageHeaderBack(clientLabel(client));
    html += '<section class="apercu">';
    html += '<p>' + esc(client.adresse) + (client.adresse ? ', ' : '') + esc(client.cp) + ' ' + esc(client.ville) + '<br>' + esc(client.tel) + '</p>';
    if (client.note) html += '<p class="muted">' + esc(client.note) + '</p>';
    html += '</section>';

    html += '<section><h2>Devis</h2>' +
      (quotes.length ? '<ul class="list">' + quotes.map(function (q) { return renderQuoteRow(state, q); }).join('') + '</ul>' : '<p class="muted">Aucun devis.</p>') +
      '</section>';

    html += '<section><h2>Factures</h2>' +
      (invoices.length ? '<ul class="list">' + invoices.map(function (f) { return renderInvoiceRow(state, f, store.getToday()); }).join('') + '</ul>' : '<p class="muted">Aucune facture.</p>') +
      '</section>';

    html += '<section><h2>Interventions</h2>' +
      (interventions.length ? '<ul class="list">' + interventions.map(function (iv) {
        return '<li class="row">' + esc(dates.formatDisplayDate(iv.date)) + ' ' + esc(iv.start) + ' — ' + esc(iv.label) + '</li>';
      }).join('') + '</ul>' : '<p class="muted">Aucune intervention.</p>') +
      '</section>';

    return html;
  }

  // ---------------------------------------------------------------------
  // §11.2 Accueil
  // ---------------------------------------------------------------------

  function kpiClass(key, value) {
    var changed = lastKPIValues.hasOwnProperty(key) && lastKPIValues[key] !== value;
    lastKPIValues[key] = value;
    return changed;
  }

  function kpiCard(testid, href, label, value, rawValue, subtext) {
    var changed = kpiClass(testid, rawValue);
    return '<button class="kpi-card' + (changed ? ' changed' : '') + '" data-testid="' + testid + '" data-action="navigate" data-href="' + href + '">' +
      '<span class="kpi-label">' + esc(label) + '</span>' +
      '<span class="kpi-value num">' + esc(value) + '</span>' +
      (subtext ? '<span class="kpi-label">' + esc(subtext) + '</span>' : '') +
      '</button>';
  }

  // §6.1 DESIGN.md
  function renderAccueil() {
    var state = store.getState();
    var today = store.getToday();
    var facture = store.selectFactureTTC();
    var encaisse = store.selectEncaisseTTC();
    var devisAttente = store.selectDevisEnAttente();
    var retard = store.selectFacturesEnRetard();
    var marge = store.selectMargeMoyenne();
    var interventions = store.selectInterventionsDuJour();
    var suggestions = store.selectSuggestions();

    var margeText = money.formatTaux1(marge.tauxPourMille) + (marge.hasLinesWithoutCost ? ' (hors lignes sans coût d’achat)' : '');

    var dateLongue = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseLocalDate(today));
    var headerHtml = '<div class="accueil-header">' +
      AOS.logo(32) +
      '<div class="accueil-greeting">' +
      '<span class="greeting-text">Bonjour Karim</span>' +
      '<span class="greeting-date">' + esc(dateLongue) + '</span>' +
      '</div></div>';

    var todoHtml = !suggestions.length ? '' : (
      '<section><h2 class="section-title">À faire maintenant</h2>' +
      suggestions.map(function (s, i) {
        var attrs = s.action.type === 'relance-facture'
          ? ('data-action="open-relance-modal" data-kind="facture" data-id="' + esc(s.action.id) + '"')
          : ('data-action="navigate" data-href="' + esc(s.action.target) + '"');
        var btnCls = i === 0 ? 'btn-primary' : 'btn-secondary';
        var iconName = s.action.type === 'relance-facture' ? 'triangle-alert' : (s.action.target === '#/relances' ? 'bell' : 'inbox');
        return '<div class="todo-card"><div class="todo-card-row">' + AOS.icon(iconName, 24) + '<p>' + esc(s.text) + '</p></div>' +
          '<button class="btn ' + btnCls + ' btn-block" ' + attrs + '>' + esc(s.label) + '</button></div>';
      }).join('') + '</section>'
    );

    var interventionsHtml = !interventions.length
      ? '<p class="muted">Rien de prévu aujourd’hui.</p>'
      : '<ul class="list">' + interventions.map(function (iv) {
          var c = findById(state.clients, iv.clientId);
          var target = iv.quoteId ? ('#/devis/' + iv.quoteId) : ('#/clients/' + iv.clientId);
          return '<li class="row" data-action="navigate" data-href="' + target + '">' +
            '<span class="num">' + esc(iv.start) + '</span>' +
            '<span>' + esc(clientLabel(c)) + ' — ' + esc(iv.label) + '</span>' +
            '</li>';
        }).join('') + '</ul>';

    var heroChanged = kpiClass('kpi-encaisse', encaisse + ':' + facture);
    var heroHtml = '<button class="hero-card' + (heroChanged ? ' changed' : '') + '" data-testid="kpi-encaisse" data-action="navigate" data-href="#/factures">' +
      '<span class="hero-label">Encaissé</span>' +
      '<div class="hero-value num">' + esc(money.formatEUR(encaisse)) + '</div>' +
      '<span class="hero-sub">sur ' + esc(money.formatEUR(facture)) + ' facturés</span>' +
      '</button>';

    var statsHtml = '<section class="kpi-grid">' +
      kpiCard('kpi-devis-attente', '#/devis', 'Devis en attente', String(devisAttente.count), devisAttente.count + ':' + devisAttente.totalHT, money.formatEUR(devisAttente.totalHT) + ' HT') +
      kpiCard('kpi-retard', '#/factures', 'Factures en retard', String(retard.count), retard.count + ':' + retard.totalTTC, money.formatEUR(retard.totalTTC)) +
      kpiCard('kpi-marge', '#/devis', 'Marge moyenne', margeText, marge.tauxPourMille, 'devis acceptés') +
      kpiCard('kpi-interventions', '#/planning', 'Interventions', String(interventions.length), interventions.length, 'aujourd’hui') +
      '</section>';

    return '' +
      headerHtml +
      todoHtml +
      '<section><h2 class="section-title">Aujourd’hui</h2>' + interventionsHtml + '</section>' +
      '<section><h2 class="section-title">30 derniers jours</h2>' + heroHtml + statsHtml + '</section>';
  }

  // ---------------------------------------------------------------------
  // §11.4 Devis — liste
  // ---------------------------------------------------------------------

  function renderFilterBar(screen, values, labels) {
    var current = currentFilters[screen] || 'tous';
    return '<div class="filter-bar">' + values.map(function (v) {
      var active = v === current ? ' active' : '';
      return '<button class="chip' + active + '" data-action="set-filter" data-screen="' + screen + '" data-value="' + v + '">' + esc(labels[v]) + '</button>';
    }).join('') + '</div>';
  }

  function renderQuoteRow(state, q) {
    var client = findById(state.clients, q.clientId);
    var totals = money.computeTotals(q.lines, q.vatRate);
    return '<li class="row" data-action="navigate" data-href="#/devis/' + q.id + '">' +
      '<span class="row-title">' + esc(q.number || 'Brouillon') + '</span>' +
      '<span>' + esc(clientLabel(client)) + '</span>' +
      '<span>' + esc(dates.formatDisplayDate(q.createdAt)) + '</span>' +
      '<span>' + esc(money.formatEUR(totals.totalHT)) + ' HT</span>' +
      statusPill(q.status, STATUS_LABELS[q.status]) +
      '</li>';
  }

  function renderDevisListe() {
    var state = store.getState();
    var filter = currentFilters.devis || 'tous';
    var quotes = state.quotes.filter(function (q) { return filter === 'tous' || q.status === filter; });
    quotes = quotes.slice().sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });

    return '' +
      '<header class="page-header"><h1>Devis</h1>' +
      '<button class="btn btn-primary" data-testid="btn-new-quote" data-action="new-quote">+ Nouveau devis</button></header>' +
      renderFilterBar('devis', ['tous', 'brouillon', 'envoye', 'accepte', 'refuse'], FILTER_LABELS) +
      '<ul class="list">' + quotes.map(function (q) { return renderQuoteRow(state, q); }).join('') + '</ul>';
  }

  // ---------------------------------------------------------------------
  // §11.5 Devis — nouveau
  // ---------------------------------------------------------------------

  // §6.2 DESIGN.md — écran Nouveau devis
  function renderDevisNouveau(params) {
    var wantedClientId = params.client || null;
    if (!dictationState.initialized || dictationState.clientId !== wantedClientId) {
      dictationState = {
        clientId: wantedClientId, demandeId: params.demande || null, text: '',
        listening: false, error: null, showTextarea: false, initialized: true,
      };
    }
    var state = store.getState();
    var client = dictationState.clientId ? findById(state.clients, dictationState.clientId) : null;
    var demande = dictationState.demandeId ? findById(state.demandes, dictationState.demandeId) : null;

    var html = '<header class="page-header">' +
      '<button class="icon-btn" data-action="navigate" data-href="#/accueil" aria-label="Retour">' + AOS.icon('chevron-left', 24) + '</button>' +
      '<h1>Nouveau devis</h1></header>';

    if (client) {
      html += '<div class="client-card">' +
        '<p class="client-name">' + esc(clientLabel(client)) + '</p>' +
        (client.adresse ? ('<p class="client-meta">' + AOS.icon('map-pin', 16) + ' ' + esc(client.adresse) + '</p>') : '') +
        (client.tel ? ('<p class="client-meta">' + AOS.icon('phone', 16) + ' ' + esc(client.tel) + '</p>') : '') +
        (demande ? ('<blockquote class="client-quote">' + esc(truncate(demande.message, 140)) + '</blockquote>') : '') +
        '</div>';
    }

    if (dictationState.listening) {
      html += '<div class="mic-zone">' +
        '<div class="mic-ring"><span class="mic-ring-pulse"></span><span class="mic-ring-core">' + AOS.icon('mic', 32) + '</span></div>' +
        '<p class="mic-chrono num" id="mic-chrono">0:00</p>' +
        '<button class="btn btn-secondary" data-action="toggle-mic">' + AOS.icon('square', 16) + ' Terminer</button>' +
        '</div>';
    } else {
      html += '<div class="mic-zone">' +
        '<button class="mic-btn" data-testid="btn-mic" data-action="toggle-mic" aria-label="Dicter">' + AOS.icon('mic', 32) + '</button>' +
        '<p class="muted small">Appuyez et décrivez les travaux</p>' +
        '</div>';
    }

    if (dictationState.error) {
      html += '<div class="attention-card">' + esc(dictationState.error) + '</div>';
    }

    if (dictationState.showTextarea) {
      html += '<div class="field">' +
        '<label for="dictation-input">Description des travaux</label>' +
        '<textarea id="dictation-input" data-testid="dictation-input" rows="4">' + esc(dictationState.text) + '</textarea>' +
        '</div>';
    } else {
      html += '<a href="#" class="link" data-action="reveal-textarea">ou écrire</a>';
    }

    html += '<button class="pill pill-example" data-testid="btn-example" data-action="use-example">Exemple : chauffe-eau Dupont</button>';

    var ready = dictationState.text && dictationState.text.trim().length >= 3;
    html += '<button class="btn btn-primary btn-block" data-testid="btn-prepare" data-action="prepare-quote"' + (ready ? '' : ' hidden') + '>Préparer le devis</button>';
    html += '<div id="prepare-steps"></div>';

    html += '<a href="#" class="link" data-action="new-empty-quote">Créer un devis vide</a>';
    return html;
  }

  function setPrepareEnabled() {
    var btn = document.querySelector('[data-testid="btn-prepare"]');
    if (btn) btn.hidden = !(dictationState.text && dictationState.text.trim().length >= 3);
  }

  function formatChrono(ms) {
    var totalSec = Math.max(0, Math.floor(ms / 1000));
    var m = Math.floor(totalSec / 60), s = totalSec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function startChrono() {
    listenStartTime = Date.now();
    clearInterval(listenIntervalId);
    listenIntervalId = setInterval(function () {
      var el = document.getElementById('mic-chrono');
      if (el) el.textContent = formatChrono(Date.now() - listenStartTime);
    }, 1000);
  }

  function stopChrono() {
    clearInterval(listenIntervalId);
    listenIntervalId = null;
  }

  function resetSilenceTimeout() {
    clearTimeout(micTimeoutId);
    micTimeoutId = setTimeout(function () {
      stopListening('Micro indisponible — saisissez ou utilisez l’exemple.');
    }, 8000);
  }

  function stopListening(message) {
    clearTimeout(micTimeoutId);
    stopChrono();
    dictationState.listening = false;
    dictationState.error = message || null;
    if (recognition) {
      try { recognition.onend = null; recognition.stop(); } catch (e) { /* ignore */ }
      recognition = null;
    }
    render();
    var ta = document.getElementById('dictation-input');
    if (ta) ta.focus();
  }

  function toggleMic() {
    if (dictationState.listening) { stopListening(); return; }
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      dictationState.error = 'Micro indisponible — saisissez ou utilisez l’exemple.';
      render();
      return;
    }
    try {
      recognition = new SR();
      recognition.lang = 'fr-FR';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.onresult = function (ev) {
        var text = '';
        for (var i = 0; i < ev.results.length; i++) text += ev.results[i][0].transcript;
        dictationState.text = text;
        var ta = document.getElementById('dictation-input');
        if (ta) ta.value = text;
        setPrepareEnabled();
        resetSilenceTimeout();
      };
      recognition.onerror = function () { stopListening('Micro indisponible — saisissez ou utilisez l’exemple.'); };
      recognition.onend = function () { stopListening(); };
      recognition.start();
      dictationState.listening = true;
      dictationState.showTextarea = true;
      dictationState.error = null;
      render();
      startChrono();
      resetSilenceTimeout();
    } catch (e) {
      dictationState.error = 'Micro indisponible — saisissez ou utilisez l’exemple.';
      render();
    }
  }

  // §5.3 DESIGN.md — étapes de préparation (4 × 450 ms), affichage seulement :
  // l'analyse elle-même est déjà faite, synchrone, dès le tap.
  function renderPrepareStepsHtml(steps, doneCount) {
    return '<ul class="prep-steps">' + steps.map(function (label, idx) {
      var cls = idx < doneCount ? 'done' : (idx === doneCount ? 'active' : 'pending');
      var mark = idx < doneCount ? AOS.icon('circle-check', 20)
        : (idx === doneCount ? '<span class="prep-spinner"></span>' : '<span class="prep-dot"></span>');
      return '<li class="prep-step ' + cls + '">' + mark + ' ' + esc(label) + '</li>';
    }).join('') + '</ul>';
  }

  // ---------------------------------------------------------------------
  // §11.6 Devis — détail en brouillon
  // ---------------------------------------------------------------------

  function renderLineEditor(l) {
    return '<li class="line line-editing" data-testid="quote-line">' +
      '<label>Libellé<input type="text" id="edit-label" value="' + esc(l.label) + '"></label>' +
      '<label>Quantité<input type="text" id="edit-qty" value="' + esc(formatQty(l.qty)) + '"></label>' +
      '<label>Prix unitaire HT (€)<input type="text" id="edit-price" value="' + esc(l.unitPriceHT == null ? '' : (l.unitPriceHT / 100).toFixed(2).replace('.', ',')) + '"></label>' +
      '<div class="line-editor-actions">' +
      '<button class="btn btn-primary" data-action="save-line" data-line-id="' + l.id + '">OK</button>' +
      '<button class="btn btn-danger" data-action="delete-line" data-line-id="' + l.id + '">Supprimer</button>' +
      '</div></li>';
  }

  // §5.1 DESIGN.md — les 4 états d'une ligne (le premier vrai l'emporte)
  function lineState(l, quoteStatus) {
    if (quoteStatus !== 'brouillon') return 'valide';
    if (l.needsInput || l.warning) return 'verifier';
    if (l.origin === 'ia' && l.edited) return 'modifie';
    if (l.origin === 'ia') return 'propose';
    return 'manuel';
  }

  // §5.1 DESIGN.md — ligne de provenance sous une ligne proposée par l'IA
  function lineProvenance(l, catalogue) {
    if (l.origin !== 'ia') return '';
    if ((l.type === 'fourniture' || l.type === 'prestation') && l.catalogId) {
      var item = findById(catalogue, l.catalogId);
      if (item) return 'Catalogue : ' + item.label + ' · ' + money.formatEUR(item.priceHT);
    }
    return 'D’après votre dictée : « ' + truncate(l.sourceText, 60) + ' »';
  }

  function renderLineRow(l, quoteStatus, catalogue) {
    if (editingLineId === l.id) return renderLineEditor(l);
    var total = money.lineTotalHT(l.qty, l.unitPriceHT);
    var state4 = lineState(l, quoteStatus);
    var cls = 'line' + (state4 === 'verifier' ? ' state-verifier' : state4 === 'propose' ? ' state-propose' : '');
    var priceDisplay = l.unitPriceHT == null ? '—' : money.formatEUR(l.unitPriceHT);
    var totalDisplay = total == null ? '—' : money.formatEUR(total);

    var pillHtml = '';
    if (state4 === 'verifier') pillHtml = ' <span class="pill pill-verifier">' + AOS.icon('triangle-alert', 14) + ' À vérifier</span>';
    else if (state4 === 'modifie') pillHtml = ' <span class="pill pill-modifie">' + AOS.icon('pencil', 14) + ' Modifié par vous</span>';
    else if (state4 === 'propose') pillHtml = ' <span class="pill pill-propose">' + AOS.icon('pencil', 14) + ' Proposé</span>';
    var validIcon = state4 === 'valide' ? ' <span class="pill-valide">' + AOS.icon('check', 16) + '</span>' : '';

    var reasonHtml = state4 === 'verifier' ? ('<div class="line-reason">' + esc(l.warning || 'Prix à saisir') + '</div>') : '';
    var provenanceHtml = (quoteStatus === 'brouillon' && l.origin === 'ia')
      ? ('<div class="line-provenance">' + esc(lineProvenance(l, catalogue)) + '</div>')
      : '';

    var attrs = quoteStatus === 'brouillon' ? (' data-action="edit-line" data-line-id="' + l.id + '"') : '';

    return '<li class="' + cls + '" data-testid="quote-line"' + attrs + '>' +
      '<div class="line-main">' +
      '<span class="line-label">' + esc(l.label) + pillHtml + '</span>' +
      '<span class="line-amounts">' + formatQty(l.qty) + ' × ' + priceDisplay + ' = ' + totalDisplay + validIcon + '</span>' +
      '</div>' +
      reasonHtml + provenanceHtml +
      '</li>';
  }

  // §5.2 DESIGN.md — bandeau IA du brouillon
  function renderAiBanner(quote) {
    var iaLines = quote.lines.filter(function (l) { return l.origin === 'ia'; });
    if (!iaLines.length) return '';
    var toVerify = iaLines.filter(function (l) { return l.needsInput || l.warning; }).length;
    var text = 'L’IA a préparé ' + iaLines.length + (iaLines.length > 1 ? ' lignes' : ' ligne') +
      ' à partir de votre dictée. Vérifiez-les avant d’envoyer.';
    if (toVerify > 0) text += ' ' + toVerify + ' à vérifier.';
    return '<div class="ai-banner"><p>' + esc(text) + '</p>' +
      '<button class="btn btn-link" data-action="view-dictation">Revoir la dictée</button></div>';
  }

  function renderNewClientForm() {
    return '<div class="new-client-form">' +
      '<label>Civilité<select id="nc-civilite">' +
      '<option value="M."' + (newClientForm.civilite === 'M.' ? ' selected' : '') + '>M.</option>' +
      '<option value="Mme"' + (newClientForm.civilite === 'Mme' ? ' selected' : '') + '>Mme</option>' +
      '</select></label>' +
      '<label>Nom<input type="text" id="nc-nom" value="' + esc(newClientForm.nom) + '"></label>' +
      '<label>Téléphone<input type="text" id="nc-tel" value="' + esc(newClientForm.tel) + '"></label>' +
      '<label>E-mail<input type="email" id="nc-email" value="' + esc(newClientForm.email || '') + '" placeholder="auto si laissé vide"></label>' +
      '<button class="btn btn-primary" data-action="create-client-inline">Créer le client</button>' +
      '</div>';
  }

  function renderVatSection(vatRate) {
    var html = '<section class="vat-section"><h2>TVA</h2><div class="segmented" role="radiogroup" aria-label="Taux de TVA">';
    [[20, 'vat-20', '20'], [10, 'vat-10', '10'], [5.5, 'vat-5_5', '5,5']].forEach(function (p) {
      var checked = vatRate === p[0];
      html += '<button class="segment" role="radio" aria-checked="' + checked + '" data-testid="' + p[1] + '" data-action="set-vat" data-rate="' + p[0] + '">' + p[2] + ' %</button>';
    });
    html += '</div>';
    if (vatRate == null) {
      html += '<p class="hint">Le taux dépend de la nature des travaux et du logement. C’est vous qui choisissez.</p>';
    } else if (vatRate === 10 || vatRate === 5.5) {
      html += '<p class="hint hint-warning">Logement achevé depuis plus de 2 ans : attestation du client requise. À vérifier par vous.</p>';
    }
    html += '</section>';
    return html;
  }

  function renderTotals(totals, marge) {
    var margeNote = marge.hasLinesWithoutCost ? ' (hors lignes sans coût d’achat)' : '';
    return '<section class="totals">' +
      '<div class="totals-row"><span>Total HT</span><span class="num">' + esc(money.formatEUR(totals.totalHT)) + '</span></div>' +
      '<div class="totals-row"><span>TVA</span><span class="num">' + esc(totals.tva == null ? '—' : money.formatEUR(totals.tva)) + '</span></div>' +
      '<div class="totals-row totals-ttc"><span>Total TTC</span><span class="num">' + esc(totals.totalTTC == null ? '—' : money.formatEUR(totals.totalTTC)) + '</span></div>' +
      '<div class="totals-row margin"><span>Marge estimée : ' + esc(money.formatEUR(marge.margeCents)) + ' · ' + esc(money.formatTaux1(marge.tauxPourMille)) + esc(margeNote) + '</span></div>' +
      '<p class="muted small">visible par vous seulement</p>' +
      '</section>';
  }

  function renderDevisDetailBrouillon(state, quote) {
    var client = findById(state.clients, quote.clientId);
    var totals = money.computeTotals(quote.lines, quote.vatRate);
    var marge = money.computeMarge(quote.lines);
    var check = AOS.store.canSend(quote);

    var html = pageHeaderBack('Devis — Brouillon');
    html += renderAiBanner(quote);

    html += '<section class="field"><label for="quote-client-select">Client</label>';
    html += '<select id="quote-client-select" data-action="noop">';
    html += '<option value="">— Choisir —</option>';
    state.clients.forEach(function (c) {
      html += '<option value="' + c.id + '"' + (c.id === quote.clientId ? ' selected' : '') + '>' + esc(clientLabel(c)) + '</option>';
    });
    html += '<option value="__new__"' + (newClientForm.open ? ' selected' : '') + '>+ Nouveau client</option>';
    html += '</select>';
    if (client && client.isDraft) html += '<p class="hint hint-warning">Nouveau client — à vérifier</p>';
    if (newClientForm.open) html += renderNewClientForm();
    html += '</section>';

    html += '<section class="lines"><h2>Lignes</h2><ul class="list">' +
      quote.lines.map(function (l) { return renderLineRow(l, quote.status, state.catalogue); }).join('') + '</ul>' +
      '<button class="btn btn-link" data-action="open-catalog">+ Ajouter une ligne</button></section>';

    if (store.hasUndo(quote.id)) {
      html += '<button class="btn btn-link" data-testid="btn-undo" data-action="undo">Annuler la dernière modification</button>';
    }

    html += renderVatSection(quote.vatRate);
    html += renderTotals(totals, marge);
    html += '<p class="muted small">Prototype — structuration simulée localement.</p>';

    // §6.3 DESIGN.md — barre d'action collante, avec consigne neutre si indisponible
    html += '<div class="actionbar">';
    if (!check.ok) {
      html += '<p class="actionbar-hint">' + esc(REASON_NEUTRAL[check.reasons[0]] || check.reasons[0]) + '</p>';
    }
    html += '<div class="actionbar-row">' +
      '<div class="actionbar-total"><span class="label">Total TTC</span><span class="amount num">' + esc(totals.totalTTC == null ? '—' : money.formatEUR(totals.totalTTC)) + '</span></div>' +
      '<button class="btn ' + (check.ok ? 'btn-primary' : 'btn-secondary') + '" data-testid="btn-send-quote" data-action="navigate" data-href="#/devis/' + quote.id + '/envoi"' + (check.ok ? '' : ' aria-disabled="true"') + '>Aperçu et envoi</button>' +
      '</div></div>';

    return html;
  }

  function renderReadonlyLine(l) {
    var total = money.lineTotalHT(l.qty, l.unitPriceHT);
    return '<li class="line">' + esc(l.label) + ' — ' + formatQty(l.qty) + ' × ' +
      esc(l.unitPriceHT == null ? '—' : money.formatEUR(l.unitPriceHT)) + ' = ' +
      esc(total == null ? '—' : money.formatEUR(total)) + '</li>';
  }

  function renderApercuTotals(totals) {
    return '<section class="totals">' +
      '<div class="totals-row"><span>Total HT</span><span>' + esc(money.formatEUR(totals.totalHT)) + '</span></div>' +
      '<div class="totals-row"><span>TVA</span><span>' + esc(totals.tva == null ? '—' : money.formatEUR(totals.tva)) + '</span></div>' +
      '<div class="totals-row totals-ttc"><span>Total TTC</span><span>' + esc(totals.totalTTC == null ? '—' : money.formatEUR(totals.totalTTC)) + '</span></div>' +
      '</section>';
  }

  // §11.7 Devis — détail envoyé, accepté ou refusé
  function renderDevisDetailReadonly(state, quote) {
    var client = findById(state.clients, quote.clientId);
    var totals = money.computeTotals(quote.lines, quote.vatRate);
    var marge = money.computeMarge(quote.lines);

    var html = pageHeaderBack('Devis ' + (quote.number || ''), statusPill(quote.status, STATUS_LABELS[quote.status]));
    html += '<p>Client : ' + esc(clientLabel(client)) + '</p>';
    html += '<ul class="list">' + quote.lines.map(function (l) { return renderLineRow(l, quote.status, state.catalogue); }).join('') + '</ul>';
    html += renderTotals(totals, marge);

    html += '<ul class="list dates-list">';
    html += '<li class="row">Créé le ' + esc(dates.formatDisplayDate(quote.createdAt)) + '</li>';
    if (quote.sentAt) html += '<li class="row">Envoyé le ' + esc(dates.formatDisplayDate(quote.sentAt)) + '</li>';
    if (quote.acceptedAt) html += '<li class="row">Accepté le ' + esc(dates.formatDisplayDate(quote.acceptedAt)) + '</li>';
    if (quote.refusedAt) html += '<li class="row">Refusé le ' + esc(dates.formatDisplayDate(quote.refusedAt)) + '</li>';
    html += '</ul>';

    if (quote.status === 'envoye') {
      html += '<button class="btn btn-primary btn-block" data-testid="btn-accept" data-action="accept-quote">Marquer comme accepté (simulation client)</button>';
      html += '<button class="btn btn-link" data-action="refuse-quote">Marquer comme refusé</button>';
    }

    if (quote.status === 'accepte') {
      var postAcceptLinks = [];
      if (quote.interventionId) {
        var linkedIv = findById(state.interventions, quote.interventionId);
        var planningHref = '#/planning' + (linkedIv ? ('?jour=' + linkedIv.date) : '');
        postAcceptLinks.push('<a href="#" class="link" data-action="navigate" data-href="' + planningHref + '">Voir au planning</a>');
      }
      if (quote.invoiceId) {
        postAcceptLinks.push('<a href="#" class="link" data-action="navigate" data-href="#/factures/' + quote.invoiceId + '">Voir la facture</a>');
      }
      if (postAcceptLinks.length) html += '<p class="post-accept-links">' + postAcceptLinks.join(' · ') + '</p>';
    }

    html += '<button class="btn btn-link" data-action="navigate" data-href="#/devis/' + quote.id + '/apercu">Aperçu du document</button>';
    return html;
  }

  // §11.9 Aperçu de document (devis ou facture)
  // §6.4 DESIGN.md — carte document partagée entre l'aperçu seul et l'écran Aperçu et envoi
  function renderDocumentCard(type, doc, client, artisan) {
    var totals = money.computeTotals(doc.lines, doc.vatRate);
    var numberOrDraft = doc.status === 'brouillon' ? 'BROUILLON' : (doc.number || 'BROUILLON');
    var watermark = 'Document de démonstration — conformité non vérifiée';

    var dateLine, secondLine;
    if (type === 'devis') {
      var baseDate = doc.sentAt || doc.createdAt;
      dateLine = 'Date : ' + esc(dates.formatDisplayDate(baseDate));
      secondLine = 'Validité : 30 jours (jusqu’au ' + esc(dates.formatDisplayDate(dates.addDays(baseDate, doc.validityDays))) + ')';
    } else {
      dateLine = 'Date : ' + esc(doc.issueDate ? dates.formatDisplayDate(doc.issueDate) : '—');
      secondLine = doc.dueDate ? ('Échéance : ' + esc(dates.formatDisplayDate(doc.dueDate))) : '';
    }

    var html = '<section class="apercu">';
    html += '<span class="apercu-watermark" aria-hidden="true">' + esc(watermark) + '</span>';
    html += '<p><strong>' + esc(artisan.nom) + '</strong><br>' + esc(artisan.metier) + '<br>' +
      esc(artisan.adresse) + ', ' + esc(artisan.cp) + ' ' + esc(artisan.ville) + '<br>' +
      esc(artisan.tel) + ' — ' + esc(artisan.email) + '<br>SIRET : ' + esc(artisan.siret) + '</p>';
    html += '<p><strong>Client</strong><br>' + esc(clientLabel(client)) +
      (client && client.adresse ? ('<br>' + esc(client.adresse) + ', ' + esc(client.cp) + ' ' + esc(client.ville)) : '') + '</p>';
    html += '<p><strong>' + esc(numberOrDraft) + '</strong><br>' + dateLine + (secondLine ? '<br>' + secondLine : '') + '</p>';

    html += '<table class="apercu-table"><thead><tr><th>Désignation</th><th>Qté</th><th>PU HT</th><th>Total HT</th></tr></thead><tbody>';
    doc.lines.forEach(function (l) {
      var total = money.lineTotalHT(l.qty, l.unitPriceHT);
      html += '<tr><td>' + esc(l.label) + '</td><td>' + formatQty(l.qty) + '</td><td>' +
        esc(l.unitPriceHT == null ? '—' : money.formatEUR(l.unitPriceHT)) + '</td><td>' +
        esc(total == null ? '—' : money.formatEUR(total)) + '</td></tr>';
    });
    html += '</tbody></table>';

    html += renderApercuTotals(totals);
    html += '<p>' + esc(artisan.conditionsPaiement) + '</p>';
    html += '</section>';
    html += '<p class="muted small">' + esc(watermark) + '.</p>';
    return html;
  }

  function renderApercu(type, id) {
    var state = store.getState();
    var doc = type === 'devis' ? findById(state.quotes, id) : findById(state.invoices, id);
    if (!doc) return '<p>Document introuvable.</p>';
    var client = findById(state.clients, doc.clientId);
    return pageHeaderBack((type === 'devis' ? 'Devis' : 'Facture') + ' — Aperçu') +
      renderDocumentCard(type, doc, client, state.artisan);
  }

  // §6.4 DESIGN.md — écran Aperçu et envoi : remplace les modales de confirmation d'envoi
  function renderApercuEnvoi(type, id) {
    var state = store.getState();
    var doc = type === 'devis' ? findById(state.quotes, id) : findById(state.invoices, id);
    if (!doc) return '<p>Document introuvable.</p>';
    var client = findById(state.clients, doc.clientId);
    var totals = money.computeTotals(doc.lines, doc.vatRate);

    var html = pageHeaderBack('Aperçu');
    html += renderDocumentCard(type, doc, client, state.artisan);

    var channel = envoiChannel || 'email';
    var destination = channel === 'email' ? (client ? client.email : '') : (client ? client.tel : '');
    html += '<section class="envoi-block">';
    html += '<p>À : ' + esc(clientLabel(client)) + (destination ? (' · ' + esc(destination)) : '') + '</p>';
    html += '<div class="segmented" role="radiogroup" aria-label="Canal d’envoi">' +
      '<button class="segment" role="radio" aria-checked="' + (channel === 'email') + '" data-action="set-envoi-channel" data-channel="email">E-mail</button>' +
      '<button class="segment" role="radio" aria-checked="' + (channel === 'sms') + '" data-action="set-envoi-channel" data-channel="sms">SMS</button>' +
      '</div>';
    var reminder = type === 'devis'
      ? ('Total TTC ' + money.formatEUR(totals.totalTTC) + ' · TVA ' + formatRateLabel(doc.vatRate) + ' % · valable 30 jours')
      : ('Total TTC ' + money.formatEUR(totals.totalTTC) + ' · échéance le ' + dates.formatDisplayDate(dates.addDays(store.getToday(), 30)));
    html += '<p class="muted small">' + esc(reminder) + '</p>';
    html += '</section>';

    var btnLabel = (type === 'devis' ? 'Envoyer le devis à ' : 'Envoyer la facture à ') + clientLabel(client);
    html += '<div class="actionbar"><button class="btn btn-primary btn-block" data-testid="btn-send-quote" ' +
      'data-action="confirm-envoi" data-type="' + type + '" data-id="' + id + '">' + esc(btnLabel) + '</button></div>';

    return html;
  }

  function formatRateLabel(rate) { return rate == null ? '—' : String(rate).replace('.', ','); }

  // ---------------------------------------------------------------------
  // §11.8 Factures
  // ---------------------------------------------------------------------

  function invoiceDisplayStatus(inv, today) {
    if (inv.status === 'envoyee' && inv.dueDate < today) return 'retard';
    return inv.status;
  }

  function invoiceRestant(inv, totals) {
    var paid = inv.payments.reduce(function (s, p) { return s + p.amount; }, 0);
    return totals.totalTTC - paid;
  }

  // §6.6 DESIGN.md — filtres en défilement horizontal, avec le compteur des retards
  var INVOICE_FILTER_SCROLL = ['tous', 'retard', 'envoyee', 'payee', 'brouillon'];
  var INVOICE_FILTER_SCROLL_LABELS = { tous: 'Toutes', retard: 'En retard', envoyee: 'Envoyées', payee: 'Payées', brouillon: 'Brouillons' };

  function renderInvoiceFilterBar(state, today) {
    var current = currentFilters.factures || 'tous';
    var retardCount = state.invoices.filter(function (f) { return invoiceDisplayStatus(f, today) === 'retard'; }).length;
    return '<div class="filter-bar-scroll">' + INVOICE_FILTER_SCROLL.map(function (v) {
      var active = v === current ? ' active' : '';
      var label = INVOICE_FILTER_SCROLL_LABELS[v] + (v === 'retard' ? ' (' + retardCount + ')' : '');
      return '<button class="chip chip-scroll' + active + '" data-action="set-filter" data-screen="factures" data-value="' + v + '">' + esc(label) + '</button>';
    }).join('') + '</div>';
  }

  // §3.3 DESIGN.md — carte de liste : client/montant puis numéro·date/pastille
  function renderInvoiceRow(state, f, today) {
    var client = findById(state.clients, f.clientId);
    var totals = money.computeTotals(f.lines, f.vatRate);
    var disp = invoiceDisplayStatus(f, today);
    var meta = esc(f.number || 'Brouillon') + (f.issueDate ? (' · ' + esc(dates.formatDisplayDate(f.issueDate))) : '');
    return '<button class="card list-card" data-action="navigate" data-href="#/factures/' + f.id + '">' +
      '<div class="list-card-row1"><span class="list-card-name">' + esc(clientLabel(client)) + '</span>' +
      '<span class="list-card-amount num">' + esc(money.formatEUR(totals.totalTTC)) + '</span></div>' +
      '<div class="list-card-row2"><span class="list-card-meta">' + meta + '</span>' + statusPill(disp, INVOICE_STATUS_LABELS[disp]) + '</div>' +
      '</button>';
  }

  // §6.6 DESIGN.md — sous « Toutes » : retard (échéance la plus ancienne d'abord), puis brouillons, puis le reste par émission décroissante
  function sortInvoicesForListe(invoices, filter, today) {
    if (filter !== 'tous') {
      return invoices.slice().sort(function (a, b) { return (a.issueDate || '9999') < (b.issueDate || '9999') ? 1 : -1; });
    }
    function rank(f) {
      if (invoiceDisplayStatus(f, today) === 'retard') return 0;
      if (f.status === 'brouillon') return 1;
      return 2;
    }
    return invoices.slice().sort(function (a, b) {
      var ra = rank(a), rb = rank(b);
      if (ra !== rb) return ra - rb;
      if (ra === 0) return a.dueDate < b.dueDate ? -1 : 1;
      if (ra === 2) return (a.issueDate || '') < (b.issueDate || '') ? 1 : -1;
      return 0;
    });
  }

  function renderFacturesListe() {
    var state = store.getState();
    var today = store.getToday();
    var filter = currentFilters.factures || 'tous';
    var invoices = state.invoices.filter(function (f) { return filter === 'tous' || invoiceDisplayStatus(f, today) === filter; });
    invoices = sortInvoicesForListe(invoices, filter, today);

    return '' +
      '<header class="page-header"><h1>Factures</h1></header>' +
      renderInvoiceFilterBar(state, today) +
      invoices.map(function (f) { return renderInvoiceRow(state, f, today); }).join('');
  }

  // §6.6 DESIGN.md — chiffre héros : Total TTC pour un brouillon, Reste à payer sinon
  function renderInvoiceHero(inv, totals) {
    var isBrouillon = inv.status === 'brouillon';
    var label = isBrouillon ? 'Total TTC' : 'Reste à payer';
    var value = isBrouillon ? totals.totalTTC : invoiceRestant(inv, totals);
    return '<div class="hero-card static"><span class="hero-label">' + esc(label) + '</span>' +
      '<div class="hero-value num">' + esc(money.formatEUR(value)) + '</div></div>';
  }

  // §6.6 DESIGN.md — frise Créée → Envoyée → Payée
  function renderInvoiceTimeline(inv) {
    var sentDone = !!inv.issueDate;
    var paidDone = inv.status === 'payee';
    var lastPayment = inv.payments[inv.payments.length - 1];
    var steps = [
      { label: 'Créée', done: true, date: null },
      { label: 'Envoyée', done: sentDone, date: sentDone ? dates.formatDisplayDate(inv.issueDate) : null },
      { label: 'Payée', done: paidDone, date: (paidDone && lastPayment) ? dates.formatDisplayDate(lastPayment.date) : null },
    ];
    return '<div class="invoice-timeline">' + steps.map(function (s) {
      return '<div class="invoice-step' + (s.done ? ' done' : '') + '">' +
        '<span class="invoice-step-dot"></span>' +
        '<span class="invoice-step-label">' + esc(s.label) + '</span>' +
        (s.date ? '<span class="invoice-step-date">' + esc(s.date) + '</span>' : '') +
        '</div>';
    }).join('') + '</div>';
  }

  function renderFactureDetailBrouillon(state, inv) {
    var client = findById(state.clients, inv.clientId);
    var totals = money.computeTotals(inv.lines, inv.vatRate);
    var html = pageHeaderBack('Facture — Brouillon');
    html += '<p>Client : ' + esc(clientLabel(client)) + '</p>';
    html += renderInvoiceHero(inv, totals);
    html += renderInvoiceTimeline(inv);
    html += '<ul class="list">' + inv.lines.map(renderReadonlyLine).join('') + '</ul>';
    html += renderApercuTotals(totals);
    html += '<button class="btn btn-primary btn-block" data-testid="btn-send-invoice" data-action="navigate" data-href="#/factures/' + inv.id + '/envoi">Aperçu et envoi</button>';
    return html;
  }

  // §6.6 DESIGN.md — montant préempli, date du jour en lecture seule, mode en segmented 2×2, Virement présélectionné
  function renderPaymentForm(restant, today) {
    var defaultAmount = (restant / 100).toFixed(2).replace('.', ',');
    var method = paymentMethod || 'virement';
    function seg(value, label) {
      return '<button class="segment" role="radio" aria-checked="' + (method === value) + '" data-action="set-payment-method" data-method="' + value + '">' + esc(label) + '</button>';
    }
    return '<div class="payment-form">' +
      '<div class="field"><label for="payment-amount">Montant (€)</label>' +
      '<input type="text" inputmode="decimal" id="payment-amount" value="' + esc(defaultAmount) + '"></div>' +
      '<div class="field"><label for="payment-date">Date</label>' +
      '<input type="text" id="payment-date" value="' + esc(dates.formatDisplayDate(today)) + '" readonly></div>' +
      '<div class="field"><label>Mode de paiement</label>' +
      '<div class="segmented" role="radiogroup" aria-label="Mode de paiement">' + seg('virement', 'Virement') + seg('cheque', 'Chèque') + '</div>' +
      '<div class="segmented" role="radiogroup" aria-label="Mode de paiement (suite)">' + seg('cb', 'CB') + seg('especes', 'Espèces') + '</div>' +
      '</div>' +
      '<button class="btn btn-primary btn-block" data-testid="btn-save-payment" data-action="save-payment">Enregistrer le paiement</button>' +
      '</div>';
  }

  function renderFactureDetailEnvoyeeOuRetard(state, inv, today) {
    var client = findById(state.clients, inv.clientId);
    var totals = money.computeTotals(inv.lines, inv.vatRate);
    var restant = invoiceRestant(inv, totals);
    var disp = invoiceDisplayStatus(inv, today);

    var html = pageHeaderBack('Facture ' + (inv.number || ''), statusPill(disp, INVOICE_STATUS_LABELS[disp]));
    html += '<p>Client : ' + esc(clientLabel(client)) + '</p>';
    html += renderInvoiceHero(inv, totals);
    html += renderInvoiceTimeline(inv);
    html += '<ul class="list">' + inv.lines.map(renderReadonlyLine).join('') + '</ul>';
    html += renderApercuTotals(totals);
    html += '<p class="muted">Émise le ' + esc(dates.formatDisplayDate(inv.issueDate)) + ' — échéance le ' + esc(dates.formatDisplayDate(inv.dueDate)) + '</p>';

    html += paymentFormOpen
      ? renderPaymentForm(restant, today)
      : '<button class="btn btn-primary btn-block" data-testid="btn-add-payment" data-action="open-payment-form">Enregistrer un paiement</button>';

    html += '<button class="btn btn-link" data-action="navigate" data-href="#/factures/' + inv.id + '/apercu">Aperçu du document</button>';
    return html;
  }

  function renderFactureDetailPayee(state, inv) {
    var client = findById(state.clients, inv.clientId);
    var totals = money.computeTotals(inv.lines, inv.vatRate);
    var html = pageHeaderBack('Facture ' + (inv.number || ''), statusPill('payee', 'Payée'));
    html += '<p>Client : ' + esc(clientLabel(client)) + '</p>';
    html += renderInvoiceHero(inv, totals);
    html += renderInvoiceTimeline(inv);
    html += '<ul class="list">' + inv.lines.map(renderReadonlyLine).join('') + '</ul>';
    html += renderApercuTotals(totals);
    html += '<button class="btn btn-primary btn-block" data-action="navigate" data-href="#/accueil">Retour à l’accueil</button>';
    html += '<button class="btn btn-link" data-action="navigate" data-href="#/factures/' + inv.id + '/apercu">Aperçu du document</button>';
    return html;
  }

  function renderFactureDetail(invId) {
    if (currentInvoiceId !== invId) {
      currentInvoiceId = invId;
      paymentFormOpen = false;
      paymentMethod = 'virement';
    }
    var state = store.getState();
    var inv = findById(state.invoices, invId);
    if (!inv) return '<p>Facture introuvable.</p>';
    if (inv.status === 'brouillon') return renderFactureDetailBrouillon(state, inv);
    if (inv.status === 'payee') return renderFactureDetailPayee(state, inv);
    return renderFactureDetailEnvoyeeOuRetard(state, inv, store.getToday());
  }

  function renderDevisDetail(quoteId) {
    if (currentQuoteId !== quoteId) {
      currentQuoteId = quoteId;
      editingLineId = null;
      newClientForm = { open: false, civilite: 'M.', nom: '', tel: '', email: '' };
    }
    var state = store.getState();
    var quote = findById(state.quotes, quoteId);
    if (!quote) return '<p>Devis introuvable.</p>';
    return quote.status === 'brouillon' ? renderDevisDetailBrouillon(state, quote) : renderDevisDetailReadonly(state, quote);
  }

  function renderCatalogModal(filterText) {
    var state = store.getState();
    var folded = foldKeepLength(filterText);
    var items = state.catalogue.filter(function (c) { return foldKeepLength(c.label).indexOf(folded) !== -1; });
    return '<h2>Ajouter une ligne</h2>' +
      '<input type="text" id="catalog-search" placeholder="Rechercher…" value="' + esc(filterText) + '">' +
      '<ul class="list catalog-list">' + items.map(function (c) {
        return '<li class="row" data-action="add-catalog-line" data-catalog-id="' + c.id + '">' +
          '<span>' + esc(c.label) + '</span><span>' + esc(money.formatEUR(c.priceHT)) + '</span></li>';
      }).join('') + '</ul>' +
      '<button class="btn btn-link" data-action="close-modal">Annuler</button>';
  }

  // ---------------------------------------------------------------------
  // §11.10 Planning
  // ---------------------------------------------------------------------

  function addMinutesToTime(hhmm, minsToAdd) {
    var parts = hhmm.split(':');
    var total = Number(parts[0]) * 60 + Number(parts[1]) + minsToAdd;
    var h = Math.floor(total / 60), m = total % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  // §6.7 DESIGN.md — carte cliquable par intervention, tap vers le devis sinon la fiche client
  function renderInterventionRow(state, iv) {
    var client = findById(state.clients, iv.clientId);
    var target = iv.quoteId ? ('#/devis/' + iv.quoteId) : ('#/clients/' + iv.clientId);
    var isRecent = recentInterventionIds[iv.id] && (Date.now() - recentInterventionIds[iv.id] < 10000);
    var cls = 'card intervention-card' + (isRecent ? ' changed' : '');
    var badge = '';
    if (iv.origin === 'acceptation' && iv.quoteId) {
      var linkedQuote = findById(state.quotes, iv.quoteId);
      if (linkedQuote && linkedQuote.number) {
        badge = '<span class="badge badge-accepte">Ajoutée depuis ' + esc(linkedQuote.number) + '</span>';
      }
    }
    var html = '<button class="' + cls + '" data-action="navigate" data-href="' + target + '">';
    html += '<div class="intervention-top">' +
      '<span class="intervention-time num">' + esc(iv.start) + ' · ' + formatQty(iv.durationH) + ' h</span>' + badge +
      '</div>';
    html += '<p class="intervention-client">' + esc(clientLabel(client)) + '</p>';
    html += '<p class="intervention-sub">' + esc(iv.label) + '</p>';
    if (client && client.adresse) {
      html += '<p class="intervention-sub">' + AOS.icon('map-pin', 16) + ' ' + esc(client.adresse) + '</p>';
    }
    html += '</button>';
    return html;
  }

  // §6.7 DESIGN.md — bandeau de 7 jours (T à T+6) + vue du jour sélectionné
  function renderPlanningDayPill(day, today, selectedDay, hasIv) {
    var active = day === selectedDay ? ' active' : '';
    var dow = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(parseLocalDate(day));
    var dayNum = Number(day.slice(8, 10));
    return '<button class="planning-day-pill' + active + '" data-action="navigate" data-href="#/planning?jour=' + day + '">' +
      '<span class="planning-day-dow">' + esc(dow) + '</span>' +
      '<span class="planning-day-num">' + dayNum + '</span>' +
      (hasIv ? '<span class="planning-day-dot"></span>' : '') +
      '</button>';
  }

  function renderPlanning(params) {
    var state = store.getState();
    var today = store.getToday();
    var days = [];
    for (var i = 0; i <= 6; i++) days.push(dates.addDays(today, i));
    var selectedDay = (params && params.jour) || today;
    if (days.indexOf(selectedDay) === -1) selectedDay = today;

    var html = '<header class="page-header"><h1>Planning</h1></header>';
    html += '<div class="planning-band">' + days.map(function (day) {
      var hasIv = state.interventions.some(function (iv) { return iv.date === day; });
      return renderPlanningDayPill(day, today, selectedDay, hasIv);
    }).join('') + '</div>';

    var dayLabel = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(parseLocalDate(selectedDay));
    html += '<h2 class="section-title planning-day-title">' + esc(dayLabel) + '</h2>';

    var dayInterventions = state.interventions.filter(function (iv) { return iv.date === selectedDay; })
      .slice().sort(function (a, b) { return a.start < b.start ? -1 : 1; });

    html += dayInterventions.length
      ? dayInterventions.map(function (iv) { return renderInterventionRow(state, iv); }).join('')
      : '<p class="muted">Rien de prévu.</p>';

    return html;
  }

  // ---------------------------------------------------------------------
  // §11.11 Relances
  // ---------------------------------------------------------------------

  function buildRelanceMessageDevis(state, q) {
    var client = findById(state.clients, q.clientId);
    var totals = money.computeTotals(q.lines, q.vatRate);
    return 'Bonjour ' + clientLabel(client) + ', je reviens vers vous au sujet du devis ' + q.number +
      ' du ' + dates.formatDisplayDate(q.sentAt) + ', d’un montant de ' + money.formatEUR(totals.totalTTC) +
      ' TTC. Avez-vous pu le consulter ? Je reste disponible pour en parler. ' +
      state.artisan.nom + ' — ' + state.artisan.tel;
  }

  function buildRelanceMessageFacture(state, f) {
    var client = findById(state.clients, f.clientId);
    var totals = money.computeTotals(f.lines, f.vatRate);
    var paid = f.payments.reduce(function (s, p) { return s + p.amount; }, 0);
    var restant = totals.totalTTC - paid;
    return 'Bonjour ' + clientLabel(client) + ', sauf erreur de ma part, la facture ' + f.number +
      ' d’un montant de ' + money.formatEUR(restant) + ' TTC est arrivée à échéance le ' +
      dates.formatDisplayDate(f.dueDate) + '. Pourriez-vous procéder au règlement ? Merci. ' +
      state.artisan.nom + ' — ' + state.artisan.tel;
  }

  function currentRelanceStep(kind, itemId) {
    var dues = store.selectRelancesDues();
    var list = kind === 'devis' ? dues.devis : dues.factures;
    var found = list.filter(function (x) {
      return (kind === 'devis' ? x.quote.id : x.invoice.id) === itemId;
    })[0];
    return found ? found.step : (kind === 'devis' ? 3 : 0);
  }

  // §6.9 DESIGN.md — carte de liste avec un bouton secondaire « Préparer »
  function renderRelanceRow(state, x) {
    var client = findById(state.clients, x.item.clientId);
    var html = '<div class="card list-card" style="cursor:default">';
    html += '<div class="list-card-row1"><span class="list-card-name">' + esc(x.item.number) + ' — ' + esc(clientLabel(client)) + '</span></div>';
    html += '<div class="list-card-row2"><span class="list-card-meta">J+' + x.step + '</span>' +
      '<button class="btn btn-secondary" data-action="open-relance-modal" data-kind="' + x.kind + '" data-id="' + x.item.id + '">Préparer</button></div>';
    html += '</div>';
    return html;
  }

  // §6.9 DESIGN.md — interrupteur role=switch, 52×32, piste primaire quand actif
  function renderRuleRow(rule) {
    return '<div class="row rule-row"><span>' + esc(rule.label) + '</span>' +
      '<button class="switch' + (rule.enabled ? ' on' : '') + '" role="switch" aria-checked="' + rule.enabled + '" aria-label="' + esc(rule.label) + '" data-action="toggle-rule" data-rule-id="' + rule.id + '"></button></div>';
  }

  function renderRelances() {
    var state = store.getState();
    var dues = store.selectRelancesDues();
    var items = [];
    dues.devis.forEach(function (d) { items.push({ kind: 'devis', item: d.quote, step: d.step }); });
    dues.factures.forEach(function (f) { items.push({ kind: 'facture', item: f.invoice, step: f.step }); });

    var html = pageHeaderBack('Relances');
    html += '<section><h2 class="section-title">À valider</h2>';
    html += items.length
      ? items.map(function (x) { return renderRelanceRow(state, x); }).join('')
      : '<p class="muted">Aucune relance à valider.</p>';
    html += '</section>';
    html += '<section><h2 class="section-title">Règles</h2>' + state.relanceRules.map(renderRuleRow).join('') + '</section>';
    return html;
  }

  // §6.9 DESIGN.md — feuille de relance : destinataire, canal, rappel, message modifiable
  function renderRelanceSheet(kind, id, step) {
    var state = store.getState();
    var item = kind === 'devis' ? findById(state.quotes, id) : findById(state.invoices, id);
    var client = findById(state.clients, item.clientId);
    var totals = money.computeTotals(item.lines, item.vatRate);
    var message = kind === 'devis' ? buildRelanceMessageDevis(state, item) : buildRelanceMessageFacture(state, item);
    var channel = relanceChannel || 'email';
    var destination = channel === 'email' ? (client && client.email) : (client && client.tel);
    var amountLabel = kind === 'devis'
      ? (money.formatEUR(totals.totalTTC) + ' TTC')
      : (money.formatEUR(invoiceRestant(item, totals)) + ' TTC restant');

    var html = '<h2>Préparer la relance</h2>';
    html += '<p>À : ' + esc(clientLabel(client)) + (destination ? (' · ' + esc(destination)) : '') + '</p>';
    html += '<div class="segmented" role="radiogroup" aria-label="Canal d’envoi">' +
      '<button class="segment" role="radio" aria-checked="' + (channel === 'email') + '" data-action="set-relance-channel" data-channel="email">E-mail</button>' +
      '<button class="segment" role="radio" aria-checked="' + (channel === 'sms') + '" data-action="set-relance-channel" data-channel="sms">SMS</button>' +
      '</div>';
    html += '<p class="relance-sheet-meta">' + esc(item.number) + ' · ' + esc(amountLabel) + '</p>';
    html += '<textarea id="relance-message" rows="6">' + esc(message) + '</textarea>';
    html += '<div class="modal-actions">' +
      '<button class="btn btn-primary" data-action="confirm-relance" data-kind="' + kind + '" data-id="' + id + '" data-step="' + step + '">Envoyer la relance à ' + esc(clientLabel(client)) + '</button>' +
      (relanceChain
        ? '<button class="btn btn-link" data-action="skip-relance">Passer</button>'
        : '<button class="btn btn-link" data-action="close-modal">Fermer</button>') +
      '</div>';
    return html;
  }

  function openRelanceModal(kind, id) {
    var step = currentRelanceStep(kind, id);
    currentRelance = { kind: kind, id: id, step: step };
    relanceChannel = 'email';
    openModal(renderRelanceSheet(kind, id, step));
  }

  // §6.8 DESIGN.md — « Préparer les relances » enchaîne la feuille pour chaque devis dû
  function startRelanceChain() {
    var dues = store.selectRelancesDues();
    var ids = dues.devis.map(function (d) { return d.quote.id; });
    if (!ids.length) return;
    relanceChain = { ids: ids, index: 0, validatedCount: 0 };
    openRelanceModal('devis', relanceChain.ids[0]);
  }

  function advanceRelanceChain() {
    if (!relanceChain) return;
    relanceChain.index++;
    if (relanceChain.index < relanceChain.ids.length) {
      openRelanceModal('devis', relanceChain.ids[relanceChain.index]);
      return;
    }
    var n = relanceChain.validatedCount;
    relanceChain = null;
    if (n > 0) {
      showToast(n + ' relance' + (n > 1 ? 's' : '') + ' enregistrée' + (n > 1 ? 's' : '') + ' (envoi simulé)');
    }
  }

  // ---------------------------------------------------------------------
  // §6.8 DESIGN.md — Assistant (feuille plein écran, alias de l'ancien Copilote)
  // ---------------------------------------------------------------------

  // Cartes cliquables qui ouvrent l'objet ; jamais un paragraphe.
  function renderCopilotItem(it) {
    if (it.isSuggestion) {
      return '<button class="chip chip-scroll" data-action="copilot-suggestion" data-text="' + esc(it.label) + '">' + esc(it.label) + '</button>';
    }
    var href = null;
    if (it.action) {
      if (it.action.type === 'relance-devis' || it.action.type === 'devis') href = '#/devis/' + it.action.id;
      else if (it.action.type === 'relance-facture' || it.action.type === 'facture') href = '#/factures/' + it.action.id;
    }
    if (href) {
      return '<button class="card list-card" data-action="navigate" data-href="' + href + '">' +
        '<span class="list-card-name">' + esc(it.label) + '</span></button>';
    }
    return '<div class="card list-card" style="cursor:default">' + esc(it.label) + '</div>';
  }

  function renderCopilote() {
    var html = '<div class="assistant-header"><h1>Assistant</h1>' +
      '<button class="icon-btn" data-action="go-back" aria-label="Fermer">' + AOS.icon('x', 24) + '</button></div>';
    html += '<div class="assistant-scroll" id="copilot-conversation">';
    html += '<div class="assistant-suggestions">' + AOS.copilot.suggestions.map(function (s) {
      return '<button class="chip chip-scroll" data-action="copilot-suggestion" data-text="' + esc(s) + '">' + esc(s) + '</button>';
    }).join('') + '</div>';
    copilotHistory.forEach(function (entry) {
      html += '<div class="copilot-msg copilot-' + entry.role + '"><p class="copilot-text">' + esc(entry.text) + '</p>';
      if (entry.items && entry.items.length) {
        html += entry.items.map(renderCopilotItem).join('');
      }
      if (entry.prepareAction && entry.prepareAction.type === 'prepare-relances') {
        html += '<button class="btn btn-primary btn-block" data-action="prepare-relances">Préparer les relances</button>';
      }
      html += '</div>';
    });
    html += '</div>';
    html += '<div class="assistant-input-row">' +
      '<input type="text" id="copilot-input" data-testid="copilot-input" placeholder="Posez une question…">' +
      '<button class="icon-btn btn-primary" data-action="copilot-send" aria-label="Envoyer">' + AOS.icon('send', 20) + '</button>' +
      '</div>';
    return html;
  }

  function askCopilot(question) {
    if (!question || !question.trim()) return;
    copilotHistory.push({ role: 'user', text: question });
    var answer = AOS.copilot.answer(question, store.getState(), store.getToday());
    copilotHistory.push({ role: 'bot', text: answer.text, items: answer.items, prepareAction: answer.prepareAction });
    render();
    var conv = document.getElementById('copilot-conversation');
    if (conv) conv.scrollTop = conv.scrollHeight;
  }

  // ---------------------------------------------------------------------
  // §11.1 Plus
  // ---------------------------------------------------------------------

  // §6.10 DESIGN.md — ligne de 56 : icône + libellé + chevron, compteur optionnel
  function renderPlusRow(icon, label, href, count) {
    return '<button class="plus-row" data-action="navigate" data-href="' + href + '">' +
      AOS.icon(icon, 24) + '<span class="plus-row-label">' + esc(label) + '</span>' +
      (count ? ('<span class="badge">' + count + '</span>') : '') +
      AOS.icon('chevron-right', 20) +
      '</button>';
  }

  // §6.10 DESIGN.md — pas de réinitialisation ici : seuls ?reset=1 et l'écran d'erreur la déclenchent.
  function renderPlus() {
    var dues = store.selectRelancesDues();
    var relancesCount = dues.devis.length + dues.factures.length;
    var html = '<header class="page-header"><h1>Plus</h1></header>';
    html += renderPlusRow('inbox', 'Demandes', '#/demandes');
    html += renderPlusRow('bell', 'Relances', '#/relances', relancesCount);
    html += renderPlusRow('message-circle', 'Assistant', '#/assistant');
    html += renderPlusRow('book-open', 'Catalogue', '#/catalogue');
    return html;
  }

  // §6.10 DESIGN.md — catalogue en lecture seule, groupé par famille
  function renderCatalogueGroup(title, items) {
    if (!items.length) return '';
    var html = '<section><h2 class="section-title">' + esc(title) + '</h2>';
    html += items.map(function (c) {
      return '<div class="card catalogue-row">' +
        '<div class="list-card-row1"><span class="list-card-name">' + esc(c.label) + '</span>' +
        '<span class="list-card-amount num">' + esc(money.formatEUR(c.priceHT)) + '</span></div>' +
        '<p class="catalogue-cost">' + AOS.icon('lock', 14) + ' Coût d’achat : ' + esc(money.formatEUR(c.costHT)) + '</p>' +
        '</div>';
    }).join('');
    html += '</section>';
    return html;
  }

  function renderCatalogue() {
    var state = store.getState();
    var plomberie = state.catalogue.filter(function (c) { return c.id.charAt(0) === 'P'; });
    var electricite = state.catalogue.filter(function (c) { return c.id.charAt(0) === 'E'; });
    var autres = state.catalogue.filter(function (c) { return c.id.charAt(0) !== 'P' && c.id.charAt(0) !== 'E'; });
    var html = pageHeaderBack('Catalogue');
    html += renderCatalogueGroup('Plomberie', plomberie);
    html += renderCatalogueGroup('Électricité', electricite);
    html += renderCatalogueGroup('Main-d’œuvre & déplacement', autres);
    return html;
  }

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------

  function handleAction(action, el) {
    if (action === 'navigate') { location.hash = el.dataset.href; return; }
    if (action === 'noop') { return; }
    if (action === 'go-back') { history.back(); return; }

    if (action === 'do-reset') {
      closeModal();
      try { store.resetDemo(); } catch (e) { /* ignore */ }
      copilotHistory = [];
      recentInterventionIds = {};
      lastKPIValues = {};
      currentFilters = { devis: 'tous', factures: 'tous' };
      location.hash = '#/accueil';
      render();
      return;
    }

    if (action === 'new-quote') { location.hash = '#/devis/nouveau'; return; }

    if (action === 'set-filter') {
      currentFilters[el.dataset.screen] = el.dataset.value;
      render();
      return;
    }

    // --- dictée ---
    if (action === 'toggle-mic') { toggleMic(); return; }

    if (action === 'reveal-textarea') {
      dictationState.showTextarea = true;
      render();
      var revealedTa = document.getElementById('dictation-input');
      if (revealedTa) revealedTa.focus();
      return;
    }

    if (action === 'use-example') {
      dictationState.text = EXAMPLE_TEXT;
      dictationState.showTextarea = true;
      render();
      return;
    }

    if (action === 'prepare-quote') {
      if (!dictationState.text || dictationState.text.trim().length < 3) return;
      stopListening();
      var text = dictationState.text, clientId = dictationState.clientId, demandeId = dictationState.demandeId;

      // §5.3 DESIGN.md — l'analyse est synchrone et lancée dès le tap ; les étapes ne sont qu'un affichage.
      var qid = store.createQuoteFromDictation(text, { clientId: clientId, demandeId: demandeId });
      var newQuote = findById(store.getState().quotes, qid);
      var hasCatalog = newQuote.lines.some(function (l) { return !!l.catalogId; });
      var steps = [
        'Lecture de la dictée',
        hasCatalog ? 'Prestations trouvées dans votre catalogue' : 'Prestations identifiées',
        'Calcul du total HT',
        'Brouillon prêt',
      ];

      el.hidden = true;
      var container = document.getElementById('prepare-steps');
      var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (reduceMotion) {
        if (container) container.innerHTML = renderPrepareStepsHtml(steps, steps.length);
        setTimeout(function () { location.hash = '#/devis/' + qid; }, 600);
      } else {
        var i = 0;
        if (container) container.innerHTML = renderPrepareStepsHtml(steps, i);
        var tick = setInterval(function () {
          i++;
          if (container) container.innerHTML = renderPrepareStepsHtml(steps, i);
          if (i >= steps.length) {
            clearInterval(tick);
            setTimeout(function () { location.hash = '#/devis/' + qid; }, 450);
          }
        }, 450);
      }
      return;
    }

    if (action === 'new-empty-quote') {
      var qid2 = store.createEmptyQuote({ clientId: dictationState.clientId, demandeId: dictationState.demandeId });
      location.hash = '#/devis/' + qid2;
      return;
    }

    // --- lignes de devis ---
    if (action === 'edit-line') { editingLineId = el.dataset.lineId; render(); return; }

    if (action === 'view-dictation') {
      var stateV = store.getState();
      var quoteV = findById(stateV.quotes, currentQuoteId);
      var htmlV = '<h2>Dictée d’origine</h2><p>' + esc(quoteV.dictation || '') + '</p>' +
        '<button class="btn btn-link" data-action="close-modal">Fermer</button>';
      openModal(htmlV);
      return;
    }

    if (action === 'save-line') {
      var lineId = el.dataset.lineId;
      var label = document.getElementById('edit-label').value;
      var qty = parseDecimalInput(document.getElementById('edit-qty').value);
      var priceEuro = parseDecimalInput(document.getElementById('edit-price').value);
      var priceCents = priceEuro == null ? null : Math.round(priceEuro * 100);
      store.updateLine(currentQuoteId, lineId, { label: label, qty: qty == null ? 0 : qty, unitPriceHT: priceCents });
      editingLineId = null;
      render();
      return;
    }

    if (action === 'delete-line') {
      store.deleteLine(currentQuoteId, el.dataset.lineId);
      editingLineId = null;
      render();
      return;
    }

    if (action === 'undo') { store.undo(currentQuoteId); editingLineId = null; render(); return; }

    if (action === 'open-catalog') { openModal(renderCatalogModal('')); return; }
    if (action === 'close-modal') { closeModal(); return; }

    if (action === 'add-catalog-line') {
      store.addLineFromCatalog(currentQuoteId, el.dataset.catalogId);
      closeModal();
      render();
      return;
    }

    if (action === 'create-client-inline') {
      var civilite = document.getElementById('nc-civilite').value;
      var nom = document.getElementById('nc-nom').value.trim();
      var tel = document.getElementById('nc-tel').value.trim();
      var email = document.getElementById('nc-email').value.trim();
      if (!nom) { showToast('Le nom du client est obligatoire.'); return; }
      var cid = store.createClient({ civilite: civilite, nom: nom, tel: tel, email: email || undefined });
      store.setQuoteClient(currentQuoteId, cid);
      newClientForm = { open: false, civilite: 'M.', nom: '', tel: '', email: '' };
      render();
      return;
    }

    if (action === 'set-vat') {
      store.setVat(currentQuoteId, parseFloat(el.dataset.rate));
      render();
      return;
    }

    // §6.4 DESIGN.md — écran Aperçu et envoi (remplace les modales de confirmation)
    if (action === 'set-envoi-channel') {
      envoiChannel = el.dataset.channel;
      render();
      return;
    }

    if (action === 'confirm-envoi') {
      var envoiType = el.dataset.type, envoiId = el.dataset.id;
      if (envoiType === 'devis') {
        var stateQ = store.getState();
        var quoteQ = findById(stateQ.quotes, envoiId);
        var clientQ = findById(stateQ.clients, quoteQ.clientId);
        var sentQ = store.sendQuote(envoiId);
        location.hash = '#/devis/' + envoiId;
        render();
        showToast('Devis ' + sentQ.number + ' envoyé à ' + clientLabel(clientQ) + ' (envoi simulé)', {
          label: 'Annuler',
          onClick: function () { store.unsendQuote(envoiId); render(); },
        });
      } else {
        var sentF = store.sendInvoice(envoiId);
        location.hash = '#/factures/' + envoiId;
        render();
        showToast('Facture ' + sentF.number + ' envoyée (envoi simulé)', {
          label: 'Annuler',
          onClick: function () { store.unsendInvoice(envoiId); render(); },
        });
      }
      return;
    }

    // --- §11.7 cascade d'acceptation ---
    if (action === 'accept-quote') {
      var stateA = store.getState();
      var quoteA = findById(stateA.quotes, currentQuoteId);
      var clientA = findById(stateA.clients, quoteA.clientId);
      var result = store.acceptQuote(currentQuoteId);
      recentInterventionIds[result.intervention.id] = Date.now();
      render();
      // §6.5 DESIGN.md — cascade : toasts de 1,8 s chacun, qui se suivent, sans Annuler.
      showToast('Devis accepté par ' + clientLabel(clientA), null, { append: true, duration: 1800 });
      setTimeout(function () {
        showToast('Intervention planifiée le ' + dates.formatShortDate(result.intervention.date) + ' à ' +
          result.intervention.start + ' (' + formatQty(result.intervention.durationH) + ' h)', null, { append: true, duration: 1800 });
      }, 700);
      setTimeout(function () {
        showToast('Facture brouillon créée — à valider', null, { append: true, duration: 1800 });
      }, 1400);
      return;
    }

    if (action === 'refuse-quote') {
      store.refuseQuote(currentQuoteId);
      render();
      return;
    }

    // --- §11.8 factures ---
    if (action === 'open-payment-form') { paymentFormOpen = true; paymentMethod = 'virement'; render(); return; }
    if (action === 'set-payment-method') { paymentMethod = el.dataset.method; render(); return; }

    if (action === 'save-payment') {
      var amountStr = document.getElementById('payment-amount').value;
      var method = paymentMethod || 'virement';
      var amountEuro = parseDecimalInput(amountStr);
      if (amountEuro == null || amountEuro <= 0) { showToast('Montant invalide.'); return; }
      var amountCents = Math.round(amountEuro * 100);
      var updatedInvoice = store.addPayment(currentInvoiceId, { amount: amountCents, method: method });
      paymentFormOpen = false;
      var suffix = updatedInvoice.status === 'payee' ? ' — facture payée' : '';
      var paidInvoiceId = currentInvoiceId;
      showToast('Paiement de ' + money.formatEUR(amountCents) + ' enregistré' + suffix, {
        label: 'Annuler',
        onClick: function () { store.removeLastPayment(paidInvoiceId); render(); },
      });
      render();
      return;
    }

    // --- §6.9 DESIGN.md — relances (partagées avec l'Assistant, §6.8) ---
    if (action === 'open-relance-modal') {
      relanceChain = null; // ouverture directe : jamais enchaînée
      openRelanceModal(el.dataset.kind, el.dataset.id);
      return;
    }

    if (action === 'set-relance-channel') {
      relanceChannel = el.dataset.channel;
      if (currentRelance) {
        var modalRel = document.querySelector('#modal-root .modal');
        if (modalRel) modalRel.innerHTML = renderRelanceSheet(currentRelance.kind, currentRelance.id, currentRelance.step);
      }
      return;
    }

    if (action === 'confirm-relance') {
      var kind2 = el.dataset.kind, id2 = el.dataset.id, step2 = Number(el.dataset.step);
      store.validateRelance(kind2, id2, step2);
      closeModal();
      if (relanceChain) {
        relanceChain.validatedCount++;
        advanceRelanceChain();
      } else {
        showToast('Relance enregistrée (envoi simulé)', {
          label: 'Annuler',
          onClick: function () { store.removeLastRelance(kind2, id2); render(); },
        });
      }
      render();
      return;
    }

    if (action === 'skip-relance') {
      closeModal();
      advanceRelanceChain();
      render();
      return;
    }

    if (action === 'toggle-rule') {
      store.toggleRule(el.dataset.ruleId);
      render();
      return;
    }

    // --- §6.8 DESIGN.md — Assistant ---
    if (action === 'prepare-relances') {
      startRelanceChain();
      render();
      return;
    }

    if (action === 'copilot-send') {
      var input = document.getElementById('copilot-input');
      var q = input ? input.value : '';
      if (input) input.value = '';
      askCopilot(q);
      return;
    }

    if (action === 'copilot-suggestion') {
      askCopilot(el.dataset.text);
      return;
    }
  }

  // ---------------------------------------------------------------------
  // Délégation d'événements
  // ---------------------------------------------------------------------

  var appEl = document.getElementById('app');

  appEl.addEventListener('click', function (e) {
    if (e.target.classList && e.target.classList.contains('modal-backdrop')) {
      closeModal();
      return;
    }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    e.preventDefault();
    if (el.getAttribute('aria-disabled') === 'true') {
      el.classList.remove('shake');
      void el.offsetWidth; // force le redémarrage de l'animation si on retape vite
      el.classList.add('shake');
      setTimeout(function () { el.classList.remove('shake'); }, 200);
      return;
    }
    try {
      handleAction(el.dataset.action, el);
    } catch (err) {
      console.error(err);
      showToast('Une erreur est survenue.');
    }
  });

  appEl.addEventListener('input', function (e) {
    if (e.target.id === 'dictation-input') {
      dictationState.text = e.target.value;
      setPrepareEnabled();
      return;
    }
    if (e.target.id === 'catalog-search') {
      var val = e.target.value;
      var modal = document.querySelector('#modal-root .modal');
      if (modal) modal.innerHTML = renderCatalogModal(val);
      var input = document.getElementById('catalog-search');
      if (input) { input.focus(); input.setSelectionRange(val.length, val.length); }
    }
  });

  appEl.addEventListener('change', function (e) {
    if (e.target.id === 'quote-client-select') {
      var v = e.target.value;
      if (v === '__new__') {
        newClientForm = { open: true, civilite: 'M.', nom: '', tel: '', email: '' };
      } else {
        newClientForm.open = false;
        if (v) store.setQuoteClient(currentQuoteId, v);
      }
      render();
    }
  });

  appEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.id === 'copilot-input') {
      e.preventDefault();
      var val = e.target.value;
      e.target.value = '';
      askCopilot(val);
    }
  });

  // ---------------------------------------------------------------------
  // Démarrage
  // ---------------------------------------------------------------------

  window.onerror = function (msg, src, line, col, err) {
    console.error('Erreur non interceptée :', msg, err);
    showToast('Une erreur est survenue.');
    return false;
  };
  window.addEventListener('unhandledrejection', function (e) {
    console.error('Promesse rejetée :', e && e.reason);
    showToast('Une erreur est survenue.');
  });
  window.addEventListener('hashchange', render);

  (function bootstrap() {
    document.getElementById('fab-copilot').innerHTML = AOS.icon('message-circle', 24);

    var params = new URLSearchParams(location.search);
    var reset = params.get('reset') === '1';
    store.init({ reset: reset });
    render();

    // §16 : hors ligne, uniquement servi en HTTPS (le micro l'exige aussi).
    if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(function () { /* tant pis, la démo fonctionne sans */ });
    }
  })();
})();
