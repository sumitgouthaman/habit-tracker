// PebbleKit JS companion for Habit Tracker (Pebble Time 2)

var Clay = require('@rebble/clay');
var clayConfig = require('./config');
var customClay = require('./custom-clay');
var clay = new Clay(clayConfig, customClay, { autoHandleEvents: false });

var CONFIG_KEY = 'habit_tracker_config';
var FIREBASE_API_KEY = 'AIzaSyA2H2APerJH9BQnDIhv0JGaYTNoNWRn-1E';
var FIRESTORE_BASE = 'https://firestore.googleapis.com/v1/projects/habittracker-b6ec8/databases/(default)/documents/users/';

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

// Automatically refresh Firebase ID token using refresh_token
function getValidToken(callback) {
  var cfg = getConfig();
  if (!cfg.userId) {
    callback(null, null);
    return;
  }

  var now = Date.now();
  if (cfg.idToken && cfg.tokenExpiry && now < cfg.tokenExpiry) {
    callback(cfg.userId, cfg.idToken);
    return;
  }

  if (!cfg.refreshToken) {
    callback(cfg.userId, cfg.idToken || null);
    return;
  }

  // Refresh token via Google's SecureToken API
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
        // Set expiry buffer to 50 minutes (tokens are valid for 60 minutes)
        cfg.tokenExpiry = Date.now() + (50 * 60 * 1000);
        saveConfig(cfg);
        console.log('Firebase ID token refreshed successfully');
        callback(cfg.userId, cfg.idToken);
        return;
      } catch (e) {
        console.error('Failed to parse token response:', e);
      }
    }
    callback(cfg.userId, cfg.idToken || null);
  };

  xhr.onerror = function () {
    console.error('Network error during token refresh');
    callback(cfg.userId, cfg.idToken || null);
  };

  xhr.send('grant_type=refresh_token&refresh_token=' + encodeURIComponent(cfg.refreshToken));
}

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function getPeriodKey(date, type) {
  var d = date || new Date();
  var yyyy = d.getFullYear();
  var mm = pad2(d.getMonth() + 1);
  var dd = pad2(d.getDate());

  if (type === 1 || type === 'weekly') {
    // Monday of this week
    var day = d.getDay(); // 0 is Sunday
    var diff = (day + 6) % 7;
    var monday = new Date(d);
    monday.setDate(d.getDate() - diff);
    var myyyy = monday.getFullYear();
    var mmm = pad2(monday.getMonth() + 1);
    var mdd = pad2(monday.getDate());
    return myyyy + '-' + mmm + '-' + mdd;
  }

  if (type === 2 || type === 'monthly') {
    return yyyy + '-' + mm;
  }

  return yyyy + '-' + mm + '-' + dd;
}

// Send habit items to watch sequentially to prevent buffer overflow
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

function formatDate(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function getMondayDate(d) {
  var day = d.getDay(); // 0 is Sunday
  var diff = (day + 6) % 7; // Monday is 0, Sunday is 6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
}

function computeDerivedLog(habit, sourceHabit, evalDate) {
  if (!sourceHabit || !sourceHabit.parsedLogs) {
    return { value: 0, completed: false };
  }

  // Same-type derived: identical periods, just compare against derived targetCount
  if (habit.rawType === sourceHabit.rawType) {
    var periodKey = getPeriodKey(evalDate, habit.typeNum);
    var log = sourceHabit.parsedLogs[periodKey];
    var val = log ? (log.value || 0) : 0;
    return { value: val, completed: val >= habit.targetCount };
  }

  // Weekly derived from Daily: count how many days this week the daily habit was completed
  if (habit.rawType === 'weekly' && sourceHabit.rawType === 'daily') {
    var monday = getMondayDate(evalDate);
    var count = 0;
    for (var i = 0; i < 7; i++) {
      var curDay = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      var dayKey = formatDate(curDay);
      var log = sourceHabit.parsedLogs[dayKey];
      if (log && log.completed) {
        count++;
      }
    }
    return { value: count, completed: count >= habit.targetCount };
  }

  // Monthly derived from Daily: count how many days this month the daily habit was completed
  if (habit.rawType === 'monthly' && sourceHabit.rawType === 'daily') {
    var year = evalDate.getFullYear();
    var month = evalDate.getMonth();
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var count = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      var curDay = new Date(year, month, d);
      var dayKey = formatDate(curDay);
      var log = sourceHabit.parsedLogs[dayKey];
      if (log && log.completed) {
        count++;
      }
    }
    return { value: count, completed: count >= habit.targetCount };
  }

  // Monthly derived from Weekly: count how many weeks this month the weekly habit was completed
  if (habit.rawType === 'monthly' && sourceHabit.rawType === 'weekly') {
    var year = evalDate.getFullYear();
    var month = evalDate.getMonth();
    var monthStart = new Date(year, month, 1);
    var monthEnd = new Date(year, month + 1, 0);
    var cur = getMondayDate(monthStart);
    var count = 0;
    while (cur <= monthEnd) {
      if (cur >= monthStart) {
        var weekKey = formatDate(cur);
        var log = sourceHabit.parsedLogs[weekKey];
        if (log && log.completed) {
          count++;
        }
      }
      cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + 7);
    }
    return { value: count, completed: count >= habit.targetCount };
  }

  return { value: 0, completed: false };
}

