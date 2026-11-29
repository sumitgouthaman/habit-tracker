#include "ui_reminder_settings.h"
#include "reminder.h"
#include "comm.h"
#include "ui_reminder.h"
#include "ui_habit_list.h"
#include <stdio.h>

#define SETTINGS_ROW_COUNT 3
#define ROW_TOGGLE 0
#define ROW_TIME   1
#define ROW_TEST   2

static Window *s_settings_window = NULL;
static MenuLayer *s_menu_layer = NULL;

static Window *s_picker_window = NULL;
static Layer *s_picker_layer = NULL;
static int s_edit_hour = 9;
static int s_edit_minute = 0;
static int s_edit_field = 0; // 0 = hour, 1 = minute

// ── Settings Menu Callbacks ─────────────────────────────────────────────────

static uint16_t menu_get_num_rows_callback(MenuLayer *menu_layer, uint16_t section_index, void *data) {
  return SETTINGS_ROW_COUNT;
}

static int16_t menu_get_header_height_callback(MenuLayer *menu_layer, uint16_t section_index, void *data) {
#if defined(PBL_PLATFORM_EMERY)
  return 26;
#else
  return 22;
#endif
}

static void menu_draw_header_callback(GContext *ctx, const Layer *cell_layer, uint16_t section_index, void *data) {
  GRect bounds = layer_get_bounds(cell_layer);
  graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(GColorOxfordBlue, GColorBlack));
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);

  graphics_context_set_text_color(ctx, GColorWhite);
  GRect rect = GRect(8, (bounds.size.h - 18) / 2, bounds.size.w - 16, 18);
  graphics_draw_text(ctx, "Reminder Settings",
                     fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                     rect, GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static int16_t menu_get_cell_height_callback(MenuLayer *menu_layer, MenuIndex *cell_index, void *data) {
#if defined(PBL_PLATFORM_EMERY)
  return 54;
#else
  return 46;
#endif
}

static void menu_draw_row_callback(GContext *ctx, const Layer *cell_layer, MenuIndex *cell_index, void *data) {
  GRect bounds = layer_get_bounds(cell_layer);
  bool is_highlighted = menu_cell_layer_is_highlighted(cell_layer);

  GColor bg_color = is_highlighted ?
    PBL_IF_COLOR_ELSE(GColorCobaltBlue, GColorWhite) : GColorBlack;
  graphics_context_set_fill_color(ctx, bg_color);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);

  const char *title = "";
  char subtitle[32] = "";
  GColor sub_color = is_highlighted ?
    PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack) :
    PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite);

  if (cell_index->row == ROW_TOGGLE) {
    title = "Daily Reminder";
    if (reminder_is_enabled()) {
      snprintf(subtitle, sizeof(subtitle), "ON");
      if (!is_highlighted) {
        sub_color = PBL_IF_COLOR_ELSE(GColorKellyGreen, GColorWhite);
      }
    } else {
      snprintf(subtitle, sizeof(subtitle), "OFF");
    }
  } else if (cell_index->row == ROW_TIME) {
    title = "Reminder Time";
    reminder_format_time(reminder_get_hour(), reminder_get_minute(), subtitle, sizeof(subtitle));
    if (!is_highlighted) {
      sub_color = PBL_IF_COLOR_ELSE(GColorPictonBlue, GColorWhite);
    }
  } else {
    title = "Test Check Now";
    snprintf(subtitle, sizeof(subtitle), "Verify live refresh");
  }

  int inset = PBL_IF_ROUND_ELSE(18, 10);
  GColor title_color = is_highlighted ?
    PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack) : GColorWhite;
  graphics_context_set_text_color(ctx, title_color);
  graphics_draw_text(ctx, title,
                     fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(inset, 3, bounds.size.w - (inset * 2), 22),
                     GTextOverflowModeTrailingEllipsis,
                     PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft),
                     NULL);

  graphics_context_set_text_color(ctx, sub_color);
  graphics_draw_text(ctx, subtitle,
                     fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD),
                     GRect(inset, 25, bounds.size.w - (inset * 2), 18),
                     GTextOverflowModeTrailingEllipsis,
                     PBL_IF_ROUND_ELSE(GTextAlignmentCenter, GTextAlignmentLeft),
                     NULL);
}

// ── Time Picker Window ──────────────────────────────────────────────────────

static void picker_up_click(ClickRecognizerRef recognizer, void *context) {
  if (s_edit_field == 0) {
    s_edit_hour = (s_edit_hour + 1) % 24;
  } else {
    s_edit_minute = (s_edit_minute + 1) % 60;
  }
  if (s_picker_layer) {
    layer_mark_dirty(s_picker_layer);
  }
}

