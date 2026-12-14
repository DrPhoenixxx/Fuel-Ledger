/* ============================================================================
 * Fuel Ledger — Deterministic Financial & Calendar Engine (ledger-engine.js) v3
 * Pump 1: P1, P4 (MS) | D2, D3 (HSD)
 * Pump 2: A1, B1 (MS) | A2, B2 (HSD)
 * Pure integer-scaled fixed-point arithmetic (1/100th units) | Zero float drift
 * ========================================================================== */
(function (global) {
  'use strict';

  const NOZZLES = Object.freeze([
    Object.freeze({ id: 'P1', pump: 1, fuel: 'MS',  label: 'P1', fuelName: 'Petrol (MS)' }),
    Object.freeze({ id: 'P4', pump: 1, fuel: 'MS',  label: 'P4', fuelName: 'Petrol (MS)' }),
    Object.freeze({ id: 'D2', pump: 1, fuel: 'HSD', label: 'D2', fuelName: 'Diesel (HSD)' }),
    Object.freeze({ id: 'D3', pump: 1, fuel: 'HSD', label: 'D3', fuelName: 'Diesel (HSD)' }),
    Object.freeze({ id: 'A1', pump: 2, fuel: 'MS',  label: 'A1', fuelName: 'Petrol (MS)' }),
    Object.freeze({ id: 'B1', pump: 2, fuel: 'MS',  label: 'B1', fuelName: 'Petrol (MS)' }),
    Object.freeze({ id: 'A2', pump: 2, fuel: 'HSD', label: 'A2', fuelName: 'Diesel (HSD)' }),
    Object.freeze({ id: 'B2', pump: 2, fuel: 'HSD', label: 'B2', fuelName: 'Diesel (HSD)' })
  ]);

  const NOZZLE_IDS = Object.freeze(NOZZLES.map(function (n) { return n.id; }));

  const LEGACY_V1_TO_V2_SLOTS = Object.freeze([
    { oldId: 'P1', newId: 'P1' },
    { oldId: 'P2', newId: 'P4' },
    { oldId: 'D1', newId: 'D2' },
    { oldId: 'D2', newId: 'D3' },
    { oldId: 'A1', newId: 'A1' },
    { oldId: 'A2', newId: 'B1' },
    { oldId: 'B1', newId: 'A2' },
    { oldId: 'B2', newId: 'B2' }
  ]);

  const SHEET_TAB_NAME = 'Daily_Ledger';

  const SHEET_HEADERS = Object.freeze([
    'Date', 'MS_Price', 'HSD_Price',
    'P1_Open', 'P1_Close', 'P1_Vol', 'P1_Amt',
    'P4_Open', 'P4_Close', 'P4_Vol', 'P4_Amt',
    'D2_Open', 'D2_Close', 'D2_Vol', 'D2_Amt',
    'D3_Open', 'D3_Close', 'D3_Vol', 'D3_Amt',
    'A1_Open', 'A1_Close', 'A1_Vol', 'A1_Amt',
    'B1_Open', 'B1_Close', 'B1_Vol', 'B1_Amt',
    'A2_Open', 'A2_Close', 'A2_Vol', 'A2_Amt',
    'B2_Open', 'B2_Close', 'B2_Vol', 'B2_Amt',
    'Total_MS_Vol', 'Total_MS_Amt', 'Total_HSD_Vol', 'Total_HSD_Amt', 'Grand_Total_Amt'
  ]);

  const MONTH_NAMES = Object.freeze([
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ]);

  const MONTH_SHORT = Object.freeze([
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ]);

  const WEEKDAY_SHORT = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

  /* --------------------------------------------------------------------------
   * 1. EXACT FIXED-PRECISION INTEGER ARITHMETIC (2 DECIMAL PLACES)
   * ------------------------------------------------------------------------ */

  function round2(value) {
    var num = Number(value);
    if (!Number.isFinite(num)) return 0;
    var sign = num < 0 ? -1 : 1;
    // Scale via exponential string shift to prevent binary float half-up drift (e.g. 1.005)
    var scaled = Math.round(Number(Math.abs(num) + 'e2'));
    if (!Number.isFinite(scaled)) {
      scaled = Math.round((Math.abs(num) + Number.EPSILON) * 100);
    }
    return (sign * scaled) / 100;
  }

  function toUnits(value) {
    var num = Number(value);
    if (!Number.isFinite(num)) return 0;
    var sign = num < 0 ? -1 : 1;
    var scaled = Math.round(Number(Math.abs(num) + 'e2'));
    if (!Number.isFinite(scaled)) {
      scaled = Math.round((Math.abs(num) + Number.EPSILON) * 100);
    }
    return sign * scaled;
  }

  function add2(a, b) {
    return (toUnits(a) + toUnits(b)) / 100;
  }

  function sub2(a, b) {
    return (toUnits(a) - toUnits(b)) / 100;
  }

  function mul2(a, b) {
    // Pure integer multiplication in 10^-4 units with exact half-up rounding to 10^-2 (paisa)
    var uA = toUnits(a);
    var uB = toUnits(b);
    var productTenThousandths = uA * uB;
    var sign = productTenThousandths < 0 ? -1 : 1;
    var roundedUnits = Math.floor((Math.abs(productTenThousandths) + 50) / 100);
    return (sign * roundedUnits) / 100;
  }

  function sum2(values) {
    var totalUnits = 0;
    for (var i = 0; i < values.length; i++) {
      totalUnits += toUnits(values[i]);
    }
    return totalUnits / 100;
  }

  function parseStrictNumber(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? round2(raw) : null;
    }
    var trimmed = String(raw).trim().replace(/,/g, '');
    if (trimmed === '') return null;
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
    var parsed = Number(trimmed);
    return Number.isFinite(parsed) ? round2(parsed) : null;
  }

  var inrFormatter = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  function formatINR(amount) {
    var safe = round2(amount);
    return (safe < 0 ? '-₹' : '₹') + inrFormatter.format(Math.abs(safe));
  }

  function formatLitres(volume) {
    return inrFormatter.format(round2(volume));
  }

  function formatReading(reading) {
    var num = parseStrictNumber(reading);
    if (num === null) return '';
    return num.toFixed(2);
  }

  /* --------------------------------------------------------------------------
   * 2. TIMEZONE-SAFE CALENDAR ARITHMETIC (PURE YYYY-MM-DD)
   * ------------------------------------------------------------------------ */

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function daysInMonth(year, month) {
    var table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return table[month - 1];
  }

  function parseDateParts(dateStr) {
    if (typeof dateStr !== 'string') return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    var year = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var day = parseInt(match[3], 10);
    if (year < 2000 || year > 2199 || month < 1 || month > 12) return null;
    if (day < 1 || day > daysInMonth(year, month)) return null;
    return { year: year, month: month, day: day };
  }

  function buildDateStr(year, month, day) {
    return String(year).padStart(4, '0') + '-' + pad2(month) + '-' + pad2(day);
  }

  function addDays(dateStr, deltaDays) {
    var parts = parseDateParts(dateStr);
    if (!parts) {
      throw new Error('Invalid date string: ' + dateStr);
    }
    var y = parts.year;
    var m = parts.month;
    var d = parts.day;
    var steps = Math.trunc(deltaDays);

    while (steps > 0) {
      var dim = daysInMonth(y, m);
      if (d + steps <= dim) {
        d += steps;
        steps = 0;
      } else {
        steps -= (dim - d + 1);
        d = 1;
        m += 1;
        if (m > 12) {
          m = 1;
          y += 1;
        }
      }
    }

    while (steps < 0) {
      if (d + steps >= 1) {
        d += steps;
        steps = 0;
      } else {
        steps += d;
        m -= 1;
        if (m < 1) {
          m = 12;
          y -= 1;
        }
        d = daysInMonth(y, m);
      }
    }

    return buildDateStr(y, m, d);
  }

  function nextDate(dateStr) {
    return addDays(dateStr, 1);
  }

  function getTodayLocalYMD() {
    var now = new Date();
    return buildDateStr(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }

  function getWeekdayIndex(year, month, day) {
    return new Date(year, month - 1, day).getDay();
  }

  function formatDisplayDate(dateStr) {
    var p = parseDateParts(dateStr);
    if (!p) return dateStr || 'Select Date';
    var wd = WEEKDAY_SHORT[getWeekdayIndex(p.year, p.month, p.day)];
    return pad2(p.day) + ' ' + MONTH_SHORT[p.month - 1] + ' ' + p.year + ' (' + wd + ')';
  }

  /* --------------------------------------------------------------------------
   * 3. CORE LEDGER CALCULATION & STRICT CROSS-FOOTING ENGINE
   * ------------------------------------------------------------------------ */

  function normalizeStoredRecord(rawRec) {
    if (!rawRec || !rawRec.date || !rawRec.nozzles) return null;
    if (!parseDateParts(rawRec.date)) return null;

    var hasV2Keys = Boolean(rawRec.nozzles.P4 && rawRec.nozzles.D3);
    var mappedNozzles = {};

    if (hasV2Keys) {
      for (var i = 0; i < NOZZLES.length; i++) {
        var id = NOZZLES[i].id;
        var src = rawRec.nozzles[id];
        if (!src) return null;
        mappedNozzles[id] = { open: src.open, close: src.close };
      }
    } else {
      for (var j = 0; j < LEGACY_V1_TO_V2_SLOTS.length; j++) {
        var pair = LEGACY_V1_TO_V2_SLOTS[j];
        var legacySrc = rawRec.nozzles[pair.oldId];
        if (!legacySrc) return null;
        mappedNozzles[pair.newId] = { open: legacySrc.open, close: legacySrc.close };
      }
    }

    return computeRecord({
      date: rawRec.date,
      msPrice: rawRec.msPrice,
      hsdPrice: rawRec.hsdPrice,
      nozzles: mappedNozzles
    });
  }

  function computeRecord(input) {
    var msPrice = round2(input.msPrice);
    var hsdPrice = round2(input.hsdPrice);
    var nozzlesOut = {};

    for (var i = 0; i < NOZZLES.length; i++) {
      var def = NOZZLES[i];
      var raw = (input.nozzles && input.nozzles[def.id]) ? input.nozzles[def.id] : {};
      var open = round2(raw.open);
      var close = round2(raw.close);
      var vol = sub2(close, open);
      var unitPrice = def.fuel === 'MS' ? msPrice : hsdPrice;
      var amt = mul2(vol, unitPrice);

      nozzlesOut[def.id] = {
        open: open,
        close: close,
        vol: vol,
        amt: amt
      };
    }

    // 4 Fuel-Pair Subtotals (strictly reconciled from individual nozzle results)
    var p1MsVol  = add2(nozzlesOut.P1.vol, nozzlesOut.P4.vol);
    var p1MsAmt  = add2(nozzlesOut.P1.amt, nozzlesOut.P4.amt);
    var p1HsdVol = add2(nozzlesOut.D2.vol, nozzlesOut.D3.vol);
    var p1HsdAmt = add2(nozzlesOut.D2.amt, nozzlesOut.D3.amt);

    var p2MsVol  = add2(nozzlesOut.A1.vol, nozzlesOut.B1.vol);
    var p2MsAmt  = add2(nozzlesOut.A1.amt, nozzlesOut.B1.amt);
    var p2HsdVol = add2(nozzlesOut.A2.vol, nozzlesOut.B2.vol);
    var p2HsdAmt = add2(nozzlesOut.A2.amt, nozzlesOut.B2.amt);

    // Pump Totals (Pump 1 = P1+P4+D2+D3 | Pump 2 = A1+B1+A2+B2)
    var pump1Vol = add2(p1MsVol, p1HsdVol);
    var pump1Amt = add2(p1MsAmt, p1HsdAmt);
    var pump2Vol = add2(p2MsVol, p2HsdVol);
    var pump2Amt = add2(p2MsAmt, p2HsdAmt);

    // Daily Fuel Totals (MS = P1+P4+A1+B1 | HSD = D2+D3+A2+B2)
    var totalMsVol  = add2(p1MsVol, p2MsVol);
    var totalMsAmt  = add2(p1MsAmt, p2MsAmt);
    var totalHsdVol = add2(p1HsdVol, p2HsdVol);
    var totalHsdAmt = add2(p1HsdAmt, p2HsdAmt);

    // Grand Totals (Identical both horizontally MS+HSD and vertically Pump1+Pump2)
    var totalFuelVol  = add2(totalMsVol, totalHsdVol);
    var grandTotalAmt = add2(totalMsAmt, totalHsdAmt);

    return {
      date: input.date,
      msPrice: msPrice,
      hsdPrice: hsdPrice,
      nozzles: nozzlesOut,
      totals: {
        p1MsVol: p1MsVol,
        p1MsAmt: p1MsAmt,
        p1HsdVol: p1HsdVol,
        p1HsdAmt: p1HsdAmt,
        p2MsVol: p2MsVol,
        p2MsAmt: p2MsAmt,
        p2HsdVol: p2HsdVol,
        p2HsdAmt: p2HsdAmt,
        pump1Vol: pump1Vol,
        pump1Amt: pump1Amt,
        pump2Vol: pump2Vol,
        pump2Amt: pump2Amt,
        msVol: totalMsVol,
        msAmt: totalMsAmt,
        hsdVol: totalHsdVol,
        hsdAmt: totalHsdAmt,
        totalFuelVol: totalFuelVol,
        grandTotalAmt: grandTotalAmt
      }
    };
  }

  function validateEntryDraft(draft) {
    var errors = [];
    var fieldErrors = {};

    if (!parseDateParts(draft.date)) {
      errors.push('Please select a valid date.');
      fieldErrors.date = 'Invalid date';
    }

    var msPrice = parseStrictNumber(draft.msPrice);
    if (msPrice === null || msPrice <= 0) {
      errors.push('Petrol (MS) price must be greater than ₹0.00.');
      fieldErrors.msPrice = 'Required (> 0)';
    }

    var hsdPrice = parseStrictNumber(draft.hsdPrice);
    if (hsdPrice === null || hsdPrice <= 0) {
      errors.push('Diesel (HSD) price must be greater than ₹0.00.');
      fieldErrors.hsdPrice = 'Required (> 0)';
    }

    var parsedNozzles = {};

    for (var i = 0; i < NOZZLES.length; i++) {
      var id = NOZZLES[i].id;
      var raw = (draft.nozzles && draft.nozzles[id]) ? draft.nozzles[id] : {};
      var open = parseStrictNumber(raw.open);
      var close = parseStrictNumber(raw.close);

      if (open === null || open < 0) {
        errors.push('Nozzle ' + id + ': Opening reading is missing or negative.');
        fieldErrors[id + '_open'] = 'Invalid opening';
      }

      if (close === null || close < 0) {
        errors.push('Nozzle ' + id + ': Closing reading is required.');
        fieldErrors[id + '_close'] = 'Required';
      }

      if (open !== null && close !== null && toUnits(close) < toUnits(open)) {
        errors.push(
          'Nozzle ' + id + ': Closing reading (' + close.toFixed(2) +
          ') cannot be less than Opening reading (' + open.toFixed(2) + ').'
        );
        fieldErrors[id + '_close'] = 'Must be >= Opening';
      }

      parsedNozzles[id] = {
        open: open === null ? 0 : open,
        close: close === null ? 0 : close
      };
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors, fieldErrors: fieldErrors, record: null };
    }

    var record = computeRecord({
      date: draft.date,
      msPrice: msPrice,
      hsdPrice: hsdPrice,
      nozzles: parsedNozzles
    });

    return { ok: true, errors: [], fieldErrors: {}, record: record };
  }

  function createNextDayDraft(records) {
    if (!records || records.length === 0) {
      var emptyNozzles = {};
      for (var i = 0; i < NOZZLES.length; i++) {
        emptyNozzles[NOZZLES[i].id] = { open: '', close: '' };
      }
      return {
        isFirstDay: true,
        date: getTodayLocalYMD(),
        msPrice: '',
        hsdPrice: '',
        nozzles: emptyNozzles
      };
    }

    var sorted = sortRecordsByDate(records);
    var last = sorted[sorted.length - 1];
    var carriedNozzles = {};
    for (var j = 0; j < NOZZLES.length; j++) {
      var id = NOZZLES[j].id;
      carriedNozzles[id] = {
        open: formatReading(last.nozzles[id].close),
        close: ''
      };
    }

    return {
      isFirstDay: false,
      date: nextDate(last.date),
      msPrice: formatReading(last.msPrice),
      hsdPrice: formatReading(last.hsdPrice),
      nozzles: carriedNozzles
    };
  }

  function cloneRecord(rec) {
    var nozzlesCopy = {};
    for (var i = 0; i < NOZZLES.length; i++) {
      var id = NOZZLES[i].id;
      nozzlesCopy[id] = {
        open: rec.nozzles[id].open,
        close: rec.nozzles[id].close,
        vol: rec.nozzles[id].vol,
        amt: rec.nozzles[id].amt
      };
    }
    return {
      date: rec.date,
      msPrice: rec.msPrice,
      hsdPrice: rec.hsdPrice,
      nozzles: nozzlesCopy,
      totals: Object.assign({}, rec.totals)
    };
  }

  function sortRecordsByDate(records) {
    return records.slice().sort(function (a, b) {
      if (a.date < b.date) return -1;
      if (a.date > b.date) return 1;
      return 0;
    });
  }

  function applyCascadingEdit(existingRecords, editedDraft, options) {
    var opts = options || {};
    var priceCarryMode = opts.priceCarryMode === 'carry_forward' ? 'carry_forward' : 'single';
    var sorted = sortRecordsByDate(existingRecords);
    var targetIndex = -1;

    for (var i = 0; i < sorted.length; i++) {
      if (sorted[i].date === editedDraft.date) {
        targetIndex = i;
        break;
      }
    }

    if (targetIndex === -1) {
      return {
        ok: false,
        errors: ['Record for ' + editedDraft.date + ' was not found.'],
        conflicts: [],
        records: null,
        modifiedIndices: []
      };
    }

    var lockedDraft = {
      date: editedDraft.date,
      msPrice: editedDraft.msPrice,
      hsdPrice: editedDraft.hsdPrice,
      nozzles: {}
    };

    for (var n = 0; n < NOZZLES.length; n++) {
      var nid = NOZZLES[n].id;
      var openVal = targetIndex === 0
        ? editedDraft.nozzles[nid].open
        : sorted[targetIndex - 1].nozzles[nid].close;
      lockedDraft.nozzles[nid] = {
        open: openVal,
        close: editedDraft.nozzles[nid].close
      };
    }

    var baseValidation = validateEntryDraft(lockedDraft);
    if (!baseValidation.ok) {
      return {
        ok: false,
        errors: baseValidation.errors,
        fieldErrors: baseValidation.fieldErrors,
        conflicts: [],
        records: null,
        modifiedIndices: []
      };
    }

    var originalTarget = sorted[targetIndex];
    var oldMsPrice = originalTarget.msPrice;
    var oldHsdPrice = originalTarget.hsdPrice;
    var newMsPrice = baseValidation.record.msPrice;
    var newHsdPrice = baseValidation.record.hsdPrice;
    var carryMs = priceCarryMode === 'carry_forward' && toUnits(oldMsPrice) !== toUnits(newMsPrice);
    var carryHsd = priceCarryMode === 'carry_forward' && toUnits(oldHsdPrice) !== toUnits(newHsdPrice);

    var updated = sorted.map(cloneRecord);
    updated[targetIndex] = baseValidation.record;

    var modifiedIndices = [targetIndex];
    var conflicts = [];

    for (var idx = targetIndex + 1; idx < updated.length; idx++) {
      var prev = updated[idx - 1];
      var curr = updated[idx];

      var nextMsPrice = curr.msPrice;
      var nextHsdPrice = curr.hsdPrice;

      if (carryMs) {
        if (toUnits(curr.msPrice) === toUnits(oldMsPrice)) {
          nextMsPrice = newMsPrice;
        } else {
          carryMs = false;
        }
      }

      if (carryHsd) {
        if (toUnits(curr.hsdPrice) === toUnits(oldHsdPrice)) {
          nextHsdPrice = newHsdPrice;
        } else {
          carryHsd = false;
        }
      }

      var nextNozzles = {};
      for (var k = 0; k < NOZZLES.length; k++) {
        var id = NOZZLES[k].id;
        var cascadedOpen = prev.nozzles[id].close;
        var existingClose = curr.nozzles[id].close;

        if (toUnits(existingClose) < toUnits(cascadedOpen)) {
          conflicts.push({
            date: curr.date,
            nozzle: id,
            newOpening: cascadedOpen,
            existingClosing: existingClose,
            message:
              'Conflict on ' + formatDisplayDate(curr.date) + ' — Nozzle ' + id +
              ': existing Closing (' + existingClose.toFixed(2) +
              ') would become less than new Opening (' + cascadedOpen.toFixed(2) + ').'
          });
        }

        nextNozzles[id] = {
          open: cascadedOpen,
          close: existingClose
        };
      }

      updated[idx] = computeRecord({
        date: curr.date,
        msPrice: nextMsPrice,
        hsdPrice: nextHsdPrice,
        nozzles: nextNozzles
      });

      modifiedIndices.push(idx);
    }

    if (conflicts.length > 0) {
      return {
        ok: false,
        errors: conflicts.map(function (c) { return c.message; }),
        conflicts: conflicts,
        records: null,
        modifiedIndices: []
      };
    }

    return {
      ok: true,
      errors: [],
      conflicts: [],
      records: updated,
      modifiedIndices: modifiedIndices
    };
  }

  function recordToRow(rec) {
    var row = [rec.date, rec.msPrice, rec.hsdPrice];
    for (var i = 0; i < NOZZLES.length; i++) {
      var n = rec.nozzles[NOZZLES[i].id];
      row.push(n.open, n.close, n.vol, n.amt);
    }
    row.push(
      rec.totals.msVol,
      rec.totals.msAmt,
      rec.totals.hsdVol,
      rec.totals.hsdAmt,
      rec.totals.grandTotalAmt
    );
    return row;
  }

  function rowToRecord(row) {
    if (!Array.isArray(row) || row.length < 35) return null;
    var rawDate = String(row[0] || '').trim();
    if (!parseDateParts(rawDate)) return null;

    var msPrice = parseStrictNumber(row[1]);
    var hsdPrice = parseStrictNumber(row[2]);
    if (msPrice === null || hsdPrice === null) return null;

    var nozzles = {};
    for (var i = 0; i < NOZZLES.length; i++) {
      var baseCol = 3 + (i * 4);
      var open = parseStrictNumber(row[baseCol]);
      var close = parseStrictNumber(row[baseCol + 1]);
      if (open === null || close === null) return null;
      nozzles[NOZZLES[i].id] = { open: open, close: close };
    }

    return computeRecord({
      date: rawDate,
      msPrice: msPrice,
      hsdPrice: hsdPrice,
      nozzles: nozzles
    });
  }

  function getAvailableYears(records) {
    var yearSet = {};
    for (var i = 0; i < records.length; i++) {
      var p = parseDateParts(records[i].date);
      if (p) yearSet[p.year] = true;
    }
    return Object.keys(yearSet)
      .map(function (y) { return parseInt(y, 10); })
      .sort(function (a, b) { return b - a; });
  }

  function buildMonthlySummary(records, targetYear) {
    var buckets = {};

    for (var i = 0; i < records.length; i++) {
      var rec = records[i];
      var p = parseDateParts(rec.date);
      if (!p || p.year !== targetYear) continue;

      if (!buckets[p.month]) {
        buckets[p.month] = {
          year: targetYear,
          month: p.month,
          monthName: MONTH_NAMES[p.month - 1],
          monthShort: MONTH_SHORT[p.month - 1],
          daysCount: 0,
          msVols: [],
          msAmts: [],
          hsdVols: [],
          hsdAmts: [],
          grandAmts: []
        };
      }

      var b = buckets[p.month];
      b.daysCount += 1;
      b.msVols.push(rec.totals.msVol);
      b.msAmts.push(rec.totals.msAmt);
      b.hsdVols.push(rec.totals.hsdVol);
      b.hsdAmts.push(rec.totals.hsdAmt);
      b.grandAmts.push(rec.totals.grandTotalAmt);
    }

    var months = [];
    for (var m = 1; m <= 12; m++) {
      if (!buckets[m]) continue;
      var item = buckets[m];
      var msVol = sum2(item.msVols);
      var msAmt = sum2(item.msAmts);
      var hsdVol = sum2(item.hsdVols);
      var hsdAmt = sum2(item.hsdAmts);
      var totalFuelVol = add2(msVol, hsdVol);
      var grandTotalAmt = add2(msAmt, hsdAmt);

      months.push({
        year: item.year,
        month: item.month,
        monthName: item.monthName,
        monthShort: item.monthShort,
        daysCount: item.daysCount,
        msVol: msVol,
        msAmt: msAmt,
        hsdVol: hsdVol,
        hsdAmt: hsdAmt,
        totalFuelVol: totalFuelVol,
        grandTotalAmt: grandTotalAmt
      });
    }

    return months;
  }

  function buildAnnualSummary(records) {
    var years = getAvailableYears(records).sort(function (a, b) { return b - a; });
    var annualList = [];

    var overallMsVols = [];
    var overallMsAmts = [];
    var overallHsdVols = [];
    var overallHsdAmts = [];
    var overallDays = 0;

    for (var i = 0; i < years.length; i++) {
      var year = years[i];
      var months = buildMonthlySummary(records, year);

      var yMsVol = sum2(months.map(function (m) { return m.msVol; }));
      var yMsAmt = sum2(months.map(function (m) { return m.msAmt; }));
      var yHsdVol = sum2(months.map(function (m) { return m.hsdVol; }));
      var yHsdAmt = sum2(months.map(function (m) { return m.hsdAmt; }));
      var yFuelVol = add2(yMsVol, yHsdVol);
      var yGrandAmt = add2(yMsAmt, yHsdAmt);
      var yDays = months.reduce(function (acc, m) { return acc + m.daysCount; }, 0);

      annualList.push({
        year: year,
        daysCount: yDays,
        msVol: yMsVol,
        msAmt: yMsAmt,
        hsdVol: yHsdVol,
        hsdAmt: yHsdAmt,
        totalFuelVol: yFuelVol,
        grandTotalAmt: yGrandAmt
      });

      overallMsVols.push(yMsVol);
      overallMsAmts.push(yMsAmt);
      overallHsdVols.push(yHsdVol);
      overallHsdAmts.push(yHsdAmt);
      overallDays += yDays;
    }

    var overallMsVol = sum2(overallMsVols);
    var overallMsAmt = sum2(overallMsAmts);
    var overallHsdVol = sum2(overallHsdVols);
    var overallHsdAmt = sum2(overallHsdAmts);

    return {
      years: annualList,
      overall: {
        daysCount: overallDays,
        msVol: overallMsVol,
        msAmt: overallMsAmt,
        hsdVol: overallHsdVol,
        hsdAmt: overallHsdAmt,
        totalFuelVol: add2(overallMsVol, overallHsdVol),
        grandTotalAmt: add2(overallMsAmt, overallHsdAmt)
      }
    };
  }

  global.LedgerEngine = Object.freeze({
    NOZZLES: NOZZLES,
    NOZZLE_IDS: NOZZLE_IDS,
    SHEET_TAB_NAME: SHEET_TAB_NAME,
    SHEET_HEADERS: SHEET_HEADERS,
    MONTH_NAMES: MONTH_NAMES,
    MONTH_SHORT: MONTH_SHORT,
    WEEKDAY_SHORT: WEEKDAY_SHORT,
    round2: round2,
    add2: add2,
    sub2: sub2,
    mul2: mul2,
    sum2: sum2,
    parseStrictNumber: parseStrictNumber,
    formatINR: formatINR,
    formatLitres: formatLitres,
    formatReading: formatReading,
    isLeapYear: isLeapYear,
    daysInMonth: daysInMonth,
    parseDateParts: parseDateParts,
    buildDateStr: buildDateStr,
    addDays: addDays,
    nextDate: nextDate,
    getTodayLocalYMD: getTodayLocalYMD,
    getWeekdayIndex: getWeekdayIndex,
    formatDisplayDate: formatDisplayDate,
    normalizeStoredRecord: normalizeStoredRecord,
    computeRecord: computeRecord,
    validateEntryDraft: validateEntryDraft,
    createNextDayDraft: createNextDayDraft,
    sortRecordsByDate: sortRecordsByDate,
    applyCascadingEdit: applyCascadingEdit,
    recordToRow: recordToRow,
    rowToRecord: rowToRecord,
    getAvailableYears: getAvailableYears,
    buildMonthlySummary: buildMonthlySummary,
    buildAnnualSummary: buildAnnualSummary
  });
})(window);
