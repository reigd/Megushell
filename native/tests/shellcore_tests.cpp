#include <gtest/gtest.h>
#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <ole2.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <wrl/client.h>
#include <shellcore.h>
#include "../src/liquid_glass_d3d11.hpp"

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

namespace gg {
void notify_overlay_passthrough_sync(
    int32_t screen_x,
    int32_t screen_y,
    uint8_t mouse_state,
    int32_t down_x,
    int32_t down_y);
void notify_fullscreen_detection_state(bool is_fullscreen, HWND fg_hwnd) noexcept;
bool is_last_detected_fullscreen_for_hwnd(HWND fg_hwnd) noexcept;
bool sample_composited_rgb_for_test(
    int32_t sx,
    int32_t sy,
    const std::vector<HWND>& exclude_hwnds,
    int& out_r,
    int& out_g,
    int& out_b);
HWND find_explorer_shell_tray_hwnd() noexcept;
bool is_self_taskbar_created_broadcast() noexcept;
HWND get_backdrop_blur_hwnd(HWND owner_hwnd) noexcept;
struct StripLuminanceSample {
  double overall = 0.5;
  double left = 0.5;
  double right = 0.5;
};
void compute_bgra_strip_zone_luminance(
    const uint8_t* bgra,
    int32_t width,
    int32_t height,
    uint32_t stride,
    int32_t left_zone_width_px,
    int32_t right_zone_width_px,
    StripLuminanceSample& out_sample) noexcept;
class ScopedYieldShadowTray {
 public:
  ScopedYieldShadowTray() noexcept;
  ~ScopedYieldShadowTray() noexcept;
  ScopedYieldShadowTray(const ScopedYieldShadowTray&) = delete;
  ScopedYieldShadowTray& operator=(const ScopedYieldShadowTray&) = delete;

 private:
  HWND yielded_hwnd_ = nullptr;
  bool locked_ = false;
};
struct ClampedWindowTarget {
  bool should_move = false;
  int32_t x = 0;
  int32_t y = 0;
  int32_t width = 0;
  int32_t height = 0;
};
ClampedWindowTarget compute_clamped_window_rect(
    const RECT& win_rc,
    const RECT& frame_rc,
    const RECT& mon_rc,
    const RECT& work_rc,
    int32_t top_limit,
    bool is_zoomed,
    bool is_resizable) noexcept;
void clamp_all_windows_below_top_appbars() noexcept;
std::wstring resolve_canonical_owner_exe(
    std::wstring_view raw_exe,
    std::wstring_view relaunch_cmd);
}

namespace {

struct AppBarGuard {
  uint32_t id;
  ~AppBarGuard() { gg_appbar_remove(id); }
};

struct HookGuard {
  ~HookGuard() { gg_set_menu_keyboard_hook(0, 0, nullptr, nullptr); }
};

std::filesystem::path exe_dir() {
  wchar_t buf[MAX_PATH * 2]{};
  DWORD n = GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
  return std::filesystem::path(std::wstring_view(buf, n)).parent_path();
}

std::filesystem::path gg_test_path_from_utf8(const char* utf8) {
  std::string_view sv(utf8);
  std::u8string_view u8(reinterpret_cast<const char8_t*>(sv.data()), sv.size());
  return std::filesystem::path(u8);
}

class ShellCoreEnv : public ::testing::Environment {
 public:
  void SetUp() override { gg_core_init(); }
  void TearDown() override { gg_core_shutdown(); }
};

::testing::Environment* const g_env = ::testing::AddGlobalTestEnvironment(new ShellCoreEnv());

}  // namespace

TEST(ShellCoreS1, QueriesAppearanceMonitorsAndGpuBlurPng) {
  ASSERT_EQ(gg_core_init().code, 0);

  GgSystemAppearance app{};
  ASSERT_EQ(gg_get_system_appearance(&app).code, 0);
  EXPECT_EQ(app.accent_hex[0], '#');
  EXPECT_EQ(std::strlen(app.accent_hex), 7u);

  GgMonitorInfo* mons = nullptr;
  uint32_t mon_count = 0;
  ASSERT_EQ(gg_get_monitors(&mons, &mon_count).code, 0);
  ASSERT_GE(mon_count, 1u);
  EXPECT_GT(mons[0].right - mons[0].left, 0);
  EXPECT_GE(mons[0].dpi_x, 96u);
  gg_free_monitors(mons);

  uint8_t* png = nullptr;
  uint32_t len = 0;
  int32_t w = 0;
  int32_t h = 0;
  double elapsed_ms = 0.0;
  GgResult r = gg_capture_blurred_wallpaper_png(0, 22.0f, &png, &len, &w, &h, &elapsed_ms);
  ASSERT_EQ(r.code, 0) << r.message;
  ASSERT_NE(png, nullptr);
  ASSERT_GT(len, 64u);
  EXPECT_EQ(png[0], 0x89);
  EXPECT_EQ(png[1], 'P');
  EXPECT_EQ(png[2], 'N');
  EXPECT_EQ(png[3], 'G');
  EXPECT_GT(w, 64);
  EXPECT_GT(h, 64);
  gg_free_buffer(png);
}

TEST(ShellCoreS2, NonActivatingAndSetWindowRgnBench) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestOverlayWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST, L"GGTestOverlayWnd", L"OverlayTest", WS_POPUP, 100, 100, 480, 140, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  ASSERT_NE(hwnd, nullptr);

  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  const LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  EXPECT_TRUE((ex & WS_EX_NOACTIVATE) != 0);
  EXPECT_TRUE((ex & WS_EX_TOOLWINDOW) != 0);

  LRESULT ma = SendMessageW(hwnd, WM_MOUSEACTIVATE, 0, MAKELPARAM(HTCLIENT, WM_LBUTTONDOWN));
  EXPECT_EQ(ma, MA_NOACTIVATE);

  const auto t0 = std::chrono::steady_clock::now();
  for (int i = 0; i < 250; ++i) {
    GgRegionRect rects[2] = {
        {20 + (i % 10), 40, 400, 64, 20},
        {80, 8, 96, 24, 8},
    };
    ASSERT_EQ(gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(hwnd), rects, 2).code, 0);
  }
  const auto t1 = std::chrono::steady_clock::now();
  const double total_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
  EXPECT_LT(total_ms, 500.0);

  // Logical click-through never attaches a GDI SetWindowRgn so outer shadows remain unclipped.
  RECT rgn_box{};
  EXPECT_EQ(GetWindowRgnBox(hwnd, &rgn_box), ERROR);

  int32_t b_left = 0, b_top = 0, b_right = 0, b_bottom = 0;
  uint8_t is_pt = 0;
  ASSERT_EQ(gg_get_window_click_through_bounds(
                reinterpret_cast<intptr_t>(hwnd), &b_left, &b_top, &b_right, &b_bottom, &is_pt).code,
            0);
  EXPECT_EQ(b_left, 29);
  EXPECT_EQ(b_top, 8);
  EXPECT_EQ(b_right, 429);
  EXPECT_EQ(b_bottom, 104);

  EXPECT_EQ(gg_clear_window_region(reinterpret_cast<intptr_t>(hwnd)).code, 0);
  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, WindowCloakTogglesDwmAttributeCleanly) {
  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"STATIC",
      L"CloakTest",
      WS_POPUP,
      40,
      40,
      160,
      120,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);

  ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  DWORD cloaked = 0;
  ASSERT_TRUE(SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))));
  EXPECT_NE(cloaked, 0u);

  ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(hwnd), 0).code, 0);
  cloaked = 99;
  ASSERT_TRUE(SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))));
  EXPECT_EQ(cloaked, 0u);

  EXPECT_NE(gg_set_window_cloaked(0, 1).code, 0);
  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, CompanionBackdropBlurLifecycleAndInsetBounds) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestBlurOwnerWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestBlurOwnerWnd",
      L"BlurOwner",
      WS_POPUP,
      100,
      120,
      520,
      96,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 100, 120, 520, 96, 1, 1).code, 0);

  // Never hide owner from screenshots (`WDA_NONE == 0`).
  DWORD affinity = 0xFFFFFFFFu;
  EXPECT_TRUE(GetWindowDisplayAffinity(hwnd, &affinity));
  EXPECT_EQ(affinity, 0u);

  GgResult sync_res = gg_sync_window_backdrop_blur(
      reinterpret_cast<intptr_t>(hwnd), 1, 120, 130, 440, 72, 26, 12.5f, 1.2f);
  ASSERT_EQ(sync_res.code, 0) << sync_res.message;

  uint8_t active = 0;
  int32_t b_left = 0, b_top = 0, b_width = 0, b_height = 0;
  float b_sigma = 0.0f;
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  EXPECT_EQ(active, 1);
  // Rounded capsule blur companion is inset by 1 px on each side so the owner rim covers the edge.
  EXPECT_EQ(b_left, 121);
  EXPECT_EQ(b_top, 131);
  EXPECT_EQ(b_width, 438);
  EXPECT_EQ(b_height, 70);
  EXPECT_NEAR(b_sigma, 12.5f, 0.01f);

  // Hiding owner via gg_position_window must deactivate the companion blur window immediately.
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 100, 120, 520, 96, 0, 0).code, 0);
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  EXPECT_EQ(active, 0);

  // Re-showing owner must restore companion blur automatically without re-syncing JS/Rust spec.
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 100, 120, 520, 96, 1, 1).code, 0);
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  EXPECT_EQ(active, 1);

  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, CompanionBackdropBlurExpandsWithoutShiftingMagnifierHost) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestBlurExpandOwnerWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestBlurExpandOwnerWnd",
      L"BlurExpandOwner",
      WS_POPUP,
      0,
      900,
      1920,
      180,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 0, 900, 1920, 180, 1, 1).code, 0);

  // Rest capsule: (760, 990, 391, 83)
  ASSERT_EQ(
      gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(hwnd), 1, 760, 990, 391, 83, 25, 12.5f, 1.1f).code,
      0);

  uint8_t active = 0;
  int32_t b_left = 0, b_top = 0, b_width = 0, b_height = 0;
  float b_sigma = 0.0f;
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  ASSERT_EQ(active, 1);
  EXPECT_EQ(b_left, 761);
  EXPECT_EQ(b_top, 991);
  EXPECT_EQ(b_width, 389);
  EXPECT_EQ(b_height, 81);

  HWND blur_hwnd = nullptr;
  for (HWND cur = GetWindow(hwnd, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
    wchar_t cls[64]{};
    GetClassNameW(cur, cls, 64);
    if (wcscmp(cls, L"GGShellBackdropBlurWnd") == 0 && IsWindowVisible(cur)) {
      blur_hwnd = cur;
      break;
    }
  }
  ASSERT_NE(blur_hwnd, nullptr);

  RECT initial_wnd_rc{};
  ASSERT_TRUE(GetWindowRect(blur_hwnd, &initial_wnd_rc));
  const bool is_dxgi = (GetWindowLongW(blur_hwnd, GWL_EXSTYLE) & WS_EX_NOREDIRECTIONBITMAP) != 0;
  RECT initial_rgn_rc{};
  if (is_dxgi) {
    EXPECT_TRUE(IsWindowVisible(blur_hwnd));
    EXPECT_LE(initial_wnd_rc.left, 727);
    EXPECT_GE(initial_wnd_rc.right, 727 + 457);
    DWORD aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &aff));
    EXPECT_EQ(aff, 0u);
  } else {
    ASSERT_NE(GetWindowRgnBox(blur_hwnd, &initial_rgn_rc), ERROR);
    EXPECT_LE(initial_wnd_rc.left + initial_rgn_rc.left, 727);
    EXPECT_GE(initial_wnd_rc.left + initial_rgn_rc.right, 727 + 457);
  }

  // Expanded capsule during hover magnification: (-34px left, +68px width -> 726..1185)
  ASSERT_EQ(
      gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(hwnd), 1, 726, 990, 459, 83, 25, 12.5f, 1.1f).code,
      0);
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  ASSERT_EQ(active, 1);
  EXPECT_EQ(b_left, 727);
  EXPECT_EQ(b_width, 457);

  RECT expanded_wnd_rc{};
  ASSERT_TRUE(GetWindowRect(blur_hwnd, &expanded_wnd_rc));
  EXPECT_EQ(expanded_wnd_rc.left, initial_wnd_rc.left);
  EXPECT_EQ(expanded_wnd_rc.right, initial_wnd_rc.right);

  if (is_dxgi) {
    EXPECT_TRUE(IsWindowVisible(blur_hwnd));
    DWORD aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &aff));
    EXPECT_EQ(aff, 0u);
    ASSERT_EQ(gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(hwnd), 0, 0, 0, 0, 0, 0, 0.0f, 1.0f).code, 0);
  } else {
    RECT rgn_rc{};
    ASSERT_NE(GetWindowRgnBox(blur_hwnd, &rgn_rc), ERROR);
    EXPECT_LE(expanded_wnd_rc.left + rgn_rc.left, 727);
    EXPECT_GE(expanded_wnd_rc.left + rgn_rc.right, 727 + 457);
    EXPECT_EQ(rgn_rc.left, initial_rgn_rc.left);
    EXPECT_EQ(rgn_rc.right, initial_rgn_rc.right);
  }

  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, CompanionBackdropBlurExpandsRightEdgeImmediatelyOnScreen) {
  auto stripe_wnd_proc = +[](HWND wnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (msg == WM_PAINT) {
      PAINTSTRUCT ps{};
      HDC dc = BeginPaint(wnd, &ps);
      RECT rc{};
      GetClientRect(wnd, &rc);
      HBRUSH black = static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH));
      HBRUSH white = static_cast<HBRUSH>(GetStockObject(WHITE_BRUSH));
      for (LONG x = 0; x < rc.right; x += 4) {
        RECT bar{x, 0, (std::min)(rc.right, x + 4), rc.bottom};
        FillRect(dc, &bar, ((x / 4) % 2 == 0) ? black : white);
      }
      EndPaint(wnd, &ps);
      return 0;
    }
    return DefWindowProcW(wnd, msg, wp, lp);
  };

  WNDCLASSEXW bg_wc{};
  bg_wc.cbSize = sizeof(bg_wc);
  bg_wc.lpfnWndProc = stripe_wnd_proc;
  bg_wc.hInstance = GetModuleHandleW(nullptr);
  bg_wc.lpszClassName = L"GGTestStripeBgWnd";
  RegisterClassExW(&bg_wc);

  WNDCLASSEXW own_wc{};
  own_wc.cbSize = sizeof(own_wc);
  own_wc.lpfnWndProc = DefWindowProcW;
  own_wc.hInstance = GetModuleHandleW(nullptr);
  own_wc.lpszClassName = L"GGTestBlurPixelOwnerWnd";
  RegisterClassExW(&own_wc);

  HWND bg_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestStripeBgWnd",
      L"",
      WS_POPUP | WS_VISIBLE,
      150,
      200,
      560,
      140,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(bg_hwnd, nullptr);

  HWND owner = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
      L"GGTestBlurPixelOwnerWnd",
      L"",
      WS_POPUP | WS_VISIBLE,
      130,
      160,
      600,
      200,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(owner, nullptr);
  SetLayeredWindowAttributes(owner, 0, 0, LWA_ALPHA);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(owner), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(owner), 130, 160, 600, 200, 1, 1).code, 0);

  auto pump_and_flush = []() {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    DwmFlush();
  };

  auto measure_lum_range = [](int x_start, int x_end, int y) -> int {
    const int width = x_end - x_start + 1;
    HDC screen_dc = GetDC(nullptr);
    HDC mem_dc = CreateCompatibleDC(screen_dc);
    BITMAPINFO bmi{};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = width;
    bmi.bmiHeader.biHeight = -1;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    HBITMAP dib = CreateDIBSection(screen_dc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (!dib || !bits) {
      if (mem_dc) DeleteDC(mem_dc);
      if (screen_dc) ReleaseDC(nullptr, screen_dc);
      return -1;
    }
    HGDIOBJ old_obj = SelectObject(mem_dc, dib);
    const BOOL ok = BitBlt(mem_dc, 0, 0, width, 1, screen_dc, x_start, y, SRCCOPY | CAPTUREBLT);
    const auto* px = static_cast<const uint8_t*>(bits);
    int min_lum = 255;
    int max_lum = 0;
    for (int i = 0; i < width; ++i) {
      int lum = (px[i * 4 + 2] + px[i * 4 + 1] + px[i * 4 + 0]) / 3;
      min_lum = (std::min)(min_lum, lum);
      max_lum = (std::max)(max_lum, lum);
    }
    SelectObject(mem_dc, old_obj);
    DeleteObject(dib);
    DeleteDC(mem_dc);
    ReleaseDC(nullptr, screen_dc);
    return ok ? (max_lum - min_lum) : -1;
  };

  InvalidateRect(bg_hwnd, nullptr, FALSE);
  UpdateWindow(bg_hwnd);
  pump_and_flush();
  pump_and_flush();

  // Rest capsule [214..605]; sample x=610..624 (outside right edge, sharp 4px stripes)
  ASSERT_EQ(
      gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(owner), 1, 214, 230, 391, 83, 12, 12.5f, 1.0f).code,
      0);
  uint8_t active = 0;
  int32_t bl = 0, bt = 0, bw = 0, bh = 0;
  float bs = 0.0f;
  ASSERT_EQ(
      gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
      0);
  ASSERT_EQ(active, 1);
  pump_and_flush();
  pump_and_flush();

  const int pre_expand_range = measure_lum_range(610, 624, 271);

  // Expanded capsule [182..637]; verify synchronized HRGN, stationary mag_hwnd, clean update rect,
  // and (when desktop BitBlt is available) immediate blurred pixels in the newly exposed right zone.
  ASSERT_EQ(
      gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(owner), 1, 182, 230, 455, 83, 12, 12.5f, 1.0f).code,
      0);
  ASSERT_EQ(
      gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
      0);
  ASSERT_EQ(active, 1);
  EXPECT_EQ(bl, 183);
  EXPECT_EQ(bw, 453);
  pump_and_flush();
  pump_and_flush();

  HWND blur_hwnd = nullptr;
  for (HWND cur = GetWindow(owner, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
    wchar_t cls[64]{};
    GetClassNameW(cur, cls, 64);
    if (wcscmp(cls, L"GGShellBackdropBlurWnd") == 0 && IsWindowVisible(cur)) {
      blur_hwnd = cur;
      break;
    }
  }
  ASSERT_NE(blur_hwnd, nullptr);
  RECT blur_rc{};
  ASSERT_TRUE(GetWindowRect(blur_hwnd, &blur_rc));
  const bool is_dxgi = (GetWindowLongW(blur_hwnd, GWL_EXSTYLE) & WS_EX_NOREDIRECTIONBITMAP) != 0;
  if (is_dxgi) {
    EXPECT_LE(blur_rc.left, 183);
    EXPECT_GE(blur_rc.right, 183 + 453);
    const LONG_PTR blur_ex = GetWindowLongPtrW(blur_hwnd, GWL_EXSTYLE);
    EXPECT_EQ(blur_ex & (WS_EX_LAYERED | WS_EX_TRANSPARENT), WS_EX_LAYERED | WS_EX_TRANSPARENT);
    EXPECT_EQ(SendMessageW(blur_hwnd, WM_NCHITTEST, 0, 0), HTTRANSPARENT);
    DWORD aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &aff));
    EXPECT_EQ(aff, 0u);
    DWORD owner_aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(owner, &owner_aff));
    EXPECT_EQ(owner_aff, 0u);

    ASSERT_EQ(gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(owner), 0, 0, 0, 0, 0, 0, 0.0f, 1.0f).code, 0);
    ASSERT_EQ(
        gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
        0);
    EXPECT_EQ(active, 0);
  } else {
    RECT rgn_rc{};
    ASSERT_NE(GetWindowRgnBox(blur_hwnd, &rgn_rc), ERROR);
    EXPECT_LE(blur_rc.left + rgn_rc.left, 183);
    EXPECT_GE(blur_rc.left + rgn_rc.right, 183 + 453);

    HWND mag_hwnd = FindWindowExW(blur_hwnd, nullptr, L"Magnifier", nullptr);
    ASSERT_NE(mag_hwnd, nullptr);
    EXPECT_TRUE(IsWindowVisible(mag_hwnd));
    EXPECT_FALSE(GetUpdateRect(mag_hwnd, nullptr, FALSE));

    if (pre_expand_range >= 0) {
      EXPECT_GT(pre_expand_range, 150);
      const int post_expand_range = measure_lum_range(610, 624, 271);
      EXPECT_GE(post_expand_range, 0);
      EXPECT_LT(post_expand_range, 80);
    }
  }

  DestroyWindow(owner);
  DestroyWindow(bg_hwnd);
}

