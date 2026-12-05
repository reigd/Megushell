#include "common.hpp"

#include <shellapi.h>

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <optional>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_GG_TASKBAR_SYNC_WATCH = WM_APP + 301;
constexpr UINT WM_GG_TASKBAR_ENFORCE_NOW = WM_APP + 302;
constexpr UINT_PTR kEnforceTimerId = 1;
constexpr UINT kEnforceTimerMs = 200;
constexpr uint32_t kMaxBurstHidesPerWindow = 25;

bool is_taskbar_window_class(HWND hwnd) noexcept {
  if (!hwnd || !IsWindow(hwnd)) return false;
  DWORD pid = 0;
  GetWindowThreadProcessId(hwnd, &pid);
  if (pid == GetCurrentProcessId()) return false;
  wchar_t cls[64]{};
  const int len = GetClassNameW(hwnd, cls, static_cast<int>(std::size(cls)));
  if (len <= 0) return false;
  return _wcsicmp(cls, L"Shell_TrayWnd") == 0 || _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0;
}

std::vector<HWND> find_all_taskbar_windows() {
  std::vector<HWND> list;
  if (HWND primary = gg::find_explorer_shell_tray_hwnd()) {
    list.push_back(primary);
  }
  HWND sec = nullptr;
  while ((sec = FindWindowExW(nullptr, sec, L"Shell_SecondaryTrayWnd", nullptr)) != nullptr) {
    DWORD pid = 0;
    GetWindowThreadProcessId(sec, &pid);
    if (pid != 0 && pid != GetCurrentProcessId()) {
      list.push_back(sec);
    }
  }
  return list;
}

