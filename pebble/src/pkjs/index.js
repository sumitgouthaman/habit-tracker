// PebbleKit JS companion for Habit Tracker

var Clay = require('@rebble/clay');
var clayConfig = require('./config');
var customClay = require('./custom-clay');
var logic = require('./habitLogic');
var clay = new Clay(clayConfig, customClay, { autoHandleEvents: false });

var CONFIG_KEY = 'habit_tracker_config';
var OWNER_MAP_KEY = 'habit_tracker_owner_map';
var MAX_WATCH_HABITS = 24;
var FIREBASE_API_KEY = 'AIzaSyA2H2APerJH9BQnDIhv0JGaYTNoNWRn-1E';
var FIRESTORE_RESOURCE_ROOT = 'projects/habittracker-b6ec8/databases/(default)/documents';
var FIRESTORE_DOCS_ROOT = 'https://firestore.googleapis.com/v1/' + FIRESTORE_RESOURCE_ROOT;
var FIRESTORE_BASE = FIRESTORE_DOCS_ROOT + '/users/';
var MAX_TX_ATTEMPTS = 5;

var ACTIVE_HABITS_QUERY_BODY = JSON.stringify({
  structuredQuery: {
    from: [{ collectionId: 'habits' }],
    where: {
      fieldFilter: {
        field: { fieldPath: 'archived' },
        op: 'EQUAL',
        value: { booleanValue: false }
      }
    }
  }
});

var s_currentDayOffset = 0;
var s_postUpdateSyncTimer = null;
var s_updateQueue = [];
var s_updateInFlight = false;

