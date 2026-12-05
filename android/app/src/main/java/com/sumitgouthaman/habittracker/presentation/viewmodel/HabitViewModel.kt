package com.sumitgouthaman.habittracker.presentation.viewmodel

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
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

    // Optimistic overrides keyed by "$habitId:$periodKey" so rapid taps accumulate cleanly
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
                        val habitId = compositeKey.substring(0, sep)
                        val periodKey = compositeKey.substring(sep + 1)
                        val remote = snapshotHabits.find { it.id == habitId }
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
                val prefix = "${habit.id}:"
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

        mergedHabits.map { habit ->
            if (habit.derivedFrom != null) {
                habit.copy(logs = getEffectiveLogs(habit, mergedHabits))
            } else {
                habit
            }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), initialValue = null)

    /** Binary habit: toggle done <-> undone for the given [date]. Derived habits are read-only. */
    fun onHabitToggle(habit: Habit, date: LocalDate = LocalDate.now()) {
        if (habit.derivedFrom != null) return
        val key = getPeriodKey(date = date, type = habit.type)
        val compositeKey = "${habit.id}:$key"
        val currentVal = pendingValues.value[compositeKey] ?: (habit.logs[key]?.value ?: 0)
        val isCompleted = currentVal >= habit.targetCount
        val newValue = if (isCompleted) 0 else habit.targetCount

        pendingValues.update { it + (compositeKey to newValue) }
        viewModelScope.launch {
            try {
                repo.updateLog(habit.id, newValue, habit.targetCount, habit.type, date)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to toggle habit ${habit.id}", e)
                pendingValues.update { it - compositeKey }
            }
        }
    }

    /**
     * Count habit: add [amount] (positive or negative, clamped >= 0) for the given [date].
     * Derived habits are read-only.
     */
    fun onHabitIncrement(habit: Habit, amount: Int, date: LocalDate = LocalDate.now()) {
        if (habit.derivedFrom != null) return
        val key = getPeriodKey(date = date, type = habit.type)
        val compositeKey = "${habit.id}:$key"
        val current = pendingValues.value[compositeKey] ?: (habit.logs[key]?.value ?: 0)
        val newValue = (current + amount).coerceAtLeast(0)

        pendingValues.update { it + (compositeKey to newValue) }
        viewModelScope.launch {
            try {
                repo.updateLog(habit.id, newValue, habit.targetCount, habit.type, date)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to update habit ${habit.id}", e)
                pendingValues.update { it - compositeKey }
            }
        }
    }
}
