import { createContext, useContext, useEffect, useState, useMemo } from "react";
import { useAuth } from "./AuthContext";
import { createStorageInterface, getPeriodKey } from "../lib/storage";

const HabitContext = createContext();

export function HabitProvider({ children }) {
    const { user, isGuest } = useAuth();
    const [subscriptionState, setSubscriptionState] = useState({
        habits: [],
        loadedKey: null,
        error: null
    });

    const storage = useMemo(() => {
        return createStorageInterface(user?.uid);
    }, [user?.uid]);

    const activeKey = user ? user.uid : (isGuest ? "guest" : null);

    useEffect(() => {
        if (!activeKey) return;

        let active = true;
        let unsubscribe;

        try {
            unsubscribe = storage.subscribeToHabits((data) => {
                if (!active) return;
                setSubscriptionState({
                    habits: data,
                    loadedKey: activeKey,
                    error: null
                });
            });
        } catch (err) {
            console.error("Error subscribing to habits:", err);
            Promise.resolve().then(() => {
                if (!active) return;
                setSubscriptionState({
                    habits: [],
                    loadedKey: activeKey,
                    error: err.message
                });
            });
        }

        return () => {
            active = false;
            if (unsubscribe) unsubscribe();
        };
    }, [activeKey, storage]);

    const habits = activeKey ? subscriptionState.habits : [];
    const loading = Boolean(activeKey) && subscriptionState.loadedKey !== activeKey;
    const error = activeKey ? subscriptionState.error : null;

    const value = {
        habits,
        loading,
        error,
        storage
    };

    return (
        <HabitContext.Provider value={value}>
            {children}
        </HabitContext.Provider>
    );
}

export function useHabits() {
    return useContext(HabitContext);
}

export { getPeriodKey };
