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
  decodeBase64: decodeBase64,
  parseSyncToken: parseSyncToken,
  parseTimeParts: parseTimeParts
};
