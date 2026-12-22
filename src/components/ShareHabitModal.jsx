import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, UserPlus, Trash2, Users, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useHabits } from '../context/HabitContext';
import { MAX_SHARED_RECIPIENTS } from '../lib/constants';
import { normalizeEmail, isValidEmail } from '../utils/sharingUtils';

export default function ShareHabitModal({ habit, onClose }) {
    const { user, isGuest } = useAuth();
    const { storage } = useHabits();
    const navigate = useNavigate();

    const [emailInput, setEmailInput] = useState('');
    const [newRole, setNewRole] = useState('view');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const sharedWith = habit.sharedWith && typeof habit.sharedWith === 'object'
        ? habit.sharedWith
        : {};
    const entries = Object.entries(sharedWith).sort(([a], [b]) => a.localeCompare(b));
    const isAtLimit = entries.length >= MAX_SHARED_RECIPIENTS;

    const persistRecipient = async (email, role) => {
        setBusy(true);
        setError('');
        try {
            await storage.updateShareRecipient(habit.id, email, role);
        } catch (err) {
            console.error('Failed to update sharing settings:', err);
            setError(err.message || 'Failed to update sharing settings.');
            throw err;
        } finally {
            setBusy(false);
        }
    };

    const handleAddRecipient = async (e) => {
        e.preventDefault();
        if (busy) return;

        const email = normalizeEmail(emailInput);
        if (!isValidEmail(email)) {
            setError('Please enter a valid Google email address.');
            return;
        }
        if (user?.email && email === normalizeEmail(user.email)) {
            setError('You already own this habit.');
            return;
        }
        if (sharedWith[email]) {
            setError('This person already has access.');
            return;
        }
        if (isAtLimit) {
            setError(`You can share a habit with up to ${MAX_SHARED_RECIPIENTS} people.`);
            return;
        }

        try {
            await persistRecipient(email, newRole);
            setEmailInput('');
        } catch {
            // Error displayed via state
        }
    };

    const handleRoleChange = async (email, updatedRole) => {
        if (busy || !sharedWith[email]) return;
        try {
            await persistRecipient(email, updatedRole === 'complete' ? 'complete' : 'view');
        } catch {
            // Error displayed via state
        }
    };

    const handleRemoveRecipient = async (email) => {
        if (busy || !sharedWith[email]) return;
        try {
            await persistRecipient(email, null);
        } catch {
            // Error displayed via state
        }
    };

    const inputStyle = {
        padding: '0.7rem 0.8rem',
        background: 'rgba(0,0,0,0.25)',
        border: '1px solid var(--glass-border)',
        borderRadius: '8px',
        color: 'white',
        fontSize: '0.9rem'
    };

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.65)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 120,
                padding: '1rem',
                animation: 'fadeIn 0.2s ease-out'
            }}
            onClick={onClose}
        >
            <div
                className="glass-panel"
                style={{
                    width: '100%',
                    maxWidth: '460px',
                    maxHeight: '90vh',
                    overflowY: 'auto'
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <Users size={20} style={{ color: 'var(--color-primary)' }} />
                        <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Share &ldquo;{habit.title}&rdquo;</h2>
                    </div>
                    <button
                        onClick={onClose}
                        style={{ background: 'none', padding: 0, border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer' }}
                    >
                        <X />
                    </button>
                </div>

                {isGuest || !user ? (
                    <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                        <p style={{ color: 'var(--color-text-dim)', marginBottom: '1.25rem', fontSize: '0.95rem' }}>
                            Sign in with your Google account to sync and share habits with other users.
                        </p>
                        <button
                            onClick={() => navigate('/login')}
                            className="btn"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
                        >
                            <LogIn size={18} /> Sign In to Share
                        </button>
                    </div>
                ) : (
                    <>
                        <p style={{ fontSize: '0.85rem', color: 'var(--color-text-dim)', marginTop: 0, marginBottom: '1rem' }}>
                            Invite people by their Google email. Habits stay pending until they accept in the web app.
                        </p>

                        {error && (
                            <div style={{
                                background: 'rgba(239, 68, 68, 0.2)',
                                border: '1px solid rgba(239, 68, 68, 0.45)',
                                color: '#fca5a5',
                                padding: '0.65rem 0.85rem',
                                borderRadius: '8px',
                                fontSize: '0.85rem',
                                marginBottom: '1rem'
                            }}>
                                {error}
                            </div>
                        )}

                        <form onSubmit={handleAddRecipient} style={{ marginBottom: '1.5rem' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                <input
                                    type="email"
                                    placeholder="friend@gmail.com"
                                    value={emailInput}
                                    onChange={(e) => setEmailInput(e.target.value)}
                                    disabled={busy || isAtLimit}
                                    style={{ ...inputStyle, width: '100%' }}
                                />
                                <div style={{ display: 'flex', gap: '0.6rem' }}>
                                    <select
                                        value={newRole}
                                        onChange={(e) => setNewRole(e.target.value)}
                                        disabled={busy || isAtLimit}
                                        style={{ ...inputStyle, flex: 1 }}
                                    >
                                        <option value="view">View only</option>
                                        <option value="complete">Can complete</option>
                                    </select>
                                    <button
                                        type="submit"
                                        className="btn"
                                        disabled={busy || isAtLimit || !emailInput.trim()}
                                        style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
                                    >
                                        <UserPlus size={16} /> Invite
                                    </button>
                                </div>
                            </div>
                        </form>

                        <div>
                            <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.6rem' }}>
                                People with access ({entries.length})
                            </div>

                            {entries.length === 0 ? (
                                <div style={{
                                    padding: '1.25rem',
                                    textAlign: 'center',
                                    color: 'var(--color-text-dim)',
                                    fontSize: '0.85rem',
                                    background: 'rgba(0,0,0,0.18)',
                                    borderRadius: '8px',
                                    border: '1px solid var(--glass-border)'
                                }}>
                                    Not shared with anyone yet.
                                </div>
                            ) : (
                                (() => {
                                    const acceptedSet = new Set(Array.isArray(habit.acceptedEmails) ? habit.acceptedEmails : []);
                                    return (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                            {entries.map(([email, info]) => {
                                                const isAccepted = acceptedSet.has(email);
                                                const role = info?.role === 'complete' ? 'complete' : 'view';
                                        return (
                                            <div
                                                key={email}
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '0.5rem',
                                                    padding: '0.65rem 0.75rem',
                                                    background: 'rgba(0,0,0,0.2)',
                                                    border: '1px solid var(--glass-border)',
                                                    borderRadius: '8px',
                                                    flexWrap: 'wrap'
                                                }}
                                            >
                                                <div style={{ minWidth: 0, flex: '1 1 160px' }}>
                                                    <div style={{
                                                        fontSize: '0.9rem',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap'
                                                    }}>
                                                        {email}
                                                    </div>
                                                    <span style={{
                                                        display: 'inline-block',
                                                        marginTop: '2px',
                                                        fontSize: '0.7rem',
                                                        fontWeight: 600,
                                                        padding: '1px 6px',
                                                        borderRadius: '4px',
                                                        background: isAccepted ? 'rgba(34, 197, 94, 0.15)' : 'rgba(251, 191, 36, 0.15)',
                                                        color: isAccepted ? '#4ade80' : '#fbbf24',
                                                        border: isAccepted ? '1px solid rgba(34, 197, 94, 0.3)' : '1px solid rgba(251, 191, 36, 0.3)'
                                                    }}>
                                                        {isAccepted ? 'Accepted' : 'Pending invite'}
                                                    </span>
                                                </div>

                                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                                                    <select
                                                        value={role}
                                                        disabled={busy}
                                                        onChange={(e) => handleRoleChange(email, e.target.value)}
                                                        style={{
                                                            ...inputStyle,
                                                            padding: '0.4rem 0.5rem',
                                                            fontSize: '0.8rem'
                                                        }}
                                                    >
                                                        <option value="view">View only</option>
                                                        <option value="complete">Can complete</option>
                                                    </select>
                                                    <button
                                                        type="button"
                                                        disabled={busy}
                                                        onClick={() => handleRemoveRecipient(email)}
                                                        title="Remove access"
                                                        style={{
                                                            background: 'rgba(239, 68, 68, 0.15)',
                                                            border: '1px solid rgba(239, 68, 68, 0.4)',
                                                            color: '#fca5a5',
                                                            borderRadius: '6px',
                                                            padding: '0.45rem',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center'
                                                        }}
                                                    >
                                                        <Trash2 size={15} />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                        </div>
                                    );
                                })()
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
