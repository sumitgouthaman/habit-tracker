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
