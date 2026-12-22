import { useState, useMemo } from 'react';
import {
    format,
    addMonths,
    subMonths,
    isSameMonth,
    addYears,
    subYears
} from 'date-fns';
import { ChevronLeft, ChevronRight, X, Edit, Check, Share2, LogOut } from 'lucide-react';
import { getEffectiveLogs, buildCalendarDays, buildPeriodItems, getPeriodKey } from '../utils/habitUtils';
import { useHabits } from '../context/HabitContext';

export default function HabitDetails({ habit, onClose, onEdit, onShare, onLeave, onDayClick, selectedDate }) {
    const { habits } = useHabits();
    const [viewDate, setViewDate] = useState(selectedDate || new Date());

    const isSharedWithMe = Boolean(habit.isSharedWithMe);
    const canShare = !isSharedWithMe && !habit.derivedFrom;
    const canEdit = !isSharedWithMe || habit.myRole === 'complete';
    const isAnyShared = isSharedWithMe || (Array.isArray(habit.sharedEmails) && habit.sharedEmails.length > 0);

    // For derived habits, use virtual logs computed from source habit
    const displayHabit = useMemo(() => {
        if (!habit.derivedFrom) return habit;
        return { ...habit, logs: getEffectiveLogs(habit, habits) };
    }, [habit, habits]);

    const activePeriodKey = getPeriodKey(selectedDate || new Date(), habit.type);
    const activePeriodUpdater = isAnyShared ? displayHabit.logs?.[activePeriodKey]?.updatedBy : null;

    // --- Navigation Helpers ---
    const handlePrev = () => {
        if (habit.type === 'daily') {
            setViewDate(subMonths(viewDate, 1));
        } else {
            setViewDate(subYears(viewDate, 1));
        }
    };

    const handleNext = () => {
        if (habit.type === 'daily') {
            setViewDate(addMonths(viewDate, 1));
        } else {
            setViewDate(addYears(viewDate, 1));
        }
    };

    const handleToday = () => {
        setViewDate(new Date());
    };

    // --- Data Calculation ---
    const calendarDays = useMemo(
        () => buildCalendarDays(displayHabit, viewDate),
        [viewDate, displayHabit]
    );

    const periodItems = useMemo(
        () => buildPeriodItems(displayHabit, viewDate),
        [viewDate, displayHabit]
    );


    return (
        <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.6)',
            backdropFilter: 'blur(4px)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            animation: 'fadeIn 0.2s ease-out'
        }} onClick={onClose}>
            <div
                className="glass-panel"
                style={{
                    width: '100%',
                    maxWidth: '500px',
                    maxHeight: '90vh',
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'relative',
                    overflow: 'hidden'
                }}
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div style={{
                    padding: '1.5rem',
                    borderBottom: '1px solid var(--glass-border)',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                    background: 'rgba(255,255,255,0.02)'
                }}>
                    <div style={{ minWidth: 0 }}>
                        <h2 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '0.25rem' }}>{habit.title}</h2>
                        <div style={{ fontSize: '0.9rem', color: 'var(--color-text-dim)', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                            <span>{habit.type.charAt(0).toUpperCase() + habit.type.slice(1)}</span>
                            <span>Target: {habit.targetCount}</span>
                        </div>
                        {isSharedWithMe && (
                            <div style={{ fontSize: '0.8rem', color: '#7dd3fc', marginTop: '0.35rem' }}>
                                Shared by {habit.ownerEmail || 'owner'} • {habit.myRole === 'complete' ? 'Can complete' : 'View only'}
                            </div>
                        )}
                        {activePeriodUpdater && (
                            <div style={{ fontSize: '0.78rem', color: 'var(--color-text-dim)', marginTop: '0.25rem' }}>
                                Last updated by {activePeriodUpdater}
                            </div>
                        )}
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                        {canShare && onShare && (
                            <button
                                className="btn-secondary"
                                onClick={() => onShare(habit)}
                                title="Share Habit"
                                style={{ padding: '0.5rem' }}
                            >
                                <Share2 size={20} />
                            </button>
                        )}
                        {canEdit && onEdit && (
                            <button
                                className="btn-secondary"
                                onClick={() => onEdit(habit)}
                                title={isSharedWithMe ? 'Edit Progress' : 'Edit Habit'}
                                style={{ padding: '0.5rem' }}
                            >
                                <Edit size={20} />
                            </button>
                        )}
                        {isSharedWithMe && onLeave && (
                            <button
                                className="btn-secondary"
                                onClick={() => onLeave(habit)}
                                title="Leave Shared Habit"
                                style={{ padding: '0.5rem', borderColor: 'rgba(239, 68, 68, 0.5)', color: '#fca5a5' }}
                            >
                                <LogOut size={20} />
                            </button>
                        )}
                        <button
                            className="btn-secondary"
                            onClick={onClose}
                            title="Close"
                            style={{ padding: '0.5rem' }}
                        >
                            <X size={20} />
                        </button>
                    </div>
                </div>

                {/* Controls */}
                <div style={{
                    padding: '1rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                }}>
                    <button onClick={handlePrev} className="btn-secondary" style={{ padding: '0.4rem' }}><ChevronLeft size={20} /></button>
                    <div style={{ fontWeight: 600, fontSize: '1.1rem' }}>
                        {habit.type === 'daily' ? format(viewDate, 'MMMM yyyy') : format(viewDate, 'yyyy')}
                    </div>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                        {!isSameMonth(viewDate, new Date()) && habit.type === 'daily' && (
                            <button onClick={handleToday} className="btn-secondary" style={{ fontSize: '0.8rem', padding: '0.4rem 0.8rem' }}>Today</button>
                        )}
                        <button onClick={handleNext} className="btn-secondary" style={{ padding: '0.4rem' }}><ChevronRight size={20} /></button>
                    </div>
                </div>

                {/* Content */}
                <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '0 0.5rem 1rem 0.5rem' }}>

                    {/* Daily Calendar Grid */}
                    {habit.type === 'daily' && (
                        <div style={{ width: '100%', maxWidth: '100%' }}>
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                                marginBottom: '0.25rem',
                                textAlign: 'center',
                                fontSize: '0.75rem',
                                color: 'var(--color-text-dim)',
                                fontWeight: 600
                            }}>
                                {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                                    <div key={i} style={{ padding: '0.25rem 0' }}>{d}</div>
                                ))}
                            </div>
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                                gap: '3px'
                            }}>
                                {calendarDays.map((day, idx) => (
                                    <div
                                        key={idx}
                                        style={{
                                            aspectRatio: '1',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            borderRadius: '6px',
                                            background: day.isCompleted
                                                ? 'rgba(34, 197, 94, 0.2)'
                                                : day.value > 0
                                                    ? 'rgba(251, 191, 36, 0.15)' // Partial/Progress
                                                    : 'rgba(255,255,255,0.03)',
                                            border: day.isToday ? '1px solid var(--color-primary)' : '1px solid transparent',
                                            opacity: day.isCurrentMonth ? 1 : 0.3,
                                            position: 'relative',
                                            fontSize: '0.75rem',
                                            cursor: 'pointer',
                                            overflow: 'hidden',
                                            minWidth: 0
                                        }}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onDayClick(day.date);
                                        }}
                                    >
                                        <span style={{ marginBottom: day.value > 0 ? '1px' : '0', lineHeight: 1.1 }}>{format(day.date, 'd')}</span>

                                        {/* Indicators */}
                                        {day.isCompleted && (
                                            day.multiplier >= 2 ? (
                                                <div style={{
                                                    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                                                    color: '#000',
                                                    fontSize: '0.6rem',
                                                    fontWeight: 700,
                                                    padding: '1px 3px',
                                                    borderRadius: '3px',
                                                    boxShadow: '0 0 4px rgba(251, 191, 36, 0.4)',
                                                    lineHeight: 1
                                                }}>
                                                    {Math.floor(day.multiplier)}x
                                                </div>
                                            ) : (
                                                <div style={{ color: 'var(--color-success)' }}><Check size={12} strokeWidth={3} /></div>
                                            )
                                        )}
                                        {!day.isCompleted && day.value > 0 && (
                                            <div style={{
                                                fontSize: '0.6rem',
                                                fontWeight: 700,
                                                color: 'var(--color-warning)',
                                                lineHeight: 1
                                            }}>
                                                {day.value}
                                            </div>
                                        )}

                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Weekly/Monthly List */}
                    {habit.type !== 'daily' && (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))', gap: '0.75rem' }}>
                            {periodItems.map((item, idx) => (
                                <div
                                    key={idx}
                                    style={{
                                        background: item.isCompleted
                                            ? 'rgba(34, 197, 94, 0.2)'
                                            : item.value > 0
                                                ? 'rgba(251, 191, 36, 0.15)'
                                                : 'rgba(255,255,255,0.03)',
                                        borderRadius: '8px',
                                        padding: '0.75rem 0.5rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        border: item.isCompleted ? '1px solid rgba(34, 197, 94, 0.3)' : '1px solid var(--glass-border)'
                                    }}
                                >
                                    <span style={{ fontSize: '0.8rem', color: 'var(--color-text-dim)', marginBottom: '0.25rem' }}>{item.label}</span>
                                    {item.isCompleted ? (
                                        item.value >= (habit.targetCount || 1) * 2 ? (
                                            <div style={{
                                                background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                                                color: '#000',
                                                fontSize: '0.7rem',
                                                fontWeight: 700,
                                                padding: '2px 6px',
                                                borderRadius: '4px',
                                                boxShadow: '0 0 6px rgba(251, 191, 36, 0.4)'
                                            }}>
                                                {Math.floor(item.value / (habit.targetCount || 1))}x
                                            </div>
                                        ) : (
                                            <Check size={20} color="var(--color-success)" strokeWidth={3} />
                                        )
                                    ) : (
                                        item.value > 0 ? (
                                            <span style={{ fontWeight: 600, fontSize: '1.1rem', color: 'var(--color-warning)' }}>
                                                {item.value}
                                            </span>
                                        ) : (
                                            <span style={{ fontSize: '1.1rem', color: 'var(--color-text-dim)', opacity: 0.3 }}>-</span>
                                        )
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
