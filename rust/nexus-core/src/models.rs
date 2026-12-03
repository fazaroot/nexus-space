use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum ProfileKind {
    Main,
    Managed,
    Private,
    Clone,
    Unknown,
}

impl ProfileKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProfileKind::Main => "MAIN",
            ProfileKind::Managed => "MANAGED",
            ProfileKind::Private => "PRIVATE",
            ProfileKind::Clone => "CLONE",
            ProfileKind::Unknown => "UNKNOWN",
        }
    }
    pub fn parse(s: &str) -> Result<Self, String> {
        match s.to_ascii_uppercase().as_str() {
            "MAIN" => Ok(ProfileKind::Main),
            "MANAGED" | "WORK" => Ok(ProfileKind::Managed),
            "PRIVATE" => Ok(ProfileKind::Private),
            "CLONE" => Ok(ProfileKind::Clone),
            "UNKNOWN" => Ok(ProfileKind::Unknown),
            other => Err(format!("profile_kind tidak dikenal: {other}")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Space {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub accent_color: String,
    pub description: String,
    pub profile_kind: ProfileKind,
    /// user_id profil Android nyata; None = belum diprovisioning / belum dipetakan.
    pub profile_user_id: Option<i64>,
    pub is_pinned: bool,
    pub sort_order: i64,
    pub created_at: i64,
    pub last_active_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSpace {
    pub name: String,
    #[serde(default = "default_icon")]
    pub icon: String,
    #[serde(default = "default_color")]
    pub accent_color: String,
    #[serde(default)]
    pub description: String,
    pub profile_kind: ProfileKind,
    #[serde(default)]
    pub profile_user_id: Option<i64>,
}

fn default_icon() -> String { "layers".to_string() }
fn default_color() -> String { "#168BFF".to_string() }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstalledApp {
    pub package_name: String,
    pub app_name: String,
    pub version_name: String,
    pub version_code: i64,
    pub is_system: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppInstance {
    pub id: String,
    pub package_name: String,
    pub space_id: Option<String>,
    pub profile_user_id: i64,
    pub profile_kind: ProfileKind,
    pub display_name: String,
    pub status: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActivityLog {
    pub id: i64,
    pub event_type: String,
    pub message: String,
    pub space_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageRecord {
    pub id: i64,
    pub space_id: Option<String>,
    pub profile_user_id: Option<i64>,
    pub total_bytes: i64,
    pub app_bytes: i64,
    pub cache_bytes: i64,
    pub recorded_at: i64,
}

/// Backup KONFIGURASI Nexus saja. Bukan data aplikasi lain.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupPayload {
    pub spaces: Vec<Space>,
    pub instances: Vec<AppInstance>,
    pub preferences: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupArchive {
    pub format: String,
    pub schema_version: i64,
    pub exported_at: i64,
    pub checksum_sha256: String,
    pub payload: BackupPayload,
}
