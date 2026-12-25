//! Mobile platform hooks (Android + iOS).
//!
//! One shared module serves both mobile targets while their
//! hook surface is identical (org template standard): no
//! browser-process arguments and no title-bar styling. The
//! Android JNI
//! launcher/package helpers live in the cfg-gated android_impl
//! submodule below and compile only on Android (this app ships
//! no iOS target, but the module layout stays shared so a future
//! iOS target needs no restructuring).

#[cfg(target_os = "android")]
mod android_impl {
    #[allow(unused_imports)]
    use jni::objects::{JObject, JString, JValue};
    use jni::JNIEnv;
    
    const FLAG_ACTIVITY_NEW_TASK: i32 = 0x1000_0000;
    const FLAG_GRANT_READ_URI_PERMISSION: i32 = 0x0000_0001;
    const MATCH_DEFAULT_ONLY: i32 = 0x0001_0000;
    
    #[allow(dead_code)]
    pub struct LauncherProfile {
        pub display_name: &'static str,
        pub hidden_activities: &'static [&'static str],
        pub settings_activities: &'static [&'static str],
        pub hint: &'static str,
    }
    
    pub static KNOWN_LAUNCHERS: &[(&str, LauncherProfile)] = &[
        ("ginlemon.flowerfree", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("ginlemon.flowerpro", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("ginlemon.flower", LauncherProfile { display_name: "Smart Launcher", hidden_activities: &["ginlemon.flower.preferences.activities.HiddenAppsActivity"], settings_activities: &["ginlemon.flower.preferences.PreferencesActivity"], hint: "Settings -> App drawer -> Hide apps (or App drawer menu -> Hidden apps)" }),
        ("com.teslacoilsw.launcher", LauncherProfile { display_name: "Nova Launcher", hidden_activities: &[], settings_activities: &["com.teslacoilsw.launcher.nova.SettingsActivity", "com.teslacoilsw.launcher.preferences.SettingsActivity"], hint: "Nova Settings -> App & widget drawers -> Hide apps" }),
        ("app.lawnchair", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("app.lawnchair.play", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("app.lawnchair.nightly", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("ch.deletescape.lawnchair.plah", LauncherProfile { display_name: "Lawnchair", hidden_activities: &[], settings_activities: &["app.lawnchair.ui.preferences.PreferenceActivity"], hint: "Home settings -> App Drawer -> Hidden Apps" }),
        ("bitpit.launcher", LauncherProfile { display_name: "Niagara Launcher", hidden_activities: &[], settings_activities: &[], hint: "Niagara Settings -> Productivity -> Hide apps (or long-press app -> Advanced -> Hide)" }),
        ("com.microsoft.launcher", LauncherProfile { display_name: "Microsoft Launcher", hidden_activities: &[], settings_activities: &[], hint: "App Drawer -> three-dot menu -> Hidden apps" }),
        ("com.actionlauncher.playstore", LauncherProfile { display_name: "Action Launcher", hidden_activities: &[], settings_activities: &[], hint: "Action Launcher Settings -> App drawers -> Hidden apps" }),
        ("projekt.launcher", LauncherProfile { display_name: "Hyperion Launcher", hidden_activities: &[], settings_activities: &[], hint: "Hyperion Settings -> Drawer -> Hidden apps" }),
        ("com.mi.android.globallauncher", LauncherProfile { display_name: "POCO Launcher", hidden_activities: &[], settings_activities: &[], hint: "POCO Launcher Settings -> Hide app icons" }),
        ("com.ss.launcher2", LauncherProfile { display_name: "Total Launcher", hidden_activities: &[], settings_activities: &[], hint: "App Drawer -> menu -> Hide apps" }),
        ("ru.execbit.aiolauncher", LauncherProfile { display_name: "AIO Launcher", hidden_activities: &[], settings_activities: &[], hint: "AIO Settings -> Applications -> Hidden apps" }),
        ("de.mm20.launcher2.release", LauncherProfile { display_name: "Kvaesitso", hidden_activities: &[], settings_activities: &[], hint: "Settings -> Search -> Hidden items" }),
        ("com.sec.android.app.launcher", LauncherProfile { display_name: "Samsung One UI Home", hidden_activities: &[], settings_activities: &[], hint: "Home screen settings -> Hide apps on Home and Apps screens" }),
        ("com.oneplus.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("net.oneplus.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("com.oppo.launcher", LauncherProfile { display_name: "OxygenOS / ColorOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Launcher Settings -> Hide apps / Hidden Space" }),
        ("com.miui.home", LauncherProfile { display_name: "MIUI / HyperOS Launcher", hidden_activities: &[], settings_activities: &[], hint: "Settings -> Apps -> App lock -> Hidden apps" }),
        ("com.google.android.apps.nexuslauncher", LauncherProfile { display_name: "Pixel Launcher", hidden_activities: &[], settings_activities: &[], hint: "Home settings (or Private Space on Android 15+)" }),
    ];
    
    fn with_env<R>(f: impl for<'a> FnOnce(&mut JNIEnv<'a>, &JObject<'a>) -> Result<R, String>) -> Result<R, String> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm() as *mut _) }
            .map_err(|e| format!("jni vm: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("jni attach: {e}"))?;
        let context = unsafe { JObject::from_raw(ctx.context() as *mut _) };
        f(&mut env, &context)
    }
    
    fn clear_exc(env: &mut JNIEnv) {
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
    }
    
    fn call<'e, 'o>(env: &mut JNIEnv<'e>, obj: &JObject<'e>, name: &str, sig: &str, args: &[JValue<'e, 'o>]) -> Result<JObject<'e>, String> {
        match env.call_method(obj, name, sig, args) {
            Ok(v) => v.l().map_err(|e| format!("{name}: {e}")),
            Err(e) => {
                clear_exc(env);
                Err(format!("{name}: {e}"))
            }
        }
    }
    
    fn package_manager<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>) -> Result<JObject<'a>, String> {
        call(env, ctx, "getPackageManager", "()Landroid/content/pm/PackageManager;", &[])
    }
    
    fn jstring<'a>(env: &mut JNIEnv<'a>, obj: &JObject<'a>) -> Result<String, String> {
        match env.call_method(obj, "toString", "()Ljava/lang/String;", &[]) {
            Ok(v) => {
                let s: JString = v.l().map_err(|e| e.to_string())?.into();
                env.get_string(&s).map(|js| js.to_string_lossy().into_owned()).map_err(|e| e.to_string())
            }
            Err(e) => Err(e.to_string()),
        }
    }
    
    fn new_intent<'a>(env: &mut JNIEnv<'a>, action: Option<&str>) -> Result<JObject<'a>, String> {
        let cls = env.find_class("android/content/Intent").map_err(|e| e.to_string())?;
        match action {
            Some(a) => {
                let a_str = env.new_string(a).map_err(|e| e.to_string())?;
                env.new_object(cls, "(Ljava/lang/String;)V", &[JValue::Object(&a_str.into())])
                    .map_err(|e| e.to_string())
            }
            None => env.new_object(cls, "()V", &[]).map_err(|e| e.to_string()),
        }
    }
    
    fn add_flags<'a>(env: &mut JNIEnv<'a>, intent: &JObject<'a>, flags: i32) -> Result<(), String> {
        call(env, intent, "addFlags", "(I)Landroid/content/Intent;", &[JValue::Int(flags)]).map(|_| ())
    }
    
    fn start_activity<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>, intent: &JObject<'a>) -> Result<(), String> {
        add_flags(env, intent, FLAG_ACTIVITY_NEW_TASK)?;
        env.call_method(ctx, "startActivity", "(Landroid/content/Intent;)V", &[JValue::Object(intent)])
            .map(|_| ())
            .map_err(|e| {
                clear_exc(env);
                format!("startActivity: {e}")
            })
    }
    
    pub fn is_installed(package: &str) -> bool {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let name = env.new_string(pkg).map_err(|e| e.to_string())?;
            match env.call_method(&pm, "getPackageInfo", "(Ljava/lang/String;I)Landroid/content/pm/PackageInfo;", &[JValue::Object(&name.into()), JValue::Int(0)]) {
                Ok(_) => Ok(true),
                Err(_) => {
                    clear_exc(env);
                    Ok(false)
                }
            }
        })
        .unwrap_or(false)
    }
    
    pub fn launch_package(package: &str) -> Result<(), String> {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let name = env.new_string(pkg.as_str()).map_err(|e| e.to_string())?;
            let intent = call(env, &pm, "getLaunchIntentForPackage", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&name.into())])?;
            if intent.is_null() {
                let _ = env.exception_clear();
                return Err(format!("no launch intent for {pkg}"));
            }
            start_activity(env, ctx, &intent)
        })
    }
    
    pub fn uninstall_package(package: &str) -> Result<(), String> {
        let pkg = package.to_string();
        with_env(|env, ctx| {
            let uri_str = env.new_string(format!("package:{pkg}")).map_err(|e| e.to_string())?;
            let uri_cls = env.find_class("android/net/Uri").map_err(|e| e.to_string())?;
            let uri = env
                .call_static_method(uri_cls, "parse", "(Ljava/lang/String;)Landroid/net/Uri;", &[JValue::Object(&uri_str.into())])
                .map_err(|e| e.to_string())?
                .l()
                .map_err(|e| e.to_string())?;
            let action = env.new_string("android.intent.action.DELETE").map_err(|e| e.to_string())?;
            let intent_cls = env.find_class("android/content/Intent").map_err(|e| e.to_string())?;
            let intent = env
                .new_object(intent_cls, "(Ljava/lang/String;Landroid/net/Uri;)V", &[JValue::Object(&action.into()), JValue::Object(&uri)])
                .map_err(|e| e.to_string())?;
            start_activity(env, ctx, &intent)
        })
    }
    
    pub fn install_apk(path: &str) -> Result<String, String> {
        let apk_path = path.to_string();
        with_env(|env, ctx| {
            let pkg_name_obj = call(env, ctx, "getPackageName", "()Ljava/lang/String;", &[])?;
            let own_pkg = jstring(env, &pkg_name_obj)?;
            let authority = env.new_string(format!("{own_pkg}.fileprovider")).map_err(|e| e.to_string())?;
            let file_str = env.new_string(apk_path.clone()).map_err(|e| e.to_string())?;
            let file_cls = env.find_class("java/io/File").map_err(|e| e.to_string())?;
            let file = env.new_object(file_cls, "(Ljava/lang/String;)V", &[JValue::Object(&file_str.into())]).map_err(|e| e.to_string())?;
            let provider_cls = env.find_class("androidx/core/content/FileProvider").map_err(|e| e.to_string())?;
            let uri = env
                .call_static_method(
                    provider_cls,
                    "getUriForFile",
                    "(Landroid/content/Context;Ljava/lang/String;Ljava/io/File;)Landroid/net/Uri;",
                    &[JValue::Object(ctx), JValue::Object(&authority.into()), JValue::Object(&file)],
                )
                .map_err(|e| {
                    clear_exc(env);
                    format!("FileProvider uri: {e}")
                })?
                .l()
                .map_err(|e| e.to_string())?;
            let intent = new_intent(env, Some("android.intent.action.VIEW"))?;
            let mime = env.new_string("application/vnd.android.package-archive").map_err(|e| e.to_string())?;
            call(env, &intent, "setDataAndType", "(Landroid/net/Uri;Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&uri), JValue::Object(&mime.into())])?;
            add_flags(env, &intent, FLAG_GRANT_READ_URI_PERMISSION)?;
            start_activity(env, ctx, &intent)?;
            Ok(apk_path)
        })
    }
    
    fn active_launcher_pkg<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>) -> Result<(String, String), String> {
        let pm = package_manager(env, ctx)?;
        let intent = new_intent(env, Some("android.intent.action.MAIN"))?;
        let cat = env.new_string("android.intent.category.HOME").map_err(|e| e.to_string())?;
        call(env, &intent, "addCategory", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&cat.into())])?;
        let resolve = call(env, &pm, "resolveActivity", "(Landroid/content/Intent;I)Landroid/content/pm/ResolveInfo;", &[JValue::Object(&intent), JValue::Int(MATCH_DEFAULT_ONLY)])?;
        if resolve.is_null() {
            return Err("no home activity resolved".to_string());
        }
        let info = env
            .get_field(&resolve, "activityInfo", "Landroid/content/pm/ActivityInfo;")
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        let pkg_obj = env
            .get_field(&info, "packageName", "Ljava/lang/String;")
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        let pkg = jstring(env, &pkg_obj)?;
        let label_obj = call(env, &info, "loadLabel", "(Landroid/content/pm/PackageManager;)Ljava/lang/CharSequence;", &[JValue::Object(&pm)])?;
        let label = jstring(env, &label_obj).unwrap_or_else(|_| pkg.clone());
        Ok((pkg, label))
    }
    
    pub fn active_launcher() -> Result<Option<(String, String)>, String> {
        match with_env(|env, ctx| active_launcher_pkg(env, ctx)) {
            Ok(pair) => Ok(Some(pair)),
            Err(_) => Ok(None),
        }
    }
    
    fn try_component_intent<'a>(env: &mut JNIEnv<'a>, ctx: &JObject<'a>, pkg: &str, class: &str) -> bool {
        let pkg_s = match env.new_string(pkg) { Ok(v) => v, Err(_) => return false };
        let cls_s = match env.new_string(class) { Ok(v) => v, Err(_) => return false };
        let cn_cls = match env.find_class("android/content/ComponentName") { Ok(c) => c, Err(_) => return false };
        let cn = match env.new_object(cn_cls, "(Ljava/lang/String;Ljava/lang/String;)V", &[JValue::Object(&pkg_s.into()), JValue::Object(&cls_s.into())]) {
            Ok(v) => v,
            Err(_) => { clear_exc(env); return false; }
        };
        let intent = match new_intent(env, None) { Ok(v) => v, Err(_) => return false };
        if call(env, &intent, "setComponent", "(Landroid/content/ComponentName;)Landroid/content/Intent;", &[JValue::Object(&cn)]).is_err() {
            return false;
        }
        start_activity(env, ctx, &intent).is_ok()
    }
    
    pub fn hidden_apps_menu() -> Result<bool, String> {
        with_env(|env, ctx| {
            let (home_pkg, _label) = active_launcher_pkg(env, ctx).unwrap_or_default();
            let profile = KNOWN_LAUNCHERS.iter().find(|(p, _)| *p == home_pkg).map(|(_, prof)| prof);
            if let Some(prof) = profile {
                for cls in prof.hidden_activities {
                    if try_component_intent(env, ctx, &home_pkg, cls) {
                        return Ok(true);
                    }
                }
                // ACTION_APPLICATION_PREFERENCES scoped to the launcher package.
                if let Ok(intent) = new_intent(env, Some("android.intent.action.APPLICATION_PREFERENCES")) {
                    let pkg_s = env.new_string(home_pkg.clone()).map_err(|e| e.to_string())?;
                    let _ = call(env, &intent, "setPackage", "(Ljava/lang/String;)Landroid/content/Intent;", &[JValue::Object(&pkg_s.into())]);
                    if start_activity(env, ctx, &intent).is_ok() {
                        return Ok(true);
                    }
                }
                for cls in prof.settings_activities {
                    if try_component_intent(env, ctx, &home_pkg, cls) {
                        return Ok(true);
                    }
                }
            }
            if let Ok(intent) = new_intent(env, Some("android.settings.HOME_SETTINGS")) {
                if start_activity(env, ctx, &intent).is_ok() {
                    return Ok(true);
                }
            }
            Ok(false)
        })
    }
    

    const ALIAS_STATE_DEFAULT: i32 = 0;
    const ALIAS_STATE_ENABLED: i32 = 1;
    const ALIAS_STATE_DISABLED: i32 = 2;
    const ALIASES: [&str; 5] = [
        "AliasDefault",
        "AliasDefaultClone",
        "AliasChristmas",
        "AliasNewYear",
        "AliasHalloween",
    ];

    fn alias_component<'a>(
        env: &mut JNIEnv<'a>,
        pkg: &str,
        alias: &str,
    ) -> Result<JObject<'a>, String> {
        let cls = env
            .find_class("android/content/ComponentName")
            .map_err(|e| e.to_string())?;
        let pkg_s = env.new_string(pkg).map_err(|e| e.to_string())?;
        let cls_s = env
            .new_string(format!("{pkg}.{alias}"))
            .map_err(|e| e.to_string())?;
        env.new_object(
            cls,
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&pkg_s.into()), JValue::Object(&cls_s.into())],
        )
        .map_err(|e| e.to_string())
    }

    fn get_alias_state(
        env: &mut JNIEnv,
        pm: &JObject,
        component: &JObject,
        alias: &str,
    ) -> Result<i32, String> {
        match env.call_method(
            pm,
            "getComponentEnabledSetting",
            "(Landroid/content/ComponentName;)I",
            &[JValue::Object(component)],
        ) {
            Ok(v) => v.i().map_err(|e| e.to_string()),
            Err(e) => {
                clear_exc(env);
                Err(format!("{alias}: {e}"))
            }
        }
    }

    fn set_alias_state(
        env: &mut JNIEnv,
        pm: &JObject,
        component: &JObject,
        state: i32,
    ) -> Result<(), String> {
        env.call_method(
            pm,
            "setComponentEnabledSetting",
            "(Landroid/content/ComponentName;II)V",
            &[
                JValue::Object(component),
                JValue::Int(state),
                JValue::Int(1), // DONT_KILL_APP
            ],
        )
        .map(|_| ())
        .map_err(|e| {
            clear_exc(env);
            e.to_string()
        })
    }

    /// Switch the launcher icon alias for the variant (or back to
    /// the default icon when None). First switch away from the
    /// manifest-default launcher disables it explicitly (the
    /// system may restart the app once — documented behavior);
    /// later switches reset the previous alias to its manifest
    /// DEFAULT state, which does not kill the app.
    pub fn apply_launcher_icon(variant: Option<crate::holiday::Variant>) {
        let target = match variant {
            Some(crate::holiday::Variant::Christmas) => "AliasChristmas",
            Some(crate::holiday::Variant::NewYear) => "AliasNewYear",
            Some(crate::holiday::Variant::Halloween) => "AliasHalloween",
            None => "AliasDefaultClone",
        };
        let _ = with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let pkg_obj = call(env, ctx, "getPackageName", "()Ljava/lang/String;", &[])?;
            let pkg = jstring(env, &pkg_obj)?;
            let mut current: Option<&str> = None;
            for alias in ALIASES {
                let comp = alias_component(env, &pkg, alias)?;
                let state = get_alias_state(env, &pm, &comp, alias)?;
                let effective =
                    state == ALIAS_STATE_ENABLED
                        || (state == ALIAS_STATE_DEFAULT && alias == "AliasDefault");
                if effective {
                    current = Some(alias);
                    break;
                }
            }
            if current == Some(target) {
                return Ok(());
            }
            if variant.is_none()
                && matches!(current, Some("AliasDefault") | Some("AliasDefaultClone"))
            {
                return Ok(());
            }
            let target_comp = alias_component(env, &pkg, target)?;
            set_alias_state(env, &pm, &target_comp, ALIAS_STATE_ENABLED)?;
            if let Some(current_alias) = current {
                let cur_comp = alias_component(env, &pkg, current_alias)?;
                let next_state = if current_alias == "AliasDefault" {
                    ALIAS_STATE_DISABLED
                } else {
                    ALIAS_STATE_DEFAULT
                };
                set_alias_state(env, &pm, &cur_comp, next_state)?;
            }
            Ok(())
        });
    }
}

