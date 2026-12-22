package com.sumitgouthaman.habittracker.data.model

import com.google.firebase.firestore.Exclude

data class LogEntry(
    val value: Int = 0,
    val completed: Boolean = false,
    val updatedBy: String? = null,
)

data class ShareEntry(
    val role: String = "view",
)

data class Habit(
    val id: String = "",
    val title: String = "",
    val type: String = "daily",
    val targetCount: Int = 1,
    val archived: Boolean = false,
    val logs: Map<String, LogEntry> = emptyMap(),
    // Firestore serialises array numbers as Long; convert to Int in the UI layer.
    val increments: List<Long> = emptyList(),
    val derivedFrom: String? = null,
    val ownerEmail: String? = null,
    val sharedEmails: List<String> = emptyList(),
    val acceptedEmails: List<String> = emptyList(),
    val sharedWith: Map<String, ShareEntry> = emptyMap(),
    @get:Exclude
    val ownerId: String = "",
    @get:Exclude
    val isSharedWithMe: Boolean = false,
    @get:Exclude
    val myRole: String = "owner",
) {
    @get:Exclude
    val uniqueKey: String
        get() = if (isSharedWithMe && ownerId.isNotEmpty()) "$ownerId/$id" else id

    @get:Exclude
    val isReadOnly: Boolean
        get() = derivedFrom != null || (isSharedWithMe && myRole != "complete")

    @get:Exclude
    val isAnyShared: Boolean
        get() = isSharedWithMe || sharedEmails.isNotEmpty()

    @get:Exclude
    val ownerShortLabel: String
        get() = ownerEmail?.substringBefore('@')?.takeIf { it.isNotBlank() } ?: "shared"
}
