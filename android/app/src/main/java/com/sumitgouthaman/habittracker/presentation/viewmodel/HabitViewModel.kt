package com.sumitgouthaman.habittracker.presentation.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.firestore.FirebaseFirestoreException
import com.sumitgouthaman.habittracker.data.model.Habit
import com.sumitgouthaman.habittracker.data.model.LogEntry
import com.sumitgouthaman.habittracker.data.repository.HabitRepository
import com.sumitgouthaman.habittracker.util.getEffectiveLogs
import com.sumitgouthaman.habittracker.util.getPeriodKey
import java.time.LocalDate
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private const val TAG = "HabitViewModel"

class HabitViewModel(private val repo: HabitRepository = HabitRepository()) : ViewModel() {

    // Optimistic overrides keyed by "${habit.uniqueKey}:$periodKey" so rapid taps accumulate cleanly
    private val pendingValues = MutableStateFlow<Map<String, Int>>(emptyMap())

    /**
     * null  = still loading (Firestore hasn't emitted yet)
     * empty = loaded but no habits
     * list  = habits ready to display (derived habits have virtual logs pre-computed)
     */
    val habits: StateFlow<List<Habit>?> = combine(
        repo.observeHabits()
            .onEach { snapshotHabits ->
                // Clear optimistic overrides once Firestore confirms the matching value
                pendingValues.update { current ->
                    if (current.isEmpty()) current
                    else current.filterNot { (compositeKey, expectedValue) ->
                        val sep = compositeKey.indexOf(':')
                        if (sep <= 0) return@filterNot true
                        val uniqueKey = compositeKey.substring(0, sep)
                        val periodKey = compositeKey.substring(sep + 1)
                        val remote = snapshotHabits.find { it.uniqueKey == uniqueKey }
                        remote?.logs?.get(periodKey)?.value == expectedValue
                    }
                }
            }
            .catch { e ->
                Log.w(TAG, "Error observing habits", e)
                emit(emptyList())
            },
        pendingValues
    ) { rawHabits, overrides ->
        val mergedHabits = if (overrides.isEmpty()) {
            rawHabits
        } else {
            rawHabits.map { habit ->
                val prefix = "${habit.uniqueKey}:"
                val habitOverrides = overrides.filterKeys { it.startsWith(prefix) }
                if (habitOverrides.isEmpty()) {
                    habit
                } else {
                    val updatedLogs = habit.logs.toMutableMap()
                    for ((compositeKey, value) in habitOverrides) {
                        val periodKey = compositeKey.removePrefix(prefix)
                        updatedLogs[periodKey] = LogEntry(
                            value = value,
                            completed = value >= habit.targetCount
                        )
                    }
                    habit.copy(logs = updatedLogs)
                }
            }
        }

        val personalHabits = mergedHabits.filter { !it.isSharedWithMe }
        mergedHabits.map { habit ->
            if (!habit.isSharedWithMe && habit.derivedFrom != null) {
                habit.copy(logs = getEffectiveLogs(habit, personalHabits))
            } else {
                habit
            }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), initialValue = null)

    /** Binary habit: toggle done <-> undone for the given [date]. Derived and view-only shared habits are read-only. */
    fun onHabitToggle(habit: Habit, date: LocalDate = LocalDate.now()) {
        if (habit.isReadOnly) return
        val key = getPeriodKey(date = date, type = habit.type)
        val compositeKey = "${habit.uniqueKey}:$key"
        val currentVal = pendingValues.value[compositeKey] ?: (habit.logs[key]?.value ?: 0)
        val isCompleted = currentVal >= habit.targetCount
        val newValue = if (isCompleted) 0 else habit.targetCount

        pendingValues.update { it + (compositeKey to newValue) }
        viewModelScope.launch {
            try {
                repo.updateLog(habit.id, newValue, habit.targetCount, habit.type, date, ownerId = habit.ownerId)
                clearOverrideIfUnchanged(compositeKey, newValue)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to toggle habit ${habit.uniqueKey}", e)
                pendingValues.update { it - compositeKey }
            }
        }
    }

    /**
     * Count habit: add [amount] (positive or negative, clamped >= 0) for the given [date].
     * Derived and view-only shared habits are read-only.
     */
    fun onHabitIncrement(habit: Habit, amount: Int, date: LocalDate = LocalDate.now()) {
        if (habit.isReadOnly) return
        val key = getPeriodKey(date = date, type = habit.type)
        val compositeKey = "${habit.uniqueKey}:$key"
        val current = pendingValues.value[compositeKey] ?: (habit.logs[key]?.value ?: 0)
        val newValue = (current + amount).coerceAtLeast(0)

        pendingValues.update { it + (compositeKey to newValue) }
        viewModelScope.launch {
            try {
                if (habit.isAnyShared) {
                    try {
                        repo.incrementLog(habit.id, amount, habit.targetCount, habit.type, date, ownerId = habit.ownerId)
                    } catch (e: FirebaseFirestoreException) {
                        if (e.code == FirebaseFirestoreException.Code.PERMISSION_DENIED ||
                            e.code == FirebaseFirestoreException.Code.NOT_FOUND
                        ) throw e
                        repo.updateLog(habit.id, newValue, habit.targetCount, habit.type, date, ownerId = habit.ownerId)
                    }
                } else {
                    repo.updateLog(habit.id, newValue, habit.targetCount, habit.type, date, ownerId = habit.ownerId)
                }
                clearOverrideIfUnchanged(compositeKey, newValue)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to update habit ${habit.uniqueKey}", e)
                pendingValues.update { it - compositeKey }
            }
        }
    }

    /**
     * Once a write is acknowledged the local Firestore cache holds the authoritative value, so the
     * optimistic override can go (unless a newer tap has replaced it). Without this, a concurrent
     * edit by another collaborator would leave the override stuck on a value that never arrives.
     */
    private fun clearOverrideIfUnchanged(compositeKey: String, expectedValue: Int) {
        pendingValues.update { current ->
            if (current[compositeKey] == expectedValue) current - compositeKey else current
        }
    }
}