TEST(ShellCoreS2, CompanionBackdropBlurMultiRectLifecycleAndBoundingState) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestBlurMultiRectOwnerWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestBlurMultiRectOwnerWnd",
      L"BlurMultiRectOwner",
      WS_POPUP,
      100,
      100,
      400,
      560,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 100, 100, 400, 560, 1, 1).code, 0);

  const GgRegionRect rects[3] = {
      {120, 120, 148, 68, 34},
      {280, 120, 148, 148, 30},
      {120, 200, 68, 68, 34},
  };
  ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(hwnd), 1, rects, 3, 12.5f, 1.2f).code, 0);

  uint8_t active = 0;
  int32_t b_left = 0, b_top = 0, b_width = 0, b_height = 0;
  float b_sigma = 0.0f;
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  EXPECT_EQ(active, 1);
  EXPECT_EQ(b_left, 121);
  EXPECT_EQ(b_top, 121);
  EXPECT_EQ(b_width, 306);
  EXPECT_EQ(b_height, 146);
  EXPECT_NEAR(b_sigma, 12.5f, 0.01f);

  // Verify the companion blur window itself is clipped to the exact rounded-tile union (no 12 px raw-magnifier bleed).
  HWND blur_hwnd = nullptr;
  for (HWND cur = GetWindow(hwnd, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
    wchar_t cls[64]{};
    if (GetClassNameW(cur, cls, 64) > 0 && wcscmp(cls, L"GGShellBackdropBlurWnd") == 0) {
      blur_hwnd = cur;
      break;
    }
  }
  ASSERT_NE(blur_hwnd, nullptr);
  RECT blur_rc{};
  ASSERT_TRUE(GetWindowRect(blur_hwnd, &blur_rc));
  const bool is_dxgi = (GetWindowLongW(blur_hwnd, GWL_EXSTYLE) & WS_EX_NOREDIRECTIONBITMAP) != 0;
  if (is_dxgi) {
    EXPECT_TRUE(IsWindowVisible(blur_hwnd));
    EXPECT_LE(blur_rc.left, 121);
    EXPECT_LE(blur_rc.top, 121);
    EXPECT_GE(blur_rc.right, 427);
    EXPECT_GE(blur_rc.bottom, 267);
    const LONG_PTR blur_ex = GetWindowLongPtrW(blur_hwnd, GWL_EXSTYLE);
    EXPECT_EQ(blur_ex & (WS_EX_LAYERED | WS_EX_TRANSPARENT), WS_EX_LAYERED | WS_EX_TRANSPARENT);
    EXPECT_EQ(SendMessageW(blur_hwnd, WM_NCHITTEST, 0, 0), HTTRANSPARENT);
    DWORD aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &aff));
    EXPECT_EQ(aff, 0u);
    DWORD owner_aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(hwnd, &owner_aff));
    EXPECT_EQ(owner_aff, 0u);
  } else {
    HRGN win_rgn = CreateRectRgn(0, 0, 0, 0);
    ASSERT_NE(win_rgn, nullptr);
    ASSERT_NE(GetWindowRgn(blur_hwnd, win_rgn), ERROR);
    RECT box{};
    ASSERT_NE(GetRgnBox(win_rgn, &box), 0);
    EXPECT_EQ(blur_rc.left + box.left, 121);
    EXPECT_EQ(blur_rc.top + box.top, 121);
    EXPECT_EQ(blur_rc.left + box.right, 427);
    EXPECT_EQ(blur_rc.top + box.bottom, 267);
    auto screen_in_rgn = [&](int sx, int sy) -> bool {
      return PtInRegion(win_rgn, sx - blur_rc.left, sy - blur_rc.top) != FALSE;
    };
    EXPECT_FALSE(screen_in_rgn(160, 117));  // gap above tiles
    EXPECT_FALSE(screen_in_rgn(274, 150));  // inter-tile horizontal gap
    EXPECT_FALSE(screen_in_rgn(122, 122));  // clipped outside top-left rounded corner
    EXPECT_TRUE(screen_in_rgn(190, 154));   // inside tile 0
    EXPECT_TRUE(screen_in_rgn(350, 190));   // inside tile 1
    EXPECT_TRUE(screen_in_rgn(154, 234));   // inside tile 2
    DeleteObject(win_rgn);
  }

  ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(hwnd), 0, nullptr, 0, 0.0f, 1.0f).code, 0);
  ASSERT_EQ(gg_get_window_backdrop_blur_state(
                reinterpret_cast<intptr_t>(hwnd), &active, &b_left, &b_top, &b_width, &b_height, &b_sigma)
                .code,
            0);
  EXPECT_EQ(active, 0);

  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, DampedSpringEvaluatesJellyOvershootAndCloakedOpenAnimLifecycle) {
  float x0 = 0.0f, v0 = 0.0f;
  gg::eval_damped_spring(0.66f, 1.0f, 240.0f, 16.2f, 1.25f, 0.0f, x0, v0);
  EXPECT_NEAR(x0, 0.66f, 1e-4f);
  EXPECT_NEAR(v0, 0.0f, 1e-4f);

  // Heavy underdamped popover Y spring must overshoot past 1.0, linger smoothly past 0.35s, and decay cleanly by 0.82s.
  float peak_x = 0.0f;
  for (int i = 1; i <= 40; ++i) {
    const float t = static_cast<float>(i) * 0.01f;
    float xt = 0.0f, vt = 0.0f;
    gg::eval_damped_spring(0.66f, 1.0f, 240.0f, 16.2f, 1.25f, t, xt, vt);
    EXPECT_TRUE(std::isfinite(xt));
    EXPECT_TRUE(std::isfinite(vt));
    if (xt > peak_x) peak_x = xt;
  }
  EXPECT_GT(peak_x, 1.04f);

  float slow_x = 0.0f, slow_v = 0.0f;
  gg::eval_damped_spring(0.66f, 1.0f, 240.0f, 16.2f, 1.25f, 0.35f, slow_x, slow_v);
  EXPECT_GT(slow_x, 1.015f);

  float end_x = 0.0f, end_v = 0.0f;
  gg::eval_damped_spring(0.66f, 1.0f, 240.0f, 16.2f, 1.25f, 0.82f, end_x, end_v);
  EXPECT_NEAR(end_x, 1.0f, 0.015f);

  // Reverse-jelly close cubic-bezier evaluator must match endpoints, remain monotonic, and have finite derivatives.
  float bz0 = -1.0f, bzd0 = 0.0f;
  gg::eval_cubic_bezier(0.36f, 0.02f, 0.24f, 1.0f, 0.0f, bz0, bzd0);
  EXPECT_NEAR(bz0, 0.0f, 1e-4f);
  EXPECT_TRUE(std::isfinite(bzd0));

  float prev_bz = bz0;
  for (int i = 1; i <= 10; ++i) {
    const float tn = static_cast<float>(i) * 0.1f;
    float bz = 0.0f, bzd = 0.0f;
    gg::eval_cubic_bezier(0.36f, 0.02f, 0.24f, 1.0f, tn, bz, bzd);
    EXPECT_TRUE(std::isfinite(bz));
    EXPECT_TRUE(std::isfinite(bzd));
    EXPECT_GE(bz, prev_bz - 1e-5f);
    prev_bz = bz;
  }
  EXPECT_NEAR(prev_bz, 1.0f, 1e-4f);

  // Critical and overdamped inputs must never produce NaN/Inf.
  float crit_x = 0.0f, crit_v = 0.0f;
  gg::eval_damped_spring(0.8f, 1.0f, 400.0f, 40.0f, 1.0f, 0.15f, crit_x, crit_v);
  EXPECT_TRUE(std::isfinite(crit_x));
  EXPECT_TRUE(std::isfinite(crit_v));
  EXPECT_GT(crit_x, 0.8f);
  EXPECT_LE(crit_x, 1.001f);

  float over_x = 0.0f, over_v = 0.0f;
  gg::eval_damped_spring(0.8f, 1.0f, 400.0f, 60.0f, 1.0f, 0.15f, over_x, over_v);
  EXPECT_TRUE(std::isfinite(over_x));
  EXPECT_TRUE(std::isfinite(over_v));
  EXPECT_GT(over_x, 0.8f);
  EXPECT_LE(over_x, 1.001f);

  // Cloaked owner parks companion hidden, then gg_play_window_backdrop_open_animation runs cleanly.
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestCloakedAnimOwnerWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestCloakedAnimOwnerWnd",
      L"CloakedAnimOwner",
      WS_POPUP,
      120,
      120,
      360,
      440,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(hwnd), 120, 120, 360, 440, 1, 1).code, 0);

  const GgRegionRect rects[2] = {
      {136, 136, 148, 68, 34},
      {296, 136, 148, 68, 34},
  };
  ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(hwnd), 1, rects, 2, 12.5f, 1.2f).code, 0);

  ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(hwnd), 0).code, 0);
  GgBackdropOpenAnim anim{};
  anim.spring_enabled = 1;
  anim.origin_x_norm = 0.88f;
  anim.origin_y_norm = 0.0f;
  anim.initial_scale_x = 0.80f;
  anim.initial_scale_y = 0.66f;
  anim.initial_offset_y_px = -8.0f;
  anim.stiffness_x = 275.0f;
  anim.damping_x = 18.8f;
  anim.mass_x = 1.15f;
  anim.stiffness_y = 240.0f;
  anim.damping_y = 16.2f;
  anim.mass_y = 1.25f;
  anim.opacity_duration_sec = 0.14f;
  ASSERT_EQ(gg_play_window_backdrop_open_animation(reinterpret_cast<intptr_t>(hwnd), &anim).code, 0);
  ASSERT_EQ(gg_play_window_backdrop_open_animation(reinterpret_cast<intptr_t>(hwnd), nullptr).code, 0);

  GgBackdropCloseAnim close_anim{};
  close_anim.scale_enabled = 1;
  close_anim.origin_x_norm = 0.88f;
  close_anim.origin_y_norm = 0.0f;
  close_anim.target_scale_x = 0.80f;
  close_anim.target_scale_y = 0.66f;
  close_anim.target_offset_y_px = -8.0f;
  close_anim.duration_sec = 0.22f;
  close_anim.opacity_duration_sec = 0.19f;
  ASSERT_EQ(gg_play_window_backdrop_close_animation(reinterpret_cast<intptr_t>(hwnd), &close_anim).code, 0);
  ASSERT_EQ(gg_play_window_backdrop_close_animation(reinterpret_cast<intptr_t>(hwnd), nullptr).code, 0);

  ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(hwnd), 0, nullptr, 0, 0.0f, 1.0f).code, 0);
  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, CompanionBackdropBlurStaysHiddenWhileOwnerCloakedUntilOpenAnimation) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestCloakedCycleOwnerWnd";
  RegisterClassExW(&wc);

  HWND owner = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
      L"GGTestCloakedCycleOwnerWnd",
      L"CloakedCycleOwner",
      WS_POPUP,
      140,
      140,
      360,
      360,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(owner, nullptr);
  SetLayeredWindowAttributes(owner, 0, 0, LWA_ALPHA);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(owner), 1).code, 0);

  const GgRegionRect rects[1] = {{160, 160, 220, 220, 20}};
  GgBackdropOpenAnim anim{};
  anim.spring_enabled = 1;
  anim.origin_x_norm = 0.22f;
  anim.origin_y_norm = 0.0f;
  anim.initial_scale_x = 0.84f;
  anim.initial_scale_y = 0.74f;
  anim.initial_offset_y_px = -6.0f;
  anim.stiffness_x = 320.0f;
  anim.damping_x = 20.5f;
  anim.mass_x = 1.08f;
  anim.stiffness_y = 280.0f;
  anim.damping_y = 17.8f;
  anim.mass_y = 1.15f;
  anim.opacity_duration_sec = 0.11f;

  for (int cycle = 0; cycle < 2; ++cycle) {
    ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(owner), 1).code, 0);
    ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(owner), 140, 140, 360, 360, 1, 1).code, 0);
    ASSERT_EQ(
        gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(owner), 1, rects, 1, 12.5f, 1.2f).code,
        0);

    uint8_t active = 0;
    int32_t bl = 0, bt = 0, bw = 0, bh = 0;
    float bs = 0.0f;
    ASSERT_EQ(
        gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
        0);
    EXPECT_EQ(active, 1);
    EXPECT_NE(gg::get_backdrop_blur_hwnd(owner), nullptr);

    ASSERT_EQ(gg_set_window_cloaked(reinterpret_cast<intptr_t>(owner), 0).code, 0);
    ASSERT_EQ(gg_play_window_backdrop_open_animation(reinterpret_cast<intptr_t>(owner), &anim).code, 0);

    ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(owner), 0, nullptr, 0, 0.0f, 1.0f).code, 0);
    ASSERT_EQ(
        gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
        0);
    EXPECT_EQ(active, 0);
    EXPECT_EQ(gg::get_backdrop_blur_hwnd(owner), nullptr);
  }

  DestroyWindow(owner);
}

