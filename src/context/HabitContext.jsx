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
    const [sharedState, setSharedState] = useState({
        items: [],
        loadedKey: null
    });

    const storage = useMemo(() => {
        return createStorageInterface(user?.uid, user?.email);
    }, [user?.uid, user?.email]);

    const activeKey = user ? user.uid : (isGuest ? "guest" : null);

    useEffect(() => {
        if (!activeKey) return;

        let active = true;
        let unsubscribeOwn;
        let unsubscribeShared;

        try {
            unsubscribeOwn = storage.subscribeToHabits((data) => {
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

        try {
            unsubscribeShared = storage.subscribeToSharedHabits(
                (data) => {
                    if (!active) return;
                    setSharedState({
                        items: data,
                        loadedKey: activeKey
                    });
                },
                () => {
                    if (!active) return;
                    setSharedState({
                        items: [],
                        loadedKey: activeKey
                    });
                }
            );
        } catch (err) {
            console.warn("Error subscribing to shared habits:", err);
        }

        return () => {
            active = false;
            if (unsubscribeOwn) unsubscribeOwn();
            if (unsubscribeShared) unsubscribeShared();
        };
    }, [activeKey, storage]);

    const habits = activeKey ? subscriptionState.habits : [];
    const incomingShared = useMemo(() => {
        return activeKey && sharedState.loadedKey === activeKey ? sharedState.items : [];
    }, [activeKey, sharedState]);

    const sharedHabits = useMemo(() => {
        return incomingShared
            .filter(h => h.myShareStatus === 'accepted')
            .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    }, [incomingShared]);

    const pendingInvites = useMemo(() => {
        return incomingShared
            .filter(h => h.myShareStatus === 'pending')
            .sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    }, [incomingShared]);

    const loading = Boolean(activeKey) && subscriptionState.loadedKey !== activeKey;
    const error = activeKey ? subscriptionState.error : null;

    const value = {
        habits,
        sharedHabits,
        pendingInvites,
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
