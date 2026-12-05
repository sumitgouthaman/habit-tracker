import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { getPeriodKey as webGetPeriodKey, getEffectiveLogs as webGetEffectiveLogs } from '../src/utils/habitUtils.js';

const require = createRequire(import.meta.url);
const pebbleLogic = require('../pebble/src/pkjs/habitLogic.js');

describe('Pebble PKJS <-> Web parity', () => {
    it('matches Web getPeriodKey across an entire leap year', () => {
        for (let day = 0; day < 366; day++) {
            const d = new Date(2024, 0, 1 + day);
            assert.equal(pebbleLogic.getPeriodKey(d, 'daily'), webGetPeriodKey(d, 'daily'));
            assert.equal(pebbleLogic.getPeriodKey(d, 'weekly'), webGetPeriodKey(d, 'weekly'));
            assert.equal(pebbleLogic.getPeriodKey(d, 'monthly'), webGetPeriodKey(d, 'monthly'));
        }
    });

    it('matches Web getEffectiveLogs for same-type and cross-type derived habits', () => {
        const evalDate = new Date(2026, 11, 4); // Fri 2026-12-04 (week starts Mon 2026-11-30)
        const logs = {
            '2026-11-30': { value: 5, completed: true },
            '2026-12-01': { value: 2, completed: false },
            '2026-12-02': { value: 6, completed: true },
            '2026-12-04': { value: 8, completed: true }
        };

        const webSource = { id: 'src', type: 'daily', targetCount: 4, logs };
        const webWeekly = { id: 'w1', type: 'weekly', targetCount: 3, derivedFrom: 'src' };
        const webEff = webGetEffectiveLogs(webWeekly, [webSource, webWeekly]);

        const pebbleSource = { id: 'src', rawType: 'daily', typeNum: 0, targetCount: 4, parsedLogs: logs };
        const pebbleWeekly = { id: 'w1', rawType: 'weekly', typeNum: 1, targetCount: 3, derivedFrom: 'src' };
        const pebbleRes = pebbleLogic.computeDerivedLog(pebbleWeekly, pebbleSource, evalDate);

        assert.equal(pebbleRes.value, webEff['2026-11-30'].value);
        assert.equal(pebbleRes.completed, webEff['2026-11-30'].completed);
    });
});

describe('parseFirestoreHabits', () => {
    const sampleDoc = {
        name: 'projects/p/databases/(default)/documents/users/u1/habits/h1',
        fields: {
            title: { stringValue: 'Water' },
            type: { stringValue: 'daily' },
            targetCount: { integerValue: '8' },
            archived: { booleanValue: false },
            increments: { arrayValue: { values: [{ integerValue: '1' }, { integerValue: '4' }] } },
            logs: {
                mapValue: {
                    fields: {
                        '2026-12-04': {
                            mapValue: {
                                fields: {
                                    value: { integerValue: '4' },
                                    completed: { booleanValue: false }
                                }
                            }
                        }
                    }
                }
            }
        }
    };

    it('parses Firestore :runQuery array responses including empty [{ readTime }]', () => {
        const evalDate = new Date(2026, 11, 4);
        const habits = pebbleLogic.parseFirestoreHabits(
            JSON.stringify([{ document: sampleDoc, readTime: '2026-12-04T00:00:00Z' }]),
            evalDate
        );
        assert.equal(habits.length, 1);
        assert.equal(habits[0].id, 'h1');
        assert.equal(habits[0].value, 4);
        assert.equal(habits[0].increments, '1,4');

        const empty = pebbleLogic.parseFirestoreHabits(
            JSON.stringify([{ readTime: '2026-12-04T00:00:00Z' }]),
            evalDate
        );
        assert.deepEqual(empty, []);
    });

    it('parses legacy { documents } responses and filters archived habits', () => {
        const archivedDoc = {
            ...sampleDoc,
            name: 'projects/p/databases/(default)/documents/users/u1/habits/h2',
            fields: { ...sampleDoc.fields, archived: { booleanValue: true } }
        };
        const habits = pebbleLogic.parseFirestoreHabits(
            JSON.stringify({ documents: [sampleDoc, archivedDoc] }),
            new Date(2026, 11, 4)
        );
        assert.equal(habits.length, 1);
        assert.equal(habits[0].id, 'h1');
    });
});

describe('parseSyncToken & parseTimeParts', () => {
    it('decodes base64 and URL-safe base64 sync tokens', () => {
        const json = JSON.stringify({ uid: 'user_123', rt: 'refresh-token_abc' });
        const b64 = Buffer.from(json, 'utf8').toString('base64');
        assert.deepEqual(pebbleLogic.parseSyncToken(b64), { uid: 'user_123', rt: 'refresh-token_abc' });
        assert.equal(pebbleLogic.parseSyncToken('not-valid'), null);
    });

    it('clamps parsed time parts safely', () => {
        assert.deepEqual(pebbleLogic.parseTimeParts('21:45', 9, 0), { hour: 21, minute: 45 });
        assert.deepEqual(pebbleLogic.parseTimeParts('99:99', 9, 0), { hour: 23, minute: 59 });
        assert.deepEqual(pebbleLogic.parseTimeParts('', 8, 30), { hour: 8, minute: 30 });
    });
});
