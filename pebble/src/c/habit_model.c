#include "habit_model.h"
#include <string.h>

#define PERSIST_KEY_VERSION      99
#define PERSIST_KEY_COUNT        100
#define PERSIST_KEY_SYNC_DAILY   103
#define PERSIST_KEY_SYNC_WEEKLY  104
#define PERSIST_KEY_SYNC_MONTHLY 105
#define PERSIST_KEY_HABIT_BASE   1000
#define CURRENT_STORAGE_VERSION  20261221

static Habit s_habits[MAX_HABITS];
static int s_habit_count = 0;
static int s_day_offset = 0;
static HabitModelChangeCallback s_change_callback = NULL;

static void notify_change(void) {
  if (s_change_callback) {
    s_change_callback();
  }
}

// Anchors to local noon before applying day offsets so DST transitions
// (23h / 25h days) never shift the resulting calendar date across midnight.
static bool get_local_noon_for_offset(int day_offset, time_t *out_time) {
  time_t now = time(NULL);
  struct tm *now_tm = localtime(&now);
  if (!now_tm) return false;

  struct tm noon_tm = *now_tm;
  noon_tm.tm_hour = 12;
  noon_tm.tm_min = 0;
  noon_tm.tm_sec = 0;
  *out_time = mktime(&noon_tm) + ((time_t)day_offset * SECONDS_PER_DAY);
  return true;
}

void habit_model_notify(void) {
  notify_change();
}

void habit_model_init(void) {
  habit_model_load();
}

void habit_model_set_change_callback(HabitModelChangeCallback callback) {
  s_change_callback = callback;
}

int habit_model_get_count(void) {
  return s_habit_count;
}

Habit* habit_model_get(int index) {
  if (index >= 0 && index < s_habit_count) {
    return &s_habits[index];
  }
  return NULL;
}

Habit* habit_model_get_by_id(const char* id) {
  if (!id) return NULL;
  for (int i = 0; i < s_habit_count; i++) {
    if (strcmp(s_habits[i].id, id) == 0) {
      return &s_habits[i];
    }
  }
  return NULL;
}

int habit_model_get_count_by_type(HabitType type) {
  int count = 0;
  for (int i = 0; i < s_habit_count; i++) {
    if (!s_habits[i].is_shared && s_habits[i].type == type) {
      count++;
    }
  }
  return count;
}

Habit* habit_model_get_by_type_index(HabitType type, int type_index) {
  int current = 0;
  for (int i = 0; i < s_habit_count; i++) {
    if (!s_habits[i].is_shared && s_habits[i].type == type) {
      if (current == type_index) {
        return &s_habits[i];
      }
      current++;
    }
  }
  return NULL;
}

int habit_model_get_shared_count(void) {
  int count = 0;
  for (int i = 0; i < s_habit_count; i++) {
    if (s_habits[i].is_shared) {
      count++;
    }
  }
  return count;
}

Habit* habit_model_get_shared_by_index(int shared_index) {
  int current = 0;
  for (int i = 0; i < s_habit_count; i++) {
    if (s_habits[i].is_shared) {
      if (current == shared_index) {
        return &s_habits[i];
      }
      current++;
    }
  }
  return NULL;
}

void habit_model_add_or_update_silent(const Habit* habit) {
  if (!habit) return;

  for (int i = 0; i < s_habit_count; i++) {
    if (strcmp(s_habits[i].id, habit->id) == 0) {
      s_habits[i] = *habit;
      return;
    }
  }

  if (s_habit_count < MAX_HABITS) {
    s_habits[s_habit_count++] = *habit;
  }
}

void habit_model_add_or_update(const Habit* habit) {
  habit_model_add_or_update_silent(habit);
  notify_change();
}

void habit_model_clear_silent(void) {
  s_habit_count = 0;
}

void habit_model_clear(void) {
  s_habit_count = 0;
  notify_change();
}

