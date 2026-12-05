import {
    format,
    subDays,
    startOfWeek,
    endOfWeek,
    startOfMonth,
    endOfMonth,
    startOfYear,
    endOfYear,
    startOfDay,
    addDays,
    eachDayOfInterval,
    eachWeekOfInterval,
    eachMonthOfInterval,
    isSameMonth,
    isToday,
    parseISO,
    differenceInDays,
    getDay
} from 'date-fns';
import { MAX_STREAK_LOOKBACK_DAYS, WEEK_STARTS_ON } from '../lib/constants.js';

/**
 * Generates the canonical period key for a date and habit type.
 * - daily:   'yyyy-MM-dd'
 * - weekly:  'yyyy-MM-dd' (Monday of the week)
 * - monthly: 'yyyy-MM'
 */
export function getPeriodKey(date, type) {
    if (type === 'weekly') {
        return format(startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON }), 'yyyy-MM-dd');
    }
    if (type === 'monthly') {
        return format(startOfMonth(date), 'yyyy-MM');
    }
    return format(date, 'yyyy-MM-dd');
}

/**
 * Parses a period key ('yyyy-MM-dd' or 'yyyy-MM') into a local Date.
 */
export function parseLogKeyToDate(key) {
    return key.length === 7 ? parseISO(`${key}-01`) : parseISO(key);
}

/**
 * Calculates the current streak for a daily habit.
 * Iterates backwards from today (or yesterday if today is not yet completed).
 * @param {Object} habit - The habit object with logs
 * @param {boolean} assumeTodayComplete - If true, assume today is completed (optimistic UI)
 * @param {Date} [referenceDate] - Reference "today" date (defaults to now; injectable for tests)
 */
export function calculateStreak(habit, assumeTodayComplete = false, referenceDate = new Date()) {
    if (habit.type !== 'daily') return 0;

    const logs = habit.logs || {};
    let streak = 0;
    let pointer = referenceDate;

    const todayKey = getPeriodKey(pointer, 'daily');
    const todayIsComplete = assumeTodayComplete || Boolean(logs[todayKey]?.completed);

    if (todayIsComplete) {
        streak = 1;
        pointer = subDays(pointer, 1);
    } else {
        pointer = subDays(pointer, 1);
        const yesterdayKey = getPeriodKey(pointer, 'daily');
        if (!logs[yesterdayKey]?.completed) {
            return 0;
        }
    }

    let steps = 0;
    while (steps < MAX_STREAK_LOOKBACK_DAYS) {
        const key = getPeriodKey(pointer, 'daily');
        if (logs[key]?.completed) {
            streak++;
            pointer = subDays(pointer, 1);
            steps++;
        } else {
            break;
        }
    }

    return streak;
}

/**
 * Calculates total completions from the logs map.
 */
export function calculateTotal(habit) {
    const logs = habit.logs || {};
    return Object.values(logs).filter(l => l.completed).length;
}

/**
 * Calculates the best (longest ever) streak for a daily habit.
 */
export function calculateBestStreak(habit) {
    if (habit.type !== 'daily') return 0;
    const logs = habit.logs || {};
    const keys = Object.keys(logs)
        .filter(k => logs[k]?.completed)
        .sort();
    if (!keys.length) return 0;

    let best = 1;
    let current = 1;
    for (let i = 1; i < keys.length; i++) {
        const prev = parseISO(keys[i - 1]);
        const curr = parseISO(keys[i]);
        const diff = differenceInDays(curr, prev);
        if (diff === 1) {
            current++;
            if (current > best) best = current;
        } else {
            current = 1;
        }
    }
    return best;
}

/**
 * Gets the log value for a specific date.
 */
export function getLogValue(habit, date) {
    const key = getPeriodKey(date, habit.type);
    const log = habit.logs?.[key];
    return log ? log.value : 0;
}

/**
 * Checks if a habit is completed for a specific date.
 */
export function isHabitCompleted(habit, date) {
    const key = getPeriodKey(date, habit.type);
    return habit.logs?.[key]?.completed || false;
}

/**
 * Determines the earliest active date for a habit, clamped to `today` so
 * future-dated logs never produce an inverted interval.
 */