std::optional<bool> read_flag_orig_autohide(const std::filesystem::path& path) {
  if (path.empty()) return std::nullopt;
  std::error_code ec;
  if (!std::filesystem::exists(path, ec)) return std::nullopt;
  std::ifstream in(path, std::ios::binary);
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

void write_flag_file_path(const std::filesystem::path& path, std::optional<bool> orig_autohide) {
  if (path.empty()) return;
  std::error_code ec;
  if (path.has_parent_path()) {
    std::filesystem::create_directories(path.parent_path(), ec);
  }
  auto tmp = path;
  tmp += L".tmp";
  {
    std::ofstream f(tmp, std::ios::trunc | std::ios::binary);
    f << "hidden=1\n";
    if (orig_autohide.has_value()) {
      f << "orig_autohide=" << (*orig_autohide ? "1" : "0") << "\n";
    }
  }
  std::filesystem::rename(tmp, path, ec);
  if (ec) {
    std::filesystem::remove(tmp, ec);
  }
}

void write_flag_file(const char* flag_file_utf8, std::optional<bool> orig_autohide) {
  if (!flag_file_utf8 || flag_file_utf8[0] == '\0') return;
  write_flag_file_path(gg::path_from_utf8(flag_file_utf8), orig_autohide);
}

void remove_flag_file_path(const std::filesystem::path& path) {
  if (path.empty()) return;
  std::error_code ec;
  std::filesystem::remove(path, ec);
}

bool get_taskbar_autohide(HWND primary) noexcept {
  if (!primary || !IsWindow(primary)) return false;
  gg::ScopedYieldShadowTray yield_tray;
  APPBARDATA abd{};
  abd.cbSize = sizeof(abd);
  abd.hWnd = primary;
  const UINT_PTR state = SHAppBarMessage(ABM_GETSTATE, &abd);
  return (state & ABS_AUTOHIDE) != 0;
}

void set_taskbar_autohide(HWND primary, bool autohide) noexcept {
  if (!primary || !IsWindow(primary)) return;
  if (get_taskbar_autohide(primary) == autohide) return;
  gg::ScopedYieldShadowTray yield_tray;
  APPBARDATA abd{};
  abd.cbSize = sizeof(abd);
  abd.hWnd = primary;
  abd.lParam = autohide ? ABS_AUTOHIDE : 0;
  SHAppBarMessage(ABM_SETSTATE, &abd);
}

void hide_taskbar_hwnd_sync(HWND tb) noexcept {
  if (!tb || !IsWindow(tb)) return;
  EnableWindow(tb, FALSE);
  ShowWindow(tb, SW_HIDE);
}

void show_taskbar_hwnd_sync(HWND tb) noexcept {
  if (!tb || !IsWindow(tb)) return;
  EnableWindow(tb, TRUE);
  ShowWindow(tb, SW_SHOWNA);
}

struct TaskbarWatchState {
  std::mutex mtx;
  std::condition_variable cv;
  std::thread thread;
  HWND hwnd = nullptr;
  DWORD thread_id = 0;
  UINT wm_taskbar_created = 0;
  std::filesystem::path flag_path;
  std::optional<bool> saved_orig_autohide;
  std::atomic<bool> should_hide{false};
  bool started = false;

  // Watcher-thread-only state:
  HWINEVENTHOOK win_event_hook = nullptr;
  bool timer_active = false;
  std::chrono::steady_clock::time_point burst_window_start{};
  uint32_t burst_count = 0;

  void shutdown() {
    std::thread joiner;
    DWORD tid = 0;
    {
      std::lock_guard<std::mutex> lk(mtx);
      if (!started) return;
      tid = thread_id;
      started = false;
      joiner = std::move(thread);
    }
    if (tid != 0) {
      PostThreadMessageW(tid, WM_QUIT, 0, 0);
    }
    if (joiner.joinable()) joiner.join();
  }

  ~TaskbarWatchState() { shutdown(); }
};

TaskbarWatchState& watch_state() {
  static TaskbarWatchState instance;
  return instance;
}

std::once_flag g_safety_nets_once;
LPTOP_LEVEL_EXCEPTION_FILTER g_prev_unhandled_filter = nullptr;

void restore_taskbar_internal(const char* flag_file_utf8);

void disarm_watcher_on_thread() noexcept {
  auto& ws = watch_state();
  if (ws.win_event_hook) {
    UnhookWinEvent(ws.win_event_hook);
    ws.win_event_hook = nullptr;
  }
  if (ws.timer_active && ws.hwnd) {
    KillTimer(ws.hwnd, kEnforceTimerId);
    ws.timer_active = false;
  }
  ws.burst_count = 0;
}

bool check_external_flag_disarm() {
  auto& ws = watch_state();
  std::filesystem::path flag_copy;
  {
    std::lock_guard<std::mutex> g(ws.mtx);
    flag_copy = ws.flag_path;
  }
  if (!flag_copy.empty()) {
    std::error_code ec;
    if (!std::filesystem::exists(flag_copy, ec)) {
      ws.should_hide.store(false, std::memory_order_release);
      disarm_watcher_on_thread();
      return true;
    }
  }
  return false;
}

bool allow_hide_burst(TaskbarWatchState& ws) noexcept {
  const auto now = std::chrono::steady_clock::now();
  if (ws.burst_window_start == std::chrono::steady_clock::time_point{} ||
      (now - ws.burst_window_start) > std::chrono::milliseconds(500)) {
    ws.burst_window_start = now;
    ws.burst_count = 0;
  }
  if (ws.burst_count >= kMaxBurstHidesPerWindow) {
    return false;
  }
  ++ws.burst_count;
  return true;
}

void CALLBACK taskbar_win_event_proc(
    HWINEVENTHOOK,
    DWORD event,
    HWND hwnd,
    LONG idObject,
    LONG idChild,
    DWORD,
    DWORD) {
  if ((event != EVENT_OBJECT_SHOW && event != EVENT_OBJECT_CREATE) ||
      idObject != OBJID_WINDOW ||
      idChild != CHILDID_SELF ||
      !hwnd) {
    return;
  }

  auto& ws = watch_state();
  if (!ws.should_hide.load(std::memory_order_acquire)) return;
  if (!is_taskbar_window_class(hwnd)) return;
  if (check_external_flag_disarm()) return;
  if (!allow_hide_burst(ws)) return;

  if (IsWindowVisible(hwnd) || event == EVENT_OBJECT_CREATE) {
    ShowWindowAsync(hwnd, SW_HIDE);
  }
  if (ws.hwnd && (event == EVENT_OBJECT_CREATE || IsWindowEnabled(hwnd))) {
    PostMessageW(ws.hwnd, WM_GG_TASKBAR_ENFORCE_NOW, 0, reinterpret_cast<LPARAM>(hwnd));
  }
}

void capture_and_enforce_primary_autohide_if_needed() noexcept {
  auto& ws = watch_state();
  if (!ws.should_hide.load(std::memory_order_acquire)) return;
  HWND primary = gg::find_explorer_shell_tray_hwnd();
  if (!primary) return;

  std::optional<bool> saved_auto;
  std::filesystem::path flag_copy;
  {
    std::lock_guard<std::mutex> g(ws.mtx);
    saved_auto = ws.saved_orig_autohide;
    flag_copy = ws.flag_path;
  }
  if (!saved_auto.has_value()) {
    const bool orig = get_taskbar_autohide(primary);
    {
      std::lock_guard<std::mutex> g(ws.mtx);
      if (!ws.saved_orig_autohide.has_value()) {
        ws.saved_orig_autohide = orig;
      }
      saved_auto = ws.saved_orig_autohide;
      flag_copy = ws.flag_path;
    }
    write_flag_file_path(flag_copy, saved_auto);
    set_taskbar_autohide(primary, true);
    hide_taskbar_hwnd_sync(primary);
  }
}

void arm_watcher_on_thread() noexcept {
  auto& ws = watch_state();
  if (!ws.win_event_hook) {
    ws.win_event_hook = SetWinEventHook(
        EVENT_OBJECT_CREATE,
        EVENT_OBJECT_SHOW,
        nullptr,
        taskbar_win_event_proc,
        0,
        0,
        WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
  }
  if (!ws.timer_active && ws.hwnd) {
    if (SetTimer(ws.hwnd, kEnforceTimerId, kEnforceTimerMs, nullptr) != 0) {
      ws.timer_active = true;
    }
  }
}

LRESULT CALLBACK taskbar_watch_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& ws = watch_state();
  if (msg == WM_GG_TASKBAR_SYNC_WATCH) {
    if (wparam != 0 && ws.should_hide.load(std::memory_order_acquire)) {
      arm_watcher_on_thread();
    } else {
      disarm_watcher_on_thread();
    }
    return 0;
  }

  if (msg == WM_GG_TASKBAR_ENFORCE_NOW) {
    if (ws.should_hide.load(std::memory_order_acquire) && !check_external_flag_disarm()) {
      capture_and_enforce_primary_autohide_if_needed();
      HWND tb = reinterpret_cast<HWND>(lparam);
      if (is_taskbar_window_class(tb)) {
        if (IsWindowEnabled(tb)) {
          EnableWindow(tb, FALSE);
        }
        if (IsWindowVisible(tb)) {
          ShowWindowAsync(tb, SW_HIDE);
        }
      }
    }
    return 0;
  }

  if (msg == WM_TIMER && wparam == kEnforceTimerId) {
    if (!ws.should_hide.load(std::memory_order_acquire)) {
      disarm_watcher_on_thread();
      return 0;
    }
    if (check_external_flag_disarm()) {
      return 0;
    }
    capture_and_enforce_primary_autohide_if_needed();
    for (HWND tb : find_all_taskbar_windows()) {
      if (IsWindowEnabled(tb)) {
        EnableWindow(tb, FALSE);
      }
      if (IsWindowVisible(tb)) {
        ShowWindowAsync(tb, SW_HIDE);
      }
    }
    return 0;
  }

  if (ws.wm_taskbar_created != 0 && msg == ws.wm_taskbar_created) {
    if (gg::is_self_taskbar_created_broadcast()) {
      return 0;
    }
    if (ws.should_hide.load(std::memory_order_acquire)) {
      if (check_external_flag_disarm()) {
        return 0;
      }
      capture_and_enforce_primary_autohide_if_needed();
      if (HWND primary = gg::find_explorer_shell_tray_hwnd()) {
        set_taskbar_autohide(primary, true);
      }
      for (HWND tb : find_all_taskbar_windows()) {
        hide_taskbar_hwnd_sync(tb);
      }
    }
    return 0;
  }

  if (msg == WM_ENDSESSION && wparam != 0) {
    if (ws.should_hide.load(std::memory_order_acquire)) {
      restore_taskbar_internal(nullptr);
    }
    return 0;
  }

  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

void ensure_taskbar_watcher() {
  auto& ws = watch_state();
  std::unique_lock<std::mutex> lk(ws.mtx);
  if (ws.started) return;

  ws.thread = std::thread([&ws] {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = taskbar_watch_proc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"GGShellTaskbarWatcher";
    RegisterClassExW(&wc);

    UINT created_msg = RegisterWindowMessageW(L"TaskbarCreated");
    HWND hwnd = CreateWindowExW(
        0, L"GGShellTaskbarWatcher", L"", WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);

    {
      std::lock_guard<std::mutex> g(ws.mtx);
      ws.wm_taskbar_created = created_msg;
      ws.hwnd = hwnd;
      ws.thread_id = GetCurrentThreadId();
      ws.started = true;
    }
    ws.cv.notify_all();

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }

    disarm_watcher_on_thread();
    if (hwnd) {
      DestroyWindow(hwnd);
    }
    {
      std::lock_guard<std::mutex> g(ws.mtx);
      ws.hwnd = nullptr;
      ws.thread_id = 0;
    }
  });
  ws.cv.wait(lk, [&] { return ws.started; });
}

void register_process_safety_nets() {
  std::call_once(g_safety_nets_once, [] {
    std::atexit([] {
      if (watch_state().should_hide.load(std::memory_order_acquire)) {
        restore_taskbar_internal(nullptr);
      }
    });
    SetConsoleCtrlHandler(
        [](DWORD) -> BOOL {
          if (watch_state().should_hide.load(std::memory_order_acquire)) {
            restore_taskbar_internal(nullptr);
          }
          return FALSE;
        },
        TRUE);
    g_prev_unhandled_filter = SetUnhandledExceptionFilter(
        [](EXCEPTION_POINTERS* ep) -> LONG {
          if (watch_state().should_hide.load(std::memory_order_acquire)) {
            restore_taskbar_internal(nullptr);
          }
          if (g_prev_unhandled_filter) {
            return g_prev_unhandled_filter(ep);
          }
          return EXCEPTION_CONTINUE_SEARCH;
        });
  });
}

void restore_taskbar_internal(const char* flag_file_utf8) {
  auto& ws = watch_state();
  ws.should_hide.store(false, std::memory_order_release);

  bool is_started = false;
  HWND w_hwnd = nullptr;
  DWORD w_tid = 0;
  {
    std::lock_guard<std::mutex> g(ws.mtx);
    is_started = ws.started;
    w_hwnd = ws.hwnd;
    w_tid = ws.thread_id;
  }

  if (is_started && w_hwnd && IsWindow(w_hwnd)) {
    if (GetCurrentThreadId() == w_tid) {
      disarm_watcher_on_thread();
    } else {
      SendMessageW(w_hwnd, WM_GG_TASKBAR_SYNC_WATCH, 0, 0);
    }
  }

  std::optional<bool> restore_autohide;
  std::filesystem::path saved_flag;
  {
    std::lock_guard<std::mutex> g(ws.mtx);
    restore_autohide = ws.saved_orig_autohide;
    ws.saved_orig_autohide.reset();
    saved_flag = std::move(ws.flag_path);
    ws.flag_path.clear();
  }

  const std::filesystem::path effective_flag =
      (flag_file_utf8 && flag_file_utf8[0] != '\0') ? gg::path_from_utf8(flag_file_utf8) : saved_flag;
  if (!restore_autohide.has_value() && !effective_flag.empty()) {
    restore_autohide = read_flag_orig_autohide(effective_flag);
  }

  for (HWND tb : find_all_taskbar_windows()) {
    show_taskbar_hwnd_sync(tb);
  }

  if (restore_autohide.has_value()) {
    if (HWND primary = gg::find_explorer_shell_tray_hwnd()) {
      set_taskbar_autohide(primary, *restore_autohide);
      for (HWND tb : find_all_taskbar_windows()) {
        show_taskbar_hwnd_sync(tb);
      }
    }
  }

  remove_flag_file_path(effective_flag);
}

}  // namespace

