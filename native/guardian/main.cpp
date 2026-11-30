#include <windows.h>
#include <shellapi.h>

#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <deque>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace {

std::filesystem::path appdata_flag_path() {
  wchar_t* appdata = nullptr;
  size_t len = 0;
  if (_wdupenv_s(&appdata, &len, L"APPDATA") != 0 || !appdata || appdata[0] == L'\0') {
    if (appdata) std::free(appdata);
    return {};
  }
  std::filesystem::path p = std::filesystem::path(appdata) / L"GGShell" / L"taskbar_hidden.flag";
  std::free(appdata);
  return p;
}

std::optional<bool> read_orig_autohide_from_flag(const std::filesystem::path& flag_path) {
  if (flag_path.empty()) return std::nullopt;
  std::error_code ec;
  if (!std::filesystem::exists(flag_path, ec)) return std::nullopt;
  std::ifstream in(flag_path, std::ios::binary);
  if (!in) return std::nullopt;
  std::string line;
  while (std::getline(in, line)) {
    while (!line.empty() && (line.back() == '\r' || line.back() == ' ' || line.back() == '\t')) {
      line.pop_back();
    }
    if (line == "orig_autohide=1") return true;
    if (line == "orig_autohide=0") return false;
  }
  return std::nullopt;
}

void restore_windows_taskbar() {
  const auto flag_path = appdata_flag_path();
  const auto orig_autohide = read_orig_autohide_from_flag(flag_path);

  auto show_all = [] {
    if (HWND primary = FindWindowW(L"Shell_TrayWnd", nullptr)) {
      EnableWindow(primary, TRUE);
      ShowWindow(primary, SW_SHOWNA);
    }
    HWND sec = nullptr;
    while ((sec = FindWindowExW(nullptr, sec, L"Shell_SecondaryTrayWnd", nullptr)) != nullptr) {
      EnableWindow(sec, TRUE);
      ShowWindow(sec, SW_SHOWNA);
    }
  };

  show_all();
  if (orig_autohide.has_value()) {
    if (HWND primary = FindWindowW(L"Shell_TrayWnd", nullptr)) {
      APPBARDATA abd{};
      abd.cbSize = sizeof(abd);
      abd.hWnd = primary;
      abd.lParam = *orig_autohide ? ABS_AUTOHIDE : 0;
      SHAppBarMessage(ABM_SETSTATE, &abd);
      show_all();
    }
  }
  if (!flag_path.empty()) {
    std::error_code ec;
    std::filesystem::remove(flag_path, ec);
  }
}

int parse_clamped_int(std::wstring_view raw, int fallback, int min_v, int max_v) {
  if (raw.empty()) return fallback;
  std::wstring s(raw);
  wchar_t* end = nullptr;
  long parsed = std::wcstol(s.c_str(), &end, 10);
  if (end == s.c_str() || *end != L'\0') return fallback;
  return static_cast<int>((std::clamp)(parsed, static_cast<long>(min_v), static_cast<long>(max_v)));
}

void append_guardian_log(const std::string& line) {
  wchar_t* appdata = nullptr;
  size_t len = 0;
  if (_wdupenv_s(&appdata, &len, L"APPDATA") != 0 || !appdata || appdata[0] == L'\0') {
    if (appdata) std::free(appdata);
    return;
  }
  const std::filesystem::path dir = std::filesystem::path(appdata) / L"GGShell";
  std::free(appdata);
  std::error_code ec;
  std::filesystem::create_directories(dir, ec);
  std::ofstream out(dir / L"guardian.log", std::ios::app | std::ios::binary);
  if (out) {
    const auto ts = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
    out << ts << " | " << line << "\n";
  }
}

void write_console_help() {
  const BOOL attached = AttachConsole(ATTACH_PARENT_PROCESS);
  HANDLE h = GetStdHandle(STD_OUTPUT_HANDLE);
  if (h && h != INVALID_HANDLE_VALUE) {
    const char msg[] =
        "GGShell Guardian\r\n"
        "Usage: guardian.exe [--target <exe>] [--target-args <args>] [--fallback <exe>]\r\n"
        "                    [--max-crashes <1..20>] [--window-sec <5..3600>] [--no-taskbar-touch]\r\n";
    DWORD written = 0;
    WriteFile(h, msg, static_cast<DWORD>(sizeof(msg) - 1), &written, nullptr);
  }
  if (attached) FreeConsole();
}