TEST(ShellCoreS2, LiquidGlassD3D11ShaderRefractsRimBlursCenterAndClipsAlpha) {
  gg::LiquidGlassD3D11Runtime rt;
  ASSERT_TRUE(rt.init(false));

  const int32_t w = 240;
  const int32_t h = 160;
  std::vector<uint32_t> src(static_cast<size_t>(w * h));
  for (int32_t y = 0; y < h; ++y) {
    for (int32_t x = 0; x < w; ++x) {
      // High-contrast 4 px vertical stripes modulated by diagonal gradient
      const uint32_t stripe = ((x / 4) % 2 == 0) ? 235u : 25u;
      const uint32_t r = (std::min)(255u, stripe / 2 + static_cast<uint32_t>((x * 120) / w));
      const uint32_t g = (std::min)(255u, stripe / 2 + static_cast<uint32_t>((y * 120) / h));
      const uint32_t b = stripe;
      src[static_cast<size_t>(y * w + x)] = (0xffu << 24) | (r << 16) | (g << 8) | b;
    }
  }

  gg::LiquidGlassRenderParams params;
  params.origin_x = 0;
  params.origin_y = 0;
  params.width = w;
  params.height = h;
  params.sigma_px = 4.2f;
  params.saturation = 1.45f;
  params.rects.push_back(gg::LiquidGlassTileRect{40.0f, 40.0f, 160.0f, 80.0f, 32.0f});

  params.refraction_strength = 1.0f;
  std::vector<uint32_t> refracted;
  ASSERT_TRUE(rt.render_offscreen_test(src.data(), w, h, params, refracted));
  ASSERT_EQ(refracted.size(), src.size());

  params.refraction_strength = 0.0f;
  std::vector<uint32_t> flat;
  ASSERT_TRUE(rt.render_offscreen_test(src.data(), w, h, params, flat));
  ASSERT_EQ(flat.size(), src.size());

  auto px_a = [&](const std::vector<uint32_t>& buf, int32_t x, int32_t y) -> int {
    return static_cast<int>((buf[static_cast<size_t>(y * w + x)] >> 24) & 0xffu);
  };
  auto px_lum = [&](const std::vector<uint32_t>& buf, int32_t x, int32_t y) -> int {
    const uint32_t p = buf[static_cast<size_t>(y * w + x)];
    return static_cast<int>(((p >> 16) & 0xffu) + ((p >> 8) & 0xffu) + (p & 0xffu)) / 3;
  };
  auto px_diff = [&](const std::vector<uint32_t>& a, const std::vector<uint32_t>& b, int32_t x, int32_t y) -> int {
    const uint32_t pa = a[static_cast<size_t>(y * w + x)];
    const uint32_t pb = b[static_cast<size_t>(y * w + x)];
    int dr = std::abs(static_cast<int>((pa >> 16) & 0xffu) - static_cast<int>((pb >> 16) & 0xffu));
    int dg = std::abs(static_cast<int>((pa >> 8) & 0xffu) - static_cast<int>((pb >> 8) & 0xffu));
    int db = std::abs(static_cast<int>(pa & 0xffu) - static_cast<int>(pb & 0xffu));
    return dr + dg + db;
  };

  // 1. Outside rounded corners must remain completely transparent.
  EXPECT_EQ(px_a(refracted, 42, 42), 0);
  EXPECT_EQ(px_a(refracted, 198, 118), 0);

  // 2. Center interior must be opaque and GPU-blurred (stripe variance much lower than input's ~210 range).
  int min_c = 255;
  int max_c = 0;
  for (int32_t x = 100; x <= 140; ++x) {
    EXPECT_EQ(px_a(refracted, x, 80), 255);
    const int lum = px_lum(refracted, x, 80);
    min_c = (std::min)(min_c, lum);
    max_c = (std::max)(max_c, lum);
  }
  EXPECT_LT(max_c - min_c, 60);

  // 3. Curved bevel rim must bend/brighten strongly vs flat control pass (refraction_strength = 0).
  int total_rim_diff = 0;
  for (int32_t x = 186; x <= 194; ++x) {
    EXPECT_EQ(px_a(refracted, x, 80), 255);
    total_rim_diff += px_diff(refracted, flat, x, 80);
  }
  EXPECT_GT(total_rim_diff, 80);

  // 4. Gradient continuity across q.x == 0 tangent boundaries (x = 88 and x = 152 at y = 48):
  // zero vertical square stripe seam on rounded pill upper/lower bevels.
  std::vector<uint32_t> smooth_bg(static_cast<size_t>(w * h), 0xff4477aau);
  params.refraction_strength = 1.0f;
  std::vector<uint32_t> smooth_out;
  ASSERT_TRUE(rt.render_offscreen_test(smooth_bg.data(), w, h, params, smooth_out));
  for (int32_t x = 80; x <= 96; ++x) {
    EXPECT_LT(std::abs(px_lum(smooth_out, x, 48) - px_lum(smooth_out, x - 1, 48)), 6);
  }
  for (int32_t x = 144; x <= 160; ++x) {
    EXPECT_LT(std::abs(px_lum(smooth_out, x, 48) - px_lum(smooth_out, x - 1, 48)), 6);
  }
}

TEST(ShellCoreS2, LiquidGlassD3D11AnimatedRectPreservesWorldPixelAlignmentWithoutSquishing) {
  gg::LiquidGlassD3D11Runtime rt;
  ASSERT_TRUE(rt.init(false));

  const int32_t w = 240;
  const int32_t h = 300;
  std::vector<uint32_t> src(static_cast<size_t>(w * h));
  for (int32_t y = 0; y < h; ++y) {
    const uint32_t px = (y < 200) ? 0xff143cdcu : 0xffff1414u;
    for (int32_t x = 0; x < w; ++x) {
      src[static_cast<size_t>(y * w + x)] = px;
    }
  }

  const std::vector<gg::LiquidGlassTileRect> base_rects = {
      gg::LiquidGlassTileRect{20.0f, 20.0f, 200.0f, 240.0f, 20.0f},
  };
  std::vector<gg::LiquidGlassTileRect> anim_rects;
  gg::compute_scaled_liquid_glass_rects(base_rects, 64.0f, 20.0f, 0.84f, 0.65f, 0.0f, anim_rects);
  ASSERT_EQ(anim_rects.size(), 1u);
  EXPECT_NEAR(anim_rects[0].height, 156.0f, 0.01f);

  gg::LiquidGlassRenderParams params;
  params.origin_x = 0;
  params.origin_y = 0;
  params.width = w;
  params.height = h;
  params.sigma_px = 6.0f;
  params.saturation = 1.25f;
  params.refraction_strength = 1.0f;
  params.rects = anim_rects;

  std::vector<uint32_t> scaled_out;
  ASSERT_TRUE(rt.render_offscreen_test(src.data(), w, h, params, scaled_out));
  ASSERT_EQ(scaled_out.size(), src.size());

  auto sample_rgba = [&](const std::vector<uint32_t>& buf, int32_t x, int32_t y) {
    const uint32_t p = buf[static_cast<size_t>(y * w + x)];
    return std::tuple<int, int, int, int>{
        static_cast<int>((p >> 16) & 0xffu),
        static_cast<int>((p >> 8) & 0xffu),
        static_cast<int>(p & 0xffu),
        static_cast<int>((p >> 24) & 0xffu),
    };
  };

  // Below animated bottom (y=176) but inside 100% menu height (y=260) must be transparent.
  auto [r_out, g_out, b_out, a_out] = sample_rgba(scaled_out, 120, 220);
  (void)r_out;
  (void)g_out;
  (void)b_out;
  EXPECT_EQ(a_out, 0);

  // Near animated bottom inside glass (y=155) must sample true blue world pixels, never squished red.
  auto [r_in, g_in, b_in, a_in] = sample_rgba(scaled_out, 120, 155);
  (void)g_in;
  EXPECT_EQ(a_in, 255);
  EXPECT_GT(b_in, r_in + 80);

  // At 1.0x full scale, y=230 lies over the red zone and must sample red.
  params.rects = base_rects;
  std::vector<uint32_t> full_out;
  ASSERT_TRUE(rt.render_offscreen_test(src.data(), w, h, params, full_out));
  auto [r_full, g_full, b_full, a_full] = sample_rgba(full_out, 120, 230);
  (void)g_full;
  EXPECT_EQ(a_full, 255);
  EXPECT_GT(r_full, b_full + 80);
}

TEST(ShellCoreS2, CompanionBackdropBlurUpdatesLiveWhenBackgroundChangesWithoutSelfCapture) {
  static COLORREF s_bg_color = RGB(255, 0, 0);
  s_bg_color = RGB(255, 0, 0);
  auto solid_wnd_proc = +[](HWND wnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (msg == WM_PAINT) {
      PAINTSTRUCT ps{};
      HDC dc = BeginPaint(wnd, &ps);
      RECT rc{};
      GetClientRect(wnd, &rc);
      HBRUSH br = CreateSolidBrush(s_bg_color);
      FillRect(dc, &rc, br);
      DeleteObject(br);
      EndPaint(wnd, &ps);
      return 0;
    }
    return DefWindowProcW(wnd, msg, wp, lp);
  };

  WNDCLASSEXW bg_wc{};
  bg_wc.cbSize = sizeof(bg_wc);
  bg_wc.lpfnWndProc = solid_wnd_proc;
  bg_wc.hInstance = GetModuleHandleW(nullptr);
  bg_wc.lpszClassName = L"GGTestLiveColorBgWnd";
  RegisterClassExW(&bg_wc);

  WNDCLASSEXW own_wc{};
  own_wc.cbSize = sizeof(own_wc);
  own_wc.lpfnWndProc = DefWindowProcW;
  own_wc.hInstance = GetModuleHandleW(nullptr);
  own_wc.lpszClassName = L"GGTestLiveBlurOwnerWnd";
  RegisterClassExW(&own_wc);

  HWND bg_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestLiveColorBgWnd",
      L"",
      WS_POPUP,
      180,
      180,
      200,
      200,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(bg_hwnd, nullptr);
  BOOL disable_trans = TRUE;
  DwmSetWindowAttribute(bg_hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &disable_trans, sizeof(disable_trans));

  HWND owner = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED,
      L"GGTestLiveBlurOwnerWnd",
      L"",
      WS_POPUP,
      180,
      180,
      400,
      240,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(owner, nullptr);
  DwmSetWindowAttribute(owner, DWMWA_TRANSITIONS_FORCEDISABLED, &disable_trans, sizeof(disable_trans));
  SetLayeredWindowAttributes(owner, 0, 0, LWA_ALPHA);
  ShowWindow(bg_hwnd, SW_SHOWNA);
  ShowWindow(owner, SW_SHOWNA);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(owner), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(owner), 180, 180, 400, 240, 1, 1).code, 0);

  auto pump_and_flush = []() {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    DwmFlush();
  };

  InvalidateRect(bg_hwnd, nullptr, FALSE);
  UpdateWindow(bg_hwnd);
  bool bg_ready = false;
  for (int i = 0; i < 10; ++i) {
    pump_and_flush();
    int bg_r = 0, bg_g = 0, bg_b = 0;
    if (gg::sample_composited_rgb_for_test(270, 270, {owner}, bg_r, bg_g, bg_b) && bg_r > 200) {
      bg_ready = true;
      break;
    }
  }
  ASSERT_TRUE(bg_ready);

  const GgRegionRect panel_rect[1] = {{200, 200, 140, 140, 16}};
  ASSERT_EQ(
      gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(owner), 1, panel_rect, 1, 12.5f, 1.2f).code,
      0);

  uint8_t active = 0;
  int32_t bl = 0, bt = 0, bw = 0, bh = 0;
  float bs = 0.0f;
  ASSERT_EQ(
      gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
      0);
  ASSERT_EQ(active, 1);

  HWND blur_hwnd = nullptr;
  for (HWND cur = GetWindow(owner, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
    wchar_t cls[64]{};
    GetClassNameW(cur, cls, 64);
    if (wcscmp(cls, L"GGShellBackdropBlurWnd") == 0 && IsWindowVisible(cur)) {
      blur_hwnd = cur;
      break;
    }
  }
  ASSERT_NE(blur_hwnd, nullptr);
  DWORD owner_aff = 99;
  EXPECT_TRUE(GetWindowDisplayAffinity(owner, &owner_aff));
  EXPECT_EQ(owner_aff, 0u);
  DWORD blur_aff = 99;
  EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &blur_aff));
  EXPECT_EQ(blur_aff, 0u);

  pump_and_flush();
  pump_and_flush();
  int r1 = 0, g1 = 0, b1 = 0;
  ASSERT_TRUE(gg::sample_composited_rgb_for_test(270, 270, {owner}, r1, g1, b1));
  EXPECT_GT(r1, g1 + 60);
  EXPECT_GT(r1, b1 + 60);

  // Repaint background to GREEN while the popover remains open (no second sync call).
  s_bg_color = RGB(0, 255, 0);
  InvalidateRect(bg_hwnd, nullptr, FALSE);
  UpdateWindow(bg_hwnd);
  for (int i = 0; i < 10; ++i) {
    pump_and_flush();
    Sleep(20);
  }

  EXPECT_TRUE(GetWindowDisplayAffinity(owner, &owner_aff));
  EXPECT_EQ(owner_aff, 0u);
  EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &blur_aff));
  EXPECT_EQ(blur_aff, 0u);

  int r2 = 0, g2 = 0, b2 = 0;
  ASSERT_TRUE(gg::sample_composited_rgb_for_test(270, 270, {owner}, r2, g2, b2));
  EXPECT_GT(g2, r2 + 60);
  EXPECT_GT(g2, b2 + 60);

  // Expand to 2 rects (submenu open) while repainting background to BLUE; verify live update & zero self-capture.
  s_bg_color = RGB(0, 0, 255);
  InvalidateRect(bg_hwnd, nullptr, FALSE);
  UpdateWindow(bg_hwnd);
  const GgRegionRect two_rects[2] = {
      {200, 200, 140, 140, 16},
      {352, 200, 140, 140, 16},
  };
  ASSERT_EQ(
      gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(owner), 1, two_rects, 2, 12.5f, 1.2f).code,
      0);
  for (int i = 0; i < 10; ++i) {
    pump_and_flush();
    Sleep(20);
  }
  int r3 = 0, g3 = 0, b3 = 0;
  ASSERT_TRUE(gg::sample_composited_rgb_for_test(270, 270, {owner}, r3, g3, b3));
  EXPECT_GT(b3, g3 + 60);
  EXPECT_GT(b3, r3 + 60);

  ASSERT_EQ(gg_sync_window_backdrop_blur_rects(reinterpret_cast<intptr_t>(owner), 0, nullptr, 0, 0.0f, 1.0f).code, 0);
  DestroyWindow(owner);
  DestroyWindow(bg_hwnd);
}

