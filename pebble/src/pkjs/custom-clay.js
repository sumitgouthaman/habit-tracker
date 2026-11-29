module.exports = function () {
  var clayConfig = this;

  clayConfig.on(clayConfig.EVENTS.AFTER_BUILD, function () {
    var userData = (clayConfig.meta && clayConfig.meta.userData) ? clayConfig.meta.userData : {};

    var statusItem = clayConfig.getItemById('StatusText');
    var tokenItem = clayConfig.getItemById('SyncTokenInput');
    var remEnabledItem = clayConfig.getItemById('ReminderEnabled');
    var remTimeItem = clayConfig.getItemById('ReminderTime');
    var disconnectItem = clayConfig.getItemById('DisconnectToggle');

    if (statusItem) {
      if (userData.userId) {
        statusItem.set('Connected (User ID: ' + userData.userId + ')');
      } else {
        statusItem.set('Not connected. Paste your Pebble Sync Token below.');
      }
    }

    if (disconnectItem) {
      disconnectItem.set(false);
      if (userData.userId) {
        disconnectItem.show();
      } else {
        disconnectItem.hide();
      }
    }

    if (tokenItem) {
      tokenItem.set('');
    }

    if (remEnabledItem) {
      remEnabledItem.set(!!userData.reminderEnabled);
    }

    if (remTimeItem) {
      remTimeItem.set(userData.reminderTime || '09:00');
    }

    function syncTimeInputState() {
      if (!remEnabledItem || !remTimeItem) return;
      if (remEnabledItem.get()) {
        remTimeItem.enable();
      } else {
        remTimeItem.disable();
      }
    }

    syncTimeInputState();
    if (remEnabledItem) {
      remEnabledItem.on('change', syncTimeInputState);
    }
  });
};
