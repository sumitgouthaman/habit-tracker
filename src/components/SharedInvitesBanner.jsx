import { useState } from 'react';
import { Users, Check, X } from 'lucide-react';
import { useHabits } from '../context/HabitContext';
import { getHabitKey } from '../utils/sharingUtils';

export default function SharedInvitesBanner({ invites }) {
    const { storage } = useHabits();
    const [busyKey, setBusyKey] = useState(null);

    if (!invites || invites.length === 0) return null;

    const handleAccept = async (habit) => {
        const key = getHabitKey(habit);
        setBusyKey(key);
        try {
            await storage.acceptSharedHabit(habit.ownerId, habit.id);
        } catch (err) {
            console.error('Failed to accept invite:', err);
            alert('Failed to accept shared habit invite.');
        } finally {
            setBusyKey(null);
        }
    };

    const handleDecline = async (habit) => {
        const key = getHabitKey(habit);
        setBusyKey(key);
        try {
            await storage.leaveSharedHabit(habit.ownerId, habit.id);
        } catch (err) {
            console.error('Failed to decline invite:', err);
            alert('Failed to decline shared habit invite.');
        } finally {
            setBusyKey(null);
        }
    };

    return (
        <div
            className="glass-panel"
            style={{
                marginBottom: '1.75rem',
                padding: '1rem 1.25rem',
                borderColor: 'rgba(128, 102, 255, 0.35)',
                background: 'rgba(99, 102, 241, 0.1)'
            }}
        >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                <Users size={18} style={{ color: 'var(--color-primary)' }} />
                <span style={{ fontWeight: 600, fontSize: '0.95rem' }}>
                    Shared Habit {invites.length === 1 ? 'Invite' : `Invites (${invites.length})`}
                </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                {invites.map((habit) => {
                    const key = getHabitKey(habit);
                    const isBusy = busyKey === key;
                    const roleLabel = habit.myRole === 'complete' ? 'Can complete' : 'View only';

                    return (
                        <div
                            key={key}
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '0.75rem',
                                padding: '0.65rem 0.8rem',
                                background: 'rgba(15, 23, 42, 0.55)',
                                borderRadius: '8px',
                                border: '1px solid var(--glass-border)',
                                flexWrap: 'wrap'
                            }}
                        >
                            <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                                <div style={{ fontWeight: 600, fontSize: '0.95rem' }}>{habit.title}</div>
                                <div style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)' }}>
                                    From {habit.ownerEmail || 'a user'} • {habit.type} • {roleLabel}
                                </div>
                            </div>

                            <div style={{ display: 'flex', gap: '0.5rem' }}>
                                <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleAccept(habit)}
                                    className="btn"
                                    style={{
                                        padding: '0.4rem 0.75rem',
                                        fontSize: '0.8rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px'
                                    }}
                                >
                                    <Check size={14} /> Accept
                                </button>
                                <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDecline(habit)}
                                    className="btn-secondary"
                                    style={{
                                        padding: '0.4rem 0.75rem',
                                        fontSize: '0.8rem',
                                        borderRadius: '8px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        borderColor: 'var(--glass-border)',
                                        color: 'var(--color-text-dim)',
                                        cursor: 'pointer'
                                    }}
                                >
                                    <X size={14} /> Decline
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