static void picker_down_click(ClickRecognizerRef recognizer, void *context) {
  if (s_edit_field == 0) {
    s_edit_hour = (s_edit_hour + 23) % 24;
  } else {
    s_edit_minute = (s_edit_minute + 59) % 60;
  }
  if (s_picker_layer) {
    layer_mark_dirty(s_picker_layer);
  }
}

static void picker_select_click(ClickRecognizerRef recognizer, void *context) {
  if (s_edit_field == 0) {
    s_edit_field = 1;
    vibes_short_pulse();
    if (s_picker_layer) {
      layer_mark_dirty(s_picker_layer);
    }
  } else {
    bool enabled = reminder_is_enabled();
    reminder_set_config(enabled, s_edit_hour, s_edit_minute);
    comm_send_reminder_config(enabled, s_edit_hour, s_edit_minute);
    vibes_short_pulse();
    window_stack_pop(true);
    ui_reminder_settings_reload();
    ui_habit_list_reload();
  }
}

static void picker_click_config_provider(void *context) {
  window_single_repeating_click_subscribe(BUTTON_ID_UP, 120, picker_up_click);
  window_single_repeating_click_subscribe(BUTTON_ID_DOWN, 120, picker_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, picker_select_click);
}

static void picker_layer_update_proc(Layer *layer, GContext *ctx) {
  GRect bounds = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, bounds, 0, GCornerNone);

  int inset = PBL_IF_ROUND_ELSE(20, 10);
  int top_y = PBL_IF_ROUND_ELSE(28, 16);

  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorPictonBlue, GColorWhite));
  graphics_draw_text(ctx, "Set Reminder Time",
                     fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                     GRect(inset, top_y, bounds.size.w - (inset * 2), 24),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  bool is_24h = clock_is_24h_style();
  int display_hour = s_edit_hour;
  const char *ampm = "";
  if (!is_24h) {
    ampm = (s_edit_hour >= 12) ? "PM" : "AM";
    display_hour = s_edit_hour % 12;
    if (display_hour == 0) display_hour = 12;
  }

  char hour_buf[8];
  char min_buf[8];
  if (is_24h) {
    snprintf(hour_buf, sizeof(hour_buf), "%02d", display_hour);
  } else {
    snprintf(hour_buf, sizeof(hour_buf), "%d", display_hour);
  }
  snprintf(min_buf, sizeof(min_buf), "%02d", s_edit_minute);

  int box_w = 46;
  int box_h = 40;
  int center_x = bounds.size.w / 2;
  int box_y = bounds.size.h / 2 - box_h / 2 - 4;
  int colon_w = 12;
  int ampm_offset = is_24h ? 0 : 14;
  int hour_x = center_x - (colon_w / 2) - box_w - ampm_offset;
  int min_x = center_x + (colon_w / 2) - ampm_offset;

  GRect hour_box = GRect(hour_x, box_y, box_w, box_h);
  GRect min_box = GRect(min_x, box_y, box_w, box_h);

  // Hour box
  if (s_edit_field == 0) {
    graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(GColorCobaltBlue, GColorWhite));
    graphics_fill_rect(ctx, hour_box, 4, GCornersAll);
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack));
  } else {
    graphics_context_set_stroke_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorWhite));
    graphics_draw_round_rect(ctx, hour_box, 4);
    graphics_context_set_text_color(ctx, GColorWhite);
  }
  graphics_draw_text(ctx, hour_buf,
                     fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD),
                     GRect(hour_box.origin.x, hour_box.origin.y + 3, box_w, box_h - 4),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  // Colon
  graphics_context_set_text_color(ctx, GColorWhite);
  graphics_draw_text(ctx, ":",
                     fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD),
                     GRect(hour_x + box_w, box_y + 2, colon_w, box_h - 4),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  // Minute box
  if (s_edit_field == 1) {
    graphics_context_set_fill_color(ctx, PBL_IF_COLOR_ELSE(GColorCobaltBlue, GColorWhite));
    graphics_fill_rect(ctx, min_box, 4, GCornersAll);
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorWhite, GColorBlack));
  } else {
    graphics_context_set_stroke_color(ctx, PBL_IF_COLOR_ELSE(GColorDarkGray, GColorWhite));
    graphics_draw_round_rect(ctx, min_box, 4);
    graphics_context_set_text_color(ctx, GColorWhite);
  }
  graphics_draw_text(ctx, min_buf,
                     fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD),
                     GRect(min_box.origin.x, min_box.origin.y + 3, box_w, box_h - 4),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);

  // AM/PM label in 12h mode
  if (!is_24h) {
    graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
    graphics_draw_text(ctx, ampm,
                       fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD),
                       GRect(min_x + box_w + 4, box_y + 10, 32, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }

  // Footer hint
  int bottom_margin = PBL_IF_ROUND_ELSE(28, 12);
  graphics_context_set_text_color(ctx, PBL_IF_COLOR_ELSE(GColorLightGray, GColorWhite));
  const char *hint = (s_edit_field == 0) ? "UP/DN: Hour  SEL: Next" : "UP/DN: Min   SEL: Save";
  graphics_draw_text(ctx, hint,
                     fonts_get_system_font(FONT_KEY_GOTHIC_14),
                     GRect(inset, bounds.size.h - bottom_margin - 18, bounds.size.w - (inset * 2), 18),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
}

static void picker_window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  s_picker_layer = layer_create(layer_get_bounds(window_layer));
  layer_set_update_proc(s_picker_layer, picker_layer_update_proc);
  layer_add_child(window_layer, s_picker_layer);
}

