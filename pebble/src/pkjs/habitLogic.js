// Pure ES5 CommonJS helpers for PebbleKit JS (testable in Node and bundled by Waf)

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

function formatDate(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function getMondayDate(d) {
  var day = d.getDay(); // 0 is Sunday
  var diff = (day + 6) % 7; // Monday is 0, Sunday is 6
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - diff);
}

function getPeriodKey(date, type) {
  var d = date || new Date();
  var yyyy = d.getFullYear();
  var mm = pad2(d.getMonth() + 1);
  var dd = pad2(d.getDate());

  if (type === 1 || type === 'weekly') {
    return formatDate(getMondayDate(d));
  }

  if (type === 2 || type === 'monthly') {
    return yyyy + '-' + mm;
  }

  return yyyy + '-' + mm + '-' + dd;
}

function computeDerivedLog(habit, sourceHabit, evalDate) {
  if (!sourceHabit || !sourceHabit.parsedLogs) {
    return { value: 0, completed: false };
  }

  var periodKey;
  var log;
  var count;
  var year;
  var month;
  var curDay;
  var dayKey;

  if (habit.rawType === sourceHabit.rawType) {
    periodKey = getPeriodKey(evalDate, habit.typeNum);
    log = sourceHabit.parsedLogs[periodKey];
    var val = log ? (log.value || 0) : 0;
    return { value: val, completed: val >= habit.targetCount };
  }

  if (habit.rawType === 'weekly' && sourceHabit.rawType === 'daily') {
    var monday = getMondayDate(evalDate);
    count = 0;
    for (var i = 0; i < 7; i++) {
      curDay = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      dayKey = formatDate(curDay);
      log = sourceHabit.parsedLogs[dayKey];
      if (log && log.completed) {
        count++;
      }
    }
    return { value: count, completed: count >= habit.targetCount };
  }

  if (habit.rawType === 'monthly' && sourceHabit.rawType === 'daily') {
    year = evalDate.getFullYear();
    month = evalDate.getMonth();
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    count = 0;
    for (var d = 1; d <= daysInMonth; d++) {
      curDay = new Date(year, month, d);
      dayKey = formatDate(curDay);
      log = sourceHabit.parsedLogs[dayKey];
      if (log && log.completed) {
        count++;
      }
    }
    return { value: count, completed: count >= habit.targetCount };
  }

  if (habit.rawType === 'monthly' && sourceHabit.rawType === 'weekly') {
    year = evalDate.getFullYear();
    month = evalDate.getMonth();
    var monthStart = new Date(year, month, 1);
    var monthEnd = new Date(year, month + 1, 0);
    var cur = getMondayDate(monthStart);
    count = 0;
    while (cur <= monthEnd) {
      if (cur >= monthStart) {
        var weekKey = formatDate(cur);
        log = sourceHabit.parsedLogs[weekKey];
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

function extractDocuments(parsed) {
  if (Array.isArray(parsed)) {
    var docs = [];
    for (var r = 0; r < parsed.length; r++) {
      if (parsed[r] && parsed[r].document) {
        docs.push(parsed[r].document);
      }
    }
    return docs;
  }
  if (parsed && Array.isArray(parsed.documents)) {
    return parsed.documents;
  }
  return [];
}

function parseFirestoreHabits(responseText, evalDate) {
  var data = JSON.parse(responseText);
  var docs = extractDocuments(data);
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
    var targetCount = fields.targetCount
      ? parseInt(fields.targetCount.integerValue || fields.targetCount.doubleValue || 1, 10)
      : 1;
    var derivedFromId = (fields.derivedFrom && fields.derivedFrom.stringValue)
      ? fields.derivedFrom.stringValue
      : null;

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
        if (Object.prototype.hasOwnProperty.call(logMap, k) &&
            logMap[k].mapValue && logMap[k].mapValue.fields) {
          var lf = logMap[k].mapValue.fields;
          parsedLogs[k] = {
            value: parseInt((lf.value && (lf.value.integerValue || lf.value.doubleValue)) || 0, 10),
            completed: !!(lf.completed && lf.completed.booleanValue)
          };
        }
      }
    }

    var isSharedOut = !!(
      fields.sharedEmails &&
      fields.sharedEmails.arrayValue &&
      fields.sharedEmails.arrayValue.values &&
      fields.sharedEmails.arrayValue.values.length > 0
    );

    var habitObj = {
      id: habitId,
      title: title,
      rawType: rawType,
      typeNum: typeNum,
      targetCount: targetCount,
      derivedFrom: derivedFromId,
      increments: increments,
      anyShared: isSharedOut,
      parsedLogs: parsedLogs
    };

    rawHabitList.push(habitObj);
    rawHabitsMap[habitId] = habitObj;
  }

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
      realHabitId: h.id,
      ownerId: h.ownerId || '',
      title: h.title,
      type: h.typeNum,
      target: h.targetCount,
      value: curVal,
      completed: isComp ? 1 : 0,
      derived: h.derivedFrom ? 1 : 0,
      shared: 0,
      anyShared: h.anyShared ? 1 : 0,
      readOnly: h.derivedFrom ? 1 : 0,
      owner: '',
      increments: h.increments
    });
  }

  return habitsToSend;
}

