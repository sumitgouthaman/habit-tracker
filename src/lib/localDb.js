import { getPeriodKey } from "../utils/habitUtils.js";
import { decorateOwnHabit } from "../utils/sharingUtils.js";

const STORAGE_KEY = "habitTracker_habits";
const GUEST_MODE_KEY = "habitTracker_guestMode";

export { getPeriodKey };

// --- Helpers ---

// Generate a unique ID (similar to Firestore auto-generated IDs)
const generateId = () => {
    return 'local_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
};

// --- Storage Helpers ---

const getStoredHabits = () => {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch (e) {
        console.error("Error reading from localStorage:", e);
        return [];
    }
};

const setStoredHabits = (habits) => {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
        // Dispatch a custom event for same-tab updates
        window.dispatchEvent(new CustomEvent('localHabitsChanged', { detail: habits }));
    } catch (e) {
        console.error("Error writing to localStorage:", e);
    }
};

// --- Guest Mode ---

// Check if guest mode should be active (either explicitly set OR has local data)
export const isGuestMode = () => {
    // If explicitly set as guest, return true
    if (localStorage.getItem(GUEST_MODE_KEY) === 'true') {
        return true;
    }
    // Also auto-enable if there's local habit data (for returning users)
    const habits = getStoredHabits();
    return habits.length > 0;
};

export const setGuestMode = (value) => {
    if (value) {
        localStorage.setItem(GUEST_MODE_KEY, 'true');
    } else {
        localStorage.removeItem(GUEST_MODE_KEY);
    }
};

// --- Habit Operations ---

export async function createHabit(habitData) {
    const habits = getStoredHabits();
    const newId = generateId();

    const newHabit = {
        ...habitData,
        id: newId,
        createdAt: new Date().toISOString(),
        archived: false,
        logs: {}
    };

    habits.push(newHabit);
    setStoredHabits(habits);

    return newId;
}

export async function getUserHabits() {
    const habits = getStoredHabits();
    return habits.filter(h => !h.archived).map(h => decorateOwnHabit(h, 'local'));
}

export async function getAllHabits() {
    return getStoredHabits();
}

export function subscribeToHabits(callback) {
    // Initial call with current data
    const initialHabits = getStoredHabits().filter(h => !h.archived).map(h => decorateOwnHabit(h, 'local'));
    // Use setTimeout to make this async-like
    setTimeout(() => callback(initialHabits), 0);

    // Listen for changes from same tab
    const handleLocalChange = (e) => {
        const habits = e.detail.filter(h => !h.archived).map(h => decorateOwnHabit(h, 'local'));
        callback(habits);
    };

    // Listen for changes from other tabs
    const handleStorageChange = (e) => {
        if (e.key === STORAGE_KEY) {
            try {
                const habits = e.newValue ? JSON.parse(e.newValue) : [];
                callback(habits.filter(h => !h.archived).map(h => decorateOwnHabit(h, 'local')));
            } catch (err) {
                console.error("Error parsing storage event:", err);
            }
        }
    };

    window.addEventListener('localHabitsChanged', handleLocalChange);
    window.addEventListener('storage', handleStorageChange);

    // Return unsubscribe function
    return () => {
        window.removeEventListener('localHabitsChanged', handleLocalChange);
        window.removeEventListener('storage', handleStorageChange);
    };
}

export async function updateHabit(habitId, updates) {
    const habits = getStoredHabits();
    const index = habits.findIndex(h => h.id === habitId);

    if (index !== -1) {
        habits[index] = { ...habits[index], ...updates };
        setStoredHabits(habits);
    }
}

export async function deleteHabit(habitId) {
    // Logical delete (archive) along with any derived children
    const habits = getStoredHabits();
    const updated = habits.map(h =>
        h.id === habitId || h.derivedFrom === habitId
            ? { ...h, archived: true }
            : h
    );
    setStoredHabits(updated);
}

// --- Log Operations ---

export async function updateLog(habitId, date, value, targetCount, type = 'daily') {
    const periodKey = date instanceof Date ? getPeriodKey(date, type) : date;
    const isCompleted = value >= targetCount;

    const habits = getStoredHabits();
    const index = habits.findIndex(h => h.id === habitId);

    if (index !== -1) {
        const habit = habits[index];
        habit.logs = habit.logs || {};
        habit.logs[periodKey] = {
            value: value,
            completed: isCompleted,
            updatedAt: new Date().toISOString()
        };
        habits[index] = habit;
        setStoredHabits(habits);
    }
}

export async function incrementLog(habitId, date, delta, targetCount, type = 'daily') {
    const periodKey = date instanceof Date ? getPeriodKey(date, type) : date;
    const habits = getStoredHabits();
    const index = habits.findIndex(h => h.id === habitId);
    if (index === -1) return 0;

    const currentVal = habits[index].logs?.[periodKey]?.value || 0;
    const nextVal = Math.max(0, currentVal + delta);
    await updateLog(habitId, date, nextVal, targetCount, type);
    return nextVal;
}

// --- Data Management ---

export async function exportUserData() {
    const habits = await getAllHabits();
    return {
        version: 1,
        exportedAt: new Date().toISOString(),
        habits: habits
    };
}

export async function importUserData(data) {
    if (!data || !data.habits || !Array.isArray(data.habits)) {
        throw new Error("Invalid import file format. Missing 'habits' array.");
    }

    // Replace all habits with imported data
    setStoredHabits(data.habits);
}

export async function deleteUserData() {
    setStoredHabits([]);
}

// --- Sync Helpers ---

export function hasLocalData() {
    const habits = getStoredHabits();
    return habits.length > 0;
}

export function getLocalHabitsForSync() {
    return getStoredHabits();
}

export function clearLocalData() {
    localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent('localHabitsChanged', { detail: [] }));
}
