//! JNI bridge: Kotlin `com.nexus.space.NexusNative` -> Rust core.
//! Semua fungsi mengembalikan JSON string: {"ok":true,"data":...} atau
//! {"ok":false,"error":"..."} supaya kegagalan tidak pernah jadi sukses palsu.

use crate::db::NexusDb;
use crate::models::{InstalledApp, NewSpace, ProfileKind, Space};
use jni::objects::{JClass, JString};
use jni::sys::jstring;
use jni::JNIEnv;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

static DB: OnceLock<Mutex<Option<NexusDb>>> = OnceLock::new();

fn slot() -> &'static Mutex<Option<NexusDb>> {
    DB.get_or_init(|| Mutex::new(None))
}

fn ok(data: serde_json::Value) -> String {
    serde_json::json!({ "ok": true, "data": data }).to_string()
}
fn err(msg: &str) -> String {
    serde_json::json!({ "ok": false, "error": msg }).to_string()
}

fn with_db<F>(f: F) -> String
where
    F: FnOnce(&mut NexusDb) -> Result<serde_json::Value, String>,
{
    let mut guard = match slot().lock() {
        Ok(g) => g,
        Err(_) => return err("lock DB gagal"),
    };
    match guard.as_mut() {
        Some(db) => match f(db) {
            Ok(v) => ok(v),
            Err(e) => err(&e),
        },
        None => err("DB Rust belum diinisialisasi (nativeInit belum berhasil)"),
    }
}

