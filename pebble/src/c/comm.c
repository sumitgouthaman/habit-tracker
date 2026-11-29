#include "comm.h"
#include <string.h>

#define INBOX_SIZE  1024
#define OUTBOX_SIZE 512

#define MAX_RETRIES 5
// Retry backoff intervals in milliseconds
static const int s_retry_delays[] = { 500, 1000, 1500, 2000, 2500 };

static CommErrorCallback s_error_callback = NULL;
static CommReminderResultCallback s_reminder_result_callback = NULL;
static CommReminderConfigCallback s_reminder_config_callback = NULL;

// ── Pending outbox message for retry ────────────────────────────────────────

typedef enum {
  PENDING_NONE = 0,
  PENDING_APP_READY,
  PENDING_SYNC,
  PENDING_UPDATE,
  PENDING_CHECK_REMINDER,
  PENDING_REMINDER_CONFIG
} PendingType;

static PendingType s_pending_type = PENDING_NONE;
static int s_pending_day_offset = 0;
static Habit s_pending_habit;
static char s_pending_period_key[PERIOD_KEY_LEN];
static bool s_pending_rem_enabled = false;
static int s_pending_rem_hour = 9;
static int s_pending_rem_minute = 0;
static int s_retry_count = 0;
static AppTimer *s_retry_timer = NULL;

static void notify_error(const char *message) {
  if (s_error_callback) {
    s_error_callback(message);
  }
}

static void retry_timer_callback(void *data);
static void attempt_send(void);

// ── Callbacks ───────────────────────────────────────────────────────────────