function getConfig() {
  try {
    var raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveConfig(cfg) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch (e) {
    console.error('Error saving config:', e);
  }
}

function getOwnerMap() {
  try {
    var raw = localStorage.getItem(OWNER_MAP_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

function saveOwnerMap(map) {
  try {
    localStorage.setItem(OWNER_MAP_KEY, JSON.stringify(map));
  } catch (e) {
    console.error('Error saving owner map:', e);
  }
}

function resolveUserEmail(cfg, idToken) {
  var fromJwt = logic.extractEmailFromIdToken(idToken);
  if (fromJwt) {
    if (cfg && cfg.userEmail !== fromJwt) {
      cfg.userEmail = fromJwt;
      saveConfig(cfg);
    }
    return fromJwt;
  }
  return (cfg && cfg.userEmail) ? String(cfg.userEmail).trim().toLowerCase() : '';
}

function invalidateCachedToken() {
  var cfg = getConfig();
  cfg.idToken = null;
  cfg.tokenExpiry = 0;
  saveConfig(cfg);
}

// Automatically refresh Firebase ID token using refresh_token
function getValidToken(forceRefresh, callback) {
  if (typeof forceRefresh === 'function') {
    callback = forceRefresh;
    forceRefresh = false;
  }

  var cfg = getConfig();
  if (!cfg.userId) {
    callback(null, null, '');
    return;
  }

  var now = Date.now();
  if (!forceRefresh && cfg.idToken && cfg.tokenExpiry && now < cfg.tokenExpiry) {
    callback(cfg.userId, cfg.idToken, resolveUserEmail(cfg, cfg.idToken));
    return;
  }

  if (!cfg.refreshToken) {
    var usableToken = (cfg.idToken && cfg.tokenExpiry && now < cfg.tokenExpiry) ? cfg.idToken : null;
    callback(cfg.userId, usableToken, resolveUserEmail(cfg, usableToken));
    return;
  }

  var url = 'https://securetoken.googleapis.com/v1/token?key=' + FIREBASE_API_KEY;
  var xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');

  xhr.onload = function () {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var res = JSON.parse(xhr.responseText);
        cfg.idToken = res.id_token;
        if (res.refresh_token) {
          cfg.refreshToken = res.refresh_token;
        }
        cfg.tokenExpiry = Date.now() + (50 * 60 * 1000);
        var email = resolveUserEmail(cfg, cfg.idToken);
        saveConfig(cfg);
        console.log('Firebase ID token refreshed successfully');
        callback(cfg.userId, cfg.idToken, email);
        return;
      } catch (e) {
        console.error('Failed to parse token response:', e);
      }
    }
    callback(cfg.userId, null, cfg.userEmail || '');
  };

  xhr.onerror = function () {
    console.error('Network error during token refresh');
    callback(cfg.userId, null, cfg.userEmail || '');
  };

  xhr.send('grant_type=refresh_token&refresh_token=' + encodeURIComponent(cfg.refreshToken));
}

function sendHabitsToWatch(habits, index) {
  if (!habits || habits.length === 0) {
    Pebble.sendAppMessage({ HabitCount: 0 });
    return;
  }

  if (index >= habits.length) {
    return;
  }

  var item = habits[index];
  var dict = {
    HabitCount: habits.length,
    HabitIndex: index,
    HabitId: item.id,
    HabitTitle: item.title,
    HabitType: item.type,
    HabitTarget: item.target,
    HabitValue: item.value,
    HabitCompleted: item.completed ? 1 : 0,
    HabitDerived: item.derived ? 1 : 0,
    HabitShared: item.shared ? 1 : 0,
    HabitReadOnly: item.readOnly ? 1 : 0,
    HabitOwner: item.owner || '',
    HabitIncrements: item.increments || '1'
  };

  Pebble.sendAppMessage(dict, function () {
    sendHabitsToWatch(habits, index + 1);
  }, function (e) {
    console.error('Failed to send habit ' + index + ' to watch:', JSON.stringify(e));
    setTimeout(function () {
      Pebble.sendAppMessage(dict, function () {
        sendHabitsToWatch(habits, index + 1);
      });
    }, 500);
  });
}

function finalizeAndSendHabits(userId, ownHabits, sharedHabits) {
  var combined = ownHabits.concat(sharedHabits || []).slice(0, MAX_WATCH_HABITS);
  var ownerMap = {};
  for (var i = 0; i < combined.length; i++) {
    var h = combined[i];
    ownerMap[h.id] = {
      ownerId: h.ownerId || userId,
      habitId: h.realHabitId || h.id,
      anyShared: !!(h.anyShared || h.shared)
    };
  }
  saveOwnerMap(ownerMap);

  if (combined.length > 0) {
    sendHabitsToWatch(combined, 0);
  } else {
    Pebble.sendAppMessage({ HabitCount: 0 });
  }
}

function fetchSharedHabitsFromFirestore(userId, userEmail, idToken, evalDate, ownHabits) {
  if (!userEmail) {
    finalizeAndSendHabits(userId, ownHabits, []);
    return;
  }

  var usedIds = {};
  for (var i = 0; i < ownHabits.length; i++) {
    usedIds[ownHabits[i].id] = true;
  }

  var url = FIRESTORE_DOCS_ROOT + ':runQuery';
  var xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', 'application/json');
  if (idToken) {
    xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);
  }

  xhr.onload = function () {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var sharedHabits = logic.parseSharedFirestoreHabits(
          xhr.responseText,
          evalDate,
          userId,
          userEmail,
          usedIds
        );
        finalizeAndSendHabits(userId, ownHabits, sharedHabits);
        return;
      } catch (err) {
        console.error('Error parsing shared habits response:', err);
      }
    } else {
      console.log('Shared habits query returned status ' + xhr.status + '; continuing with personal habits');
    }
    finalizeAndSendHabits(userId, ownHabits, []);
  };

  xhr.onerror = function () {
    console.log('Network error on shared habits query; continuing with personal habits');
    finalizeAndSendHabits(userId, ownHabits, []);
  };

  xhr.send(logic.buildSharedHabitsQueryBody(userEmail));
}

function fetchHabitsFromFirestore(userId, idToken, userEmail, targetDate, allowRetry) {
  var url = FIRESTORE_BASE + encodeURIComponent(userId) + ':runQuery';
  var xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', 'application/json');
  if (idToken) {
    xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);
  }

  xhr.onload = function () {
    if (xhr.status === 401 && allowRetry) {
      invalidateCachedToken();
      getValidToken(true, function (uid, freshToken, freshEmail) {
        if (uid && freshToken) {
          fetchHabitsFromFirestore(uid, freshToken, freshEmail, targetDate, false);
        } else {
          Pebble.sendAppMessage({ SyncStatus: -1 });
        }
      });
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var evalDate = targetDate || new Date();
        var ownHabits = logic.parseFirestoreHabits(xhr.responseText, evalDate);
        fetchSharedHabitsFromFirestore(userId, userEmail, idToken, evalDate, ownHabits);
        return;
      } catch (err) {
        console.error('Error parsing Firestore response:', err);
      }
    }
    Pebble.sendAppMessage({ SyncStatus: -1 });
  };

  xhr.onerror = function () {
    console.error('Firestore network error');
    Pebble.sendAppMessage({ SyncStatus: -1 });
  };

  xhr.send(ACTIVE_HABITS_QUERY_BODY);
}