TEST(ShellCoreS2, DockHoverExpansionNeverCapturesOriginOrSelf) {
  auto solid_fill_proc = +[](HWND wnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (msg == WM_PAINT) {
      PAINTSTRUCT ps{};
      HDC dc = BeginPaint(wnd, &ps);
      RECT rc{};
      GetClientRect(wnd, &rc);
      const COLORREF color = static_cast<COLORREF>(GetWindowLongPtrW(wnd, GWLP_USERDATA));
      HBRUSH br = CreateSolidBrush(color);
      FillRect(dc, &rc, br);
      DeleteObject(br);
      EndPaint(wnd, &ps);
      return 0;
    }
    return DefWindowProcW(wnd, msg, wp, lp);
  };

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = solid_fill_proc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestDockHoverColorWnd";
  RegisterClassExW(&wc);

  HWND origin_green_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestDockHoverColorWnd", L"", WS_POPUP,
      0, 0, 1400, 220, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  ASSERT_NE(origin_green_hwnd, nullptr);
  SetWindowLongPtrW(origin_green_hwnd, GWLP_USERDATA, static_cast<LONG_PTR>(RGB(0, 255, 0)));

  HWND bg_blue_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestDockHoverColorWnd", L"", WS_POPUP,
      180, 840, 1100, 180, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  ASSERT_NE(bg_blue_hwnd, nullptr);
  SetWindowLongPtrW(bg_blue_hwnd, GWLP_USERDATA, static_cast<LONG_PTR>(RGB(16, 48, 220)));

  HWND owner = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestDockHoverColorWnd", L"", WS_POPUP,
      0, 820, 1920, 220, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  ASSERT_NE(owner, nullptr);
  SetWindowLongPtrW(owner, GWLP_USERDATA, static_cast<LONG_PTR>(RGB(255, 255, 255)));

  BOOL disable_trans = TRUE;
  for (HWND w : {origin_green_hwnd, bg_blue_hwnd, owner}) {
    DwmSetWindowAttribute(w, DWMWA_TRANSITIONS_FORCEDISABLED, &disable_trans, sizeof(disable_trans));
    ShowWindow(w, SW_SHOWNA);
  }

  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(owner), 1).code, 0);
  ASSERT_EQ(gg_position_window(reinterpret_cast<intptr_t>(owner), 0, 820, 1920, 220, 1, 1).code, 0);

  auto pump_and_flush = []() {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    DwmFlush();
  };

  for (HWND w : {origin_green_hwnd, bg_blue_hwnd, owner}) {
    InvalidateRect(w, nullptr, FALSE);
    UpdateWindow(w);
  }
  pump_and_flush();
  pump_and_flush();

  HWND first_blur_hwnd = nullptr;
  RECT first_blur_rc{};

  for (int i = 0; i < 10; ++i) {
    const int32_t w = 420 + i * 16;
    const int32_t x = 730 - w / 2;
    ASSERT_EQ(
        gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(owner), 1, x, 890, w, 80, 25, 12.5f, 1.15f).code,
        0);

    uint8_t active = 0;
    int32_t bl = 0, bt = 0, bw = 0, bh = 0;
    float bs = 0.0f;
    ASSERT_EQ(
        gg_get_window_backdrop_blur_state(reinterpret_cast<intptr_t>(owner), &active, &bl, &bt, &bw, &bh, &bs).code,
        0);
    ASSERT_EQ(active, 1);

    HWND blur_hwnd = nullptr;
    for (HWND cur = GetWindow(owner, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
      wchar_t cls[64]{};
      GetClassNameW(cur, cls, 64);
      if (wcscmp(cls, L"GGShellBackdropBlurWnd") == 0 && IsWindowVisible(cur)) {
        blur_hwnd = cur;
        break;
      }
    }
    ASSERT_NE(blur_hwnd, nullptr);
    RECT cur_rc{};
    ASSERT_TRUE(GetWindowRect(blur_hwnd, &cur_rc));
    if (i == 0) {
      first_blur_hwnd = blur_hwnd;
      first_blur_rc = cur_rc;
    } else {
      EXPECT_EQ(blur_hwnd, first_blur_hwnd);
      EXPECT_EQ(cur_rc.left, first_blur_rc.left);
      EXPECT_EQ(cur_rc.top, first_blur_rc.top);
      EXPECT_EQ(cur_rc.right, first_blur_rc.right);
      EXPECT_EQ(cur_rc.bottom, first_blur_rc.bottom);
    }

    DWORD owner_aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(owner, &owner_aff));
    EXPECT_EQ(owner_aff, 0u);
    DWORD blur_aff = 99;
    EXPECT_TRUE(GetWindowDisplayAffinity(blur_hwnd, &blur_aff));
    EXPECT_EQ(blur_aff, 0u);

    pump_and_flush();
    int r = 0, g = 0, b = 0;
    ASSERT_TRUE(gg::sample_composited_rgb_for_test(730, 930, {owner}, r, g, b));
    EXPECT_GT(b, r + 60) << "Frame " << i << " leaked non-blue pixel RGB=(" << r << "," << g << "," << b << ")";
    EXPECT_GT(b, g + 40) << "Frame " << i << " leaked bright/green pixel RGB=(" << r << "," << g << "," << b << ")";
  }

  ASSERT_EQ(gg_sync_window_backdrop_blur(reinterpret_cast<intptr_t>(owner), 0, 0, 0, 0, 0, 0, 0.0f, 1.0f).code, 0);
  DestroyWindow(owner);
  DestroyWindow(bg_blue_hwnd);
  DestroyWindow(origin_green_hwnd);
}

TEST(ShellCoreS1, ScreenRectCaptureReturnsValidPngOrGracefulError) {
  uint8_t* png = nullptr;
  uint32_t len = 0;
  int32_t w = 0, h = 0;
  double lum = -1.0, ms = 0.0;
  GgResult r = gg_capture_blurred_screen_rect_png(0, 0, 320, 240, 0.0f, &png, &len, &w, &h, &lum, &ms);
  if (r.code == 0) {
    ASSERT_NE(png, nullptr);
    ASSERT_GT(len, 64u);
    EXPECT_EQ(png[0], 0x89);
    EXPECT_EQ(png[1], 'P');
    EXPECT_EQ(png[2], 'N');
    EXPECT_EQ(png[3], 'G');
    EXPECT_GE(lum, 0.0);
    EXPECT_LE(lum, 1.0);
    gg_free_buffer(png);
  } else {
    EXPECT_EQ(png, nullptr);
    EXPECT_EQ(len, 0u);
  }
}

TEST(ShellCoreS3, LowLevelMenuKeyboardHookTogglesCleanly) {
  HookGuard guard;
  std::atomic<int> seen{0};
  auto cb = +[](uint32_t, uint32_t, uint8_t, uint8_t, uint8_t, uint8_t, uint8_t, const char*, void* ud) {
    reinterpret_cast<std::atomic<int>*>(ud)->fetch_add(1, std::memory_order_relaxed);
  };

  const intptr_t fg_before = gg_get_foreground_hwnd();
  GgResult r1 = gg_set_menu_keyboard_hook(1, 1, cb, &seen);
  ASSERT_EQ(r1.code, 0) << r1.message;
  EXPECT_EQ(gg_get_foreground_hwnd(), fg_before);

  GgResult r2 = gg_set_menu_keyboard_hook(0, 0, nullptr, nullptr);
  ASSERT_EQ(r2.code, 0) << r2.message;
}

TEST(ShellCoreS4, AppBarReservesAndRestoresWorkArea) {
  GgMonitorInfo* mons = nullptr;
  uint32_t count = 0;
  ASSERT_EQ(gg_get_monitors(&mons, &count).code, 0);
  ASSERT_GE(count, 1u);

  const GgMonitorInfo primary = mons[0];
  const int32_t orig_work_top = primary.work_top;
  const int32_t orig_work_bottom = primary.work_bottom;
  gg_free_monitors(mons);

  {
    AppBarGuard guard{9901};
    int32_t out_l = 0, out_t = 0, out_r = 0, out_b = 0;
    GgResult res = gg_appbar_set(
        9901,
        1,  // top
        primary.left,
        orig_work_top,
        primary.right,
        orig_work_top + 28,
        &out_l,
        &out_t,
        &out_r,
        &out_b);
    ASSERT_EQ(res.code, 0) << res.message;

    AppBarGuard bottom_guard{9902};
    GgResult res2 = gg_appbar_set(
        9902,
        3,  // bottom
        primary.left,
        orig_work_bottom - 40,
        primary.right,
        orig_work_bottom,
        &out_l,
        &out_t,
        &out_r,
        &out_b);
    ASSERT_EQ(res2.code, 0) << res2.message;

    Sleep(260);

    GgMonitorInfo* after = nullptr;
    uint32_t after_cnt = 0;
    ASSERT_EQ(gg_get_monitors(&after, &after_cnt).code, 0);
    EXPECT_GE(after[0].work_top, orig_work_top + 28);
    EXPECT_LE(after[0].work_bottom, orig_work_bottom - 40);
    gg_free_monitors(after);
  }

  GgMonitorInfo* restored = nullptr;
  uint32_t restored_cnt = 0;
  ASSERT_EQ(gg_get_monitors(&restored, &restored_cnt).code, 0);
  EXPECT_EQ(restored[0].work_top, orig_work_top);
  EXPECT_EQ(restored[0].work_bottom, orig_work_bottom);
  gg_free_monitors(restored);
}

TEST(ShellCoreS5, GuardianLaunchesFallbackAfterThreeCrashes) {
  const auto dir = exe_dir();
  const auto guardian_exe = dir / L"guardian.exe";
  const auto dummy_exe = dir / L"crash_dummy.exe";
  const auto marker = dir / L"guardian_fallback_marker.txt";

  ASSERT_TRUE(std::filesystem::exists(guardian_exe));
  ASSERT_TRUE(std::filesystem::exists(dummy_exe));
  std::error_code ec;
  std::filesystem::remove(marker, ec);

  std::wstring cmd = L"\"" + guardian_exe.wstring() + L"\" --no-taskbar-touch --max-crashes 3 --window-sec 60 --target \"" +
                     dummy_exe.wstring() + L"\" --target-args \"--crash\" --fallback \"" + dummy_exe.wstring() + L"\"";
  std::vector<wchar_t> cmd_mut(cmd.begin(), cmd.end());
  cmd_mut.push_back(L'\0');

  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  ASSERT_TRUE(CreateProcessW(nullptr, cmd_mut.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi));
  ASSERT_EQ(WaitForSingleObject(pi.hProcess, 10000), WAIT_OBJECT_0);
  DWORD exit_code = 0;
  GetExitCodeProcess(pi.hProcess, &exit_code);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
  EXPECT_EQ(exit_code, 2u);

  // Allow detached fallback process a brief moment to write marker.
  bool marker_found = false;
  for (int i = 0; i < 40; ++i) {
    if (std::filesystem::exists(marker)) {
      marker_found = true;
      break;
    }
    Sleep(50);
  }
  EXPECT_TRUE(marker_found);
  std::filesystem::remove(marker, ec);
}

TEST(ShellCoreS6, EnumeratesWindowsAndExtracts256pxIconPng) {
  const auto dummy_exe = exe_dir() / L"crash_dummy.exe";
  ASSERT_TRUE(std::filesystem::exists(dummy_exe));

  std::wstring cmd = L"\"" + dummy_exe.wstring() + L"\" --window-ms 1500";
  std::vector<wchar_t> cmd_mut(cmd.begin(), cmd.end());
  cmd_mut.push_back(L'\0');
  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  ASSERT_TRUE(CreateProcessW(nullptr, cmd_mut.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi));
  Sleep(250);

  GgWindowInfo* wins = nullptr;
  uint32_t count = 0;
  ASSERT_EQ(gg_enumerate_windows(&wins, &count).code, 0);
  bool found_dummy = false;
  intptr_t dummy_hwnd = 0;
  for (uint32_t i = 0; i < count; ++i) {
    if (std::string_view(wins[i].title).find("GGShell Test Window") != std::string_view::npos) {
      found_dummy = true;
      dummy_hwnd = wins[i].hwnd;
      break;
    }
  }
  gg_free_windows(wins);
  EXPECT_TRUE(found_dummy);
  if (dummy_hwnd != 0) {
    EXPECT_EQ(gg_close_window(dummy_hwnd).code, 0);
  }
  WaitForSingleObject(pi.hProcess, 2500);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);

  const auto cache_dir = std::filesystem::temp_directory_path() / L"ggshell_test_icons";
  std::error_code ec;
  std::filesystem::remove_all(cache_dir, ec);

  const auto u8_dir = cache_dir.u8string();
  const std::string dir_utf8(reinterpret_cast<const char*>(u8_dir.data()), u8_dir.size());
  char out_png[512]{};
  GgResult r = gg_extract_icon_png("", "C:\\Windows\\explorer.exe", 256, dir_utf8.c_str(), out_png, sizeof(out_png));
  ASSERT_EQ(r.code, 0) << r.message;
  const auto out_path = gg_test_path_from_utf8(out_png);
  EXPECT_TRUE(std::filesystem::exists(out_path));

  std::ifstream in(out_path, std::ios::binary);
  char sig[4]{};
  in.read(sig, 4);
  EXPECT_EQ(static_cast<uint8_t>(sig[0]), 0x89);
  EXPECT_EQ(sig[1], 'P');
  EXPECT_EQ(sig[2], 'N');
  EXPECT_EQ(sig[3], 'G');
  in.close();

  std::filesystem::remove_all(cache_dir, ec);
}

TEST(ShellCoreS6, ResolveCanonicalOwnerExeMapsSteamHelperAndPreservesRegularApps) {
  std::error_code ec;
  const auto root =
      std::filesystem::temp_directory_path() / L"ggshell_steam_helper_test_\u0418\u0433\u0440\u044b";
  std::filesystem::remove_all(root, ec);

  const auto steam_dir = root / L"Steam App";
  const auto cef_dir = steam_dir / L"bin" / L"cef" / L"cef.win64";
  std::filesystem::create_directories(cef_dir, ec);
  ASSERT_FALSE(ec);

  const auto steam_exe = steam_dir / L"steam.exe";
  const auto helper_exe = cef_dir / L"steamwebhelper.exe";
  const auto generic_app = root / L"MyApp.exe";
  const auto generic_helper = root / L"myhelper.exe";
  const auto chrome_exe = root / L"chrome.exe";
  const auto chrome_proxy = root / L"chrome_proxy.exe";

  for (const auto& f : {steam_exe, helper_exe, generic_app, generic_helper, chrome_exe, chrome_proxy}) {
    std::ofstream ofs(f, std::ios::binary);
    ASSERT_TRUE(ofs.is_open());
    ofs << "MZ";
  }

  // 1. steamwebhelper.exe without relaunch command resolves up to steam.exe
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(helper_exe.wstring(), L""),
      steam_exe.wstring());

  // 2. Quoted relaunch command with spaces and arguments
  const std::wstring quoted_cmd = L"\"" + steam_exe.wstring() + L"\" -silent";
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(helper_exe.wstring(), quoted_cmd),
      steam_exe.wstring());

  // 3. Unquoted relaunch command with spaces and arguments
  const std::wstring unquoted_cmd = steam_exe.wstring() + L" -silent";
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(helper_exe.wstring(), unquoted_cmd),
      steam_exe.wstring());

  // 4. Generic *helper.exe with valid relaunch command redirects to owner app
  const std::wstring generic_cmd = L"\"" + generic_app.wstring() + L"\" --open";
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(generic_helper.wstring(), generic_cmd),
      generic_app.wstring());

  // 5. Non-helper / browser PWA proxy must NOT be redirected
  const std::wstring pwa_cmd = L"\"" + chrome_proxy.wstring() + L"\" --profile-directory=Default --app-id=abc";
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(chrome_exe.wstring(), pwa_cmd),
      chrome_exe.wstring());
  EXPECT_EQ(
      gg::resolve_canonical_owner_exe(generic_helper.wstring(), pwa_cmd),
      generic_helper.wstring());

  // 6. Drop-path inspection of steamwebhelper.exe resolves to steam.exe with label "Steam"
  const auto u8_helper = helper_exe.u8string();
  const std::string helper_utf8(reinterpret_cast<const char*>(u8_helper.data()), u8_helper.size());
  const auto u8_steam = steam_exe.u8string();
  const std::string steam_utf8(reinterpret_cast<const char*>(u8_steam.data()), u8_steam.size());
  GgResolvedDropApp dropped{};
  ASSERT_EQ(gg_inspect_drop_path(helper_utf8.c_str(), &dropped).code, 0);
  EXPECT_EQ(dropped.is_pinnable_app, 1);
  EXPECT_STREQ(dropped.label, "Steam");
  EXPECT_STREQ(dropped.exe_path, steam_utf8.c_str());

  std::filesystem::remove_all(root, ec);
}

TEST(ShellCoreM2, IconFullBleedClassifierAndDockHelpersWorkSafely) {
  // 1. Solid opaque square -> full-bleed (1)
  std::vector<uint8_t> solid(64u * 64u * 4u, 255);
  EXPECT_EQ(gg_classify_icon_bgra_full_bleed(solid.data(), 64, 64), 1);

  // 2. Rounded squircle (transparent extreme 4px corners, solid center fill) -> full-bleed (1)
  std::vector<uint8_t> squircle(64u * 64u * 4u, 255);
  for (int y = 0; y < 64; ++y) {
    for (int x = 0; x < 64; ++x) {
      const bool outer_corner = (x < 4 || x >= 60) && (y < 4 || y >= 60);
      if (outer_corner) {
        squircle[(static_cast<size_t>(y) * 64u + static_cast<size_t>(x)) * 4u + 3u] = 0;
      }
    }
  }
  EXPECT_EQ(gg_classify_icon_bgra_full_bleed(squircle.data(), 64, 64), 1);

  // 3. Irregular small silhouette (center circle r=14, borders transparent) -> non-full-bleed (0)
  std::vector<uint8_t> silhouette(64u * 64u * 4u, 0);
  for (int y = 0; y < 64; ++y) {
    for (int x = 0; x < 64; ++x) {
      const int dx = x - 32;
      const int dy = y - 32;
      if (dx * dx + dy * dy <= 14 * 14) {
        const size_t idx = (static_cast<size_t>(y) * 64u + static_cast<size_t>(x)) * 4u;
        silhouette[idx + 0] = 200;
        silhouette[idx + 1] = 120;
        silhouette[idx + 2] = 60;
        silhouette[idx + 3] = 255;
      }
    }
  }
  EXPECT_EQ(gg_classify_icon_bgra_full_bleed(silhouette.data(), 64, 64), 0);

  // 4. HKCU open-at-login roundtrip cleanup
  const char* test_id = "ggshell-unit-test-pin-m2";
  uint8_t enabled = 1;
  ASSERT_EQ(gg_set_open_at_login(test_id, "C:\\Windows\\System32\\notepad.exe", "", "", 1).code, 0);
  ASSERT_EQ(gg_get_open_at_login(test_id, &enabled).code, 0);
  EXPECT_EQ(enabled, 1);
  ASSERT_EQ(gg_set_open_at_login(test_id, "", "", "", 0).code, 0);
  ASSERT_EQ(gg_get_open_at_login(test_id, &enabled).code, 0);
  EXPECT_EQ(enabled, 0);

  // 5. Taskbar pins & background app enumeration succeed without crashing
  GgTaskbarPin* pins = nullptr;
  uint32_t pin_count = 0;
  ASSERT_EQ(gg_enumerate_taskbar_pins(&pins, &pin_count).code, 0);
  gg_free_taskbar_pins(pins);

  GgBackgroundApp* bg = nullptr;
  uint32_t bg_count = 0;
  ASSERT_EQ(gg_enumerate_background_apps(&bg, &bg_count).code, 0);
  gg_free_background_apps(bg);
}

