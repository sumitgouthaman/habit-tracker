module.exports = [
  {
    "type": "heading",
    "defaultValue": "Habit Tracker"
  },
  {
    "type": "section",
    "items": [
      {
        "type": "text",
        "id": "StatusText",
        "defaultValue": "Checking connection..."
      },
      {
        "type": "input",
        "id": "SyncTokenInput",
        "messageKey": "SyncToken",
        "label": "Pebble Sync Token",
        "defaultValue": "",
        "attributes": {
          "placeholder": "Paste your Pebble Sync Token here..."
        },
        "description": "In Web App: Settings > Pebble Watch Companion > Copy Pebble Sync Token"
      },
      {
        "type": "toggle",
        "id": "DisconnectToggle",
        "messageKey": "DisconnectAccount",
        "label": "Disconnect / Sign Out",
        "defaultValue": false,
        "description": "Turn on and tap Save Settings to disconnect this watch."
      }
    ]
  },
  {
    "type": "section",
    "items": [
      {
        "type": "toggle",
        "id": "ReminderEnabled",
        "messageKey": "ReminderEnabled",
        "label": "Enable Daily Reminder",
        "defaultValue": false
      },
      {
        "type": "input",
        "id": "ReminderTime",
        "messageKey": "ReminderTime",
        "label": "Reminder Time",
        "defaultValue": "09:00",
        "attributes": {
          "type": "time"
        },
        "description": "Checks Firestore at reminder time and only alerts if daily habits are still incomplete."
      }
    ]
  },
  {
    "type": "submit",
    "defaultValue": "Save Settings"
  }
];
