#pragma once
#include <pebble.h>
#include "habit_model.h"

typedef void (*CommErrorCallback)(const char *message);
typedef void (*CommReminderResultCallback)(int incomplete_count);
typedef void (*CommReminderConfigCallback)(bool enabled, int hour, int minute);

void comm_init(void);
void comm_deinit(void);
void comm_send_app_ready(void);
void comm_request_sync(int day_offset);
void comm_send_update(const Habit* habit, const char* period_key, int delta);
void comm_send_check_reminder(void);
void comm_send_reminder_config(bool enabled, int hour, int minute);
void comm_set_error_callback(CommErrorCallback callback);
void comm_set_reminder_result_callback(CommReminderResultCallback callback);
void comm_set_reminder_config_callback(CommReminderConfigCallback callback);