TEST(ShellCoreM3, SystemStatusLuminanceRecentAndOutsideClickWorkSafely) {
  double lum = -1.0;
  ASSERT_EQ(gg_sample_monitor_top_luminance(0, 24, &lum).code, 0);
  EXPECT_GE(lum, 0.0);
  EXPECT_LE(lum, 1.0);

  EXPECT_NE(gg_sample_monitor_top_luminance_zones(0, 24, 360, 360, nullptr).code, 0);
  GgTopLuminanceZones zones{-1.0, -1.0, -1.0};
  ASSERT_EQ(gg_sample_monitor_top_luminance_zones(0, 24, 360, 360, &zones).code, 0);
  EXPECT_GE(zones.overall, 0.0);
  EXPECT_LE(zones.overall, 1.0);
  EXPECT_GE(zones.left, 0.0);
  EXPECT_LE(zones.left, 1.0);
  EXPECT_GE(zones.right, 0.0);
  EXPECT_LE(zones.right, 1.0);

  {
    const int32_t w = 200;
    const int32_t h = 24;
    const uint32_t stride = static_cast<uint32_t>(w) * 4u;
    std::vector<uint8_t> black(static_cast<size_t>(h) * stride, 0);
    gg::StripLuminanceSample s_black{};
    gg::compute_bgra_strip_zone_luminance(black.data(), w, h, stride, 80, 80, s_black);
    EXPECT_NEAR(s_black.overall, 0.0, 1e-6);
    EXPECT_NEAR(s_black.left, 0.0, 1e-6);
    EXPECT_NEAR(s_black.right, 0.0, 1e-6);

    std::vector<uint8_t> white(static_cast<size_t>(h) * stride, 255);
    gg::StripLuminanceSample s_white{};
    gg::compute_bgra_strip_zone_luminance(white.data(), w, h, stride, 80, 80, s_white);
    EXPECT_NEAR(s_white.overall, 1.0, 1e-6);
    EXPECT_NEAR(s_white.left, 1.0, 1e-6);
    EXPECT_NEAR(s_white.right, 1.0, 1e-6);

    std::vector<uint8_t> split(static_cast<size_t>(h) * stride, 0);
    for (int32_t y = 0; y < h; ++y) {
      for (int32_t x = w / 2; x < w; ++x) {
        const size_t off = static_cast<size_t>(y) * stride + static_cast<size_t>(x) * 4u;
        split[off + 0] = 255;
        split[off + 1] = 255;
        split[off + 2] = 255;
        split[off + 3] = 255;
      }
    }
    gg::StripLuminanceSample s_split{};
    gg::compute_bgra_strip_zone_luminance(split.data(), w, h, stride, 80, 80, s_split);
    EXPECT_NEAR(s_split.overall, 0.5, 0.02);
    EXPECT_NEAR(s_split.left, 0.0, 1e-6);
    EXPECT_NEAR(s_split.right, 1.0, 1e-6);
  }

  GgSystemStatus status{};
  ASSERT_EQ(gg_query_system_status(&status).code, 0);
  EXPECT_GE(status.volume_level, 0.0f);
  EXPECT_LE(status.volume_level, 1.0f);
  EXPECT_NE(status.username[0], '\0');
  EXPECT_EQ(status.audio_devices_json[0], '[');

  GgRecentItem* recents = nullptr;
  uint32_t recent_count = 0;
  ASSERT_EQ(gg_enumerate_recent_items(&recents, &recent_count).code, 0);
  gg_free_recent_items(recents);

  // Outside click watch toggles on and off without crashing or hanging.
  ASSERT_EQ(gg_set_menu_outside_click_watch(1, nullptr, 0, nullptr, nullptr).code, 0);
  ASSERT_EQ(gg_set_menu_outside_click_watch(0, nullptr, 0, nullptr, nullptr).code, 0);

  // Unknown system actions & invalid shortcut targets fail safely.
  EXPECT_NE(gg_open_system_action("nonexistent-action", "").code, 0);
  EXPECT_NE(gg_send_shortcut_to_hwnd(0, 1, 0, 0, 0, 0).code, 0);
}

TEST(ShellCoreM4, TextScaleAndWallpaperPngCacheWork) {
  float text_scale = 0.0f;
  ASSERT_EQ(gg_get_text_scale_factor(&text_scale).code, 0);
  EXPECT_GE(text_scale, 1.0f);
  EXPECT_LE(text_scale, 2.25f);

  uint8_t* png1 = nullptr;
  uint32_t len1 = 0;
  int32_t w1 = 0;
  int32_t h1 = 0;
  double ms1 = 0.0;
  ASSERT_EQ(gg_capture_blurred_wallpaper_png(0, 16.0f, &png1, &len1, &w1, &h1, &ms1).code, 0);
  ASSERT_NE(png1, nullptr);

  uint8_t* png2 = nullptr;
  uint32_t len2 = 0;
  int32_t w2 = 0;
  int32_t h2 = 0;
  double ms2 = 0.0;
  ASSERT_EQ(gg_capture_blurred_wallpaper_png(0, 16.0f, &png2, &len2, &w2, &h2, &ms2).code, 0);
  ASSERT_NE(png2, nullptr);
  EXPECT_EQ(len1, len2);
  EXPECT_EQ(w1, w2);
  EXPECT_EQ(h1, h2);
  EXPECT_EQ(std::memcmp(png1, png2, len1), 0);

  ASSERT_EQ(gg_release_glass_gpu().code, 0);
  uint8_t* png3 = nullptr;
  uint32_t len3 = 0;
  int32_t w3 = 0;
  int32_t h3 = 0;
  double ms3 = 0.0;
  ASSERT_EQ(gg_capture_blurred_wallpaper_png(0, 16.0f, &png3, &len3, &w3, &h3, &ms3).code, 0);
  ASSERT_NE(png3, nullptr);
  EXPECT_EQ(len1, len3);
  EXPECT_EQ(std::memcmp(png1, png3, len1), 0);
  gg_free_buffer(png3);

  gg_free_buffer(png1);
  gg_free_buffer(png2);
}

TEST(ShellCoreM5, ShellAutostartAndGuardianCliWorkSafely) {
  // 1. Named HKCU\Run autostart roundtrip with isolated test value name.
  const char* val_name = "GGShell_M5UnitTest_Autostart";
  uint8_t enabled = 1;
  ASSERT_EQ(gg_set_shell_autostart(val_name, "C:\\Windows\\System32\\notepad.exe", "--desktop", 0).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 0);

  ASSERT_EQ(gg_set_shell_autostart(val_name, "C:\\Windows\\System32\\notepad.exe", "--desktop", 1).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 1);

  ASSERT_EQ(gg_set_shell_autostart(val_name, "", "", 0).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 0);

  // 2. guardian.exe --help and invalid numeric args return cleanly without crashing.
  const auto dir = exe_dir();
  const auto guardian_exe = dir / L"guardian.exe";
  const auto dummy_exe = dir / L"crash_dummy.exe";
  const auto marker = dir / L"guardian_fallback_marker.txt";
  ASSERT_TRUE(std::filesystem::exists(guardian_exe));
  ASSERT_TRUE(std::filesystem::exists(dummy_exe));

  auto run_proc = [](const std::wstring& cmdline) -> DWORD {
    std::vector<wchar_t> buf(cmdline.begin(), cmdline.end());
    buf.push_back(L'\0');
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    if (!CreateProcessW(nullptr, buf.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi)) {
      return 9999;
    }
    WaitForSingleObject(pi.hProcess, 8000);
    DWORD code = 9999;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return code;
  };

  EXPECT_EQ(run_proc(L"\"" + guardian_exe.wstring() + L"\" --help"), 0u);

  // Clean intentional target exit returns 0 even with malformed numeric flags.
  std::error_code ec;
  std::filesystem::remove(marker, ec);
  EXPECT_EQ(
      run_proc(
          L"\"" + guardian_exe.wstring() +
          L"\" --no-taskbar-touch --max-crashes notanumber --window-sec bad --target \"" +
          dummy_exe.wstring() + L"\""),
      0u);
  std::filesystem::remove(marker, ec);

  // 3. StartupApproved\Run disabled marker (0x03) overrides HKCU\Run and is cleared on re-enable.
  const char* approved_val_name = "GGShell_M5UnitTest_StartupApproved";
  const wchar_t* approved_val_w = L"GGShell_M5UnitTest_StartupApproved";
  ASSERT_EQ(gg_set_shell_autostart(approved_val_name, "C:\\Windows\\System32\\notepad.exe", "--desktop", 1).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(approved_val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 1);

  HKEY h_approved = nullptr;
  ASSERT_EQ(
      RegCreateKeyExW(
          HKEY_CURRENT_USER,
          L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run",
          0,
          nullptr,
          REG_OPTION_NON_VOLATILE,
          KEY_SET_VALUE,
          nullptr,
          &h_approved,
          nullptr),
      ERROR_SUCCESS);
  const BYTE disabled_blob[12] = {0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};
  ASSERT_EQ(RegSetValueExW(h_approved, approved_val_w, 0, REG_BINARY, disabled_blob, sizeof(disabled_blob)), ERROR_SUCCESS);
  RegCloseKey(h_approved);

  ASSERT_EQ(gg_get_shell_autostart(approved_val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 0);

  ASSERT_EQ(gg_set_shell_autostart(approved_val_name, "C:\\Windows\\System32\\notepad.exe", "--desktop", 1).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(approved_val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 1);

  ASSERT_EQ(gg_set_shell_autostart(approved_val_name, "", "", 0).code, 0);
  ASSERT_EQ(gg_get_shell_autostart(approved_val_name, &enabled).code, 0);
  EXPECT_EQ(enabled, 0);
}

TEST(ShellCoreS5, TaskbarFlagLifecycleAndIdempotentRestoreWorkSafely) {
  const auto tmp_dir = std::filesystem::temp_directory_path() / L"ggshell_taskbar_flag_test";
  std::error_code ec;
  std::filesystem::remove_all(tmp_dir, ec);
  const auto flag_path = tmp_dir / L"taskbar_hidden.flag";
  const auto u8_flag = flag_path.u8string();
  const std::string flag_utf8(reinterpret_cast<const char*>(u8_flag.data()), u8_flag.size());

  // Isolated desktop (no Shell_TrayWnd) or live desktop: flag is created atomically on hide
  // and cleared cleanly on repeated restore calls.
  ASSERT_EQ(gg_taskbar_set_hidden(1, flag_utf8.c_str()).code, 0);
  EXPECT_TRUE(std::filesystem::exists(flag_path));

  ASSERT_EQ(gg_taskbar_restore(flag_utf8.c_str()).code, 0);
  EXPECT_FALSE(std::filesystem::exists(flag_path));
  ASSERT_EQ(gg_taskbar_restore(flag_utf8.c_str()).code, 0);
  EXPECT_FALSE(std::filesystem::exists(flag_path));

  std::filesystem::remove_all(tmp_dir, ec);
}

TEST(ShellCoreM3, OpenFolderRejectsMissingOrDisallowedFolderKeys) {
  EXPECT_NE(gg_open_system_action("open-folder", nullptr).code, 0);
  EXPECT_NE(gg_open_system_action("open-folder", "").code, 0);
  EXPECT_NE(gg_open_system_action("open-folder", "not-allowed").code, 0);
}

TEST(ShellCoreS4, MaximizedAndFullscreenDetectionAndOverlayExclusion) {
  const auto dummy_exe = exe_dir() / L"crash_dummy.exe";
  ASSERT_TRUE(std::filesystem::exists(dummy_exe));

  auto launch_dummy = [&](const wchar_t* flag_and_ms) -> PROCESS_INFORMATION {
    std::wstring cmd = L"\"" + dummy_exe.wstring() + L"\" " + flag_and_ms;
    std::vector<wchar_t> cmd_mut(cmd.begin(), cmd.end());
    cmd_mut.push_back(L'\0');
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    PROCESS_INFORMATION pi{};
    EXPECT_TRUE(CreateProcessW(nullptr, cmd_mut.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi));
    return pi;
  };

  auto wait_and_close = [&](PROCESS_INFORMATION& pi) {
    if (pi.hProcess) {
      WaitForSingleObject(pi.hProcess, 6000);
      CloseHandle(pi.hThread);
      CloseHandle(pi.hProcess);
    }
  };

  uint8_t is_fs = 0;
  uint8_t is_max = 0;
  uint8_t is_d3d = 0;
  int32_t quns = 0;
  intptr_t fg = 0;

  // 1. Standard maximized window sets is_maximized == 1, is_fullscreen == 0
  {
    PROCESS_INFORMATION pi = launch_dummy(L"--maximized-ms 2500");
    Sleep(320);
    ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
    EXPECT_EQ(is_max, 1);
    EXPECT_EQ(is_fs, 0);
    EXPECT_EQ(is_d3d, 0);
    wait_and_close(pi);
    Sleep(80);
    ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
    EXPECT_EQ(is_max, 0);
  }

  // 2. Borderless fullscreen window sets is_fullscreen == 1
  {
    PROCESS_INFORMATION pi = launch_dummy(L"--fullscreen-ms 2500");
    Sleep(320);
    ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
    EXPECT_EQ(is_fs, 1);
    wait_and_close(pi);
    Sleep(80);
    ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
    EXPECT_EQ(is_fs, 0);
  }

  // 3. Normal small window sets both is_maximized == 0 and is_fullscreen == 0
  {
    PROCESS_INFORMATION pi = launch_dummy(L"--window-ms 1500");
    Sleep(320);
    ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
    EXPECT_EQ(is_max, 0);
    EXPECT_EQ(is_fs, 0);
    wait_and_close(pi);
  }
}

TEST(ShellCoreS4, ClampsMaximizedAndFloatingWindowsBelowTopMenuBarAndYieldsShadowTray) {
  // 1. Pure math: maximized window covering y = 0 is clamped below top_limit preserving DWM frame insets.
  {
    const RECT win_rc{-8, -8, 1928, 1088};
    const RECT frame_rc{0, 0, 1920, 1080};
    const RECT mon_rc{0, 0, 1920, 1080};
    const RECT work_rc{0, 24, 1920, 1080};
    const gg::ClampedWindowTarget t =
        gg::compute_clamped_window_rect(win_rc, frame_rc, mon_rc, work_rc, 24, true, true);
    EXPECT_TRUE(t.should_move);
    EXPECT_EQ(t.x, -8);
    EXPECT_EQ(t.y, 16);
    EXPECT_EQ(t.width, 1936);
    EXPECT_EQ(t.height, 1072);
  }

  // 2. Pure math: floating resizable window at y = 0 shifts down and shrinks bottom overflow.
  {
    const RECT win_rc{100, 0, 900, 1080};
    const RECT frame_rc{107, 0, 893, 1073};
    const RECT mon_rc{0, 0, 1920, 1080};
    const RECT work_rc{0, 24, 1920, 1080};
    const gg::ClampedWindowTarget t =
        gg::compute_clamped_window_rect(win_rc, frame_rc, mon_rc, work_rc, 24, false, true);
    EXPECT_TRUE(t.should_move);
    EXPECT_EQ(t.x, 100);
    EXPECT_EQ(t.y, 24);
    EXPECT_EQ(t.width, 800);
    EXPECT_EQ(t.height, 1063);
  }

  // 3. Pure math: already-below window and upper-monitor window are left untouched.
  {
    const RECT mon_rc{0, 0, 1920, 1080};
    const RECT work_rc{0, 24, 1920, 1080};
    const gg::ClampedWindowTarget below = gg::compute_clamped_window_rect(
        RECT{100, 40, 600, 500}, RECT{107, 40, 593, 493}, mon_rc, work_rc, 24, false, true);
    EXPECT_FALSE(below.should_move);

    const gg::ClampedWindowTarget upper_mon = gg::compute_clamped_window_rect(
        RECT{100, -400, 600, -100}, RECT{107, -400, 593, -107}, mon_rc, work_rc, 24, false, true);
    EXPECT_FALSE(upper_mon.should_move);
  }

  // 4. ScopedYieldShadowTray temporarily removes WS_EX_TOPMOST on our shadow Shell_TrayWnd and restores it.
  {
    ASSERT_EQ(gg_start_tray_monitor(nullptr, nullptr).code, 0);
    HWND shadow = FindWindowW(L"Shell_TrayWnd", nullptr);
    DWORD shadow_pid = 0;
    if (shadow) {
      GetWindowThreadProcessId(shadow, &shadow_pid);
    }
    if (shadow && IsWindow(shadow) && shadow_pid == GetCurrentProcessId()) {
      const LONG_PTR before_ex = GetWindowLongPtrW(shadow, GWL_EXSTYLE);
      EXPECT_NE(before_ex & WS_EX_TOPMOST, 0);
      {
        gg::ScopedYieldShadowTray yield_tray;
        const LONG_PTR during_ex = GetWindowLongPtrW(shadow, GWL_EXSTYLE);
        EXPECT_EQ(during_ex & WS_EX_TOPMOST, 0);
      }
      const LONG_PTR after_ex = GetWindowLongPtrW(shadow, GWL_EXSTYLE);
      EXPECT_NE(after_ex & WS_EX_TOPMOST, 0);
    }
    gg_stop_tray_monitor();
  }

  // 5. Live maximized window + ABE_TOP AppBar: stays is_maximized=1, is_fullscreen=0, and clamps below top_limit.
  const auto dummy_exe = exe_dir() / L"crash_dummy.exe";
  ASSERT_TRUE(std::filesystem::exists(dummy_exe));
  GgMonitorInfo* mons = nullptr;
  uint32_t count = 0;
  ASSERT_EQ(gg_get_monitors(&mons, &count).code, 0);
  ASSERT_GE(count, 1u);
  const GgMonitorInfo primary = mons[0];
  gg_free_monitors(mons);

  const int32_t target_top = primary.work_top + 28;
  AppBarGuard guard{9903};
  int32_t out_l = 0, out_t = 0, out_r = 0, out_b = 0;
  ASSERT_EQ(
      gg_appbar_set(9903, 1, primary.left, primary.work_top, primary.right, target_top, &out_l, &out_t, &out_r, &out_b)
          .code,
      0);

  std::wstring cmd = L"\"" + dummy_exe.wstring() + L"\" --maximized-ms 2200";
  std::vector<wchar_t> cmd_mut(cmd.begin(), cmd.end());
  cmd_mut.push_back(L'\0');
  STARTUPINFOW si{};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi{};
  ASSERT_TRUE(CreateProcessW(nullptr, cmd_mut.data(), nullptr, nullptr, FALSE, 0, nullptr, nullptr, &si, &pi));
  Sleep(350);

  HWND dummy_hwnd = nullptr;
  struct FindDummyCtx {
    DWORD pid;
    HWND hwnd;
  } find_ctx{pi.dwProcessId, nullptr};
  EnumWindows(
      [](HWND hwnd, LPARAM lp) -> BOOL {
        auto* ctx = reinterpret_cast<FindDummyCtx*>(lp);
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (pid == ctx->pid && IsWindowVisible(hwnd)) {
          ctx->hwnd = hwnd;
          return FALSE;
        }
        return TRUE;
      },
      reinterpret_cast<LPARAM>(&find_ctx));
  dummy_hwnd = find_ctx.hwnd;
  ASSERT_TRUE(dummy_hwnd != nullptr);

  uint8_t is_fs = 1, is_max = 0, is_d3d = 0;
  int32_t quns = 0;
  intptr_t fg = 0;
  ASSERT_EQ(gg_query_fullscreen_state_ex(0, &is_fs, &is_max, &is_d3d, &quns, &fg).code, 0);
  EXPECT_EQ(is_max, 1);
  EXPECT_EQ(is_fs, 0);

  gg::clamp_all_windows_below_top_appbars();
  Sleep(80);
  RECT frame_rc{};
  if (FAILED(DwmGetWindowAttribute(dummy_hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &frame_rc, sizeof(frame_rc)))) {
    GetWindowRect(dummy_hwnd, &frame_rc);
  }
  EXPECT_GE(frame_rc.top, target_top);

  WaitForSingleObject(pi.hProcess, 6000);
  CloseHandle(pi.hThread);
  CloseHandle(pi.hProcess);
}

TEST(ShellCoreS2, NonActivatingOverlayStripsResizeFrameAndClampsNcHitTest) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestNoResizeOverlayWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST,
      L"GGTestNoResizeOverlayWnd",
      L"NoResizeOverlay",
      WS_POPUP | WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX | WS_VISIBLE,
      100,
      100,
      480,
      24,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);

  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);

  const LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
  EXPECT_EQ(style & (WS_THICKFRAME | WS_MAXIMIZEBOX | WS_MINIMIZEBOX), 0);

  RECT rc{};
  ASSERT_TRUE(GetWindowRect(hwnd, &rc));
  EXPECT_EQ(SendMessageW(hwnd, WM_NCHITTEST, 0, MAKELPARAM(rc.left, rc.top)), HTCLIENT);
  EXPECT_EQ(SendMessageW(hwnd, WM_NCHITTEST, 0, MAKELPARAM(rc.right - 1, rc.bottom - 1)), HTCLIENT);

  EXPECT_EQ(SendMessageW(hwnd, WM_SYSCOMMAND, SC_SIZE, 0), 0);
  RECT after{};
  ASSERT_TRUE(GetWindowRect(hwnd, &after));
  EXPECT_EQ(after.left, rc.left);
  EXPECT_EQ(after.top, rc.top);
  EXPECT_EQ(after.right, rc.right);
  EXPECT_EQ(after.bottom, rc.bottom);

  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, FullWindowInteractiveOverlayNeverTurnsPassthrough) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestFullBarOverlayWnd";
  RegisterClassExW(&wc);

  POINT cur{};
  const bool have_cursor = (GetCursorPos(&cur) != FALSE);
  const int wx = (have_cursor && cur.x < 400) ? 500 : 20;
  const int wy = (have_cursor && cur.y < 300) ? 400 : 20;

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST,
      L"GGTestFullBarOverlayWnd",
      L"FullBarOverlay",
      WS_POPUP | WS_VISIBLE,
      wx,
      wy,
      320,
      24,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);

  int32_t l = 0, t = 0, r = 0, b = 0;
  uint8_t is_pt = 0;
  if (have_cursor) {
    // Partial 3px strip when cursor is outside must become click-through.
    GgRegionRect strip_rect{0, 0, 320, 3, 0};
    ASSERT_EQ(gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(hwnd), &strip_rect, 1).code, 0);
    ASSERT_EQ(gg_get_window_click_through_bounds(
                  reinterpret_cast<intptr_t>(hwnd), &l, &t, &r, &b, &is_pt).code,
              0);
    EXPECT_EQ(is_pt, 1);
    EXPECT_NE(GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT, 0);
  }

  // Full-window rect must stay interactive (not click-through) regardless of cursor position.
  GgRegionRect full_rect{0, 0, 320, 24, 0};
  ASSERT_EQ(gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(hwnd), &full_rect, 1).code, 0);
  ASSERT_EQ(gg_get_window_click_through_bounds(
                reinterpret_cast<intptr_t>(hwnd), &l, &t, &r, &b, &is_pt).code,
            0);
  EXPECT_EQ(is_pt, 0);
  EXPECT_EQ(GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT, 0);

  EXPECT_EQ(gg_clear_window_region(reinterpret_cast<intptr_t>(hwnd)).code, 0);
  DestroyWindow(hwnd);
}

