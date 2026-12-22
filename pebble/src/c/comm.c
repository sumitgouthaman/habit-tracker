#include "comm.h"
#include <string.h>

#define INBOX_SIZE  1024
#define OUTBOX_SIZE 512

#define MAX_RETRIES 5
#define OUTBOX_QUEUE_CAPACITY 8

static const int s_retry_delays[] = { 500, 1000, 1500, 2000, 2500 };

static CommErrorCallback s_error_callback = NULL;
static CommReminderResultCallback s_reminder_result_callback = NULL;
static CommReminderConfigCallback s_reminder_config_callback = NULL;

// ── Outbox FIFO queue with retry ────────────────────────────────────────────

typedef enum {
  PENDING_NONE = 0,
  PENDING_APP_READY,
  PENDING_SYNC,
  PENDING_UPDATE,
  PENDING_CHECK_REMINDER,
  PENDING_REMINDER_CONFIG
} PendingType;

typedef struct {
  PendingType type;
  int day_offset;
  char habit_id[HABIT_ID_MAX_LEN];
  int habit_value;
  int habit_target;
  int habit_delta;
  HabitType habit_type;
  char period_key[PERIOD_KEY_LEN];
  bool rem_enabled;
  int rem_hour;
  int rem_minute;
} PendingMessage;

static PendingMessage s_queue[OUTBOX_QUEUE_CAPACITY];
static int s_queue_head = 0;
static int s_queue_count = 0;
static bool s_sending = false;
static int s_retry_count = 0;
static AppTimer *s_retry_timer = NULL;

static void notify_error(const char *message) {
  if (s_error_callback) {
    s_error_callback(message);
  }
}

static void cancel_retry_timer(void) {
  if (s_retry_timer) {
    app_timer_cancel(s_retry_timer);
    s_retry_timer = NULL;
  }
}

static void retry_timer_callback(void *data);
static void attempt_send(void);

static void pop_head_and_continue(void) {
  if (s_queue_count > 0) {
    s_queue_head = (s_queue_head + 1) % OUTBOX_QUEUE_CAPACITY;
    s_queue_count--;
  }
  s_sending = false;
  s_retry_count = 0;
  cancel_retry_timer();

  if (s_queue_count > 0) {
    attempt_send();
  }
}

static void enqueue_message(const PendingMessage *msg) {
  // Coalesce queued (not currently in-flight) messages of the same kind
  int start_offset = s_sending ? 1 : 0;
  for (int i = start_offset; i < s_queue_count; i++) {
    int idx = (s_queue_head + i) % OUTBOX_QUEUE_CAPACITY;
    PendingMessage *existing = &s_queue[idx];

    if (msg->type == PENDING_UPDATE && existing->type == PENDING_UPDATE &&
        strcmp(existing->habit_id, msg->habit_id) == 0 &&
        strcmp(existing->period_key, msg->period_key) == 0) {
      existing->habit_value = msg->habit_value;
      existing->habit_target = msg->habit_target;
      existing->habit_type = msg->habit_type;
      if (msg->habit_delta == 0) {
        existing->habit_delta = 0;
      } else if (existing->habit_delta != 0) {
        existing->habit_delta += msg->habit_delta;
      }
      return;
    }

    if (msg->type == PENDING_SYNC && existing->type == PENDING_SYNC) {
      existing->day_offset = msg->day_offset;
      return;
    }

    if (msg->type == PENDING_REMINDER_CONFIG && existing->type == PENDING_REMINDER_CONFIG) {
      existing->rem_enabled = msg->rem_enabled;
      existing->rem_hour = msg->rem_hour;
      existing->rem_minute = msg->rem_minute;
      return;
    }
  }

  if (s_queue_count >= OUTBOX_QUEUE_CAPACITY) {
    // Drop oldest non-in-flight queued item to make room
    int drop_idx = (s_queue_head + (s_sending ? 1 : 0)) % OUTBOX_QUEUE_CAPACITY;
    APP_LOG(APP_LOG_LEVEL_WARNING, "Outbox queue full, overwriting slot %d", drop_idx);
    s_queue[drop_idx] = *msg;
    if (!s_sending && !s_retry_timer) {
      attempt_send();
    }
    return;
  }

  int tail = (s_queue_head + s_queue_count) % OUTBOX_QUEUE_CAPACITY;
  s_queue[tail] = *msg;
  s_queue_count++;

  if (!s_sending && !s_retry_timer) {
    attempt_send();
  }
}

