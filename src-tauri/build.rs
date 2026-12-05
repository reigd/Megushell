#[cfg(target_os = "windows")]
fn detect_healthy_vs_generator() -> Option<&'static str> {
    let vswhere = std::path::Path::new(
        r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe",
    );
    if !vswhere.exists() {
        return None;
    }
    let out = std::process::Command::new(vswhere)
        .args([
            "-products",
            "*",
            "-latest",
            "-property",
            "installationVersion",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&out.stdout);
    let major = version.trim().split('.').next()?;
    match major {
        "18" => Some("Visual Studio 18 2026"),
        "17" => Some("Visual Studio 17 2022"),
        "16" => Some("Visual Studio 16 2019"),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
fn reset_stale_cmake_cache_if_needed(expected_generator: &str) {
    let Ok(out_dir) = std::env::var("OUT_DIR") else {
        return;
    };
    let build_dir = std::path::Path::new(&out_dir).join("build");
    let cache_path = build_dir.join("CMakeCache.txt");
    let Ok(contents) = std::fs::read_to_string(&cache_path) else {
        return;
    };
    let cached = contents
        .lines()
        .find_map(|line| line.strip_prefix("CMAKE_GENERATOR:INTERNAL="));
    if let Some(cached_gen) = cached {
        if cached_gen.trim() != expected_generator {
            let _ = std::fs::remove_file(&cache_path);
            let _ = std::fs::remove_dir_all(build_dir.join("CMakeFiles"));
        }
    }
}

fn main() {
    let native_files = [
        "../native/CMakeLists.txt",
        "../native/include/shellcore.h",
        "../native/src/common.hpp",
        "../native/src/appearance_and_glass.cpp",
        "../native/src/window_overlay.cpp",
        "../native/src/liquid_glass_d3d11.hpp",
        "../native/src/liquid_glass_d3d11.cpp",
        "../native/src/overlay_backdrop_blur.cpp",
        "../native/src/menu_keyboard_hook.cpp",
        "../native/src/game_dock_overlay.cpp",
        "../native/src/appbar_and_fullscreen.cpp",
        "../native/src/taskbar_guard.cpp",
        "../native/src/window_tracker_and_icons.cpp",
        "../native/src/dock_shell.cpp",
        "../native/src/menubar_shell.cpp",
        "../native/src/media_smtc.cpp",
        "../native/src/tray_icons.cpp",
        "../native/guardian/main.cpp",
        "installer-hooks.nsh",
        "../scripts/restore-explorer.ps1",
        "../scripts/restore-explorer.bat",
        "../scripts/enable-shell-mode.ps1",
        "../scripts/enable-fast-autostart.ps1",
        "../scripts/ggshell-sandbox.wsb",
        "../scripts/sandbox-test-shell-mode.ps1",
    ];
    for path in native_files {
        println!("cargo:rerun-if-changed={path}");
    }

    let mut cfg = cmake::Config::new("../native");
    cfg.define("GGSHELL_BUILD_TESTS", "OFF");
    if cfg!(target_os = "windows") {
        // Rust on MSVC always links against the release CRT (/MD, msvcrt.lib) even in dev builds
        // and passes /NODEFAULTLIB:msvcrtd.lib. Building shellcore in Release avoids _CrtDbgReport
        // / __imp__calloc_dbg linker mismatches.
        cfg.profile("Release");
        // Select the latest complete, launchable Visual Studio installation via `vswhere`
        // so incomplete/canceled VS installs do not break `cmake-rs` generator detection.
        #[cfg(target_os = "windows")]
        if std::env::var_os("CMAKE_GENERATOR").is_none() {
            if let Some(generator) = detect_healthy_vs_generator() {
                reset_stale_cmake_cache_if_needed(generator);
                cfg.generator(generator);
            }
        }
    }
    let dst = cfg.build();

    // Stage guardian.exe next to Cargo/Tauri externalBin convention (`binaries/guardian-<TARGET>.exe`)
    // before tauri_build validates externalBin presence.
    let target_triple =
        std::env::var("TARGET").unwrap_or_else(|_| "x86_64-pc-windows-msvc".to_string());
    let guardian_candidates = [
        dst.join("bin").join("guardian.exe"),
        dst.join("build").join("Release").join("guardian.exe"),
        dst.join("build").join("Debug").join("guardian.exe"),
    ];
    if let Some(guardian_src) = guardian_candidates.into_iter().find(|p| p.exists()) {
        let binaries_dir = std::path::Path::new("binaries");
        std::fs::create_dir_all(binaries_dir).expect("failed to create src-tauri/binaries");
        let staged_name = if cfg!(target_os = "windows") {
            format!("guardian-{target_triple}.exe")
        } else {
            format!("guardian-{target_triple}")
        };
        let guardian_dst = binaries_dir.join(staged_name);
        let needs_copy = match (
            std::fs::metadata(&guardian_src),
            std::fs::metadata(&guardian_dst),
        ) {
            (Ok(s), Ok(d)) => s.len() != d.len() || s.modified().ok() > d.modified().ok(),
            _ => true,
        };
        if needs_copy {
            std::fs::copy(&guardian_src, &guardian_dst)
                .expect("failed to stage guardian.exe for Tauri externalBin");
        }
    }

    let lib_dir = dst.join("lib");
    let build_debug = dst.join("build").join("Debug");
    let build_release = dst.join("build").join("Release");
    println!("cargo:rustc-link-search=native={}", lib_dir.display());
    println!("cargo:rustc-link-search=native={}", build_debug.display());
    println!("cargo:rustc-link-search=native={}", build_release.display());
    println!("cargo:rustc-link-lib=static=shellcore");

    for sys_lib in [
        "user32",
        "gdi32",
        "shell32",
        "shlwapi",
        "shcore",
        "ole32",
        "oleaut32",
        "uuid",
        "propsys",
        "dwmapi",
        "comctl32",
        "d2d1",
        "d3d11",
        "d3dcompiler",
        "dcomp",
        "dxgi",
        "dxguid",
        "windowscodecs",
        "magnification",
        "windowsapp",
        "coremessaging",
        "advapi32",
        "iphlpapi",
        "ws2_32",
        "powrprof",
        "taskschd",
    ] {
        println!("cargo:rustc-link-lib=dylib={sys_lib}");
    }

    tauri_build::build();
}
