import {
    collection,
    doc,
    setDoc,
    getDocs,
    query,
    where,
    updateDoc,
    onSnapshot,
    serverTimestamp,
    writeBatch
} from "firebase/firestore";
import { db } from "./firebase";
import { FIRESTORE_BATCH_SIZE } from "./constants.js";
import { getPeriodKey } from "../utils/habitUtils.js";
import { sanitizeHabitForFirestore } from "../utils/syncUtils.js";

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
    return querySnapshot.docs.map(d => d.data());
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
        const habits = snapshot.docs.map(d => d.data());
        callback(habits);
    });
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

// --- Log Operations ---

export async function updateLog(userId, habitId, date, value, targetCount, type = 'daily') {
    const periodKey = date instanceof Date ? getPeriodKey(date, type) : date;
    const habitRef = doc(db, USERS_COLLECTION, userId, HABITS_COLLECTION, habitId);
    const isCompleted = value >= targetCount;

    await updateDoc(habitRef, {
        [`logs.${periodKey}`]: {
            value: value,
            completed: isCompleted,
            updatedAt: serverTimestamp()
        }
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
        habits: habits
    };
}

export async function importUserData(userId, data) {
    if (!data || !data.habits || !Array.isArray(data.habits)) {
        throw new Error("Invalid import file format. Missing 'habits' array.");
    }

    let batch = writeBatch(db);
    let count = 0;

    for (const rawHabit of data.habits) {
        const habit = sanitizeHabitForFirestore(rawHabit);
        if (!habit.id) continue;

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
