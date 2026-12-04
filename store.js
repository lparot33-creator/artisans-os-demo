(function () {
  'use strict';

  var STORAGE_KEY = 'aos_state_v1';
  var UNDO_MAX = 20;

  function deps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        data: require('./data.js'),
        dates: require('./dates.js'),
        money: require('./money.js'),
        parser: require('./parser.js'),
      };
    }
    return window.AOS;
  }

  // §1 DESIGN.md (§7.2 CLAUDE.md) : <nom en minuscules sans accents>@exemple.fr
  function deriveEmail(nom) {
    var folded = String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    folded = folded.replace(/[^a-z0-9]/g, '');
    return (folded || 'client') + '@exemple.fr';
  }

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function deepClone(x) { return JSON.parse(JSON.stringify(x)); }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pad3(n) { var s = String(n); return s.length >= 3 ? s : ('000' + s).slice(-3); }

  function toMinutes(hhmm) {
    var p = hhmm.split(':');
    return Number(p[0]) * 60 + Number(p[1]);
  }
  function fromMinutes(mins) {
    return pad2(Math.floor(mins / 60)) + ':' + pad2(mins % 60);
  }
  function roundUpHalf(x) { return Math.ceil(x * 2) / 2; }

  // ---------------------------------------------------------------------
  // §9.3 Créneau libre
  // ---------------------------------------------------------------------

  var WORK_RANGES = [[8 * 60, 12 * 60], [13 * 60, 18 * 60]];

  function findSlot(state, today, lines) {
    var AOS = deps();
    var moHours = lines.filter(function (l) { return l.type === 'main_oeuvre'; })
      .reduce(function (s, l) { return s + l.qty; }, 0);
    var duration = Math.max(1, roundUpHalf(moHours));
    var durMin = duration * 60;

    for (var day = 1; day <= 20; day++) {
      var dateStr = AOS.dates.addWorkingDays(today, day);
      var dayInterventions = state.interventions.filter(function (iv) { return iv.date === dateStr; });
      for (var r = 0; r < WORK_RANGES.length; r++) {
        var rangeStart = WORK_RANGES[r][0], rangeEnd = WORK_RANGES[r][1];
        for (var start = rangeStart; start + durMin <= rangeEnd; start += 30) {
          var end = start + durMin;
          var overlaps = dayInterventions.some(function (iv) {
            var ivStart = toMinutes(iv.start);
            var ivEnd = ivStart + iv.durationH * 60;
            return start < ivEnd && end > ivStart;
          });
          if (!overlaps) {
            return { date: dateStr, start: fromMinutes(start), durationH: duration };
          }
        }
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // §9.4 Sélecteurs (Accueil) + §9.5 Relances
  // ---------------------------------------------------------------------

  function inLast30(today, dateStr) {
    var AOS = deps();
    var diff = AOS.dates.diffDays(today, dateStr);
    return diff >= 0 && diff <= 29;
  }

  function selectFactureTTC(state, today) {
    var AOS = deps();
    return state.invoices
      .filter(function (f) { return (f.status === 'envoyee' || f.status === 'payee') && inLast30(today, f.issueDate); })
      .reduce(function (s, f) { return s + AOS.money.computeTotals(f.lines, f.vatRate).totalTTC; }, 0);
  }

  function selectEncaisseTTC(state, today) {
    var total = 0;
    state.invoices.forEach(function (f) {
      f.payments.forEach(function (p) { if (inLast30(today, p.date)) total += p.amount; });
    });
    return total;
  }

  function selectDevisEnAttente(state) {
    var AOS = deps();
    var list = state.quotes.filter(function (q) { return q.status === 'envoye'; });
    var totalHT = list.reduce(function (s, q) { return s + AOS.money.computeTotals(q.lines, q.vatRate).totalHT; }, 0);
    return { count: list.length, totalHT: totalHT, items: list };
  }

  function isLate(today, invoice) {
    return invoice.status === 'envoyee' && invoice.dueDate < today;
  }

  function selectFacturesEnRetard(state, today) {
    var AOS = deps();
    var list = state.invoices.filter(function (f) { return isLate(today, f); });
    var totalTTC = list.reduce(function (s, f) {
      var totals = AOS.money.computeTotals(f.lines, f.vatRate);
      var paid = f.payments.reduce(function (ps, p) { return ps + p.amount; }, 0);
      return s + (totals.totalTTC - paid);
    }, 0);
    return { count: list.length, totalTTC: totalTTC, items: list };
  }

  function selectMargeMoyenne(state) {
    var AOS = deps();
    var accepted = state.quotes.filter(function (q) { return q.status === 'accepte'; });
    var lines = [];
    accepted.forEach(function (q) { lines = lines.concat(q.lines); });
    return AOS.money.computeMarge(lines);
  }

  function selectInterventionsDuJour(state, today) {
    return state.interventions
      .filter(function (iv) { return iv.date === today; })
      .slice()
      .sort(function (a, b) { return toMinutes(a.start) - toMinutes(b.start); });
  }

  function highestDueStep(doneSteps, rules, isDue) {
    var candidates = rules.filter(function (r) { return r.enabled && isDue(r.step) && doneSteps.indexOf(r.step) === -1; });
    if (!candidates.length) return null;
    return candidates.reduce(function (max, r) { return r.step > max.step ? r : max; }).step;
  }

  function selectRelancesDues(state, today) {
    var AOS = deps();
    var devisRules = state.relanceRules.filter(function (r) { return r.kind === 'devis'; });
    var factureRules = state.relanceRules.filter(function (r) { return r.kind === 'facture'; });

    var devis = [];
    state.quotes.forEach(function (q) {
      if (q.status !== 'envoye') return;
      var diff = AOS.dates.diffDays(today, q.sentAt);
      var done = q.relances.map(function (r) { return r.step; });
      var step = highestDueStep(done, devisRules, function (s) { return diff >= s; });
      if (step != null) devis.push({ quote: q, step: step });
    });
    devis.sort(function (a, b) { return a.quote.sentAt < b.quote.sentAt ? -1 : 1; });

    var factures = [];
    state.invoices.forEach(function (f) {
      if (f.status !== 'envoyee') return;
      var diff = AOS.dates.diffDays(today, f.dueDate);
      var done = f.relances.map(function (r) { return r.step; });
      var step = highestDueStep(done, factureRules, function (s) { return diff >= s; });
      if (step != null) factures.push({ invoice: f, step: step });
    });
    factures.sort(function (a, b) { return a.invoice.dueDate < b.invoice.dueDate ? -1 : 1; });

    return { devis: devis, factures: factures };
  }

  function selectSuggestions(state, today) {
    var AOS = deps();
    var suggestions = [];

    var nouvelles = state.demandes.filter(function (d) { return d.status === 'nouvelle'; });
    if (nouvelles.length) {
      nouvelles = nouvelles.slice().sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return (a.heure || '') < (b.heure || '') ? 1 : -1;
      });
      var dm = nouvelles[0];
      var client = findById(state.clients, dm.clientId);
      var civ = client ? (client.civilite + ' ' + client.nom) : '';
      suggestions.push({
        text: 'Nouvelle demande de ' + civ + ' : ' + dm.message,
        label: 'Préparer le devis',
        action: { type: 'navigate', target: '#/devis/nouveau?client=' + dm.clientId + '&demande=' + dm.id },
      });
    }

    var relancesDues = selectRelancesDues(state, today);
    if (relancesDues.devis.length) {
      suggestions.push({
        text: relancesDues.devis.length + ' devis sans réponse depuis 3 jours ou plus',
        label: 'Voir les relances',
        action: { type: 'navigate', target: '#/relances' },
      });
    }

    var late = selectFacturesEnRetard(state, today);
    if (late.items.length) {
      var oldest = late.items.slice().sort(function (a, b) { return a.dueDate < b.dueDate ? -1 : 1; })[0];
      var totals = AOS.money.computeTotals(oldest.lines, oldest.vatRate);
      var paid = oldest.payments.reduce(function (s, p) { return s + p.amount; }, 0);
      var daysLate = AOS.dates.diffDays(today, oldest.dueDate);
      var lateClient = findById(state.clients, oldest.clientId);
      suggestions.push({
        text: 'Facture ' + oldest.number + ' en retard de ' + daysLate + ' jours (' + AOS.money.formatEUR(totals.totalTTC - paid) + ')',
        label: 'Relancer ' + (lateClient ? (lateClient.civilite + ' ' + lateClient.nom) : ''),
        action: { type: 'relance-facture', id: oldest.id },
      });
    }

    return suggestions.slice(0, 3);
  }

  var selectors = {
    factureTTC: selectFactureTTC,
    encaisseTTC: selectEncaisseTTC,
    devisEnAttente: selectDevisEnAttente,
    facturesEnRetard: selectFacturesEnRetard,
    margeMoyenne: selectMargeMoyenne,
    interventionsDuJour: selectInterventionsDuJour,
    relancesDues: selectRelancesDues,
    suggestions: selectSuggestions,
    findSlot: findSlot,
  };

  // ---------------------------------------------------------------------
  // §9 canSend (pure, ne dépend pas de l'instance)
  // ---------------------------------------------------------------------

  function canSend(quote) {
    var reasons = [];
    if (!quote.clientId) reasons.push('Choisir un client');
    if (!quote.lines || quote.lines.length === 0) {
      reasons.push('Ajouter au moins une ligne');
    } else if (quote.lines.some(function (l) { return l.needsInput; })) {
      reasons.push('Compléter les lignes surlignées');
    }
    if (quote.vatRate == null) reasons.push('Choisir le taux de TVA');
    return { ok: reasons.length === 0, reasons: reasons };
  }

  // ---------------------------------------------------------------------
  // Instance de store (état + actions)
  // ---------------------------------------------------------------------

  function createStore() {
    var AOS = deps();
    var state = null;
    var todayStr = null;
    var idSeq = 1000;
    var undoStacks = {};

    function nid(prefix) { idSeq++; return prefix + '_' + idSeq; }

    function persist() {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        }
      } catch (e) { /* état en mémoire seulement */ }
    }

    function loadPersisted() {
      try {
        if (typeof localStorage === 'undefined') return null;
        var raw = localStorage.getItem(STORAGE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }

    function init(opts) {
      opts = opts || {};
      todayStr = opts.today || AOS.dates.today();
      var persisted = opts.reset ? null : loadPersisted();
      if (!persisted || persisted.seedDate !== todayStr) {
        state = AOS.data.buildSeed(todayStr);
      } else {
        state = persisted;
      }
      undoStacks = {};
      persist();
      return state;
    }

    function resetDemo() {
      state = AOS.data.buildSeed(todayStr);
      undoStacks = {};
      persist();
      return state;
    }

    function pushUndo(quoteId) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      if (!undoStacks[quoteId]) undoStacks[quoteId] = [];
      undoStacks[quoteId].push(deepClone(q));
      if (undoStacks[quoteId].length > UNDO_MAX) undoStacks[quoteId].shift();
    }

    function hasUndo(quoteId) {
      return !!(undoStacks[quoteId] && undoStacks[quoteId].length);
    }

    function undo(quoteId) {
      var stack = undoStacks[quoteId];
      if (!stack || !stack.length) return false;
      var prev = stack.pop();
      var idx = -1;
      for (var i = 0; i < state.quotes.length; i++) if (state.quotes[i].id === quoteId) { idx = i; break; }
      if (idx === -1) return false;
      state.quotes[idx] = prev;
      persist();
      return true;
    }

    // --- actions sur les devis ---

    function createQuoteFromDictation(text, opts) {
      opts = opts || {};
      var parsed = AOS.parser.parseDictation(text, state.clients, state.catalogue);
      var clientId = parsed.client.clientId;
      if (!clientId && parsed.client.isNew) {
        var newClient = {
          id: nid('c'), civilite: parsed.client.civilite || 'M.', nom: parsed.client.nom, prenom: '',
          adresse: '', cp: '', ville: '', tel: '', email: deriveEmail(parsed.client.nom),
          source: 'telephone', note: '', isDraft: true,
        };
        state.clients.push(newClient);
        clientId = newClient.id;
      } else if (!clientId && opts.clientId) {
        clientId = opts.clientId;
      }
      var lines = parsed.lines.map(function (l) { return Object.assign({}, l, { id: nid('l') }); });
      var quote = {
        id: nid('q'), number: null, clientId: clientId, demandeId: opts.demandeId || null,
        status: 'brouillon', createdAt: todayStr, sentAt: null, acceptedAt: null, refusedAt: null,
        validityDays: 30, vatRate: null, dictation: text, lines: lines, relances: [], source: 'dictee',
        interventionId: null, invoiceId: null,
      };
      state.quotes.push(quote);
      if (opts.demandeId) {
        var dem = findById(state.demandes, opts.demandeId);
        if (dem) dem.status = 'devis_en_cours';
      }
      persist();
      return quote.id;
    }

    function createEmptyQuote(opts) {
      opts = opts || {};
      var quote = {
        id: nid('q'), number: null, clientId: opts.clientId || null, demandeId: opts.demandeId || null,
        status: 'brouillon', createdAt: todayStr, sentAt: null, acceptedAt: null, refusedAt: null,
        validityDays: 30, vatRate: null, dictation: null, lines: [], relances: [], source: 'manuel',
        interventionId: null, invoiceId: null,
      };
      state.quotes.push(quote);
      if (opts.demandeId) {
        var dem = findById(state.demandes, opts.demandeId);
        if (dem) dem.status = 'devis_en_cours';
      }
      persist();
      return quote.id;
    }

    function updateLine(quoteId, lineId, patch) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      pushUndo(quoteId);
      var line = findById(q.lines, lineId);
      if (!line) return;
      Object.keys(patch).forEach(function (k) { line[k] = patch[k]; });
      line.edited = true;
      if (line.label && String(line.label).trim() !== '' && line.unitPriceHT != null) {
        line.needsInput = false;
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'unitPriceHT')) {
        line.warning = null;
      }
      persist();
    }

    function deleteLine(quoteId, lineId) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      pushUndo(quoteId);
      q.lines = q.lines.filter(function (l) { return l.id !== lineId; });
      persist();
    }

    function addLineFromCatalog(quoteId, catalogId) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      var item = findById(state.catalogue, catalogId);
      if (!item) return;
      pushUndo(quoteId);
      q.lines.push({
        id: nid('l'), type: item.type, catalogId: item.id, label: item.label, qty: 1, unit: item.unit,
        unitPriceHT: item.priceHT, unitCostHT: item.costHT,
        origin: 'manuel', edited: false, sourceText: null, needsInput: false, warning: null,
      });
      persist();
    }

    function setVat(quoteId, rate) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      pushUndo(quoteId);
      q.vatRate = rate;
      persist();
    }

    function setQuoteClient(quoteId, clientId) {
      var q = findById(state.quotes, quoteId);
      if (!q) return;
      pushUndo(quoteId);
      q.clientId = clientId;
      persist();
    }

    function createClient(opts) {
      opts = opts || {};
      var client = {
        id: nid('c'), civilite: opts.civilite || 'M.', nom: opts.nom, prenom: opts.prenom || '',
        adresse: '', cp: '', ville: '', tel: opts.tel || '', email: opts.email || deriveEmail(opts.nom),
        source: 'telephone', note: '', isDraft: false,
      };
      state.clients.push(client);
      persist();
      return client.id;
    }

    function sendQuote(id) {
      var q = findById(state.quotes, id);
      if (!q) return null;
      state.counters.quote++;
      var year = todayStr.slice(0, 4);
      q.number = 'D-' + year + '-' + pad3(state.counters.quote);
      q.status = 'envoye';
      q.sentAt = todayStr;
      var client = findById(state.clients, q.clientId);
      if (client && client.isDraft) client.isDraft = false;
      if (q.demandeId) {
        var dem = findById(state.demandes, q.demandeId);
        if (dem) dem.status = 'devis_envoye';
      }
      persist();
      return q;
    }

    // §3.6 DESIGN.md — annule l'envoi (depuis le toast « Annuler », dans les 5 s)
    function unsendQuote(id) {
      var q = findById(state.quotes, id);
      if (!q || q.status !== 'envoye') return null;
      var year = todayStr.slice(0, 4);
      var isLastNumber = q.number === ('D-' + year + '-' + pad3(state.counters.quote));
      q.status = 'brouillon';
      q.number = null;
      q.sentAt = null;
      if (isLastNumber) state.counters.quote--;
      if (q.demandeId) {
        var dem = findById(state.demandes, q.demandeId);
        if (dem && dem.status === 'devis_envoye') dem.status = 'devis_en_cours';
      }
      persist();
      return q;
    }

    function acceptQuote(id) {
      var q = findById(state.quotes, id);
      if (!q) return null;
      q.status = 'accepte';
      q.acceptedAt = todayStr;
      if (q.demandeId) {
        var dem = findById(state.demandes, q.demandeId);
        if (dem) dem.status = 'gagne';
      }

      var slot = findSlot(state, todayStr, q.lines);
      var label = null;
      for (var i = 0; i < q.lines.length; i++) {
        var l = q.lines[i];
        if (l.type !== 'main_oeuvre' && l.type !== 'deplacement') { label = l.label; break; }
      }
      if (!label) label = 'Intervention';
      var intervention = {
        id: nid('i'), clientId: q.clientId, quoteId: q.id,
        date: slot.date, start: slot.start, durationH: slot.durationH, label: label, origin: 'acceptation',
      };
      state.interventions.push(intervention);
      q.interventionId = intervention.id;

      var invoiceLines = q.lines.map(function (l) { return Object.assign({}, l, { id: nid('l') }); });
      var invoice = {
        id: nid('f'), number: null, quoteId: q.id, clientId: q.clientId, status: 'brouillon',
        issueDate: null, dueDate: null, vatRate: q.vatRate, lines: invoiceLines, payments: [], relances: [],
      };
      state.invoices.push(invoice);
      q.invoiceId = invoice.id;

      persist();
      return { intervention: intervention, invoice: invoice };
    }

    function refuseQuote(id) {
      var q = findById(state.quotes, id);
      if (!q) return null;
      q.status = 'refuse';
      q.refusedAt = todayStr;
      if (q.demandeId) {
        var dem = findById(state.demandes, q.demandeId);
        if (dem) dem.status = 'perdu';
      }
      persist();
      return q;
    }

    // --- actions sur les factures ---

    function sendInvoice(id) {
      var inv = findById(state.invoices, id);
      if (!inv) return null;
      state.counters.invoice++;
      var year = todayStr.slice(0, 4);
      inv.number = 'F-' + year + '-' + pad3(state.counters.invoice);
      inv.issueDate = todayStr;
      inv.dueDate = AOS.dates.addDays(todayStr, 30);
      inv.status = 'envoyee';
      persist();
      return inv;
    }

    // §3.6 DESIGN.md — annule l'envoi (depuis le toast « Annuler », dans les 5 s)
    function unsendInvoice(id) {
      var inv = findById(state.invoices, id);
      if (!inv || inv.status !== 'envoyee') return null;
      var year = todayStr.slice(0, 4);
      var isLastNumber = inv.number === ('F-' + year + '-' + pad3(state.counters.invoice));
      inv.status = 'brouillon';
      inv.number = null;
      inv.issueDate = null;
      inv.dueDate = null;
      if (isLastNumber) state.counters.invoice--;
      persist();
      return inv;
    }

    function addPayment(id, opts) {
      opts = opts || {};
      var inv = findById(state.invoices, id);
      if (!inv) return null;
      inv.payments.push({ date: todayStr, amount: opts.amount, method: opts.method });
      var totals = AOS.money.computeTotals(inv.lines, inv.vatRate);
      var paid = inv.payments.reduce(function (s, p) { return s + p.amount; }, 0);
      if (totals.totalTTC != null && paid >= totals.totalTTC) {
        inv.status = 'payee';
      }
      persist();
      return inv;
    }

    // §3.6 DESIGN.md — annule le dernier paiement (toast « Annuler »)
    function removeLastPayment(id) {
      var inv = findById(state.invoices, id);
      if (!inv || !inv.payments.length) return null;
      inv.payments.pop();
      var totals = AOS.money.computeTotals(inv.lines, inv.vatRate);
      var paid = inv.payments.reduce(function (s, p) { return s + p.amount; }, 0);
      if (inv.status === 'payee' && (totals.totalTTC == null || paid < totals.totalTTC)) {
        inv.status = 'envoyee';
      }
      persist();
      return inv;
    }

    // --- relances et règles ---

    function validateRelance(kind, id, step) {
      var list = kind === 'devis' ? state.quotes : state.invoices;
      var item = findById(list, id);
      if (!item) return null;
      item.relances.push({ step: step, date: todayStr });
      persist();
      return item;
    }

    // §3.6 DESIGN.md — annule la dernière relance validée (toast « Annuler »)
    function removeLastRelance(kind, id) {
      var list = kind === 'devis' ? state.quotes : state.invoices;
      var item = findById(list, id);
      if (!item || !item.relances.length) return null;
      item.relances.pop();
      persist();
      return item;
    }

    function toggleRule(ruleId) {
      var rule = findById(state.relanceRules, ruleId);
      if (!rule) return null;
      rule.enabled = !rule.enabled;
      persist();
      return rule;
    }

    return {
      init: init,
      getState: function () { return state; },
      getToday: function () { return todayStr; },
      resetDemo: resetDemo,

      createQuoteFromDictation: createQuoteFromDictation,
      createEmptyQuote: createEmptyQuote,
      updateLine: updateLine,
      deleteLine: deleteLine,
      addLineFromCatalog: addLineFromCatalog,
      setVat: setVat,
      setQuoteClient: setQuoteClient,
      createClient: createClient,
      undo: undo,
      hasUndo: hasUndo,
      canSend: canSend,
      sendQuote: sendQuote,
      unsendQuote: unsendQuote,
      acceptQuote: acceptQuote,
      refuseQuote: refuseQuote,
      sendInvoice: sendInvoice,
      unsendInvoice: unsendInvoice,
      addPayment: addPayment,
      removeLastPayment: removeLastPayment,
      validateRelance: validateRelance,
      removeLastRelance: removeLastRelance,
      toggleRule: toggleRule,

      selectFactureTTC: function () { return selectFactureTTC(state, todayStr); },
      selectEncaisseTTC: function () { return selectEncaisseTTC(state, todayStr); },
      selectDevisEnAttente: function () { return selectDevisEnAttente(state); },
      selectFacturesEnRetard: function () { return selectFacturesEnRetard(state, todayStr); },
      selectMargeMoyenne: function () { return selectMargeMoyenne(state); },
      selectInterventionsDuJour: function () { return selectInterventionsDuJour(state, todayStr); },
      selectRelancesDues: function () { return selectRelancesDues(state, todayStr); },
      selectSuggestions: function () { return selectSuggestions(state, todayStr); },
      findSlot: function (lines) { return findSlot(state, todayStr, lines); },
    };
  }

  var EXPORTS = {
    createStore: createStore,
    canSend: canSend,
    selectors: selectors,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.store = EXPORTS;
  }
})();
