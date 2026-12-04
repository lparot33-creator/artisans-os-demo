(function () {
  'use strict';

  function deps() {
    if (typeof module !== 'undefined' && module.exports) {
      return { money: require('./money.js') };
    }
    return window.AOS;
  }

  // ---------------------------------------------------------------------
  // §8.1 Pré-traitement
  // ---------------------------------------------------------------------

  var UNIT_WORDS = {
    zero: 0, 'zéro': 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9,
    dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16,
  };
  var TENS_WORDS = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };

  var NUM_TOKEN_ALT = Object.keys(UNIT_WORDS).concat(Object.keys(TENS_WORDS), ['cent', 'cents', 'mille']).join('|');
  var NUM_RUN_RE = new RegExp('\\b(?:' + NUM_TOKEN_ALT + ')(?:[\\s-]+(?:et[\\s-]+)?(?:' + NUM_TOKEN_ALT + '))*\\b', 'gi');

  function parseWordNumber(words) {
    var total = 0, current = 0, i = 0;
    while (i < words.length) {
      var w = words[i];
      if (w === 'et') { i++; continue; }
      if (w === 'mille') { total += (current || 1) * 1000; current = 0; i++; continue; }
      if (w === 'cent' || w === 'cents') { current = (current || 1) * 100; i++; continue; }
      if (w === 'quatre' && (words[i + 1] === 'vingt' || words[i + 1] === 'vingts')) { current += 80; i += 2; continue; }
      if (TENS_WORDS.hasOwnProperty(w)) { current += TENS_WORDS[w]; i++; continue; }
      if (UNIT_WORDS.hasOwnProperty(w)) { current += UNIT_WORDS[w]; i++; continue; }
      break;
    }
    return total + current;
  }

  function convertNumberWords(text) {
    return text.replace(NUM_RUN_RE, function (match, offset, full) {
      var words = match.toLowerCase().split(/[\s-]+/).filter(function (w) { return w && w !== 'et'; });
      if (words.length === 1 && (words[0] === 'un' || words[0] === 'une')) {
        var after = full.slice(offset + match.length);
        if (!/^\s*(heures?|h)\b/i.test(after)) return match;
      }
      return String(parseWordNumber(words));
    });
  }

  function preprocess(text) {
    var t = text;
    t = t.replace(/[’‘]/g, "'").replace(/œ/g, 'oe').replace(/Œ/g, 'OE');
    t = convertNumberWords(t);
    t = t.replace(/€|euros?/gi, ' eur');
    t = t.replace(/(\d),(\d{1,2})\b/g, '$1.$2');
    t = t.replace(/(\d{1,3})[  ](\d{3})(?=\s*eur)/g, '$1$2');
    t = t.replace(/(\d+)\s*h\s*30\b/gi, '$1.5 heures');
    t = t.replace(/(\d+)\s*(h|heures?)\s+et\s+demie\b/gi, '$1.5 heures');
    t = t.replace(/\bva et vient\b/gi, 'va-et-vient');
    return t;
  }

  // ---------------------------------------------------------------------
  // §8.2 Client
  // ---------------------------------------------------------------------

  function foldKeepLength(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  var CIV_MAP = { monsieur: 'M.', mr: 'M.', m: 'M.', madame: 'Mme', mme: 'Mme', mademoiselle: 'Mme', mlle: 'Mme' };
  var CIV_RE = /\bpour\s+(monsieur|madame|mademoiselle|mme|mlle|mr|m)\.?\s+([a-z][a-z'-]*)/;
  var NAME_ONLY_RE = /\bpour\s+([a-z][a-z'-]*)/;
  var LEADING_CIV_RE = /^.*?pour\s+(?:(?:monsieur|madame|mademoiselle|mme|mlle|mr|m)\.?\s+)?/i;

  function capitalizeFirst(s) {
    var t = s.trim();
    if (!t) return t;
    return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
  }

  function detectClient(text, clients) {
    var folded = foldKeepLength(text);
    var civilite = null, span = null, nameFolded = null;

    var m = CIV_RE.exec(folded);
    if (m) {
      civilite = CIV_MAP[m[1]];
      nameFolded = m[2];
      span = { start: m.index, end: m.index + m[0].length };
    } else {
      var m2 = NAME_ONLY_RE.exec(folded);
      if (m2) {
        var candidate = m2[1];
        var exists = clients.some(function (c) { return foldKeepLength(c.nom) === candidate; });
        if (exists) {
          nameFolded = candidate;
          span = { start: m2.index, end: m2.index + m2[0].length };
        }
      }
    }

    if (!nameFolded) {
      return { client: { clientId: null, civilite: null, nom: null, isNew: false, candidates: [] }, span: null };
    }

    var matches = clients.filter(function (c) { return foldKeepLength(c.nom) === nameFolded; });
    if (matches.length === 1) {
      return { client: { clientId: matches[0].id, civilite: civilite, nom: matches[0].nom, isNew: false, candidates: [] }, span: span };
    }
    if (matches.length > 1) {
      return {
        client: { clientId: null, civilite: civilite, nom: null, isNew: false, candidates: matches.map(function (c) { return c.id; }) },
        span: span,
      };
    }
    var rawSpanText = text.slice(span.start, span.end);
    var nameOriginal = rawSpanText.replace(LEADING_CIV_RE, '');
    return { client: { clientId: null, civilite: civilite, nom: capitalizeFirst(nameOriginal), isNew: true, candidates: [] }, span: span };
  }

  // ---------------------------------------------------------------------
  // §8.3 Corps et découpage
  // ---------------------------------------------------------------------

  var PREFIX_RE = /^(prepare|fais|fait|faire|cree|creer|redige)?\s*(moi\s+)?(un\s+)?(nouveau\s+)?devis\s*(pour)?\s*/i;
  var DELIM_RE = /\s*(?:,|;|:|\n| et | plus )\s*/gi;

  function extractBody(text, clientSpan) {
    var colonIdx = text.indexOf(':');
    if (colonIdx !== -1) return text.slice(colonIdx + 1);
    var working = text;
    if (clientSpan) {
      working = working.slice(0, clientSpan.start) + ' ' + working.slice(clientSpan.end);
    }
    return working.replace(PREFIX_RE, '');
  }

  function splitSegments(body) {
    return body.split(DELIM_RE)
      .map(function (raw) { return raw.trim(); })
      .filter(function (s) { return /[a-zà-ÿ]/i.test(s); })
      .map(function (raw) { return { raw: raw, norm: foldKeepLength(raw) }; });
  }

  // ---------------------------------------------------------------------
  // §8.4 Classement d'un segment
  // ---------------------------------------------------------------------

  function extractPrice(norm) {
    var m = /(\d+(?:\.\d+)?)\s*eur/.exec(norm);
    if (!m) return null;
    return Math.round(parseFloat(m[1]) * 100);
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function wordMatchesAny(norm, words) {
    return words.some(function (w) {
      var re = new RegExp('(^|[^a-z0-9])' + escapeRe(w) + '($|[^a-z0-9])', 'i');
      return re.test(norm);
    });
  }

  function findById(catalogue, id) {
    for (var i = 0; i < catalogue.length; i++) {
      if (catalogue[i].id === id) return catalogue[i];
    }
    return null;
  }

  function matchCatalog(norm, catalogue) {
    var best = null, bestScore = 0;
    for (var i = 0; i < catalogue.length; i++) {
      var item = catalogue[i];
      if (item.type === 'main_oeuvre' || item.type === 'deplacement') continue;
      if (item.exclude && item.exclude.length && wordMatchesAny(norm, item.exclude)) continue;
      if (!item.match || item.match.length === 0) continue;
      var score = 0, ok = true;
      for (var g = 0; g < item.match.length; g++) {
        if (wordMatchesAny(norm, item.match[g])) score++;
        else { ok = false; break; }
      }
      if (ok && score > bestScore) { best = item; bestScore = score; }
    }
    return best;
  }

  var _lineSeq = 0;
  function nextLineId() { _lineSeq++; return 'pl' + _lineSeq; }

  function classifySegment(seg, catalogue) {
    var AOS = deps();
    var formatEUR = AOS.money.formatEUR;
    var norm = seg.norm;
    var priceDicte = extractPrice(norm);

    var hourMatch = /(\d+(?:\.\d+)?)\s*(h|heures?)\b/.exec(norm);
    var hasMOWord = /main d'oeuvre|main-d'oeuvre/.test(norm);
    if (hourMatch || hasMOWord) {
      var mo = findById(catalogue, 'MO1');
      var qty = hourMatch ? parseFloat(hourMatch[1]) : 1;
      var needsInputMO = !hourMatch;
      var priceMO = priceDicte != null ? priceDicte : mo.priceHT;
      return {
        id: nextLineId(), type: 'main_oeuvre', catalogId: 'MO1', label: "Main-d'œuvre",
        qty: qty, unit: mo.unit, unitPriceHT: priceMO, unitCostHT: mo.costHT,
        origin: 'ia', edited: false, sourceText: seg.raw.trim(),
        needsInput: needsInputMO, warning: priceDicte != null ? null : 'Prix catalogue appliqué',
      };
    }

    if (/\bdeplacement\b/.test(norm)) {
      var dep = findById(catalogue, 'DEP1');
      var priceDep = priceDicte != null ? priceDicte : dep.priceHT;
      return {
        id: nextLineId(), type: 'deplacement', catalogId: 'DEP1', label: dep.label,
        qty: 1, unit: dep.unit, unitPriceHT: priceDep, unitCostHT: dep.costHT,
        origin: 'ia', edited: false, sourceText: seg.raw.trim(),
        needsInput: false, warning: priceDicte != null ? null : 'Prix catalogue appliqué',
      };
    }

    var item = matchCatalog(norm, catalogue);
    if (item) {
      var qtyMatch = /^(\d+)\s+(?:x\s+)?/.exec(norm);
      var qtyC = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
      var priceC, warningC;
      if (priceDicte != null) {
        priceC = priceDicte;
        warningC = priceDicte !== item.priceHT
          ? ('Prix catalogue : ' + formatEUR(item.priceHT) + ' — prix dicté retenu')
          : null;
      } else {
        priceC = item.priceHT;
        warningC = 'Prix catalogue appliqué';
      }
      return {
        id: nextLineId(), type: item.type, catalogId: item.id, label: item.label,
        qty: qtyC, unit: item.unit, unitPriceHT: priceC, unitCostHT: item.costHT,
        origin: 'ia', edited: false, sourceText: seg.raw.trim(),
        needsInput: false, warning: warningC,
      };
    }

    if (priceDicte != null) {
      var label = seg.raw
        .replace(/^(\d+)\s+(?:x\s+)?/, '')
        .replace(/(?:à|a|pour|de)?\s*\d+(?:[.,]\d+)?\s*(?:eur|€|euros?)\b\.?/i, '')
        .trim();
      return {
        id: nextLineId(), type: 'fourniture', catalogId: null, label: capitalizeFirst(label),
        qty: 1, unit: 'u', unitPriceHT: priceDicte, unitCostHT: null,
        origin: 'ia', edited: false, sourceText: seg.raw.trim(),
        needsInput: false, warning: "Hors catalogue — coût d'achat inconnu",
      };
    }

    return {
      id: nextLineId(), type: 'prestation', catalogId: null, label: capitalizeFirst(seg.raw),
      qty: 1, unit: 'u', unitPriceHT: null, unitCostHT: null,
      origin: 'ia', edited: false, sourceText: seg.raw.trim(),
      needsInput: true, warning: 'À compléter',
    };
  }

  // ---------------------------------------------------------------------
  // API publique
  // ---------------------------------------------------------------------

  function parseDictation(text, clients, catalogue) {
    var pre = preprocess(text);
    var detected = detectClient(pre, clients);
    var body = extractBody(pre, detected.span);
    var segments = splitSegments(body);
    var lines = segments.map(function (seg) { return classifySegment(seg, catalogue); });
    return { client: detected.client, lines: lines };
  }

  var EXPORTS = {
    parseDictation: parseDictation,
    _internal: { preprocess: preprocess, convertNumberWords: convertNumberWords, detectClient: detectClient, foldKeepLength: foldKeepLength },
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.parser = EXPORTS;
  }
})();
