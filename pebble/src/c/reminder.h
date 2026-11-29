#pragma once
#include <pebble.h>

#define REMINDER_WAKEUP_COOKIE 1

void reminder_init(void);
bool reminder_is_enabled(void);
int reminder_get_hour(void);
int reminder_get_minute(void);
void reminder_set_config(bool enabled, int hour, int minute);
void reminder_reschedule(bool force_tomorrow);
void reminder_cancel(void);
void reminder_format_time(int hour, int minute, char *buf, size_t buf_size);
