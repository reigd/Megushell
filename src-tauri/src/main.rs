#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|arg| arg == "--restore-taskbar") {
        let exit_code = ggshell_lib::restore_taskbar_cli();
        std::process::exit(exit_code);
    }
    if args.iter().any(|arg| arg == "--install-autostart") {
        let exit_code = ggshell_lib::install_autostart_cli(&args);
        std::process::exit(exit_code);
    }
    if args.iter().any(|arg| arg == "--uninstall-autostart") {
        let exit_code = ggshell_lib::uninstall_autostart_cli();
        std::process::exit(exit_code);
    }

    ggshell_lib::run();
}