bool launch_and_wait(const std::wstring& exe_path, const std::wstring& extra_args, DWORD& out_exit_code) {
  std::wstring cmd = L"\"" + exe_path + L"\"";
  if (!extra_args.empty()) {
    cmd += L" ";
    cmd += extra_args;
  }

  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  std::vector<wchar_t> mutable_cmd(cmd.begin(), cmd.end());
  mutable_cmd.push_back(L'\0');

  if (!CreateProcessW(
          exe_path.c_str(),
          mutable_cmd.data(),
          nullptr,
          nullptr,
          FALSE,
          0,
          nullptr,
          nullptr,
          &si,
          &pi)) {
    return false;
  }

  WaitForSingleObject(pi.hProcess, INFINITE);
  GetExitCodeProcess(pi.hProcess, &out_exit_code);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  return true;
}

bool launch_detached(const std::wstring& exe_path) {
  std::wstring cmd = L"\"" + exe_path + L"\"";
  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  std::vector<wchar_t> mutable_cmd(cmd.begin(), cmd.end());
  mutable_cmd.push_back(L'\0');
  if (!CreateProcessW(
          nullptr,
          mutable_cmd.data(),
          nullptr,
          nullptr,
          FALSE,
          0,
          nullptr,
          nullptr,
          &si,
          &pi)) {
    return false;
  }
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  return true;
}

std::filesystem::path self_dir() {
  wchar_t buf[MAX_PATH * 2]{};
  DWORD n = GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
  return std::filesystem::path(std::wstring_view(buf, n)).parent_path();
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  int argc = 0;
  LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);

  std::wstring target_exe = (self_dir() / L"ggshell.exe").wstring();
  std::wstring fallback_exe = L"C:\\Windows\\explorer.exe";
  std::wstring target_args;
  bool custom_target = false;
  bool explicit_target_args = false;
  int max_crashes = 3;
  int window_sec = 60;
  bool touch_taskbar = true;

  for (int i = 1; i < argc; ++i) {
    std::wstring_view arg(argv[i]);
    if (arg == L"--help" || arg == L"-h" || arg == L"/?") {
      if (argv) LocalFree(argv);
      write_console_help();
      return 0;
    } else if (arg == L"--target" && i + 1 < argc) {
      target_exe = argv[++i];
      custom_target = true;
    } else if (arg == L"--target-args" && i + 1 < argc) {
      target_args = argv[++i];
      explicit_target_args = true;
    } else if (arg == L"--fallback" && i + 1 < argc) {
      fallback_exe = argv[++i];
    } else if (arg == L"--max-crashes" && i + 1 < argc) {
      max_crashes = parse_clamped_int(argv[++i], 3, 1, 20);
    } else if (arg == L"--window-sec" && i + 1 < argc) {
      window_sec = parse_clamped_int(argv[++i], 60, 5, 3600);
    } else if (arg == L"--no-taskbar-touch") {
      touch_taskbar = false;
    }
  }
  if (argv) LocalFree(argv);

  if (!custom_target && !explicit_target_args) {
    target_args = L"--desktop --shell-mode";
  }

  std::deque<std::chrono::steady_clock::time_point> crashes;
  while (true) {
    DWORD exit_code = 0;
    const bool launched = launch_and_wait(target_exe, target_args, exit_code);
    if (launched && exit_code == 0) {
      return 0;  // Clean intentional exit.
    }

    const auto now = std::chrono::steady_clock::now();
    crashes.push_back(now);
    const auto cutoff = now - std::chrono::seconds(window_sec);
    while (!crashes.empty() && crashes.front() < cutoff) {
      crashes.pop_front();
    }
    if (touch_taskbar) {
      append_guardian_log(
          "target exit=" + std::to_string(launched ? static_cast<unsigned long>(exit_code) : 9999UL) +
          " crashes_in_window=" + std::to_string(crashes.size()));
    }

    if (static_cast<int>(crashes.size()) >= max_crashes) {
      if (touch_taskbar) {
        restore_windows_taskbar();
        append_guardian_log("crash threshold reached; launching fallback shell");
      }
      launch_detached(fallback_exe);
      return 2;  // Fallback shell activated after repeated crash loop.
    }
    Sleep(100);
  }
}