function sendReminderResultToWatch(count, retriesLeft) {
  var left = (typeof retriesLeft === 'number') ? retriesLeft : 2;
  Pebble.sendAppMessage({ ReminderResult: count }, function () {
    console.log('Sent ReminderResult=' + count + ' to watch');
  }, function (e) {
    console.error('Failed to send ReminderResult:', JSON.stringify(e));
    if (left > 0) {
      setTimeout(function () {
        sendReminderResultToWatch(count, left - 1);
      }, 500);
    }
  });
}

function sendReminderConfigToWatch(cfg, doneCallback) {
  var dict = {
    ReminderEnabled: cfg.reminderEnabled ? 1 : 0,
    ReminderHour: (typeof cfg.reminderHour === 'number') ? cfg.reminderHour : 9,
    ReminderMinute: (typeof cfg.reminderMinute === 'number') ? cfg.reminderMinute : 0
  };
  Pebble.sendAppMessage(dict, function () {
    if (doneCallback) doneCallback();
  }, function (e) {
    console.error('Failed to send ReminderConfig:', JSON.stringify(e));
    setTimeout(function () {
      Pebble.sendAppMessage(dict, function () {
        if (doneCallback) doneCallback();
      }, function () {
        if (doneCallback) doneCallback();
      });
    }, 500);
  });
}

function runReminderCheckRequest(userId, idToken, allowRetry) {
  var url = FIRESTORE_BASE + encodeURIComponent(userId) + ':runQuery';
  var xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);

  xhr.onload = function () {
    if (xhr.status === 401 && allowRetry) {
      invalidateCachedToken();
      getValidToken(true, function (uid, freshToken) {
        if (uid && freshToken) {
          runReminderCheckRequest(uid, freshToken, false);
        } else {
          sendReminderResultToWatch(-1, 2);
        }
      });
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var habits = logic.parseFirestoreHabits(xhr.responseText, new Date());
        var incompleteCount = 0;
        for (var i = 0; i < habits.length; i++) {
          var h = habits[i];
          if (h.type === 0 && h.target > 0 && !h.completed) {
            incompleteCount++;
          }
        }
        console.log('Reminder check: ' + incompleteCount + ' incomplete daily habits');
        sendReminderResultToWatch(incompleteCount, 2);
        return;
      } catch (err) {
        console.error('Reminder check parse error:', err);
      }
    } else {
      console.error('Reminder check HTTP error:', xhr.status);
    }
    sendReminderResultToWatch(-1, 2);
  };

  xhr.onerror = function () {
    console.error('Reminder check network error');
    sendReminderResultToWatch(-1, 2);
  };

  xhr.send(ACTIVE_HABITS_QUERY_BODY);
}

function checkReminderFromFirestore() {
  getValidToken(false, function (userId, idToken) {
    if (!userId || !idToken) {
      console.log('Reminder check skipped: user not authenticated');
      sendReminderResultToWatch(-1, 2);
      return;
    }
    runReminderCheckRequest(userId, idToken, true);
  });
}

function schedulePostUpdateSync() {
  if (s_postUpdateSyncTimer) {
    clearTimeout(s_postUpdateSyncTimer);
  }
  s_postUpdateSyncTimer = setTimeout(function () {
    s_postUpdateSyncTimer = null;
    syncHabits(s_currentDayOffset);
  }, 400);
}

function finishQueuedUpdate() {
  s_updateInFlight = false;
  processNextQueuedUpdate();
}

function sendCommitRequest(idToken, commitBody, onAuthRetry, onDone) {
  var url = FIRESTORE_DOCS_ROOT + ':commit';
  var xhr = new XMLHttpRequest();
  xhr.open('POST', url, true);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);

  xhr.onload = function () {
    if (xhr.status === 401 && onAuthRetry) {
      onAuthRetry();
      return;
    }
    onDone(xhr.status, xhr.responseText);
  };

  xhr.onerror = function () {
    onDone(0, 'network error');
  };

  xhr.send(commitBody);
}

