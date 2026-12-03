//! NEXUS SPACE core engine.
//!
//! Batas jujur: crate ini hanya mengelola metadata Nexus (spaces logis,
//! pemetaan ke profil Android nyata, instance metadata, PIN, backup
//! konfigurasi). Isolasi data aplikasi dilakukan Android lewat profil
//! (Main / Managed Work Profile), bukan oleh crate ini.

pub mod db;
pub mod jni_bridge;
pub mod models;

pub use db::NexusDb;
pub use models::*;
