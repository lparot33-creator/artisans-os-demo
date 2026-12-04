(function () {
  'use strict';

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pad4(n) { return (n < 10 ? '000' : n < 100 ? '00' : n < 1000 ? '0' : '') + n; }

  function parseISO(s) {
    var p = s.split('-');
    return { y: Number(p[0]), m: Number(p[1]), d: Number(p[2]) };
  }

  function toEpochDays(s) {
    var p = parseISO(s);
    return Math.round(Date.UTC(p.y, p.m - 1, p.d) / 86400000);
  }

  function fromEpochDays(e) {
    var dt = new Date(e * 86400000);
    return pad4(dt.getUTCFullYear()) + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function addDays(s, n) {
    return fromEpochDays(toEpochDays(s) + n);
  }

  function diffDays(a, b) {
    return toEpochDays(a) - toEpochDays(b);
  }

  function dayOfWeek(s) {
    var p = parseISO(s);
    return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0 = dimanche
  }

  function isWorkingDay(s) {
    var dow = dayOfWeek(s);
    return dow >= 1 && dow <= 5;
  }

  function addWorkingDays(s, n) {
    var cur = s;
    var count = 0;
    while (count < n) {
      cur = addDays(cur, 1);
      if (isWorkingDay(cur)) count++;
    }
    return cur;
  }

  function todayLocalISO() {
    var d = new Date();
    return pad4(d.getFullYear()) + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function today(override) {
    if (override) return override;
    if (typeof location !== 'undefined' && location.search) {
      var params = new URLSearchParams(location.search);
      var t = params.get('today');
      if (t) return t;
    }
    return todayLocalISO();
  }

  var JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  var MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  function formatDisplayDate(s) {
    var p = parseISO(s);
    return pad2(p.d) + '/' + pad2(p.m) + '/' + pad4(p.y);
  }

  function formatShortDate(s) {
    var p = parseISO(s);
    var dow = dayOfWeek(s);
    return JOURS[dow] + ' ' + p.d + ' ' + MOIS[p.m - 1];
  }

  var EXPORTS = {
    today: today,
    addDays: addDays,
    addWorkingDays: addWorkingDays,
    diffDays: diffDays,
    isWorkingDay: isWorkingDay,
    formatDisplayDate: formatDisplayDate,
    formatShortDate: formatShortDate,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EXPORTS;
  } else {
    window.AOS = window.AOS || {};
    window.AOS.dates = EXPORTS;
  }
})();
