/* ============================================================================
 * Fuel Ledger — UI Controller & App Orchestrator (app.js) v3
 * Wires LedgerEngine + SheetsSync to all 3 tabs, pair totals, modals & PWA
 * ========================================================================== */
(function () {
  'use strict';

  var E = window.LedgerEngine;
  var S = window.SheetsSync;

  var state = {
    records: [],
    activeTab: 'ledger',
    activeReportTab: 'monthly',
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth() + 1,
    selectedReportYear: null,
    draft: null,
    pendingValidatedRecord: null,
    editingDate: null,
    isEditUnlocked: false,
    pendingEditDraft: null,
    deferredInstallPrompt: null,
    toastTimer: null
  };

  document.addEventListener('DOMContentLoaded', function () {
    registerServiceWorker();
    setupInstallPrompt();
    buildPumpNozzleCards();
    bindGlobalEvents();
    bindSyncStatusListener();

    state.records = S.getCachedRecords();
    setInitialCalendarToLatest();
    loadActiveLedgerDraft();
    renderAllViews();
    updatePendingSyncBanner();

    if (!S.isConfigured()) {
      updateSyncBadge('offline', 'Setup');
    } else if (!navigator.onLine) {
      updateSyncBadge('offline', 'Offline');
    } else {
      updateSyncBadge('signed_out', 'Sign In');
    }
  });

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }
  }

  function setupInstallPrompt() {
    window.addEventListener('beforeinstallprompt', function (evt) {
      evt.preventDefault();
      state.deferredInstallPrompt = evt;
      var btn = document.getElementById('installPwaBtn');
      if (btn) btn.classList.remove('hidden');
    });

    window.addEventListener('appinstalled', function () {
      state.deferredInstallPrompt = null;
      var btn = document.getElementById('installPwaBtn');
      var note = document.getElementById('installStatusNote');
      if (btn) btn.classList.add('hidden');
      if (note) note.textContent = 'Fuel Ledger is installed on this device.';
      showToast('Fuel Ledger installed on your phone!');
    });
  }

  function setInitialCalendarToLatest() {
    if (state.records.length > 0) {
      var last = state.records[state.records.length - 1];
      var parts = E.parseDateParts(last.date);
      if (parts) {
        state.calYear = parts.year;
        state.calMonth = parts.month;
      }
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(message) {
    var toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.remove('hidden');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      toast.classList.add('hidden');
    }, 3200);
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    var el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function sanitizeDecimalInput(raw) {
    var cleaned = String(raw || '').replace(/[^0-9.]/g, '');
    var firstDot = cleaned.indexOf('.');
    if (firstDot !== -1) {
      cleaned = cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, '');
    }
    return cleaned;
  }

  function bindSyncStatusListener() {
    S.onStatusChange(function (status, detail) {
      var labelMap = {
        synced: 'Synced',
        syncing: 'Syncing...',
        offline: 'Offline',
        signed_out: 'Sign In',
        error: 'Sync Err'
      };
      updateSyncBadge(status, labelMap[status] || 'Status');
      updateSettingsSyncInfo(detail || labelMap[status]);
      updatePendingSyncBanner();
    });

    window.addEventListener('online', function () {
      updatePendingSyncBanner();
      if (S.hasValidToken()) {
        updateSyncBadge('synced', 'Online');
      } else if (S.isConfigured()) {
        updateSyncBadge('signed_out', 'Sign In');
      }
    });

    window.addEventListener('offline', function () {
      updateSyncBadge('offline', 'Offline');
      updatePendingSyncBanner();
    });
  }

  function updateSyncBadge(statusClass, text) {
    var btn = document.getElementById('syncStatusBtn');
    var txt = document.getElementById('syncStatusText');
    btn.className = 'sync-badge status-' + statusClass;
    txt.textContent = text;
  }

  function updatePendingSyncBanner() {
    var banner = document.getElementById('pendingSyncBanner');
    var msg = document.getElementById('pendingSyncMessage');
    if (S.isDirty()) {
      msg.textContent = navigator.onLine
        ? 'Local changes waiting to sync to Google Drive.'
        : 'Offline: changes saved safely on phone until online.';
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  function updateSettingsSyncInfo(statusText) {
    var st = document.getElementById('settingsSyncState');
    var ls = document.getElementById('settingsLastSync');
    var lc = document.getElementById('settingsLocalCount');
    if (st && statusText) st.textContent = statusText;
    if (ls) ls.textContent = S.getLastSyncTime() || 'Never';
    if (lc) lc.textContent = String(state.records.length);
  }

  async function handleSignInAndSync() {
    if (!S.isConfigured()) {
      openSettingsModal();
      showToast('Enter your Client ID & Sheet ID first.');
      return;
    }

    try {
      await S.signIn('select_account');
      if (S.isDirty()) {
        await S.pushAllCachedToDrive();
        showToast('Pending phone entries synced to Google Drive!');
      } else {
        state.records = await S.fetchAllRecords();
        setInitialCalendarToLatest();
        loadActiveLedgerDraft();
        renderAllViews();
        showToast('Ledger synced with Google Drive (' + state.records.length + ' days).');
      }
      updatePendingSyncBanner();
      updateSettingsSyncInfo('Connected & Synced');
    } catch (err) {
      showToast(err.message || 'Sign-in cancelled or failed.');
    }
  }

  async function handlePullFromDrive() {
    if (!S.isConfigured()) {
      showToast('Save Client ID & Sheet ID first.');
      return;
    }
    try {
      if (!S.hasValidToken()) {
        await S.signIn('select_account');
      }
      state.records = await S.fetchAllRecords();
      setInitialCalendarToLatest();
      loadActiveLedgerDraft();
      renderAllViews();
      updatePendingSyncBanner();
      updateSettingsSyncInfo('Synced from Drive');
      showToast('Loaded ' + state.records.length + ' days from Google Drive.');
    } catch (err) {
      showToast(err.message || 'Could not fetch from Drive.');
    }
  }

  async function handlePushToDrive() {
    if (!S.isConfigured()) {
      showToast('Save Client ID & Sheet ID first.');
      return;
    }
    try {
      if (!S.hasValidToken()) {
        await S.signIn('select_account');
      }
      await S.pushAllCachedToDrive();
      updatePendingSyncBanner();
      updateSettingsSyncInfo('All local records pushed');
      showToast('All ' + state.records.length + ' days synced to Google Drive.');
    } catch (err) {
      showToast(err.message || 'Push to Drive failed.');
    }
  }

  function buildPumpNozzleCards() {
    var pump1Grid = document.getElementById('pump1Grid');
    var pump2Grid = document.getElementById('pump2Grid');
    pump1Grid.innerHTML = '';
    pump2Grid.innerHTML = '';

    for (var i = 0; i < E.NOZZLES.length; i++) {
      var n = E.NOZZLES[i];
      var fuelClass = n.fuel === 'MS' ? 'fuel-ms' : 'fuel-hsd';
      var card = document.createElement('div');
      card.className = 'nozzle-card ' + fuelClass;
      card.id = 'card_' + n.id;

      card.innerHTML =
        '<div class="nozzle-card-head">' +
          '<span class="nozzle-name">' + n.label + '</span>' +
          '<span class="nozzle-fuel-pill">' + n.fuel + '</span>' +
        '</div>' +
        '<div class="nozzle-box">' +
          '<label class="box-label" for="close_' + n.id + '"><span>1. Closing</span></label>' +
          '<input type="text" inputmode="decimal" id="close_' + n.id + '" data-nozzle="' + n.id + '" data-field="close" class="meter-input close-input" placeholder="End reading" autocomplete="off" />' +
        '</div>' +
        '<div class="nozzle-box">' +
          '<label class="box-label" for="open_' + n.id + '"><span>2. Opening</span><span id="openLock_' + n.id + '"></span></label>' +
          '<input type="text" inputmode="decimal" id="open_' + n.id + '" data-nozzle="' + n.id + '" data-field="open" class="meter-input open-input" placeholder="Start reading" autocomplete="off" />' +
        '</div>' +
        '<div class="calc-box calc-vol-box">' +
          '<span class="calc-tag">Vol</span>' +
          '<span class="calc-val" id="vol_' + n.id + '">0.00 L</span>' +
        '</div>' +
        '<div class="calc-box calc-amt-box ' + fuelClass + '">' +
          '<span class="calc-tag">Amt</span>' +
          '<span class="calc-val" id="amt_' + n.id + '">₹0.00</span>' +
        '</div>';

      if (n.pump === 1) {
        pump1Grid.appendChild(card);
      } else {
        pump2Grid.appendChild(card);
      }
    }
  }

  function loadActiveLedgerDraft() {
    var fresh = E.createNextDayDraft(state.records);
    var savedDraft = S.getDraft();

    if (savedDraft && savedDraft.date === fresh.date && savedDraft.isFirstDay === fresh.isFirstDay) {
      if (savedDraft.msPrice !== undefined && savedDraft.msPrice !== '') {
        fresh.msPrice = savedDraft.msPrice;
      }
      if (savedDraft.hsdPrice !== undefined && savedDraft.hsdPrice !== '') {
        fresh.hsdPrice = savedDraft.hsdPrice;
      }
      for (var i = 0; i < E.NOZZLES.length; i++) {
        var id = E.NOZZLES[i].id;
        if (savedDraft.nozzles && savedDraft.nozzles[id]) {
          fresh.nozzles[id].close = savedDraft.nozzles[id].close || '';
          if (fresh.isFirstDay) {
            fresh.nozzles[id].open = savedDraft.nozzles[id].open || '';
          }
        }
      }
    }

    state.draft = fresh;
  }

  function renderLedgerView() {
    var d = state.draft;
    var pageNum = state.records.length + 1;

    document.getElementById('ledgerPageNumber').textContent = 'Page ' + pageNum;
    document.getElementById('headerSubtitle').textContent =
      state.records.length === 0 ? 'Day 1 Setup' : state.records.length + ' day(s) recorded';

    var dateDisplayWrap = document.getElementById('ledgerDateDisplayWrap');
    var dateInputWrap = document.getElementById('ledgerDateInputWrap');
    var dateBadge = document.getElementById('dateModeBadge');
    var dateHeading = document.getElementById('ledgerDateHeading');
    var dateInput = document.getElementById('ledgerDateInput');

    if (d.isFirstDay) {
      dateBadge.textContent = 'Day 1 — Select Starting Date';
      dateDisplayWrap.classList.add('hidden');
      dateInputWrap.classList.remove('hidden');
      dateInput.value = d.date;
    } else {
      dateBadge.textContent = 'Auto Next Date (Locked)';
      dateDisplayWrap.classList.remove('hidden');
      dateInputWrap.classList.add('hidden');
      dateHeading.textContent = E.formatDisplayDate(d.date);
    }

    var msInput = document.getElementById('msPriceInput');
    var hsdInput = document.getElementById('hsdPriceInput');
    var unlockMsBtn = document.getElementById('unlockMsPriceBtn');
    var unlockHsdBtn = document.getElementById('unlockHsdPriceBtn');
    var msHint = document.getElementById('msPriceHint');
    var hsdHint = document.getElementById('hsdPriceHint');

    msInput.value = d.msPrice;
    hsdInput.value = d.hsdPrice;

    if (d.isFirstDay) {
      msInput.readOnly = false;
      hsdInput.readOnly = false;
      unlockMsBtn.classList.add('hidden');
      unlockHsdBtn.classList.add('hidden');
      msHint.textContent = 'Enter Day 1 Petrol rate';
      hsdHint.textContent = 'Enter Day 1 Diesel rate';
    } else {
      msInput.readOnly = true;
      hsdInput.readOnly = true;
      unlockMsBtn.classList.remove('hidden');
      unlockHsdBtn.classList.remove('hidden');
      unlockMsBtn.textContent = 'Change';
      unlockHsdBtn.textContent = 'Change';
      msHint.textContent = 'Carried forward from prev day';
      hsdHint.textContent = 'Carried forward from prev day';
    }

    for (var i = 0; i < E.NOZZLES.length; i++) {
      var id = E.NOZZLES[i].id;
      var openEl = document.getElementById('open_' + id);
      var closeEl = document.getElementById('close_' + id);
      var lockEl = document.getElementById('openLock_' + id);
      var cardEl = document.getElementById('card_' + id);

      openEl.value = d.nozzles[id].open;
      closeEl.value = d.nozzles[id].close;
      openEl.readOnly = !d.isFirstDay;
      lockEl.textContent = d.isFirstDay ? '' : '🔒';
      cardEl.classList.remove('has-error');
    }

    document.getElementById('ledgerErrorBox').classList.add('hidden');
    recalculateLiveLedgerUI();
  }

  function recalculateLiveLedgerUI() {
    var d = state.draft;
    var msPrice = E.parseStrictNumber(d.msPrice) || 0;
    var hsdPrice = E.parseStrictNumber(d.hsdPrice) || 0;

    var liveNozzles = {};

    for (var i = 0; i < E.NOZZLES.length; i++) {
      var n = E.NOZZLES[i];
      var open = E.parseStrictNumber(d.nozzles[n.id].open);
      var close = E.parseStrictNumber(d.nozzles[n.id].close);
      var volEl = document.getElementById('vol_' + n.id);
      var amtEl = document.getElementById('amt_' + n.id);
      var cardEl = document.getElementById('card_' + n.id);

      if (open !== null && close !== null) {
        var vol = E.sub2(close, open);
        var price = n.fuel === 'MS' ? msPrice : hsdPrice;
        var amt = vol >= 0 ? E.mul2(vol, price) : 0;

        volEl.textContent = E.formatLitres(vol) + ' L';
        amtEl.textContent = E.formatINR(amt);

        if (vol < 0) {
          volEl.classList.add('negative-val');
          cardEl.classList.add('has-error');
          liveNozzles[n.id] = { vol: 0, amt: 0 };
        } else {
          volEl.classList.remove('negative-val');
          cardEl.classList.remove('has-error');
          liveNozzles[n.id] = { vol: vol, amt: amt };
        }
      } else {
        volEl.textContent = '0.00 L';
        amtEl.textContent = '₹0.00';
        volEl.classList.remove('negative-val');
        cardEl.classList.remove('has-error');
        liveNozzles[n.id] = { vol: 0, amt: 0 };
      }
    }

    // Strict Pair Totals (P1+P4, D2+D3, A1+B1, A2+B2)
    var p1MsVol  = E.add2(liveNozzles.P1.vol, liveNozzles.P4.vol);
    var p1MsAmt  = E.add2(liveNozzles.P1.amt, liveNozzles.P4.amt);
    var p1HsdVol = E.add2(liveNozzles.D2.vol, liveNozzles.D3.vol);
    var p1HsdAmt = E.add2(liveNozzles.D2.amt, liveNozzles.D3.amt);

    var p2MsVol  = E.add2(liveNozzles.A1.vol, liveNozzles.B1.vol);
    var p2MsAmt  = E.add2(liveNozzles.A1.amt, liveNozzles.B1.amt);
    var p2HsdVol = E.add2(liveNozzles.A2.vol, liveNozzles.B2.vol);
    var p2HsdAmt = E.add2(liveNozzles.A2.amt, liveNozzles.B2.amt);

    // Pump Totals
    var pump1Vol = E.add2(p1MsVol, p1HsdVol);
    var pump1Amt = E.add2(p1MsAmt, p1HsdAmt);
    var pump2Vol = E.add2(p2MsVol, p2HsdVol);
    var pump2Amt = E.add2(p2MsAmt, p2HsdAmt);

    // Daily Fuel & Grand Totals
    var totalMsVol  = E.add2(p1MsVol, p2MsVol);
    var totalMsAmt  = E.add2(p1MsAmt, p2MsAmt);
    var totalHsdVol = E.add2(p1HsdVol, p2HsdVol);
    var totalHsdAmt = E.add2(p1HsdAmt, p2HsdAmt);
    var combinedVol = E.add2(totalMsVol, totalHsdVol);
    var grandAmt    = E.add2(totalMsAmt, totalHsdAmt);

    // Update Pump 1 Pair & Pump Total UI
    document.getElementById('p1MsVol').textContent = E.formatLitres(p1MsVol) + ' L';
    document.getElementById('p1MsAmt').textContent = E.formatINR(p1MsAmt);
    document.getElementById('p1HsdVol').textContent = E.formatLitres(p1HsdVol) + ' L';
    document.getElementById('p1HsdAmt').textContent = E.formatINR(p1HsdAmt);
    document.getElementById('pump1TotalVol').textContent = 'Volume: ' + E.formatLitres(pump1Vol) + ' L';
    document.getElementById('pump1TotalAmt').textContent = E.formatINR(pump1Amt);

    // Update Pump 2 Pair & Pump Total UI
    document.getElementById('p2MsVol').textContent = E.formatLitres(p2MsVol) + ' L';
    document.getElementById('p2MsAmt').textContent = E.formatINR(p2MsAmt);
    document.getElementById('p2HsdVol').textContent = E.formatLitres(p2HsdVol) + ' L';
    document.getElementById('p2HsdAmt').textContent = E.formatINR(p2HsdAmt);
    document.getElementById('pump2TotalVol').textContent = 'Volume: ' + E.formatLitres(pump2Vol) + ' L';
    document.getElementById('pump2TotalAmt').textContent = E.formatINR(pump2Amt);

    // Update Daily Summary Footer UI
    document.getElementById('sumMsVol').textContent = E.formatLitres(totalMsVol) + ' L';
    document.getElementById('sumMsAmt').textContent = E.formatINR(totalMsAmt);
    document.getElementById('sumHsdVol').textContent = E.formatLitres(totalHsdVol) + ' L';
    document.getElementById('sumHsdAmt').textContent = E.formatINR(totalHsdAmt);
    document.getElementById('sumCombinedVol').textContent = 'Combined Fuel: ' + E.formatLitres(combinedVol) + ' L';
    document.getElementById('sumGrandAmt').textContent = E.formatINR(grandAmt);
  }

  function handleFinishDayClick() {
    var result = E.validateEntryDraft(state.draft);
    var errBox = document.getElementById('ledgerErrorBox');
    var errList = document.getElementById('ledgerErrorList');

    for (var i = 0; i < E.NOZZLES.length; i++) {
      document.getElementById('card_' + E.NOZZLES[i].id).classList.remove('has-error');
    }

    if (!result.ok) {
      errList.innerHTML = result.errors
        .map(function (msg) { return '<li>' + escapeHtml(msg) + '</li>'; })
        .join('');
      errBox.classList.remove('hidden');

      Object.keys(result.fieldErrors).forEach(function (key) {
        var parts = key.split('_');
        var card = document.getElementById('card_' + parts[0]);
        if (card) card.classList.add('has-error');
      });

      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    var duplicate = state.records.some(function (r) { return r.date === result.record.date; });
    if (duplicate) {
      errList.innerHTML = '<li>A record already exists for ' + escapeHtml(result.record.date) + '. Use Records tab to edit it.</li>';
      errBox.classList.remove('hidden');
      return;
    }

    errBox.classList.add('hidden');
    state.pendingValidatedRecord = result.record;

    var rec = result.record;
    var t = rec.totals;
    var nextDayStr = E.formatDisplayDate(E.nextDate(rec.date));
    document.getElementById('confirmDayBody').innerHTML =
      '<div class="confirm-summary-list">' +
        '<div class="confirm-row"><span>Ledger Date</span><strong>' + escapeHtml(E.formatDisplayDate(rec.date)) + '</strong></div>' +
        '<div class="confirm-row"><span>Rates (MS / HSD)</span><strong>' + E.formatINR(rec.msPrice) + ' / ' + E.formatINR(rec.hsdPrice) + '</strong></div>' +
        '<div class="confirm-row sub-ms"><span>P1 + P4 (MS)</span><strong>' + E.formatLitres(t.p1MsVol) + ' L • ' + E.formatINR(t.p1MsAmt) + '</strong></div>' +
        '<div class="confirm-row sub-hsd"><span>D2 + D3 (HSD)</span><strong>' + E.formatLitres(t.p1HsdVol) + ' L • ' + E.formatINR(t.p1HsdAmt) + '</strong></div>' +
        '<div class="confirm-row"><span>Pump 1 Total</span><strong>' + E.formatLitres(t.pump1Vol) + ' L • ' + E.formatINR(t.pump1Amt) + '</strong></div>' +
        '<div class="confirm-row sub-ms"><span>A1 + B1 (MS)</span><strong>' + E.formatLitres(t.p2MsVol) + ' L • ' + E.formatINR(t.p2MsAmt) + '</strong></div>' +
        '<div class="confirm-row sub-hsd"><span>A2 + B2 (HSD)</span><strong>' + E.formatLitres(t.p2HsdVol) + ' L • ' + E.formatINR(t.p2HsdAmt) + '</strong></div>' +
        '<div class="confirm-row"><span>Pump 2 Total</span><strong>' + E.formatLitres(t.pump2Vol) + ' L • ' + E.formatINR(t.pump2Amt) + '</strong></div>' +
        '<div class="confirm-row"><span>Total Petrol (MS)</span><strong>' + E.formatLitres(t.msVol) + ' L • ' + E.formatINR(t.msAmt) + '</strong></div>' +
        '<div class="confirm-row"><span>Total Diesel (HSD)</span><strong>' + E.formatLitres(t.hsdVol) + ' L • ' + E.formatINR(t.hsdAmt) + '</strong></div>' +
        '<div class="confirm-row grand"><span>Grand Total</span><strong>' + E.formatINR(t.grandTotalAmt) + '</strong></div>' +
      '</div>' +
      '<p class="settings-note" style="margin-top:12px;">After saving, the book will automatically flip to <strong>' + escapeHtml(nextDayStr) + '</strong> with all 8 closing readings carried forward as opening readings.</p>';

    openModal('confirmDayModal');
  }

  async function handleConfirmSaveDay() {
    if (!state.pendingValidatedRecord) return;
    var saveBtn = document.getElementById('confirmSaveDayBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';

    var rec = state.pendingValidatedRecord;
    var nextRecords = E.sortRecordsByDate(state.records.concat([rec]));
    var insertedIdx = nextRecords.findIndex(function (r) { return r.date === rec.date; });

    state.records = nextRecords;
    S.clearDraft();
    state.pendingValidatedRecord = null;

    var syncRes = await S.writeNewRecord(state.records, insertedIdx);

    saveBtn.disabled = false;
    saveBtn.textContent = 'Save & Open Next Day';
    closeModal('confirmDayModal');

    setInitialCalendarToLatest();
    loadActiveLedgerDraft();
    renderAllViews();
    updatePendingSyncBanner();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (syncRes.synced) {
      showToast('Saved & synced to Drive! Opened ' + E.formatDisplayDate(state.draft.date));
    } else {
      showToast('Saved on phone! Opened ' + E.formatDisplayDate(state.draft.date));
    }
  }

  function renderRecordsView() {
    var year = state.calYear;
    var month = state.calMonth;
    document.getElementById('calMonthLabel').textContent = E.MONTH_NAMES[month - 1] + ' ' + year;

    var recordMap = {};
    var monthRecords = [];
    for (var i = 0; i < state.records.length; i++) {
      var r = state.records[i];
      recordMap[r.date] = r;
      var p = E.parseDateParts(r.date);
      if (p && p.year === year && p.month === month) {
        monthRecords.push(r);
      }
    }

    var firstWeekday = E.getWeekdayIndex(year, month, 1);
    var totalDays = E.daysInMonth(year, month);
    var nextLedgerDate = state.draft ? state.draft.date : '';

    var gridHtml = '';
    for (var blank = 0; blank < firstWeekday; blank++) {
      gridHtml += '<div class="cal-day empty"></div>';
    }

    for (var day = 1; day <= totalDays; day++) {
      var ymd = E.buildDateStr(year, month, day);
      var hasRec = Boolean(recordMap[ymd]);
      var isNext = ymd === nextLedgerDate;
      var classes = 'cal-day' + (hasRec ? ' has-record' : '') + (isNext ? ' is-next-ledger' : '');

      if (hasRec) {
        gridHtml +=
          '<button type="button" class="' + classes + '" data-record-date="' + ymd + '">' +
            '<span>' + day + '</span>' +
            '<span class="cal-dot"></span>' +
          '</button>';
      } else {
        gridHtml += '<div class="' + classes + '"><span>' + day + '</span></div>';
      }
    }

    document.getElementById('calendarGrid').innerHTML = gridHtml;

    document.getElementById('monthRecordsTitle').textContent = E.MONTH_SHORT[month - 1] + ' ' + year + ' Entries';
    document.getElementById('monthRecordsCount').textContent = monthRecords.length + ' day(s)';

    var listEl = document.getElementById('monthRecordsList');
    if (monthRecords.length === 0) {
      listEl.innerHTML = '<div class="empty-state">No ledger pages recorded for ' + E.MONTH_NAMES[month - 1] + ' ' + year + '.</div>';
    } else {
      listEl.innerHTML = monthRecords
        .slice()
        .reverse()
        .map(function (rec) {
          return (
            '<button type="button" class="record-row-btn" data-record-date="' + rec.date + '">' +
              '<div>' +
                '<div class="record-row-date">' + escapeHtml(E.formatDisplayDate(rec.date)) + '</div>' +
                '<div class="record-row-meta">MS: ' + E.formatLitres(rec.totals.msVol) + ' L • HSD: ' + E.formatLitres(rec.totals.hsdVol) + ' L</div>' +
              '</div>' +
              '<div class="record-row-total">' + E.formatINR(rec.totals.grandTotalAmt) + '</div>' +
            '</button>'
          );
        })
        .join('');
    }
  }

  function openRecordDetail(dateStr) {
    var rec = state.records.find(function (r) { return r.date === dateStr; });
    if (!rec) return;

    state.editingDate = dateStr;
    state.isEditUnlocked = false;
    renderRecordModalContent(rec);
    openModal('recordDetailModal');
  }

  function renderRecordModalContent(rec) {
    var recIndex = state.records.findIndex(function (r) { return r.date === rec.date; });
    var isFirstDay = recIndex === 0;

    document.getElementById('recordModalDateTitle').textContent = E.formatDisplayDate(rec.date);
    var pill = document.getElementById('recordModalModePill');
    var body = document.getElementById('recordDetailBody');
    var footer = document.getElementById('recordModalFooter');

    if (!state.isEditUnlocked) {
      pill.textContent = 'Read-Only Protected';
      pill.className = 'modal-mode-pill readonly';

      body.innerHTML =
        '<div class="detail-rates-bar">' +
          '<div class="detail-rate-chip ms"><span>MS Petrol</span><span>' + E.formatINR(rec.msPrice) + '/L</span></div>' +
          '<div class="detail-rate-chip hsd"><span>HSD Diesel</span><span>' + E.formatINR(rec.hsdPrice) + '/L</span></div>' +
        '</div>' +
        buildReadonlyPumpTable(rec, 1) +
        buildReadonlyPumpTable(rec, 2) +
        '<div class="summary-split" style="margin-top:12px;">' +
          '<div class="summary-fuel-box ms-summary"><span class="summary-fuel-label">Total MS</span><div class="summary-vol">' + E.formatLitres(rec.totals.msVol) + ' L</div><div class="summary-amt">' + E.formatINR(rec.totals.msAmt) + '</div></div>' +
          '<div class="summary-fuel-box hsd-summary"><span class="summary-fuel-label">Total HSD</span><div class="summary-vol">' + E.formatLitres(rec.totals.hsdVol) + ' L</div><div class="summary-amt">' + E.formatINR(rec.totals.hsdAmt) + '</div></div>' +
        '</div>' +
        '<div class="grand-total-bar" style="margin-bottom:0;">' +
          '<div><div class="grand-total-label">Day Grand Total</div><div class="grand-total-vol">Combined: ' + E.formatLitres(rec.totals.totalFuelVol) + ' L</div></div>' +
          '<div class="grand-total-value">' + E.formatINR(rec.totals.grandTotalAmt) + '</div>' +
        '</div>';

      footer.innerHTML =
        '<button type="button" class="secondary-btn" id="recCloseBtn">Close</button>' +
        '<button type="button" class="warning-btn" id="unlockRecordEditBtn">Unlock &amp; Edit Record</button>';

      document.getElementById('recCloseBtn').addEventListener('click', function () {
        closeModal('recordDetailModal');
      });

      document.getElementById('unlockRecordEditBtn').addEventListener('click', function () {
        var confirmed = window.confirm(
          'Unlock ' + E.formatDisplayDate(rec.date) + ' for editing?\n\n' +
          'Any change to closing readings will automatically recalculate every following day up to today.'
        );
        if (confirmed) {
          state.isEditUnlocked = true;
          renderRecordModalContent(rec);
        }
      });
    } else {
      pill.textContent = 'Edit Mode Unlocked';
      pill.className = 'modal-mode-pill editing';

      var editHtml =
        '<div class="error-box hidden" id="editRecordErrorBox"><div class="error-box-title">Cannot save changes:</div><ul id="editRecordErrorList"></ul></div>' +
        '<p class="settings-note">Edit closing readings or fuel rates below. ' +
        (isFirstDay ? 'Day 1 opening readings are also editable.' : 'Opening readings stay locked to the previous day\'s closing readings.') +
        '</p>' +
        '<div class="price-bar">' +
          '<div class="price-card fuel-ms">' +
            '<div class="price-card-header"><span class="fuel-tag ms-tag">MS PRICE</span></div>' +
            '<div class="price-input-row"><span class="currency-prefix">₹</span><input type="text" inputmode="decimal" id="edit_msPrice" class="price-input" value="' + E.formatReading(rec.msPrice) + '" /></div>' +
          '</div>' +
          '<div class="price-card fuel-hsd">' +
            '<div class="price-card-header"><span class="fuel-tag hsd-tag">HSD PRICE</span></div>' +
            '<div class="price-input-row"><span class="currency-prefix">₹</span><input type="text" inputmode="decimal" id="edit_hsdPrice" class="price-input" value="' + E.formatReading(rec.hsdPrice) + '" /></div>' +
          '</div>' +
        '</div>' +
        buildEditablePumpCards(rec, 1, isFirstDay) +
        buildEditablePumpCards(rec, 2, isFirstDay);

      body.innerHTML = editHtml;

      footer.innerHTML =
        '<button type="button" class="secondary-btn" id="cancelRecordEditBtn">Cancel Edit</button>' +
        '<button type="button" class="primary-btn" id="saveRecordEditBtn">Recalculate &amp; Save</button>';

      document.getElementById('cancelRecordEditBtn').addEventListener('click', function () {
        state.isEditUnlocked = false;
        renderRecordModalContent(rec);
      });

      document.getElementById('saveRecordEditBtn').addEventListener('click', function () {
        initiateProtectedEditSave(rec);
      });
    }
  }

  function buildReadonlyPumpTable(rec, pumpNumber) {
    var rowsHtml = '';
    for (var i = 0; i < E.NOZZLES.length; i++) {
      var n = E.NOZZLES[i];
      if (n.pump !== pumpNumber) continue;
      var data = rec.nozzles[n.id];
      var badgeCls = n.fuel === 'MS' ? 'badge-ms' : 'badge-hsd';
      rowsHtml +=
        '<tr>' +
          '<td><span class="' + badgeCls + '">' + n.label + ' (' + n.fuel + ')</span></td>' +
          '<td>' + E.formatReading(data.close) + '</td>' +
          '<td>' + E.formatReading(data.open) + '</td>' +
          '<td>' + E.formatLitres(data.vol) + '</td>' +
          '<td>' + E.formatINR(data.amt) + '</td>' +
        '</tr>';
    }

    var t = rec.totals;
    var msLabel = pumpNumber === 1 ? 'P1 + P4 (MS)' : 'A1 + B1 (MS)';
    var hsdLabel = pumpNumber === 1 ? 'D2 + D3 (HSD)' : 'A2 + B2 (HSD)';
    var msVol = pumpNumber === 1 ? t.p1MsVol : t.p2MsVol;
    var msAmt = pumpNumber === 1 ? t.p1MsAmt : t.p2MsAmt;
    var hsdVol = pumpNumber === 1 ? t.p1HsdVol : t.p2HsdVol;
    var hsdAmt = pumpNumber === 1 ? t.p1HsdAmt : t.p2HsdAmt;
    var pVol = pumpNumber === 1 ? t.pump1Vol : t.pump2Vol;
    var pAmt = pumpNumber === 1 ? t.pump1Amt : t.pump2Amt;

    return (
      '<h4 class="detail-pump-title">Pump ' + pumpNumber + '</h4>' +
      '<table class="detail-table">' +
        '<thead><tr><th>Nozzle</th><th>Close</th><th>Open</th><th>Vol (L)</th><th>Amount</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
        '<tfoot>' +
          '<tr class="pair-subrow-ms"><td colspan="3">' + msLabel + '</td><td>' + E.formatLitres(msVol) + '</td><td>' + E.formatINR(msAmt) + '</td></tr>' +
          '<tr class="pair-subrow-hsd"><td colspan="3">' + hsdLabel + '</td><td>' + E.formatLitres(hsdVol) + '</td><td>' + E.formatINR(hsdAmt) + '</td></tr>' +
          '<tr class="pump-total-row"><td colspan="3">Pump ' + pumpNumber + ' Total</td><td>' + E.formatLitres(pVol) + '</td><td>' + E.formatINR(pAmt) + '</td></tr>' +
        '</tfoot>' +
      '</table>'
    );
  }

  function buildEditablePumpCards(rec, pumpNumber, isFirstDay) {
    var html = '<h4 class="detail-pump-title">Pump ' + pumpNumber + '</h4><div class="nozzle-grid" style="margin-bottom:10px;">';
    for (var i = 0; i < E.NOZZLES.length; i++) {
      var n = E.NOZZLES[i];
      if (n.pump !== pumpNumber) continue;
      var data = rec.nozzles[n.id];
      var fuelClass = n.fuel === 'MS' ? 'fuel-ms' : 'fuel-hsd';

      html +=
        '<div class="nozzle-card ' + fuelClass + '">' +
          '<div class="nozzle-card-head"><span class="nozzle-name">' + n.label + '</span><span class="nozzle-fuel-pill">' + n.fuel + '</span></div>' +
          '<div class="nozzle-box">' +
            '<label class="box-label" for="edit_close_' + n.id + '">Closing</label>' +
            '<input type="text" inputmode="decimal" id="edit_close_' + n.id + '" class="meter-input" value="' + E.formatReading(data.close) + '" />' +
          '</div>' +
          '<div class="nozzle-box">' +
            '<label class="box-label" for="edit_open_' + n.id + '"><span>Opening</span><span>' + (isFirstDay ? '' : '🔒') + '</span></label>' +
            '<input type="text" inputmode="decimal" id="edit_open_' + n.id + '" class="meter-input" value="' + E.formatReading(data.open) + '"' + (isFirstDay ? '' : ' readonly') + ' />' +
          '</div>' +
        '</div>';
    }
    html += '</div>';
    return html;
  }

  function initiateProtectedEditSave(originalRec) {
    var draft = {
      date: originalRec.date,
      msPrice: sanitizeDecimalInput(document.getElementById('edit_msPrice').value),
      hsdPrice: sanitizeDecimalInput(document.getElementById('edit_hsdPrice').value),
      nozzles: {}
    };

    for (var i = 0; i < E.NOZZLES.length; i++) {
      var id = E.NOZZLES[i].id;
      draft.nozzles[id] = {
        open: sanitizeDecimalInput(document.getElementById('edit_open_' + id).value),
        close: sanitizeDecimalInput(document.getElementById('edit_close_' + id).value)
      };
    }

    var recIndex = state.records.findIndex(function (r) { return r.date === originalRec.date; });
    var hasSubsequentDays = recIndex < (state.records.length - 1);
    var newMs = E.parseStrictNumber(draft.msPrice);
    var newHsd = E.parseStrictNumber(draft.hsdPrice);
    var priceChanged =
      (newMs !== null && newMs !== originalRec.msPrice) ||
      (newHsd !== null && newHsd !== originalRec.hsdPrice);

    if (priceChanged && hasSubsequentDays) {
      state.pendingEditDraft = draft;
      document.getElementById('priceCarryPromptText').textContent =
        'You changed the fuel price on ' + E.formatDisplayDate(originalRec.date) +
        '. Apply this price change ONLY to ' + E.formatDisplayDate(originalRec.date) +
        ', or carry it forward to subsequent days until the next price change?';
      openModal('priceCarryModal');
    } else {
      executeCascadingEditSave(draft, 'single');
    }
  }

  async function executeCascadingEditSave(draft, priceCarryMode) {
    closeModal('priceCarryModal');
    var result = E.applyCascadingEdit(state.records, draft, { priceCarryMode: priceCarryMode });

    var errBox = document.getElementById('editRecordErrorBox');
    var errList = document.getElementById('editRecordErrorList');

    if (!result.ok) {
      errList.innerHTML = result.errors
        .map(function (m) { return '<li>' + escapeHtml(m) + '</li>'; })
        .join('');
      errBox.classList.remove('hidden');
      errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    errBox.classList.add('hidden');
    state.records = result.records;

    var syncRes = await S.batchUpdateRecords(state.records, result.modifiedIndices);

    loadActiveLedgerDraft();
    state.isEditUnlocked = false;
    closeModal('recordDetailModal');
    renderAllViews();
    updatePendingSyncBanner();

    var count = result.modifiedIndices.length;
    showToast(
      syncRes.synced
        ? 'Updated & synced ' + count + ' day(s) cleanly!'
        : 'Updated ' + count + ' day(s) on phone (pending Drive sync).'
    );
  }

  function renderReportsView() {
    var years = E.getAvailableYears(state.records);
    var selectEl = document.getElementById('reportYearSelect');
    var monthlyContainer = document.getElementById('monthlyCardsContainer');
    var annualContainer = document.getElementById('annualCardsContainer');
    var overallBanner = document.getElementById('overallCumulativeBanner');

    if (years.length === 0) {
      selectEl.innerHTML = '<option value="">--</option>';
      monthlyContainer.innerHTML = '<div class="report-card"><div class="empty-state">Save your first daily ledger page to see Monthly Reports.</div></div>';
      overallBanner.classList.add('hidden');
      annualContainer.innerHTML = '<div class="report-card"><div class="empty-state">Save daily records to build Annual Cumulative Reports.</div></div>';
      return;
    }

    if (!state.selectedReportYear || years.indexOf(state.selectedReportYear) === -1) {
      state.selectedReportYear = years[0];
    }

    selectEl.innerHTML = years
      .map(function (y) {
        return '<option value="' + y + '"' + (y === state.selectedReportYear ? ' selected' : '') + '>' + y + '</option>';
      })
      .join('');

    var months = E.buildMonthlySummary(state.records, state.selectedReportYear);
    monthlyContainer.innerHTML = months
      .slice()
      .reverse()
      .map(function (m) {
        return buildReportCardHtml(m.monthName + ' ' + m.year, m);
      })
      .join('');

    var annual = E.buildAnnualSummary(state.records);
    overallBanner.classList.remove('hidden');
    overallBanner.innerHTML =
      '<div class="overall-banner-title">Overall Cumulative Total (' + annual.overall.daysCount + ' Days)</div>' +
      '<div class="overall-banner-grand">' + E.formatINR(annual.overall.grandTotalAmt) + '</div>' +
      '<div class="overall-banner-sub">' +
        '<span>MS: ' + E.formatLitres(annual.overall.msVol) + ' L (' + E.formatINR(annual.overall.msAmt) + ')</span>' +
        '<span>HSD: ' + E.formatLitres(annual.overall.hsdVol) + ' L (' + E.formatINR(annual.overall.hsdAmt) + ')</span>' +
        '<span>Combined Fuel: ' + E.formatLitres(annual.overall.totalFuelVol) + ' L</span>' +
      '</div>';

    annualContainer.innerHTML = annual.years
      .map(function (y) {
        return buildReportCardHtml('Year ' + y.year, y);
      })
      .join('');
  }

  function buildReportCardHtml(title, item) {
    return (
      '<div class="report-card">' +
        '<div class="report-card-head">' +
          '<span class="report-period">' + escapeHtml(title) + '</span>' +
          '<span class="report-days-pill">' + item.daysCount + ' day(s)</span>' +
        '</div>' +
        '<div class="report-metrics-grid">' +
          '<div class="report-metric-box ms-box">' +
            '<div class="report-metric-label">Petrol (MS)</div>' +
            '<div class="report-metric-vol">' + E.formatLitres(item.msVol) + ' L</div>' +
            '<div class="report-metric-amt">' + E.formatINR(item.msAmt) + '</div>' +
          '</div>' +
          '<div class="report-metric-box hsd-box">' +
            '<div class="report-metric-label">Diesel (HSD)</div>' +
            '<div class="report-metric-vol">' + E.formatLitres(item.hsdVol) + ' L</div>' +
            '<div class="report-metric-amt">' + E.formatINR(item.hsdAmt) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="report-total-strip">' +
          '<span class="report-total-fuel">Total Fuel: ' + E.formatLitres(item.totalFuelVol) + ' L</span>' +
          '<span class="report-total-amt">' + E.formatINR(item.grandTotalAmt) + '</span>' +
        '</div>' +
      '</div>'
    );
  }

  function openSettingsModal() {
    var cfg = S.getConfig();
    document.getElementById('cfgClientId').value = cfg.clientId;
    document.getElementById('cfgSheetId').value = cfg.spreadsheetId;
    updateSettingsSyncInfo(
      !S.isConfigured() ? 'Not configured yet' : (S.hasValidToken() ? 'Signed in' : 'Ready — tap Sign In & Sync')
    );
    openModal('settingsModal');
  }

  function renderAllViews() {
    renderLedgerView();
    renderRecordsView();
    renderReportsView();
  }

  function bindGlobalEvents() {
    document.querySelectorAll('.nav-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-tab');
        state.activeTab = target;

        document.querySelectorAll('.nav-tab').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-tab') === target);
        });
        document.querySelectorAll('.tab-view').forEach(function (v) {
          v.classList.toggle('active', v.id === 'view-' + target);
        });

        if (target === 'records') renderRecordsView();
        if (target === 'reports') renderReportsView();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
    });

    document.getElementById('openSettingsBtn').addEventListener('click', openSettingsModal);
    document.getElementById('syncStatusBtn').addEventListener('click', function () {
      if (!S.isConfigured()) {
        openSettingsModal();
      } else {
        handleSignInAndSync();
      }
    });
    document.getElementById('bannerSyncNowBtn').addEventListener('click', handleSignInAndSync);

    document.getElementById('ledgerDateInput').addEventListener('change', function (e) {
      if (state.draft && state.draft.isFirstDay) {
        state.draft.date = e.target.value;
        S.saveDraft(state.draft);
      }
    });

    var msPriceEl = document.getElementById('msPriceInput');
    var hsdPriceEl = document.getElementById('hsdPriceInput');

    msPriceEl.addEventListener('input', function (e) {
      e.target.value = sanitizeDecimalInput(e.target.value);
      state.draft.msPrice = e.target.value;
      S.saveDraft(state.draft);
      recalculateLiveLedgerUI();
    });

    hsdPriceEl.addEventListener('input', function (e) {
      e.target.value = sanitizeDecimalInput(e.target.value);
      state.draft.hsdPrice = e.target.value;
      S.saveDraft(state.draft);
      recalculateLiveLedgerUI();
    });

    document.getElementById('unlockMsPriceBtn').addEventListener('click', function () {
      msPriceEl.readOnly = false;
      msPriceEl.focus();
      msPriceEl.select();
      document.getElementById('msPriceHint').textContent = 'New rate will carry forward';
    });

    document.getElementById('unlockHsdPriceBtn').addEventListener('click', function () {
      hsdPriceEl.readOnly = false;
      hsdPriceEl.focus();
      hsdPriceEl.select();
      document.getElementById('hsdPriceHint').textContent = 'New rate will carry forward';
    });

    document.getElementById('view-ledger').addEventListener('input', function (e) {
      var target = e.target;
      if (!target.classList.contains('meter-input')) return;
      var nozzleId = target.getAttribute('data-nozzle');
      var field = target.getAttribute('data-field');
      target.value = sanitizeDecimalInput(target.value);
      state.draft.nozzles[nozzleId][field] = target.value;
      S.saveDraft(state.draft);
      recalculateLiveLedgerUI();
    });

    document.getElementById('finishDayBtn').addEventListener('click', handleFinishDayClick);
    document.getElementById('confirmSaveDayBtn').addEventListener('click', handleConfirmSaveDay);

    document.getElementById('calPrevMonthBtn').addEventListener('click', function () {
      state.calMonth -= 1;
      if (state.calMonth < 1) {
        state.calMonth = 12;
        state.calYear -= 1;
      }
      renderRecordsView();
    });

    document.getElementById('calNextMonthBtn').addEventListener('click', function () {
      state.calMonth += 1;
      if (state.calMonth > 12) {
        state.calMonth = 1;
        state.calYear += 1;
      }
      renderRecordsView();
    });

    document.getElementById('view-records').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-record-date]');
      if (!btn) return;
      openRecordDetail(btn.getAttribute('data-record-date'));
    });

    document.getElementById('closeRecordModalBtn').addEventListener('click', function () {
      state.isEditUnlocked = false;
      closeModal('recordDetailModal');
    });

    document.getElementById('priceCarrySingleBtn').addEventListener('click', function () {
      if (state.pendingEditDraft) {
        executeCascadingEditSave(state.pendingEditDraft, 'single');
        state.pendingEditDraft = null;
      }
    });

    document.getElementById('priceCarryForwardBtn').addEventListener('click', function () {
      if (state.pendingEditDraft) {
        executeCascadingEditSave(state.pendingEditDraft, 'carry_forward');
        state.pendingEditDraft = null;
      }
    });

    document.querySelectorAll('.segment-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var mode = btn.getAttribute('data-report');
        state.activeReportTab = mode;
        document.querySelectorAll('.segment-btn').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-report') === mode);
        });
        document.getElementById('reportMonthlyPanel').classList.toggle('hidden', mode !== 'monthly');
        document.getElementById('reportAnnualPanel').classList.toggle('hidden', mode !== 'annual');
      });
    });

    document.getElementById('reportYearSelect').addEventListener('change', function (e) {
      state.selectedReportYear = parseInt(e.target.value, 10);
      renderReportsView();
    });

    document.getElementById('saveConfigBtn').addEventListener('click', function () {
      var clientId = document.getElementById('cfgClientId').value.trim();
      var sheetId = document.getElementById('cfgSheetId').value.trim();
      if (!clientId || !sheetId) {
        showToast('Please enter both Client ID and Spreadsheet ID.');
        return;
      }
      var saved = S.saveConfig(clientId, sheetId);
      document.getElementById('cfgSheetId').value = saved.spreadsheetId;
      updateSyncBadge('signed_out', 'Sign In');
      updateSettingsSyncInfo('Saved — tap Sign In & Sync');
      showToast('Connection details saved! Now tap Sign In & Sync.');
    });

    document.getElementById('googleSignInBtn').addEventListener('click', handleSignInAndSync);
    document.getElementById('pullFromDriveBtn').addEventListener('click', handlePullFromDrive);
    document.getElementById('pushToDriveBtn').addEventListener('click', handlePushToDrive);

    document.getElementById('googleSignOutBtn').addEventListener('click', function () {
      S.signOut();
      showToast('Signed out of Google Drive.');
    });

    document.getElementById('installPwaBtn').addEventListener('click', async function () {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
    });

    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });
  }
})();