static void inbox_received_callback(DictionaryIterator *iterator, void *context) {
  // Handle reminder check result from PKJS
  Tuple *rem_result_tuple = dict_find(iterator, MESSAGE_KEY_ReminderResult);
  if (rem_result_tuple) {
    if (s_reminder_result_callback) {
      s_reminder_result_callback((int)rem_result_tuple->value->int32);
    }
    return;
  }

  // Handle reminder config pushed from phone settings
  Tuple *rem_enabled_tuple = dict_find(iterator, MESSAGE_KEY_ReminderEnabled);
  if (rem_enabled_tuple) {
    bool enabled = (rem_enabled_tuple->value->int32 != 0);
    Tuple *rem_hour_tuple = dict_find(iterator, MESSAGE_KEY_ReminderHour);
    Tuple *rem_min_tuple = dict_find(iterator, MESSAGE_KEY_ReminderMinute);
    int hour = rem_hour_tuple ? (int)rem_hour_tuple->value->int32 : 9;
    int minute = rem_min_tuple ? (int)rem_min_tuple->value->int32 : 0;
    if (s_reminder_config_callback) {
      s_reminder_config_callback(enabled, hour, minute);
    }
    return;
  }

  // Handle sync status (error) messages — preserve cached data on failure
  Tuple *sync_status_tuple = dict_find(iterator, MESSAGE_KEY_SyncStatus);
  if (sync_status_tuple) {
    int status = sync_status_tuple->value->int32;
    if (status == -1) {
      APP_LOG(APP_LOG_LEVEL_WARNING, "Sync failed (status %d), keeping cached habits", status);
      notify_error("Sync failed - cached data");
    } else if (status == -2) {
      APP_LOG(APP_LOG_LEVEL_WARNING, "Update failed (status %d), change not saved", status);
      notify_error("Update failed - not saved");
    } else if (status < 0) {
      APP_LOG(APP_LOG_LEVEL_WARNING, "Sync error (status %d)", status);
      notify_error("Sync error");
    }
    return;
  }

  Tuple *count_tuple = dict_find(iterator, MESSAGE_KEY_HabitCount);
  Tuple *index_tuple = dict_find(iterator, MESSAGE_KEY_HabitIndex);
  Tuple *id_tuple = dict_find(iterator, MESSAGE_KEY_HabitId);

  // If phone signals 0 habits (empty or logged out)
  if (count_tuple && count_tuple->value->int32 == 0 && !id_tuple) {
    habit_model_clear();
    habit_model_save();
    return;
  }

  if (id_tuple && index_tuple) {
    int index = index_tuple->value->int32;
    int total_count = count_tuple ? count_tuple->value->int32 : 1;

    // If starting a fresh sync list from phone, clear old habits on first index silently
    if (index == 0 && total_count > 0) {
      habit_model_clear_silent();
    }

    Habit h;
    memset(&h, 0, sizeof(Habit));

    if (id_tuple->type == TUPLE_CSTRING) {
      strncpy(h.id, id_tuple->value->cstring, sizeof(h.id) - 1);
      h.id[sizeof(h.id) - 1] = '\0';
    }

    Tuple *title_tuple = dict_find(iterator, MESSAGE_KEY_HabitTitle);
    if (title_tuple && title_tuple->type == TUPLE_CSTRING) {
      strncpy(h.title, title_tuple->value->cstring, sizeof(h.title) - 1);
      h.title[sizeof(h.title) - 1] = '\0';
    }

    Tuple *type_tuple = dict_find(iterator, MESSAGE_KEY_HabitType);
    if (type_tuple) {
      h.type = (HabitType)type_tuple->value->int32;
    }

    Tuple *target_tuple = dict_find(iterator, MESSAGE_KEY_HabitTarget);
    if (target_tuple) {
      h.target_count = target_tuple->value->int32;
    }

    Tuple *val_tuple = dict_find(iterator, MESSAGE_KEY_HabitValue);
    if (val_tuple) {
      h.current_value = val_tuple->value->int32;
    }

    Tuple *completed_tuple = dict_find(iterator, MESSAGE_KEY_HabitCompleted);
    if (completed_tuple) {
      h.is_completed = (completed_tuple->value->int32 != 0);
    }

    Tuple *derived_tuple = dict_find(iterator, MESSAGE_KEY_HabitDerived);
    if (derived_tuple) {
      h.is_derived = (derived_tuple->value->int32 != 0);
    }

    Tuple *increments_tuple = dict_find(iterator, MESSAGE_KEY_HabitIncrements);
    if (increments_tuple && increments_tuple->type == TUPLE_CSTRING &&
        strlen(increments_tuple->value->cstring) > 0) {
      char inc_buf[32];
      strncpy(inc_buf, increments_tuple->value->cstring, sizeof(inc_buf) - 1);
      inc_buf[sizeof(inc_buf) - 1] = '\0';
      int inc_idx = 0;
      char *p = inc_buf;
      while (*p && inc_idx < MAX_INCREMENTS) {
        while (*p == ' ' || *p == ',') p++;
        if (*p == '\0') break;
        int val = 0;
        while (*p >= '0' && *p <= '9') {
          val = val * 10 + (*p - '0');
          p++;
        }
        if (val > 0) {
          h.increments[inc_idx++] = val;
        }
        while (*p && *p != ',') p++;
      }
      h.increment_count = inc_idx;
    }

    if (h.increment_count == 0) {
      h.increments[0] = 1;
      h.increment_count = 1;
    }

    habit_model_add_or_update_silent(&h);

    if (index == total_count - 1) {
      habit_model_save();
      habit_model_notify();
    }
  }
}


static void inbox_dropped_callback(AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "AppMessage inbox dropped: %d", (int)reason);
  notify_error("Message dropped");
}

static void outbox_failed_callback(DictionaryIterator *iterator, AppMessageResult reason, void *context) {
  APP_LOG(APP_LOG_LEVEL_ERROR, "AppMessage outbox failed: %d, retry %d/%d",
          (int)reason, s_retry_count, MAX_RETRIES);
  if (s_pending_type != PENDING_NONE && s_retry_count < MAX_RETRIES) {
    int delay = s_retry_delays[s_retry_count];
    s_retry_count++;
    s_retry_timer = app_timer_register(delay, retry_timer_callback, NULL);
  } else {
    notify_error("Phone unreachable");
    s_pending_type = PENDING_NONE;
    s_retry_count = 0;
  }
}

static void outbox_sent_callback(DictionaryIterator *iterator, void *context) {
  // Message delivered successfully — clear pending state
  s_pending_type = PENDING_NONE;
  s_retry_count = 0;
}

// ── Retry infrastructure ────────────────────────────────────────────────────