fn to_jstring(env: &mut JNIEnv, s: String) -> jstring {
    match env.new_string(s) {
        Ok(js) => js.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

fn get_string(env: &mut JNIEnv, s: &JString) -> Result<String, String> {
    env.get_string(s).map(|v| v.into()).map_err(|e| e.to_string())
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeInit(
    mut env: JNIEnv, _class: JClass, path: JString,
) -> jstring {
    let result = (|| -> Result<serde_json::Value, String> {
        let p = get_string(&mut env, &path)?;
        let db = NexusDb::open(Path::new(&p))?;
        let integrity = db.integrity_check()?;
        let mut guard = slot().lock().map_err(|_| "lock DB gagal".to_string())?;
        *guard = Some(db);
        Ok(serde_json::json!({ "initialized": true, "integrity": integrity, "path": p }))
    })();
    to_jstring(&mut env, match result { Ok(v) => ok(v), Err(e) => err(&e) })
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeSeedDefaults(
    mut env: JNIEnv, _class: JClass, main_user_id: i64, managed_user_id: i64,
) -> jstring {
    let managed = if managed_user_id < 0 { None } else { Some(managed_user_id) };
    let s = with_db(|db| {
        let spaces = db.seed_default_spaces(main_user_id, managed)?;
        serde_json::to_value(spaces).map_err(|e| e.to_string())
    });
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeListSpaces(
    mut env: JNIEnv, _class: JClass, search: JString, sort: JString,
) -> jstring {
    let search = get_string(&mut env, &search).unwrap_or_default();
    let sort = get_string(&mut env, &sort).unwrap_or_else(|_| "pin".into());
    let s = with_db(|db| serde_json::to_value(db.list_spaces(&search, &sort)?).map_err(|e| e.to_string()));
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeCreateSpace(
    mut env: JNIEnv, _class: JClass, json: JString,
) -> jstring {
    let s = match get_string(&mut env, &json) {
        Ok(j) => with_db(|db| {
            let input: NewSpace = serde_json::from_str(&j).map_err(|e| e.to_string())?;
            serde_json::to_value(db.create_space(&input)?).map_err(|e| e.to_string())
        }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeUpdateSpace(
    mut env: JNIEnv, _class: JClass, json: JString,
) -> jstring {
    let s = match get_string(&mut env, &json) {
        Ok(j) => with_db(|db| {
            let space: Space = serde_json::from_str(&j).map_err(|e| e.to_string())?;
            db.update_space(&space)?;
            Ok(serde_json::json!({ "updated": space.id }))
        }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeDeleteSpace(
    mut env: JNIEnv, _class: JClass, id: JString,
) -> jstring {
    let s = match get_string(&mut env, &id) {
        Ok(id) => with_db(|db| { db.delete_space(&id)?; Ok(serde_json::json!({ "deleted": id })) }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativePinSpace(
    mut env: JNIEnv, _class: JClass, id: JString, pinned: bool,
) -> jstring {
    let s = match get_string(&mut env, &id) {
        Ok(id) => with_db(|db| { db.pin_space(&id, pinned)?; Ok(serde_json::json!({ "pinned": pinned })) }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeTouchSpace(
    mut env: JNIEnv, _class: JClass, id: JString,
) -> jstring {
    let s = match get_string(&mut env, &id) {
        Ok(id) => with_db(|db| { db.touch_space(&id)?; Ok(serde_json::json!({ "touched": id })) }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeUpsertApps(
    mut env: JNIEnv, _class: JClass, json: JString,
) -> jstring {
    let s = match get_string(&mut env, &json) {
        Ok(j) => with_db(|db| {
            let apps: Vec<InstalledApp> = serde_json::from_str(&j).map_err(|e| e.to_string())?;
            for a in &apps { db.upsert_installed_app(a)?; }
            Ok(serde_json::json!({ "upserted": apps.len() }))
        }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeListInstances(
    mut env: JNIEnv, _class: JClass,
) -> jstring {
    let s = with_db(|db| serde_json::to_value(db.list_instances()?).map_err(|e| e.to_string()));
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeCreateInstance(
    mut env: JNIEnv, _class: JClass, json: JString,
) -> jstring {
    let s = match get_string(&mut env, &json) {
        Ok(j) => with_db(|db| {
            let v: serde_json::Value = serde_json::from_str(&j).map_err(|e| e.to_string())?;
            let pkg = v["package_name"].as_str().ok_or("package_name wajib")?;
            let space_id = v["space_id"].as_str();
            let uid = v["profile_user_id"].as_i64().ok_or("profile_user_id wajib")?;
            let kind = ProfileKind::parse(v["profile_kind"].as_str().unwrap_or("UNKNOWN"))?;
            let name = v["display_name"].as_str().unwrap_or(pkg);
            serde_json::to_value(db.create_instance(pkg, space_id, uid, kind, name)?)
                .map_err(|e| e.to_string())
        }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeDeleteInstance(
    mut env: JNIEnv, _class: JClass, id: JString,
) -> jstring {
    let s = match get_string(&mut env, &id) {
        Ok(id) => with_db(|db| { db.delete_instance(&id)?; Ok(serde_json::json!({ "deleted": id })) }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeListActivity(
    mut env: JNIEnv, _class: JClass, filter: JString,
) -> jstring {
    let filter = get_string(&mut env, &filter).unwrap_or_default();
    let s = with_db(|db| serde_json::to_value(db.list_activity(&filter, 200)?).map_err(|e| e.to_string()));
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeSetPin(
    mut env: JNIEnv, _class: JClass, pin: JString,
) -> jstring {
    let s = match get_string(&mut env, &pin) {
        Ok(pin) => with_db(|db| { db.set_pin(&pin)?; Ok(serde_json::json!({ "pin_set": true })) }),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeVerifyPin(
    mut env: JNIEnv, _class: JClass, pin: JString,
) -> jstring {
    let s = match get_string(&mut env, &pin) {
        Ok(pin) => with_db(|db| Ok(serde_json::json!({ "verified": db.verify_pin(&pin)? }))),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeSecurityStatus(
    mut env: JNIEnv, _class: JClass,
) -> jstring {
    let s = with_db(|db| db.security_status());
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeSetSecurityOptions(
    mut env: JNIEnv, _class: JClass, auto_lock_seconds: i64, biometric: bool,
) -> jstring {
    let s = with_db(|db| {
        db.set_security_options(auto_lock_seconds, biometric)?;
        db.security_status()
    });
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeRecordStorage(
    mut env: JNIEnv, _class: JClass, profile_user_id: i64, total: i64, app: i64, cache: i64,
) -> jstring {
    let uid = if profile_user_id < 0 { None } else { Some(profile_user_id) };
    let s = with_db(|db| {
        db.record_storage(None, uid, total, app, cache)?;
        serde_json::to_value(db.latest_storage()?).map_err(|e| e.to_string())
    });
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeExportBackup(
    mut env: JNIEnv, _class: JClass,
) -> jstring {
    let s = with_db(|db| Ok(serde_json::json!({ "backup_json": db.export_backup()? })));
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeImportBackup(
    mut env: JNIEnv, _class: JClass, json: JString,
) -> jstring {
    let s = match get_string(&mut env, &json) {
        Ok(j) => with_db(|db| Ok(serde_json::json!({ "message": db.import_backup(&j)? }))),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeSetPreference(
    mut env: JNIEnv, _class: JClass, key: JString, value: JString,
) -> jstring {
    let s = match (get_string(&mut env, &key), get_string(&mut env, &value)) {
        (Ok(k), Ok(v)) => with_db(|db| { db.set_preference(&k, &v)?; Ok(serde_json::json!({ "saved": k })) }),
        (Err(e), _) | (_, Err(e)) => err(&e),
    };
    to_jstring(&mut env, s)
}

#[no_mangle]
pub extern "system" fn Java_com_nexus_space_NexusNative_nativeGetPreference(
    mut env: JNIEnv, _class: JClass, key: JString,
) -> jstring {
    let s = match get_string(&mut env, &key) {
        Ok(k) => with_db(|db| Ok(serde_json::json!({ "value": db.get_preference(&k)? }))),
        Err(e) => err(&e),
    };
    to_jstring(&mut env, s)
}
