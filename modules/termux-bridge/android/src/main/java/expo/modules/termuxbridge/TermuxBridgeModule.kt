package expo.modules.termuxbridge

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Environment
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class TermuxBridgeModule : Module() {
  private fun workspace(): File {
    val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    return File(downloads, "ATOLYE360")
  }

  override fun definition() = ModuleDefinition {
    Name("TermuxBridge")

    AsyncFunction("startBuild") { requestJson: String, buildScript: String ->
      val context = appContext.reactContext ?: throw IllegalStateException("Android bağlamı bulunamadı.")
      val activity = appContext.currentActivity ?: throw IllegalStateException("ATÖLYE360 ekranı bulunamadı. Uygulamayı açıp derlemeyi yeniden başlat.")
      if (activity.isFinishing || activity.isDestroyed) throw IllegalStateException("ATÖLYE360 henüz ön plana dönmedi. Uygulamayı açıp yeniden dene.")
      val termuxPackage = "com.termux"
      try {
        context.packageManager.getPackageInfo(termuxPackage, 0)
      } catch (_: Exception) {
        throw IllegalStateException("Termux yüklü değil. Önce Termux'u kur.")
      }
      if (context.checkSelfPermission("com.termux.permission.RUN_COMMAND") != PackageManager.PERMISSION_GRANTED) {
        throw SecurityException("Termux komut izni verilmemiş. Android Ayarları > Uygulamalar > ATÖLYE360 > İzinler > Ek izinler bölümünden 'Termux ortamında komut çalıştırma' iznini ver.")
      }

      val dir = workspace()
      if (!dir.exists() && !dir.mkdirs()) throw IllegalStateException("İndirilenler/ATOLYE360 klasörü oluşturulamadı.")
      File(dir, "build-request.json").writeText(requestJson)
      File(dir, "build.mjs").writeText(buildScript)
      File(dir, "build.log").writeText("")
      val now = System.currentTimeMillis()
      File(dir, "build-status.json").writeText(JSONObject().put("status", "running").put("message", "Termux arka plan derlemesi başlatılıyor.").put("startedAt", now).put("updatedAt", now).toString())
      val apk = File(dir, "ATOLYE360-latest.apk")
      if (!apk.exists()) apk.createNewFile()

      val path = dir.absolutePath
      val command = "termux-wake-lock >/dev/null 2>&1 || true; trap 'termux-wake-unlock >/dev/null 2>&1 || true' EXIT; WORK=\"\$HOME/.atolye360/work\"; SHARED=\"$path\"; mkdir -p \"\$WORK\" && cp \"\$SHARED/build-request.json\" \"\$WORK/build-request.json\" && cp \"\$SHARED/build.mjs\" \"\$WORK/build.mjs\" && cd \"\$WORK\" && export ANDROID_HOME=\"\$HOME/android-sdk\" ANDROID_SDK_ROOT=\"\$HOME/android-sdk\" ATOLYE360_OUTPUT_DIR=\"\$SHARED\" ATOLYE360_STATUS_FILE=\"\$SHARED/build-status.json\" && node build.mjs build-request.json > \"\$SHARED/build.log\" 2>&1; code=\$?; if [ \"\$code\" -ne 0 ]; then echo '{\"status\":\"failed\",\"message\":\"Termux komutu başarısız oldu. build.log dosyasını kontrol et.\"}' > \"\$SHARED/build-status.json\"; fi"
      val intent = Intent("com.termux.RUN_COMMAND").apply {
        action = "com.termux.RUN_COMMAND"
        setClassName(termuxPackage, "com.termux.app.RunCommandService")
        putExtra("com.termux.RUN_COMMAND_PATH", "/data/data/com.termux/files/usr/bin/bash")
        putExtra("com.termux.RUN_COMMAND_ARGUMENTS", arrayOf("-lc", command))
        putExtra("com.termux.RUN_COMMAND_WORKDIR", "/data/data/com.termux/files/home")
        putExtra("com.termux.RUN_COMMAND_BACKGROUND", true)
        putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0")
      }
      // Start from the resumed host Activity, not the React application context.
      // This preserves Android's user-visible foreground-start exemption.
      // Dispatch the exported Termux service from the resumed Activity's main thread.
      // Expo async functions may execute on a worker thread; keep Android's foreground
      // launch decision tied to the visible Activity and fail with the original cause.
      val latch = java.util.concurrent.CountDownLatch(1)
      val startedRef = java.util.concurrent.atomic.AtomicReference<android.content.ComponentName?>(null)
      val errorRef = java.util.concurrent.atomic.AtomicReference<Exception?>(null)
      activity.runOnUiThread {
        try {
          if (activity.isFinishing || activity.isDestroyed) {
            throw IllegalStateException("ATÖLYE360 ekranı artık etkin değil. Uygulamayı öne getirip yeniden dene.")
          }
          startedRef.set(
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
              // Termux RunCommandService promotes itself to foreground in onCreate().
              // It must be launched with startForegroundService on Android 8+.
              activity.startForegroundService(intent)
            } else {
              activity.startService(intent)
            }
          )
        } catch (error: Exception) {
          errorRef.set(error)
        } finally {
          latch.countDown()
        }
      }
      if (!latch.await(5, java.util.concurrent.TimeUnit.SECONDS)) {
        throw IllegalStateException("Android ana iş parçacığı Termux başlatma isteğine zamanında yanıt vermedi.")
      }
      errorRef.get()?.let { error ->
        val detail = error.message ?: "(mesaj yok)"
        val diagnostic = JSONObject()
          .put("status", "start_rejected")
          .put("exceptionClass", error.javaClass.name)
          .put("exceptionMessage", detail)
          .put("activityFinishing", activity.isFinishing)
          .put("activityDestroyed", activity.isDestroyed)
          .put("windowHasFocus", activity.hasWindowFocus())
          .put("decorViewShown", activity.window?.decorView?.isShown ?: false)
          .put("timestamp", System.currentTimeMillis())
        try {
          File(dir, "termux-start-diagnostic.json").writeText(diagnostic.toString(2))
          File(dir, "build.log").appendText(
            "\\n[ATOLYE360 TERMUX START REJECTED]\\n" +
            diagnostic.toString(2) + "\\n" +
            android.util.Log.getStackTraceString(error) + "\\n"
          )
          File(dir, "build-status.json").writeText(diagnostic.toString())
        } catch (_: Exception) { }
        throw IllegalStateException(
          "Termux başlatma hatasının gerçek nedeni: " + error.javaClass.name + ": " + detail +
          " | Pencere odağı: " + activity.hasWindowFocus() +
          " | Ekran görünür: " + (activity.window?.decorView?.isShown ?: false) +
          " | Ayrıntı: İndirilenler/ATOLYE360/termux-start-diagnostic.json",
          error
        )
      }
      val started = startedRef.get()
      if (started == null) throw IllegalStateException("Termux derleme servisi başlatılamadı. Termux RUN_COMMAND desteğini kontrol et.")
      mapOf("status" to "started", "workspacePath" to path)
    }

    AsyncFunction("getBuildStatus") {
      val dir = workspace()
      val statusFile = File(dir, "build-status.json")
      val logFile = File(dir, "build.log")
      val status = if (statusFile.exists()) {
        try { JSONObject(statusFile.readText()) } catch (_: Exception) { JSONObject().put("status", "unknown") }
      } else JSONObject().put("status", "missing")
      val log = if (logFile.exists()) logFile.readText().takeLast(12000) else ""
      val currentStatus = status.optString("status", "unknown")
      val updatedAt = status.optLong("updatedAt", 0L)
      val activeStatuses = setOf("running", "installing", "prebuild", "building")
      val staleAfterMs = 90_000L
      val isStale = activeStatuses.contains(currentStatus) && (updatedAt <= 0L || System.currentTimeMillis() - updatedAt > staleAfterMs)
      if (isStale) {
        status.put("status", "interrupted")
          .put("message", "Derleme durumu 90 saniyedir yenilenmedi. Eski/takılı durum temizlendi; yeni derleme başlatılabilir.")
          .put("updatedAt", System.currentTimeMillis())
        statusFile.writeText(status.toString())
      }
      mapOf(
        "status" to status.optString("status", "unknown"),
        "startedAt" to status.optLong("startedAt", 0L),
        "updatedAt" to status.optLong("updatedAt", 0L),
        "message" to status.optString("message", ""),
        "log" to log
      )
    }

    AsyncFunction("collectApk") {
      val context = appContext.reactContext ?: throw IllegalStateException("Android bağlamı bulunamadı.")
      val source = File(workspace(), "ATOLYE360-latest.apk")
      if (!source.exists() || source.length() < 1024) throw IllegalStateException("Henüz geçerli APK oluşmadı.")
      val targetDir = File(context.filesDir, "atolye360/apk")
      if (!targetDir.exists() && !targetDir.mkdirs()) throw IllegalStateException("APK için uygulama klasörü oluşturulamadı.")
      val target = File(targetDir, "ATOLYE360-latest.apk")
      FileInputStream(source).use { input -> FileOutputStream(target).use { output -> input.copyTo(output) } }
      Uri.fromFile(target).toString()
    }
  }
}