function extractOwnerAndHabitId(docName) {
  if (!docName || typeof docName !== 'string') {
    return { ownerId: '', habitId: '' };
  }
  var parts = docName.split('/');
  var ownerId = '';
  var habitId = parts[parts.length - 1] || '';
  for (var i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'users') {
      ownerId = parts[i + 1] || '';
      break;
    }
  }
  return { ownerId: ownerId, habitId: habitId };
}

function shortOwnerFromEmail(email) {
  if (!email || typeof email !== 'string') return 'shared';
  var trimmed = email.trim().toLowerCase();
  var atIdx = trimmed.indexOf('@');
  var local = atIdx > 0 ? trimmed.substring(0, atIdx) : trimmed;
  return local ? local.substring(0, 11) : 'shared';
}

function buildSharedHabitsQueryBody(email) {
  var normalized = String(email || '').trim().toLowerCase();
  return JSON.stringify({
    structuredQuery: {
      from: [{ collectionId: 'habits', allDescendants: true }],
      where: {
        compositeFilter: {
          op: 'AND',
          filters: [
            {
              fieldFilter: {
                field: { fieldPath: 'sharedEmails' },
                op: 'ARRAY_CONTAINS',
                value: { stringValue: normalized }
              }
            },
            {
              fieldFilter: {
                field: { fieldPath: 'archived' },
                op: 'EQUAL',
                value: { booleanValue: false }
              }
            }
          ]
        }
      }
    }
  });
}

function parseSharedFirestoreHabits(responseText, evalDate, currentUserId, currentUserEmail, usedIdsMap) {
  var normalizedEmail = String(currentUserEmail || '').trim().toLowerCase();
  if (!normalizedEmail) return [];

  var data = JSON.parse(responseText);
  var docs = extractDocuments(data);
  var dateToEval = evalDate || new Date();
  var takenIds = usedIdsMap || {};
  var sharedList = [];

  for (var i = 0; i < docs.length; i++) {
    var fields = docs[i].fields || {};
    var isArchived = fields.archived && fields.archived.booleanValue;
    if (isArchived) continue;

    if (fields.derivedFrom && fields.derivedFrom.stringValue) continue;

    var ids = extractOwnerAndHabitId(docs[i].name || '');
    if (!ids.ownerId || !ids.habitId || ids.ownerId === currentUserId) continue;

    var shareMap = (fields.sharedWith && fields.sharedWith.mapValue && fields.sharedWith.mapValue.fields)
      ? fields.sharedWith.mapValue.fields
      : null;
    if (!shareMap || !shareMap[normalizedEmail] ||
        !shareMap[normalizedEmail].mapValue || !shareMap[normalizedEmail].mapValue.fields) {
      continue;
    }

    var acceptedVals = (fields.acceptedEmails && fields.acceptedEmails.arrayValue &&
                        fields.acceptedEmails.arrayValue.values)
      ? fields.acceptedEmails.arrayValue.values
      : [];
    var isAccepted = false;
    for (var a = 0; a < acceptedVals.length; a++) {
      if (acceptedVals[a] && acceptedVals[a].stringValue &&
          acceptedVals[a].stringValue.trim().toLowerCase() === normalizedEmail) {
        isAccepted = true;
        break;
      }
    }
    if (!isAccepted) continue;

    var entryFields = shareMap[normalizedEmail].mapValue.fields;
    var role = entryFields.role ? entryFields.role.stringValue : 'view';
    var isReadOnly = (role !== 'complete');

    var title = fields.title ? fields.title.stringValue : 'Habit';
    var rawType = fields.type ? fields.type.stringValue : 'daily';
    var typeNum = (rawType === 'weekly') ? 1 : ((rawType === 'monthly') ? 2 : 0);
    var targetCount = fields.targetCount
      ? parseInt(fields.targetCount.integerValue || fields.targetCount.doubleValue || 1, 10)
      : 1;

    var increments = '1';
    if (fields.increments && fields.increments.arrayValue && fields.increments.arrayValue.values) {
      var incArr = fields.increments.arrayValue.values.map(function (v) {
        return v.integerValue || v.stringValue || '1';
      });
      increments = incArr.join(',');
    }

    var periodKey = getPeriodKey(dateToEval, typeNum);
    var curVal = 0;
    var isComp = false;
    if (fields.logs && fields.logs.mapValue && fields.logs.mapValue.fields &&
        fields.logs.mapValue.fields[periodKey] &&
        fields.logs.mapValue.fields[periodKey].mapValue &&
        fields.logs.mapValue.fields[periodKey].mapValue.fields) {
      var lf = fields.logs.mapValue.fields[periodKey].mapValue.fields;
      curVal = parseInt((lf.value && (lf.value.integerValue || lf.value.doubleValue)) || 0, 10);
      isComp = !!(lf.completed && lf.completed.booleanValue);
    }

    var watchId = ids.habitId;
    if (takenIds[watchId] || watchId.length >= 36) {
      watchId = ('s' + i + '_' + ids.habitId).substring(0, 35);
    }
    takenIds[watchId] = true;

    var ownerEmail = (fields.ownerEmail && fields.ownerEmail.stringValue)
      ? fields.ownerEmail.stringValue
      : '';

    sharedList.push({
      id: watchId,
      realHabitId: ids.habitId,
      ownerId: ids.ownerId,
      title: title,
      type: typeNum,
      target: targetCount,
      value: curVal,
      completed: isComp ? 1 : 0,
      derived: 0,
      shared: 1,
      anyShared: 1,
      readOnly: isReadOnly ? 1 : 0,
      owner: shortOwnerFromEmail(ownerEmail),
      increments: increments
    });
  }

  sharedList.sort(function (a, b) {
    return a.title.localeCompare(b.title);
  });

  return sharedList;
}

