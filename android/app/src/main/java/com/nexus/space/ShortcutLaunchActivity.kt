package com.nexus.space

import android.app.Activity
import android.content.Context
import android.content.pm.LauncherApps
import android.os.Bundle
import android.os.UserHandle
import android.widget.Toast

/** Target intent pin shortcut: meluncurkan aplikasi di profil tujuan lalu selesai. */
class ShortcutLaunchActivity : Activity() {
    companion object {
        const val EXTRA_PACKAGE = "nexus_package"
        const val EXTRA_USER_ID = "nexus_user_id"
        const val EXTRA_LABEL = "nexus_label"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pkg = intent.getStringExtra(EXTRA_PACKAGE)
        val userId = intent.getIntExtra(EXTRA_USER_ID, Int.MIN_VALUE)
        val label = intent.getStringExtra(EXTRA_LABEL) ?: pkg ?: "aplikasi"
        if (pkg.isNullOrEmpty() || userId == Int.MIN_VALUE) {
            Toast.makeText(this, "Shortcut Nexus tidak valid", Toast.LENGTH_LONG).show()
            finish()
            return
        }
        try {
            val launcherApps = getSystemService(Context.LAUNCHER_APPS_SERVICE) as LauncherApps
            val target: UserHandle? = launcherApps.profiles.firstOrNull { it.hashCode() == userId }
            if (target == null) {
                Toast.makeText(this, "Profil $userId untuk $label tidak ditemukan", Toast.LENGTH_LONG).show()
                finish()
                return
            }
            val activities = launcherApps.getActivityList(pkg, target)
            if (activities.isEmpty()) {
                Toast.makeText(this, "$label tidak tersedia di profil $userId", Toast.LENGTH_LONG).show()
                finish()
                return
            }
            launcherApps.startMainActivity(activities[0].componentName, target, null, null)
        } catch (e: Throwable) {
            Toast.makeText(this, "Gagal membuka $label: ${e.message}", Toast.LENGTH_LONG).show()
        }
        finish()
    }
}
