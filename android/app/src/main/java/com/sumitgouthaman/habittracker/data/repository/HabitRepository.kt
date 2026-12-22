package com.sumitgouthaman.habittracker.data.repository

import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.Source
import com.google.firebase.firestore.firestore
import com.sumitgouthaman.habittracker.data.model.Habit
import com.sumitgouthaman.habittracker.util.getPeriodKey
import java.time.LocalDate
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.tasks.await

private const val TAG = "HabitRepository"

class HabitRepository {

    private val auth = Firebase.auth
    private val db = Firebase.firestore

    private fun observeOwnHabits(uid: String): Flow<List<Habit>> = callbackFlow {
        val query = db.collection("users").document(uid)
            .collection("habits")
            .whereEqualTo("archived", false)

        val subscription = query.addSnapshotListener { snapshot, error ->
            if (error != null) {
                close(error)
                return@addSnapshotListener
            }
            val habits = snapshot?.documents?.mapNotNull { doc ->
                doc.toObject(Habit::class.java)?.copy(
                    id = doc.id,
                    ownerId = uid,
                    isSharedWithMe = false,
                    myRole = "owner"
                )
            } ?: emptyList()
            trySend(habits)
        }
        awaitClose { subscription.remove() }
    }

    private fun observeSharedHabits(uid: String, rawEmail: String?): Flow<List<Habit>> {
        val normalizedEmail = rawEmail?.trim()?.lowercase()
        if (normalizedEmail.isNullOrEmpty()) {
            return flowOf(emptyList())
        }

        return callbackFlow {
            val query = db.collectionGroup("habits")
                .whereArrayContains("sharedEmails", normalizedEmail)
                .whereEqualTo("archived", false)

            val subscription = query.addSnapshotListener { snapshot, error ->
                if (error != null) {
                    Log.w(TAG, "Shared habits listener error", error)
                    trySend(emptyList())
                    return@addSnapshotListener
                }
                val shared = snapshot?.documents?.mapNotNull { doc ->
                    val ownerUid = doc.reference.parent.parent?.id ?: return@mapNotNull null
                    if (ownerUid == uid) return@mapNotNull null

                    val habit = doc.toObject(Habit::class.java) ?: return@mapNotNull null
                    if (habit.derivedFrom != null) return@mapNotNull null

                    val shareEntry = habit.sharedWith[normalizedEmail] ?: return@mapNotNull null
                    if (!habit.acceptedEmails.contains(normalizedEmail)) return@mapNotNull null

                    habit.copy(
                        id = doc.id,
                        ownerId = ownerUid,
                        isSharedWithMe = true,
                        myRole = if (shareEntry.role == "complete") "complete" else "view"
                    )
                } ?: emptyList()
                trySend(shared)
            }
            awaitClose { subscription.remove() }
        }
    }

    fun observeHabits(): Flow<List<Habit>> {
        val currentUser = auth.currentUser ?: return flowOf(emptyList())
        return combine(
            observeOwnHabits(currentUser.uid),
            observeSharedHabits(currentUser.uid, currentUser.email)
        ) { own, shared ->
            own + shared.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title })
        }
    }

    /** Personal habits only (used by daily watch reminders so shared habits do not trigger alerts). */
    suspend fun getHabitsOnce(source: Source = Source.DEFAULT): List<Habit> {
        val uid = auth.currentUser?.uid ?: return emptyList()
        val query = db.collection("users").document(uid)
            .collection("habits")
            .whereEqualTo("archived", false)

        val snapshot = query.get(source).await()
        return snapshot.documents.mapNotNull { doc ->
            doc.toObject(Habit::class.java)?.copy(
                id = doc.id,
                ownerId = uid,
                isSharedWithMe = false,
                myRole = "owner"
            )
        }
    }

    suspend fun updateLog(
        habitId: String,
        newValue: Int,
        targetCount: Int,
        type: String,
        date: LocalDate = LocalDate.now(),
        ownerId: String? = null,
    ) {
        val uid = auth.currentUser?.uid ?: return
        val targetOwner = ownerId?.takeIf { it.isNotBlank() } ?: uid
        val email = auth.currentUser?.email?.trim()?.lowercase()
        val key = getPeriodKey(date = date, type = type)

        val logEntry = mutableMapOf<String, Any>(
            "value" to newValue,
            "completed" to (newValue >= targetCount),
            "updatedAt" to FieldValue.serverTimestamp()
        )
        if (!email.isNullOrEmpty()) {
            logEntry["updatedBy"] = email
        }

        db.collection("users").document(targetOwner)
            .collection("habits").document(habitId)
            .update(
                mapOf(
                    "logs.$key" to logEntry,
                    "lastLogKey" to key
                )
            ).await()
    }

    suspend fun incrementLog(
        habitId: String,
        delta: Int,
        targetCount: Int,
        type: String,
        date: LocalDate = LocalDate.now(),
        ownerId: String? = null,
    ) {
        val uid = auth.currentUser?.uid ?: return
        val targetOwner = ownerId?.takeIf { it.isNotBlank() } ?: uid
        val email = auth.currentUser?.email?.trim()?.lowercase()
        val key = getPeriodKey(date = date, type = type)
        val docRef = db.collection("users").document(targetOwner)
            .collection("habits").document(habitId)

        db.runTransaction { transaction ->
            val snap = transaction.get(docRef)
            val existingHabit = snap.toObject(Habit::class.java)
            val currentVal = existingHabit?.logs?.get(key)?.value ?: 0
            val nextVal = (currentVal + delta).coerceAtLeast(0)
            val effectiveTarget = existingHabit?.targetCount?.takeIf { it > 0 } ?: targetCount

            val logEntry = mutableMapOf<String, Any>(
                "value" to nextVal,
                "completed" to (nextVal >= effectiveTarget),
                "updatedAt" to FieldValue.serverTimestamp()
            )
            if (!email.isNullOrEmpty()) {
                logEntry["updatedBy"] = email
            }

            transaction.update(
                docRef,
                mapOf(
                    "logs.$key" to logEntry,
                    "lastLogKey" to key
                )
            )
            nextVal
        }.await()
    }
}
