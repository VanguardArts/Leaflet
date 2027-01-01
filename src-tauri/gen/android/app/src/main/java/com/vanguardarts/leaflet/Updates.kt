package com.vanguardarts.leaflet

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.os.Build
import android.os.PersistableBundle
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import kotlin.concurrent.thread

private const val JOB = 4761
private const val PREFS = "updates"
private const val CHANNEL = "updates"

/** Replaces Leaflet with a newer version of itself. */
object Updates {
  /** Since Android 12 an app may update itself without asking each time. */
  private val possible = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

  /** Possible, but the user has to allow installs from Leaflet once. */
  fun mustAsk(context: Context) = possible && !context.packageManager.canRequestPackageInstalls()

  fun silent(context: Context) = possible && context.packageManager.canRequestPackageInstalls()

  /** True on mobile data and other connections that may cost money. */
  fun metered(context: Context): Boolean =
    context.getSystemService(ConnectivityManager::class.java)?.isActiveNetworkMetered ?: true

  /**
   * Android refuses a file without the signature of this app. [ask] shows
   * Android's own question, if it has one. [done] gets null or what went
   * wrong; usually Android ends the app before that.
   */
  fun install(context: Context, file: File, ask: (Intent?) -> Boolean, done: (String?) -> Unit) {
    val installer = context.packageManager.packageInstaller
    // Left over from an update that was interrupted.
    installer.mySessions.forEach { installer.abandonSession(it.sessionId) }
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(context.packageName)
    params.setSize(file.length())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    }
    val id = installer.createSession(params)
    val action = "${context.packageName}.UPDATE_$id"
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(c: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          if (ask(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java))) return
          context.unregisterReceiver(this)
          installer.abandonSession(id)
          return done("Android wants to ask first.")
        }
        context.unregisterReceiver(this)
        // A damaged file is downloaded again at the next try.
        if (status == PackageInstaller.STATUS_FAILURE_INVALID) file.delete()
        done(
          when (status) {
            PackageInstaller.STATUS_SUCCESS -> null
            PackageInstaller.STATUS_FAILURE_ABORTED -> "it was canceled."
            PackageInstaller.STATUS_FAILURE_STORAGE -> "the phone has too little free space."
            PackageInstaller.STATUS_FAILURE_CONFLICT -> "it was signed by someone else than this app."
            else -> intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Android refused it."
          }
        )
      }
    }
    var handedOver = false
    try {
      installer.openSession(id).use { session ->
        session.openWrite("leaflet.apk", 0, file.length()).use { out ->
          file.inputStream().use { it.copyTo(out) }
          session.fsync(out)
        }
        ContextCompat.registerReceiver(context, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        // Android adds the result to this intent, so it must be changeable.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val result = PendingIntent.getBroadcast(context, id, Intent(action).setPackage(context.packageName), flags)
        session.commit(result.intentSender)
        handedOver = true
      }
    } finally {
      if (!handedOver) installer.abandonSession(id)
    }
  }

  /** Install [file] once the phone has not been used for a while. */
  fun schedule(context: Context, file: File) {
    if (!silent(context)) return
    val job = JobInfo.Builder(JOB, ComponentName(context, UpdateJob::class.java))
      .setRequiresDeviceIdle(true)
      .setExtras(PersistableBundle().apply { putString("path", file.path) })
      .build()
    context.getSystemService(JobScheduler::class.java).schedule(job)
  }

  fun cancel(context: Context) = context.getSystemService(JobScheduler::class.java).cancel(JOB)

  fun newer(context: Context, file: File): Boolean {
    val packages = context.packageManager
    val found = packages.getPackageArchiveInfo(file.path, 0) ?: return false
    val own = packages.getPackageInfo(context.packageName, 0)
    return PackageInfoCompat.getLongVersionCode(found) > PackageInfoCompat.getLongVersionCode(own)
  }

  /** What to tell the user after the update, as the app closes during it. */
  fun announce(context: Context, text: String?) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("done", text).commit()
  }

  fun announced(context: Context): String? {
    val text = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("done", null)
    if (text != null) announce(context, null)
    return text
  }
}

/** Installs a downloaded update while the phone is unused. */
class UpdateJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    val file = File(params.extras.getString("path") ?: return false)
    thread {
      try {
        if (!file.exists() || !Updates.newer(this, file)) return@thread jobFinished(params, false)
        Updates.install(applicationContext, file, ask = { false }, done = { jobFinished(params, false) })
      } catch (_: Exception) {
        // Leaflet offers the update again when it is opened.
        jobFinished(params, false)
      }
    }
    return true
  }

  override fun onStopJob(params: JobParameters) = false
}

/** Android can't reopen an updated app, so a notification does. */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val text = Updates.announced(context) ?: return
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL, "Leaflet", NotificationManager.IMPORTANCE_HIGH)
      )
    }
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val notification: Notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle("Leaflet")
      .setContentText(text)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(PendingIntent.getActivity(context, JOB, open, PendingIntent.FLAG_IMMUTABLE))
      .build()
    try {
      manager.notify(JOB, notification)
    } catch (_: SecurityException) {
      // Notifications were turned off in the meantime.
    }
  }
}