// Sorts habits so derived habits appear immediately below their source habit.
// Non-derived habits are sorted alphabetically. Each source habit is followed
// by its derived children (also alphabetically). Derived habits whose source
// is not in the group fall at the end.
function sortHabitsWithDerivedBelow(habits) {
  var roots = habits.filter(function (h) {
    return !h.derivedFrom;
  }).sort(function (a, b) {
    return a.title.localeCompare(b.title);
  });
  var derived = habits.filter(function (h) {
    return !!h.derivedFrom;
  });

  var result = [];
  for (var i = 0; i < roots.length; i++) {
    var root = roots[i];
    result.push(root);
    var children = derived.filter(function (d) {
      return d.derivedFrom === root.id;
    }).sort(function (a, b) {
      return a.title.localeCompare(b.title);
    });
    for (var c = 0; c < children.length; c++) {
      result.push(children[c]);
    }
  }

  // Derived habits whose source is not in this group (e.g. archived or cross-type) go at the end
  var placed = {};
  for (var j = 0; j < result.length; j++) {
    placed[result[j].id] = true;
  }
  var orphans = derived.filter(function (d) {
    return !placed[d.id];
  }).sort(function (a, b) {
    return a.title.localeCompare(b.title);
  });
  for (var k = 0; k < orphans.length; k++) {
    result.push(orphans[k]);
  }

  return result;
}

