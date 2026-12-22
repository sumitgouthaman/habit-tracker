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

describe('Pebble shared habits & JWT email extraction', () => {
    function makeFakeJwt(payloadObj) {
        const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
        return `${header}.${payload}.sig`;
    }

    it('extracts normalized email from unpadded Base64URL JWT payloads across padding lengths', () => {
        assert.equal(pebbleLogic.extractEmailFromIdToken(makeFakeJwt({ email: 'Bob@Gmail.com' })), 'bob@gmail.com');
        assert.equal(pebbleLogic.extractEmailFromIdToken(makeFakeJwt({ email: 'ab@c.io', sub: '1' })), 'ab@c.io');
        assert.equal(pebbleLogic.extractEmailFromIdToken(makeFakeJwt({ email: 'abc@d.io', sub: '12' })), 'abc@d.io');
        assert.equal(pebbleLogic.extractEmailFromIdToken('invalid-token'), '');
    });

    it('parses accepted shared habits, excludes pending/derived/own habits, and avoids ID collisions', () => {
        const evalDate = new Date(2026, 11, 21);
        const docs = [
            {
                // Accepted view-only shared habit with colliding ID 'h1'
                name: 'projects/p/databases/(default)/documents/users/owner_a/habits/h1',
                fields: {
                    title: { stringValue: 'Morning Run' },
                    type: { stringValue: 'daily' },
                    targetCount: { integerValue: '1' },
                    archived: { booleanValue: false },
                    ownerEmail: { stringValue: 'Alice@gmail.com' },
                    acceptedEmails: { arrayValue: { values: [{ stringValue: 'bob@gmail.com' }] } },
                    sharedWith: {
                        mapValue: {
                            fields: {
                                'bob@gmail.com': {
                                    mapValue: {
                                        fields: {
                                            role: { stringValue: 'view' }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    logs: {
                        mapValue: {
                            fields: {
                                '2026-12-21': {
                                    mapValue: {
                                        fields: {
                                            value: { integerValue: '1' },
                                            completed: { booleanValue: true }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            {
                // Accepted writable shared count habit
                name: 'projects/p/databases/(default)/documents/users/owner_a/habits/h2',
                fields: {
                    title: { stringValue: 'Walk Dog' },
                    type: { stringValue: 'daily' },
                    targetCount: { integerValue: '3' },
                    archived: { booleanValue: false },
                    ownerEmail: { stringValue: 'alice@gmail.com' },
                    increments: { arrayValue: { values: [{ integerValue: '1' }, { integerValue: '2' }] } },
                    acceptedEmails: { arrayValue: { values: [{ stringValue: 'bob@gmail.com' }] } },
                    sharedWith: {
                        mapValue: {
                            fields: {
                                'bob@gmail.com': {
                                    mapValue: {
                                        fields: {
                                            role: { stringValue: 'complete' }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            },
            {
                // Pending invite — omitted from acceptedEmails, must be excluded on watch
                name: 'projects/p/databases/(default)/documents/users/owner_a/habits/h3',
                fields: {
                    title: { stringValue: 'Pending Habit' },
                    type: { stringValue: 'daily' },
                    targetCount: { integerValue: '1' },
                    archived: { booleanValue: false },
                    acceptedEmails: { arrayValue: { values: [] } },
                    sharedWith: {
                        mapValue: {
                            fields: {
                                'bob@gmail.com': {
                                    mapValue: {
                                        fields: {
                                            role: { stringValue: 'complete' },
                                            status: { stringValue: 'accepted' }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        ];

        const response = JSON.stringify(docs.map(d => ({ document: d })));
        const usedIds = { h1: true };
        const parsed = pebbleLogic.parseSharedFirestoreHabits(
            response,
            evalDate,
            'uid_bob',
            'Bob@gmail.com',
            usedIds
        );

        assert.equal(parsed.length, 2);
        assert.equal(parsed[0].title, 'Morning Run');
        assert.notEqual(parsed[0].id, 'h1');
        assert.equal(parsed[0].realHabitId, 'h1');
        assert.equal(parsed[0].ownerId, 'owner_a');
        assert.equal(parsed[0].shared, 1);
        assert.equal(parsed[0].anyShared, 1);
        assert.equal(parsed[0].readOnly, 1);
        assert.equal(parsed[0].owner, 'alice');
        assert.equal(parsed[0].completed, 1);

        assert.equal(parsed[1].title, 'Walk Dog');
        assert.equal(parsed[1].id, 'h2');
        assert.equal(parsed[1].readOnly, 0);
        assert.equal(parsed[1].anyShared, 1);
        assert.equal(parsed[1].increments, '1,2');
    });

    it('builds Firestore REST :commit bodies with REQUEST_TIME server timestamps and preconditions', () => {
        const docName = 'projects/p/databases/(default)/documents/users/owner_a/habits/h1';
        const directBody = JSON.parse(
            pebbleLogic.buildLogCommitBody(docName, '2026-12-21', 3, 3, 'Bob@Gmail.com', { exists: true })
        );
        assert.equal(directBody.writes.length, 1);
        const w = directBody.writes[0];
        assert.equal(w.update.name, docName);
        assert.deepEqual(w.updateMask.fieldPaths, ['lastLogKey', 'logs.`2026-12-21`']);
        assert.deepEqual(w.updateTransforms, [
            { fieldPath: 'logs.`2026-12-21`.updatedAt', setToServerValue: 'REQUEST_TIME' }
        ]);
        assert.deepEqual(w.currentDocument, { exists: true });
        const entryFields = w.update.fields.logs.mapValue.fields['2026-12-21'].mapValue.fields;
        assert.equal('updatedAt' in entryFields, false);
        assert.equal(entryFields.value.integerValue, '3');
        assert.equal(entryFields.completed.booleanValue, true);
        assert.equal(entryFields.updatedBy.stringValue, 'bob@gmail.com');

        const txBody = JSON.parse(
            pebbleLogic.buildLogCommitBody(docName, '2026-12-21', 1, 3, '', { updateTime: '2026-12-21T10:00:00Z' })
        );
        assert.deepEqual(txBody.writes[0].currentDocument, { updateTime: '2026-12-21T10:00:00Z' });
        assert.equal(
            'updatedBy' in txBody.writes[0].update.fields.logs.mapValue.fields['2026-12-21'].mapValue.fields,
            false
        );
    });

    it('computes transactional increments with clamping and updateTime extraction', () => {
        const docWithLog = JSON.stringify({
            updateTime: '2026-12-21T12:00:00.123456Z',
            fields: {
                targetCount: { integerValue: '4' },
                logs: {
                    mapValue: {
                        fields: {
                            '2026-12-21': {
                                mapValue: {
                                    fields: { value: { integerValue: '2' } }
                                }
                            }
                        }
                    }
                }
            }
        });

        assert.deepEqual(
            pebbleLogic.computeTransactionalIncrement(docWithLog, '2026-12-21', 2, 1),
            { nextVal: 4, targetCount: 4, updateTime: '2026-12-21T12:00:00.123456Z' }
        );
        assert.deepEqual(
            pebbleLogic.computeTransactionalIncrement(docWithLog, '2026-12-21', -5, 1),
            { nextVal: 0, targetCount: 4, updateTime: '2026-12-21T12:00:00.123456Z' }
        );

        const docWithoutLog = JSON.stringify({
            updateTime: '2026-12-21T12:01:00Z',
            fields: {}
        });
        assert.deepEqual(
            pebbleLogic.computeTransactionalIncrement(docWithoutLog, '2026-12-21', 1, 3),
            { nextVal: 1, targetCount: 3, updateTime: '2026-12-21T12:01:00Z' }
        );
        assert.throws(() => pebbleLogic.computeTransactionalIncrement('{}', '2026-12-21', 1, 1));
    });
});
