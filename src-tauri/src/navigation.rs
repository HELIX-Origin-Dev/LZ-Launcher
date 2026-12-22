//! URL routing rules shared by navigation and new-window handling:
//! login pages stay in-app, internal URLs stay in-app, everything
//! else opens externally (or is blocked), with the system-browser
//! auth hand-off for Google sign-in when enabled.

use regex::Regex;
use tauri::Url;

use crate::options::Options;

/// Login pages that must stay in-app (ported from the previous
/// template's `isInternalLoginPage` list; keep in sync with docs).
const LOGIN_PAGE_PATTERNS: &[&str] = &[
    r"amazon\.[a-zA-Z\.]*/[a-zA-Z\/]*signin",
    r"facebook\.[a-zA-Z\.]*/login",
    r"github\.[a-zA-Z\.]*/(?:login|session)",
    r"accounts\.google\.[a-zA-Z\.]*",
    r"mail\.google\.[a-zA-Z\.]*\/accounts/SetOSID",
    r"linkedin\.[a-zA-Z\.]*/uas/login",
    r"login\.live\.[a-zA-Z\.]*",
    r"login\.microsoftonline\.[a-zA-Z\.]*",
    r"okta\.[a-zA-Z\.]*",
    r"twitter\.[a-zA-Z\.]*/oauth/authenticate",
    r"appleid\.apple\.com/auth/authorize",
    r"(?:id|auth)\.atlassian\.[a-zA-Z]+",
    r".*\.workspaceair\.com",
    r".*\.securid\.com",
    r"challenges\.cloudflare\.com",
    r"/cdn-cgi/challenge-platform/",
];

/// Extra patterns enabled only by `--cloudflare`: Cloudflare Access
/// and challenge infrastructure stays in-app so genuine native-
/// webview challenge flows can complete (no bypass/solver behavior,
/// cookies are preserved by the webview itself).
const CLOUDFLARE_PATTERNS: &[&str] = &[
    r"cloudflareaccess\.com",
    r"challenges\.cloudflare\.com",
    r"/cdn-cgi/",
    r"turnstile",
];

#[derive(Clone)]
pub struct NavRules {
    login: Regex,
    internal: Option<Regex>,
    target: Url,
    strict: bool,
    pub block_external: bool,
    adblock_rules: Vec<AdblockRule>,
    adblock_exceptions: Vec<AdblockRule>,
}

#[derive(Clone)]
enum AdblockRule {
    /// `||domain` optionally followed by `^` or a path prefix.
    DomainAnchor { domain: String, path_prefix: String },
    /// Plain substring rule (anchors stripped).
    Substring(String),
}

fn parse_adblock_rule(raw: &str) -> Option<(bool, AdblockRule)> {
    // Returns (is_exception, rule). Options after '$' are ignored.
    let (exception, body) = match raw.strip_prefix("@@") {
        Some(rest) => (true, rest),
        None => (false, raw),
    };
    let body = body.split('$').next()?.trim();
    if body.is_empty() || body.starts_with('!') || body.starts_with('#') {
        return None;
    }
    if let Some(rest) = body.strip_prefix("||") {
        let (domain, path) = match rest.find('^') {
            Some(i) => (&rest[..i], &rest[i + 1..]),
            None => (rest, ""),
        };
        let domain = domain.trim_end_matches('/').to_lowercase();
        if domain.is_empty() {
            return None;
        }
        return Some((
            exception,
            AdblockRule::DomainAnchor {
                domain,
                path_prefix: path.to_string(),
            },
        ));
    }
    let needle = body.trim_start_matches('|').trim_end_matches('^').to_string();
    if needle.is_empty() {
        None
    } else {
        Some((exception, AdblockRule::Substring(needle)))
    }
}

fn adblock_rule_matches(rule: &AdblockRule, url: &Url) -> bool {
    match rule {
        AdblockRule::DomainAnchor {
            domain,
            path_prefix,
        } => {
            let host = url.host_str().unwrap_or("").to_lowercase();
            let host_ok = host == *domain || host.ends_with(&format!(".{domain}"));
            host_ok && (path_prefix.is_empty() || url.path().starts_with(path_prefix.as_str()))
        }
        AdblockRule::Substring(needle) => url.as_str().contains(needle.as_str()),
    }
}

fn domainify(url: &Url) -> String {
    match url.host_str() {
        Some(host) => {
            let labels: Vec<&str> = host.split('.').collect();
            if labels.len() <= 2 {
                host.to_string()
            } else {
                labels[labels.len() - 2..].join(".")
            }
        }
        None => String::new(),
    }
}

impl NavRules {
    pub fn from_options(options: &Options, target: &Url) -> Self {
        let mut patterns: Vec<&str> = LOGIN_PAGE_PATTERNS.to_vec();
        if options.cloudflare {
            patterns.extend(CLOUDFLARE_PATTERNS.iter().copied());
        }
        Self {
            login: Regex::new(&patterns.join("|"))
                .unwrap_or_else(|_| Regex::new("$^").unwrap()),
            internal: options
                .internal_urls
                .as_deref()
                .and_then(|pattern| Regex::new(pattern).ok()),
            target: target.clone(),
            strict: options.strict_internal_urls,
            block_external: options.block_external_urls,
            adblock_rules: options
                .adguard_rules
                .as_deref()
                .unwrap_or_default()
                .iter()
                .filter_map(|r| parse_adblock_rule(r))
                .filter(|(exception, _)| !*exception)
                .map(|(_, rule)| rule)
                .collect(),
            adblock_exceptions: options
                .adguard_rules
                .as_deref()
                .unwrap_or_default()
                .iter()
                .filter_map(|r| parse_adblock_rule(r))
                .filter(|(exception, _)| *exception)
                .map(|(_, rule)| rule)
                .collect(),
        }
    }

    pub fn is_internal(&self, url: &Url) -> bool {
        let text = url.as_str();
        if text.split('#').next() == Some("about:blank") {
            return true;
        }
        if self.login.is_match(text) {
            return true;
        }
        if let Some(regex) = &self.internal {
            if regex.is_match(text) {
                return true;
            }
        }
        if self.strict {
            return url == &self.target;
        }
        domainify(url) == domainify(&self.target)
    }

    /// Where should a navigation/popup to `url` go?
    pub fn route(&self, url: &Url) -> Route {
        if self.is_internal(url) {
            return Route::InApp;
        }
        // Proper adblock engine (taurifier-adblock crate) when
        // --adguard enabled it and compilation finished: bundled
        // EasyList+EasyPrivacy+HELIX base + supplemental rules,
        // full $-option/regex/exception semantics. Falls through
        // to the interim hand-rolled matcher below until ready.
        if let Some(true) = crate::adblock::is_blocked(url.as_str(), self.target.as_str()) {
            return Route::Blocked;
        }
        // AdGuard network rules apply to external main-frame
        // navigations (subresources cannot be intercepted by the
        // webview; cosmetic rules handle in-page hiding). Exceptions
        // (@@) always win over block rules.
        let excepted = self
            .adblock_exceptions
            .iter()
            .any(|r| adblock_rule_matches(r, url));
        if !excepted
            && self
                .adblock_rules
                .iter()
                .any(|r| adblock_rule_matches(r, url))
        {
            return Route::Blocked;
        }
        if self.block_external {
            Route::Blocked
        } else {
            Route::External
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    InApp,
    External,
    Blocked,
}
