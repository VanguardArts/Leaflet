package com.vanguardarts.leaflet

import android.app.Activity
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

private const val SYNC_DIR = "Leaflet sync"
// Any other type makes Android add its own extension to the names.
private const val ANY_TYPE = "application/octet-stream"

@InvokeArg
class FolderArgs {
  lateinit var tree: String
  var sub: String = ""
  var name: String = ""
  var path: String = ""
}

@InvokeArg
class DocumentArgs {
  lateinit var uri: String
  var path: String = ""
  var max: Long = Long.MAX_VALUE
}

@InvokeArg
class PathArgs {
  lateinit var path: String
}

@InvokeArg
class BarArgs {
  lateinit var color: String
  var dark: Boolean = true
}

/** The Android half of device.rs. */
@TauriPlugin
class DevicePlugin(private val activity: Activity) : Plugin(activity) {
  private class Item(val id: String, val name: String, val folder: Boolean, val modified: Long, val size: Long)

  /** Commands arrive on the main thread, where copying files would freeze the app. */
  private val worker = Executors.newSingleThreadExecutor()
  private val resolver = activity.contentResolver
  /** Name → document id of what each folder held when last listed. */
  private val known = HashMap<String, MutableMap<String, String>>()
  private var shared: Intent? = null

  override fun load(webView: WebView) {
    // Not when Android restores the app from the recent apps list.
    val flags = activity.intent?.flags ?: 0
    if (flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) remember(activity.intent)
  }

  override fun onNewIntent(intent: Intent) = remember(intent)

  private fun remember(intent: Intent?) {
    if (intent?.action == Intent.ACTION_SEND && intent.hasExtra(Intent.EXTRA_TEXT)) shared = intent
  }

  private fun work(invoke: Invoke, job: () -> JSObject?) {
    worker.execute {
      try {
        invoke.resolve(job() ?: JSObject())
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  // ---- Links shared from other apps ----

  @Command
  fun takeShared(invoke: Invoke) {
    val intent = shared
    shared = null
    invoke.resolve(JSObject().apply {
      put("text", intent?.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString())
      put("title", intent?.getStringExtra(Intent.EXTRA_SUBJECT))
    })
  }

  // ---- The sync folder ----

  @Command
  fun pickFolder(invoke: Invoke) {
    startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderPicked")
  }

  @ActivityCallback
  fun folderPicked(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || uri == null) return invoke.resolve(JSObject())
    work(invoke) {
      resolver.takePersistableUriPermission(
        uri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
      JSObject().apply {
        put("uri", uri.toString())
        put("name", nameOf(DocumentsContract.buildDocumentUriUsingTree(uri, DocumentsContract.getTreeDocumentId(uri))))
      }
    }
  }

  @Command
  fun list(invoke: Invoke) {
    val args = invoke.parseArgs(FolderArgs::class.java)
    work(invoke) {
      val tree = Uri.parse(args.tree)
      val dir = folder(tree, args.sub, create = false)
      val files = if (dir == null) emptyList() else children(tree, dir).filter { !it.folder }
      if (dir != null) known[dir] = files.associateTo(HashMap()) { it.name to it.id }
      JSObject().apply {
        put("files", JSArray().apply {
          files.forEach {
            put(JSObject().apply {
              put("name", it.name)
              put("modified", it.modified)
              put("size", it.size)
            })
          }
        })
      }
    }
  }

  @Command
  fun fetch(invoke: Invoke) {
    val args = invoke.parseArgs(FolderArgs::class.java)
    work(invoke) {
      val tree = Uri.parse(args.tree)
      val dir = folder(tree, args.sub, create = false) ?: throw IOException("not found")
      val id = names(tree, dir)[args.name] ?: throw IOException("not found")
      copyOut(DocumentsContract.buildDocumentUriUsingTree(tree, id), File(args.path), Long.MAX_VALUE)
      null
    }
  }

  @Command
  fun store(invoke: Invoke) {
    val args = invoke.parseArgs(FolderArgs::class.java)
    work(invoke) {
      val tree = Uri.parse(args.tree)
      val dir = folder(tree, args.sub, create = true)!!
      val names = names(tree, dir)
      val source = File(args.path)
      // Write under another name first, so that no device reads half a file.
      val partName = "${args.name}.part"
      val part = names[partName]?.let { DocumentsContract.buildDocumentUriUsingTree(tree, it) }
        ?: create(tree, dir, ANY_TYPE, partName)
      names[partName] = DocumentsContract.getDocumentId(part)
      copyIn(source, part)
      names.remove(args.name)?.let {
        DocumentsContract.deleteDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, it))
      }
      val done = DocumentsContract.renameDocument(resolver, part, args.name) ?: part
      names.remove(partName)
      names[args.name] = DocumentsContract.getDocumentId(done)
      null
    }
  }

  /** Id of the sync folder, or of a folder in it. */
  private fun folder(tree: Uri, sub: String, create: Boolean): String? {
    val top = DocumentsContract.getTreeDocumentId(tree)
    // Someone may well pick the "Leaflet sync" folder itself.
    val picked = nameOf(DocumentsContract.buildDocumentUriUsingTree(tree, top))
    val root = if (picked == SYNC_DIR) top else inside(tree, top, SYNC_DIR, create) ?: return null
    return if (sub.isEmpty()) root else inside(tree, root, sub, create)
  }

  private fun inside(tree: Uri, parent: String, name: String, create: Boolean): String? {
    children(tree, parent).firstOrNull { it.folder && it.name == name }?.let { return it.id }
    if (!create) return null
    return DocumentsContract.getDocumentId(create(tree, parent, Document.MIME_TYPE_DIR, name))
  }

  private fun create(tree: Uri, parent: String, type: String, name: String): Uri =
    DocumentsContract.createDocument(resolver, DocumentsContract.buildDocumentUriUsingTree(tree, parent), type, name)
      ?: throw IOException("Couldn't write to the sync folder.")

  private fun names(tree: Uri, dir: String): MutableMap<String, String> =
    known.getOrPut(dir) { children(tree, dir).filter { !it.folder }.associateTo(HashMap()) { it.name to it.id } }

  private fun children(tree: Uri, parent: String): List<Item> {
    val columns = arrayOf(
      Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
      Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE
    )
    val items = ArrayList<Item>()
    val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
    query(uri, columns)?.use {
      while (it.moveToNext()) {
        items += Item(
          it.getString(0), it.getString(1) ?: continue, it.getString(2) == Document.MIME_TYPE_DIR,
          if (it.isNull(3)) 0 else it.getLong(3), if (it.isNull(4)) 0 else it.getLong(4)
        )
      }
    }
    return items
  }

  private fun query(uri: Uri, columns: Array<String>) = try {
    resolver.query(uri, columns, null, null, null)
  } catch (e: Exception) {
    // Deleted, on a removed card, or no longer allowed.
    throw IOException("The sync folder is not available.")
  }

  private fun nameOf(document: Uri): String? =
    query(document, arrayOf(Document.COLUMN_DISPLAY_NAME))?.use { if (it.moveToFirst()) it.getString(0) else null }

  // ---- Files ----

  @Command
  fun documentName(invoke: Invoke) {
    val args = invoke.parseArgs(DocumentArgs::class.java)
    work(invoke) {
      val uri = Uri.parse(args.uri)
      val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null }
      JSObject().apply { put("name", name ?: uri.lastPathSegment ?: "file") }
    }
  }

