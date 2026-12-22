import {
    collection,
    collectionGroup,
    doc,
    setDoc,
    getDocs,
    query,
    where,
    updateDoc,
    onSnapshot,
    serverTimestamp,
    writeBatch,
    runTransaction,
    FieldPath,
    arrayUnion,
    arrayRemove,
    deleteField
} from "firebase/firestore";
import { db } from "./firebase";
import { FIRESTORE_BATCH_SIZE, MAX_SHARED_RECIPIENTS } from "./constants.js";
import { getPeriodKey } from "../utils/habitUtils.js";
import {
    sanitizeHabitForFirestore,
    stripSharingForExport,
    preserveExistingSharingOnImport
} from "../utils/syncUtils.js";
import {
    normalizeEmail,
    isValidEmail,
    buildSharingFields,
    decorateOwnHabit,
    decorateSharedHabit
} from "../utils/sharingUtils.js";

const USERS_COLLECTION = "users";
const HABITS_COLLECTION = "habits";

export { getPeriodKey };

// --- Habit Operations ---

export async function createHabit(userId, habitData) {
    const newHabitRef = doc(collection(db, USERS_COLLECTION, userId, HABITS_COLLECTION));

    await setDoc(newHabitRef, {
        ...habitData,
        id: newHabitRef.id,
        createdAt: serverTimestamp(),
        archived: habitData.archived || false,
        logs: habitData.logs || {}
    });

    return newHabitRef.id;
}

export async function getUserHabits(userId) {
    const q = query(
        collection(db, USERS_COLLECTION, userId, HABITS_COLLECTION),
        where("archived", "==", false)
    );

    const querySnapshot = await getDocs(q);
    return querySnapshot.docs.map(d => decorateOwnHabit({ ...d.data(), id: d.id }, userId));
}

async function getAllUserHabits(userId) {
    const querySnapshot = await getDocs(
        collection(db, USERS_COLLECTION, userId, HABITS_COLLECTION)
    );
    return querySnapshot.docs.map(d => ({ ...d.data(), id: d.id }));
}

export function subscribeToHabits(userId, callback) {
    const q = query(
        collection(db, USERS_COLLECTION, userId, HABITS_COLLECTION),
        where("archived", "==", false)
    );

    return onSnapshot(q, (snapshot) => {
        const habits = snapshot.docs.map(d => decorateOwnHabit({ ...d.data(), id: d.id }, userId));
        callback(habits);
    });
}

export function subscribeToSharedHabits(userId, userEmail, callback, onError) {
    const email = normalizeEmail(userEmail);
    if (!email) {
        callback([]);
        return () => {};
    }

    const q = query(
        collectionGroup(db, HABITS_COLLECTION),
        where("sharedEmails", "array-contains", email),
        where("archived", "==", false)
    );

    return onSnapshot(
        q,
        (snapshot) => {
            const shared = snapshot.docs
                .map((d) => {
                    const ownerId = d.ref.parent.parent?.id || "";
                    return decorateSharedHabit({ ...d.data(), id: d.id }, ownerId, email);
                })
                .filter((h) => h.ownerId && h.ownerId !== userId && !h.derivedFrom);
            callback(shared);
        },
        (err) => {
            console.warn("Error subscribing to shared habits:", err);
            if (onError) {
                onError(err);
            } else {
                callback([]);
            }
        }
    );
}

export async function updateHabit(userId, habitId, updates) {
    const habitRef = doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habitId);
    await updateDoc(habitRef, updates);
}

export async function deleteHabit(userId, habitId) {
    const batch = writeBatch(db);
    const habitRef = doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habitId);
    batch.update(habitRef, { archived: true });

    const derivedQuery = query(
        collection(db, USERS_COLLECTION, userId, HABITS_COLLECTION),
        where("derivedFrom", "==", habitId)
    );
    const derivedSnapshot = await getDocs(derivedQuery);
    for (const derivedDoc of derivedSnapshot.docs) {
        batch.update(derivedDoc.ref, { archived: true });
    }

    await batch.commit();
}

// --- Sharing Operations ---

/**
 * Adds, re-roles, or removes (role === null) a single recipient. Runs as a transaction on
 * the latest ACL so concurrent recipient accept/leave writes are never reverted by a stale
 * client snapshot of `sharedWith`.
 */
export async function updateShareRecipient(userId, ownerEmail, habitId, recipientEmail, role) {
    const email = normalizeEmail(recipientEmail);
    if (!isValidEmail(email)) {
        throw new Error("Please enter a valid Google email address.");
    }
    const habitRef = doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habitId);

    await runTransaction(db, async (transaction) => {
        const snap = await transaction.get(habitRef);
        if (!snap.exists()) {
            throw new Error("Habit not found.");
        }
        const data = snap.data();
        if (data.derivedFrom) {
            throw new Error("Derived habits cannot be shared.");
        }

        const current = { ...(data.sharedWith && typeof data.sharedWith === 'object' ? data.sharedWith : {}) };
        const currentAccepted = Array.isArray(data.acceptedEmails) ? data.acceptedEmails : [];
        if (role === null) {
            delete current[email];
        } else {
            const cleanRole = role === 'complete' ? 'complete' : 'view';
            if (!current[email] && Object.keys(current).length >= MAX_SHARED_RECIPIENTS) {
                throw new Error(`You can share a habit with up to ${MAX_SHARED_RECIPIENTS} people.`);
            }
            current[email] = { role: cleanRole };
        }

        transaction.update(habitRef, buildSharingFields(ownerEmail, current, currentAccepted));
    });
}

