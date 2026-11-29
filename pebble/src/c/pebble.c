#include <pebble.h>
#include "habit_model.h"
#include "comm.h"
#include "reminder.h"
#include "ui_habit_list.h"
#include "ui_habit_detail.h"
#include "ui_reminder.h"
#include "ui_reminder_settings.h"

static void on_remote_reminder_config(bool enabled, int hour, int minute) {
  reminder_set_config(enabled, hour, minute);
  ui_habit_list_reload();
  ui_reminder_settings_reload();
}

static void on_wakeup_while_open(WakeupId wakeup_id, int32_t cookie) {
  if (cookie == REMINDER_WAKEUP_COOKIE) {
    // App is already open: quietly book tomorrow's wakeup without interrupting
    reminder_reschedule(true);
  }
}

static void init(void) {
  habit_model_init();
  reminder_init();
  comm_init();
  comm_set_reminder_config_callback(on_remote_reminder_config);
  wakeup_service_subscribe(on_wakeup_while_open);

  ui_reminder_init();
  ui_reminder_settings_init();

  if (launch_reason() == APP_LAUNCH_WAKEUP) {
    WakeupId wakeup_id = 0;
    int32_t cookie = 0;
    wakeup_get_launch_event(&wakeup_id, &cookie);
    reminder_reschedule(true);
    ui_reminder_start_wakeup_check();
  } else {
    ui_habit_list_init();
    ui_habit_list_push();
    // Notify phone companion app that watchapp is ready to receive habits
    comm_send_app_ready();
  }
}

static void deinit(void) {
  ui_habit_detail_deinit();
  ui_reminder_settings_deinit();
  ui_reminder_deinit();
  ui_habit_list_deinit();
  comm_deinit();
}

int main(void) {
  init();
  app_event_loop();
  deinit();
}
