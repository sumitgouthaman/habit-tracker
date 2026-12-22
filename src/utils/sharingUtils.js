import { MAX_SHARED_RECIPIENTS } from '../lib/constants.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalizes an email address to trimmed lowercase.
 */
export function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/**
 * Validates whether a string is a well-formed email within Firestore rule bounds.
 */
export function isValidEmail(email) {
    const normalized = normalizeEmail(email);
    return normalized.length > 0 && normalized.length <= 254 && EMAIL_REGEX.test(normalized);
}

/**
 * Returns a compact display label for an email (local-part before '@', or fallback).
 */
export function formatEmailShort(email) {
    const normalized = normalizeEmail(email);
    if (!normalized) return 'Someone';
    const atIdx = normalized.indexOf('@');
    return atIdx > 0 ? normalized.slice(0, atIdx) : normalized;
}

/**
 * Returns a stable unique React/lookup key across owned and incoming shared habits.
 */
export function getHabitKey(habit) {
    if (!habit) return '';
    return habit.isSharedWithMe && habit.ownerId
        ? `${habit.ownerId}:${habit.id}`
        : habit.id;
}

/**
 * Builds normalized Firestore sharing fields (`ownerEmail`, `sharedEmails`, `acceptedEmails`,
 * `sharedWith`) from a draft `sharedWith` map and existing `acceptedEmails` list, filtering
 * invalid entries and the owner's own email.
 */
export function buildSharingFields(ownerEmail, rawSharedWith = {}, rawAcceptedEmails = []) {
    const normalizedOwner = normalizeEmail(ownerEmail);
    const sharedWith = {};
    const sharedEmails = [];

    if (rawSharedWith && typeof rawSharedWith === 'object') {
        for (const [rawKey, entry] of Object.entries(rawSharedWith)) {
            const email = normalizeEmail(rawKey);
            if (!isValidEmail(email)) continue;
            if (normalizedOwner && email === normalizedOwner) continue;
            if (sharedWith[email]) continue;
            if (sharedEmails.length >= MAX_SHARED_RECIPIENTS) break;

            const role = entry?.role === 'complete' ? 'complete' : 'view';
            sharedWith[email] = { role };
            sharedEmails.push(email);
        }
    }

    const acceptedSet = new Set();
    const acceptedEmails = [];
    if (Array.isArray(rawAcceptedEmails)) {
        for (const rawEmail of rawAcceptedEmails) {
            const email = normalizeEmail(rawEmail);
            if (!sharedWith[email] || acceptedSet.has(email)) continue;
            acceptedSet.add(email);
            acceptedEmails.push(email);
        }
    }

    return {
        ownerEmail: normalizedOwner,
        sharedEmails,
        acceptedEmails,
        sharedWith
    };
}

/**
 * Annotates an owned habit with client-side ownership metadata.
 */
export function decorateOwnHabit(habit, userId) {
    return {
        ...habit,
        ownerId: userId || 'local',
        isSharedWithMe: false,
        myRole: 'owner',
        myShareStatus: 'owner'
    };
}

/**
 * Annotates an incoming shared habit with client-side role & invite status metadata.
 */
export function decorateSharedHabit(habit, ownerId, currentUserEmail) {
    const email = normalizeEmail(currentUserEmail);
    const entry = (email && habit?.sharedWith?.[email]) || null;
    const isAccepted = Boolean(email) && Array.isArray(habit?.acceptedEmails) && habit.acceptedEmails.includes(email);
    return {
        ...habit,
        ownerId: ownerId || '',
        isSharedWithMe: true,
        myRole: entry?.role === 'complete' ? 'complete' : 'view',
        myShareStatus: isAccepted ? 'accepted' : 'pending'
    };
}