namespace gg {
HWND find_explorer_shell_tray_hwnd() noexcept {
  const DWORD self_pid = GetCurrentProcessId();
  HWND cur = nullptr;
  while ((cur = FindWindowExW(nullptr, cur, L"Shell_TrayWnd", nullptr)) != nullptr) {
    DWORD pid = 0;
    GetWindowThreadProcessId(cur, &pid);
    if (pid != 0 && pid != self_pid) {
      return cur;
    }
  }
  return nullptr;
}

void shutdown_taskbar_watcher() {
  if (watch_state().should_hide.load(std::memory_order_acquire)) {
    restore_taskbar_internal(nullptr);
  }
  watch_state().shutdown();
}
}  // namespace gg

extern "C" {

GgResult gg_taskbar_is_visible(uint8_t* out_visible) {
  if (!out_visible) return gg::err_result(ERROR_INVALID_PARAMETER, "out_visible is null");
  HWND primary = gg::find_explorer_shell_tray_hwnd();
  *out_visible = (primary && IsWindowVisible(primary)) ? 1 : 0;
  return gg::ok_result();
}

GgResult gg_taskbar_set_hidden(uint8_t hidden, const char* flag_file_utf8) {
  try {
    if (!hidden) {
      restore_taskbar_internal(flag_file_utf8);
      return gg::ok_result();
    }

    ensure_taskbar_watcher();
    register_process_safety_nets();

    auto& ws = watch_state();
    const std::filesystem::path flag_path =
        (flag_file_utf8 && flag_file_utf8[0] != '\0') ? gg::path_from_utf8(flag_file_utf8) : std::filesystem::path{};

    HWND primary = gg::find_explorer_shell_tray_hwnd();
    std::optional<bool> orig_autohide;
    {
      std::lock_guard<std::mutex> g(ws.mtx);
      orig_autohide = ws.saved_orig_autohide;
    }
    if (!orig_autohide.has_value() && !flag_path.empty()) {
      orig_autohide = read_flag_orig_autohide(flag_path);
    }
    if (!orig_autohide.has_value() && primary != nullptr) {
      orig_autohide = get_taskbar_autohide(primary);
    }

    write_flag_file(flag_file_utf8, orig_autohide);

    HWND watch_hwnd = nullptr;
    {
      std::lock_guard<std::mutex> g(ws.mtx);
      ws.flag_path = flag_path;
      ws.saved_orig_autohide = orig_autohide;
      watch_hwnd = ws.hwnd;
    }

    if (primary != nullptr) {
      set_taskbar_autohide(primary, true);
    }

    ws.should_hide.store(true, std::memory_order_release);
    if (watch_hwnd && IsWindow(watch_hwnd)) {
      SendMessageW(watch_hwnd, WM_GG_TASKBAR_SYNC_WATCH, 1, 0);
    }

    for (HWND tb : find_all_taskbar_windows()) {
      hide_taskbar_hwnd_sync(tb);
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_taskbar_set_hidden");
  }
}

GgResult gg_taskbar_restore(const char* flag_file_utf8) {
  try {
    restore_taskbar_internal(flag_file_utf8);
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_taskbar_restore");
  }
}

}  // extern "C"
