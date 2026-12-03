use crate::models::*;
use rand::RngCore;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const SCHEMA_VERSION: i64 = 1;
const PIN_ITERATIONS: u32 = 60_000;

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn new_id(prefix: &str) -> String {
    let mut b = [0u8; 8];
    rand::thread_rng().fill_bytes(&mut b);
    format!("{prefix}-{}-{}", now(), hex(&b))
}

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

fn sha256_hex(data: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(data);
    hex(&h.finalize())
}

fn pin_hash(salt_hex: &str, pin: &str, iterations: u32) -> String {
    let mut cur = format!("{salt_hex}:{pin}");
    for _ in 0..iterations.max(1) {
        cur = sha256_hex(cur.as_bytes());
    }
    cur
}

pub struct NexusDb {
    conn: Connection,
}

impl NexusDb {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        Self::from_conn(conn)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self, String> {
        conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;")
            .map_err(|e| e.to_string())?;
        let mut db = NexusDb { conn };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&mut self) -> Result<(), String> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);",
        ).map_err(|e| e.to_string())?;
        let applied: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(version),0) FROM schema_migrations", [], |r| r.get(0),
        ).map_err(|e| e.to_string())?;
        if applied < 1 {
            let tx = self.conn.transaction().map_err(|e| e.to_string())?;
            tx.execute_batch(
                r#"
                CREATE TABLE spaces(
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL,
                    accent_color TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
                    profile_kind TEXT NOT NULL, profile_user_id INTEGER,
                    is_pinned INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL, last_active_at INTEGER);
                CREATE TABLE space_settings(
                    space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
                    lock_enabled INTEGER NOT NULL DEFAULT 0,
                    auto_lock_seconds INTEGER NOT NULL DEFAULT 300);
                CREATE TABLE installed_apps(
                    package_name TEXT PRIMARY KEY, app_name TEXT NOT NULL,
                    version_name TEXT NOT NULL DEFAULT '', version_code INTEGER NOT NULL DEFAULT 0,
                    is_system INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
                CREATE TABLE app_instances(
                    id TEXT PRIMARY KEY, package_name TEXT NOT NULL,
                    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
                    profile_user_id INTEGER NOT NULL, profile_kind TEXT NOT NULL,
                    display_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready',
                    created_at INTEGER NOT NULL,
                    UNIQUE(package_name, profile_user_id));
                CREATE TABLE storage_records(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
                    profile_user_id INTEGER, total_bytes INTEGER NOT NULL,
                    app_bytes INTEGER NOT NULL DEFAULT 0, cache_bytes INTEGER NOT NULL DEFAULT 0,
                    recorded_at INTEGER NOT NULL);
                CREATE TABLE activity_logs(
                    id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT NOT NULL,
                    message TEXT NOT NULL,
                    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
                    created_at INTEGER NOT NULL);
                CREATE TABLE security_settings(
                    id INTEGER PRIMARY KEY CHECK(id=1), pin_salt TEXT, pin_hash TEXT,
                    pin_iterations INTEGER NOT NULL DEFAULT 60000,
                    auto_lock_seconds INTEGER NOT NULL DEFAULT 300,
                    biometric_enabled INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE backup_records(
                    id TEXT PRIMARY KEY, file_name TEXT NOT NULL, created_at INTEGER NOT NULL,
                    checksum TEXT NOT NULL, record_count INTEGER NOT NULL DEFAULT 0);
                CREATE TABLE application_preferences(key TEXT PRIMARY KEY, value TEXT NOT NULL);
                INSERT INTO security_settings(id) VALUES(1);
                "#,
            ).map_err(|e| e.to_string())?;
            tx.execute("INSERT INTO schema_migrations(version, applied_at) VALUES(1, ?1)", params![now()])
                .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn integrity_check(&self) -> Result<String, String> {
        self.conn.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())
    }

    // ---- Spaces ----
    pub fn create_space(&mut self, input: &NewSpace) -> Result<Space, String> {
        let name = input.name.trim();
        if name.is_empty() { return Err("nama space tidak boleh kosong".into()); }
        let space = Space {
            id: new_id("space"), name: name.to_string(), icon: input.icon.clone(),
            accent_color: input.accent_color.clone(), description: input.description.clone(),
            profile_kind: input.profile_kind, profile_user_id: input.profile_user_id,
            is_pinned: false, sort_order: 0, created_at: now(), last_active_at: None,
        };
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        let max_order: i64 = tx.query_row("SELECT COALESCE(MAX(sort_order),-1) FROM spaces", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO spaces(id,name,icon,accent_color,description,profile_kind,profile_user_id,is_pinned,sort_order,created_at,last_active_at) VALUES(?1,?2,?3,?4,?5,?6,?7,0,?8,?9,NULL)",
            params![space.id, space.name, space.icon, space.accent_color, space.description,
                    space.profile_kind.as_str(), space.profile_user_id, max_order + 1, space.created_at],
        ).map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO space_settings(space_id) VALUES(?1)", params![space.id])
            .map_err(|e| e.to_string())?;
        tx.execute("INSERT INTO activity_logs(event_type,message,space_id,created_at) VALUES('space_created',?1,?2,?3)",
            params![format!("Space '{}' dibuat", space.name), space.id, now()]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        self.get_space(&space.id)?.ok_or_else(|| "space baru tidak ditemukan".to_string())
    }

    pub fn get_space(&self, id: &str) -> Result<Option<Space>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT id,name,icon,accent_color,description,profile_kind,profile_user_id,is_pinned,sort_order,created_at,last_active_at FROM spaces WHERE id=?1")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query(params![id]).map_err(|e| e.to_string())?;
        match rows.next().map_err(|e| e.to_string())? {
            Some(r) => Ok(Some(row_to_space(r)?)),
            None => Ok(None),
        }
    }

    pub fn list_spaces(&self, search: &str, sort: &str) -> Result<Vec<Space>, String> {
        let order = match sort {
            "name" => "name COLLATE NOCASE ASC",
            "recent" => "COALESCE(last_active_at, created_at) DESC",
            _ => "is_pinned DESC, sort_order ASC, name COLLATE NOCASE ASC",
        };
        let sql = format!(
            "SELECT id,name,icon,accent_color,description,profile_kind,profile_user_id,is_pinned,sort_order,created_at,last_active_at FROM spaces WHERE name LIKE ?1 OR description LIKE ?1 ORDER BY {order}");
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let pat = format!("%{}%", search.trim());
        let rows = stmt.query_map(params![pat], |r| {
            Ok(Space {
                id: r.get(0)?, name: r.get(1)?, icon: r.get(2)?, accent_color: r.get(3)?,
                description: r.get(4)?,
                profile_kind: ProfileKind::parse(&r.get::<_, String>(5)?).unwrap_or(ProfileKind::Unknown),
                profile_user_id: r.get(6)?, is_pinned: r.get::<_, i64>(7)? != 0,
                sort_order: r.get(8)?, created_at: r.get(9)?, last_active_at: r.get(10)?,
            })
        }).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn update_space(&mut self, space: &Space) -> Result<(), String> {
        if space.name.trim().is_empty() { return Err("nama space tidak boleh kosong".into()); }
        let n = self.conn.execute(
            "UPDATE spaces SET name=?2,icon=?3,accent_color=?4,description=?5,profile_kind=?6,profile_user_id=?7,is_pinned=?8,sort_order=?9 WHERE id=?1",
            params![space.id, space.name.trim(), space.icon, space.accent_color, space.description,
                    space.profile_kind.as_str(), space.profile_user_id, space.is_pinned as i64, space.sort_order],
        ).map_err(|e| e.to_string())?;
        if n == 0 { return Err("space tidak ditemukan".into()); }
        self.log_activity("space_updated", &format!("Space '{}' diperbarui", space.name), Some(&space.id))
    }

    pub fn delete_space(&mut self, id: &str) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        let n = tx.execute("DELETE FROM spaces WHERE id=?1", params![id]).map_err(|e| e.to_string())?;
        if n == 0 { return Err("space tidak ditemukan".into()); }
        tx.execute("INSERT INTO activity_logs(event_type,message,space_id,created_at) VALUES('space_deleted',?1,NULL,?2)",
            params![format!("Space {id} dihapus (metadata Nexus saja; profil Android tidak dihapus)"), now()])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn pin_space(&mut self, id: &str, pinned: bool) -> Result<(), String> {
        let n = self.conn.execute("UPDATE spaces SET is_pinned=?2 WHERE id=?1",
            params![id, pinned as i64]).map_err(|e| e.to_string())?;
        if n == 0 { return Err("space tidak ditemukan".into()); }
        Ok(())
    }

    pub fn touch_space(&mut self, id: &str) -> Result<(), String> {
        let n = self.conn.execute("UPDATE spaces SET last_active_at=?2 WHERE id=?1",
            params![id, now()]).map_err(|e| e.to_string())?;
        if n == 0 { return Err("space tidak ditemukan".into()); }
        Ok(())
    }

    pub fn seed_default_spaces(&mut self, main_user_id: i64, managed_user_id: Option<i64>) -> Result<Vec<Space>, String> {
        if !self.list_spaces("", "pin")?.is_empty() {
            return self.list_spaces("", "pin");
        }
        let defaults = [
            ("Main Space", "home", "#168BFF", "Profil utama Android", ProfileKind::Main, Some(main_user_id)),
            ("Work Space", "briefcase", "#36B6FF", "Managed Work Profile", ProfileKind::Managed, managed_user_id),
            ("Personal Space", "user", "#65D5FF", "Ruang logis — berbagi profil pemetaannya", ProfileKind::Main, Some(main_user_id)),
            ("Gaming Space", "gamepad-2", "#35D39A", "Ruang logis — berbagi profil pemetaannya", ProfileKind::Main, Some(main_user_id)),
            ("Custom Space", "layers", "#FFBE55", "Ruang logis kustom", ProfileKind::Main, Some(main_user_id)),
        ];
        for (name, icon, color, desc, kind, uid) in defaults {
            self.create_space(&NewSpace {
                name: name.into(), icon: icon.into(), accent_color: color.into(),
                description: desc.into(), profile_kind: kind, profile_user_id: uid,
            })?;
        }
        self.list_spaces("", "pin")
    }

    // ---- Installed apps ----
    pub fn upsert_installed_app(&mut self, app: &InstalledApp) -> Result<(), String> {
        self.conn.execute(
            "INSERT INTO installed_apps(package_name,app_name,version_name,version_code,is_system,updated_at) VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(package_name) DO UPDATE SET app_name=?2,version_name=?3,version_code=?4,is_system=?5,updated_at=?6",
            params![app.package_name, app.app_name, app.version_name, app.version_code, app.is_system as i64, now()],
        ).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_installed_apps(&self, search: &str) -> Result<Vec<InstalledApp>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT package_name,app_name,version_name,version_code,is_system,updated_at FROM installed_apps WHERE app_name LIKE ?1 OR package_name LIKE ?1 ORDER BY app_name COLLATE NOCASE")
            .map_err(|e| e.to_string())?;
        let pat = format!("%{}%", search.trim());
        let rows = stmt.query_map(params![pat], |r| Ok(InstalledApp {
            package_name: r.get(0)?, app_name: r.get(1)?, version_name: r.get(2)?,
            version_code: r.get(3)?, is_system: r.get::<_, i64>(4)? != 0, updated_at: r.get(5)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    // ---- Instances: unik per (package, user_id profil nyata) ----
    pub fn create_instance(&mut self, package_name: &str, space_id: Option<&str>,
        profile_user_id: i64, profile_kind: ProfileKind, display_name: &str) -> Result<AppInstance, String> {
        if package_name.trim().is_empty() { return Err("package_name kosong".into()); }
        if let Some(sid) = space_id {
            let space = self.get_space(sid)?.ok_or("space tidak ditemukan")?;
            match space.profile_user_id {
                Some(uid) if uid == profile_user_id => {}
                Some(_) => return Err("profil space tidak cocok dengan profile_user_id instance".into()),
                None => return Err("space belum dipetakan ke profil Android nyata (belum diprovisioning)".into()),
            }
        }
        let inst = AppInstance {
            id: new_id("inst"), package_name: package_name.to_string(),
            space_id: space_id.map(|s| s.to_string()), profile_user_id, profile_kind,
            display_name: if display_name.trim().is_empty() { package_name.to_string() } else { display_name.trim().to_string() },
            status: "ready".into(), created_at: now(),
        };
        self.conn.execute(
            "INSERT INTO app_instances(id,package_name,space_id,profile_user_id,profile_kind,display_name,status,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![inst.id, inst.package_name, inst.space_id, inst.profile_user_id,
                    inst.profile_kind.as_str(), inst.display_name, inst.status, inst.created_at],
        ).map_err(|e| {
            if e.to_string().contains("UNIQUE") {
                format!("instance {} untuk profil {} sudah ada", inst.package_name, inst.profile_user_id)
            } else { e.to_string() }
        })?;
        self.log_activity("instance_created",
            &format!("Instance {} dibuat untuk profil {}", inst.package_name, inst.profile_user_id), space_id)?;
        Ok(inst)
    }

    pub fn list_instances(&self) -> Result<Vec<AppInstance>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT id,package_name,space_id,profile_user_id,profile_kind,display_name,status,created_at FROM app_instances ORDER BY created_at DESC")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(AppInstance {
            id: r.get(0)?, package_name: r.get(1)?, space_id: r.get(2)?,
            profile_user_id: r.get(3)?,
            profile_kind: ProfileKind::parse(&r.get::<_, String>(4)?).unwrap_or(ProfileKind::Unknown),
            display_name: r.get(5)?, status: r.get(6)?, created_at: r.get(7)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn delete_instance(&mut self, id: &str) -> Result<(), String> {
        let n = self.conn.execute("DELETE FROM app_instances WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        if n == 0 { return Err("instance tidak ditemukan".into()); }
        self.log_activity("instance_deleted",
            &format!("Instance {id} dihapus dari metadata Nexus (aplikasi Android tidak di-uninstall)"), None)
    }

    pub fn set_instance_status(&mut self, id: &str, status: &str) -> Result<(), String> {
        let n = self.conn.execute("UPDATE app_instances SET status=?2 WHERE id=?1",
            params![id, status]).map_err(|e| e.to_string())?;
        if n == 0 { return Err("instance tidak ditemukan".into()); }
        Ok(())
    }

    // ---- Storage & activity ----
    pub fn record_storage(&mut self, space_id: Option<&str>, profile_user_id: Option<i64>,
        total: i64, app: i64, cache: i64) -> Result<(), String> {
        self.conn.execute(
            "INSERT INTO storage_records(space_id,profile_user_id,total_bytes,app_bytes,cache_bytes,recorded_at) VALUES(?1,?2,?3,?4,?5,?6)",
            params![space_id, profile_user_id, total, app, cache, now()]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn latest_storage(&self) -> Result<Vec<StorageRecord>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT id,space_id,profile_user_id,total_bytes,app_bytes,cache_bytes,recorded_at FROM storage_records ORDER BY recorded_at DESC LIMIT 50")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], |r| Ok(StorageRecord {
            id: r.get(0)?, space_id: r.get(1)?, profile_user_id: r.get(2)?,
            total_bytes: r.get(3)?, app_bytes: r.get(4)?, cache_bytes: r.get(5)?, recorded_at: r.get(6)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn log_activity(&mut self, event_type: &str, message: &str, space_id: Option<&str>) -> Result<(), String> {
        self.conn.execute(
            "INSERT INTO activity_logs(event_type,message,space_id,created_at) VALUES(?1,?2,?3,?4)",
            params![event_type, message, space_id, now()]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_activity(&self, filter: &str, limit: i64) -> Result<Vec<ActivityLog>, String> {
        let mut stmt = self.conn.prepare(
            "SELECT id,event_type,message,space_id,created_at FROM activity_logs WHERE event_type LIKE ?1 OR message LIKE ?1 ORDER BY id DESC LIMIT ?2")
            .map_err(|e| e.to_string())?;
        let pat = format!("%{}%", filter.trim());
        let rows = stmt.query_map(params![pat, limit.clamp(1, 500)], |r| Ok(ActivityLog {
            id: r.get(0)?, event_type: r.get(1)?, message: r.get(2)?,
            space_id: r.get(3)?, created_at: r.get(4)?,
        })).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    // ---- PIN: hash bersalt, tidak pernah plaintext ----
    pub fn set_pin(&mut self, pin: &str) -> Result<(), String> {
        if pin.len() < 4 || pin.len() > 32 { return Err("PIN harus 4-32 karakter".into()); }
        let mut salt = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut salt);
        let salt_hex = hex(&salt);
        let hash = pin_hash(&salt_hex, pin, PIN_ITERATIONS);
        self.conn.execute(
            "UPDATE security_settings SET pin_salt=?1,pin_hash=?2,pin_iterations=?3 WHERE id=1",
            params![salt_hex, hash, PIN_ITERATIONS as i64]).map_err(|e| e.to_string())?;
        self.log_activity("pin_set", "PIN Nexus diperbarui (hash bersalt)", None)
    }

    pub fn verify_pin(&mut self, pin: &str) -> Result<bool, String> {
        let (salt, hash, iters): (Option<String>, Option<String>, i64) = self.conn.query_row(
            "SELECT pin_salt,pin_hash,pin_iterations FROM security_settings WHERE id=1", [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(|e| e.to_string())?;
        let (salt, hash) = match (salt, hash) {
            (Some(s), Some(h)) => (s, h),
            _ => return Err("PIN belum diatur".into()),
        };
        let ok = pin_hash(&salt, pin, iters as u32) == hash;
        self.log_activity(if ok { "pin_ok" } else { "pin_fail" },
            if ok { "Verifikasi PIN berhasil" } else { "Verifikasi PIN gagal" }, None)?;
        Ok(ok)
    }

    pub fn has_pin(&self) -> Result<bool, String> {
        let h: Option<String> = self.conn.query_row(
            "SELECT pin_hash FROM security_settings WHERE id=1", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        Ok(h.is_some())
    }

    pub fn clear_pin(&mut self) -> Result<(), String> {
        self.conn.execute("UPDATE security_settings SET pin_salt=NULL,pin_hash=NULL WHERE id=1", [])
            .map_err(|e| e.to_string())?;
        self.log_activity("pin_cleared", "PIN Nexus dihapus", None)
    }

    pub fn set_security_options(&mut self, auto_lock_seconds: i64, biometric_enabled: bool) -> Result<(), String> {
        self.conn.execute(
            "UPDATE security_settings SET auto_lock_seconds=?1,biometric_enabled=?2 WHERE id=1",
            params![auto_lock_seconds.clamp(0, 86400), biometric_enabled as i64])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn security_status(&self) -> Result<serde_json::Value, String> {
        let (auto_lock, bio): (i64, i64) = self.conn.query_row(
            "SELECT auto_lock_seconds,biometric_enabled FROM security_settings WHERE id=1", [],
            |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
        Ok(serde_json::json!({
            "has_pin": self.has_pin()?,
            "auto_lock_seconds": auto_lock,
            "biometric_enabled": bio != 0,
        }))
    }

    // ---- Preferences ----
    pub fn set_preference(&mut self, key: &str, value: &str) -> Result<(), String> {
        self.conn.execute(
            "INSERT INTO application_preferences(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=?2",
            params![key, value]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_preference(&self, key: &str) -> Result<Option<String>, String> {
        let mut stmt = self.conn.prepare("SELECT value FROM application_preferences WHERE key=?1")
            .map_err(|e| e.to_string())?;
        let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
        match rows.next().map_err(|e| e.to_string())? {
            Some(r) => Ok(Some(r.get(0).map_err(|e| e.to_string())?)),
            None => Ok(None),
        }
    }

    // ---- Backup konfigurasi Nexus (bukan data aplikasi lain) ----
    pub fn export_backup(&mut self) -> Result<String, String> {
        let prefs: Vec<(String, String)> = {
            let mut stmt = self.conn.prepare("SELECT key,value FROM application_preferences ORDER BY key")
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        let payload = BackupPayload {
            spaces: self.list_spaces("", "pin")?,
            instances: self.list_instances()?,
            preferences: prefs,
        };
        let payload_json = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
        let archive = BackupArchive {
            format: "nexus-space-config-backup".into(),
            schema_version: SCHEMA_VERSION,
            exported_at: now(),
            checksum_sha256: sha256_hex(payload_json.as_bytes()),
            payload,
        };
        let count = archive.payload.spaces.len() + archive.payload.instances.len();
        self.conn.execute(
            "INSERT INTO backup_records(id,file_name,created_at,checksum,record_count) VALUES(?1,?2,?3,?4,?5)",
            params![new_id("backup"), "nexus-config-backup.json", archive.exported_at,
                    archive.checksum_sha256, count as i64]).map_err(|e| e.to_string())?;
        self.log_activity("backup_exported",
            &format!("Backup konfigurasi Nexus diekspor ({count} record; bukan data aplikasi lain)"), None)?;
        serde_json::to_string_pretty(&archive).map_err(|e| e.to_string())
    }

    pub fn import_backup(&mut self, json: &str) -> Result<String, String> {
        let archive: BackupArchive = serde_json::from_str(json)
            .map_err(|e| format!("backup tidak valid (JSON): {e}"))?;
        if archive.format != "nexus-space-config-backup" {
            return Err("format backup bukan nexus-space-config-backup".into());
        }
        if archive.schema_version != SCHEMA_VERSION {
            return Err(format!("schema_version backup {} tidak cocok dengan {}", archive.schema_version, SCHEMA_VERSION));
        }
        let payload_json = serde_json::to_string(&archive.payload).map_err(|e| e.to_string())?;
        if sha256_hex(payload_json.as_bytes()) != archive.checksum_sha256 {
            return Err("checksum backup tidak cocok — file rusak atau diubah".into());
        }
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM app_instances", []).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM spaces", []).map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM application_preferences", []).map_err(|e| e.to_string())?;
        for s in &archive.payload.spaces {
            tx.execute(
                "INSERT INTO spaces(id,name,icon,accent_color,description,profile_kind,profile_user_id,is_pinned,sort_order,created_at,last_active_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)",
                params![s.id, s.name, s.icon, s.accent_color, s.description, s.profile_kind.as_str(),
                        s.profile_user_id, s.is_pinned as i64, s.sort_order, s.created_at, s.last_active_at],
            ).map_err(|e| e.to_string())?;
            tx.execute("INSERT INTO space_settings(space_id) VALUES(?1)", params![s.id])
                .map_err(|e| e.to_string())?;
        }
        for i in &archive.payload.instances {
            tx.execute(
                "INSERT INTO app_instances(id,package_name,space_id,profile_user_id,profile_kind,display_name,status,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![i.id, i.package_name, i.space_id, i.profile_user_id, i.profile_kind.as_str(),
                        i.display_name, i.status, i.created_at],
            ).map_err(|e| e.to_string())?;
        }
        for (k, v) in &archive.payload.preferences {
            tx.execute("INSERT INTO application_preferences(key,value) VALUES(?1,?2)",
                params![k, v]).map_err(|e| e.to_string())?;
        }
        tx.execute("INSERT INTO activity_logs(event_type,message,space_id,created_at) VALUES('backup_imported',?1,NULL,?2)",
            params!["Backup konfigurasi Nexus diimpor (metadata saja)", now()]).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(format!("backup konfigurasi diimpor: {} space, {} instance",
            archive.payload.spaces.len(), archive.payload.instances.len()))
    }
}

fn row_to_space(r: &rusqlite::Row) -> Result<Space, String> {
    Ok(Space {
        id: r.get(0).map_err(|e| e.to_string())?,
        name: r.get(1).map_err(|e| e.to_string())?,
        icon: r.get(2).map_err(|e| e.to_string())?,
        accent_color: r.get(3).map_err(|e| e.to_string())?,
        description: r.get(4).map_err(|e| e.to_string())?,
        profile_kind: ProfileKind::parse(&r.get::<_, String>(5).map_err(|e| e.to_string())?)
            .unwrap_or(ProfileKind::Unknown),
        profile_user_id: r.get(6).map_err(|e| e.to_string())?,
        is_pinned: r.get::<_, i64>(7).map_err(|e| e.to_string())? != 0,
        sort_order: r.get(8).map_err(|e| e.to_string())?,
        created_at: r.get(9).map_err(|e| e.to_string())?,
        last_active_at: r.get(10).map_err(|e| e.to_string())?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> NexusDb { NexusDb::open_in_memory().expect("db") }

    #[test]
    fn space_crud_search_pin_sort() {
        let mut d = db();
        let a = d.create_space(&NewSpace { name: "Gaming".into(), icon: "gamepad-2".into(),
            accent_color: "#35D39A".into(), description: "game".into(),
            profile_kind: ProfileKind::Main, profile_user_id: Some(0) }).unwrap();
        d.create_space(&NewSpace { name: "Work".into(), icon: "briefcase".into(),
            accent_color: "#36B6FF".into(), description: "".into(),
            profile_kind: ProfileKind::Managed, profile_user_id: None }).unwrap();
        assert_eq!(d.list_spaces("gam", "pin").unwrap().len(), 1);
        d.pin_space(&a.id, true).unwrap();
        assert_eq!(d.list_spaces("", "pin").unwrap()[0].id, a.id);
        d.touch_space(&a.id).unwrap();
        assert!(d.get_space(&a.id).unwrap().unwrap().last_active_at.is_some());
        d.delete_space(&a.id).unwrap();
        assert_eq!(d.list_spaces("", "pin").unwrap().len(), 1);
    }

    #[test]
    fn instance_unique_per_package_and_profile() {
        let mut d = db();
        let s = d.create_space(&NewSpace { name: "Main".into(), icon: "home".into(),
            accent_color: "#168BFF".into(), description: "".into(),
            profile_kind: ProfileKind::Main, profile_user_id: Some(0) }).unwrap();
        d.create_instance("com.example.app", Some(&s.id), 0, ProfileKind::Main, "App").unwrap();
        let dup = d.create_instance("com.example.app", Some(&s.id), 0, ProfileKind::Main, "App2");
        assert!(dup.is_err());
        // Profil nyata lain boleh instance kedua.
        d.create_instance("com.example.app", None, 10, ProfileKind::Managed, "App Work").unwrap();
        assert_eq!(d.list_instances().unwrap().len(), 2);
    }

    #[test]
    fn instance_rejects_unprovisioned_space() {
        let mut d = db();
        let s = d.create_space(&NewSpace { name: "Work".into(), icon: "briefcase".into(),
            accent_color: "#36B6FF".into(), description: "".into(),
            profile_kind: ProfileKind::Managed, profile_user_id: None }).unwrap();
        assert!(d.create_instance("com.example.app", Some(&s.id), 10, ProfileKind::Managed, "X").is_err());
    }

    #[test]
    fn pin_salted_not_plaintext() {
        let mut d = db();
        d.set_pin("1234").unwrap();
        assert!(d.has_pin().unwrap());
        assert!(d.verify_pin("1234").unwrap());
        assert!(!d.verify_pin("9999").unwrap());
        let stored: String = d.conn.query_row(
            "SELECT pin_hash FROM security_settings WHERE id=1", [], |r| r.get(0)).unwrap();
        assert_ne!(stored, "1234");
        assert_eq!(stored.len(), 64);
    }

    #[test]
    fn backup_roundtrip_and_checksum() {
        let mut d = db();
        d.seed_default_spaces(0, None).unwrap();
        d.set_preference("theme", "neon").unwrap();
        let backup = d.export_backup().unwrap();
        let mut d2 = db();
        let msg = d2.import_backup(&backup).unwrap();
        assert!(msg.contains("5 space"));
        assert_eq!(d2.get_preference("theme").unwrap().as_deref(), Some("neon"));
        let tampered = backup.replace("Main Space", "Hacked Space");
        assert!(d2.import_backup(&tampered).is_err());
    }

    #[test]
    fn foreign_key_and_integrity() {
        let mut d = db();
        assert_eq!(d.integrity_check().unwrap(), "ok");
        let bad = d.create_instance("com.x", Some("space-tidak-ada"), 0, ProfileKind::Main, "X");
        assert!(bad.is_err());
        d.record_storage(None, Some(0), 1000, 100, 10).unwrap();
        assert_eq!(d.latest_storage().unwrap().len(), 1);
        d.log_activity("test_event", "uji activity log", None).unwrap();
        assert!(!d.list_activity("test_event", 10).unwrap().is_empty());
    }
}