function parseFirestoreHabits(responseText, evalDate) {
  var data = JSON.parse(responseText);
  var docs = data.documents || [];
  var rawHabitList = [];
  var rawHabitsMap = {};
  var dateToEval = evalDate || new Date();

  for (var i = 0; i < docs.length; i++) {
    var fields = docs[i].fields || {};
    var isArchived = fields.archived && fields.archived.booleanValue;
    if (isArchived) continue;

    var docName = docs[i].name || '';
    var habitId = docName.split('/').pop();
    var title = fields.title ? fields.title.stringValue : 'Habit';
    var rawType = fields.type ? fields.type.stringValue : 'daily';
    var typeNum = (rawType === 'weekly') ? 1 : ((rawType === 'monthly') ? 2 : 0);
    var targetCount = fields.targetCount ? parseInt(fields.targetCount.integerValue || fields.targetCount.doubleValue || 1, 10) : 1;
    var derivedFromId = (fields.derivedFrom && fields.derivedFrom.stringValue) ? fields.derivedFrom.stringValue : null;

    var increments = '1';
    if (fields.increments && fields.increments.arrayValue && fields.increments.arrayValue.values) {
      var incArr = fields.increments.arrayValue.values.map(function (v) {
        return v.integerValue || v.stringValue || '1';
      });
      increments = incArr.join(',');
    }

    var parsedLogs = {};
    if (fields.logs && fields.logs.mapValue && fields.logs.mapValue.fields) {
      var logMap = fields.logs.mapValue.fields;
      for (var k in logMap) {
        if (logMap.hasOwnProperty(k) && logMap[k].mapValue && logMap[k].mapValue.fields) {
          var lf = logMap[k].mapValue.fields;
          parsedLogs[k] = {
            value: parseInt((lf.value && (lf.value.integerValue || lf.value.doubleValue)) || 0, 10),
            completed: (lf.completed && lf.completed.booleanValue) ? true : false
          };
        }
      }
    }

    var habitObj = {
      id: habitId,
      title: title,
      rawType: rawType,
      typeNum: typeNum,
      targetCount: targetCount,
      derivedFrom: derivedFromId,
      increments: increments,
      parsedLogs: parsedLogs
    };

    rawHabitList.push(habitObj);
    rawHabitsMap[habitId] = habitObj;
  }

  // Sort habits to match webapp and WearOS: daily, weekly, monthly
  // Each type group has root habits sorted alphabetically, followed immediately
  // by their derived children, and any orphan derived habits at the end.
  var dailyHabits = sortHabitsWithDerivedBelow(rawHabitList.filter(function (h) {
    return h.rawType === 'daily';
  }));
  var weeklyHabits = sortHabitsWithDerivedBelow(rawHabitList.filter(function (h) {
    return h.rawType === 'weekly';
  }));
  var monthlyHabits = sortHabitsWithDerivedBelow(rawHabitList.filter(function (h) {
    return h.rawType === 'monthly';
  }));
  var otherHabits = rawHabitList.filter(function (h) {
    return h.rawType !== 'daily' && h.rawType !== 'weekly' && h.rawType !== 'monthly';
  });

  var sortedHabitList = dailyHabits.concat(weeklyHabits, monthlyHabits, otherHabits);

  var habitsToSend = [];
  for (var j = 0; j < sortedHabitList.length; j++) {
    var h = sortedHabitList[j];
    var curVal = 0;
    var isComp = false;

    if (h.derivedFrom) {
      var sourceHabit = rawHabitsMap[h.derivedFrom];
      var derivedResult = computeDerivedLog(h, sourceHabit, dateToEval);
      curVal = derivedResult.value;
      isComp = derivedResult.completed;
    } else {
      var periodKey = getPeriodKey(dateToEval, h.typeNum);
      var log = h.parsedLogs[periodKey];
      if (log) {
        curVal = log.value;
        isComp = log.completed;
      }
    }

    habitsToSend.push({
      id: h.id,
      title: h.title,
      type: h.typeNum,
      target: h.targetCount,
      value: curVal,
      completed: isComp ? 1 : 0,
      derived: h.derivedFrom ? 1 : 0,
      increments: h.increments
    });
  }

  return habitsToSend;
}

function fetchHabitsFromFirestore(userId, idToken, targetDate) {
  var url = FIRESTORE_BASE + encodeURIComponent(userId) + '/habits?pageSize=100';
  var xhr = new XMLHttpRequest();
  xhr.open('GET', url, true);
  if (idToken) {
    xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);
  }

  xhr.onload = function () {
    if (xhr.status >= 200 && xhr.status < 300) {
      try {
        var evalDate = targetDate || new Date();
        var habitsToSend = parseFirestoreHabits(xhr.responseText, evalDate);

        if (habitsToSend.length > 0) {
          sendHabitsToWatch(habitsToSend, 0);
        } else {
          // Genuinely 0 active habits after filtering
          Pebble.sendAppMessage({ HabitCount: 0 });
        }
        return;
      } catch (err) {
        console.error('Error parsing Firestore response:', err);
      }
    }
    // HTTP error or parse failure — preserve cached watch data
    Pebble.sendAppMessage({ SyncStatus: -1 });
  };

  xhr.onerror = function () {
    console.error('Firestore network error');
    Pebble.sendAppMessage({ SyncStatus: -1 });
  };

  xhr.send();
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