function commitDirectLog(userId, idToken, userEmail, targetOwnerId, realHabitId, docResourceName, item, allowAuthRetry) {
  var body = logic.buildLogCommitBody(
    docResourceName,
    item.periodKey,
    item.value,
    item.targetCount,
    userEmail,
    { exists: true }
  );

  sendCommitRequest(
    idToken,
    body,
    allowAuthRetry ? function () {
      invalidateCachedToken();
      getValidToken(true, function (uid, freshToken, freshEmail) {
        if (uid && freshToken) {
          commitDirectLog(uid, freshToken, freshEmail, targetOwnerId, realHabitId, docResourceName, item, false);
        } else {
          Pebble.sendAppMessage({ SyncStatus: -2 });
          finishQueuedUpdate();
        }
      });
    } : null,
    function (status, responseText) {
      if (status >= 200 && status < 300) {
        console.log('Successfully committed habit ' + realHabitId + ' on Firestore');
        schedulePostUpdateSync();
      } else {
        console.error('Failed to commit habit on Firestore: ' + status + ' ' + responseText);
        Pebble.sendAppMessage({ SyncStatus: -2 });
      }
      finishQueuedUpdate();
    }
  );
}

function runTransactionalIncrement(userId, idToken, userEmail, targetOwnerId, realHabitId, docResourceName, item, attemptsLeft, allowAuthRetry) {
  var getUrl = FIRESTORE_BASE + encodeURIComponent(targetOwnerId) + '/habits/' + encodeURIComponent(realHabitId);
  var xhr = new XMLHttpRequest();
  xhr.open('GET', getUrl, true);
  xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);

  xhr.onload = function () {
    if (xhr.status === 401 && allowAuthRetry) {
      invalidateCachedToken();
      getValidToken(true, function (uid, freshToken, freshEmail) {
        if (uid && freshToken) {
          runTransactionalIncrement(uid, freshToken, freshEmail, targetOwnerId, realHabitId, docResourceName, item, attemptsLeft, false);
        } else {
          Pebble.sendAppMessage({ SyncStatus: -2 });
          finishQueuedUpdate();
        }
      });
      return;
    }

    if (xhr.status === 403 || xhr.status === 404) {
      console.error('Transactional read denied/missing for habit ' + realHabitId + ': ' + xhr.status);
      Pebble.sendAppMessage({ SyncStatus: -2 });
      schedulePostUpdateSync();
      finishQueuedUpdate();
      return;
    }

    if (xhr.status < 200 || xhr.status >= 300) {
      console.error('Transactional read failed for habit ' + realHabitId + ': ' + xhr.status + ' ' + xhr.responseText);
      Pebble.sendAppMessage({ SyncStatus: -2 });
      finishQueuedUpdate();
      return;
    }

    var tx;
    try {
      tx = logic.computeTransactionalIncrement(xhr.responseText, item.periodKey, item.delta, item.targetCount);
    } catch (err) {
      console.error('Failed to compute transactional increment:', err);
      Pebble.sendAppMessage({ SyncStatus: -2 });
      finishQueuedUpdate();
      return;
    }

    var body = logic.buildLogCommitBody(
      docResourceName,
      item.periodKey,
      tx.nextVal,
      tx.targetCount,
      userEmail,
      { updateTime: tx.updateTime }
    );

    sendCommitRequest(
      idToken,
      body,
      allowAuthRetry ? function () {
        invalidateCachedToken();
        getValidToken(true, function (uid, freshToken, freshEmail) {
          if (uid && freshToken) {
            runTransactionalIncrement(uid, freshToken, freshEmail, targetOwnerId, realHabitId, docResourceName, item, attemptsLeft, false);
          } else {
            Pebble.sendAppMessage({ SyncStatus: -2 });
            finishQueuedUpdate();
          }
        });
      } : null,
      function (status, responseText) {
        if (status >= 200 && status < 300) {
          console.log('Successfully committed transactional increment for ' + realHabitId + ' -> ' + tx.nextVal);
          schedulePostUpdateSync();
          finishQueuedUpdate();
          return;
        }

        var isConflict = (status === 409) ||
          (status === 400 && String(responseText || '').indexOf('FAILED_PRECONDITION') !== -1);
        if (isConflict && attemptsLeft > 1) {
          console.log('Transaction conflict on ' + realHabitId + ', retrying (' + (attemptsLeft - 1) + ' left)');
          runTransactionalIncrement(userId, idToken, userEmail, targetOwnerId, realHabitId, docResourceName, item, attemptsLeft - 1, allowAuthRetry);
          return;
        }

        console.error('Failed transactional commit for ' + realHabitId + ': ' + status + ' ' + responseText);
        Pebble.sendAppMessage({ SyncStatus: -2 });
        finishQueuedUpdate();
      }
    );
  };

  xhr.onerror = function () {
    console.error('Network error while reading habit for transaction');
    Pebble.sendAppMessage({ SyncStatus: -2 });
    finishQueuedUpdate();
  };

  xhr.send();
}

