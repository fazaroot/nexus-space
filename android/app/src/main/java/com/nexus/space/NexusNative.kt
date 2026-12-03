package com.nexus.space

/** Deklarasi JNI ke Rust core (libnexus_core.so). Semua fungsi mengembalikan JSON string. */
object NexusNative {
    @Volatile var loadError: String? = null
        private set

    init {
        try {
            System.loadLibrary("nexus_core")
        } catch (e: Throwable) {
            loadError = "gagal memuat libnexus_core: ${e.message}"
        }
    }

    val loaded: Boolean get() = loadError == null

    external fun nativeInit(path: String): String
    external fun nativeSeedDefaults(mainUserId: Long, managedUserId: Long): String
    external fun nativeListSpaces(search: String, sort: String): String
    external fun nativeCreateSpace(json: String): String
    external fun nativeUpdateSpace(json: String): String
    external fun nativeDeleteSpace(id: String): String
    external fun nativePinSpace(id: String, pinned: Boolean): String
    external fun nativeTouchSpace(id: String): String
    external fun nativeUpsertApps(json: String): String
    external fun nativeListInstances(): String
    external fun nativeCreateInstance(json: String): String
    external fun nativeDeleteInstance(id: String): String
    external fun nativeListActivity(filter: String): String
    external fun nativeSetPin(pin: String): String
    external fun nativeVerifyPin(pin: String): String
    external fun nativeSecurityStatus(): String
    external fun nativeSetSecurityOptions(autoLockSeconds: Long, biometric: Boolean): String
    external fun nativeRecordStorage(profileUserId: Long, total: Long, app: Long, cache: Long): String
    external fun nativeExportBackup(): String
    external fun nativeImportBackup(json: String): String
    external fun nativeSetPreference(key: String, value: String): String
    external fun nativeGetPreference(key: String): String
}