function buildLogCommitBody(docResourceName, periodKey, value, targetCount, userEmail, precondition) {
  var quotedKey = '`' + String(periodKey).replace(/`/g, '') + '`';
  var normalizedEmail = String(userEmail || '').trim().toLowerCase();
  var logFields = {
    value: { integerValue: String(value) },
    completed: { booleanValue: value >= targetCount }
  };
  if (normalizedEmail) {
    logFields.updatedBy = { stringValue: normalizedEmail };
  }

  var logMapFields = {};
  logMapFields[periodKey] = {
    mapValue: {
      fields: logFields
    }
  };

  return JSON.stringify({
    writes: [
      {
        update: {
          name: docResourceName,
          fields: {
            lastLogKey: { stringValue: periodKey },
            logs: {
              mapValue: {
                fields: logMapFields
              }
            }
          }
        },
        updateMask: {
          fieldPaths: ['lastLogKey', 'logs.' + quotedKey]
        },
        updateTransforms: [
          {
            fieldPath: 'logs.' + quotedKey + '.updatedAt',
            setToServerValue: 'REQUEST_TIME'
          }
        ],
        currentDocument: precondition || { exists: true }
      }
    ]
  });
}

function computeTransactionalIncrement(docResponseText, periodKey, delta, fallbackTarget) {
  var doc = JSON.parse(docResponseText);
  if (!doc || !doc.updateTime) {
    throw new Error('Missing document updateTime');
  }

  var fields = doc.fields || {};
  var rawTarget = fields.targetCount
    ? parseInt(fields.targetCount.integerValue || fields.targetCount.doubleValue || 0, 10)
    : 0;
  var effectiveTarget = rawTarget > 0 ? rawTarget : (fallbackTarget || 1);

  var currentVal = 0;
  if (fields.logs && fields.logs.mapValue && fields.logs.mapValue.fields &&
      fields.logs.mapValue.fields[periodKey] &&
      fields.logs.mapValue.fields[periodKey].mapValue &&
      fields.logs.mapValue.fields[periodKey].mapValue.fields) {
    var lf = fields.logs.mapValue.fields[periodKey].mapValue.fields;
    currentVal = parseInt((lf.value && (lf.value.integerValue || lf.value.doubleValue)) || 0, 10);
  }

  var nextVal = Math.max(0, currentVal + delta);
  return {
    nextVal: nextVal,
    targetCount: effectiveTarget,
    updateTime: doc.updateTime
  };
}

function decodeBase64(input) {
  var chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  var str = String(input || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4 !== 0) {
    str += '=';
  }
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

function extractEmailFromIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') return '';
  var parts = idToken.split('.');
  if (parts.length < 2 || !parts[1]) return '';
  try {
    var payload = JSON.parse(decodeBase64(parts[1]));
    if (payload && typeof payload.email === 'string') {
      return payload.email.trim().toLowerCase();
    }
  } catch (e) {
    // Ignore malformed JWT
  }
  return '';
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

module.exports = {
  pad2: pad2,
  formatDate: formatDate,
  getMondayDate: getMondayDate,
  getPeriodKey: getPeriodKey,
  computeDerivedLog: computeDerivedLog,
  sortHabitsWithDerivedBelow: sortHabitsWithDerivedBelow,
  parseFirestoreHabits: parseFirestoreHabits,
  parseSharedFirestoreHabits: parseSharedFirestoreHabits,
  buildSharedHabitsQueryBody: buildSharedHabitsQueryBody,
  buildLogCommitBody: buildLogCommitBody,
  computeTransactionalIncrement: computeTransactionalIncrement,
  extractOwnerAndHabitId: extractOwnerAndHabitId,
  extractEmailFromIdToken: extractEmailFromIdToken,
  shortOwnerFromEmail: shortOwnerFromEmail,
  decodeBase64: decodeBase64,
  parseSyncToken: parseSyncToken,
  parseTimeParts: parseTimeParts
};
