#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::args().any(|arg| arg == "--restore-taskbar") {
        let exit_code = ggshell_lib::restore_taskbar_cli();
        std::process::exit(exit_code);
    }

    ggshell_lib::run();
}
