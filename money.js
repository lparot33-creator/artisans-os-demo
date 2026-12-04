(function () {
  'use strict';

  function lineTotalHT(qty, unitPriceHT) {
    if (unitPriceHT == null) return null;
    return Math.round(qty * unitPriceHT);
  }

  function totalHT(lines) {
    return lines.reduce(function (sum, l) {
      var t = lineTotalHT(l.qty, l.unitPriceHT);
      return t == null ? sum : sum + t;
    }, 0);
  }

  function computeTva(totalHTCents, rate) {
    if (rate == null) return null;
    if (rate === 5.5) return Math.round((totalHTCents * 55) / 1000);
    return Math.round((totalHTCents * rate) / 100);
  }

  function computeTotals(lines, vatRate) {
    var ht = totalHT(lines);
    var tva = computeTva(ht, vatRate);
    var ttc = tva == null ? null : ht + tva;
    return { totalHT: ht, tva: tva, totalTTC: ttc };
  }

  // marge = Σ qty × (unitPriceHT - unitCostHT) sur les lignes dont prix ET coût sont connus.
  function computeMarge(lines) {
    var margeCents = 0;
    var baseHTCents = 0;
    var hasLinesWithoutCost = false;
    lines.forEach(function (l) {
      if (l.unitPriceHT == null) return;
      if (l.unitCostHT == null) {
        hasLinesWithoutCost = true;
        return;
      }
      var lineHT = Math.round(l.qty * l.unitPriceHT);
      var lineMarge = Math.round(l.qty * (l.unitPriceHT - l.unitCostHT));
      margeCents += lineMarge;
      baseHTCents += lineHT;
    });
    var tauxPourMille = baseHTCents > 0 ? Math.round((margeCents * 1000) / baseHTCents) : null;
    return {
      margeCents: margeCents,
      baseHTCents: baseHTCents,
      tauxPourMille: tauxPourMille,
      hasLinesWithoutCost: hasLinesWithoutCost,
    };
  }

  // tauxPourMille (entier, ex. 401 pour 40,1 %) -> "40,1 %"
  function formatTaux1(tauxPourMille) {
    if (tauxPourMille == null) return '—';
    var sign = tauxPourMille < 0 ? '-' : '';
    var abs = Math.abs(tauxPourMille);
    var intPart = Math.floor(abs / 10);
    var decPart = abs % 10;
    return sign + intPart + ',' + decPart + ' %';
  }

  var EUR_FORMATTER = typeof Intl !== 'undefined'
    ? new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
    : null;

  function formatEUR(cents) {
    if (cents == null) return '—';
    var euros = cents / 100;
    if (EUR_FORMATTER) {
      return EUR_FORMATTER.format(euros).replace(/ /g, ' ').replace(/ /g, ' ');
    }
    var fixed = euros.toFixed(2).replace('.', ',');
    return fixed + ' €';
  }

  var EXPORTS = {
    lineTotalHT: lineTotalHT,
    totalHT: totalHT,
    computeTva: computeTva,
    computeTotals: computeTotals,
    computeMarge: computeMarge,
    formatTaux1: formatTaux1,
    formatEUR: formatEUR,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.money = EXPORTS;
  }
})();
