/* ============================================================================
 * Fuel Ledger — Google OAuth 2.0 & Sheets API v4 Sync Layer (sheets-sync.js) v3
 * Client-side GIS Token Client | Atomic batch updates | Offline local cache
 * ========================================================================== */
(function (global) {
  'use strict';

  var STORAGE_KEYS = {
    CONFIG: 'fuel_ledger_config_v1',
    RECORDS: 'fuel_ledger_records_v1',
    DIRTY: 'fuel_ledger_dirty_v1',
    DRAFT: 'fuel_ledger_draft_v1',
    LAST_SYNC: 'fuel_ledger_last_sync_v1'
  };

  var SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
  var SHEETS_BASE_URL = 'https://sheets.googleapis.com/v4/spreadsheets/';

  var tokenClient = null;
  var accessToken = null;
  var tokenExpiresAt = 0;
  var pendingTokenResolve = null;
  var pendingTokenReject = null;
  var statusListener = null;

  function extractSpreadsheetId(rawInput) {
    var trimmed = String(rawInput || '').trim();
    if (!trimmed) return '';
    var match = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(trimmed);
    return match ? match[1] : trimmed;
  }

  function getConfig() {
    try {
      var raw = localStorage.getItem(STORAGE_KEYS.CONFIG);
      if (!raw) return { clientId: '', spreadsheetId: '' };
      var parsed = JSON.parse(raw);
      return {
        clientId: String(parsed.clientId || '').trim(),
        spreadsheetId: extractSpreadsheetId(parsed.spreadsheetId || '')
      };
    } catch (err) {
      return { clientId: '', spreadsheetId: '' };
    }
  }

  function saveConfig(clientId, spreadsheetIdInput) {
    var clean = {
      clientId: String(clientId || '').trim(),
      spreadsheetId: extractSpreadsheetId(spreadsheetIdInput)
    };
    localStorage.setItem(STORAGE_KEYS.CONFIG, JSON.stringify(clean));
    tokenClient = null;
    accessToken = null;
    tokenExpiresAt = 0;
    return clean;
  }

  function isConfigured() {
    var cfg = getConfig();
    return Boolean(cfg.clientId && cfg.spreadsheetId);
  }

  function getCachedRecords() {
    try {
      var raw = localStorage.getItem(STORAGE_KEYS.RECORDS);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      var normalized = [];
      for (var i = 0; i < parsed.length; i++) {
        var rec = global.LedgerEngine.normalizeStoredRecord(parsed[i]);
        if (rec) normalized.push(rec);
      }
      return global.LedgerEngine.sortRecordsByDate(normalized);
    } catch (err) {
      return [];
    }
  }

  function setCachedRecords(records) {
    var sorted = global.LedgerEngine.sortRecordsByDate(records || []);
    localStorage.setItem(STORAGE_KEYS.RECORDS, JSON.stringify(sorted));
    return sorted;
  }

  function isDirty() {
    return localStorage.getItem(STORAGE_KEYS.DIRTY) === 'true';
  }

  function setDirty(flag) {
    localStorage.setItem(STORAGE_KEYS.DIRTY, flag ? 'true' : 'false');
  }

  function getLastSyncTime() {
    return localStorage.getItem(STORAGE_KEYS.LAST_SYNC) || '';
  }

  function markSyncedNow() {
    setDirty(false);
    localStorage.setItem(STORAGE_KEYS.LAST_SYNC, new Date().toLocaleString('en-IN'));
  }

  function saveDraft(draftObj) {
    try {
      localStorage.setItem(STORAGE_KEYS.DRAFT, JSON.stringify(draftObj));
    } catch (err) {
      // Ignore storage quota errors on transient drafts
    }
  }

  function getDraft() {
    try {
      var raw = localStorage.getItem(STORAGE_KEYS.DRAFT);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.nozzles || !parsed.nozzles.P4 || !parsed.nozzles.D3) {
        return null;
      }
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function clearDraft() {
    localStorage.removeItem(STORAGE_KEYS.DRAFT);
  }

  function emitStatus(status, detail) {
    if (typeof statusListener === 'function') {
      statusListener(status, detail || '');
    }
  }

  function onStatusChange(fn) {
    statusListener = fn;
  }

  function hasValidToken() {
    return Boolean(accessToken && Date.now() < (tokenExpiresAt - 30000));
  }

  function initTokenClient() {
    var cfg = getConfig();
    if (!cfg.clientId) {
      throw new Error('Google OAuth Client ID is not configured yet.');
    }
    if (!global.google || !global.google.accounts || !global.google.accounts.oauth2) {
      throw new Error('Google Sign-In library is still loading or you are offline.');
    }

    if (!tokenClient) {
      tokenClient = global.google.accounts.oauth2.initTokenClient({
        client_id: cfg.clientId,
        scope: SHEETS_SCOPE,
        callback: function (resp) {
          if (resp && resp.error) {
            var errMsg = resp.error_description || resp.error;
            if (pendingTokenReject) {
              pendingTokenReject(new Error('Google Sign-In failed: ' + errMsg));
            }
          } else if (resp && resp.access_token) {
            accessToken = resp.access_token;
            var expiresInSec = Number(resp.expires_in) || 3500;
            tokenExpiresAt = Date.now() + (expiresInSec * 1000);
            if (pendingTokenResolve) {
              pendingTokenResolve(accessToken);
            }
          }
          pendingTokenResolve = null;
          pendingTokenReject = null;
        },
        error_callback: function (err) {
          var msg = (err && err.message) ? err.message : 'Sign-in popup closed or blocked.';
          if (pendingTokenReject) {
            pendingTokenReject(new Error(msg));
          }
          pendingTokenResolve = null;
          pendingTokenReject = null;
        }
      });
    }

    return tokenClient;
  }

  function signIn(promptMode) {
    return new Promise(function (resolve, reject) {
      if (!navigator.onLine) {
        emitStatus('offline', 'No internet connection');
        reject(new Error('You are currently offline. Connect to the internet to sign in.'));
        return;
      }

      try {
        var client = initTokenClient();
        pendingTokenResolve = resolve;
        pendingTokenReject = reject;
        client.requestAccessToken({ prompt: promptMode === undefined ? 'select_account' : promptMode });
      } catch (err) {
        reject(err);
      }
    });
  }

  function signOut() {
    if (accessToken && global.google && global.google.accounts && global.google.accounts.oauth2) {
      global.google.accounts.oauth2.revoke(accessToken, function () {});
    }
    accessToken = null;
    tokenExpiresAt = 0;
    emitStatus('signed_out', 'Signed out');
  }

  async function sheetsFetch(pathSuffix, options) {
    var cfg = getConfig();
    if (!cfg.spreadsheetId) {
      throw new Error('Spreadsheet ID is missing in Settings.');
    }
    if (!navigator.onLine) {
      emitStatus('offline', 'Offline mode');
      throw new Error('OFFLINE');
    }
    if (!hasValidToken()) {
      emitStatus('signed_out', 'Session expired — tap Sync to sign in');
      throw new Error('AUTH_REQUIRED');
    }

    var opts = options || {};
    var headers = Object.assign({
      'Authorization': 'Bearer ' + accessToken,
      'Content-Type': 'application/json'
    }, opts.headers || {});

    var response = await fetch(SHEETS_BASE_URL + encodeURIComponent(cfg.spreadsheetId) + pathSuffix, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });

    if (response.status === 401) {
      accessToken = null;
      tokenExpiresAt = 0;
      emitStatus('signed_out', 'Session expired — sign in again');
      throw new Error('AUTH_REQUIRED');
    }

    if (!response.ok) {
      var errText = '';
      try {
        var errJson = await response.json();
        errText = (errJson.error && errJson.error.message) ? errJson.error.message : response.statusText;
      } catch (e) {
        errText = response.statusText;
      }
      throw new Error('Google Sheets error (' + response.status + '): ' + errText);
    }

    return response.json();
  }

  async function ensureHeaderRow() {
    var tab = global.LedgerEngine.SHEET_TAB_NAME;
    var expected = global.LedgerEngine.SHEET_HEADERS;
    var range = encodeURIComponent(tab + '!A1:AN1');
    var data = await sheetsFetch('/values/' + range);
    var firstRow = (data && Array.isArray(data.values) && data.values[0]) ? data.values[0] : [];

    var needsUpdate = firstRow.length < expected.length;
    if (!needsUpdate) {
      for (var i = 0; i < expected.length; i++) {
        if (String(firstRow[i] || '').trim() !== expected[i]) {
          needsUpdate = true;
          break;
        }
      }
    }

    if (needsUpdate) {
      await sheetsFetch('/values/' + range + '?valueInputOption=RAW', {
        method: 'PUT',
        body: {
          range: tab + '!A1:AN1',
          majorDimension: 'ROWS',
          values: [expected.slice()]
        }
      });
    }
  }

  async function fetchAllRecords() {
    emitStatus('syncing', 'Loading ledger from Drive...');
    try {
      await ensureHeaderRow();
      var tab = global.LedgerEngine.SHEET_TAB_NAME;
      var range = encodeURIComponent(tab + '!A2:AN');
      var data = await sheetsFetch('/values/' + range + '?valueRenderOption=UNFORMATTED_VALUE');
      var rows = (data && Array.isArray(data.values)) ? data.values : [];

      var parsed = [];
      for (var i = 0; i < rows.length; i++) {
        var rec = global.LedgerEngine.rowToRecord(rows[i]);
        if (rec) parsed.push(rec);
      }

      var sorted = setCachedRecords(parsed);
      markSyncedNow();
      emitStatus('synced', 'Synced with Drive');
      return sorted;
    } catch (err) {
      if (err.message !== 'OFFLINE' && err.message !== 'AUTH_REQUIRED') {
        emitStatus('error', err.message);
      }
      throw err;
    }
  }

  async function writeNewRecord(allRecordsAfterAdd, newRecordIndex) {
    setCachedRecords(allRecordsAfterAdd);

    if (!navigator.onLine || !hasValidToken()) {
      setDirty(true);
      emitStatus(navigator.onLine ? 'signed_out' : 'offline', 'Saved on phone — pending Drive sync');
      return { synced: false };
    }

    emitStatus('syncing', 'Saving to Drive...');
    try {
      await ensureHeaderRow();
      var tab = global.LedgerEngine.SHEET_TAB_NAME;
      var sheetRowNumber = newRecordIndex + 2;
      var rowRange = tab + '!A' + sheetRowNumber + ':AN' + sheetRowNumber;
      var rowValues = global.LedgerEngine.recordToRow(allRecordsAfterAdd[newRecordIndex]);

      await sheetsFetch('/values/' + encodeURIComponent(rowRange) + '?valueInputOption=RAW', {
        method: 'PUT',
        body: {
          range: rowRange,
          majorDimension: 'ROWS',
          values: [rowValues]
        }
      });

      markSyncedNow();
      emitStatus('synced', 'Synced with Drive');
      return { synced: true };
    } catch (err) {
      setDirty(true);
      if (err.message !== 'OFFLINE' && err.message !== 'AUTH_REQUIRED') {
        emitStatus('error', 'Saved locally; sync failed');
      }
      return { synced: false, error: err.message };
    }
  }

  async function batchUpdateRecords(allRecords, modifiedIndices) {
    setCachedRecords(allRecords);

    if (!navigator.onLine || !hasValidToken()) {
      setDirty(true);
      emitStatus(navigator.onLine ? 'signed_out' : 'offline', 'Updated on phone — pending Drive sync');
      return { synced: false };
    }

    emitStatus('syncing', 'Syncing ' + modifiedIndices.length + ' updated day(s)...');
    try {
      await ensureHeaderRow();
      var tab = global.LedgerEngine.SHEET_TAB_NAME;
      var batchData = [];

      for (var i = 0; i < modifiedIndices.length; i++) {
        var idx = modifiedIndices[i];
        var sheetRow = idx + 2;
        batchData.push({
          range: tab + '!A' + sheetRow + ':AN' + sheetRow,
          majorDimension: 'ROWS',
          values: [global.LedgerEngine.recordToRow(allRecords[idx])]
        });
      }

      await sheetsFetch('/values:batchUpdate', {
        method: 'POST',
        body: {
          valueInputOption: 'RAW',
          data: batchData
        }
      });

      markSyncedNow();
      emitStatus('synced', 'Synced with Drive');
      return { synced: true };
    } catch (err) {
      setDirty(true);
      if (err.message !== 'OFFLINE' && err.message !== 'AUTH_REQUIRED') {
        emitStatus('error', 'Saved locally; batch sync failed');
      }
      return { synced: false, error: err.message };
    }
  }

  async function pushAllCachedToDrive() {
    var records = getCachedRecords();
    emitStatus('syncing', 'Syncing all records to Drive...');

    try {
      await ensureHeaderRow();
      var tab = global.LedgerEngine.SHEET_TAB_NAME;

      await sheetsFetch('/values/' + encodeURIComponent(tab + '!A2:AN') + ':clear', {
        method: 'POST',
        body: {}
      });

      if (records.length > 0) {
        var allRows = records.map(function (r) {
          return global.LedgerEngine.recordToRow(r);
        });
        var lastRow = records.length + 1;
        var fullRange = tab + '!A2:AN' + lastRow;

        await sheetsFetch('/values/' + encodeURIComponent(fullRange) + '?valueInputOption=RAW', {
          method: 'PUT',
          body: {
            range: fullRange,
            majorDimension: 'ROWS',
            values: allRows
          }
        });
      }

      markSyncedNow();
      emitStatus('synced', 'Synced with Drive');
      return records;
    } catch (err) {
      if (err.message !== 'OFFLINE' && err.message !== 'AUTH_REQUIRED') {
        emitStatus('error', err.message);
      }
      throw err;
    }
  }

  global.SheetsSync = Object.freeze({
    extractSpreadsheetId: extractSpreadsheetId,
    getConfig: getConfig,
    saveConfig: saveConfig,
    isConfigured: isConfigured,
    getCachedRecords: getCachedRecords,
    setCachedRecords: setCachedRecords,
    isDirty: isDirty,
    setDirty: setDirty,
    getLastSyncTime: getLastSyncTime,
    saveDraft: saveDraft,
    getDraft: getDraft,
    clearDraft: clearDraft,
    onStatusChange: onStatusChange,
    hasValidToken: hasValidToken,
    signIn: signIn,
    signOut: signOut,
    fetchAllRecords: fetchAllRecords,
    writeNewRecord: writeNewRecord,
    batchUpdateRecords: batchUpdateRecords,
    pushAllCachedToDrive: pushAllCachedToDrive
  });
})(window);
