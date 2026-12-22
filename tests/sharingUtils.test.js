import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeEmail,
    isValidEmail,
    formatEmailShort,
    getHabitKey,
    buildSharingFields,
    decorateOwnHabit,
    decorateSharedHabit
} from '../src/utils/sharingUtils.js';
import {
    stripSharingForExport,
    preserveExistingSharingOnImport
} from '../src/utils/syncUtils.js';

describe('sharingUtils', () => {
    it('normalizes and validates email addresses', () => {
        assert.equal(normalizeEmail('  Alice.Smith@Gmail.COM '), 'alice.smith@gmail.com');
        assert.equal(isValidEmail('  Alice.Smith@Gmail.COM '), true);
        assert.equal(isValidEmail('not-an-email'), false);
        assert.equal(isValidEmail('missing-domain@'), false);
        assert.equal(formatEmailShort('Alice@gmail.com'), 'alice');
        assert.equal(formatEmailShort(''), 'Someone');
    });

    it('builds normalized sharing fields, excludes owner email, keeps acceptedEmails subset, and caps at 20', () => {
        const raw = {
            'Owner@Gmail.com': { role: 'complete' },
            ' Bob@Gmail.com ': { role: 'complete' },
            'carol@gmail.com': { role: 'invalid-role' },
            'bad-email': { role: 'view' }
        };
        for (let i = 0; i < 25; i++) {
            raw[`extra${i}@example.com`] = { role: 'view' };
        }

        const built = buildSharingFields(
            'owner@gmail.com',
            raw,
            [' Bob@Gmail.com ', 'bob@gmail.com', 'removed@gmail.com', 'owner@gmail.com']
        );
        assert.equal(built.ownerEmail, 'owner@gmail.com');
        assert.equal(built.sharedEmails.length, 20);
        assert.equal(built.sharedEmails.includes('owner@gmail.com'), false);
        assert.deepEqual(built.sharedWith['bob@gmail.com'], { role: 'complete' });
        assert.deepEqual(built.sharedWith['carol@gmail.com'], { role: 'view' });
        assert.deepEqual(built.acceptedEmails, ['bob@gmail.com']);
    });

    it('decorates own and incoming shared habits and generates collision-free habit keys', () => {
        const own = decorateOwnHabit({ id: 'h1', title: 'Read' }, 'uid_a');
        assert.equal(own.isSharedWithMe, false);
        assert.equal(own.myRole, 'owner');
        assert.equal(getHabitKey(own), 'h1');

        const sharedAccepted = decorateSharedHabit(
            {
                id: 'h1',
                title: 'Shared Read',
                acceptedEmails: ['bob@gmail.com'],
                sharedWith: {
                    'bob@gmail.com': { role: 'complete' }
                }
            },
            'uid_a',
            'Bob@gmail.com'
        );
        assert.equal(sharedAccepted.isSharedWithMe, true);
        assert.equal(sharedAccepted.myRole, 'complete');
        assert.equal(sharedAccepted.myShareStatus, 'accepted');
        assert.equal(getHabitKey(sharedAccepted), 'uid_a:h1');
        assert.notEqual(getHabitKey(own), getHabitKey(sharedAccepted));

        const sharedPending = decorateSharedHabit(
            {
                id: 'h2',
                title: 'Pending Read',
                acceptedEmails: [],
                sharedWith: {
                    'bob@gmail.com': { role: 'complete', status: 'accepted' }
                }
            },
            'uid_a',
            'Bob@gmail.com'
        );
        assert.equal(sharedPending.myShareStatus, 'pending');
    });

    it('strips sharing ACLs on export and preserves live ACLs including acceptedEmails on import over non-derived habits', () => {
        const liveHabit = {
            id: 'h1',
            title: 'Water',
            type: 'daily',
            targetCount: 8,
            createdAt: new Date(),
            archived: false,
            logs: {},
            ownerEmail: 'alice@gmail.com',
            sharedEmails: ['bob@gmail.com'],
            acceptedEmails: ['bob@gmail.com', 'stale@gmail.com'],
            sharedWith: { 'bob@gmail.com': { role: 'view' } },
            lastLogKey: '2026-12-21',
            isSharedWithMe: false
        };

        const exported = stripSharingForExport(liveHabit);
        assert.equal('sharedEmails' in exported, false);
        assert.equal('acceptedEmails' in exported, false);
        assert.equal('sharedWith' in exported, false);
        assert.equal('ownerEmail' in exported, false);
        assert.equal('lastLogKey' in exported, false);

        const restored = preserveExistingSharingOnImport(exported, liveHabit);
        assert.deepEqual(restored.sharedEmails, ['bob@gmail.com']);
        assert.deepEqual(restored.acceptedEmails, ['bob@gmail.com']);
        assert.deepEqual(restored.sharedWith, { 'bob@gmail.com': { role: 'view' } });
        assert.equal(restored.ownerEmail, 'alice@gmail.com');

        const derivedImport = preserveExistingSharingOnImport({ ...exported, derivedFrom: 'root1' }, liveHabit);
        assert.equal('sharedEmails' in derivedImport, false);
        assert.equal('acceptedEmails' in derivedImport, false);
    });
});