TEST(ShellCoreS6, ActivateWindowRaisesBuriedNormalWindowAboveActive) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestActivateZOrderWnd";
  RegisterClassExW(&wc);

  HWND win_a = CreateWindowExW(
      0,
      L"GGTestActivateZOrderWnd",
      L"GGActivateTestA",
      WS_OVERLAPPEDWINDOW | WS_VISIBLE,
      120,
      120,
      360,
      240,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  HWND win_b = CreateWindowExW(
      0,
      L"GGTestActivateZOrderWnd",
      L"GGActivateTestB",
      WS_OVERLAPPEDWINDOW | WS_VISIBLE,
      140,
      140,
      360,
      240,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(win_a, nullptr);
  ASSERT_NE(win_b, nullptr);

  auto pump_briefly = []() {
    MSG msg{};
    for (int i = 0; i < 6; ++i) {
      while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }
      Sleep(25);
    }
  };

  auto is_above = [](HWND upper, HWND lower) -> bool {
    for (HWND cur = GetWindow(lower, GW_HWNDPREV); cur != nullptr; cur = GetWindow(cur, GW_HWNDPREV)) {
      if (cur == upper) return true;
    }
    return false;
  };

  SetWindowPos(win_b, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
  pump_briefly();
  ASSERT_TRUE(is_above(win_b, win_a));

  EXPECT_EQ(gg_activate_window(reinterpret_cast<intptr_t>(win_a)).code, 0);
  pump_briefly();
  EXPECT_FALSE(is_above(win_b, win_a));
  EXPECT_EQ(GetWindowLongPtrW(win_a, GWL_EXSTYLE) & WS_EX_TOPMOST, 0);

  ShowWindow(win_a, SW_MINIMIZE);
  SetWindowPos(win_b, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
  pump_briefly();

  EXPECT_EQ(gg_activate_window(reinterpret_cast<intptr_t>(win_a)).code, 0);
  pump_briefly();
  EXPECT_FALSE(IsIconic(win_a));
  EXPECT_FALSE(is_above(win_b, win_a));
  EXPECT_EQ(GetWindowLongPtrW(win_a, GWL_EXSTYLE) & WS_EX_TOPMOST, 0);

  DestroyWindow(win_b);
  DestroyWindow(win_a);
}

TEST(ShellCoreM3, ShowDesktopTogglesNormalWindowMinimizeAndRestore) {
  if (FindWindowW(L"Shell_TrayWnd", nullptr) != nullptr) {
    GTEST_SKIP() << "Live Explorer desktop detected; skipping Show Desktop minimize check";
  }

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestShowDesktopWnd";
  RegisterClassExW(&wc);

  HWND normal_hwnd = CreateWindowExW(
      0,
      L"GGTestShowDesktopWnd",
      L"NormalApp",
      WS_OVERLAPPEDWINDOW | WS_VISIBLE,
      120,
      120,
      360,
      240,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  HWND overlay_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestShowDesktopWnd",
      L"Overlay",
      WS_POPUP | WS_VISIBLE,
      0,
      0,
      400,
      24,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(normal_hwnd, nullptr);
  ASSERT_NE(overlay_hwnd, nullptr);

  auto pump_briefly = []() {
    MSG msg{};
    for (int i = 0; i < 6; ++i) {
      while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }
      Sleep(25);
    }
  };

  pump_briefly();
  ASSERT_FALSE(IsIconic(normal_hwnd));

  ASSERT_EQ(gg_open_system_action("show-desktop", "").code, 0);
  pump_briefly();
  EXPECT_TRUE(IsIconic(normal_hwnd));
  EXPECT_FALSE(IsIconic(overlay_hwnd));

  ASSERT_EQ(gg_open_system_action("show-desktop", "").code, 0);
  pump_briefly();
  EXPECT_FALSE(IsIconic(normal_hwnd));

  DestroyWindow(overlay_hwnd);
  DestroyWindow(normal_hwnd);
}

TEST(ShellCoreM2, InspectDropPathResolvesExeLnkUrlAndRejectsDocuments) {
  CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  const auto tmp_dir = std::filesystem::temp_directory_path() / L"ggshell_inspect_drop_test";
  std::error_code ec;
  std::filesystem::remove_all(tmp_dir, ec);
  std::filesystem::create_directories(tmp_dir, ec);

  auto to_u8 = [](const std::filesystem::path& p) {
    const auto u8 = p.u8string();
    return std::string(reinterpret_cast<const char*>(u8.data()), u8.size());
  };

  // 1. Direct .exe -> pinnable
  {
    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path("C:\\Windows\\System32\\notepad.exe", &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 1);
    EXPECT_STREQ(app.label, "Notepad");
    EXPECT_STREQ(app.exe_path, "C:\\Windows\\System32\\notepad.exe");
    EXPECT_STREQ(app.icon_source_path, "C:\\Windows\\System32\\notepad.exe");
  }

  // 2. Bare explorer.exe -> rejected (Finder is anchored at slot 0)
  {
    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path("C:\\Windows\\explorer.exe", &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 0);
  }

  // 3. .lnk pointing to notepad.exe -> pinnable with shortcut name & .lnk icon_source_path
  const auto lnk_exe = tmp_dir / L"My Блокнот.lnk";
  {
    Microsoft::WRL::ComPtr<IShellLinkW> sl;
    ASSERT_TRUE(SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&sl))));
    ASSERT_TRUE(SUCCEEDED(sl->SetPath(L"C:\\Windows\\System32\\notepad.exe")));
    ASSERT_TRUE(SUCCEEDED(sl->SetArguments(L"--test-arg")));
    Microsoft::WRL::ComPtr<IPersistFile> pf;
    ASSERT_TRUE(SUCCEEDED(sl.As(&pf)));
    ASSERT_TRUE(SUCCEEDED(pf->Save(lnk_exe.c_str(), TRUE)));

    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path(to_u8(lnk_exe).c_str(), &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 1);
    EXPECT_STREQ(app.label, "My Блокнот");
    EXPECT_STREQ(app.exe_path, "C:\\Windows\\System32\\notepad.exe");
    EXPECT_STREQ(app.args, "--test-arg");
    EXPECT_EQ(std::string(app.icon_source_path), to_u8(lnk_exe));
  }

  // 4. .txt document & .lnk pointing to .txt -> rejected
  const auto doc_path = tmp_dir / L"notes.txt";
  {
    std::ofstream out(doc_path);
    out << "hello";
  }
  {
    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path(to_u8(doc_path).c_str(), &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 0);
  }

  const auto lnk_doc = tmp_dir / L"ShortcutToDoc.lnk";
  {
    Microsoft::WRL::ComPtr<IShellLinkW> sl;
    ASSERT_TRUE(SUCCEEDED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&sl))));
    ASSERT_TRUE(SUCCEEDED(sl->SetPath(doc_path.c_str())));
    Microsoft::WRL::ComPtr<IPersistFile> pf;
    ASSERT_TRUE(SUCCEEDED(sl.As(&pf)));
    ASSERT_TRUE(SUCCEEDED(pf->Save(lnk_doc.c_str(), TRUE)));

    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path(to_u8(lnk_doc).c_str(), &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 0);
  }

  // 5. .url Steam shortcut -> pinnable with URL in exe_path and .url in icon_source_path
  const auto url_path = tmp_dir / L"Counter-Strike 2.url";
  {
    std::ofstream out(url_path);
    out << "[InternetShortcut]\nURL=steam://rungameid/730\n";
  }
  {
    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path(to_u8(url_path).c_str(), &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 1);
    EXPECT_STREQ(app.label, "Counter-Strike 2");
    EXPECT_STREQ(app.exe_path, "steam://rungameid/730");
    EXPECT_EQ(std::string(app.icon_source_path), to_u8(url_path));
  }

  // 6. Directory -> rejected
  {
    GgResolvedDropApp app{};
    ASSERT_EQ(gg_inspect_drop_path(to_u8(tmp_dir).c_str(), &app).code, 0);
    EXPECT_EQ(app.is_pinnable_app, 0);
  }

  std::filesystem::remove_all(tmp_dir, ec);
  CoUninitialize();
}

TEST(ShellCoreS2, OverlayPassthroughTracksExternalDragLeaveWhilePreservingInternalDrag) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGTestDragPassthroughWnd";
  RegisterClassExW(&wc);

  HWND hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestDragPassthroughWnd",
      L"DragPassthrough",
      WS_POPUP | WS_VISIBLE,
      100,
      100,
      300,
      120,
      nullptr,
      nullptr,
      GetModuleHandleW(nullptr),
      nullptr);
  ASSERT_NE(hwnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(hwnd), 1).code, 0);

  // Interactive capsule inside (100, 100) + [50, 20, 200x80] => screen [150..350, 120..200]
  GgRegionRect cap{50, 20, 200, 80, 20};
  ASSERT_EQ(gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(hwnd), &cap, 1).code, 0);

  auto query_pt = [&]() {
    int32_t l = 0, t = 0, r = 0, b = 0;
    uint8_t pt = 0;
    EXPECT_EQ(gg_get_window_click_through_bounds(reinterpret_cast<intptr_t>(hwnd), &l, &t, &r, &b, &pt).code, 0);
    return pt;
  };

  // External drag: mouse button down OUTSIDE capsule (20, 20), move INTO capsule (200, 160), then LEAVE (20, 20)
  gg::notify_overlay_passthrough_sync(20, 20, 2, 20, 20);
  EXPECT_EQ(query_pt(), 1);
  gg::notify_overlay_passthrough_sync(200, 160, 1, 20, 20);
  EXPECT_EQ(query_pt(), 0);
  gg::notify_overlay_passthrough_sync(20, 20, 1, 20, 20);
  EXPECT_EQ(query_pt(), 1);
  gg::notify_overlay_passthrough_sync(20, 20, 0, 20, 20);

  // Internal drag: mouse button down INSIDE capsule (200, 160), drag OUTSIDE (20, 20) -> stays interactive until mouse up
  gg::notify_overlay_passthrough_sync(200, 160, 2, 200, 160);
  EXPECT_EQ(query_pt(), 0);
  gg::notify_overlay_passthrough_sync(20, 20, 1, 200, 160);
  EXPECT_EQ(query_pt(), 0);
  gg::notify_overlay_passthrough_sync(20, 20, 0, 200, 160);
  EXPECT_EQ(query_pt(), 1);

  EXPECT_EQ(gg_clear_window_region(reinterpret_cast<intptr_t>(hwnd)).code, 0);
  DestroyWindow(hwnd);
}