function processNextQueuedUpdate() {
  if (s_updateInFlight || s_updateQueue.length === 0) {
    return;
  }

  s_updateInFlight = true;
  var item = s_updateQueue.shift();

  getValidToken(false, function (userId, idToken, userEmail) {
    if (!userId || !idToken) {
      console.log('Cannot update Firestore: User not authenticated.');
      Pebble.sendAppMessage({ SyncStatus: -2 });
      finishQueuedUpdate();
      return;
    }

    var ownerMap = getOwnerMap();
    var targetInfo = ownerMap[item.watchHabitId] || { ownerId: userId, habitId: item.watchHabitId, anyShared: false };
    var targetOwnerId = targetInfo.ownerId || userId;
    var realHabitId = targetInfo.habitId || item.watchHabitId;
    var docResourceName = FIRESTORE_RESOURCE_ROOT + '/users/' + targetOwnerId + '/habits/' + realHabitId;
    var isSharedHabit = !!(targetInfo.anyShared || targetOwnerId !== userId);
    var useTransaction = isSharedHabit && typeof item.delta === 'number' && item.delta !== 0;

    if (useTransaction) {
      runTransactionalIncrement(userId, idToken, userEmail, targetOwnerId, realHabitId, docResourceName, item, MAX_TX_ATTEMPTS, true);
    } else {
      commitDirectLog(userId, idToken, userEmail, targetOwnerId, realHabitId, docResourceName, item, true);
    }
  });
}

function updateFirestoreLog(habitId, value, targetCount, periodKey, delta) {
  s_updateQueue.push({
    watchHabitId: habitId,
    value: value,
    targetCount: targetCount,
    periodKey: periodKey,
    delta: (typeof delta === 'number') ? delta : 0
  });
  processNextQueuedUpdate();
}

function syncHabits(dayOffset) {
  var offset = (typeof dayOffset === 'number') ? dayOffset : 0;
  s_currentDayOffset = offset;
  var targetDate = new Date();
  if (offset !== 0) {
    targetDate.setDate(targetDate.getDate() + offset);
  }
  console.log('Syncing habits for dayOffset=' + offset + ' (' + logic.formatDate(targetDate) + ')');

  getValidToken(false, function (userId, idToken, userEmail) {
    if (userId && idToken) {
      fetchHabitsFromFirestore(userId, idToken, userEmail, targetDate, true);
    } else if (!userId) {
      console.log('User not authenticated. Displaying sign-in screen on watch.');
      Pebble.sendAppMessage({ HabitCount: 0 });
    } else {
      // Signed in, but token refresh failed (e.g. offline) — keep cached watch habits
      Pebble.sendAppMessage({ SyncStatus: -1 });
    }
  });
}

// ─── Pebble Lifecycle Events ──────────────────────────────────────────────────

Pebble.addEventListener('ready', function () {
  console.log('PebbleKit JS ready for Habit Tracker');
});

