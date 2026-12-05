// PebbleKit JS companion for Habit Tracker

var Clay = require('@rebble/clay');
var clayConfig = require('./config');
var customClay = require('./custom-clay');
var logic = require('./habitLogic');
var clay = new Clay(clayConfig, customClay, { autoHandleEvents: false });

var CONFIG_KEY = 'habit_tracker_config';
var FIREBASE_API_KEY = 'AIzaSyA2H2APerJH9BQnDIhv0JGaYTNoNWRn-1E';
var FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects/habittracker-b6ec8/databases/(default)/documents/users/';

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
    callback(null, null);
    return;
  }

  var now = Date.now();
  if (!forceRefresh && cfg.idToken && cfg.tokenExpiry && now < cfg.tokenExpiry) {
    callback(cfg.userId, cfg.idToken);
    return;
  }

  if (!cfg.refreshToken) {
    var usableToken = (cfg.idToken && cfg.tokenExpiry && now < cfg.tokenExpiry) ? cfg.idToken : null;
    callback(cfg.userId, usableToken);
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
        saveConfig(cfg);
        console.log('Firebase ID token refreshed successfully');
        callback(cfg.userId, cfg.idToken);
        return;
      } catch (e) {
        console.error('Failed to parse token response:', e);
      }
    }
    callback(cfg.userId, null);
  };

  xhr.onerror = function () {
    console.error('Network error during token refresh');
    callback(cfg.userId, null);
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

function fetchHabitsFromFirestore(userId, idToken, targetDate, allowRetry) {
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
      getValidToken(true, function (uid, freshToken) {
        if (uid && freshToken) {
          fetchHabitsFromFirestore(uid, freshToken, targetDate, false);
        } else {
          Pebble.sendAppMessage({ SyncStatus: -1 });
        }
      });
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var evalDate = targetDate || new Date();
        var habitsToSend = logic.parseFirestoreHabits(xhr.responseText, evalDate);

        if (habitsToSend.length > 0) {
          sendHabitsToWatch(habitsToSend, 0);
        } else {
          Pebble.sendAppMessage({ HabitCount: 0 });
        }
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

function patchFirestoreLog(userId, idToken, habitId, value, targetCount, periodKey, allowRetry) {
  var isCompleted = (value >= targetCount);
  var url = FIRESTORE_BASE + encodeURIComponent(userId) + '/habits/' + encodeURIComponent(habitId) +
    '?updateMask.fieldPaths=' + encodeURIComponent('logs.`' + periodKey + '`');

  var payload = {
    fields: {
      logs: {
        mapValue: {
          fields: {}
        }
      }
    }
  };

  payload.fields.logs.mapValue.fields[periodKey] = {
    mapValue: {
      fields: {
        value: { integerValue: String(value) },
        completed: { booleanValue: isCompleted },
        updatedAt: { timestampValue: new Date().toISOString() }
      }
    }
  };

  var xhr = new XMLHttpRequest();
  xhr.open('PATCH', url, true);
  xhr.setRequestHeader('Content-Type', 'application/json');
  xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);

  xhr.onload = function () {
    if (xhr.status === 401 && allowRetry) {
      invalidateCachedToken();
      getValidToken(true, function (uid, freshToken) {
        if (uid && freshToken) {
          patchFirestoreLog(uid, freshToken, habitId, value, targetCount, periodKey, false);
        } else {
          Pebble.sendAppMessage({ SyncStatus: -2 });
        }
      });
      return;
    }

    if (xhr.status >= 200 && xhr.status < 300) {
      console.log('Successfully updated habit ' + habitId + ' on Firestore');
      schedulePostUpdateSync();
    } else {
      console.error('Failed to update habit on Firestore: ' + xhr.status + ' ' + xhr.responseText);
      Pebble.sendAppMessage({ SyncStatus: -2 });
    }
  };

  xhr.onerror = function () {
    console.error('Network error while updating habit on Firestore');
    Pebble.sendAppMessage({ SyncStatus: -2 });
  };

  xhr.send(JSON.stringify(payload));
}

function updateFirestoreLog(habitId, value, targetCount, periodKey) {
  getValidToken(false, function (userId, idToken) {
    if (!userId || !idToken) {
      console.log('Cannot update Firestore: User not authenticated.');
      Pebble.sendAppMessage({ SyncStatus: -2 });
      return;
    }
    patchFirestoreLog(userId, idToken, habitId, value, targetCount, periodKey, true);
  });
}

function syncHabits(dayOffset) {
  var offset = (typeof dayOffset === 'number') ? dayOffset : 0;
  s_currentDayOffset = offset;
  var targetDate = new Date();
  if (offset !== 0) {
    targetDate.setDate(targetDate.getDate() + offset);
  }
  console.log('Syncing habits for dayOffset=' + offset + ' (' + logic.formatDate(targetDate) + ')');

  getValidToken(false, function (userId, idToken) {
    if (userId && idToken) {
      fetchHabitsFromFirestore(userId, idToken, targetDate, true);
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
      dict.UpdatePeriodKey || logic.getPeriodKey(new Date(), dict.UpdateType || 0)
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
