#include "reminder.h"
#include <stdio.h>

#define PERSIST_KEY_REMINDER_ENABLED   200
#define PERSIST_KEY_REMINDER_HOUR      201
#define PERSIST_KEY_REMINDER_MINUTE    202
#define PERSIST_KEY_REMINDER_WAKEUP_ID 203

static bool s_enabled = false;
static int s_hour = 9;
static int s_minute = 0;
static WakeupId s_wakeup_id = -1;

static int clamp_int(int val, int min_val, int max_val) {
  if (val < min_val) return min_val;
  if (val > max_val) return max_val;
  return val;
}

static void save_config(void) {
  persist_write_int(PERSIST_KEY_REMINDER_ENABLED, s_enabled ? 1 : 0);
  persist_write_int(PERSIST_KEY_REMINDER_HOUR, s_hour);
  persist_write_int(PERSIST_KEY_REMINDER_MINUTE, s_minute);
}

static void save_wakeup_id(WakeupId id) {
  s_wakeup_id = id;
  persist_write_int(PERSIST_KEY_REMINDER_WAKEUP_ID, (int32_t)id);
}

void reminder_init(void) {
  s_enabled = persist_exists(PERSIST_KEY_REMINDER_ENABLED)
    ? (persist_read_int(PERSIST_KEY_REMINDER_ENABLED) != 0)
    : false;
  s_hour = persist_exists(PERSIST_KEY_REMINDER_HOUR)
    ? clamp_int(persist_read_int(PERSIST_KEY_REMINDER_HOUR), 0, 23)
    : 9;
  s_minute = persist_exists(PERSIST_KEY_REMINDER_MINUTE)
    ? clamp_int(persist_read_int(PERSIST_KEY_REMINDER_MINUTE), 0, 59)
    : 0;
  s_wakeup_id = persist_exists(PERSIST_KEY_REMINDER_WAKEUP_ID)
    ? (WakeupId)persist_read_int(PERSIST_KEY_REMINDER_WAKEUP_ID)
    : -1;

  if (s_enabled) {
    if (s_wakeup_id < 0 || !wakeup_query(s_wakeup_id, NULL)) {
      reminder_reschedule(false);
    }
  } else if (s_wakeup_id >= 0) {
    wakeup_cancel_all();
    save_wakeup_id(-1);
  }
}

bool reminder_is_enabled(void) {
  return s_enabled;
}

int reminder_get_hour(void) {
  return s_hour;
}

int reminder_get_minute(void) {
  return s_minute;
}

void reminder_set_config(bool enabled, int hour, int minute) {
  s_enabled = enabled;
  s_hour = clamp_int(hour, 0, 23);
  s_minute = clamp_int(minute, 0, 59);
  save_config();
  reminder_reschedule(false);
}

void reminder_cancel(void) {
  s_enabled = false;
  save_config();
  wakeup_cancel_all();
  save_wakeup_id(-1);
}

void reminder_reschedule(bool force_tomorrow) {
  wakeup_cancel_all();

  if (!s_enabled) {
    save_wakeup_id(-1);
    return;
  }

  time_t now = time(NULL);
  struct tm *now_tm = localtime(&now);
  if (!now_tm) {
    APP_LOG(APP_LOG_LEVEL_ERROR, "reminder_reschedule: localtime returned NULL");
    save_wakeup_id(-1);
    return;
  }

  struct tm target_tm = *now_tm;
  target_tm.tm_hour = s_hour;
  target_tm.tm_min = s_minute;
  target_tm.tm_sec = 0;
  time_t target = mktime(&target_tm);

  if (force_tomorrow || target <= now + 30) {
    // Advance via local noon + 1 day to stay accurate across DST transitions
    struct tm noon_tm = *now_tm;
    noon_tm.tm_hour = 12;
    noon_tm.tm_min = 0;
    noon_tm.tm_sec = 0;
    time_t noon_tomorrow = mktime(&noon_tm) + SECONDS_PER_DAY;
    struct tm *tom_tm = localtime(&noon_tomorrow);
    if (!tom_tm) {
      APP_LOG(APP_LOG_LEVEL_ERROR, "reminder_reschedule: tomorrow localtime returned NULL");
      save_wakeup_id(-1);
      return;
    }
    struct tm tom_target = *tom_tm;
    tom_target.tm_hour = s_hour;
    tom_target.tm_min = s_minute;
    tom_target.tm_sec = 0;
    target = mktime(&tom_target);
  }

  static const int s_offsets[] = { 0, 120, 240, 360, -120 };
  WakeupId scheduled_id = -1;

  for (int i = 0; i < (int)(sizeof(s_offsets) / sizeof(s_offsets[0])); i++) {
    time_t candidate = target + s_offsets[i];
    if (candidate <= now + 10) {
      continue;
    }
    WakeupId id = wakeup_schedule(candidate, REMINDER_WAKEUP_COOKIE, false);
    if (id >= 0) {
      scheduled_id = id;
      APP_LOG(APP_LOG_LEVEL_INFO, "Scheduled reminder wakeup id=%d offset=%ds", (int)id, s_offsets[i]);
      break;
    }
    APP_LOG(APP_LOG_LEVEL_WARNING, "wakeup_schedule failed: %d (offset=%ds)", (int)id, s_offsets[i]);
    if (id != E_RANGE) {
      break;
    }
  }

  save_wakeup_id(scheduled_id);
}

void reminder_format_time(int hour, int minute, char *buf, size_t buf_size) {
  if (!buf || buf_size == 0) return;
  int h = clamp_int(hour, 0, 23);
  int m = clamp_int(minute, 0, 59);

  if (clock_is_24h_style()) {
    snprintf(buf, buf_size, "%02d:%02d", h, m);
  } else {
    const char *ampm = (h >= 12) ? "PM" : "AM";
    int h12 = h % 12;
    if (h12 == 0) h12 = 12;
    snprintf(buf, buf_size, "%d:%02d %s", h12, m, ampm);
  }
}
