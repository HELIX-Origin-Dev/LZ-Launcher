//! Adblock engine lifecycle for the template runtime.
//!
//! The engine itself lives in the `taurifier-adblock` crate
//! (template-sibling `../adblock`, copied into every generated
//! workspace): bundled EasyList+EasyPrivacy base lists are coded
//! into the crate, and this module layers the app's supplemental
//! rule texts (stamped dynamically by the builder from --adguard
//! files / catalogue profiles) on top. Nothing site-specific is
//! hardcoded here — the target URL and rules come from generated
//! options, so any wrapped site works.
//!
//! Compilation on a background thread (never the UI thread per the
//! background-work rule), cached serialized in the app data dir
//! keyed by a hash of the rule sources. Until ready, navigation
//! falls back to the interim hand-rolled matcher in navigation.rs.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;
use std::sync::OnceLock;

use taurifier_adblock::{AdblockEngine, EASYLIST, EASYPRIVACY, HELIX_SUPPLEMENT};

static ENGINE: OnceLock<AdblockEngine> = OnceLock::new();

fn cache_key(supplemental: &[String]) -> u64 {
    let mut h = DefaultHasher::new();
    EASYLIST.len().hash(&mut h);
    EASYPRIVACY.len().hash(&mut h);
    HELIX_SUPPLEMENT.len().hash(&mut h);
    for s in supplemental {
        s.hash(&mut h);
    }
    h.finish()
}

/// Spawn engine compilation on a background thread. No-op when the
/// OnceLock is already set (single-instance apps init once).
pub fn init_async(data_dir: PathBuf, supplemental: Vec<String>) {
    if ENGINE.get().is_some() {
        return;
    }
    std::thread::Builder::new()
        .name("taurifier-adblock".to_string())
        .spawn(move || {
            let key = cache_key(&supplemental);
            let cache_path = data_dir.join(format!("adblock-engine-{key}.bin"));
            let refs: Vec<&str> = supplemental.iter().map(String::as_str).collect();
            let engine = std::fs::read(&cache_path)
                .ok()
                .and_then(|bytes| AdblockEngine::from_serialized(&bytes))
                .unwrap_or_else(|| {
                    let built = AdblockEngine::compile(&refs);
                    let _ = std::fs::write(&cache_path, built.serialize());
                    built
                });
            let _ = ENGINE.set(engine);
        })
        .ok();
}

/// Engine decision for a navigation, when the engine is ready.
/// `None` = engine disabled or still compiling (caller falls back).
pub fn is_blocked(url: &str, source_url: &str) -> Option<bool> {
    ENGINE
        .get()
        .map(|e| e.should_block(url, source_url, true))
}
