fn main() {
    // Holiday-variant icons: embed the variant .ico files as extra
    // ICON resources in the exe (ids above the app-icon resource
    // 32512, embedded by tauri-build from bundle.icon, so the
    // default icon keeps shortcut index 0). The app never applies
    // them automatically — they ship so users can point shortcuts
    // at a holiday icon manually. Missing variant files (e.g.
    // templates that ship none) simply embed nothing.
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let mut windows_attributes = tauri_build::WindowsAttributes::new();
    for (id, file) in [
        (32513, "christmas.ico"),
        (32514, "new-year.ico"),
        (32515, "halloween.ico"),
    ] {
        let path = format!("{manifest_dir}/icons/holiday/{file}");
        if std::path::Path::new(&path).exists() {
            windows_attributes = windows_attributes
                .append_rc_content(format!("{id} ICON \"{}\"", path.replace('\\', "/")));
        }
    }
    let attributes =
        tauri_build::Attributes::new().windows_attributes(windows_attributes);
    tauri_build::try_build(attributes).expect("failed to run tauri-build");
}
