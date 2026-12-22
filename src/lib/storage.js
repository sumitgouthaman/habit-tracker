import * as firebaseDb from "./db";
import * as localDb from "./localDb";
import { convertHabitDates } from "../utils/syncUtils.js";

/**
 * Creates a unified storage interface that routes to either Firebase or local storage
 * based on whether there's a logged-in user.
 * 
 * @param {string|null} userId - Firebase user ID, or null for guest/local mode
 * @param {string|null} userEmail - Firebase user email, or null for guest/local mode
 * @returns {Object} Storage interface with all database operations
 */
export function createStorageInterface(userId, userEmail = null) {
    if (userId) {
        // Logged-in user: use Firebase
        return {
            createHabit: (data) => firebaseDb.createHabit(userId, data),
            getUserHabits: () => firebaseDb.getUserHabits(userId),
            subscribeToHabits: (callback) => firebaseDb.subscribeToHabits(userId, callback),
            subscribeToSharedHabits: (callback, onError) => firebaseDb.subscribeToSharedHabits(userId, userEmail, callback, onError),
            updateHabit: (id, updates) => firebaseDb.updateHabit(userId, id, updates),
            deleteHabit: (id) => firebaseDb.deleteHabit(userId, id),
            updateShareRecipient: (id, email, role) => firebaseDb.updateShareRecipient(userId, userEmail, id, email, role),
            acceptSharedHabit: (ownerId, habitId) => firebaseDb.acceptSharedHabit(ownerId, habitId, userEmail),
            leaveSharedHabit: (ownerId, habitId) => firebaseDb.leaveSharedHabit(ownerId, habitId, userEmail),
            updateLog: (id, date, val, target, type, options) => firebaseDb.updateLog(userId, userEmail, id, date, val, target, type, options),
            incrementLog: (id, date, delta, target, type, options) => firebaseDb.incrementLog(userId, userEmail, id, date, delta, target, type, options),
            exportUserData: () => firebaseDb.exportUserData(userId),
            importUserData: (data) => firebaseDb.importUserData(userId, data),
            deleteUserData: () => firebaseDb.deleteUserData(userId),
            isLocal: false
        };
    } else {
        // Guest mode: use local storage
        const requireSignIn = async () => {
            throw new Error("Please sign in with Google to share habits.");
        };
        return {
            createHabit: (data) => localDb.createHabit(data),
            getUserHabits: () => localDb.getUserHabits(),
            subscribeToHabits: (callback) => localDb.subscribeToHabits(callback),
            subscribeToSharedHabits: (callback) => {
                setTimeout(() => callback([]), 0);
                return () => {};
            },
            updateHabit: (id, updates) => localDb.updateHabit(id, updates),
            deleteHabit: (id) => localDb.deleteHabit(id),
            updateShareRecipient: requireSignIn,
            acceptSharedHabit: requireSignIn,
            leaveSharedHabit: requireSignIn,
            updateLog: (id, date, val, target, type) => localDb.updateLog(id, date, val, target, type),
            incrementLog: (id, date, delta, target, type) => localDb.incrementLog(id, date, delta, target, type),
            exportUserData: () => localDb.exportUserData(),
            importUserData: (data) => localDb.importUserData(data),
            deleteUserData: () => localDb.deleteUserData(),
            isLocal: true
        };
    }
}

// Re-export getPeriodKey for convenience
export { getPeriodKey } from "../utils/habitUtils.js";

// Export sync helpers from localDb
export { hasLocalData, getLocalHabitsForSync, clearLocalData } from "./localDb";

// Export Firebase functions for sync operations
export const syncLocalToFirebase = async (userId, localHabits) => {
    // Sync non-derived habits first so we can remap derivedFrom IDs
    const idMap = {};

    const nonDerived = localHabits.filter(h => !h.derivedFrom);
    const derived = localHabits.filter(h => h.derivedFrom);

    for (const habit of nonDerived) {
        const habitData = {
            title: habit.title,
            type: habit.type,
            targetCount: habit.targetCount,
            logs: convertHabitDates(habit.logs || {}),
            archived: habit.archived || false
        };
        if (habit.frequency) habitData.frequency = habit.frequency;
        if (habit.increments) habitData.increments = habit.increments;

        const newId = await firebaseDb.createHabit(userId, habitData);
        idMap[habit.id] = newId;
    }

    for (const habit of derived) {
        const habitData = {
            title: habit.title,
            type: habit.type,
            targetCount: habit.targetCount,
            logs: {},
            archived: habit.archived || false,
            derivedFrom: idMap[habit.derivedFrom] || habit.derivedFrom
        };
        if (habit.frequency) habitData.frequency = habit.frequency;

        await firebaseDb.createHabit(userId, habitData);
    }
};
