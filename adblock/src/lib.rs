//! Taurifier's bundled adblock engine.
//!
//! Wraps Brave's `adblock-rust`: the official EasyList + EasyPrivacy
//! snapshots are compiled into every generated app (see
//! `lists/NOTICE.md` for attribution/licence), and HELIX supplemental
//! rule files (shared easylist + per-site rules, stamped by the
//! builder at app-generation time) layer on top. Enabling `--adguard`
//! at generation time turns this engine on for that app; users never
//! need to ship their own lists for proper coverage — the bundled
//! base already carries the major ad/tracker/popunder networks,
//! including adult-site networks via the HELIX supplement.
//!
//! Platform delivery (see the crate README): WebKit platforms use
//! content-blocker JSON converted from the same rule set; Windows
//! uses WebView2 request interception. Navigation checks via
//! [`AdblockEngine::should_block`] work everywhere immediately.

use adblock::lists::{FilterSet, ParseOptions, RuleTypes};
use adblock::request::Request;
use adblock::Engine;

#[cfg(feature = "bundled-lists")]
pub const EASYLIST: &str = include_str!("../lists/easylist.txt");
#[cfg(feature = "bundled-lists")]
pub const EASYPRIVACY: &str = include_str!("../lists/easyprivacy.txt");
/// HELIX org supplement (adult ad/popunder networks the official
/// lists miss), vendored in-repo — see lists/helix-supplement.txt.
pub const HELIX_SUPPLEMENT: &str = include_str!("../lists/helix-supplement.txt");

/// A compiled adblock engine: bundled base lists + supplemental rules.
pub struct AdblockEngine {
    inner: Engine,
}

impl AdblockEngine {
    /// Compile an engine from the bundled base lists plus any
    /// supplemental rule texts (HELIX shared/per-site easylist files,
    /// raw user `--adguard` files — content, not paths).
    /// Assemble the FilterSet shared by [`Self::compile`] and
    /// [`content_blocking_json`]: bundled base lists first, then the
    /// HELIX supplement, then caller-provided supplemental texts
    /// (later rules win on conflicts via standard adblock semantics).
    fn filter_set(supplemental: &[&str], debug: bool, rule_types: Option<RuleTypes>) -> FilterSet {
        let mut set = FilterSet::new(debug);
        let opts = || ParseOptions {
            rule_types: rule_types.unwrap_or_default(),
            ..Default::default()
        };
        #[cfg(feature = "bundled-lists")]
        {
            set.add_filter_list(EASYLIST.to_string(), opts());
            set.add_filter_list(EASYPRIVACY.to_string(), opts());
        }
        set.add_filter_list(HELIX_SUPPLEMENT.to_string(), opts());
        for rules in supplemental {
            set.add_filter_list((*rules).to_string(), opts());
        }
        set
    }

    pub fn compile(supplemental: &[&str]) -> Self {
        Self {
            inner: Engine::new_with_filter_set(Self::filter_set(supplemental, false, None)),
        }
    }

    /// Restore an engine from [`Self::serialize`] bytes (fast path for
    /// repeat launches; the caller caches alongside a hash of the
    /// rule sources so stale lists are never reused).
    pub fn from_serialized(bytes: &[u8]) -> Option<Self> {
        let mut engine = Engine::default();
        engine.deserialize(bytes).ok()?;
        Some(Self { inner: engine })
    }

    /// Serialize for disk caching (see [`Self::from_serialized`]).
    pub fn serialize(&self) -> Vec<u8> {
        self.inner.serialize()
    }

    /// Should a request be blocked? `source_url` is the initiating
    /// page (empty for top-level navigations typed/pasted directly).
    /// `is_document` marks main-frame documents vs subresources.
    pub fn should_block(&self, url: &str, source_url: &str, is_document: bool) -> bool {
        let request_type = if is_document { "document" } else { "other" };
        match Request::new(url, source_url, request_type, "GET") {
            Ok(req) => {
                let result = self.inner.check_network_request(&req);
                // Blocked when a filter matched and no exception
                // applies (important filters override exceptions);
                // redirects substitute a local resource = blocked.
                result.redirect.is_some()
                    || (result.filter.is_some()
                        && (result.exception.is_none() || result.important))
            }
            Err(_) => false,
        }
    }
}

/// Convert the bundled+supplemental rule set to WebKit
/// content-blocker JSON (macOS `WKContentRuleListStore`, Linux
/// `WebKitUserContentFilterStore`). Network rules only — generic
/// cosmetic rules are deliberately excluded (see crate README).
/// Err(()) when conversion fails (caller should fall back to
/// navigation checks / fail open).
pub fn content_blocking_json(supplemental: &[&str]) -> Result<String, ()> {
    let set = AdblockEngine::filter_set(supplemental, true, Some(RuleTypes::NetworkOnly));
    let (rules, _converted) = set.into_content_blocking()?;
    serde_json::to_string(&rules).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_lists_block_known_ad_network() {
        let engine = AdblockEngine::compile(&[]);
        assert!(engine.should_block(
            "https://www.exoclick.com/banner.js",
            "https://example.com/",
            false,
        ));
    }

    #[test]
    fn supplemental_rules_are_layered() {
        let engine = AdblockEngine::compile(&["||ournextwavegames.com^"]);
        assert!(engine.should_block(
            "https://ournextwavegames.com/pop",
            "https://example.com/",
            true,
        ));
        assert!(!engine.should_block("https://example.com/g/123/", "", true));
    }

    #[test]
    fn serialize_roundtrip_preserves_decisions() {
        let engine = AdblockEngine::compile(&["||example-ad.test^"]);
        let bytes = engine.serialize();
        let restored = AdblockEngine::from_serialized(&bytes).expect("deserialize");
        assert!(restored.should_block(
            "https://example-ad.test/x.js",
            "https://example.com/",
            false,
        ));
    }
}
