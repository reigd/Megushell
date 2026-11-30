#include <windows.h>
#include <shellcore.h>

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <vector>

namespace {

std::filesystem::path exe_dir() {
  wchar_t buf[MAX_PATH * 2]{};
  DWORD n = GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
  return std::filesystem::path(std::wstring_view(buf, n)).parent_path();
}

}  // namespace

int main() {
  SetConsoleOutputCP(CP_UTF8);
  gg_core_init();

  std::printf("=== GGShell M0 Native Spike Harness ===\n");

  // S1
  GgSystemAppearance app{};
  gg_get_system_appearance(&app);
  std::printf("[S1] Appearance: dark=%u reduce_transparency=%u reduce_motion=%u accent=%s\n",
              app.dark_mode, app.reduce_transparency, app.reduce_motion, app.accent_hex);

  GgMonitorInfo* mons = nullptr;
  uint32_t mon_cnt = 0;
  gg_get_monitors(&mons, &mon_cnt);
  for (uint32_t i = 0; i < mon_cnt; ++i) {
    std::printf("[S1] Monitor %u (%s): bounds=(%d,%d,%d,%d) work=(%d,%d,%d,%d) dpi=%u pos=%u\n",
                i, mons[i].device_path,
                mons[i].left, mons[i].top, mons[i].right, mons[i].bottom,
                mons[i].work_left, mons[i].work_top, mons[i].work_right, mons[i].work_bottom,
                mons[i].dpi_x, mons[i].wallpaper_position);
  }
  gg_free_monitors(mons);

  uint8_t* png = nullptr;
  uint32_t png_len = 0;
  int32_t w = 0, h = 0;
  double cold_ms = 0.0;
  GgResult s1 = gg_capture_blurred_wallpaper_png(0, 22.0f, &png, &png_len, &w, &h, &cold_ms);
  gg_free_buffer(png);

  png = nullptr;
  png_len = 0;
  double warm_ms = 0.0;
  GgResult s1_warm = gg_capture_blurred_wallpaper_png(0, 14.0f, &png, &png_len, &w, &h, &warm_ms);
  std::printf("[S1] GPU blur PNG: cold_code=%d warm_code=%d size=%dx%d bytes=%u cold=%.2f ms warm=%.2f ms\n",
              s1.code, s1_warm.code, w, h, png_len, cold_ms, warm_ms);
  gg_free_buffer(png);

  // S2 SetWindowRgn 250-update timing benchmark
  WNDCLASSEXW rgn_wc{};
  rgn_wc.cbSize = sizeof(rgn_wc);
  rgn_wc.lpfnWndProc = DefWindowProcW;
  rgn_wc.hInstance = GetModuleHandleW(nullptr);
  rgn_wc.lpszClassName = L"GGHarnessRgnBench";
  RegisterClassExW(&rgn_wc);
  HWND rgn_hwnd = CreateWindowExW(
      WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, L"GGHarnessRgnBench", L"", WS_POPUP,
      0, 0, 600, 120, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (rgn_hwnd) {
    gg_make_window_non_activating(reinterpret_cast<intptr_t>(rgn_hwnd), 1);
    const auto t0 = std::chrono::steady_clock::now();
    for (int i = 0; i < 250; ++i) {
      GgRegionRect rects[2] = {
          {20 + (i % 10), 20, 440, 76, 24},
          {80, 4, 96, 16, 8},
      };
      gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(rgn_hwnd), rects, 2);
    }
    const auto t1 = std::chrono::steady_clock::now();
    const double rgn_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    std::printf("[S2] SetWindowRgn 250 updates: total=%.2f ms (avg=%.3f ms/update)\n",
                rgn_ms, rgn_ms / 250.0);
    DestroyWindow(rgn_hwnd);
  }

  // S4 fullscreen probe with external dummy window
  uint8_t is_fs = 0, is_d3d = 0;
  int32_t quns = 0;
  intptr_t fg = 0;
  gg_query_fullscreen_state(0, &is_fs, &is_d3d, &quns, &fg);
  std::printf("[S4] Idle fullscreen: is_fs=%u is_d3d=%u quns=%d fg=0x%llX\n",
              is_fs, is_d3d, quns, static_cast<unsigned long long>(fg));

  const auto dummy_exe = exe_dir() / L"crash_dummy.exe";
  if (std::filesystem::exists(dummy_exe)) {
    std::wstring cmd = L"\"" + dummy_exe.wstring() + L"\" --fullscreen-ms 450";
    std::vector<wchar_t> cmd_mut(cmd.begin(), cmd.end());
    cmd_mut.push_back(L'\0');
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (CreateProcessW(nullptr, cmd_mut.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) {
      Sleep(180);
      uint8_t fs_during = 0, d3d_during = 0;
      int32_t quns_during = 0;
      intptr_t fg_during = 0;
      gg_query_fullscreen_state(0, &fs_during, &d3d_during, &quns_during, &fg_during);
      std::printf("[S4] Borderless dummy fullscreen probe: is_fs=%u is_d3d=%u quns=%d fg=0x%llX\n",
                  fs_during, d3d_during, quns_during, static_cast<unsigned long long>(fg_during));
      WaitForSingleObject(pi.hProcess, 2000);
      CloseHandle(pi.hThread);
      CloseHandle(pi.hProcess);
    }
  }

  // S5 safe check
  uint8_t tb_vis_before = 0;
  gg_taskbar_is_visible(&tb_vis_before);
  std::printf("[S5] Taskbar visible initially: %u\n", tb_vis_before);

  char* hide_env = nullptr;
  size_t hide_env_len = 0;
  _dupenv_s(&hide_env, &hide_env_len, "GGSHELL_HIDE_TASKBAR");
  const bool hide_requested = (hide_env != nullptr && std::string(hide_env) == "1");
  std::free(hide_env);
  if (hide_requested) {
    const auto flag_path = std::filesystem::temp_directory_path() / L"ggshell_spike_tb.flag";
    const auto u8_flag = flag_path.u8string();
    const std::string flag_utf8(reinterpret_cast<const char*>(u8_flag.data()), u8_flag.size());
    struct TbGuard {
      std::string flag;
      ~TbGuard() { gg_taskbar_restore(flag.c_str()); }
    } tb_guard{flag_utf8};

    gg_taskbar_set_hidden(1, flag_utf8.c_str());
    Sleep(120);
    uint8_t tb_vis_hidden = 1;
    gg_taskbar_is_visible(&tb_vis_hidden);
    gg_taskbar_restore(flag_utf8.c_str());
    Sleep(50);
    uint8_t tb_vis_restored = 0;
    gg_taskbar_is_visible(&tb_vis_restored);
    std::printf("[S5] Taskbar hide/restore spike: before=%u hidden=%u restored=%u\n",
                tb_vis_before, tb_vis_hidden, tb_vis_restored);
  } else {
    std::printf("[S5] Skipped live taskbar hide (GGSHELL_HIDE_TASKBAR!=1, safe mode).\n");
  }

  // S6 window enumeration + icon extraction
  GgWindowInfo* wins = nullptr;
  uint32_t win_cnt = 0;
  gg_enumerate_windows(&wins, &win_cnt);
  std::printf("[S6] Eligible windows count: %u\n", win_cnt);
  const uint32_t show_n = win_cnt < 8 ? win_cnt : 8;
  for (uint32_t i = 0; i < show_n; ++i) {
    std::printf("     - hwnd=0x%llX pid=%u uwp=%u fg=%u min=%u title=\"%s\" aumid=\"%s\"\n",
                static_cast<unsigned long long>(wins[i].hwnd),
                wins[i].pid,
                wins[i].is_uwp,
                wins[i].is_foreground,
                wins[i].is_minimized,
                wins[i].title,
                wins[i].aumid);
  }
  gg_free_windows(wins);

  gg_core_shutdown();
  return 0;
}