static void attempt_send(void) {
  DictionaryIterator *out_iter;
  AppMessageResult result = app_message_outbox_begin(&out_iter);
  if (result != APP_MSG_OK || !out_iter) {
    // outbox_begin itself failed — schedule retry
    APP_LOG(APP_LOG_LEVEL_WARNING, "outbox_begin failed: %d, retry %d/%d",
            (int)result, s_retry_count, MAX_RETRIES);
    if (s_retry_count < MAX_RETRIES) {
      int delay = s_retry_delays[s_retry_count];
      s_retry_count++;
      s_retry_timer = app_timer_register(delay, retry_timer_callback, NULL);
    } else {
      notify_error("Phone unreachable");
      s_pending_type = PENDING_NONE;
      s_retry_count = 0;
    }
    return;
  }

  switch (s_pending_type) {
    case PENDING_APP_READY:
      dict_write_uint8(out_iter, MESSAGE_KEY_AppReady, 1);
      break;
    case PENDING_SYNC:
      dict_write_int32(out_iter, MESSAGE_KEY_DayOffset, s_pending_day_offset);
      break;
    case PENDING_UPDATE:
      dict_write_cstring(out_iter, MESSAGE_KEY_UpdateHabitId, s_pending_habit.id);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateValue, s_pending_habit.current_value);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateTarget, s_pending_habit.target_count);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateType, (int)s_pending_habit.type);
      dict_write_cstring(out_iter, MESSAGE_KEY_UpdatePeriodKey, s_pending_period_key);
      break;
    case PENDING_CHECK_REMINDER:
      dict_write_uint8(out_iter, MESSAGE_KEY_CheckReminder, 1);
      break;
    case PENDING_REMINDER_CONFIG:
      dict_write_uint8(out_iter, MESSAGE_KEY_ReminderEnabled, s_pending_rem_enabled ? 1 : 0);
      dict_write_int32(out_iter, MESSAGE_KEY_ReminderHour, s_pending_rem_hour);
      dict_write_int32(out_iter, MESSAGE_KEY_ReminderMinute, s_pending_rem_minute);
      break;
    default:
      return;
  }
  app_message_outbox_send();
}

static void retry_timer_callback(void *data) {
  s_retry_timer = NULL;
  if (s_pending_type != PENDING_NONE) {
    attempt_send();
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

static void cancel_retry_timer(void) {
  if (s_retry_timer) {
    app_timer_cancel(s_retry_timer);
    s_retry_timer = NULL;
  }
}

void comm_set_error_callback(CommErrorCallback callback) {
  s_error_callback = callback;
}

void comm_set_reminder_result_callback(CommReminderResultCallback callback) {
  s_reminder_result_callback = callback;
}

void comm_set_reminder_config_callback(CommReminderConfigCallback callback) {
  s_reminder_config_callback = callback;
}

void comm_init(void) {
  app_message_register_inbox_received(inbox_received_callback);
  app_message_register_inbox_dropped(inbox_dropped_callback);
  app_message_register_outbox_failed(outbox_failed_callback);
  app_message_register_outbox_sent(outbox_sent_callback);
  app_message_open(INBOX_SIZE, OUTBOX_SIZE);
}

void comm_deinit(void) {
  cancel_retry_timer();
  app_message_deregister_callbacks();
}

void comm_send_app_ready(void) {
  cancel_retry_timer();
  s_pending_type = PENDING_APP_READY;
  s_retry_count = 0;
  attempt_send();
}

void comm_request_sync(int day_offset) {
  cancel_retry_timer();
  s_pending_type = PENDING_SYNC;
  s_pending_day_offset = day_offset;
  s_retry_count = 0;
  attempt_send();
}

void comm_send_update(const Habit* habit, const char* period_key) {
  if (!habit || !period_key) return;
  cancel_retry_timer();
  s_pending_type = PENDING_UPDATE;
  s_pending_habit = *habit;
  strncpy(s_pending_period_key, period_key, sizeof(s_pending_period_key) - 1);
  s_pending_period_key[sizeof(s_pending_period_key) - 1] = '\0';
  s_retry_count = 0;
  attempt_send();
}

void comm_send_check_reminder(void) {
  cancel_retry_timer();
  s_pending_type = PENDING_CHECK_REMINDER;
  s_retry_count = 0;
  attempt_send();
}

void comm_send_reminder_config(bool enabled, int hour, int minute) {
  cancel_retry_timer();
  s_pending_type = PENDING_REMINDER_CONFIG;
  s_pending_rem_enabled = enabled;
  s_pending_rem_hour = hour;
  s_pending_rem_minute = minute;
  s_retry_count = 0;
  attempt_send();
}
