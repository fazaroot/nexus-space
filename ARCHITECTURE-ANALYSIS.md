# NEXUS SPACE — Analisis Arsitektur Android (2026-12-03)

Status: analisis sebelum build. Belum ada APK Nexus Space yang terbukti.
CloneX tidak disentuh: source CloneX tetap apa adanya, tidak di-rebuild, tidak diubah fiturnya.

## Kesimpulan jujur

Android publik tidak menyediakan 5 ruang terisolasi penuh (Main, Work, Personal,
Gaming, Custom) untuk aplikasi pihak ketiga biasa.

Mekanisme resmi yang bisa dipakai aplikasi biasa:

1. **Profil utama (Main user)** — data aplikasi normal di `/data/user/0`.
2. **Managed / Work Profile** — satu profil terkelola per perangkat. Android
   menyatakan hanya satu managed profile pada satu waktu, dan provisioning
   dimulai dengan `ACTION_PROVISION_MANAGED_PROFILE` dengan persetujuan user.
   Aplikasi di profil ini punya data, akun, dan sesi login terpisah dari Main.
3. **Clone Profile / Private Space / Dual Apps OEM** — tipe profil sistem/OEM.
   Clone profile hanya untuk main user dan dikelola sistem; Private Space
   (Android 15) dan Dual Apps Xiaomi/HyperOS dibuat lewat Settings sistem.
   Aplikasi pihak ketiga tidak bisa membuat profil ini secara programatis
   lewat API publik. Nexus hanya boleh **mendeteksi** profil yang sudah ada
   lewat `UserManager` / `LauncherApps.getProfiles()` dan menampilkannya
   dengan status jujur.

Yang ditolak:

- Repackaging APK, ganti package name, re-sign dengan kunci baru.
- Virtual container / hooking ala Parallel Space.
- Bypass signature, DRM, Play Integrity, atau proteksi aplikasi lain.
- Klaim "cloned/isolated" untuk ruang yang sebenarnya berbagi profil Android.

## Pemetaan Space ke isolasi nyata

| Space Nexus | Profil Android nyata | Isolasi |
|---|---|---|
| Main Space | Main user | Penuh (profil utama) |
| Work Space | Managed Work Profile bila sudah diprovisioning | Penuh bila profil ada; bila belum ada statusnya "Belum diprovisioning" |
| Personal Space | Logical space di Main, atau Private Space bila terdeteksi ada | Berbagi data/sesi dengan profil pemetaannya; UI wajib menampilkan label ini |
| Gaming Space | Logical space di Main atau Work pilihan user | Sama seperti di atas |
| Custom Space | Logical space di profil pilihan user | Sama seperti di atas |

Aturan instance: satu instance per package per profil Android nyata.
Jumlah instance maksimum = jumlah profil nyata yang ada, umumnya 2
(Main + Work). Membuat logical space baru tidak membuat sesi login baru.

## Arsitektur terpilih

- **Kotlin Android bridge**: `DevicePolicyManager` (provisioning managed
  profile, profile owner), `LauncherApps` (daftar profil, launch lintas
  profil, ikon badged), `PackageManager` (scan aplikasi, versi, ikon),
  `UserManager` (profil, quiet mode), BiometricPrompt, Storage Access
  Framework, lifecycle. Semua panggilan Android nyata ada di sini.
- **Rust core (`nexus-core`)**: metadata SQLite (spaces, space_settings,
  installed_apps cache, app_instances, storage_records, activity_logs,
  security_settings, backup_records, application_preferences), migrasi,
  foreign key, transaksi, validasi backup konfigurasi, hash PIN,
  activity log. Diakses Kotlin lewat JNI. Tidak menyimpan kredensial
  plaintext; PIN hanya hash bersalt.
- **React + TypeScript + Vite**: UI NEXUS NEON GLASS di WebView Android,
  bicara ke Kotlin lewat bridge `NexusBridge` (JSON). Ikon Lucide SVG.
  Framer Motion untuk transisi. UI tidak boleh menampilkan status palsu:
  setiap status berasal dari bridge (profil nyata, hasil scan, DB Rust).
- **Backup**: hanya backup **konfigurasi Nexus** (spaces, pemetaan,
  preferensi, metadata instance) dalam arsip terenkripsi tervalidasi.
  Bukan backup data aplikasi lain, karena data itu tidak bisa diakses.
- **Storage Manager**: angka dari `StorageStatsManager` / bridge untuk
  profil yang bisa diakses; cache Nexus sendiri bisa dibersihkan setelah
  konfirmasi. Data aplikasi lain tidak dihapus Nexus.
- **Security Center**: PIN (hash di Rust), auto-lock, biometric lewat
  BiometricPrompt Kotlin bila hardware mendukung, security event log di
  SQLite. Klaim biometric aktif hanya bila prompt native benar-benar jalan.

## Compile

Build route: GitHub Actions (JDK 17, Android SDK, Node LTS, Rust +
cargo-ndk untuk arm64-v8a dan armeabi-v7a), `assembleDebug`, artifact APK.
CI hijau hanya bukti build; isolasi hanya terbukti setelah tes di POCO M6:
provisioning Work Profile, login berbeda di Main vs Work untuk aplikasi
uji yang sama, dan memastikan data tidak bocor antar profil.

## Roadmap

- Phase 1: arsitektur, fondasi UI, bridge, diagnostik profil POCO M6.
- Phase 2: space management + SQLite Rust.
- Phase 3: scan aplikasi + detail aplikasi.
- Phase 4: instance Main/Work (provisioning, enable/launch lintas profil).
- Phase 5: Security Center + Storage Manager.
- Phase 6: backup/restore konfigurasi + activity logs.
- Phase 7: polish, tes integrasi, optimasi Android.