// ── Callbacks ───────────────────────────────────────────────────────────────

static void inbox_received_callback(DictionaryIterator *iterator, void *context) {
  Tuple *rem_result_tuple = dict_find(iterator, MESSAGE_KEY_ReminderResult);
  if (rem_result_tuple) {
    if (s_reminder_result_callback) {
      s_reminder_result_callback((int)rem_result_tuple->value->int32);
    }
    return;
  }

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

  if (count_tuple && count_tuple->value->int32 == 0 && !id_tuple) {
    habit_model_clear();
    habit_model_save();
    return;
  }

  if (id_tuple && index_tuple) {
    int index = index_tuple->value->int32;
    int total_count = count_tuple ? count_tuple->value->int32 : 1;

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

    Tuple *shared_tuple = dict_find(iterator, MESSAGE_KEY_HabitShared);
    if (shared_tuple) {
      h.is_shared = (shared_tuple->value->int32 != 0);
    }

    Tuple *readonly_tuple = dict_find(iterator, MESSAGE_KEY_HabitReadOnly);
    if (readonly_tuple) {
      h.is_readonly = (readonly_tuple->value->int32 != 0);
    }

    Tuple *owner_tuple = dict_find(iterator, MESSAGE_KEY_HabitOwner);
    if (owner_tuple && owner_tuple->type == TUPLE_CSTRING) {
      strncpy(h.owner_label, owner_tuple->value->cstring, sizeof(h.owner_label) - 1);
      h.owner_label[sizeof(h.owner_label) - 1] = '\0';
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
  s_sending = false;
  APP_LOG(APP_LOG_LEVEL_ERROR, "AppMessage outbox failed: %d, retry %d/%d",
          (int)reason, s_retry_count, MAX_RETRIES);
  if (s_queue_count > 0 && s_retry_count < MAX_RETRIES) {
    int delay = s_retry_delays[s_retry_count];
    s_retry_count++;
    cancel_retry_timer();
    s_retry_timer = app_timer_register(delay, retry_timer_callback, NULL);
  } else {
    notify_error("Phone unreachable");
    pop_head_and_continue();
  }
}

static void outbox_sent_callback(DictionaryIterator *iterator, void *context) {
  pop_head_and_continue();
}

// ── Retry infrastructure ────────────────────────────────────────────────────

static void attempt_send(void) {
  if (s_queue_count == 0 || s_sending) {
    return;
  }

  PendingMessage *msg = &s_queue[s_queue_head];
  DictionaryIterator *out_iter;
  AppMessageResult result = app_message_outbox_begin(&out_iter);
  if (result != APP_MSG_OK || !out_iter) {
    APP_LOG(APP_LOG_LEVEL_WARNING, "outbox_begin failed: %d, retry %d/%d",
            (int)result, s_retry_count, MAX_RETRIES);
    if (s_retry_count < MAX_RETRIES) {
      int delay = s_retry_delays[s_retry_count];
      s_retry_count++;
      cancel_retry_timer();
      s_retry_timer = app_timer_register(delay, retry_timer_callback, NULL);
    } else {
      notify_error("Phone unreachable");
      pop_head_and_continue();
    }
    return;
  }

  switch (msg->type) {
    case PENDING_APP_READY:
      dict_write_uint8(out_iter, MESSAGE_KEY_AppReady, 1);
      break;
    case PENDING_SYNC:
      dict_write_int32(out_iter, MESSAGE_KEY_DayOffset, msg->day_offset);
      break;
    case PENDING_UPDATE:
      dict_write_cstring(out_iter, MESSAGE_KEY_UpdateHabitId, msg->habit_id);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateValue, msg->habit_value);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateTarget, msg->habit_target);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateType, (int)msg->habit_type);
      dict_write_cstring(out_iter, MESSAGE_KEY_UpdatePeriodKey, msg->period_key);
      dict_write_int32(out_iter, MESSAGE_KEY_UpdateDelta, msg->habit_delta);
      break;
    case PENDING_CHECK_REMINDER:
      dict_write_uint8(out_iter, MESSAGE_KEY_CheckReminder, 1);
      break;
    case PENDING_REMINDER_CONFIG:
      dict_write_uint8(out_iter, MESSAGE_KEY_ReminderEnabled, msg->rem_enabled ? 1 : 0);
      dict_write_int32(out_iter, MESSAGE_KEY_ReminderHour, msg->rem_hour);
      dict_write_int32(out_iter, MESSAGE_KEY_ReminderMinute, msg->rem_minute);
      break;
    default:
      pop_head_and_continue();
      return;
  }

  s_sending = true;
  AppMessageResult send_res = app_message_outbox_send();
  if (send_res != APP_MSG_OK) {
    s_sending = false;
    APP_LOG(APP_LOG_LEVEL_WARNING, "outbox_send failed: %d", (int)send_res);
    if (s_retry_count < MAX_RETRIES) {
      int delay = s_retry_delays[s_retry_count];
      s_retry_count++;
      cancel_retry_timer();
      s_retry_timer = app_timer_register(delay, retry_timer_callback, NULL);
    } else {
      notify_error("Phone unreachable");
      pop_head_and_continue();
    }
  }
}

