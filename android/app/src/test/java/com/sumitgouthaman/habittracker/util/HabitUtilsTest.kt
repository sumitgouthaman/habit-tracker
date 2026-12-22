package com.sumitgouthaman.habittracker.util

import com.sumitgouthaman.habittracker.data.model.Habit
import com.sumitgouthaman.habittracker.data.model.LogEntry
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HabitUtilsTest {

    @Test
    fun getPeriodKey_computesDailyWeeklyMonthly() {
        val sunday = LocalDate.of(2026, 12, 6)
        assertEquals("2026-12-06", getPeriodKey(sunday, "daily"))
        assertEquals("2026-11-30", getPeriodKey(sunday, "weekly"))
        assertEquals("2026-12", getPeriodKey(sunday, "monthly"))

        val monday = LocalDate.of(2026, 12, 7)
        assertEquals("2026-12-07", getPeriodKey(monday, "weekly"))
    }

    @Test
    fun getEffectiveLogs_computesSameTypeAndCrossTypeAndIgnoresBadKeys() {
        val source = Habit(
            id = "water",
            title = "Water",
            type = "daily",
            targetCount = 4,
            logs = mapOf(
                "2026-11-30" to LogEntry(value = 4, completed = true),
                "2026-12-01" to LogEntry(value = 8, completed = true),
                "2026-12-02" to LogEntry(value = 2, completed = false),
                "bad-key" to LogEntry(value = 1, completed = true),
            )
        )

        val sameType = Habit(id = "water8", title = "Water 8", type = "daily", targetCount = 8, derivedFrom = "water")
        val sameTypeLogs = getEffectiveLogs(sameType, listOf(source, sameType))
        assertFalse(sameTypeLogs["2026-11-30"]!!.completed)
        assertTrue(sameTypeLogs["2026-12-01"]!!.completed)

        val weeklyDerived = Habit(id = "waterWeek", title = "Weekly Water", type = "weekly", targetCount = 2, derivedFrom = "water")
        val weeklyLogs = getEffectiveLogs(weeklyDerived, listOf(source, weeklyDerived))
        assertEquals(2, weeklyLogs["2026-11-30"]!!.value)
        assertTrue(weeklyLogs["2026-11-30"]!!.completed)
    }

    @Test
    fun sortHabitsWithDerivedBelow_sortsCaseInsensitivelyAndGroupsChildren() {
        val habits = listOf(
            Habit(id = "b", title = "Beta"),
            Habit(id = "a-child", title = "Alpha Bonus", derivedFrom = "a"),
            Habit(id = "orphan", title = "AAA Orphan", derivedFrom = "missing"),
            Habit(id = "a", title = "alpha"),
        )
        val sorted = sortHabitsWithDerivedBelow(habits)
        assertEquals(listOf("a", "a-child", "b", "orphan"), sorted.map { it.id })
    }

    @Test
    fun habitSharingProperties_computeReadOnlyUniqueKeyAndOwnerLabel() {
        val personal = Habit(id = "h1", title = "Read", ownerId = "u1")
        assertFalse(personal.isReadOnly)
        assertEquals("h1", personal.uniqueKey)

        val viewOnlyShared = Habit(
            id = "h1",
            title = "Partner Run",
            ownerId = "u2",
            ownerEmail = "alice@gmail.com",
            isSharedWithMe = true,
            myRole = "view"
        )
        assertTrue(viewOnlyShared.isReadOnly)
        assertEquals("u2/h1", viewOnlyShared.uniqueKey)
        assertEquals("alice", viewOnlyShared.ownerShortLabel)

        val writableShared = viewOnlyShared.copy(myRole = "complete")
        assertFalse(writableShared.isReadOnly)
        assertTrue(writableShared.isAnyShared)
    }
}
