fn main() {
    // Holiday-variant icons (see src/holiday.rs): embed the
    // variant .ico files as extra ICON resources in the exe so
    // the app can choose between them at runtime by date. Ids
    // sit above the app-icon resource (32512, embedded by
    // tauri-build from bundle.icon) so the default icon keeps
    // shortcut index 0. Missing variant files (e.g. templates
    // that ship none) simply embed nothing.
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let mut windows_attributes = tauri_build::WindowsAttributes::new();
    for (id, file) in [(32513, "christmas.ico"), (32514, "new-year.ico")] {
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