TEST(ShellCoreS2, SyncWebviewDropTargetsPropagatesToMissingRenderChild) {
  struct MinimalDropTarget final : public IDropTarget {
    LONG ref_count = 1;
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
      if (!ppv) return E_POINTER;
      if (riid == IID_IUnknown || riid == IID_IDropTarget) {
        *ppv = static_cast<IDropTarget*>(this);
        AddRef();
        return S_OK;
      }
      *ppv = nullptr;
      return E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return static_cast<ULONG>(InterlockedIncrement(&ref_count)); }
    ULONG STDMETHODCALLTYPE Release() override {
      const LONG next = InterlockedDecrement(&ref_count);
      if (next == 0) delete this;
      return static_cast<ULONG>(next);
    }
    HRESULT STDMETHODCALLTYPE DragEnter(IDataObject*, DWORD, POINTL, DWORD* pdwEffect) override {
      if (pdwEffect) *pdwEffect = DROPEFFECT_COPY;
      return S_OK;
    }
    HRESULT STDMETHODCALLTYPE DragOver(DWORD, POINTL, DWORD* pdwEffect) override {
      if (pdwEffect) *pdwEffect = DROPEFFECT_COPY;
      return S_OK;
    }
    HRESULT STDMETHODCALLTYPE DragLeave() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE Drop(IDataObject*, DWORD, POINTL, DWORD* pdwEffect) override {
      if (pdwEffect) *pdwEffect = DROPEFFECT_COPY;
      return S_OK;
    }
  };

  const HRESULT ole_hr = OleInitialize(nullptr);
  ASSERT_TRUE(SUCCEEDED(ole_hr) || ole_hr == S_FALSE);

  HINSTANCE inst = GetModuleHandleW(nullptr);
  auto register_cls = [&](const wchar_t* name) {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = DefWindowProcW;
    wc.hInstance = inst;
    wc.lpszClassName = name;
    RegisterClassExW(&wc);
  };
  register_cls(L"GGTestOleRootWnd");
  register_cls(L"Chrome_WidgetWin_0");
  register_cls(L"Chrome_RenderWidgetHostHWND");

  HWND root = CreateWindowExW(0, L"GGTestOleRootWnd", L"Root", WS_POPUP, 0, 0, 200, 100, nullptr, nullptr, inst, nullptr);
  ASSERT_NE(root, nullptr);
  HWND w0 = CreateWindowExW(0, L"Chrome_WidgetWin_0", L"", WS_CHILD, 0, 0, 200, 100, root, nullptr, inst, nullptr);
  ASSERT_NE(w0, nullptr);
  HWND render = CreateWindowExW(0, L"Chrome_RenderWidgetHostHWND", L"", WS_CHILD, 0, 0, 200, 100, w0, nullptr, inst, nullptr);
  ASSERT_NE(render, nullptr);

  auto* target = new MinimalDropTarget();
  ASSERT_TRUE(SUCCEEDED(RegisterDragDrop(w0, target)));
  ASSERT_NE(GetPropW(w0, L"OleDropTargetInterface"), nullptr);
  ASSERT_EQ(GetPropW(render, L"OleDropTargetInterface"), nullptr);

  ASSERT_EQ(gg_sync_webview_drop_targets(reinterpret_cast<intptr_t>(root)).code, 0);
  EXPECT_EQ(GetPropW(render, L"OleDropTargetInterface"), GetPropW(w0, L"OleDropTargetInterface"));

  RevokeDragDrop(render);
  RevokeDragDrop(w0);
  target->Release();
  DestroyWindow(root);
  if (SUCCEEDED(ole_hr)) OleUninitialize();
}

TEST(ShellCoreM3, QuerySystemStatusPopulatesInputSourcesBluetoothAndAudioJson) {
  GgSystemStatus st{};
  ASSERT_EQ(gg_query_system_status(&st).code, 0);
  EXPECT_GT(std::strlen(st.username), 0u);
  EXPECT_GE(std::strlen(st.input_source_code), 2u);
  EXPECT_GT(std::strlen(st.input_source_name), 0u);
  EXPECT_EQ(st.input_sources_json[0], '[');
  EXPECT_EQ(st.bluetooth_devices_json[0], '[');
  EXPECT_EQ(st.audio_devices_json[0], '[');
  EXPECT_LE(st.brightness_percent, 100u);

  // Invalid window command rejects cleanly without crashing.
  EXPECT_NE(gg_window_command(0, 999).code, 0);
  EXPECT_NE(gg_set_keyboard_layout(0, 0).code, 0);
}

TEST(ShellCoreS3, GameDockHotkeyAndOverlayShieldLifecycle) {
  struct GameOverlayGuard {
    HWND dock_wnd = nullptr;
    HWND menubar_wnd = nullptr;
    ~GameOverlayGuard() {
      ClipCursor(nullptr);
      gg_set_game_dock_overlay(0, 0, 0);
      gg_set_game_dock_overlay_state_callback(nullptr, nullptr);
      gg_set_game_dock_hotkey(0, nullptr, nullptr);
      gg::notify_fullscreen_detection_state(false, nullptr);
      if (dock_wnd && IsWindow(dock_wnd)) {
        gg_clear_window_region(reinterpret_cast<intptr_t>(dock_wnd));
        DestroyWindow(dock_wnd);
      }
      if (menubar_wnd && IsWindow(menubar_wnd)) {
        gg_clear_window_region(reinterpret_cast<intptr_t>(menubar_wnd));
        DestroyWindow(menubar_wnd);
      }
    }
  } guard;

  HINSTANCE inst = GetModuleHandleW(nullptr);
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = inst;
  wc.lpszClassName = L"GGTestGameDockOwnerWnd";
  RegisterClassExW(&wc);

  guard.dock_wnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestGameDockOwnerWnd",
      L"MockDock",
      WS_POPUP | WS_VISIBLE,
      100,
      900,
      600,
      80,
      nullptr,
      nullptr,
      inst,
      nullptr);
  ASSERT_NE(guard.dock_wnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(guard.dock_wnd), 1).code, 0);
  ASSERT_EQ(
      gg_position_window(reinterpret_cast<intptr_t>(guard.dock_wnd), 100, 900, 600, 80, 1, 1).code,
      0);

  guard.menubar_wnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      L"GGTestGameDockOwnerWnd",
      L"MockMenuBar",
      WS_POPUP | WS_VISIBLE,
      0,
      0,
      1920,
      24,
      nullptr,
      nullptr,
      inst,
      nullptr);
  ASSERT_NE(guard.menubar_wnd, nullptr);
  ASSERT_EQ(gg_make_window_non_activating(reinterpret_cast<intptr_t>(guard.menubar_wnd), 1).code, 0);
  ASSERT_EQ(
      gg_position_window(reinterpret_cast<intptr_t>(guard.menubar_wnd), 0, 0, 1920, 24, 1, 1).code,
      0);
  ASSERT_EQ(gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(guard.menubar_wnd), nullptr, 0).code, 0);

  std::vector<uint8_t> states;
  auto state_cb = +[](uint8_t active, void* ud) {
    reinterpret_cast<std::vector<uint8_t>*>(ud)->push_back(active);
  };
  ASSERT_EQ(gg_set_game_dock_overlay_state_callback(state_cb, &states).code, 0);

  auto hotkey_cb = +[](void*) {};
  ASSERT_EQ(gg_set_game_dock_hotkey(1, hotkey_cb, nullptr).code, 0);

  // Fullscreen HWND cache helper rejects null/mismatched HWNDs and matches exact cached HWND.
  gg::notify_fullscreen_detection_state(true, guard.dock_wnd);
  EXPECT_TRUE(gg::is_last_detected_fullscreen_for_hwnd(guard.dock_wnd));
  EXPECT_FALSE(gg::is_last_detected_fullscreen_for_hwnd(nullptr));
  gg::notify_fullscreen_detection_state(false, guard.dock_wnd);
  EXPECT_FALSE(gg::is_last_detected_fullscreen_for_hwnd(guard.dock_wnd));

  // Simulate a game confining cursor into a small rectangle before pressing Ctrl+].
  RECT tiny_clip{10, 10, 110, 110};
  const BOOL clipped = ClipCursor(&tiny_clip);

  ASSERT_EQ(gg_set_game_dock_overlay(1, reinterpret_cast<intptr_t>(guard.dock_wnd), 0).code, 0);

  uint8_t active = 0;
  intptr_t saved_game = 0;
  ASSERT_EQ(gg_get_game_dock_overlay_state(&active, &saved_game).code, 0);
  EXPECT_EQ(active, 1);
  ASSERT_FALSE(states.empty());
  EXPECT_EQ(states.back(), 1);

  if (clipped) {
    RECT after_clip{};
    ASSERT_TRUE(GetClipCursor(&after_clip));
    EXPECT_GT(after_clip.right - after_clip.left, 200);
  }

  HWND shield = FindWindowW(L"GGShellGameInputShieldWnd", nullptr);
  ASSERT_NE(shield, nullptr);
  EXPECT_TRUE(IsWindowVisible(shield));
  EXPECT_NE(GetWindowLongPtrW(shield, GWL_EXSTYLE) & WS_EX_TOPMOST, 0);

  auto is_below = [shield](HWND above) {
    for (HWND cur = GetWindow(above, GW_HWNDNEXT); cur != nullptr;
         cur = GetWindow(cur, GW_HWNDNEXT)) {
      if (cur == shield) return true;
    }
    return false;
  };
  EXPECT_TRUE(is_below(guard.dock_wnd));
  EXPECT_TRUE(is_below(guard.menubar_wnd));

  ASSERT_EQ(gg_set_game_dock_overlay(0, reinterpret_cast<intptr_t>(guard.dock_wnd), 1).code, 0);
  ASSERT_EQ(gg_get_game_dock_overlay_state(&active, &saved_game).code, 0);
  EXPECT_EQ(active, 0);
  EXPECT_EQ(saved_game, 0);
  EXPECT_FALSE(IsWindowVisible(shield));
  EXPECT_EQ(states.back(), 0);
}

