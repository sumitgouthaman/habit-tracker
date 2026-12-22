import { Check, Clock, Link, Users, Eye } from 'lucide-react';
import { useHabits } from '../context/HabitContext';
import { useState, useEffect, useRef } from 'react';
import { differenceInHours, differenceInMinutes, endOfDay, isToday } from 'date-fns';
import { EVENING_WARNING_HOUR, STREAK_MILESTONES } from '../lib/constants';
import { calculateStreak } from '../utils/habitUtils';
import { formatEmailShort } from '../utils/sharingUtils';
import ConfettiCelebration from './ConfettiCelebration';

export default function HabitCard({ habit, log, date, onClick, isDerived }) {
    const { storage } = useHabits();

    const isSharedWithMe = Boolean(habit.isSharedWithMe);
    const isReadOnlyShared = isSharedWithMe && habit.myRole !== 'complete';
    const isLocked = Boolean(isDerived) || isReadOnlyShared;
    const isSharedOut = !isSharedWithMe && Array.isArray(habit.sharedEmails) && habit.sharedEmails.length > 0;
    const isAnyShared = isSharedWithMe || isSharedOut;

    // Optimistic UI override tied to the current log reference (resets automatically when log updates)
    const [optimistic, setOptimistic] = useState(null);
    const currentValue = optimistic && optimistic.logRef === log
        ? optimistic.value
        : (log?.value || 0);

    const target = habit.targetCount || 1;
    const isCompleted = currentValue >= target;

    const progress = Math.min((currentValue / target) * 100, 100);
    const multiplier = currentValue / target;
    const isOverachieved = multiplier > 1;

    const [isMultiplierAnimating, setIsMultiplierAnimating] = useState(false);
    const multiplierTimerRef = useRef(null);
    const [celebratingMilestone, setCelebratingMilestone] = useState(null);

    useEffect(() => {
        return () => {
            if (multiplierTimerRef.current) {
                clearTimeout(multiplierTimerRef.current);
            }
        };
    }, []);

    // Save to database - called directly on user action
    const saveUpdate = (newValue) => {
        storage.updateLog(habit.id, date, newValue, target, habit.type, { ownerId: habit.ownerId }).catch(err => {
            console.error("Failed to update log:", err);
        });
    };

    const triggerAnimations = (newValue) => {
        const prevCompleted = currentValue >= target;
        const nextCompleted = newValue >= target;
        const prevMultiplierLevel = Math.floor(currentValue / target);
        const nextMultiplierLevel = Math.floor(newValue / target);

        if (nextMultiplierLevel > prevMultiplierLevel && nextMultiplierLevel >= 2) {
            setIsMultiplierAnimating(true);
            if (multiplierTimerRef.current) clearTimeout(multiplierTimerRef.current);
            multiplierTimerRef.current = setTimeout(() => setIsMultiplierAnimating(false), 600);
        }

        if (!isSharedWithMe && habit.type === 'daily' && isToday(date) && nextCompleted && !prevCompleted) {
            const newStreak = calculateStreak(habit, true);
            if (STREAK_MILESTONES.includes(newStreak)) {
                setCelebratingMilestone(newStreak);
            }
        }
    };

    const handleUpdate = (rawNewValue) => {
        if (isLocked) return;
        const newValue = rawNewValue < 0 ? 0 : rawNewValue;
        setOptimistic({ logRef: log, value: newValue });
        saveUpdate(newValue);
        triggerAnimations(newValue);
    };

    const handleIncrement = (delta) => {
        if (isLocked) return;
        const newValue = Math.max(0, currentValue + delta);
        setOptimistic({ logRef: log, value: newValue });
        triggerAnimations(newValue);

        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
        if (isAnyShared && isOnline && storage.incrementLog) {
            storage.incrementLog(habit.id, date, delta, target, habit.type, { ownerId: habit.ownerId }).catch(err => {
                if (err?.code === 'permission-denied' || err?.code === 'not-found' || err?.message === 'Habit not found.') {
                    console.error("Failed transactional increment:", err);
                    setOptimistic(null);
                    return;
                }
                console.error("Failed transactional increment, falling back to direct update:", err);
                saveUpdate(newValue);
            });
        } else {
            saveUpdate(newValue);
        }
    };

    // Time remaining warning for incomplete personal daily habits after 9pm
    const now = new Date();
    const currentHour = now.getHours();
    const isEvening = currentHour >= EVENING_WARNING_HOUR;
    const showTimeWarning = !isSharedWithMe && habit.type === 'daily' && !isCompleted && isEvening && isToday(date);

    let hoursRemaining = 0;
    let minutesRemaining = 0;
    if (showTimeWarning) {
        const midnight = endOfDay(now);
        hoursRemaining = differenceInHours(midnight, now);
        minutesRemaining = differenceInMinutes(midnight, now) % 60;
    }

    return (
        <>
            {/* Milestone celebration */}
            {celebratingMilestone && (
                <ConfettiCelebration
                    milestone={celebratingMilestone}
                    onComplete={() => setCelebratingMilestone(null)}
                />
            )}

            <div className={isCompleted ? 'glass-panel habit-card habit-card--completed' : 'glass-panel habit-card'} onClick={() => onClick && onClick(habit)} style={{
                padding: '1.25rem',
                marginBottom: '1rem',
                position: 'relative',
                overflow: 'hidden'
            }}>
                {/* Progress Bar Background */}
                <div style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    height: '4px',
                    width: `${progress}%`,
                    background: isOverachieved
                        ? 'linear-gradient(90deg, var(--color-success), #fbbf24)'
                        : isCompleted
                            ? 'var(--color-success)'
                            : 'var(--color-primary)',
                    transition: 'width 0.5s ease-out',
                    boxShadow: isOverachieved ? '0 0 12px rgba(251, 191, 36, 0.6), 0 0 24px rgba(251, 191, 36, 0.3)' : 'none',
                    animation: isOverachieved ? 'pulse-glow 2s ease-in-out infinite' : 'none'
                }} />

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                        <h3 style={{ fontSize: '1.1rem', marginBottom: '0.2rem' }}>{habit.title}</h3>
                        <div style={{ fontSize: '0.85rem', color: 'var(--color-text-dim)', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <span>{habit.type.charAt(0).toUpperCase() + habit.type.slice(1)} • {currentValue} / {target}</span>
                            {isDerived && (
                                <span style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    background: 'rgba(99, 102, 241, 0.15)',
                                    color: '#a5b4fc',
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(99, 102, 241, 0.3)'
                                }}>
                                    <Link size={10} />
                                    auto
                                </span>
                            )}
                            {isSharedWithMe && (
                                <span style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: isReadOnlyShared ? 'rgba(148, 163, 184, 0.15)' : 'rgba(56, 189, 248, 0.15)',
                                    color: isReadOnlyShared ? '#cbd5e1' : '#7dd3fc',
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: isReadOnlyShared ? '1px solid rgba(148, 163, 184, 0.3)' : '1px solid rgba(56, 189, 248, 0.3)'
                                }}>
                                    {isReadOnlyShared ? <Eye size={10} /> : <Users size={10} />}
                                    {formatEmailShort(habit.ownerEmail)}{isReadOnlyShared ? ' • view' : ''}
                                </span>
                            )}
                            {isSharedOut && (
                                <span style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    background: 'rgba(56, 189, 248, 0.12)',
                                    color: '#7dd3fc',
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(56, 189, 248, 0.28)'
                                }}>
                                    <Users size={10} />
                                    shared ({habit.sharedEmails.length})
                                </span>
                            )}
                            {isOverachieved && (
                                <span style={{
                                    background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                                    color: '#000',
                                    fontSize: '0.7rem',
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    boxShadow: '0 0 8px rgba(251, 191, 36, 0.4)',
                                    transform: isMultiplierAnimating ? 'scale(1.3)' : 'scale(1)',
                                    transition: 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
                                    animation: isMultiplierAnimating ? 'badge-pop 0.6s ease-out' : 'none'
                                }}>
                                    {multiplier >= 2 ? `${Math.floor(multiplier)}x` : `${Math.round(multiplier * 100)}%`}
                                </span>
                            )}
                            {showTimeWarning && (
                                <span style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    background: 'rgba(239, 68, 68, 0.2)',
                                    color: '#f87171',
                                    fontSize: '0.7rem',
                                    fontWeight: 600,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    border: '1px solid rgba(239, 68, 68, 0.3)'
                                }}>
                                    <Clock size={10} />
                                    {hoursRemaining > 0 ? `${hoursRemaining}h ${minutesRemaining}m left` : `${minutesRemaining}m left`}
                                </span>
                            )}
                        </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        {!isLocked && habit.targetCount === 1 && (
                            // Case 1: Binary Task (Checkmark)
                            <button
                                onClick={(e) => { e.stopPropagation(); handleUpdate(isCompleted ? 0 : 1); }}
                                style={{
                                    width: '44px',
                                    height: '44px',
                                    borderRadius: '50%',
                                    border: isCompleted ? '2px solid var(--color-success)' : '2px solid var(--glass-border)',
                                    background: isCompleted ? 'var(--color-success)' : 'transparent',
                                    color: isCompleted ? '#000' : 'var(--color-text)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    transition: 'all 0.2s',
                                    boxShadow: isCompleted ? '0 0 10px rgba(0,255,0,0.2)' : 'none'
                                }}
                            >
                                <Check size={24} strokeWidth={3} />
                            </button>
                        )}
                        {!isLocked && habit.targetCount > 1 && (
                            // Case 2: Count Task (Increments)
                            (habit.increments && habit.increments.length > 0 ? habit.increments : [1]).map((inc, idx) => (
                                <button
                                    key={idx}
                                    onClick={(e) => { e.stopPropagation(); handleIncrement(inc); }}
                                    style={{
                                        minWidth: '40px',
                                        height: '40px',
                                        padding: '0 12px',
                                        borderRadius: '20px',
                                        border: '1px solid var(--glass-border)',
                                        background: 'var(--glass-bg)',
                                        color: 'var(--color-text)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        fontWeight: '600',
                                        fontSize: '0.9rem'
                                    }}
                                >
                                    +{inc}
                                </button>
                            ))
                        )}
                        {isLocked && isCompleted && (
                            <div style={{
                                width: '44px',
                                height: '44px',
                                borderRadius: '50%',
                                border: '2px solid var(--color-success)',
                                background: 'var(--color-success)',
                                color: '#000',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 0 10px rgba(0,255,0,0.2)'
                            }}>
                                <Check size={24} strokeWidth={3} />
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </>
    );
}
