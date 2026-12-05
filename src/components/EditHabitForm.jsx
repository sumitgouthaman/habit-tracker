import { useState } from 'react';
import { useHabits } from '../context/HabitContext';
import { X, Trash2, Link } from 'lucide-react';
import { format, isSameDay, startOfWeek } from 'date-fns';
import { WEEK_STARTS_ON } from '../lib/constants';

export default function EditHabitForm({ habit, log, date, onClose }) {
    const { habits, storage } = useHabits();

    const [title, setTitle] = useState(habit.title);
    const [targetCount, setTargetCount] = useState(habit.targetCount);
    const [incrementsStr, setIncrementsStr] = useState((habit.increments || []).join(', '));
    const [currentValue, setCurrentValue] = useState(log?.value || 0);
    const [submitting, setSubmitting] = useState(false);

    const isDerived = !!habit.derivedFrom;
    const sourceHabit = isDerived ? habits.find(h => h.id === habit.derivedFrom) : null;

    const inputStyle = {
        width: '100%',
        padding: '0.8rem',
        background: 'rgba(0,0,0,0.2)',
        border: '1px solid var(--glass-border)',
        borderRadius: '8px',
        color: 'white'
    };

    const getValueLabel = () => {
        if (habit.type === 'weekly') {
            const weekStart = startOfWeek(date, { weekStartsOn: WEEK_STARTS_ON });
            return `Value (Week of ${format(weekStart, 'MMM d')})`;
        }
        if (habit.type === 'monthly') {
            return `Value (${format(date, 'MMMM yyyy')})`;
        }
        return isSameDay(date, new Date())
            ? "Today's Value"
            : `Value (${format(date, 'MMM d, yyyy')})`;
    };

    const validate = () => {
        const parsedTarget = Number.parseInt(targetCount, 10);
        if (!Number.isInteger(parsedTarget) || parsedTarget < 1) {
            return 'Target must be a positive whole number.';
        }

        if (isDerived && sourceHabit) {
            if (sourceHabit.type === habit.type && parsedTarget <= sourceHabit.targetCount) {
                return `Target must be greater than the source habit's target (${sourceHabit.targetCount}).`;
            }
            if (sourceHabit.type === 'daily' && habit.type === 'weekly' && parsedTarget > 7) {
                return 'Weekly target derived from a daily habit cannot exceed 7 days.';
            }
            if (sourceHabit.type === 'daily' && habit.type === 'monthly' && parsedTarget > 31) {
                return 'Monthly target derived from a daily habit cannot exceed 31 days.';
            }
            if (sourceHabit.type === 'weekly' && habit.type === 'monthly' && parsedTarget > 5) {
                return 'Monthly target derived from a weekly habit cannot exceed 5 weeks.';
            }
        }

        if (!isDerived) {
            const parsedVal = Number.parseInt(currentValue, 10);
            if (!Number.isInteger(parsedVal) || parsedVal < 0) {
                return 'Value must be 0 or greater.';
            }
        }

        return null;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!title.trim() || submitting) return;

        const validationError = validate();
        if (validationError) {
            alert(validationError);
            return;
        }

        setSubmitting(true);
        try {
            const parsedTarget = Number.parseInt(targetCount, 10);
            const updates = { title: title.trim(), targetCount: parsedTarget };

            if (!isDerived) {
                let increments = [];
                if (incrementsStr) {
                    increments = incrementsStr.split(',')
                        .map(s => Number.parseInt(s.trim(), 10))
                        .filter(n => !isNaN(n) && n > 0);
                }
                updates.increments = increments;
            }

            await storage.updateHabit(habit.id, updates);

            if (!isDerived) {
                const val = Number.parseInt(currentValue, 10);
                await storage.updateLog(habit.id, date, val, updates.targetCount, habit.type);
            }

            onClose();
        } catch (err) {
            console.error(err);
            alert("Failed to update habit");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        const derivedChildren = habits.filter(h => h.derivedFrom === habit.id);
        const warningMsg = derivedChildren.length > 0
            ? `Are you sure you want to delete this habit? This will also delete ${derivedChildren.length} derived habit(s) linked to it. This cannot be undone.`
            : "Are you sure you want to delete this habit? This cannot be undone.";
        if (!window.confirm(warningMsg)) return;

        setSubmitting(true);
        try {
            await storage.deleteHabit(habit.id);
            onClose();
        } catch (err) {
            console.error(err);
            alert("Failed to delete habit");
            setSubmitting(false);
        }
    };

    return (
        <div style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.6)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
            padding: '1rem'
        }}>
            <div className="glass-panel" style={{
                width: '100%',
                maxWidth: '400px',
                animation: 'fadeIn 0.2s',
                maxHeight: '90vh',
                overflowY: 'auto'
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
                    <h2 style={{ fontSize: '1.25rem' }}>Edit Habit</h2>
                    <button onClick={onClose} style={{ background: 'none', padding: 0, border: 'none', color: 'var(--color-text-dim)' }}>
                        <X />
                    </button>
                </div>

                {isDerived && (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.5rem',
                        marginBottom: '1rem',
                        padding: '0.6rem 0.8rem',
                        background: 'rgba(99, 102, 241, 0.1)',
                        border: '1px solid rgba(99, 102, 241, 0.3)',
                        borderRadius: '8px',
                        fontSize: '0.85rem',
                        color: 'var(--color-text-dim)'
                    }}>
                        <Link size={14} />
                        Derived from: <strong style={{ color: 'white' }}>{sourceHabit ? sourceHabit.title : habit.derivedFrom}</strong>
                    </div>
                )}

                <form onSubmit={handleSubmit}>
                    <div style={{ marginBottom: '1rem' }}>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem' }}>Title</label>
                        <input
                            type="text"
                            required
                            maxLength={50}
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            style={inputStyle}
                        />
                    </div>

                    <div style={{ marginBottom: isDerived ? '2rem' : '1rem' }}>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem' }}>
                            {isDerived ? 'Derived target' : 'Target Goal'}
                        </label>
                        <input
                            type="number"
                            min="1"
                            value={targetCount}
                            onChange={(e) => setTargetCount(e.target.value)}
                            style={inputStyle}
                        />
                    </div>

                    {!isDerived && (
                        <>
                            <div style={{ marginBottom: '1rem' }}>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--color-primary)' }}>{getValueLabel()}</label>
                                <input
                                    type="number"
                                    min="0"
                                    value={currentValue}
                                    onChange={(e) => setCurrentValue(e.target.value)}
                                    style={{
                                        ...inputStyle,
                                        background: 'rgba(var(--color-primary-rgb), 0.1)',
                                        border: '1px solid var(--color-primary)',
                                        fontWeight: 'bold',
                                    }}
                                />
                            </div>

                            <div style={{ marginBottom: '2rem' }}>
                                <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--color-text-dim)' }}>
                                    Custom Increments (e.g. 5, 10)
                                </label>
                                <input
                                    type="text"
                                    value={incrementsStr}
                                    onChange={(e) => setIncrementsStr(e.target.value)}
                                    placeholder="1"
                                    style={inputStyle}
                                />
                            </div>
                        </>
                    )}

                    <div style={{ display: 'flex', gap: '1rem' }}>
                        <button
                            type="button"
                            onClick={handleDelete}
                            disabled={submitting}
                            className="btn"
                            style={{
                                background: 'rgba(239, 68, 68, 0.2)',
                                color: '#fca5a5',
                                border: '1px solid rgba(239, 68, 68, 0.5)',
                                padding: '0 1rem'
                            }}
                        >
                            <Trash2 size={20} />
                        </button>
                        <button type="submit" className="btn" style={{ flex: 1 }} disabled={submitting}>
                            {submitting ? 'Saving...' : 'Save Changes'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