export async function acceptSharedHabit(ownerId, habitId, userEmail) {
    const email = normalizeEmail(userEmail);
    if (!ownerId || !habitId || !email) {
        throw new Error("Missing required fields to accept shared habit.");
    }
    const habitRef = doc(db, USERS_COLLECTION, ownerId, HABITS_COLLECTION, habitId);
    await updateDoc(habitRef, { acceptedEmails: arrayUnion(email) });
}

export async function leaveSharedHabit(ownerId, habitId, userEmail) {
    const email = normalizeEmail(userEmail);
    if (!ownerId || !habitId || !email) {
        throw new Error("Missing required fields to leave shared habit.");
    }
    const habitRef = doc(db, USERS_COLLECTION, ownerId, HABITS_COLLECTION, habitId);
    await updateDoc(
        habitRef,
        "sharedEmails",
        arrayRemove(email),
        "acceptedEmails",
        arrayRemove(email),
        new FieldPath("sharedWith", email),
        deleteField()
    );
}

// --- Log Operations ---

export async function updateLog(userId, userEmail, habitId, date, value, targetCount, type = 'daily', options = {}) {
    const targetOwnerId = options.ownerId || userId;
    const periodKey = date instanceof Date ? getPeriodKey(date, type) : date;
    const habitRef = doc(db, USERS_COLLECTION, targetOwnerId, HABITS_COLLECTION, habitId);
    const isCompleted = value >= targetCount;
    const normalizedEmail = normalizeEmail(userEmail);

    const logEntry = {
        value: value,
        completed: isCompleted,
        updatedAt: serverTimestamp()
    };
    if (normalizedEmail) {
        logEntry.updatedBy = normalizedEmail;
    }

    await updateDoc(habitRef, {
        [`logs.${periodKey}`]: logEntry,
        lastLogKey: periodKey
    });
}

export async function incrementLog(userId, userEmail, habitId, date, delta, targetCount, type = 'daily', options = {}) {
    const targetOwnerId = options.ownerId || userId;
    const periodKey = date instanceof Date ? getPeriodKey(date, type) : date;
    const habitRef = doc(db, USERS_COLLECTION, targetOwnerId, HABITS_COLLECTION, habitId);
    const normalizedEmail = normalizeEmail(userEmail);

    return runTransaction(db, async (transaction) => {
        const snap = await transaction.get(habitRef);
        if (!snap.exists()) {
            throw new Error("Habit not found.");
        }
        const data = snap.data();
        const currentVal = data.logs?.[periodKey]?.value || 0;
        const nextVal = Math.max(0, currentVal + delta);
        const effectiveTarget = data.targetCount || targetCount || 1;
        const logEntry = {
            value: nextVal,
            completed: nextVal >= effectiveTarget,
            updatedAt: serverTimestamp()
        };
        if (normalizedEmail) {
            logEntry.updatedBy = normalizedEmail;
        }
        transaction.update(habitRef, {
            [`logs.${periodKey}`]: logEntry,
            lastLogKey: periodKey
        });
        return nextVal;
    });
}

export async function deleteUserData(userId) {
    const habits = await getAllUserHabits(userId);
    let batch = writeBatch(db);
    let count = 0;

    for (const habit of habits) {
        batch.delete(doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habit.id));
        count++;
        if (count >= FIRESTORE_BATCH_SIZE) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
        }
    }

    if (count > 0) {
        await batch.commit();
    }
}

// --- Data Management ---

export async function exportUserData(userId) {
    const habits = await getAllUserHabits(userId);
    return {
        version: 1,
        exportedAt: new Date().toISOString(),
        habits: habits.map(stripSharingForExport)
    };
}

export async function importUserData(userId, data) {
    if (!data || !data.habits || !Array.isArray(data.habits)) {
        throw new Error("Invalid import file format. Missing 'habits' array.");
    }

    const existingHabits = await getAllUserHabits(userId);
    const existingById = new Map(existingHabits.map(h => [h.id, h]));

    let batch = writeBatch(db);
    let count = 0;

    for (const rawHabit of data.habits) {
        const sanitized = sanitizeHabitForFirestore(rawHabit);
        if (!sanitized.id) continue;

        const habit = preserveExistingSharingOnImport(sanitized, existingById.get(sanitized.id));
        const habitRef = doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habit.id);
        batch.set(habitRef, habit);
        count++;

        if (count >= FIRESTORE_BATCH_SIZE) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
        }
    }

    if (count > 0) {
        await batch.commit();
    }
}
