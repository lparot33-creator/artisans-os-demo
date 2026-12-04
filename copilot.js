(function () {
  'use strict';

  function deps() {
    if (typeof module !== 'undefined' && module.exports) {
      return {
        dates: require('./dates.js'),
        money: require('./money.js'),
        store: require('./store.js'),
      };
    }
    return window.AOS;
  }

  function findById(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function foldKeepLength(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function has(norm, s) { return norm.indexOf(s) !== -1; }

  function civNom(client) { return client ? (client.civilite + ' ' + client.nom) : ''; }

  // §6.8 DESIGN.md — pastilles de questions
  var SUGGESTIONS = [
    'Quels devis relancer ?',
    'Ma marge sur le chantier Dupont',
    'Factures en retard ?',
  ];

  // §6.8 DESIGN.md — synthèse en une phrase + somme totale, suivie de cartes cliquables
  function answerRelances(state, today, AOS) {
    var list = state.quotes
      .filter(function (q) { return q.status === 'envoye' && AOS.dates.diffDays(today, q.sentAt) >= 3; })
      .sort(function (a, b) { return a.sentAt < b.sentAt ? -1 : 1; });

    if (!list.length) return { text: 'Aucun devis à relancer.' };

    var totalTTC = 0;
    var items = list.map(function (q) {
      var client = findById(state.clients, q.clientId);
      var totals = AOS.money.computeTotals(q.lines, q.vatRate);
      totalTTC += totals.totalTTC;
      var jours = AOS.dates.diffDays(today, q.sentAt);
      return {
        label: q.number + ' — ' + civNom(client) + ' — ' + AOS.money.formatEUR(totals.totalTTC) +
          ' TTC — envoyé il y a ' + jours + ' jour' + (jours > 1 ? 's' : ''),
        action: { type: 'relance-devis', id: q.id },
      };
    });
    var text = list.length + ' devis sans réponse depuis 3 jours ou plus · ' + AOS.money.formatEUR(totalTTC) + ' au total';
    return { text: text, items: items, prepareAction: { type: 'prepare-relances' } };
  }

  function answerMarge(norm, state, today, AOS) {
    var client = state.clients.filter(function (c) { return has(norm, foldKeepLength(c.nom)); })[0];

    if (client) {
      var quotes = state.quotes.filter(function (q) { return q.clientId === client.id && q.status !== 'refuse'; });
      if (!quotes.length) {
        return { text: 'Pas encore de devis pour ' + civNom(client) + '.' };
      }
      quotes = quotes.slice().sort(function (a, b) {
        var da = a.sentAt || a.createdAt, db = b.sentAt || b.createdAt;
        return da < db ? 1 : -1;
      });
      var q = quotes[0];
      var m = AOS.money.computeMarge(q.lines);
      // §6.8 DESIGN.md — synthèse courte, puis la carte cliquable du devis
      var text = 'Marge estimée sur ' + (q.number || 'brouillon') + ' : ' +
        AOS.money.formatEUR(m.margeCents) + ' HT · ' + AOS.money.formatTaux1(m.tauxPourMille);
      var items = [{ label: (q.number || 'Brouillon') + ' — ' + civNom(client), action: { type: 'devis', id: q.id } }];
      return { text: text, items: items };
    }

    var accepted = state.quotes.filter(function (q) { return q.status === 'accepte'; });
    var lines = [];
    accepted.forEach(function (q) { lines = lines.concat(q.lines); });
    var mm = AOS.money.computeMarge(lines);
    return { text: 'Marge moyenne sur les devis acceptés : ' + AOS.money.formatTaux1(mm.tauxPourMille) + '.' };
  }

  function answerRetard(state, today, AOS) {
    var list = AOS.store.selectors.facturesEnRetard(state, today).items;
    if (!list.length) return { text: 'Aucune facture en retard.' };

    var items = list.map(function (f) {
      var client = findById(state.clients, f.clientId);
      var totals = AOS.money.computeTotals(f.lines, f.vatRate);
      var paid = f.payments.reduce(function (s, p) { return s + p.amount; }, 0);
      var restant = totals.totalTTC - paid;
      var jours = AOS.dates.diffDays(today, f.dueDate);
      return {
        label: f.number + ' — ' + civNom(client) + ' — ' + AOS.money.formatEUR(restant) +
          ' — ' + jours + ' jour' + (jours > 1 ? 's' : '') + ' de retard',
        action: { type: 'facture', id: f.id },
      };
    });
    return { text: list.length + ' facture(s) en retard : ', items: items };
  }

  function answerCA(state, today, AOS) {
    var facture = AOS.store.selectors.factureTTC(state, today);
    var encaisse = AOS.store.selectors.encaisseTTC(state, today);
    return {
      text: 'Sur les 30 derniers jours : facturé ' + AOS.money.formatEUR(facture) +
        ' TTC, encaissé ' + AOS.money.formatEUR(encaisse) + ' TTC.',
    };
  }

  function answerPlanning(state, today, AOS) {
    var list = AOS.store.selectors.interventionsDuJour(state, today);
    if (!list.length) return { text: "Aucune intervention aujourd'hui." };
    var items = list.map(function (iv) {
      var client = findById(state.clients, iv.clientId);
      return { label: iv.start + ' — ' + civNom(client) + ' — ' + iv.label };
    });
    return { text: list.length + " intervention(s) aujourd'hui : ", items: items };
  }

  function fallback() {
    return {
      text: 'Je n’ai pas cette information dans vos données.',
      items: SUGGESTIONS.map(function (s) { return { label: s, isSuggestion: true }; }),
    };
  }

  function answer(question, state, today) {
    var AOS = deps();
    var norm = foldKeepLength(question || '');

    if (has(norm, 'relanc')) return answerRelances(state, today, AOS);
    if (has(norm, 'marge')) return answerMarge(norm, state, today, AOS);
    if (has(norm, 'retard') || has(norm, 'impaye')) return answerRetard(state, today, AOS);
    if (has(norm, "chiffre d'affaires") || /\bca\b/.test(norm) || has(norm, 'encaiss') || has(norm, 'factur')) {
      return answerCA(state, today, AOS);
    }
    if (has(norm, "aujourd'hui") || has(norm, 'planning') || has(norm, 'agenda')) {
      return answerPlanning(state, today, AOS);
    }
    return fallback();
  }

  var EXPORTS = {
    answer: answer,
    suggestions: SUGGESTIONS,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.copilot = EXPORTS;
  }
})();
