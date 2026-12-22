import { useState } from 'react';
import { X } from 'lucide-react';
import { format, isSameDay, startOfWeek } from 'date-fns';
import { useHabits } from '../context/HabitContext';
import { WEEK_STARTS_ON } from '../lib/constants';

export default function EditSharedLogModal({ habit, log, date, onClose }) {
    const { storage } = useHabits();
    const [currentValue, setCurrentValue] = useState(log?.value || 0);
    const [submitting, setSubmitting] = useState(false);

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

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitting) return;

        const parsedVal = Number.parseInt(currentValue, 10);
        if (!Number.isInteger(parsedVal) || parsedVal < 0) {
            alert('Value must be 0 or greater.');
            return;
        }

        setSubmitting(true);
        try {
            await storage.updateLog(
                habit.id,
                date,
                parsedVal,
                habit.targetCount || 1,
                habit.type,
                { ownerId: habit.ownerId }
            );
            onClose();
        } catch (err) {
            console.error('Failed to update shared habit log:', err);
            alert('Failed to update progress.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0,0,0,0.6)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 110,
                padding: '1rem'
            }}
            onClick={onClose}
        >
            <div
                className="glass-panel"
                style={{
                    width: '100%',
                    maxWidth: '380px',
                    animation: 'fadeIn 0.2s'
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h2 style={{ fontSize: '1.2rem', margin: 0 }}>Edit Progress</h2>
                    <button
                        onClick={onClose}
                        style={{ background: 'none', padding: 0, border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer' }}
                    >
                        <X />
                    </button>
                </div>

                <p style={{ fontSize: '0.85rem', color: 'var(--color-text-dim)', marginTop: 0, marginBottom: '1.25rem' }}>
                    {habit.title} • Target: {habit.targetCount}
                </p>

                <form onSubmit={handleSubmit}>
                    <div style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', color: 'var(--color-primary)' }}>
                            {getValueLabel()}
                        </label>
                        <input
                            type="number"
                            min="0"
                            autoFocus
                            value={currentValue}
                            onChange={(e) => setCurrentValue(e.target.value)}
                            style={{
                                width: '100%',
                                padding: '0.8rem',
                                background: 'rgba(var(--color-primary-rgb), 0.1)',
                                border: '1px solid var(--color-primary)',
                                borderRadius: '8px',
                                color: 'white',
                                fontWeight: 'bold'
                            }}
                        />
                    </div>

                    <button type="submit" className="btn" style={{ width: '100%' }} disabled={submitting}>
                        {submitting ? 'Saving...' : 'Save Progress'}
                    </button>
                </form>
            </div>
        </div>
    );
}