  @Command
  fun copyDocument(invoke: Invoke) {
    val args = invoke.parseArgs(DocumentArgs::class.java)
    work(invoke) {
      copyOut(Uri.parse(args.uri), File(args.path), args.max)
      null
    }
  }

  @Command
  fun openFile(invoke: Invoke) {
    val file = File(invoke.parseArgs(PathArgs::class.java).path)
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
    val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "*/*"
    try {
      activity.startActivity(
        Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      )
      invoke.resolve()
    } catch (e: ActivityNotFoundException) {
      invoke.reject("No app on this phone opens this kind of file.")
    }
  }

  private fun copyOut(from: Uri, to: File, max: Long) {
    try {
      (resolver.openInputStream(from) ?: throw IOException("Couldn't read the file.")).use { input ->
        to.outputStream().use { output ->
          val buffer = ByteArray(1 shl 16)
          var total = 0L
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            total += n
            if (total > max) throw IOException("The file is too large.")
            output.write(buffer, 0, n)
          }
        }
      }
    } catch (e: Exception) {
      to.delete()
      throw e
    }
  }

  private fun copyIn(from: File, to: Uri) {
    (resolver.openOutputStream(to, "wt") ?: throw IOException("Couldn't write to the sync folder.")).use { output ->
      from.inputStream().use { it.copyTo(output) }
    }
  }

  // ---- Updates ----

  /** Resolves only if Android reports success before it closes the app. */
  @Command
  fun installUpdate(invoke: Invoke) {
    val file = File(invoke.parseArgs(PathArgs::class.java).path)
    worker.execute {
      try {
        install(file, invoke)
      } catch (e: Exception) {
        invoke.reject(e.message ?: e.toString())
      }
    }
  }

  private fun install(file: File, invoke: Invoke) {
    val installer = activity.packageManager.packageInstaller
    // Left over from an update that was interrupted.
    installer.mySessions.forEach { installer.abandonSession(it.sessionId) }
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(activity.packageName)
    params.setSize(file.length())
    val id = installer.createSession(params)
    val action = "${activity.packageName}.UPDATE_$id"
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
          IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java)?.let { activity.startActivity(it) }
          return
        }
        activity.unregisterReceiver(this)
        when (status) {
          PackageInstaller.STATUS_SUCCESS -> invoke.resolve()
          PackageInstaller.STATUS_FAILURE_ABORTED -> invoke.reject("it was canceled.")
          PackageInstaller.STATUS_FAILURE_STORAGE -> invoke.reject("the phone has too little free space.")
          PackageInstaller.STATUS_FAILURE_CONFLICT -> invoke.reject("it was signed by someone else than this app.")
          else -> invoke.reject(intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "Android refused it.")
        }
      }
    }
    var handedOver = false
    try {
      installer.openSession(id).use { session ->
        session.openWrite("leaflet.apk", 0, file.length()).use { out ->
          file.inputStream().use { it.copyTo(out) }
          session.fsync(out)
        }
        ContextCompat.registerReceiver(activity, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
        // Android adds the result to this intent, so it must be changeable.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val result = PendingIntent.getBroadcast(activity, id, Intent(action).setPackage(activity.packageName), flags)
        session.commit(result.intentSender)
        handedOver = true
      }
    } finally {
      if (!handedOver) installer.abandonSession(id)
    }
  }

  @Command
  fun leave(invoke: Invoke) {
    activity.moveTaskToBack(true)
    invoke.resolve()
  }

  // ---- Appearance ----

  @Command
  fun setBars(invoke: Invoke) {
    val args = invoke.parseArgs(BarArgs::class.java)
    activity.runOnUiThread {
      val window = activity.window
      window.setBackgroundDrawable(ColorDrawable(Color.parseColor(args.color)))
      WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = !args.dark
        isAppearanceLightNavigationBars = !args.dark
      }
      invoke.resolve()
    }
  }
}