export function getActiveSinceDate(habit, logs = habit.logs || {}, today = new Date()) {
    const allKeys = Object.keys(logs).sort();
    const meaningfulKeys = allKeys.filter(k => (logs[k]?.value || 0) > 0 || logs[k]?.completed);

    let activeSinceDate = null;
    if (meaningfulKeys.length > 0) {
        activeSinceDate = parseLogKeyToDate(meaningfulKeys[0]);
    } else if (allKeys.length > 0) {
        activeSinceDate = parseLogKeyToDate(allKeys[0]);
    } else if (habit.createdAt) {
        activeSinceDate = habit.createdAt.toDate
            ? habit.createdAt.toDate()
            : new Date(habit.createdAt);
    }

    if (!activeSinceDate || Number.isNaN(activeSinceDate.getTime())) {
        return null;
    }

    return activeSinceDate > today ? today : activeSinceDate;
}

/**
 * Calculates all-time completion rate by day of week (Mon-Sun) for a daily habit,
 * counting every calendar day from `activeSince` through `today` (including unlogged missed days).
 */
export function calculateDowStats(habit, today = new Date()) {
    if (habit.type !== 'daily') return [];

    const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const order = [1, 2, 3, 4, 5, 6, 0];
    const logs = habit.logs || {};
    const activeSince = getActiveSinceDate(habit, logs, today);

    if (!activeSince) {
        return order.map(i => ({ day: labels[i], rate: null, completed: 0, total: 0 }));
    }

    const startDate = startOfDay(activeSince);
    const endDate = startOfDay(today);
    const allDays = eachDayOfInterval({ start: startDate, end: endDate });

    const counts = Array(7).fill(0);
    const completed = Array(7).fill(0);
    const target = habit.targetCount || 1;

    for (const day of allDays) {
        const dow = getDay(day);
        counts[dow]++;
        const key = getPeriodKey(day, 'daily');
        const log = logs[key];
        if (log?.completed || (log?.value || 0) >= target) {
            completed[dow]++;
        }
    }

    return order.map(i => ({
        day: labels[i],
        rate: counts[i] > 0 ? Math.round((completed[i] / counts[i]) * 100) : null,
        completed: completed[i],
        total: counts[i]
    }));
}

/**
 * Builds the 7-column calendar grid cells for a daily habit in the month of `viewDate`.
 */
export function buildCalendarDays(displayHabit, viewDate) {
    if (displayHabit.type !== 'daily') return [];

    const monthStart = startOfMonth(viewDate);
    const monthEnd = endOfMonth(monthStart);
    const startDate = startOfWeek(monthStart, { weekStartsOn: WEEK_STARTS_ON });
    const endDate = endOfWeek(monthEnd, { weekStartsOn: WEEK_STARTS_ON });
    const target = displayHabit.targetCount || 1;

    return eachDayOfInterval({ start: startDate, end: endDate }).map(day => {
        const value = getLogValue(displayHabit, day);
        const isCompleted = value >= target;
        return {
            date: day,
            isCurrentMonth: isSameMonth(day, monthStart),
            isToday: isToday(day),
            value,
            isCompleted,
            multiplier: target > 0 ? value / target : 0
        };
    });
}

/**
 * Builds the yearly period grid items for weekly or monthly habits in the year of `viewDate`.
 */
export function buildPeriodItems(displayHabit, viewDate) {
    if (displayHabit.type === 'daily') return [];

    const yearStart = startOfYear(viewDate);
    const yearEnd = endOfYear(viewDate);
    const target = displayHabit.targetCount || 1;

    let intervals = [];
    let dateFormat = '';
    let displayFormat = '';

    if (displayHabit.type === 'weekly') {
        intervals = eachWeekOfInterval({ start: yearStart, end: yearEnd }, { weekStartsOn: WEEK_STARTS_ON });
        dateFormat = 'weekly';
        displayFormat = 'MMM d';
    } else {
        intervals = eachMonthOfInterval({ start: yearStart, end: yearEnd });
        dateFormat = 'monthly';
        displayFormat = 'MMM';
    }

    return intervals.map(date => {
        const key = getPeriodKey(date, dateFormat);
        const value = displayHabit.logs?.[key]?.value || 0;
        return {
            date,
            label: format(date, displayFormat),
            value,
            isCompleted: value >= target,
            key
        };
    });
}

