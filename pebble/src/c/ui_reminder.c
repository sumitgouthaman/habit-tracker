#include "ui_reminder.h"
#include "comm.h"
#include "ui_habit_list.h"
#include <stdio.h>

typedef enum {
  STATE_CHECKING_SILENT = 0,
  STATE_CHECKING_TEST,
  STATE_ALERT,
  STATE_ALL_DONE,
  STATE_ERROR
} ReminderViewState;

static Window *s_window = NULL;
static Layer *s_canvas_layer = NULL;
static ReminderViewState s_state = STATE_CHECKING_SILENT;
static bool s_is_wakeup_mode = false;
static int s_incomplete_count = 0;

static AppTimer *s_safety_timer = NULL;
static AppTimer *s_auto_dismiss_timer = NULL;

static void cancel_timers(void) {
  if (s_safety_timer) {
    app_timer_cancel(s_safety_timer);
    s_safety_timer = NULL;
  }
  if (s_auto_dismiss_timer) {
    app_timer_cancel(s_auto_dismiss_timer);
    s_auto_dismiss_timer = NULL;
  }
}

static void auto_dismiss_callback(void *data) {
  s_auto_dismiss_timer = NULL;
  window_stack_pop_all(false);
}

static void safety_timeout_callback(void *data) {
  s_safety_timer = NULL;
  if (s_state == STATE_CHECKING_SILENT) {
    // Offline or phone unreachable during wakeup: do not notify on stale data
    window_stack_pop_all(false);
  } else if (s_state == STATE_CHECKING_TEST) {
    s_state = STATE_ERROR;
    if (s_canvas_layer) {
      layer_mark_dirty(s_canvas_layer);
    }
  }
}

static void on_reminder_result(int incomplete_count) {
  if (s_safety_timer) {
    app_timer_cancel(s_safety_timer);
    s_safety_timer = NULL;
  }

  if (incomplete_count > 0) {
    s_incomplete_count = incomplete_count;
    s_state = STATE_ALERT;
    vibes_double_pulse();
    light_enable_interaction();
    if (s_canvas_layer) {
      layer_mark_dirty(s_canvas_layer);
    }
    if (s_is_wakeup_mode) {
      if (s_auto_dismiss_timer) {
        app_timer_cancel(s_auto_dismiss_timer);
      }
      s_auto_dismiss_timer = app_timer_register(60000, auto_dismiss_callback, NULL);
    }
  } else if (incomplete_count == 0) {
    if (s_is_wakeup_mode) {
      // Quietly return to watchface with no vibration or backlight
      window_stack_pop_all(false);
    } else {
      s_state = STATE_ALL_DONE;
      if (s_canvas_layer) {
        layer_mark_dirty(s_canvas_layer);
      }
    }
  } else {
    // Auth or fetch error (< 0)
    if (s_is_wakeup_mode) {
      window_stack_pop_all(false);
    } else {
      s_state = STATE_ERROR;
      if (s_canvas_layer) {
        layer_mark_dirty(s_canvas_layer);
      }
    }
  }
}

static void on_comm_error(const char *message) {
  if (s_state != STATE_CHECKING_SILENT && s_state != STATE_CHECKING_TEST) {
    return;
  }
  if (s_safety_timer) {
    app_timer_cancel(s_safety_timer);
    s_safety_timer = NULL;
  }
  if (s_is_wakeup_mode) {
    window_stack_pop_all(false);
  } else {
    s_state = STATE_ERROR;
    if (s_canvas_layer) {
      layer_mark_dirty(s_canvas_layer);
    }
  }
}

static void select_click_handler(ClickRecognizerRef recognizer, void *context) {
  if (s_state == STATE_ALERT) {
    cancel_timers();
    if (s_is_wakeup_mode) {
      ui_habit_list_init();
      ui_habit_list_push();
      window_stack_remove(s_window, false);
      comm_send_app_ready();
    } else {
      window_stack_pop(true);
    }
  } else if (s_state == STATE_ALL_DONE || s_state == STATE_ERROR) {
    cancel_timers();
    window_stack_pop(true);
  }
}

static void click_config_provider(void *context) {
  window_single_click_subscribe(BUTTON_ID_SELECT, select_click_handler);
}