static void retry_timer_callback(void *data) {
  s_retry_timer = NULL;
  if (s_queue_count > 0 && !s_sending) {
    attempt_send();
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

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
  s_queue_head = 0;
  s_queue_count = 0;
  s_sending = false;
  s_retry_count = 0;
  app_message_register_inbox_received(inbox_received_callback);
  app_message_register_inbox_dropped(inbox_dropped_callback);
  app_message_register_outbox_failed(outbox_failed_callback);
  app_message_register_outbox_sent(outbox_sent_callback);
  app_message_open(INBOX_SIZE, OUTBOX_SIZE);
}

void comm_deinit(void) {
  cancel_retry_timer();
  s_queue_count = 0;
  s_sending = false;
  app_message_deregister_callbacks();
}

void comm_send_app_ready(void) {
  PendingMessage msg;
  memset(&msg, 0, sizeof(msg));
  msg.type = PENDING_APP_READY;
  enqueue_message(&msg);
}

void comm_request_sync(int day_offset) {
  PendingMessage msg;
  memset(&msg, 0, sizeof(msg));
  msg.type = PENDING_SYNC;
  msg.day_offset = day_offset;
  enqueue_message(&msg);
}

void comm_send_update(const Habit* habit, const char* period_key, int delta) {
  if (!habit || !period_key) return;
  PendingMessage msg;
  memset(&msg, 0, sizeof(msg));
  msg.type = PENDING_UPDATE;
  strncpy(msg.habit_id, habit->id, sizeof(msg.habit_id) - 1);
  msg.habit_id[sizeof(msg.habit_id) - 1] = '\0';
  msg.habit_value = habit->current_value;
  msg.habit_target = habit->target_count;
  msg.habit_delta = delta;
  msg.habit_type = habit->type;
  strncpy(msg.period_key, period_key, sizeof(msg.period_key) - 1);
  msg.period_key[sizeof(msg.period_key) - 1] = '\0';
  enqueue_message(&msg);
}

void comm_send_check_reminder(void) {
  PendingMessage msg;
  memset(&msg, 0, sizeof(msg));
  msg.type = PENDING_CHECK_REMINDER;
  enqueue_message(&msg);
}

void comm_send_reminder_config(bool enabled, int hour, int minute) {
  PendingMessage msg;
  memset(&msg, 0, sizeof(msg));
  msg.type = PENDING_REMINDER_CONFIG;
  msg.rem_enabled = enabled;
  msg.rem_hour = hour;
  msg.rem_minute = minute;
  enqueue_message(&msg);
}