/**
 * Returns all source-type period keys that fall within a given derived period.
 * Used for cross-type derived habit aggregation.
 */
function getDerivedPeriodSourceKeys(derivedPeriodKey, derivedType, sourceType) {
    if (derivedType === 'weekly' && sourceType === 'daily') {
        const weekStart = parseISO(derivedPeriodKey);
        return Array.from({ length: 7 }, (_, i) => format(addDays(weekStart, i), 'yyyy-MM-dd'));
    }
    if (derivedType === 'monthly' && sourceType === 'daily') {
        const monthStart = parseISO(`${derivedPeriodKey}-01`);
        const monthEnd = endOfMonth(monthStart);
        const days = [];
        let current = monthStart;
        while (current <= monthEnd) {
            days.push(format(current, 'yyyy-MM-dd'));
            current = addDays(current, 1);
        }
        return days;
    }
    if (derivedType === 'monthly' && sourceType === 'weekly') {
        const monthStart = parseISO(`${derivedPeriodKey}-01`);
        const monthEnd = endOfMonth(monthStart);
        const weeks = [];
        let current = startOfWeek(monthStart, { weekStartsOn: WEEK_STARTS_ON });
        while (current <= monthEnd) {
            if (current >= monthStart) {
                weeks.push(format(current, 'yyyy-MM-dd'));
            }
            current = addDays(current, 7);
        }
        return weeks;
    }
    return [];
}

/**
 * Returns the effective logs for a habit, computing virtual logs for derived habits.
 * For regular habits, returns habit.logs as-is.
 * For same-type derived habits, remaps completion based on the derived target.
 * For cross-type derived habits, aggregates source completions within each derived period.
 */
export function getEffectiveLogs(habit, allHabits) {
    if (!habit.derivedFrom) return habit.logs || {};

    const sourceHabit = allHabits?.find(h => h.id === habit.derivedFrom);
    if (!sourceHabit) return {};

    const sourceLogs = sourceHabit.logs || {};

    if (habit.type === sourceHabit.type) {
        const result = {};
        for (const [key, log] of Object.entries(sourceLogs)) {
            result[key] = { ...log, completed: log.value >= habit.targetCount };
        }
        return result;
    }

    const sourceKeys = Object.keys(sourceLogs);
    if (sourceKeys.length === 0) return {};

    const derivedPeriodKeySet = new Set();
    for (const sourceKey of sourceKeys) {
        const date = parseLogKeyToDate(sourceKey);
        if (!Number.isNaN(date.getTime())) {
            derivedPeriodKeySet.add(getPeriodKey(date, habit.type));
        }
    }

    const result = {};
    for (const derivedKey of derivedPeriodKeySet) {
        const sourceKeysList = getDerivedPeriodSourceKeys(derivedKey, habit.type, sourceHabit.type);
        const hasAnyLog = sourceKeysList.some(k => sourceLogs[k] !== undefined);
        if (!hasAnyLog) continue;
        const count = sourceKeysList.filter(k => sourceLogs[k]?.completed).length;
        result[derivedKey] = { value: count, completed: count >= habit.targetCount, updatedAt: null };
    }
    return result;
}

/**
 * Sorts habits so derived habits appear immediately below their source habit.
 * Non-derived habits are sorted alphabetically. Each source habit is followed
 * by its derived children (also alphabetically). Derived habits whose source
 * is not in the list fall at the end.
 */
export function sortHabitsWithDerivedBelow(habits) {
    const roots = habits.filter(h => !h.derivedFrom).sort((a, b) => a.title.localeCompare(b.title));
    const derived = habits.filter(h => h.derivedFrom);

    const result = [];
    for (const root of roots) {
        result.push(root);
        const children = derived
            .filter(d => d.derivedFrom === root.id)
            .sort((a, b) => a.title.localeCompare(b.title));
        result.push(...children);
    }

    const placed = new Set(result.map(h => h.id));
    derived
        .filter(d => !placed.has(d.id))
        .sort((a, b) => a.title.localeCompare(b.title))
        .forEach(d => result.push(d));

    return result;
}