Pebble.addEventListener('appmessage', function (e) {
  var dict = e.payload || {};

  if (dict.AppReady !== undefined || dict.DayOffset !== undefined) {
    var offset = (dict.DayOffset !== undefined) ? dict.DayOffset : 0;
    syncHabits(offset);
  }

  if (dict.UpdateHabitId) {
    updateFirestoreLog(
      dict.UpdateHabitId,
      dict.UpdateValue || 0,
      dict.UpdateTarget || 1,
      dict.UpdatePeriodKey || logic.getPeriodKey(new Date(), dict.UpdateType || 0),
      dict.UpdateDelta || 0
    );
  }

  if (dict.CheckReminder !== undefined) {
    checkReminderFromFirestore();
  }

  if (dict.ReminderEnabled !== undefined) {
    var cfg = getConfig();
    cfg.reminderEnabled = !!dict.ReminderEnabled;
    if (typeof dict.ReminderHour === 'number') {
      cfg.reminderHour = Math.max(0, Math.min(23, dict.ReminderHour));
    }
    if (typeof dict.ReminderMinute === 'number') {
      cfg.reminderMinute = Math.max(0, Math.min(59, dict.ReminderMinute));
    }
    saveConfig(cfg);
    console.log('Saved reminder config from watch:', cfg.reminderEnabled, cfg.reminderHour, cfg.reminderMinute);
  }
});

function extractSettingValue(settings, key, defaultVal) {
  if (!settings || !Object.prototype.hasOwnProperty.call(settings, key)) {
    return defaultVal;
  }
  var entry = settings[key];
  if (entry && typeof entry === 'object' && Object.prototype.hasOwnProperty.call(entry, 'value')) {
    return (entry.value !== undefined) ? entry.value : defaultVal;
  }
  return (entry !== undefined) ? entry : defaultVal;
}

Pebble.addEventListener('showConfiguration', function () {
  var cfg = getConfig();
  var remHour = (typeof cfg.reminderHour === 'number') ? cfg.reminderHour : 9;
  var remMinute = (typeof cfg.reminderMinute === 'number') ? cfg.reminderMinute : 0;
  clay.meta.userData = {
    userId: cfg.userId || '',
    reminderEnabled: !!cfg.reminderEnabled,
    reminderHour: remHour,
    reminderMinute: remMinute,
    reminderTime: logic.pad2(remHour) + ':' + logic.pad2(remMinute)
  };
  var url = clay.generateUrl();
  console.log('Opening Clay configuration page');
  Pebble.openURL(url);
});

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) {
    return;
  }

  try {
    var settings = clay.getSettings(e.response, false);
    clay.setSettings({ SyncToken: '', DisconnectAccount: false });

    var existingCfg = getConfig();
    var disconnect = !!extractSettingValue(settings, 'DisconnectAccount', false);
    var rawToken = String(extractSettingValue(settings, 'SyncToken', '') || '').trim();
    var remEnabled = !!extractSettingValue(settings, 'ReminderEnabled', false);
    var remTimeStr = String(extractSettingValue(settings, 'ReminderTime', '') || '');
    var timeParts = logic.parseTimeParts(remTimeStr, existingCfg.reminderHour, existingCfg.reminderMinute);

    if (disconnect) {
      var clearedCfg = {
        reminderEnabled: false,
        reminderHour: 9,
        reminderMinute: 0
      };
      saveConfig(clearedCfg);
      saveOwnerMap({});
      clay.setSettings({ ReminderEnabled: false, ReminderTime: '09:00' });
      console.log('User disconnected from Habit Tracker');
      sendReminderConfigToWatch(clearedCfg, function () {
        Pebble.sendAppMessage({ HabitCount: 0 });
      });
      return;
    }

    if (rawToken) {
      var payload = logic.parseSyncToken(rawToken);
      if (payload && payload.uid && payload.rt) {
        var newCfg = {
          userId: payload.uid,
          userEmail: payload.email ? String(payload.email).trim().toLowerCase() : '',
          refreshToken: payload.rt,
          idToken: null,
          tokenExpiry: 0,
          reminderEnabled: remEnabled,
          reminderHour: timeParts.hour,
          reminderMinute: timeParts.minute,
          updatedAt: Date.now()
        };
        saveConfig(newCfg);
        console.log('Received auth credentials for user:', newCfg.userId);
        sendReminderConfigToWatch(newCfg, function () {
          syncHabits();
        });
        return;
      }
      console.error('Invalid Pebble Sync Token format');
    }

    existingCfg.reminderEnabled = remEnabled;
    existingCfg.reminderHour = timeParts.hour;
    existingCfg.reminderMinute = timeParts.minute;
    existingCfg.updatedAt = Date.now();
    saveConfig(existingCfg);
    console.log('Updated reminder settings:', remEnabled, timeParts.hour, timeParts.minute);
    sendReminderConfigToWatch(existingCfg);
  } catch (err) {
    console.error('Error parsing Clay webview response:', err);
  }
});