static void picker_window_unload(Window *window) {
  if (s_picker_layer) {
    layer_destroy(s_picker_layer);
    s_picker_layer = NULL;
  }
}

static void push_time_picker(void) {
  s_edit_hour = reminder_get_hour();
  s_edit_minute = reminder_get_minute();
  s_edit_field = 0;

  if (!s_picker_window) {
    s_picker_window = window_create();
    window_set_background_color(s_picker_window, GColorBlack);
    window_set_click_config_provider(s_picker_window, picker_click_config_provider);
    window_set_window_handlers(s_picker_window, (WindowHandlers) {
      .load = picker_window_load,
      .unload = picker_window_unload,
    });
  }
  window_stack_push(s_picker_window, true);
}

// ── Settings Menu Selection & Lifecycle ─────────────────────────────────────

static void menu_select_callback(MenuLayer *menu_layer, MenuIndex *cell_index, void *data) {
  if (cell_index->row == ROW_TOGGLE) {
    bool new_enabled = !reminder_is_enabled();
    int hour = reminder_get_hour();
    int minute = reminder_get_minute();
    reminder_set_config(new_enabled, hour, minute);
    comm_send_reminder_config(new_enabled, hour, minute);
    vibes_short_pulse();
    menu_layer_reload_data(s_menu_layer);
    ui_habit_list_reload();
  } else if (cell_index->row == ROW_TIME) {
    push_time_picker();
  } else if (cell_index->row == ROW_TEST) {
    ui_reminder_start_manual_test();
  }
}

static void settings_window_load(Window *window) {
  Layer *window_layer = window_get_root_layer(window);
  GRect bounds = layer_get_bounds(window_layer);

  s_menu_layer = menu_layer_create(bounds);
  menu_layer_set_callbacks(s_menu_layer, NULL, (MenuLayerCallbacks) {
    .get_num_rows = menu_get_num_rows_callback,
    .get_header_height = menu_get_header_height_callback,
    .draw_header = menu_draw_header_callback,
    .get_cell_height = menu_get_cell_height_callback,
    .draw_row = menu_draw_row_callback,
    .select_click = menu_select_callback,
  });
  menu_layer_set_click_config_onto_window(s_menu_layer, window);
  layer_add_child(window_layer, menu_layer_get_layer(s_menu_layer));
}

static void settings_window_unload(Window *window) {
  if (s_menu_layer) {
    menu_layer_destroy(s_menu_layer);
    s_menu_layer = NULL;
  }
}

void ui_reminder_settings_init(void) {
  if (s_settings_window) return;
  s_settings_window = window_create();
  window_set_background_color(s_settings_window, GColorBlack);
  window_set_window_handlers(s_settings_window, (WindowHandlers) {
    .load = settings_window_load,
    .unload = settings_window_unload,
  });
}

void ui_reminder_settings_deinit(void) {
  if (s_picker_window) {
    window_destroy(s_picker_window);
    s_picker_window = NULL;
  }
  if (s_settings_window) {
    window_destroy(s_settings_window);
    s_settings_window = NULL;
  }
}

void ui_reminder_settings_push(void) {
  ui_reminder_settings_init();
  window_stack_push(s_settings_window, true);
}

void ui_reminder_settings_reload(void) {
  if (s_menu_layer) {
    menu_layer_reload_data(s_menu_layer);
  }
}