function checkReminderFromFirestore() {
  getValidToken(function (userId, idToken) {
    if (!userId || !idToken) {
      console.log('Reminder check skipped: user not authenticated');
      sendReminderResultToWatch(-1, 2);
      return;
    }

    var url = FIRESTORE_BASE + encodeURIComponent(userId) + '/habits?pageSize=100';
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.setRequestHeader('Authorization', 'Bearer ' + idToken);

    xhr.onload = function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var habits = parseFirestoreHabits(xhr.responseText, new Date());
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

    xhr.send();
  });
}

function updateFirestoreLog(habitId, value, targetCount, type, periodKey) {
  getValidToken(function (userId, idToken) {
    if (!userId || !idToken) {
      console.log('Cannot update Firestore: User not authenticated.');
      return;
    }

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
      if (xhr.status >= 200 && xhr.status < 300) {
        console.log('Successfully updated habit ' + habitId + ' on Firestore');
        // Re-sync to recalculate derived habits that depend on the updated habit
        syncHabits(s_currentDayOffset);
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
  });
}

var s_currentDayOffset = 0;

function syncHabits(dayOffset) {
  var offset = (typeof dayOffset === 'number') ? dayOffset : 0;
  s_currentDayOffset = offset;
  var targetDate = new Date();
  if (offset !== 0) {
    targetDate.setDate(targetDate.getDate() + offset);
  }
  console.log('Syncing habits for dayOffset=' + offset + ' (' + targetDate.toISOString().slice(0, 10) + ')');

  getValidToken(function (userId, idToken) {
    if (userId && idToken) {
      fetchHabitsFromFirestore(userId, idToken, targetDate);
    } else {
      console.log('User not authenticated. Displaying sign-in screen on watch.');
      Pebble.sendAppMessage({ HabitCount: 0 });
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
      dict.UpdateType || 0,
      dict.UpdatePeriodKey || getPeriodKey(new Date(), dict.UpdateType || 0)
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

function decodeBase64(input) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  var str = String(input || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  var output = '';
  var i = 0;

  while (i < str.length) {
    var enc1 = chars.indexOf(str.charAt(i++));
    var enc2 = chars.indexOf(str.charAt(i++));
    var enc3 = chars.indexOf(str.charAt(i++));
    var enc4 = chars.indexOf(str.charAt(i++));

    if (enc1 < 0 || enc2 < 0) break;

    var chr1 = (enc1 << 2) | (enc2 >> 4);
    var chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
    var chr3 = ((enc3 & 3) << 6) | enc4;

    output += String.fromCharCode(chr1);
    if (enc3 >= 0 && enc3 !== 64) {
      output += String.fromCharCode(chr2);
    }
    if (enc4 >= 0 && enc4 !== 64) {
      output += String.fromCharCode(chr3);
    }
  }

  return output;
}

function parseSyncToken(rawInput) {
  var trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  try {
    return JSON.parse(decodeBase64(trimmed));
  } catch (e1) {
    try {
      return JSON.parse(trimmed);
    } catch (e2) {
      return null;
    }
  }
}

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

function parseTimeParts(timeStr, fallbackHour, fallbackMinute) {
  var h = (typeof fallbackHour === 'number') ? fallbackHour : 9;
  var m = (typeof fallbackMinute === 'number') ? fallbackMinute : 0;
  if (typeof timeStr === 'string' && timeStr.indexOf(':') !== -1) {
    var parts = timeStr.split(':');
    var parsedH = parseInt(parts[0], 10);
    var parsedM = parseInt(parts[1], 10);
    if (!isNaN(parsedH)) h = parsedH;
    if (!isNaN(parsedM)) m = parsedM;
  }
  return {
    hour: Math.max(0, Math.min(23, h)),
    minute: Math.max(0, Math.min(59, m))
  };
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
    reminderTime: pad2(remHour) + ':' + pad2(remMinute)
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
    var timeParts = parseTimeParts(remTimeStr, existingCfg.reminderHour, existingCfg.reminderMinute);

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
      var payload = parseSyncToken(rawToken);
      if (payload && payload.uid && payload.rt) {
        var newCfg = {
          userId: payload.uid,
          refreshToken: payload.rt,
          idToken: null,
          tokenExpiry: 0, // Force immediate token refresh via Google SecureToken API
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