#[cfg(target_os = "android")]
pub use android_impl::{
    active_launcher, apply_launcher_icon, hidden_apps_menu, install_apk, is_installed,
    launch_package, uninstall_package,
};

use tauri::{webview::WebviewWindowBuilder, Manager};

/// No browser-process argument surface on mobile (no-op hook).
#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// No title-bar styling surface on mobile (no-op hook).
#[allow(dead_code)]
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// No holiday-variant runtime window/tray icon surface on mobile
/// (the variant applies to the launcher icon instead — see
/// `apply_alternate_icon` / `apply_launcher_icon`).
#[cfg(desktop)]
pub fn load_holiday_icon(
    _variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    None
}

/// iOS: switch the Home Screen icon to the named alternate
/// (`CFBundleAlternateIcons` in the generated Info.plist, stamped
/// by the builder from `icons/holiday/ios/`), or back to primary
/// with None. `UIApplication.setAlternateIconName` is the
/// documented API; the system may alert the user on change.
#[cfg(target_os = "ios")]
pub fn apply_alternate_icon(variant: Option<crate::holiday::Variant>) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    let name: Option<&str> = match variant {
        Some(crate::holiday::Variant::Christmas) => Some("AppIcon-Christmas"),
        Some(crate::holiday::Variant::NewYear) => Some("AppIcon-NewYear"),
        Some(crate::holiday::Variant::Halloween) => Some("AppIcon-Halloween"),
        None => None,
    };
    unsafe {
        let app: *mut AnyObject = msg_send![class!(UIApplication), sharedApplication];
        let name_obj: *mut AnyObject = match name {
            Some(n) => {
                let c = std::ffi::CString::new(n).unwrap_or_default();
                msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()]
            }
            None => std::ptr::null_mut(),
        };
        let _: () = msg_send![app, setAlternateIconName: name_obj completionHandler: std::ptr::null_mut::<AnyObject>()];
    }
}
