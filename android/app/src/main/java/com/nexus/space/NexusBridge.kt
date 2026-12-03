package com.nexus.space

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.LauncherApps
import android.content.pm.PackageManager
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Process
import android.os.StatFs
import android.os.UserHandle
import android.os.UserManager
import android.util.Base64
import android.webkit.JavascriptInterface
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

/** Bridge JS <-> Android nyata. Setiap kegagalan = JSON error jujur. */
class NexusBridge(private val activity: FragmentActivity) {
    private val ctx: Context get() = activity.applicationContext
    private var nativeInitResult: String = ""

    init {
        try {
            rikka.shizuku.Shizuku.addRequestPermissionResultListener { _, grantResult ->
                val granted = grantResult == PackageManager.PERMISSION_GRANTED
                (activity as? MainActivity)?.evaluateJs(
                    "window.onNexusShizukuPermission && window.onNexusShizukuPermission($granted)"
                )
            }
        } catch (e: Throwable) { /* Shizuku tidak tersedia; status gate tetap jujur */ }
        nativeInitResult = try {
            if (!NexusNative.loaded) errJson(NexusNative.loadError ?: "native lib gagal dimuat")
            else {
                val dbFile = File(ctx.filesDir, "nexus.db")
                NexusNative.nativeInit(dbFile.absolutePath)
            }
        } catch (e: Throwable) {
            errJson("nativeInit gagal: ${e.message}")
        }
    }

    private fun errJson(msg: String): String =
        JSONObject().put("ok", false).put("error", msg).toString()

    private fun okJson(data: Any): String =
        JSONObject().put("ok", true).put("data", data).toString()

    private fun nativeOrError(block: () -> String): String =
        if (!NexusNative.loaded) errJson(NexusNative.loadError ?: "native lib tidak termuat")
        else try { block() } catch (e: Throwable) { errJson("panggilan native gagal: ${e.message}") }

