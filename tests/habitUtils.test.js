import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    getPeriodKey,
    calculateStreak,
    calculateBestStreak,
    calculateTotal,
    getEffectiveLogs,
    sortHabitsWithDerivedBelow,
    getActiveSinceDate,
    calculateDowStats,
    buildCalendarDays,
    buildPeriodItems
} from '../src/utils/habitUtils.js';

describe('getPeriodKey', () => {
    it('computes daily, Monday-start weekly, and monthly keys', () => {
        // Sunday 2026-12-06 belongs to the week starting Monday 2026-11-30
        const sunday = new Date(2026, 11, 6);
        assert.equal(getPeriodKey(sunday, 'daily'), '2026-12-06');
        assert.equal(getPeriodKey(sunday, 'weekly'), '2026-11-30');
        assert.equal(getPeriodKey(sunday, 'monthly'), '2026-12');

        // Monday 2026-12-07 starts its own week
        const monday = new Date(2026, 11, 7);
        assert.equal(getPeriodKey(monday, 'weekly'), '2026-12-07');
    });
});

describe('calculateStreak', () => {
    const today = new Date(2026, 11, 4); // 2026-12-04

    it('returns 1 when assumeTodayComplete is true on day 1 with empty logs', () => {
        const habit = { type: 'daily', logs: {} };
        assert.equal(calculateStreak(habit, true, today), 1);
    });

    it('returns 0 when neither today nor yesterday is completed', () => {
        const habit = {
            type: 'daily',
            logs: { '2026-12-01': { value: 1, completed: true } }
        };
        assert.equal(calculateStreak(habit, false, today), 0);
    });

    it('keeps streak alive when yesterday is completed and today is not yet done', () => {
        const habit = {
            type: 'daily',
            logs: {
                '2026-12-03': { value: 1, completed: true },
                '2026-12-02': { value: 1, completed: true },
                '2026-12-01': { value: 1, completed: true }
            }
        };
        assert.equal(calculateStreak(habit, false, today), 3);
        assert.equal(calculateStreak(habit, true, today), 4);
    });

    it('returns 0 for non-daily habits', () => {
        const habit = { type: 'weekly', logs: { '2026-11-30': { value: 1, completed: true } } };
        assert.equal(calculateStreak(habit, true, today), 0);
    });
});

describe('calculateBestStreak & calculateTotal', () => {
    it('computes longest consecutive streak and total completions', () => {
        const habit = {
            type: 'daily',
            logs: {
                '2026-01-01': { value: 1, completed: true },
                '2026-01-02': { value: 1, completed: true },
                '2026-01-05': { value: 1, completed: true },
                '2026-01-06': { value: 1, completed: true },
                '2026-01-07': { value: 1, completed: true },
                '2026-01-08': { value: 0, completed: false }
            }
        };
        assert.equal(calculateBestStreak(habit), 3);
        assert.equal(calculateTotal(habit), 5);
    });
});

describe('getEffectiveLogs', () => {
    const dailySource = {
        id: 'water',
        title: 'Drink Water',
        type: 'daily',
        targetCount: 4,
        logs: {
            '2026-11-30': { value: 4, completed: true },
            '2026-12-01': { value: 8, completed: true },
            '2026-12-02': { value: 2, completed: false },
            '2026-12-03': { value: 6, completed: true }
        }
    };

    it('remaps completion for same-type derived habit', () => {
        const derived = { id: 'water8', type: 'daily', targetCount: 8, derivedFrom: 'water' };
        const effective = getEffectiveLogs(derived, [dailySource, derived]);
        assert.equal(effective['2026-11-30'].completed, false);
        assert.equal(effective['2026-12-01'].completed, true);
        assert.equal(effective['2026-12-01'].value, 8);
    });

    it('aggregates daily completions for weekly derived habit', () => {
        const weeklyDerived = { id: 'water-week', type: 'weekly', targetCount: 3, derivedFrom: 'water' };
        const effective = getEffectiveLogs(weeklyDerived, [dailySource, weeklyDerived]);
        assert.equal(effective['2026-11-30'].value, 3);
        assert.equal(effective['2026-11-30'].completed, true);
    });

    it('aggregates daily completions for monthly derived habit', () => {
        const monthlyDerived = { id: 'water-month', type: 'monthly', targetCount: 2, derivedFrom: 'water' };
        const effective = getEffectiveLogs(monthlyDerived, [dailySource, monthlyDerived]);
        assert.equal(effective['2026-11'].value, 1);
        assert.equal(effective['2026-11'].completed, false);
        assert.equal(effective['2026-12'].value, 2);
        assert.equal(effective['2026-12'].completed, true);
    });

    it('returns empty logs when source habit is missing', () => {
        const orphan = { id: 'orphan', type: 'weekly', targetCount: 2, derivedFrom: 'deleted' };
        assert.deepEqual(getEffectiveLogs(orphan, [orphan]), {});
    });
});