TEST(ShellCoreM5, TrayIconMonitorInterceptsShellNotifyIconGetRectAndClicks) {
  constexpr UINT kTestTrayCallbackMsg = WM_APP + 77;
  struct CallbackEvent {
    WPARAM wp;
    LPARAM lp;
  };
  static std::vector<CallbackEvent>* s_events = nullptr;
  std::vector<CallbackEvent> captured_events;
  s_events = &captured_events;

  auto test_wnd_proc = +[](HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (msg == kTestTrayCallbackMsg && s_events) {
      s_events->push_back(CallbackEvent{wp, lp});
      return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
  };

  struct TrayTestGuard {
    HWND owner_wnd = nullptr;
    HINSTANCE inst = GetModuleHandleW(nullptr);
    const wchar_t* cls_name = L"GGTestTrayOwnerWnd";
    bool registered = false;
    bool notify_added = false;
    NOTIFYICONDATAW nid{};
    ~TrayTestGuard() {
      if (notify_added) {
        Shell_NotifyIconW(NIM_DELETE, &nid);
      }
      gg_stop_tray_monitor();
      if (owner_wnd && IsWindow(owner_wnd)) {
        DestroyWindow(owner_wnd);
      }
      if (registered) {
        UnregisterClassW(cls_name, inst);
      }
      s_events = nullptr;
    }
  } guard;

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = test_wnd_proc;
  wc.hInstance = guard.inst;
  wc.lpszClassName = guard.cls_name;
  ASSERT_NE(RegisterClassExW(&wc), 0);
  guard.registered = true;

  guard.owner_wnd = CreateWindowExW(
      0,
      guard.cls_name,
      L"TrayOwnerTest",
      WS_OVERLAPPEDWINDOW,
      0,
      0,
      100,
      100,
      nullptr,
      nullptr,
      guard.inst,
      nullptr);
  ASSERT_NE(guard.owner_wnd, nullptr);

  std::atomic<uint64_t> change_calls{0};
  auto changed_cb = +[](uint64_t, void* ud) {
    reinterpret_cast<std::atomic<uint64_t>*>(ud)->fetch_add(1, std::memory_order_relaxed);
  };

  ASSERT_EQ(gg_start_tray_monitor(changed_cb, &change_calls).code, 0);

  HWND shadow_hwnd = FindWindowW(L"Shell_TrayWnd", nullptr);
  ASSERT_NE(shadow_hwnd, nullptr);
  DWORD shadow_pid = 0;
  GetWindowThreadProcessId(shadow_hwnd, &shadow_pid);
  EXPECT_EQ(shadow_pid, GetCurrentProcessId());
  // Explorer helper must never return GGShell's own shadow Shell_TrayWnd.
  EXPECT_NE(gg::find_explorer_shell_tray_hwnd(), shadow_hwnd);

  // {B6A27E51-3E49-4B18-9F80-8B9F2E1A0011}
  const GUID test_guid{
      0xB6A27E51u,
      0x3E49u,
      0x4B18u,
      {0x9Fu, 0x80u, 0x8Bu, 0x9Fu, 0x2Eu, 0x1Au, 0x00u, 0x11u}};

  guard.nid.cbSize = sizeof(NOTIFYICONDATAW);
  guard.nid.hWnd = guard.owner_wnd;
  guard.nid.uID = 42u;
  guard.nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_GUID;
  guard.nid.uCallbackMessage = kTestTrayCallbackMsg;
  guard.nid.hIcon = LoadIconW(nullptr, IDI_INFORMATION);
  wcscpy_s(guard.nid.szTip, L"GGTest Tray App");
  guard.nid.guidItem = test_guid;

  ASSERT_TRUE(Shell_NotifyIconW(NIM_ADD, &guard.nid));
  guard.notify_added = true;

  guard.nid.uVersion = NOTIFYICON_VERSION_4;
  ASSERT_TRUE(Shell_NotifyIconW(NIM_SETVERSION, &guard.nid));

  GgTrayIconInfo* icons = nullptr;
  uint32_t count = 0;
  ASSERT_EQ(gg_enumerate_tray_icons(&icons, &count).code, 0);
  ASSERT_NE(icons, nullptr);
  int found_idx = -1;
  for (uint32_t i = 0; i < count; ++i) {
    if (icons[i].owner_hwnd == reinterpret_cast<intptr_t>(guard.owner_wnd) &&
        icons[i].uid == 42u) {
      found_idx = static_cast<int>(i);
      break;
    }
  }
  ASSERT_GE(found_idx, 0);
  const auto& entry = icons[found_idx];
  EXPECT_STREQ(entry.tooltip, "GGTest Tray App");
  EXPECT_EQ(entry.version, static_cast<uint32_t>(NOTIFYICON_VERSION_4));
  EXPECT_EQ(entry.callback_message, kTestTrayCallbackMsg);
  ASSERT_NE(entry.icon_png, nullptr);
  ASSERT_GT(entry.icon_png_len, 8u);
  EXPECT_EQ(entry.icon_png[0], 0x89);
  EXPECT_EQ(entry.icon_png[1], 'P');
  EXPECT_EQ(entry.icon_png[2], 'N');
  EXPECT_EQ(entry.icon_png[3], 'G');

  const std::string icon_id(entry.id);
  gg_free_tray_icons(icons, count);
  icons = nullptr;
  count = 0;

  // Left click + right click forwarding at (512, 12) with rect (500, 0, 524, 24)
  ASSERT_EQ(gg_tray_icon_interact(icon_id.c_str(), 0, 512, 12, 500, 0, 524, 24).code, 0);
  ASSERT_EQ(gg_tray_icon_interact(icon_id.c_str(), 2, 512, 12, 500, 0, 524, 24).code, 0);

  MSG pump{};
  while (PeekMessageW(&pump, guard.owner_wnd, 0, 0, PM_REMOVE)) {
    TranslateMessage(&pump);
    DispatchMessageW(&pump);
  }

  bool saw_nin_select = false;
  bool saw_context_menu = false;
  for (const auto& ev : captured_events) {
    const WORD code = LOWORD(ev.lp);
    const WORD uid_hi = HIWORD(ev.lp);
    const int x = GET_X_LPARAM(ev.wp);
    const int y = GET_Y_LPARAM(ev.wp);
    if (code == NIN_SELECT && uid_hi == 42u && x == 512 && y == 12) {
      saw_nin_select = true;
    }
    if (code == WM_CONTEXTMENU && uid_hi == 42u && x == 512 && y == 12) {
      saw_context_menu = true;
    }
  }
  EXPECT_TRUE(saw_nin_select);
  EXPECT_TRUE(saw_context_menu);

  // Real Shell_NotifyIconGetRect must resolve the reported Menu Bar screen rect.
  NOTIFYICONIDENTIFIER ident{};
  ident.cbSize = sizeof(ident);
  ident.hWnd = guard.owner_wnd;
  ident.uID = 42u;
  ident.guidItem = test_guid;
  RECT got_rc{};
  EXPECT_EQ(Shell_NotifyIconGetRect(&ident, &got_rc), S_OK);
  EXPECT_EQ(got_rc.left, 500);
  EXPECT_EQ(got_rc.top, 0);
  EXPECT_EQ(got_rc.right, 524);
  EXPECT_EQ(got_rc.bottom, 24);

  // Modify tooltip
  guard.nid.uFlags = NIF_TIP | NIF_GUID;
  wcscpy_s(guard.nid.szTip, L"GGTest Updated");
  ASSERT_TRUE(Shell_NotifyIconW(NIM_MODIFY, &guard.nid));
  ASSERT_EQ(gg_enumerate_tray_icons(&icons, &count).code, 0);
  bool found_updated = false;
  for (uint32_t i = 0; i < count; ++i) {
    if (icon_id == icons[i].id) {
      EXPECT_STREQ(icons[i].tooltip, "GGTest Updated");
      found_updated = true;
    }
  }
  EXPECT_TRUE(found_updated);
  gg_free_tray_icons(icons, count);
  icons = nullptr;
  count = 0;

  // Hide via NIS_HIDDEN then unhide
  guard.nid.uFlags = NIF_STATE | NIF_GUID;
  guard.nid.dwState = NIS_HIDDEN;
  guard.nid.dwStateMask = NIS_HIDDEN;
  ASSERT_TRUE(Shell_NotifyIconW(NIM_MODIFY, &guard.nid));
  ASSERT_EQ(gg_enumerate_tray_icons(&icons, &count).code, 0);
  for (uint32_t i = 0; i < count; ++i) {
    EXPECT_STRNE(icons[i].id, icon_id.c_str());
  }
  gg_free_tray_icons(icons, count);
  icons = nullptr;
  count = 0;

  guard.nid.dwState = 0;
  guard.nid.dwStateMask = NIS_HIDDEN;
  ASSERT_TRUE(Shell_NotifyIconW(NIM_MODIFY, &guard.nid));
  ASSERT_EQ(gg_enumerate_tray_icons(&icons, &count).code, 0);
  bool unhidden_found = false;
  for (uint32_t i = 0; i < count; ++i) {
    if (icon_id == icons[i].id) {
      unhidden_found = true;
    }
  }
  EXPECT_TRUE(unhidden_found);
  gg_free_tray_icons(icons, count);
  icons = nullptr;
  count = 0;

  // Delete via NIM_DELETE
  ASSERT_TRUE(Shell_NotifyIconW(NIM_DELETE, &guard.nid));
  guard.notify_added = false;
  ASSERT_EQ(gg_enumerate_tray_icons(&icons, &count).code, 0);
  for (uint32_t i = 0; i < count; ++i) {
    EXPECT_STRNE(icons[i].id, icon_id.c_str());
  }
  gg_free_tray_icons(icons, count);
}

TEST(ShellCoreM5, TraySelfTaskbarBroadcastDoesNotYieldShadowOrDropIcons) {
  static UINT s_taskbar_created_msg = 0;
  static std::atomic<bool> s_armed{false};
  static std::atomic<bool> s_saw_taskbar_created{false};
  static std::atomic<bool> s_saw_shadow_on_top{false};
  static std::atomic<bool> s_saw_self_broadcast{false};
  static HWND s_expected_shadow_hwnd = nullptr;
  static NOTIFYICONDATAW* s_nid_ptr = nullptr;
  static std::atomic<bool> s_notify_added{false};

  s_taskbar_created_msg = RegisterWindowMessageW(L"TaskbarCreated");
  s_armed.store(false);
  s_saw_taskbar_created.store(false);
  s_saw_shadow_on_top.store(false);
  s_saw_self_broadcast.store(false);
  s_expected_shadow_hwnd = nullptr;
  s_nid_ptr = nullptr;
  s_notify_added.store(false);

  auto test_wnd_proc = +[](HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (s_taskbar_created_msg != 0 && msg == s_taskbar_created_msg && s_armed.load()) {
      s_saw_taskbar_created.store(true);
      s_saw_shadow_on_top.store(FindWindowW(L"Shell_TrayWnd", nullptr) == s_expected_shadow_hwnd);
      s_saw_self_broadcast.store(gg::is_self_taskbar_created_broadcast());
      if (s_nid_ptr && !s_notify_added.exchange(true)) {
        Shell_NotifyIconW(NIM_ADD, s_nid_ptr);
      }
      return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
  };

  struct SelfBroadcastGuard {
    HWND owner_wnd = nullptr;
    HINSTANCE inst = GetModuleHandleW(nullptr);
    const wchar_t* cls_name = L"GGTestTraySelfBroadcastWnd";
    bool registered = false;
    NOTIFYICONDATAW nid{};
    ~SelfBroadcastGuard() {
      s_armed.store(false);
      if (s_notify_added.load()) {
        Shell_NotifyIconW(NIM_DELETE, &nid);
      }
      gg_stop_tray_monitor();
      if (owner_wnd && IsWindow(owner_wnd)) {
        DestroyWindow(owner_wnd);
      }
      if (registered) {
        UnregisterClassW(cls_name, inst);
      }
      s_nid_ptr = nullptr;
      s_expected_shadow_hwnd = nullptr;
    }
  } guard;

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = test_wnd_proc;
  wc.hInstance = guard.inst;
  wc.lpszClassName = guard.cls_name;
  ASSERT_NE(RegisterClassExW(&wc), 0);
  guard.registered = true;

  guard.owner_wnd = CreateWindowExW(
      0,
      guard.cls_name,
      L"TraySelfBroadcastTest",
      WS_OVERLAPPEDWINDOW,
      0,
      0,
      100,
      100,
      nullptr,
      nullptr,
      guard.inst,
      nullptr);
  ASSERT_NE(guard.owner_wnd, nullptr);

  ASSERT_EQ(gg_start_tray_monitor(nullptr, nullptr).code, 0);
  HWND shadow_hwnd = FindWindowW(L"Shell_TrayWnd", nullptr);
  ASSERT_NE(shadow_hwnd, nullptr);
  s_expected_shadow_hwnd = shadow_hwnd;

  GgMonitorInfo* mons = nullptr;
  uint32_t mon_count = 0;
  ASSERT_EQ(gg_get_monitors(&mons, &mon_count).code, 0);
  ASSERT_GE(mon_count, 1u);
  const GgMonitorInfo primary = mons[0];
  gg_free_monitors(mons);

  AppBarGuard ab_guard{9955};
  int32_t out_l = 0, out_t = 0, out_r = 0, out_b = 0;
  ASSERT_EQ(
      gg_appbar_set(9955, 1, primary.left, primary.work_top, primary.right, primary.work_top + 24, &out_l, &out_t, &out_r, &out_b).code,
      0);

  guard.nid.cbSize = sizeof(NOTIFYICONDATAW);
  guard.nid.hWnd = guard.owner_wnd;
  guard.nid.uID = 77u;
  guard.nid.uFlags = NIF_ICON | NIF_TIP;
  guard.nid.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
  wcscpy_s(guard.nid.szTip, L"GGSelfBroadcast Icon");
  s_nid_ptr = &guard.nid;

  // Pump any pending messages from AppBar setup before arming.
  {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
  }

  s_armed.store(true);
  ASSERT_EQ(gg_tray_refresh_icons().code, 0);

  bool found_icon = false;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(3500);
  while (std::chrono::steady_clock::now() < deadline) {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    if (s_saw_taskbar_created.load() && s_notify_added.load()) {
      GgTrayIconInfo* icons = nullptr;
      uint32_t count = 0;
      if (gg_enumerate_tray_icons(&icons, &count).code == 0) {
        for (uint32_t i = 0; i < count; ++i) {
          if (icons[i].owner_hwnd == reinterpret_cast<intptr_t>(guard.owner_wnd) && icons[i].uid == 77u) {
            found_icon = true;
            break;
          }
        }
        gg_free_tray_icons(icons, count);
      }
      if (found_icon) break;
    }
    Sleep(15);
  }

  EXPECT_TRUE(s_saw_taskbar_created.load());
  EXPECT_TRUE(s_saw_shadow_on_top.load());
  EXPECT_TRUE(s_saw_self_broadcast.load());
  EXPECT_TRUE(found_icon);
}

TEST(ShellCoreM5, TrayPostYieldRecoveryRecapturesMissedIcons) {
  static UINT s_taskbar_created_msg = 0;
  static std::atomic<bool> s_armed{false};
  static std::atomic<bool> s_registered{false};
  static NOTIFYICONDATAW* s_nid_ptr = nullptr;

  s_taskbar_created_msg = RegisterWindowMessageW(L"TaskbarCreated");
  s_armed.store(false);
  s_registered.store(false);
  s_nid_ptr = nullptr;

  auto test_wnd_proc = +[](HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) -> LRESULT {
    if (s_taskbar_created_msg != 0 && msg == s_taskbar_created_msg && s_armed.load()) {
      if (s_nid_ptr && !s_registered.exchange(true)) {
        Shell_NotifyIconW(NIM_ADD, s_nid_ptr);
      }
      return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
  };

  struct PostYieldGuard {
    HWND owner_wnd = nullptr;
    HINSTANCE inst = GetModuleHandleW(nullptr);
    const wchar_t* cls_name = L"GGTestTrayPostYieldWnd";
    bool registered = false;
    NOTIFYICONDATAW nid{};
    ~PostYieldGuard() {
      s_armed.store(false);
      if (s_registered.load()) {
        Shell_NotifyIconW(NIM_DELETE, &nid);
      }
      gg_stop_tray_monitor();
      if (owner_wnd && IsWindow(owner_wnd)) {
        DestroyWindow(owner_wnd);
      }
      if (registered) {
        UnregisterClassW(cls_name, inst);
      }
      s_nid_ptr = nullptr;
    }
  } guard;

  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = test_wnd_proc;
  wc.hInstance = guard.inst;
  wc.lpszClassName = guard.cls_name;
  ASSERT_NE(RegisterClassExW(&wc), 0);
  guard.registered = true;

  guard.owner_wnd = CreateWindowExW(
      0,
      guard.cls_name,
      L"TrayPostYieldTest",
      WS_OVERLAPPEDWINDOW,
      0,
      0,
      100,
      100,
      nullptr,
      nullptr,
      guard.inst,
      nullptr);
  ASSERT_NE(guard.owner_wnd, nullptr);

  ASSERT_EQ(gg_start_tray_monitor(nullptr, nullptr).code, 0);

  guard.nid.cbSize = sizeof(NOTIFYICONDATAW);
  guard.nid.hWnd = guard.owner_wnd;
  guard.nid.uID = 88u;
  guard.nid.uFlags = NIF_ICON | NIF_TIP;
  guard.nid.hIcon = LoadIconW(nullptr, IDI_INFORMATION);
  wcscpy_s(guard.nid.szTip, L"GGPostYield Icon");
  s_nid_ptr = &guard.nid;

  // Drain initial TaskbarCreated before arming.
  {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
  }

  {
    gg::ScopedYieldShadowTray yield_guard;
    s_armed.store(true);
  }

  bool found_icon = false;
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(3500);
  while (std::chrono::steady_clock::now() < deadline) {
    MSG m{};
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    if (s_registered.load()) {
      GgTrayIconInfo* icons = nullptr;
      uint32_t count = 0;
      if (gg_enumerate_tray_icons(&icons, &count).code == 0) {
        for (uint32_t i = 0; i < count; ++i) {
          if (icons[i].owner_hwnd == reinterpret_cast<intptr_t>(guard.owner_wnd) && icons[i].uid == 88u) {
            found_icon = true;
            break;
          }
        }
        gg_free_tray_icons(icons, count);
      }
      if (found_icon) break;
    }
    Sleep(15);
  }

  EXPECT_TRUE(s_registered.load());
  EXPECT_TRUE(found_icon);
}

TEST(ShellCoreM5, QueryRecycleBinStateValidatesNullAndReturnsConsistentState) {
  const GgResult null_res = gg_query_recycle_bin_state(nullptr);
  EXPECT_NE(null_res.code, 0);

  GgRecycleBinState st{};
  st.has_items = 99;
  const GgResult ok_res = gg_query_recycle_bin_state(&st);
  EXPECT_EQ(ok_res.code, 0);
  const uint8_t expected = (st.item_count > 0ULL || st.total_size_bytes > 0ULL) ? 1 : 0;
  EXPECT_EQ(st.has_items, expected);
}

TEST(ShellCoreMenuBarFreeze, CrossThreadClickThroughDoesNotDeadlockBlockedOwnerThread) {
  HINSTANCE inst = GetModuleHandleW(nullptr);
  const wchar_t* cls_name = L"GGTestCrossThreadPassthroughWnd";
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = inst;
  wc.lpszClassName = cls_name;
  ASSERT_NE(RegisterClassExW(&wc), 0);

  HWND owner = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
      cls_name,
      L"CrossThreadPassthrough",
      WS_POPUP | WS_VISIBLE,
      0,
      0,
      200,
      32,
      nullptr,
      nullptr,
      inst,
      nullptr);
  ASSERT_NE(owner, nullptr);

  // Deliberately do NOT pump messages on the owner thread while waiting on the worker thread.
  // Before adding SWP_ASYNCWINDOWPOS to apply_passthrough_style, cross-thread SetWindowPos
  // deadlocked the worker thread against the blocked owner thread.
  std::atomic<bool> worker_finished{false};
  GgResult worker_res{};
  std::thread worker([&]() {
    const GgRegionRect rect{0, 0, 200, 32, 0};
    worker_res = gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(owner), nullptr, 0);
    if (worker_res.code == 0) {
      worker_res = gg_set_window_click_through_rects(reinterpret_cast<intptr_t>(owner), &rect, 1);
    }
    worker_finished.store(true, std::memory_order_release);
  });

  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(1500);
  while (!worker_finished.load(std::memory_order_acquire) &&
         std::chrono::steady_clock::now() < deadline) {
    Sleep(10);
  }
  const bool finished_promptly = worker_finished.load(std::memory_order_acquire);
  if (worker.joinable()) {
    worker.join();
  }

  DestroyWindow(owner);
  UnregisterClassW(cls_name, inst);

  EXPECT_TRUE(finished_promptly);
  EXPECT_EQ(worker_res.code, 0) << worker_res.message;
}

TEST(ShellCoreMenuBarFreeze, RepeatedStripLuminanceSystemStatusAndRecentItemsRemainStable) {
  for (int i = 0; i < 3; ++i) {
    GgTopLuminanceZones zones{};
    const GgResult lum_res = gg_sample_monitor_top_luminance_zones(0, 24, 300, 300, &zones);
    EXPECT_EQ(lum_res.code, 0) << lum_res.message;
    EXPECT_GE(zones.overall, 0.0);
    EXPECT_LE(zones.overall, 1.0);
  }

  GgSystemStatus st1{};
  GgSystemStatus st2{};
  EXPECT_EQ(gg_query_system_status(&st1).code, 0);
  EXPECT_EQ(gg_query_system_status(&st2).code, 0);

  GgRecentItem* recent = nullptr;
  uint32_t count = 0;
  const GgResult rec_res = gg_enumerate_recent_items(&recent, &count);
  EXPECT_EQ(rec_res.code, 0) << rec_res.message;
  gg_free_recent_items(recent);
}

TEST(ShellCoreFastAutostart, UserSidPriorityRestartAndMissingTaskQueryWorkSafely) {
  char sid_buf[256]{};
  ASSERT_EQ(gg_get_current_user_sid(sid_buf, static_cast<uint32_t>(sizeof(sid_buf))).code, 0);
  EXPECT_EQ(std::string_view(sid_buf).substr(0, 4), "S-1-");
  EXPECT_NE(gg_get_current_user_sid(nullptr, 16).code, 0);
  EXPECT_NE(gg_get_current_user_sid(sid_buf, 0).code, 0);

  ASSERT_EQ(gg_set_process_startup_priority(1).code, 0);
  ASSERT_EQ(gg_set_process_startup_priority(0).code, 0);

  ASSERT_EQ(gg_register_app_restart("--desktop").code, 0);
  gg_unregister_app_restart();

  uint8_t enabled = 1;
  const GgResult task_res =
      gg_get_scheduled_autostart("GGShell_NonExistent_UnitTest_Task_99999", &enabled);
  EXPECT_EQ(task_res.code, 0) << task_res.message;
  EXPECT_EQ(enabled, 0);
}