static void canvas_update_proc(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);

  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);

  if (s_state == STATE_CHECKING_SILENT) {
    // Keep silent wakeup screen completely blank and unobtrusive
    return;
  }

  int inset = PBL_IF_ROUND_ELSE(20, 10);
  int content_w = bounds.size.w - (inset * 2);

  if (s_state == STATE_CHECKING_TEST) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorPictonBlue, GColorWhite));
    GRect rect = GRect(inset, bounds.size.h / 2 - 20, content_w, 40);
    graphics_draw_text(ctx, "Checking habits...",
                       fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       rect, GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
    return;
  }

  const char *header_text = "";
  GColor header_color = GColorWhite;
  char body_buf[80];
  const char *footer_text = s_is_wakeup_mode ? "SELECT: Open Habits" : "BACK: Return";

  if (s_state == STATE_ALERT) {
    header_text = "Habit Reminder";
    header_color = PBL_IF_COLOR_ELSE(GColorPictonBlue, GColorWhite);
    if (s_incomplete_count == 1) {
      snprintf(body_buf, sizeof(body_buf),
               "You have 1 incomplete daily habit. Keep it up!");
    } else {
      snprintf(body_buf, sizeof(body_buf),
               "You have %d incomplete daily habits. Keep it up!",
               s_incomplete_count);
    }
  } else if (s_state == STATE_ALL_DONE) {
    header_text = "All Done!";
    header_color = PBL_IF_COLOR_ELSE(GColorKellyGreen, GColorWhite);
    snprintf(body_buf, sizeof(body_buf),
             "No incomplete daily habits for today.");
  } else {
    header_text = "Check Failed";
    header_color = PBL_IF_COLOR_ELSE(GColorRed, GColorWhite);
    snprintf(body_buf, sizeof(body_buf),
             "Could not refresh from server. Check connection & sign-in.");
  }

  int top_y = PBL_IF_ROUND_ELSE(28, 16);
  graphics_context_set_text_color(ctx, header_color);
  GRect header_rect = GRect(inset, top_y, content_w, 26);
  graphics_draw_text(ctx, header_text,
                     fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD),
                     header_rect, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  int body_y = top_y + 34;
  int footer_h = 22;
  int bottom_margin = PBL_IF_ROUND_ELSE(26, 12);
  int body_h = bounds.size.h - body_y - footer_h - bottom_margin;
  if (body_h < 40) body_h = 40;

  graphics_context_set_text_color(ctx, GColorWhite);
  GRect body_rect = GRect(inset, body_y, content_w, body_h);
  graphics_draw_text(ctx, body_buf,
                     fonts_get_system_font(FONT_KEY_GOTHIC_18),
                     body_rect, GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);

  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  GRect footer_rect = GRect(inset, bounds.size.h - bottom_margin - footer_h, content_w, footer_h);
  graphics_draw_text(ctx, footer_text,
                     fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                     footer_rect, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(window_layer);

  s_canvas_layer = layer_create(bounds);
  layer_set_update_proc(s_canvas_layer, canvas_update_proc);
  layer_add_child(window_layer, s_canvas_layer);
}

static void window_unload(Window *window) {
  cancel_timers();
  comm_set_reminder_result_callback(NULL);
  comm_set_error_callback(NULL);
  if (s_canvas_layer) {
    layer_destroy(s_canvas_layer);
    s_canvas_layer = NULL;
  }
}

void ui_reminder_init(void) {
  if (s_window) return;
  s_window = window_create();
  window_set_background_color(s_window, GColorBlack);
  window_set_click_config_provider(s_window, click_config_provider);
  window_set_window_handlers(s_window, (WindowHandlers) {
    .load = window_load,
    .unload = window_unload,
  });
}

void ui_reminder_deinit(void) {
  if (s_window) {
    window_destroy(s_window);
    s_window = NULL;
  }
}

static void start_check(bool wakeup_mode) {
  ui_reminder_init();
  cancel_timers();

  s_is_wakeup_mode = wakeup_mode;
  s_state = wakeup_mode ? STATE_CHECKING_SILENT : STATE_CHECKING_TEST;
  s_incomplete_count = 0;

  comm_set_reminder_result_callback(on_reminder_result);
  comm_set_error_callback(on_comm_error);

  window_stack_push(s_window, !wakeup_mode);
  if (s_canvas_layer) {
    layer_mark_dirty(s_canvas_layer);
  }

  s_safety_timer = app_timer_register(12000, safety_timeout_callback, NULL);
  comm_send_check_reminder();
}

void ui_reminder_start_wakeup_check(void) {
  start_check(true);
}

void ui_reminder_start_manual_test(void) {
  start_check(false);
}