describe('sortHabitsWithDerivedBelow', () => {
    it('places derived habits directly below their source and orphans at the end', () => {
        const habits = [
            { id: 'b', title: 'Beta' },
            { id: 'a-d', title: 'Alpha Bonus', derivedFrom: 'a' },
            { id: 'orphan', title: 'AAA Orphan', derivedFrom: 'missing' },
            { id: 'a', title: 'alpha' }
        ];
        const sorted = sortHabitsWithDerivedBelow(habits);
        assert.deepEqual(sorted.map(h => h.id), ['a', 'a-d', 'b', 'orphan']);
    });
});

describe('getActiveSinceDate & calculateDowStats', () => {
    it('clamps future-dated logs to today without throwing', () => {
        const today = new Date(2026, 11, 4);
        const habit = {
            type: 'daily',
            targetCount: 1,
            logs: { '2026-12-10': { value: 1, completed: true } }
        };
        const activeSince = getActiveSinceDate(habit, habit.logs, today);
        assert.equal(activeSince.getTime(), today.getTime());
        const dow = calculateDowStats(habit, today);
        assert.equal(dow.length, 7);
    });

    it('counts unlogged missed calendar days in day-of-week completion rates', () => {
        // Two full weeks: Mon 2026-11-23 through Sun 2026-12-06 (2 of each weekday)
        const today = new Date(2026, 11, 6);
        const habit = {
            type: 'daily',
            targetCount: 1,
            logs: {
                '2026-11-23': { value: 1, completed: true }, // Mon #1
                '2026-11-30': { value: 1, completed: true }, // Mon #2 (2/2 = 100%)
                '2026-11-28': { value: 1, completed: true }  // Sat #1 only (1/2 = 50%, Sat #2 unlogged)
            }
        };
        const dow = calculateDowStats(habit, today);
        const byDay = Object.fromEntries(dow.map(d => [d.day, d]));
        assert.equal(byDay.Mon.rate, 100);
        assert.equal(byDay.Mon.completed, 2);
        assert.equal(byDay.Mon.total, 2);
        assert.equal(byDay.Sat.rate, 50);
        assert.equal(byDay.Sat.completed, 1);
        assert.equal(byDay.Sat.total, 2);
        assert.equal(byDay.Tue.rate, 0);
        assert.equal(byDay.Tue.total, 2);
    });
});

describe('buildCalendarDays & buildPeriodItems', () => {
    it('builds full Monday-aligned calendar grid for daily habits', () => {
        const habit = {
            type: 'daily',
            targetCount: 2,
            logs: { '2026-12-04': { value: 4, completed: true } }
        };
        const days = buildCalendarDays(habit, new Date(2026, 11, 4));
        assert.equal(days.length % 7, 0);
        const dec4 = days.find(d => getPeriodKey(d.date, 'daily') === '2026-12-04');
        assert.ok(dec4);
        assert.equal(dec4.isCompleted, true);
        assert.equal(dec4.multiplier, 2);
    });

    it('builds 12 monthly period items for monthly habits', () => {
        const habit = {
            type: 'monthly',
            targetCount: 1,
            logs: { '2026-03': { value: 1, completed: true } }
        };
        const items = buildPeriodItems(habit, new Date(2026, 5, 1));
        assert.equal(items.length, 12);
        const mar = items.find(i => i.key === '2026-03');
        assert.equal(mar.isCompleted, true);
    });
});