    @JavascriptInterface
    fun getDiagnostics(): String {
        return try {
            val um = ctx.getSystemService(Context.USER_SERVICE) as UserManager
            val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val launcherApps = ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
            // API publik tidak bisa memastikan profil lain adalah managed profile;
            // isManagedProfile() hanya berlaku untuk user saat ini. Profil non-main
            // dilaporkan sebagai profil dengan kandidat managed, bukan kepastian.
            val profiles = JSONArray()
            for (p in launcherApps.profiles) {
                val isMain = p == Process.myUserHandle()
                val isManaged: Boolean = isMain && try { um.isManagedProfile() } catch (e: Throwable) { false }
                val quiet = try { um.isQuietModeEnabled(p) } catch (e: Throwable) { false }
                // Klasifikasi jujur dari API publik: profil saat ini bisa dipastikan
                // Main (atau managed bila Nexus berjalan di dalamnya). Profil lain
                // hanya bisa disebut kandidat managed/private/clone — API publik
                // tidak memberi jenis pastinya untuk profil lain.
                val classification = when {
                    isMain && isManaged -> "MANAGED_CURRENT"
                    isMain -> "MAIN"
                    else -> "KANDIDAT_MANAGED_PRIVATE_CLONE"
                }
                val classificationLabel = when (classification) {
                    "MAIN" -> "Profil utama (Main)"
                    "MANAGED_CURRENT" -> "Managed profile (Nexus berjalan di profil ini)"
                    else -> "Profil tambahan — kandidat Work/Private/Clone (jenis pasti tidak bisa dipastikan API publik)"
                }
                profiles.put(JSONObject()
                    .put("user_id", p.hashCode())
                    .put("is_managed_profile", isManaged)
                    .put("is_profile", !isMain)
                    .put("managed_candidate", !isMain)
                    .put("classification", classification)
                    .put("classification_label", classificationLabel)
                    .put("classification_certain", isMain)
                    .put("is_quiet_mode", quiet)
                    .put("is_main", isMain))
            }
            val provisioningAllowed = try {
                dpm.isProvisioningAllowed(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE)
            } catch (e: Throwable) { false }
            val isProfileOwner = try { dpm.isProfileOwnerApp(ctx.packageName) } catch (e: Throwable) { false }
            val bm = BiometricManager.from(ctx)
            val bioCode = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
            val data = JSONObject()
                .put("profiles", profiles)
                .put("my_user_id", Process.myUserHandle().hashCode())
                .put("provisioning_managed_profile_allowed", provisioningAllowed)
                .put("is_profile_owner", isProfileOwner)
                .put("has_managed_users_feature", ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_MANAGED_USERS))
                .put("sdk_int", Build.VERSION.SDK_INT)
                .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
                .put("native_loaded", NexusNative.loaded)
                .put("native_load_error", NexusNative.loadError ?: JSONObject.NULL)
                .put("native_init", try { JSONObject(nativeInitResult) } catch (e: Throwable) { nativeInitResult })
                .put("biometric", JSONObject()
                    .put("can_authenticate_code", bioCode)
                    .put("available", bioCode == BiometricManager.BIOMETRIC_SUCCESS))
                .put("shizuku", shizukuStatusJson())
            okJson(data)
        } catch (e: Throwable) {
            errJson("diagnostik gagal: ${e.message}")
        }
    }

    @JavascriptInterface
    fun seedDefaults(): String {
        // Kandidat Work Profile = profil non-main pertama dari LauncherApps.
        // API publik tidak bisa membedakan managed vs clone/private secara pasti;
        // pemetaan ini kandidat dan harus diverifikasi user di diagnostik.
        val launcherApps = ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
        var managedId = -1L
        for (p in launcherApps.profiles) {
            if (p != Process.myUserHandle()) { managedId = p.hashCode().toLong(); break }
        }
        return nativeOrError {
            NexusNative.nativeSeedDefaults(Process.myUserHandle().hashCode().toLong(), managedId)
        }
    }

    @JavascriptInterface
    fun scanApps(): String {
        return try {
            val pm = ctx.packageManager
            val apps = pm.getInstalledApplications(PackageManager.GET_META_DATA)
            val out = JSONArray()
            val forRust = JSONArray()
            for (ai in apps) {
                val pkgInfo = try { pm.getPackageInfo(ai.packageName, 0) } catch (e: Throwable) { null }
                val versionCode = if (pkgInfo == null) 0L else if (Build.VERSION.SDK_INT >= 28) pkgInfo.longVersionCode else @Suppress("DEPRECATION") pkgInfo.versionCode.toLong()
                val obj = JSONObject()
                    .put("package_name", ai.packageName)
                    .put("app_name", pm.getApplicationLabel(ai).toString())
                    .put("version_name", pkgInfo?.versionName ?: "")
                    .put("version_code", versionCode)
                    .put("is_system", (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0)
                iconBase64(pm, ai)?.let { obj.put("icon_base64", it) }
                out.put(obj)
                forRust.put(JSONObject(obj.toString()).apply { remove("icon_base64"); put("updated_at", 0) })
            }
            if (NexusNative.loaded) {
                try { NexusNative.nativeUpsertApps(forRust.toString()) } catch (e: Throwable) { /* scan tetap dikembalikan; cache gagal dicatat di diagnostik */ }
            }
            okJson(out)
        } catch (e: Throwable) {
            errJson("scan aplikasi gagal: ${e.message}")
        }
    }

    private fun iconBase64(pm: PackageManager, ai: ApplicationInfo): String? {
        return try {
            val d: Drawable = pm.getApplicationIcon(ai)
            val bmp: Bitmap = if (d is BitmapDrawable && d.bitmap != null) {
                Bitmap.createScaledBitmap(d.bitmap, 48, 48, true)
            } else {
                val b = Bitmap.createBitmap(48, 48, Bitmap.Config.ARGB_8888)
                val c = Canvas(b); d.setBounds(0, 0, 48, 48); d.draw(c); b
            }
            val baos = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 90, baos)
            Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        } catch (e: Throwable) { null }
    }

    @JavascriptInterface
    fun launchApp(pkg: String, userId: Int): String {
        return try {
            val launcherApps = ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
            val target: UserHandle = launcherApps.profiles.firstOrNull { it.hashCode() == userId }
                ?: return errJson("profil user $userId tidak ditemukan di LauncherApps")
            val activities = launcherApps.getActivityList(pkg, target)
            if (activities.isEmpty()) return errJson("aplikasi $pkg tidak punya launcher activity di profil $userId (mungkin belum terpasang/aktif di profil itu)")
            launcherApps.startMainActivity(activities[0].componentName, target, null, null)
            okJson(JSONObject().put("launched", pkg).put("user_id", userId))
        } catch (e: Throwable) {
            errJson("launch gagal: ${e.message}")
        }
    }

    @JavascriptInterface
    fun provisionWorkProfile(): String {
        return try {
            val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            if (!dpm.isProvisioningAllowed(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE)) {
                return errJson("provisioning Work Profile tidak diizinkan di perangkat ini (mungkin sudah ada work profile, device owner aktif, atau fitur tidak didukung)")
            }
            val admin = ComponentName(ctx, NexusAdminReceiver::class.java)
            val intent = Intent(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE).apply {
                putExtra(DevicePolicyManager.EXTRA_PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME, admin)
                putExtra(DevicePolicyManager.EXTRA_PROVISIONING_SKIP_ENCRYPTION, false)
            }
            activity.startActivity(intent)
            okJson(JSONObject().put("provisioning_started", true))
        } catch (e: Throwable) {
            errJson("provisioning gagal dimulai: ${e.message}")
        }
    }

    @JavascriptInterface
    fun getStorage(): String {
        return try {
            val stat = StatFs(ctx.filesDir.absolutePath)
            val total = stat.totalBytes
            val free = stat.availableBytes
            var appBytes = 0L
            try {
                val ssm = ctx.getSystemService(Context.STORAGE_STATS_SERVICE) as android.app.usage.StorageStatsManager
                val stats = ssm.queryStatsForUid(android.os.storage.StorageManager.UUID_DEFAULT, Process.myUid())
                appBytes = stats.appBytes + stats.dataBytes
            } catch (e: Throwable) { appBytes = -1L }
            if (NexusNative.loaded) {
                try { NexusNative.nativeRecordStorage(Process.myUserHandle().hashCode().toLong(), total, if (appBytes < 0) 0 else appBytes, 0) } catch (e: Throwable) { /* pencatatan gagal tidak menggagalkan pembacaan */ }
            }
            okJson(JSONObject()
                .put("total_bytes", total).put("free_bytes", free)
                .put("nexus_app_bytes", appBytes)
                .put("note", "total/free dari StatFs; app bytes Nexus dari StorageStatsManager bila diizinkan (-1 = tidak bisa dibaca)"))
        } catch (e: Throwable) {
            errJson("storage gagal dibaca: ${e.message}")
        }
    }

    @JavascriptInterface
    fun authenticateBiometric(): String {
        return try {
            val bm = BiometricManager.from(ctx)
            val code = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
            if (code != BiometricManager.BIOMETRIC_SUCCESS) {
                return errJson("biometric tidak tersedia (kode $code)")
            }
            activity.runOnUiThread {
                val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(ctx),
                    object : BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                            (activity as? MainActivity)?.evaluateJs("window.onNexusBiometricResult && window.onNexusBiometricResult(true, 'ok')")
                        }
                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                            (activity as? MainActivity)?.evaluateJs("window.onNexusBiometricResult && window.onNexusBiometricResult(false, ${JSONObject.quote(errString.toString())})")
                        }
                        override fun onAuthenticationFailed() {
                            (activity as? MainActivity)?.evaluateJs("window.onNexusBiometricResult && window.onNexusBiometricResult(false, 'tidak dikenali')")
                        }
                    })
                val info = BiometricPrompt.PromptInfo.Builder()
                    .setTitle("NEXUS SPACE")
                    .setSubtitle("Verifikasi biometric")
                    .setNegativeButtonText("Batal")
                    .build()
                prompt.authenticate(info)
            }
            okJson(JSONObject().put("prompt_started", true))
        } catch (e: Throwable) {
            errJson("biometric gagal: ${e.message}")
        }
    }

    // ---- Shizuku: gate status + UserService untuk install-existing ----
    // State: NOT_INSTALLED / NOT_RUNNING / NO_PERMISSION / READY.
    // Install hanya jalan saat READY, lewat UserService resmi Shizuku dengan
    // argv tetap (pm install-existing) — bukan string shell bebas dari UI.
    private fun shizukuState(): String {
        val running = try { rikka.shizuku.Shizuku.pingBinder() } catch (e: Throwable) { false }
        if (running) {
            val granted = try {
                !rikka.shizuku.Shizuku.isPreV11() &&
                    rikka.shizuku.Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
            } catch (e: Throwable) { false }
            return if (granted) "READY" else "NO_PERMISSION"
        }
        val installed = try { ctx.packageManager.getPackageInfo("moe.shizuku.privileged.api", 0); true } catch (e: Throwable) { false }
        return if (installed) "NOT_RUNNING" else "NOT_INSTALLED"
    }

    private fun shizukuStatusJson(): JSONObject {
        val pkg = "moe.shizuku.privileged.api"
        val pm = ctx.packageManager
        val info = try { pm.getPackageInfo(pkg, 0) } catch (e: Throwable) { null }
        val launchable = try { pm.getLaunchIntentForPackage(pkg) != null } catch (e: Throwable) { false }
        val state = shizukuState()
        return JSONObject()
            .put("installed", info != null)
            .put("package_name", pkg)
            .put("version_name", info?.versionName ?: JSONObject.NULL)
            .put("launchable", launchable)
            .put("state", state)
            .put("ready", state == "READY")
            .put("note", "Install-existing via Shizuku hanya aktif saat state READY (Shizuku berjalan + izin diberikan user).")
    }

    @JavascriptInterface
    fun requestShizukuPermission(): String {
        return try {
            when (shizukuState()) {
                "READY" -> okJson(JSONObject().put("state", "READY"))
                "NO_PERMISSION" -> {
                    rikka.shizuku.Shizuku.requestPermission(4711)
                    okJson(JSONObject().put("requested", true)
                        .put("note", "Dialog izin Shizuku diminta; hasil datang lewat callback"))
                }
                "NOT_RUNNING" -> errJson("Shizuku terpasang tapi belum berjalan — aktifkan Shizuku dulu (mis. lewat Wireless debugging di aplikasi Shizuku)")
                else -> errJson("Shizuku tidak terpasang di perangkat ini")
            }
        } catch (e: Throwable) {
            errJson("minta izin Shizuku gagal: ${e.message}")
        }
    }

    @JavascriptInterface
    fun installExistingViaShizuku(pkg: String, userId: Int): String {
        return try {
            if (!pkg.matches(Regex("[A-Za-z0-9._]+"))) return errJson("nama package tidak valid")
            val state = shizukuState()
            if (state != "READY") return errJson("Shizuku belum siap (state: $state). Install-existing hanya jalan saat READY.")
            val launcherApps = ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
            if (launcherApps.profiles.none { it.hashCode() == userId }) {
                return errJson("profil user $userId tidak ditemukan di LauncherApps")
            }
            Thread {
                val result = runShizukuInstallExisting(pkg, userId)
                (activity as? MainActivity)?.evaluateJs(
                    "window.onNexusShizukuInstallResult && window.onNexusShizukuInstallResult(${result.first}, ${JSONObject.quote(result.second)})"
                )
            }.start()
            okJson(JSONObject().put("started", true)
                .put("note", "install-existing dimulai lewat UserService Shizuku; hasil akhir datang lewat callback"))
        } catch (e: Throwable) {
            errJson("install-existing gagal dimulai: ${e.message}")
        }
    }

    private fun runShizukuInstallExisting(pkg: String, userId: Int): Pair<Boolean, String> {
        val latch = java.util.concurrent.CountDownLatch(1)
        var service: IShizukuShellService? = null
        var bindError: String? = null
        val connection = object : android.content.ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, binder: android.os.IBinder?) {
                service = IShizukuShellService.Stub.asInterface(binder)
                latch.countDown()
            }
            override fun onServiceDisconnected(name: ComponentName?) {
                service = null
            }
        }
        return try {
            val args = rikka.shizuku.Shizuku.UserServiceArgs(
                ComponentName(ctx, ShizukuShellService::class.java)
            ).daemon(false).processNameSuffix("nexus_shizuku").debuggable(false).version(1)
            rikka.shizuku.Shizuku.bindUserService(args, connection)
            if (!latch.await(10, java.util.concurrent.TimeUnit.SECONDS)) {
                return false to "UserService Shizuku tidak terhubung dalam 10 detik"
            }
            val svc = service ?: return false to (bindError ?: "UserService Shizuku kosong")
            val raw = svc.exec(arrayOf("pm", "install-existing", "--user", userId.toString(), pkg))
            try { rikka.shizuku.Shizuku.unbindUserService(args, connection, true) } catch (e: Throwable) { /* abaikan */ }
            val exit = raw.substringBefore("\n").toIntOrNull() ?: -1
            val out = raw.substringAfter("\n", "").trim()
            if (exit == 0 && out.contains("installed", ignoreCase = true)) {
                true to "install-existing berhasil: $out"
            } else {
                false to "pm install-existing exit=$exit: ${out.ifEmpty { "tanpa output" }}"
            }
        } catch (e: Throwable) {
            false to "install-existing gagal: ${e.message}"
        }
    }

    @JavascriptInterface
    fun getShizukuStatus(): String = try { okJson(shizukuStatusJson()) } catch (e: Throwable) {
        errJson("status Shizuku gagal dibaca: ${e.message}")
    }

    @JavascriptInterface
    fun openShizuku(): String {
        return try {
            val intent = ctx.packageManager.getLaunchIntentForPackage("moe.shizuku.privileged.api")
                ?: return errJson("Shizuku tidak terpasang atau tidak punya launcher activity di perangkat ini")
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ctx.startActivity(intent)
            okJson(JSONObject().put("opened", true))
        } catch (e: Throwable) {
            errJson("membuka Shizuku gagal: ${e.message}")
        }
    }

    // ---- Shortcut home screen (pin shortcut ke profil tujuan) ----
    @JavascriptInterface
    fun requestPinShortcut(pkg: String, userId: Int, label: String): String {
        return try {
            val launcherApps = ctx.getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
            val target: UserHandle = launcherApps.profiles.firstOrNull { it.hashCode() == userId }
                ?: return errJson("profil user $userId tidak ditemukan di LauncherApps")
            val activities = launcherApps.getActivityList(pkg, target)
            if (activities.isEmpty()) return errJson("aplikasi $pkg tidak punya launcher activity di profil $userId (mungkin belum terpasang/aktif di profil itu)")
            val sm = ctx.getSystemService(Context.SHORTCUT_SERVICE) as ShortcutManager
            if (!sm.isRequestPinShortcutSupported) {
                return errJson("launcher perangkat ini tidak mendukung pin shortcut")
            }
            val cleanLabel = label.trim().ifEmpty { pkg }
            val intent = Intent(ctx, ShortcutLaunchActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                putExtra(ShortcutLaunchActivity.EXTRA_PACKAGE, pkg)
                putExtra(ShortcutLaunchActivity.EXTRA_USER_ID, userId)
                putExtra(ShortcutLaunchActivity.EXTRA_LABEL, cleanLabel)
            }
            val icon = shortcutIcon(pkg)
            val info = ShortcutInfo.Builder(ctx, "nexus-$userId-$pkg")
                .setShortLabel(cleanLabel)
                .setLongLabel("$cleanLabel (profil $userId)")
                .setIcon(icon)
                .setIntent(intent)
                .build()
            val accepted = sm.requestPinShortcut(info, null)
            if (!accepted) return errJson("launcher menolak permintaan pin shortcut")
            okJson(JSONObject().put("requested", true).put("package_name", pkg).put("user_id", userId)
                .put("note", "Permintaan dikirim ke launcher; shortcut muncul bila launcher menyetujui/menampilkannya"))
        } catch (e: Throwable) {
            errJson("pin shortcut gagal: ${e.message}")
        }
    }

    private fun shortcutIcon(pkg: String): Icon {
        return try {
            val pm = ctx.packageManager
            val ai = pm.getApplicationInfo(pkg, 0)
            val d: Drawable = pm.getApplicationIcon(ai)
            val bmp: Bitmap = if (d is BitmapDrawable && d.bitmap != null) {
                Bitmap.createScaledBitmap(d.bitmap, 192, 192, true)
            } else {
                val b = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888)
                val c = Canvas(b); d.setBounds(0, 0, 192, 192); d.draw(c); b
            }
            Icon.createWithBitmap(bmp)
        } catch (e: Throwable) {
            Icon.createWithResource(ctx, R.drawable.ic_nexus_logo)
        }
    }

    // ---- Passthrough Rust (JSON apa adanya dari Rust) ----
    @JavascriptInterface fun listSpaces(search: String, sort: String): String = nativeOrError { NexusNative.nativeListSpaces(search, sort) }
    @JavascriptInterface fun createSpace(json: String): String = nativeOrError { NexusNative.nativeCreateSpace(json) }
    @JavascriptInterface fun updateSpace(json: String): String = nativeOrError { NexusNative.nativeUpdateSpace(json) }
    @JavascriptInterface fun deleteSpace(id: String): String = nativeOrError { NexusNative.nativeDeleteSpace(id) }
    @JavascriptInterface fun pinSpace(id: String, pinned: Boolean): String = nativeOrError { NexusNative.nativePinSpace(id, pinned) }
    @JavascriptInterface fun touchSpace(id: String): String = nativeOrError { NexusNative.nativeTouchSpace(id) }
    @JavascriptInterface fun listInstances(): String = nativeOrError { NexusNative.nativeListInstances() }
    @JavascriptInterface fun createInstance(json: String): String = nativeOrError { NexusNative.nativeCreateInstance(json) }
    @JavascriptInterface fun deleteInstance(id: String): String = nativeOrError { NexusNative.nativeDeleteInstance(id) }
    @JavascriptInterface fun listActivity(filter: String): String = nativeOrError { NexusNative.nativeListActivity(filter) }
    @JavascriptInterface fun setPin(pin: String): String = nativeOrError { NexusNative.nativeSetPin(pin) }
    @JavascriptInterface fun verifyPin(pin: String): String = nativeOrError { NexusNative.nativeVerifyPin(pin) }
    @JavascriptInterface fun securityStatus(): String = nativeOrError { NexusNative.nativeSecurityStatus() }
    @JavascriptInterface fun setSecurityOptions(autoLock: Int, biometric: Boolean): String = nativeOrError { NexusNative.nativeSetSecurityOptions(autoLock.toLong(), biometric) }
    @JavascriptInterface fun exportBackup(): String = nativeOrError { NexusNative.nativeExportBackup() }
    @JavascriptInterface fun importBackup(json: String): String = nativeOrError { NexusNative.nativeImportBackup(json) }
    @JavascriptInterface fun setPreference(key: String, value: String): String = nativeOrError { NexusNative.nativeSetPreference(key, value) }
    @JavascriptInterface fun getPreference(key: String): String = nativeOrError { NexusNative.nativeGetPreference(key) }
}
