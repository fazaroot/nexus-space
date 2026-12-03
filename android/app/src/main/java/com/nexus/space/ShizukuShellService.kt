package com.nexus.space

/**
 * UserService Shizuku: berjalan di proses shell Shizuku (uid shell) setelah
 * user memberi izin Shizuku ke Nexus. Hanya menjalankan argv tetap yang
 * dibangun NexusBridge (tanpa string shell bebas dari UI).
 */
class ShizukuShellService : IShizukuShellService.Stub() {
    override fun exec(argv: Array<String>?): String {
        if (argv.isNullOrEmpty()) return "-1\nargv kosong"
        return try {
            val process = ProcessBuilder(*argv).redirectErrorStream(true).start()
            val output = process.inputStream.bufferedReader().use { it.readText() }
            val exit = process.waitFor()
            "$exit\n$output"
        } catch (e: Throwable) {
            "-1\n${e.message}"
        }
    }

    override fun destroy() {
        System.exit(0)
    }
}
