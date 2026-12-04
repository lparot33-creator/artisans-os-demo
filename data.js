(function () {
  'use strict';

  function deps() {
    if (typeof module !== 'undefined' && module.exports) {
      return { dates: require('./dates.js') };
    }
    return window.AOS;
  }

  var CATALOGUE = [
    { id: 'P01', label: 'Chauffe-eau électrique 200 L', type: 'fourniture', unit: 'u', priceHT: 45000, costHT: 29000, match: [['chauffe-eau', 'chauffe eau', 'ballon', 'cumulus'], ['200']], exclude: ['detartrage', 'groupe de securite'] },
    { id: 'P02', label: 'Chauffe-eau électrique 150 L', type: 'fourniture', unit: 'u', priceHT: 39000, costHT: 25000, match: [['chauffe-eau', 'chauffe eau', 'ballon', 'cumulus'], ['150']], exclude: ['detartrage', 'groupe de securite'] },
    { id: 'P03', label: 'Remplacement mitigeur', type: 'prestation', unit: 'u', priceHT: 11000, costHT: 4500, match: [['mitigeur']], exclude: [] },
    { id: 'P04', label: 'Débouchage canalisation', type: 'prestation', unit: 'u', priceHT: 12000, costHT: 1000, match: [['debouchage', 'deboucher', 'bouche', 'bouchon']], exclude: [] },
    { id: 'P05', label: 'Remplacement WC complet', type: 'prestation', unit: 'u', priceHT: 32000, costHT: 15000, match: [['wc', 'toilettes', 'cuvette']], exclude: [] },
    { id: 'P06', label: 'Recherche de fuite', type: 'prestation', unit: 'u', priceHT: 15000, costHT: 1000, match: [['fuite']], exclude: [] },
    { id: 'P07', label: 'Détartrage chauffe-eau', type: 'prestation', unit: 'u', priceHT: 13000, costHT: 2000, match: [['detartrage', 'detartrer']], exclude: [] },
    { id: 'P08', label: 'Remplacement groupe de sécurité', type: 'prestation', unit: 'u', priceHT: 14000, costHT: 4000, match: [['groupe de securite']], exclude: [] },
    { id: 'P09', label: 'Pose radiateur', type: 'prestation', unit: 'u', priceHT: 28000, costHT: 14000, match: [['radiateur']], exclude: [] },
    { id: 'P10', label: "Remplacement robinet d'arrêt", type: 'prestation', unit: 'u', priceHT: 9000, costHT: 2000, match: [["robinet d'arret", "vanne d'arret"]], exclude: [] },
    { id: 'P11', label: 'Remplacement siphon', type: 'prestation', unit: 'u', priceHT: 6000, costHT: 800, match: [['siphon']], exclude: [] },
    { id: 'E01', label: 'Remplacement tableau électrique', type: 'prestation', unit: 'u', priceHT: 120000, costHT: 65000, match: [['tableau']], exclude: [] },
    { id: 'E02', label: 'Ajout prise électrique', type: 'prestation', unit: 'u', priceHT: 8500, costHT: 1500, match: [['prise', 'prises']], exclude: [] },
    { id: 'E03', label: 'Mise aux normes circuit', type: 'prestation', unit: 'u', priceHT: 35000, costHT: 9000, match: [['normes']], exclude: [] },
    { id: 'E04', label: 'Pose interrupteur va-et-vient', type: 'prestation', unit: 'u', priceHT: 9500, costHT: 2000, match: [['va-et-vient']], exclude: [] },
    { id: 'E05', label: 'Remplacement disjoncteur', type: 'prestation', unit: 'u', priceHT: 7500, costHT: 2500, match: [['disjoncteur']], exclude: [] },
    { id: 'E06', label: 'Pose luminaire', type: 'prestation', unit: 'u', priceHT: 7000, costHT: 1000, match: [['luminaire', 'plafonnier', 'suspension']], exclude: [] },
    { id: 'E07', label: 'Diagnostic électrique', type: 'prestation', unit: 'u', priceHT: 12000, costHT: 2000, match: [['diagnostic']], exclude: [] },
    { id: 'MO1', label: "Main-d'œuvre", type: 'main_oeuvre', unit: 'h', priceHT: 6500, costHT: 3500, match: [], exclude: [] },
    { id: 'DEP1', label: 'Déplacement Paris', type: 'deplacement', unit: 'forfait', priceHT: 4000, costHT: 1500, match: [], exclude: [] },
  ];

  function catalogById(id) {
    for (var i = 0; i < CATALOGUE.length; i++) {
      if (CATALOGUE[i].id === id) return CATALOGUE[i];
    }
    return null;
  }

  function buildSeed(todayStr) {
    var AOS = deps();
    var addDays = AOS.dates.addDays;
    var addWorkingDays = AOS.dates.addWorkingDays;

    function d(n) { return addDays(todayStr, n); }
    function w(n) { return addWorkingDays(todayStr, n); }

    var seq = 0;
    function nid(prefix) { seq++; return prefix + seq; }

    function lineFromCatalog(catalogId, qty) {
      var c = catalogById(catalogId);
      return {
        id: nid('l'), type: c.type, catalogId: c.id, label: c.label, qty: qty, unit: c.unit,
        unitPriceHT: c.priceHT, unitCostHT: c.costHT,
        origin: 'manuel', edited: false, sourceText: null, needsInput: false, warning: null,
      };
    }
    function moLine(hours) { return lineFromCatalog('MO1', hours); }
    function depLine() { return lineFromCatalog('DEP1', 1); }

    var year = todayStr.slice(0, 4);

    var artisan = {
      nom: 'Karim Benali',
      metier: 'plombier-chauffagiste',
      adresse: "18 rue de l'Exemple",
      cp: '75015',
      ville: 'Paris',
      tel: '06 00 00 00 99',
      email: 'karim.benali@exemple.fr',
      siret: '000 000 000 00000 (exemple)',
      conditionsPaiement: "Paiement à 30 jours, pas d'escompte pour paiement anticipé",
    };

    var clients = [
      { id: 'c1', civilite: 'M.', nom: 'Dupont', prenom: 'Jean', adresse: '12 rue Lecourbe', cp: '75015', ville: 'Paris', tel: '06 00 00 00 01', email: 'dupont@exemple.fr', source: 'recommandation', note: 'Client depuis 2024. Chauffe-eau ancien signalé lors du dernier passage.', isDraft: false },
      { id: 'c2', civilite: 'Mme', nom: 'Leroy', prenom: 'Sophie', adresse: '48 rue du Commerce', cp: '75015', ville: 'Paris', tel: '06 00 00 00 02', email: 'leroy@exemple.fr', source: 'telephone', note: '', isDraft: false },
      { id: 'c3', civilite: 'M.', nom: 'Haddad', prenom: 'Ahmed', adresse: '7 avenue Félix-Faure', cp: '75015', ville: 'Paris', tel: '06 00 00 00 03', email: 'haddad@exemple.fr', source: 'site', note: '', isDraft: false },
      { id: 'c4', civilite: 'Mme', nom: 'Martin', prenom: 'Claire', adresse: '23 rue de Vaugirard', cp: '75015', ville: 'Paris', tel: '06 00 00 00 04', email: 'martin@exemple.fr', source: 'sms', note: '', isDraft: false },
      { id: 'c5', civilite: 'M.', nom: 'Moreau', prenom: 'Paul', adresse: '5 rue Cambronne', cp: '75015', ville: 'Paris', tel: '06 00 00 00 05', email: 'moreau@exemple.fr', source: 'recommandation', note: '', isDraft: false },
      { id: 'c6', civilite: 'Mme', nom: 'Garcia', prenom: 'Inès', adresse: '90 rue de la Convention', cp: '75015', ville: 'Paris', tel: '06 00 00 00 06', email: 'garcia@exemple.fr', source: 'site', note: '', isDraft: false },
      { id: 'c7', civilite: 'M.', nom: 'Petit', prenom: 'Thomas', adresse: '14 rue Blomet', cp: '75015', ville: 'Paris', tel: '06 00 00 00 07', email: 'petit@exemple.fr', source: 'telephone', note: '', isDraft: false },
      { id: 'c8', civilite: 'Mme', nom: 'Bernard', prenom: 'Julie', adresse: '31 boulevard de Grenelle', cp: '75015', ville: 'Paris', tel: '06 00 00 00 08', email: 'bernard@exemple.fr', source: 'sms', note: '', isDraft: false },
      { id: 'c9', civilite: 'M.', nom: 'Dubois', prenom: 'Marc', adresse: '2 rue Péclet', cp: '75015', ville: 'Paris', tel: '06 00 00 00 09', email: 'dubois@exemple.fr', source: 'recommandation', note: '', isDraft: false },
      { id: 'c10', civilite: 'Mme', nom: 'Roux', prenom: 'Nadia', adresse: '66 rue Saint-Charles', cp: '75015', ville: 'Paris', tel: '06 00 00 00 10', email: 'roux@exemple.fr', source: 'site', note: '', isDraft: false },
    ];

    function quoteNumber(n) { return 'D-' + year + '-' + String(n).padStart(3, '0'); }
    function invoiceNumber(n) { return 'F-' + year + '-' + String(n).padStart(3, '0'); }

    function baseQuote(opts) {
      return {
        id: nid('q'),
        number: opts.number || null,
        clientId: opts.clientId,
        demandeId: opts.demandeId || null,
        status: opts.status,
        createdAt: opts.createdAt,
        sentAt: opts.sentAt || null,
        acceptedAt: opts.acceptedAt || null,
        refusedAt: opts.refusedAt || null,
        validityDays: 30,
        vatRate: opts.vatRate,
        dictation: null,
        lines: opts.lines,
        relances: opts.relances || [],
        source: 'seed',
        interventionId: opts.interventionId || null,
        invoiceId: opts.invoiceId || null,
      };
    }

    var q1 = baseQuote({ number: quoteNumber(1), clientId: 'c5', status: 'accepte', createdAt: d(-28), sentAt: d(-28), acceptedAt: d(-25), vatRate: 10, lines: [lineFromCatalog('P09', 1), moLine(2), depLine()] });
    var q2 = baseQuote({ number: quoteNumber(2), clientId: 'c7', status: 'accepte', createdAt: d(-26), sentAt: d(-26), acceptedAt: d(-22), vatRate: 10, lines: [lineFromCatalog('E01', 1), moLine(4), depLine()], demandeId: 'dm5' });
    var q3 = baseQuote({ number: quoteNumber(3), clientId: 'c9', status: 'refuse', createdAt: d(-24), sentAt: d(-24), refusedAt: d(-20), vatRate: 10, lines: [lineFromCatalog('P04', 1), depLine()] });
    var q4 = baseQuote({ number: quoteNumber(4), clientId: 'c3', status: 'accepte', createdAt: d(-21), sentAt: d(-21), acceptedAt: d(-18), vatRate: 10, lines: [lineFromCatalog('P05', 1), moLine(2), depLine()] });
    var q5 = baseQuote({ number: quoteNumber(5), clientId: 'c8', status: 'refuse', createdAt: d(-18), sentAt: d(-18), refusedAt: d(-15), vatRate: 10, lines: [lineFromCatalog('E03', 1), moLine(3), depLine()] });
    var q6 = baseQuote({ number: quoteNumber(6), clientId: 'c10', status: 'accepte', createdAt: d(-15), sentAt: d(-15), acceptedAt: d(-13), vatRate: 10, lines: [lineFromCatalog('P06', 1), depLine()] });
    var q7 = baseQuote({ number: quoteNumber(7), clientId: 'c4', status: 'envoye', createdAt: d(-12), sentAt: d(-12), vatRate: 10, lines: [lineFromCatalog('P02', 1), moLine(3), depLine()], relances: [{ step: 3, date: d(-9) }], demandeId: 'dm4' });
    var q8 = baseQuote({ number: quoteNumber(8), clientId: 'c6', status: 'envoye', createdAt: d(-8), sentAt: d(-8), vatRate: 10, lines: [lineFromCatalog('E02', 3), moLine(1), depLine()], demandeId: 'dm3' });
    var q9 = baseQuote({ number: quoteNumber(9), clientId: 'c2', status: 'envoye', createdAt: d(-4), sentAt: d(-4), vatRate: 10, lines: [lineFromCatalog('P08', 1), moLine(1), depLine()] });
    var q10 = baseQuote({ number: quoteNumber(10), clientId: 'c9', status: 'envoye', createdAt: d(-2), sentAt: d(-2), vatRate: 10, lines: [lineFromCatalog('E05', 1), depLine()], demandeId: 'dm2' });
    var q11 = baseQuote({ number: quoteNumber(11), clientId: 'c5', status: 'envoye', createdAt: d(-1), sentAt: d(-1), vatRate: 10, lines: [lineFromCatalog('E06', 2), depLine()] });

    var qDraft1 = baseQuote({ clientId: 'c4', status: 'brouillon', createdAt: d(-3), vatRate: null, lines: [lineFromCatalog('E04', 1), depLine()] });
    var qDraft2 = baseQuote({ clientId: 'c6', status: 'brouillon', createdAt: d(-2), vatRate: null, lines: [lineFromCatalog('P10', 1), depLine()] });
    var qDraft3 = baseQuote({ clientId: 'c7', status: 'brouillon', createdAt: d(-1), vatRate: null, lines: [lineFromCatalog('E07', 1)] });
    var qDraft4 = baseQuote({ clientId: 'c10', status: 'brouillon', createdAt: d(0), vatRate: null, lines: [lineFromCatalog('P11', 1), depLine()] });

    var quotes = [q1, q2, q3, q4, q5, q6, q7, q8, q9, q10, q11, qDraft1, qDraft2, qDraft3, qDraft4];

    function baseInvoice(opts) {
      return {
        id: nid('f'),
        number: opts.number || null,
        quoteId: opts.quoteId || null,
        clientId: opts.clientId,
        status: opts.status,
        issueDate: opts.issueDate || null,
        dueDate: opts.dueDate || null,
        vatRate: opts.vatRate,
        lines: opts.lines,
        payments: opts.payments || [],
        relances: opts.relances || [],
      };
    }

    var f1 = baseInvoice({ number: invoiceNumber(1), clientId: 'c1', status: 'payee', issueDate: d(-45), dueDate: addDays(d(-45), 30), vatRate: 10, lines: [lineFromCatalog('P10', 1), depLine()], payments: [{ date: d(-40), amount: 14300, method: 'virement' }] });
    var f2 = baseInvoice({ number: invoiceNumber(2), quoteId: q1.id, clientId: 'c5', status: 'payee', issueDate: d(-20), dueDate: addDays(d(-20), 30), vatRate: 10, lines: [lineFromCatalog('P09', 1), moLine(2), depLine()], payments: [{ date: d(-12), amount: 49500, method: 'virement' }] });
    var f3 = baseInvoice({ number: invoiceNumber(3), quoteId: q2.id, clientId: 'c7', status: 'envoyee', issueDate: d(-17), dueDate: addDays(d(-17), 30), vatRate: 10, lines: [lineFromCatalog('E01', 1), moLine(4), depLine()] });
    var f4 = baseInvoice({ number: invoiceNumber(4), quoteId: q4.id, clientId: 'c3', status: 'payee', issueDate: d(-14), dueDate: addDays(d(-14), 30), vatRate: 10, lines: [lineFromCatalog('P05', 1), moLine(2), depLine()], payments: [{ date: d(-6), amount: 53900, method: 'cheque' }] });
    var f5 = baseInvoice({ number: invoiceNumber(5), quoteId: q6.id, clientId: 'c10', status: 'envoyee', issueDate: d(-10), dueDate: addDays(d(-10), 30), vatRate: 10, lines: [lineFromCatalog('P06', 1), depLine()] });
    var f6 = baseInvoice({ number: invoiceNumber(6), clientId: 'c8', status: 'envoyee', issueDate: d(-38), dueDate: addDays(d(-38), 30), vatRate: 10, lines: [lineFromCatalog('E05', 1), depLine()] });
    var f7 = baseInvoice({ number: invoiceNumber(7), clientId: 'c2', status: 'payee', issueDate: d(-25), dueDate: addDays(d(-25), 30), vatRate: 10, lines: [lineFromCatalog('P04', 1), depLine()], payments: [{ date: d(-20), amount: 17600, method: 'cb' }] });
    var f8 = baseInvoice({ number: invoiceNumber(8), clientId: 'c3', status: 'payee', issueDate: d(-9), dueDate: addDays(d(-9), 30), vatRate: 10, lines: [lineFromCatalog('E02', 1), depLine()], payments: [{ date: d(-5), amount: 13750, method: 'virement' }] });

    var invoices = [f1, f2, f3, f4, f5, f6, f7, f8];

    q1.invoiceId = f2.id;
    q2.invoiceId = f3.id;
    q4.invoiceId = f4.id;
    q6.invoiceId = f5.id;

    var i1 = { id: nid('i'), clientId: 'c7', quoteId: q2.id, date: todayStr, start: '08:00', durationH: 4, label: 'Remplacement tableau électrique', origin: 'seed' };
    var i2 = { id: nid('i'), clientId: 'c10', quoteId: q6.id, date: todayStr, start: '14:00', durationH: 1.5, label: 'Recherche de fuite', origin: 'seed' };
    var i3 = { id: nid('i'), clientId: 'c8', quoteId: null, date: w(1), start: '09:00', durationH: 2, label: 'Dépannage disjoncteur', origin: 'seed' };
    var i4 = { id: nid('i'), clientId: 'c6', quoteId: null, date: w(1), start: '14:00', durationH: 2, label: 'Visite technique — prises', origin: 'seed' };
    var i5 = { id: nid('i'), clientId: 'c3', quoteId: null, date: w(2), start: '08:00', durationH: 2, label: 'Ajout prise', origin: 'seed' };
    var i6 = { id: nid('i'), clientId: 'c9', quoteId: null, date: w(3), start: '10:00', durationH: 1, label: 'Diagnostic disjoncteur', origin: 'seed' };

    var interventions = [i1, i2, i3, i4, i5, i6];

    q2.interventionId = i1.id;
    q6.interventionId = i2.id;

    var demandes = [
      { id: 'dm1', clientId: 'c1', date: todayStr, heure: '07:42', source: 'telephone', message: "Plus d'eau chaude depuis ce matin. Chauffe-eau de 200 L, environ 15 ans.", status: 'nouvelle', quoteId: null },
      { id: 'dm2', clientId: 'c9', date: d(-3), heure: '', source: 'sms', message: 'Le disjoncteur saute dès que je lance le four.', status: 'devis_envoye', quoteId: q10.id },
      { id: 'dm3', clientId: 'c6', date: d(-9), heure: '', source: 'site', message: 'Ajouter 3 prises dans le salon.', status: 'devis_envoye', quoteId: q8.id },
      { id: 'dm4', clientId: 'c4', date: d(-14), heure: '', source: 'sms', message: 'Chauffe-eau 150 L qui fuit.', status: 'devis_envoye', quoteId: q7.id },
      { id: 'dm5', clientId: 'c7', date: d(-30), heure: '', source: 'recommandation', message: 'Tableau électrique ancien à remplacer.', status: 'gagne', quoteId: q2.id },
    ];

    var relanceRules = [
      { id: 'r1', kind: 'devis', step: 3, label: 'Relance devis à J+3', enabled: true },
      { id: 'r2', kind: 'devis', step: 7, label: 'Relance devis à J+7', enabled: true },
      { id: 'r3', kind: 'facture', step: 0, label: "Relance facture à l'échéance", enabled: true },
      { id: 'r4', kind: 'facture', step: 7, label: 'Relance facture à échéance + 7 j', enabled: true },
    ];

    return {
      version: 1,
      seedDate: todayStr,
      artisan: artisan,
      clients: clients,
      catalogue: CATALOGUE,
      quotes: quotes,
      invoices: invoices,
      interventions: interventions,
      demandes: demandes,
      relanceRules: relanceRules,
      counters: { quote: 11, invoice: 8 },
    };
  }

  var EXPORTS = {
    catalogue: CATALOGUE,
    catalogById: catalogById,
    buildSeed: buildSeed,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.data = EXPORTS;
  }
})();
