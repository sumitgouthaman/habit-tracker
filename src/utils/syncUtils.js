const ALLOWED_HABIT_FIELDS = [
    'id',
    'title',
    'type',
    'targetCount',
    'createdAt',
    'archived',
    'logs',
    'increments',
    'frequency',
    'derivedFrom'
];

/**
 * Recursively converts Firestore Timestamp-like objects ({ seconds, nanoseconds })
 * and ISO date strings on `createdAt` / `updatedAt` fields into JS Date objects
 * (which the Firestore SDK stores as native Timestamp values).
 */
export function convertHabitDates(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    if (obj instanceof Date) return obj;
    if (Array.isArray(obj)) return obj.map(convertHabitDates);

    if (
        obj.seconds !== undefined &&
        obj.nanoseconds !== undefined &&
        Object.keys(obj).length <= 3
    ) {
        return new Date(obj.seconds * 1000 + obj.nanoseconds / 1000000);
    }

    const result = {};
    for (const [key, value] of Object.entries(obj)) {
        if (typeof value === 'string' && (key === 'createdAt' || key === 'updatedAt')) {
            const parsed = new Date(value);
            result[key] = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
        } else if (value && typeof value === 'object') {
            result[key] = convertHabitDates(value);
        } else {
            result[key] = value;
        }
    }
    return result;
}

/**
 * Converts dates and strips non-schema fields from a habit before writing to Firestore.
 */
export function sanitizeHabitForFirestore(rawHabit) {
    const converted = convertHabitDates(rawHabit);
    const sanitized = {};

    for (const field of ALLOWED_HABIT_FIELDS) {
        if (converted[field] !== undefined) {
            sanitized[field] = converted[field];
        }
    }

    if (!(sanitized.createdAt instanceof Date) || Number.isNaN(sanitized.createdAt.getTime())) {
        sanitized.createdAt = new Date();
    }

    sanitized.archived = Boolean(sanitized.archived);

    const parsedTarget = Number(sanitized.targetCount);
    sanitized.targetCount = Number.isFinite(parsedTarget) && parsedTarget > 0 ? parsedTarget : 1;

    return sanitized;
}

/**
 * Strips sharing ACLs and client-only metadata before exporting a portable JSON backup.
 */
export function stripSharingForExport(habit) {
    if (!habit || typeof habit !== 'object') return habit;
    const cleaned = {};
    for (const field of ALLOWED_HABIT_FIELDS) {
        if (habit[field] !== undefined) {
            cleaned[field] = habit[field];
        }
    }
    return cleaned;
}

/**
 * Re-attaches live sharing ACL fields from an existing Firestore habit document when
 * importing a backup over the same habit ID (unless the imported habit is derived).
 */
export function preserveExistingSharingOnImport(sanitizedHabit, existingHabit) {
    if (!sanitizedHabit || !existingHabit || sanitizedHabit.derivedFrom) {
        return sanitizedHabit;
    }
    const preserved = { ...sanitizedHabit };
    if (Array.isArray(existingHabit.sharedEmails) && existingHabit.sharedEmails.length > 0) {
        preserved.sharedEmails = existingHabit.sharedEmails;
        if (Array.isArray(existingHabit.acceptedEmails)) {
            preserved.acceptedEmails = existingHabit.acceptedEmails.filter(e => existingHabit.sharedEmails.includes(e));
        }
        if (existingHabit.sharedWith && typeof existingHabit.sharedWith === 'object') {
            preserved.sharedWith = existingHabit.sharedWith;
        }
        if (typeof existingHabit.ownerEmail === 'string') {
            preserved.ownerEmail = existingHabit.ownerEmail;
        }
    }
    return preserved;
}