void habit_model_toggle_habit(Habit* habit) {
  if (!habit || habit->is_derived || habit->is_readonly) return;

  if (habit->is_completed) {
    habit->current_value = 0;
    habit->is_completed = false;
  } else {
    habit->current_value = habit->target_count;
    habit->is_completed = true;
  }
  habit_model_save();
  notify_change();
}

void habit_model_increment_habit(Habit* habit, int amount) {
  if (!habit || habit->is_derived || habit->is_readonly) return;

  habit->current_value += amount;
  if (habit->current_value < 0) {
    habit->current_value = 0;
  }
  habit->is_completed = (habit->current_value >= habit->target_count);
  habit_model_save();
  notify_change();
}

void habit_model_reset_habit(Habit* habit) {
  if (!habit || habit->is_derived || habit->is_readonly) return;

  habit->current_value = 0;
  habit->is_completed = false;
  habit_model_save();
  notify_change();
}

void habit_model_save(void) {
  // Only persist Today's snapshot so browsing past/future dates does not
  // overwrite the offline cache used on next app launch.
  if (s_day_offset != 0) {
    return;
  }

  int prev_count = 0;
  if (persist_exists(PERSIST_KEY_COUNT)) {
    prev_count = persist_read_int(PERSIST_KEY_COUNT);
  }

  char daily_key[PERIOD_KEY_LEN];
  char weekly_key[PERIOD_KEY_LEN];
  char monthly_key[PERIOD_KEY_LEN];
  habit_model_get_period_key(HABIT_TYPE_DAILY, 0, daily_key, sizeof(daily_key));
  habit_model_get_period_key(HABIT_TYPE_WEEKLY, 0, weekly_key, sizeof(weekly_key));
  habit_model_get_period_key(HABIT_TYPE_MONTHLY, 0, monthly_key, sizeof(monthly_key));

  persist_write_int(PERSIST_KEY_VERSION, CURRENT_STORAGE_VERSION);
  persist_write_int(PERSIST_KEY_COUNT, s_habit_count);
  persist_write_string(PERSIST_KEY_SYNC_DAILY, daily_key);
  persist_write_string(PERSIST_KEY_SYNC_WEEKLY, weekly_key);
  persist_write_string(PERSIST_KEY_SYNC_MONTHLY, monthly_key);

  for (int i = 0; i < s_habit_count; i++) {
    persist_write_data(PERSIST_KEY_HABIT_BASE + i, &s_habits[i], sizeof(Habit));
  }

  for (int i = s_habit_count; i < prev_count && i < MAX_HABITS; i++) {
    persist_delete(PERSIST_KEY_HABIT_BASE + i);
  }
}

