import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { convertHabitDates, sanitizeHabitForFirestore } from '../src/utils/syncUtils.js';

describe('convertHabitDates', () => {
    it('converts guest ISO updatedAt/createdAt strings to Date while preserving period keys', () => {
        const guestHabit = {
            id: 'local_1',
            createdAt: '2026-12-01T10:00:00.000Z',
            logs: {
                '2026-12-04': {
                    value: 3,
                    completed: true,
                    updatedAt: '2026-12-04T18:30:00.000Z'
                }
            }
        };

        const converted = convertHabitDates(guestHabit);
        assert.ok(converted.createdAt instanceof Date);
        assert.ok(converted.logs['2026-12-04'].updatedAt instanceof Date);
        assert.equal(converted.logs['2026-12-04'].value, 3);
    });

    it('converts serialized Firestore Timestamp objects to Date', () => {
        const tsObj = { seconds: 1700000000, nanoseconds: 0 };
        const converted = convertHabitDates({ createdAt: tsObj });
        assert.ok(converted.createdAt instanceof Date);
        assert.equal(converted.createdAt.getTime(), 1700000000 * 1000);
    });
});

describe('sanitizeHabitForFirestore', () => {
    it('preserves derivedFrom and strips disallowed fields', () => {
        const raw = {
            id: 'h2',
            title: 'Weekly Streak',
            type: 'weekly',
            targetCount: 5,
            derivedFrom: 'h1',
            createdAt: '2026-12-01T00:00:00.000Z',
            archived: false,
            logs: {},
            userId: 'should-be-stripped',
            stats: { streak: 99 }
        };

        const sanitized = sanitizeHabitForFirestore(raw);
        assert.equal(sanitized.derivedFrom, 'h1');
        assert.equal('userId' in sanitized, false);
        assert.equal('stats' in sanitized, false);
        assert.ok(sanitized.createdAt instanceof Date);
        assert.equal(sanitized.targetCount, 5);
    });

    it('defaults missing createdAt, archived, and invalid targetCount safely', () => {
        const sanitized = sanitizeHabitForFirestore({
            id: 'h3',
            title: 'Walk',
            type: 'daily',
            targetCount: 0
        });
        assert.ok(sanitized.createdAt instanceof Date);
        assert.equal(sanitized.archived, false);
        assert.equal(sanitized.targetCount, 1);
    });
});
