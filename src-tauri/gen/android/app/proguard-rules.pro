# The notification plugin turns its classes into JSON by looking at their
# fields. Without them, reminders can't be listed, so not changed or removed.
-keep class app.tauri.notification.** { *; }