void habit_model_load(void) {
  if (persist_exists(PERSIST_KEY_VERSION) &&
      persist_read_int(PERSIST_KEY_VERSION) == CURRENT_STORAGE_VERSION &&
      persist_exists(PERSIST_KEY_COUNT)) {
    int count = persist_read_int(PERSIST_KEY_COUNT);
    if (count > 0 && count <= MAX_HABITS) {
      char saved_daily[PERIOD_KEY_LEN] = "";
      char saved_weekly[PERIOD_KEY_LEN] = "";
      char saved_monthly[PERIOD_KEY_LEN] = "";
      char cur_daily[PERIOD_KEY_LEN];
      char cur_weekly[PERIOD_KEY_LEN];
      char cur_monthly[PERIOD_KEY_LEN];

      if (persist_exists(PERSIST_KEY_SYNC_DAILY)) {
        persist_read_string(PERSIST_KEY_SYNC_DAILY, saved_daily, sizeof(saved_daily));
      }
      if (persist_exists(PERSIST_KEY_SYNC_WEEKLY)) {
        persist_read_string(PERSIST_KEY_SYNC_WEEKLY, saved_weekly, sizeof(saved_weekly));
      }
      if (persist_exists(PERSIST_KEY_SYNC_MONTHLY)) {
        persist_read_string(PERSIST_KEY_SYNC_MONTHLY, saved_monthly, sizeof(saved_monthly));
      }

      habit_model_get_period_key(HABIT_TYPE_DAILY, 0, cur_daily, sizeof(cur_daily));
      habit_model_get_period_key(HABIT_TYPE_WEEKLY, 0, cur_weekly, sizeof(cur_weekly));
      habit_model_get_period_key(HABIT_TYPE_MONTHLY, 0, cur_monthly, sizeof(cur_monthly));

      bool daily_stale = (strcmp(saved_daily, cur_daily) != 0);
      bool weekly_stale = (strcmp(saved_weekly, cur_weekly) != 0);
      bool monthly_stale = (strcmp(saved_monthly, cur_monthly) != 0);

      s_habit_count = 0;
      for (int i = 0; i < count; i++) {
        if (persist_exists(PERSIST_KEY_HABIT_BASE + i)) {
          int read = persist_read_data(PERSIST_KEY_HABIT_BASE + i, &s_habits[s_habit_count], sizeof(Habit));
          if (read == sizeof(Habit)) {
            Habit *h = &s_habits[s_habit_count];
            bool period_rolled_over =
              (h->type == HABIT_TYPE_DAILY && daily_stale) ||
              (h->type == HABIT_TYPE_WEEKLY && weekly_stale) ||
              (h->type == HABIT_TYPE_MONTHLY && monthly_stale);
            if (period_rolled_over) {
              h->current_value = 0;
              h->is_completed = false;
            }
            s_habit_count++;
          }
        }
      }
      return;
    }
  }
  s_habit_count = 0;
}

int habit_model_get_day_offset(void) {
  return s_day_offset;
}

void habit_model_set_day_offset(int offset) {
  s_day_offset = offset;
  notify_change();
}

void habit_model_get_date_string(int day_offset, char* buffer, size_t buffer_size) {
  memset(buffer, 0, buffer_size);
  if (day_offset == 0) {
    strncpy(buffer, "Today", buffer_size - 1);
    return;
  } else if (day_offset == -1) {
    strncpy(buffer, "Yesterday", buffer_size - 1);
    return;
  } else if (day_offset == 1) {
    strncpy(buffer, "Tomorrow", buffer_size - 1);
    return;
  }

  time_t target_noon;
  if (get_local_noon_for_offset(day_offset, &target_noon)) {
    struct tm* tm = localtime(&target_noon);
    if (tm) {
      strftime(buffer, buffer_size, "%a, %b %d", tm);
      return;
    }
  }
  snprintf(buffer, buffer_size, "Day %d", day_offset);
}

void habit_model_get_period_key(HabitType type, int day_offset, char* buffer, size_t buffer_size) {
  time_t target_noon;
  if (!get_local_noon_for_offset(day_offset, &target_noon)) {
    snprintf(buffer, buffer_size, "unknown");
    return;
  }

  struct tm* tm = localtime(&target_noon);
  if (!tm) {
    snprintf(buffer, buffer_size, "unknown");
    return;
  }

  switch (type) {
    case HABIT_TYPE_WEEKLY: {
      int days_to_monday = (tm->tm_wday + 6) % 7;
      time_t monday_noon = target_noon - ((time_t)days_to_monday * SECONDS_PER_DAY);
      struct tm* monday_tm = localtime(&monday_noon);
      if (monday_tm) {
        strftime(buffer, buffer_size, "%Y-%m-%d", monday_tm);
      } else {
        snprintf(buffer, buffer_size, "unknown");
      }
      break;
    }
    case HABIT_TYPE_MONTHLY:
      strftime(buffer, buffer_size, "%Y-%m", tm);
      break;
    case HABIT_TYPE_DAILY:
    default:
      strftime(buffer, buffer_size, "%Y-%m-%d", tm);
      break;
  }
}
