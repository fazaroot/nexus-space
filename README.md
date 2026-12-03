# NEXUS SPACE

Multi Space Android yang jujur: isolasi nyata lewat profil Android, bukan cloning palsu.

## Arsitektur

- **Rust core `nexus-core`** (`rust/nexus-core`): SQLite (rusqlite bundled) dengan migrasi, foreign key, transaksi. Tabel: `spaces`, `space_settings`, `installed_apps`, `app_instances`, `storage_records`, `activity_logs`, `security_settings`, `backup_records`, `application_preferences`. CRUD space logis, pemetaan ke profil Android nyata (MAIN/MANAGED/PRIVATE/CLONE/UNKNOWN + `user_id`), instance unik per `(package, user_id)`, activity log, PIN hash bersalt (tidak pernah plaintext), backup **konfigurasi Nexus** tervalidasi checksum.
- **JNI**: Kotlin memanggil Rust lewat `NexusNative` (`libnexus_core.so`, dibangun cargo-ndk untuk arm64-v8a + armeabi-v7a).
- **Kotlin Android** (`android/`, `com.nexus.space`, minSdk 26, targetSdk 34): WebView host + `NexusBridge` (JSON) — diagnostik profil (`LauncherApps`, `UserManager`, `DevicePolicyManager.isProvisioningAllowed`, profile owner, quiet mode), scan aplikasi (`PackageManager`), launch lintas profil (`LauncherApps`), provisioning Work Profile, storage (`StatFs`/`StorageStatsManager`), biometric (`BiometricPrompt`). Kegagalan selalu dikembalikan sebagai error JSON, bukan sukses palsu.
- **React + TypeScript + Vite** (`frontend/`): UI NEXUS NEON GLASS, ikon Lucide. Semua data dari bridge; tanpa bridge (preview browser) UI menampilkan status "bridge Android tidak tersedia" dan tidak menampilkan data dummy.

## Batas jujur (penting)

- Android publik umumnya menyediakan **maks 2 profil nyata** untuk isolasi: profil utama + satu Managed Work Profile. Jadi umumnya maks 2 instance per aplikasi.
- Personal/Gaming/Custom adalah **space logis** yang dipetakan ke profil nyata; space yang berbagi profil **berbagi data dan sesi login** dengan profil itu. UI melabeli ini ("berbagi profil — sesi sama").
- Work Space tanpa Work Profile berstatus **"belum diprovisioning"** dan instance tidak bisa dibuat untuknya.
- Clone Profile / Private Space / Dual Apps OEM hanya **dideteksi** bila sistem menyediakannya; Nexus tidak bisa membuatnya lewat API publik.
- Tidak ada repackaging APK, ganti package, re-sign, virtual container, atau bypass signature/DRM/Play Integrity.
- Backup hanya **konfigurasi Nexus** (spaces, pemetaan, metadata instance, preferensi) — bukan data aplikasi lain, karena data itu tidak bisa diakses Nexus.
- Menghapus space/instance di Nexus hanya menghapus metadata Nexus; profil Android dan aplikasi tidak di-uninstall.

## Build via GitHub Actions

Workflow `.github/workflows/android.yml` (push `main` / manual): JDK 17 Temurin, Android SDK 34 + NDK 26, Node LTS, Rust stable + cargo-ndk, `cargo test`, build frontend, salin ke assets, build native lib, `assembleDebug`, upload artifact `Nexus-Space-debug-apk`.

CI hijau hanya bukti build. Isolasi belum terbukti sampai tes perangkat.

## Build lokal (opsional)

Butuh JDK 17, Android SDK 34 + NDK, Node, Rust + cargo-ndk:

```bash
cd rust/nexus-core && cargo test
cd ../../frontend && npm install && npm run build
cp -r dist/. ../android/app/src/main/assets/www/
cd ../rust/nexus-core && cargo ndk -t arm64-v8a -t armeabi-v7a -o ../../android/app/src/main/jniLibs build --release
cd ../../android && ./gradlew assembleDebug
```

## Tes di POCO M6

1. Pasang APK debug, buka Dashboard — cek diagnostik: profil terdeteksi, `provisioning_managed_profile_allowed`, `native_loaded` harus true.
2. Tekan "Buat space bawaan", lalu "Provision Work Profile" dan selesaikan layar sistem.
3. Scan aplikasi, buat instance aplikasi uji di Main dan di Work.
4. Login akun berbeda di kedua instance aplikasi uji yang sama; pastikan data/sesi tidak bocor antar profil.
5. Uji PIN + biometric, export/import backup konfigurasi, dan launch lintas profil.

Status yang belum terbukti sebelum langkah di atas lulus di perangkat: provisioning di HyperOS, login ganda nyata, biometric, dan perilaku background.
