#include "common.hpp"
#include "liquid_glass_d3d11.hpp"

#include <unknwn.h>
#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Effects.h>
#include <winrt/Windows.System.h>
#include <winrt/Windows.UI.Composition.h>
#include <winrt/Windows.UI.Composition.Desktop.h>
#include <windows.graphics.effects.interop.h>
#include <windows.ui.composition.interop.h>

#include <DispatcherQueue.h>
#include <d2d1_1.h>
#include <d2d1effects.h>
#include <dwmapi.h>
#include <magnification.h>
#include <roapi.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cwchar>
#include <mutex>
#include <thread>
#include <unordered_map>
#include <vector>

namespace {

constexpr wchar_t kBlurMsgClassName[] = L"GGShellBackdropBlurMsgWnd";
constexpr wchar_t kBlurCompanionClassName[] = L"GGShellBackdropBlurWnd";

constexpr UINT WM_GG_BLUR_SYNC = WM_APP + 310;
constexpr UINT WM_GG_BLUR_DESTROY = WM_APP + 311;
constexpr UINT WM_GG_BLUR_QUIT = WM_APP + 312;
constexpr UINT WM_GG_BLUR_OPEN_ANIM = WM_APP + 313;
constexpr UINT WM_GG_BLUR_CLOSE_ANIM = WM_APP + 314;
constexpr UINT_PTR kBlurRefreshTimerId = 0x4742;
constexpr UINT kActiveIntervalMs = 16;   // ~60 Hz during cursor/window activity
constexpr UINT kIdleIntervalMs = 120;    // ~8 Hz when desktop is idle
constexpr ULONGLONG kActiveWindowMs = 900;

namespace wf = winrt::Windows::Foundation;
namespace wge = winrt::Windows::Graphics::Effects;
namespace wuc = winrt::Windows::UI::Composition;
namespace wucd = winrt::Windows::UI::Composition::Desktop;

HRESULT to_abi_property_value(
    wf::IInspectable const& pv,
    ABI::Windows::Foundation::IPropertyValue** out) noexcept {
  if (!out) return E_POINTER;
  *out = nullptr;
  if (!pv) return E_FAIL;
  return reinterpret_cast<IUnknown*>(winrt::get_abi(pv))
      ->QueryInterface(IID_PPV_ARGS(out));
}

struct SaturationD2DEffect : winrt::implements<
    SaturationD2DEffect,
    wge::IGraphicsEffect,
    wge::IGraphicsEffectSource,
    ABI::Windows::Graphics::Effects::IGraphicsEffectD2D1Interop> {
  winrt::hstring m_name{L"Sat"};
  wge::IGraphicsEffectSource m_source{nullptr};
  float m_saturation = 1.2f;

  SaturationD2DEffect(wge::IGraphicsEffectSource source, float saturation)
      : m_source(std::move(source)), m_saturation(saturation) {}

  winrt::hstring Name() { return m_name; }
  void Name(winrt::hstring const& value) { m_name = value; }

  HRESULT STDMETHODCALLTYPE GetEffectId(GUID* id) noexcept override {
    if (!id) return E_POINTER;
    *id = CLSID_D2D1Saturation;
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE GetNamedPropertyMapping(
      LPCWSTR name,
      UINT* index,
      ABI::Windows::Graphics::Effects::GRAPHICS_EFFECT_PROPERTY_MAPPING* mapping) noexcept override {
    if (!name || !index || !mapping) return E_POINTER;
    if (_wcsicmp(name, L"Saturation") == 0) {
      *index = D2D1_SATURATION_PROP_SATURATION;
      *mapping = ABI::Windows::Graphics::Effects::GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
      return S_OK;
    }
    return E_INVALIDARG;
  }

  HRESULT STDMETHODCALLTYPE GetPropertyCount(UINT* count) noexcept override {
    if (!count) return E_POINTER;
    *count = 1;
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE GetProperty(
      UINT index,
      ABI::Windows::Foundation::IPropertyValue** value) noexcept override {
    if (!value) return E_POINTER;
    *value = nullptr;
    try {
      if (index == D2D1_SATURATION_PROP_SATURATION) {
        return to_abi_property_value(wf::PropertyValue::CreateSingle(m_saturation), value);
      }
      return E_INVALIDARG;
    } catch (...) {
      return E_FAIL;
    }
  }

  HRESULT STDMETHODCALLTYPE GetSource(
      UINT index,
      ABI::Windows::Graphics::Effects::IGraphicsEffectSource** source) noexcept override {
    if (!source) return E_POINTER;
    *source = nullptr;
    if (index != 0 || !m_source) return E_INVALIDARG;
    return reinterpret_cast<IUnknown*>(winrt::get_abi(m_source))
        ->QueryInterface(IID_PPV_ARGS(source));
  }

  HRESULT STDMETHODCALLTYPE GetSourceCount(UINT* count) noexcept override {
    if (!count) return E_POINTER;
    *count = 1;
    return S_OK;
  }
};

struct GaussianBlurD2DEffect : winrt::implements<
    GaussianBlurD2DEffect,
    wge::IGraphicsEffect,
    wge::IGraphicsEffectSource,
    ABI::Windows::Graphics::Effects::IGraphicsEffectD2D1Interop> {
  winrt::hstring m_name{L"Blur"};
  wge::IGraphicsEffectSource m_source{nullptr};
  float m_sigma = 12.5f;

  GaussianBlurD2DEffect(wge::IGraphicsEffectSource source, float sigma)
      : m_source(std::move(source)), m_sigma(sigma) {}

  winrt::hstring Name() { return m_name; }
  void Name(winrt::hstring const& value) { m_name = value; }

  HRESULT STDMETHODCALLTYPE GetEffectId(GUID* id) noexcept override {
    if (!id) return E_POINTER;
    *id = CLSID_D2D1GaussianBlur;
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE GetNamedPropertyMapping(
      LPCWSTR name,
      UINT* index,
      ABI::Windows::Graphics::Effects::GRAPHICS_EFFECT_PROPERTY_MAPPING* mapping) noexcept override {
    if (!name || !index || !mapping) return E_POINTER;
    if (_wcsicmp(name, L"StandardDeviation") == 0) {
      *index = D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION;
      *mapping = ABI::Windows::Graphics::Effects::GRAPHICS_EFFECT_PROPERTY_MAPPING_DIRECT;
      return S_OK;
    }
    return E_INVALIDARG;
  }

  HRESULT STDMETHODCALLTYPE GetPropertyCount(UINT* count) noexcept override {
    if (!count) return E_POINTER;
    *count = 3;
    return S_OK;
  }

  HRESULT STDMETHODCALLTYPE GetProperty(
      UINT index,
      ABI::Windows::Foundation::IPropertyValue** value) noexcept override {
    if (!value) return E_POINTER;
    *value = nullptr;
    try {
      switch (index) {
        case D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION:
          return to_abi_property_value(wf::PropertyValue::CreateSingle(m_sigma), value);
        case D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION:
          return to_abi_property_value(
              wf::PropertyValue::CreateUInt32(static_cast<uint32_t>(D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED)),
              value);
        case D2D1_GAUSSIANBLUR_PROP_BORDER_MODE:
          return to_abi_property_value(
              wf::PropertyValue::CreateUInt32(static_cast<uint32_t>(D2D1_BORDER_MODE_HARD)),
              value);
        default:
          return E_INVALIDARG;
      }
    } catch (...) {
      return E_FAIL;
    }
  }

  HRESULT STDMETHODCALLTYPE GetSource(
      UINT index,
      ABI::Windows::Graphics::Effects::IGraphicsEffectSource** source) noexcept override {
    if (!source) return E_POINTER;
    *source = nullptr;
    if (index != 0 || !m_source) return E_INVALIDARG;
    return reinterpret_cast<IUnknown*>(winrt::get_abi(m_source))
        ->QueryInterface(IID_PPV_ARGS(source));
  }

  HRESULT STDMETHODCALLTYPE GetSourceCount(UINT* count) noexcept override {
    if (!count) return E_POINTER;
    *count = 1;
    return S_OK;
  }
};

struct BlurShapeRect {
  int32_t screen_x = 0;
  int32_t screen_y = 0;
  int32_t width = 0;
  int32_t height = 0;
  int32_t radius_px = 0;
  bool operator==(const BlurShapeRect&) const noexcept = default;
};

struct DesiredBlurSpec {
  bool enabled = false;
  bool multi_rect = false;
  std::vector<BlurShapeRect> rects;
  float sigma_px = 0.0f;
  float saturation = 1.0f;
};

struct AppliedBlurSnapshot {
  bool active = false;
  int32_t left = 0;
  int32_t top = 0;
  int32_t width = 0;
  int32_t height = 0;
  float sigma_px = 0.0f;
  HWND blur_hwnd = nullptr;
};

struct BlurShapeVisual {
  wuc::SpriteVisual visual{nullptr};
  wuc::CompositionRoundedRectangleGeometry clip_geom{nullptr};
  wuc::CompositionEffectBrush brush{nullptr};
  float applied_sigma = -1.0f;
  float applied_sat = -1.0f;
};

struct BlurCompanionEntry {
  HWND owner_hwnd = nullptr;
  HWND blur_hwnd = nullptr;
  HWND mag_hwnd = nullptr;
  bool uses_d3d11 = false;
  bool d3d_clean_captured = false;
  gg::LiquidGlassSurfaceTarget d3d_target;
  uint64_t last_rendered_frame_gen = 0;
  std::vector<BlurShapeRect> d3d_rendered_rects;
  float d3d_rendered_sigma = -1.0f;
  float d3d_rendered_sat = -1.0f;

  wucd::DesktopWindowTarget target{nullptr};
  wuc::ContainerVisual root_visual{nullptr};
  std::vector<BlurShapeVisual> shape_visuals;

  bool active = false;
  bool applied_multi_rect = false;
  std::vector<BlurShapeRect> applied_rects;
  int32_t alloc_x = 0;
  int32_t alloc_y = 0;
  int32_t alloc_w = 0;
  int32_t alloc_h = 0;
  int32_t rgn_l = -1;
  int32_t rgn_t = -1;
  int32_t rgn_r = -1;
  int32_t rgn_b = -1;
  int32_t applied_x = 0;
  int32_t applied_y = 0;
  int32_t applied_w = -1;
  int32_t applied_h = -1;
  float applied_sigma = -1.0f;
  float applied_sat = -1.0f;
  std::vector<HWND> last_excluded;
};

struct PendingOpenAnim {
  bool has_anim = false;
  GgBackdropOpenAnim anim{};
};

struct PendingCloseAnim {
  bool has_anim = false;
  GgBackdropCloseAnim anim{};
};

struct BackdropBlurRuntime {
  std::mutex mtx;
  std::condition_variable ready_cv;
  std::condition_variable sync_cv;
  std::thread worker;
  HWND msg_hwnd = nullptr;
  bool started = false;
  bool ready = false;
  bool stop_requested = false;
  bool init_failed = false;

  std::unordered_map<HWND, DesiredBlurSpec> desired_specs;
  std::unordered_map<HWND, AppliedBlurSnapshot> applied_snapshots;
  std::unordered_map<HWND, BlurCompanionEntry> companions;
  std::unordered_map<HWND, PendingOpenAnim> pending_open_anims;
  std::unordered_map<HWND, PendingCloseAnim> pending_close_anims;
  uint64_t requested_sync_gen = 0;
  uint64_t completed_sync_gen = 0;
  uint64_t requested_anim_gen = 0;
  uint64_t completed_anim_gen = 0;
  uint64_t requested_close_anim_gen = 0;
  uint64_t completed_close_anim_gen = 0;
  std::atomic<bool> sync_msg_queued{false};
  std::atomic<ULONGLONG> last_activity_ms{0};
  UINT current_timer_ms = 0;

  // Worker-thread only COM / D3D11 / Composition state
  bool mag_initialized = false;
  winrt::com_ptr<ABI::Windows::System::IDispatcherQueueController> dq_controller;
  wuc::Compositor compositor{nullptr};
  wuc::CompositionEffectFactory effect_factory{nullptr};
  wuc::CompositionBackdropBrush backdrop_brush{nullptr};
  gg::LiquidGlassD3D11Runtime liquid_d3d;
  uint64_t poll_tick_seq = 0;
  HWND last_fg_hwnd = nullptr;
  RECT last_fg_rect{};
  ULONGLONG fg_dirty_at_ms = 0;
  bool dock_pulse_pending = false;

  ~BackdropBlurRuntime() { shutdown(); }
  void shutdown();
};

BackdropBlurRuntime& blur_rt() {
  static BackdropBlurRuntime instance;
  return instance;
}

LRESULT CALLBACK blur_companion_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  switch (msg) {
    case WM_ERASEBKGND:
      return 1;
    case WM_MOUSEACTIVATE:
      return MA_NOACTIVATE;
    case WM_NCACTIVATE:
      return 0;
    case WM_NCHITTEST:
      return HTTRANSPARENT;
    default:
      return DefWindowProcW(hwnd, msg, wparam, lparam);
  }
}

void compute_inset_rect(const BlurShapeRect& in, BlurShapeRect& out) noexcept {
  if (in.radius_px > 0) {
    // Inset rounded capsules by 1 px so owner's anti-aliased WebView2 rim & outer shadow cover the edge.
    out.screen_x = in.screen_x + 1;
    out.screen_y = in.screen_y + 1;
    out.width = (std::max)(4, in.width - 2);
    out.height = (std::max)(4, in.height - 2);
    const int32_t max_r = (std::min)(out.width, out.height) / 2;
    out.radius_px = (std::max)(0, (std::min)(in.radius_px - 1, max_r));
  } else {
    out.screen_x = in.screen_x;
    out.screen_y = in.screen_y;
    out.width = (std::max)(4, in.width);
    out.height = (std::max)(4, in.height);
    out.radius_px = 0;
  }
}

HRGN build_multi_rect_window_rgn(
    const std::vector<BlurShapeRect>& inset_rects,
    int32_t alloc_x,
    int32_t alloc_y) noexcept {
  HRGN combined = nullptr;
  for (const auto& ir : inset_rects) {
    const int32_t rx = ir.screen_x - alloc_x;
    const int32_t ry = ir.screen_y - alloc_y;
    HRGN piece = nullptr;
    if (ir.radius_px > 0) {
      const int32_t diam = ir.radius_px * 2;
      piece = CreateRoundRectRgn(rx, ry, rx + ir.width + 1, ry + ir.height + 1, diam, diam);
    } else {
      piece = CreateRectRgn(rx, ry, rx + ir.width, ry + ir.height);
    }
    if (!piece) continue;
    if (!combined) {
      combined = piece;
    } else {
      CombineRgn(combined, combined, piece, RGN_OR);
      DeleteObject(piece);
    }
  }
  return combined;
}

void compute_companion_alloc_bounds(
    bool multi_rect,
    bool dxgi_mode,
    const BlurShapeRect& first_inset,
    int32_t bbox_x,
    int32_t bbox_y,
    int32_t bbox_w,
    int32_t bbox_h,
    int32_t& out_ax,
    int32_t& out_ay,
    int32_t& out_aw,
    int32_t& out_ah) noexcept {
  if (multi_rect) {
    const int32_t pad = (std::max)(48, (std::max)(bbox_w, bbox_h) / 14);
    const int32_t desired_w = dxgi_mode ? (std::max)(bbox_w + pad * 2, 480) : (bbox_w + pad * 2);
    const int32_t desired_h = dxgi_mode ? (std::max)(bbox_h + pad * 2, 680) : (bbox_h + pad * 2);
    const POINT center_pt{bbox_x + bbox_w / 2, bbox_y + bbox_h / 2};
    HMONITOR hmon = MonitorFromPoint(center_pt, MONITOR_DEFAULTTONEAREST);
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    if (!hmon || !GetMonitorInfoW(hmon, &mi)) {
      out_aw = desired_w;
      out_ah = desired_h;
      out_ax = bbox_x - (out_aw - bbox_w) / 2;
      out_ay = bbox_y - (out_ah - bbox_h) / 2;
      return;
    }
    const int32_t mon_l = static_cast<int32_t>(mi.rcMonitor.left);
    const int32_t mon_t = static_cast<int32_t>(mi.rcMonitor.top);
    const int32_t mon_r = static_cast<int32_t>(mi.rcMonitor.right);
    const int32_t mon_b = static_cast<int32_t>(mi.rcMonitor.bottom);
    out_aw = (std::max)(bbox_w, (std::min)(desired_w, mon_r - mon_l));
    out_ah = (std::max)(bbox_h, (std::min)(desired_h, mon_b - mon_t));
    out_ax = std::clamp(bbox_x - (out_aw - bbox_w) / 2, mon_l, (std::max)(mon_l, mon_r - out_aw));
    out_ay = std::clamp(bbox_y - (out_ah - bbox_h) / 2, mon_t, (std::max)(mon_t, mon_b - out_ah));
    out_ax = (std::min)(out_ax, bbox_x);
    out_ay = (std::min)(out_ay, bbox_y);
    out_aw = (std::max)(out_aw, bbox_x + bbox_w - out_ax);
    out_ah = (std::max)(out_ah, bbox_y + bbox_h - out_ay);
    return;
  }

  const int32_t bx = first_inset.screen_x;
  const int32_t by = first_inset.screen_y;
  const int32_t bw = first_inset.width;
  const int32_t bh = first_inset.height;
  if (first_inset.radius_px <= 0) {
    out_ax = bx;
    out_ay = by;
    out_aw = bw;
    out_ah = bh;
    return;
  }

  const POINT center_pt{bx + bw / 2, by + bh / 2};
  HMONITOR hmon = MonitorFromPoint(center_pt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (!hmon || !GetMonitorInfoW(hmon, &mi)) {
    out_ax = bx - 64;
    out_ay = by - 24;
    out_aw = bw + 128;
    out_ah = bh + 48;
    return;
  }

  if (bw >= bh) {
    out_ax = (std::min)(bx - 64, static_cast<int32_t>(mi.rcMonitor.left));
    const int32_t right = (std::max)(bx + bw + 64, static_cast<int32_t>(mi.rcMonitor.right));
    out_aw = (std::max)(bw, right - out_ax);
    out_ay = by - 24;
    out_ah = bh + 48;
  } else {
    out_ay = (std::min)(by - 64, static_cast<int32_t>(mi.rcMonitor.top));
    const int32_t bottom = (std::max)(by + bh + 64, static_cast<int32_t>(mi.rcMonitor.bottom));
    out_ah = (std::max)(bh, bottom - out_ay);
    out_ax = bx - 24;
    out_aw = bw + 48;
  }
}

bool render_companion_d3d11(
    BackdropBlurRuntime& rt,
    BlurCompanionEntry& comp,
    const std::vector<BlurShapeRect>& inset_rects,
    float sigma_px,
    float saturation,
    uint64_t frame_gen) noexcept {
  if (!comp.uses_d3d11 || inset_rects.empty()) return false;
  gg::LiquidGlassRenderParams rparams;
  rparams.origin_x = comp.alloc_x;
  rparams.origin_y = comp.alloc_y;
  rparams.width = comp.alloc_w;
  rparams.height = comp.alloc_h;
  rparams.sigma_px = sigma_px;
  rparams.saturation = saturation;
  rparams.refraction_strength = 1.0f;
  rparams.rects.reserve(inset_rects.size());
  for (const auto& r : inset_rects) {
    rparams.rects.push_back(gg::LiquidGlassTileRect{
        r.screen_x, r.screen_y, r.width, r.height, r.radius_px});
  }
  if (!rt.liquid_d3d.render_to_target(comp.d3d_target, rparams)) {
    return false;
  }
  comp.last_rendered_frame_gen = frame_gen;
  comp.d3d_rendered_rects = inset_rects;
  comp.d3d_rendered_sigma = sigma_px;
  comp.d3d_rendered_sat = saturation;
  return true;
}

bool is_screenshot_foreground_window(HWND fg) noexcept {
  if (!fg || !IsWindow(fg)) return false;
  DWORD pid = 0;
  GetWindowThreadProcessId(fg, &pid);
  if (pid == 0 || pid == GetCurrentProcessId()) return false;
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (!proc) return false;
  wchar_t exe_path[MAX_PATH]{};
  DWORD cap = MAX_PATH;
  const BOOL ok = QueryFullProcessImageNameW(proc, 0, exe_path, &cap);
  CloseHandle(proc);
  if (!ok || cap == 0) return false;
  const wchar_t* base = std::wcsrchr(exe_path, L'\\');
  base = base ? (base + 1) : exe_path;
  constexpr const wchar_t* kTools[] = {
      L"lightshot.exe",
      L"snippingtool.exe",
      L"screenclippinghost.exe",
      L"snipaste.exe",
      L"sharex.exe",
      L"greenshot.exe",
      L"flameshot.exe",
  };
  for (const wchar_t* tool : kTools) {
    if (_wcsicmp(base, tool) == 0) return true;
  }
  return false;
}

bool compute_dock_exclude_rect(const BackdropBlurRuntime& rt, RECT& out_rc) noexcept {
  for (const auto& [_, comp] : rt.companions) {
    if (comp.active && comp.uses_d3d11 && !comp.applied_multi_rect &&
        comp.applied_w > 0 && comp.applied_h > 0) {
      out_rc.left = comp.applied_x - 48;
      out_rc.top = comp.applied_y - 48;
      out_rc.right = comp.applied_x + comp.applied_w + 48;
      out_rc.bottom = comp.applied_y + comp.applied_h + 48;
      return true;
    }
  }
  return false;
}

struct TempExcludeGuard {
  HWND targets[2]{};
  size_t count = 0;

  void add(HWND hw) noexcept {
    if (count < 2 && hw && IsWindow(hw)) {
      if (SetWindowDisplayAffinity(hw, 0x00000011u)) {
        targets[count++] = hw;
      }
    }
  }
  ~TempExcludeGuard() {
    for (size_t i = 0; i < count; ++i) {
      if (targets[i] && IsWindow(targets[i])) {
        SetWindowDisplayAffinity(targets[i], 0u);
      }
    }
  }
};

bool run_clean_dock_capture_pulse(
    BackdropBlurRuntime& rt,
    HWND owner,
    HWND blur_hwnd,
    int32_t sample_x,
    int32_t sample_y,
    uint64_t& out_frame_gen) noexcept {
  if (!rt.liquid_d3d.is_ready()) return false;
  if (is_screenshot_foreground_window(GetForegroundWindow())) return false;

  bool captured = false;
  {
    TempExcludeGuard guard;
    if (owner && IsWindow(owner) && IsWindowVisible(owner)) {
      guard.add(owner);
    }
    if (blur_hwnd && IsWindow(blur_hwnd) && IsWindowVisible(blur_hwnd)) {
      guard.add(blur_hwnd);
    }
    if (guard.count > 0) {
      DwmFlush();
      DwmFlush();
    }
    bool has_frame = false;
    captured = rt.liquid_d3d.force_refresh_monitor_full(
                   sample_x, sample_y, 60, out_frame_gen, has_frame) &&
               has_frame;
  }
  return captured;
}

std::vector<HWND> build_exclude_list(const BackdropBlurRuntime& rt) {
  std::vector<HWND> hwnds;
  gg::collect_overlay_hwnds(hwnds);
  if (HWND shield = gg::get_game_shield_hwnd(); shield && IsWindow(shield)) {
    hwnds.push_back(shield);
  }
  for (const auto& [owner, comp] : rt.companions) {
    if (owner && IsWindow(owner)) hwnds.push_back(owner);
    if (comp.blur_hwnd && IsWindow(comp.blur_hwnd)) hwnds.push_back(comp.blur_hwnd);
  }
  std::sort(hwnds.begin(), hwnds.end());
  hwnds.erase(std::unique(hwnds.begin(), hwnds.end()), hwnds.end());
  return hwnds;
}

void refresh_magnifier_source(BlurCompanionEntry& comp, const std::vector<HWND>& exclude_list) {
  if (!comp.mag_hwnd || !IsWindow(comp.mag_hwnd) || !comp.active) return;

  if (!exclude_list.empty() && exclude_list != comp.last_excluded) {
    // Exclude all GGShell overlays and companion windows to prevent self-capture loops.
    MagSetWindowFilterList(
        comp.mag_hwnd,
        MW_FILTERMODE_EXCLUDE,
        static_cast<int>(exclude_list.size()),
        const_cast<HWND*>(exclude_list.data()));
    comp.last_excluded = exclude_list;
  }

  RECT src{
      comp.alloc_x,
      comp.alloc_y,
      comp.alloc_x + comp.alloc_w,
      comp.alloc_y + comp.alloc_h,
  };
  MagSetWindowSource(comp.mag_hwnd, src);
}

void hide_companion(BlurCompanionEntry& comp) {
  if (comp.blur_hwnd && IsWindow(comp.blur_hwnd) && IsWindowVisible(comp.blur_hwnd)) {
    ShowWindow(comp.blur_hwnd, SW_HIDE);
  }
  if (comp.root_visual) {
    comp.root_visual.Opacity(1.0f);
  }
  comp.active = false;
  comp.d3d_clean_captured = false;
}

void destroy_companion(BackdropBlurRuntime& rt, BlurCompanionEntry& comp) {
  comp.active = false;
  comp.uses_d3d11 = false;
  comp.d3d_clean_captured = false;
  comp.last_rendered_frame_gen = 0;
  comp.d3d_rendered_rects.clear();
  comp.d3d_rendered_sigma = -1.0f;
  comp.d3d_rendered_sat = -1.0f;
  comp.applied_multi_rect = false;
  comp.applied_rects.clear();
  comp.alloc_x = 0;
  comp.alloc_y = 0;
  comp.alloc_w = 0;
  comp.alloc_h = 0;
  comp.rgn_l = -1;
  comp.rgn_t = -1;
  comp.rgn_r = -1;
  comp.rgn_b = -1;
  comp.applied_w = -1;
  comp.applied_h = -1;
  comp.applied_sigma = -1.0f;
  comp.applied_sat = -1.0f;
  rt.liquid_d3d.destroy_surface_target(comp.d3d_target);
  for (auto& sv : comp.shape_visuals) {
    if (sv.visual) {
      sv.visual.Clip(nullptr);
      sv.visual.Brush(nullptr);
    }
    sv.brush = nullptr;
  }
  comp.shape_visuals.clear();
  if (comp.root_visual) {
    comp.root_visual.Children().RemoveAll();
    comp.root_visual = nullptr;
  }
  if (comp.target) {
    comp.target.Root(nullptr);
    comp.target = nullptr;
  }
  if (comp.mag_hwnd && IsWindow(comp.mag_hwnd)) {
    DestroyWindow(comp.mag_hwnd);
    comp.mag_hwnd = nullptr;
  }
  if (comp.blur_hwnd && IsWindow(comp.blur_hwnd)) {
    DestroyWindow(comp.blur_hwnd);
    comp.blur_hwnd = nullptr;
  }
}

bool ensure_dxgi_companion_created(
    BackdropBlurRuntime& rt,
    BlurCompanionEntry& comp,
    HWND owner,
    int32_t ax,
    int32_t ay,
    int32_t aw,
    int32_t ah) {
  if (comp.uses_d3d11 && comp.blur_hwnd && IsWindow(comp.blur_hwnd) && comp.d3d_target.impl) {
    return true;
  }
  destroy_companion(rt, comp);

  HINSTANCE hinst = GetModuleHandleW(nullptr);
  HWND blur_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT |
          WS_EX_NOREDIRECTIONBITMAP,
      kBlurCompanionClassName,
      L"",
      WS_POPUP,
      ax,
      ay,
      aw,
      ah,
      nullptr,
      nullptr,
      hinst,
      nullptr);
  if (!blur_hwnd) return false;

  DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_DONOTROUND;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));
  DWMNCRENDERINGPOLICY ncrp = DWMNCRP_DISABLED;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_NCRENDERING_POLICY, &ncrp, sizeof(ncrp));

  if (!rt.liquid_d3d.create_surface_target(blur_hwnd, aw, ah, comp.d3d_target)) {
    DestroyWindow(blur_hwnd);
    return false;
  }

  (void)owner;
  comp.uses_d3d11 = true;
  comp.d3d_clean_captured = false;
  comp.blur_hwnd = blur_hwnd;
  comp.mag_hwnd = nullptr;
  comp.alloc_x = ax;
  comp.alloc_y = ay;
  comp.alloc_w = aw;
  comp.alloc_h = ah;
  comp.last_rendered_frame_gen = 0;
  comp.d3d_rendered_rects.clear();
  comp.applied_rects.clear();
  return true;
}

bool ensure_companion_created(
    BackdropBlurRuntime& rt,
    BlurCompanionEntry& comp,
    int32_t ax,
    int32_t ay,
    int32_t aw,
    int32_t ah) {
  if (!comp.uses_d3d11 && comp.blur_hwnd && IsWindow(comp.blur_hwnd) && comp.mag_hwnd && IsWindow(comp.mag_hwnd) &&
      comp.target && comp.root_visual) {
    return true;
  }
  destroy_companion(rt, comp);

  HINSTANCE hinst = GetModuleHandleW(nullptr);
  HWND blur_hwnd = CreateWindowExW(
      WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TRANSPARENT,
      kBlurCompanionClassName,
      L"",
      WS_POPUP | WS_CLIPCHILDREN,
      ax,
      ay,
      aw,
      ah,
      nullptr,
      nullptr,
      hinst,
      nullptr);
  if (!blur_hwnd) return false;

  SetLayeredWindowAttributes(blur_hwnd, 0, 255, LWA_ALPHA);
  DWM_WINDOW_CORNER_PREFERENCE corner = DWMWCP_DONOTROUND;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));
  DWMNCRENDERINGPOLICY ncrp = DWMNCRP_DISABLED;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_NCRENDERING_POLICY, &ncrp, sizeof(ncrp));

  HWND mag_hwnd = CreateWindowExW(
      0,
      WC_MAGNIFIER,
      L"",
      WS_CHILD | WS_VISIBLE,
      0,
      0,
      aw,
      ah,
      blur_hwnd,
      nullptr,
      hinst,
      nullptr);
  if (!mag_hwnd) {
    DestroyWindow(blur_hwnd);
    return false;
  }

  MAGTRANSFORM xform{};
  xform.v[0][0] = 1.0f;
  xform.v[1][1] = 1.0f;
  xform.v[2][2] = 1.0f;
  MagSetWindowTransform(mag_hwnd, &xform);

  try {
    auto desktop_interop = rt.compositor.as<ABI::Windows::UI::Composition::Desktop::ICompositorDesktopInterop>();
    wucd::DesktopWindowTarget target{nullptr};
    HRESULT hr = desktop_interop->CreateDesktopWindowTarget(
        blur_hwnd,
        TRUE,  // Render Composition tree above child WC_MAGNIFIER so BackdropBrush samples it
        reinterpret_cast<ABI::Windows::UI::Composition::Desktop::IDesktopWindowTarget**>(winrt::put_abi(target)));
    if (FAILED(hr) || !target) {
      DestroyWindow(blur_hwnd);
      return false;
    }

    auto root_visual = rt.compositor.CreateContainerVisual();
    root_visual.Size({static_cast<float>(aw), static_cast<float>(ah)});
    target.Root(root_visual);

    comp.blur_hwnd = blur_hwnd;
    comp.mag_hwnd = mag_hwnd;
    comp.target = std::move(target);
    comp.root_visual = std::move(root_visual);
    comp.shape_visuals.clear();
    comp.alloc_x = ax;
    comp.alloc_y = ay;
    comp.alloc_w = aw;
    comp.alloc_h = ah;
    comp.rgn_l = -1;
    comp.rgn_t = -1;
    comp.rgn_r = -1;
    comp.rgn_b = -1;
    comp.applied_w = -1;
    comp.applied_h = -1;
    comp.applied_rects.clear();
    return true;
  } catch (...) {
    DestroyWindow(blur_hwnd);
    return false;
  }
}

bool is_companion_stacked_behind_owner(HWND owner, HWND blur_hwnd) noexcept {
  for (HWND cur = GetWindow(owner, GW_HWNDNEXT); cur != nullptr; cur = GetWindow(cur, GW_HWNDNEXT)) {
    if (cur == blur_hwnd) return true;
    if (IsWindowVisible(cur)) return false;
  }
  return false;
}

void update_adaptive_timer_locked(BackdropBlurRuntime& rt) {
  if (!rt.msg_hwnd || rt.init_failed) return;
  bool any_active = false;
  for (const auto& [_, comp] : rt.companions) {
    if (comp.active) {
      any_active = true;
      break;
    }
  }
  if (!any_active) {
    if (rt.current_timer_ms != 0) {
      KillTimer(rt.msg_hwnd, kBlurRefreshTimerId);
      rt.current_timer_ms = 0;
    }
    return;
  }

  const ULONGLONG now = GetTickCount64();
  const ULONGLONG last = rt.last_activity_ms.load(std::memory_order_relaxed);
  const UINT desired_ms = (now - last <= kActiveWindowMs) ? kActiveIntervalMs : kIdleIntervalMs;
  if (rt.current_timer_ms != desired_ms) {
    SetTimer(rt.msg_hwnd, kBlurRefreshTimerId, desired_ms, nullptr);
    rt.current_timer_ms = desired_ms;
  }
}

void process_sync_on_worker(BackdropBlurRuntime& rt) {
  // Clear queued flag BEFORE copying specs_copy so any concurrent enqueue
  // after this read will post a fresh WM_GG_BLUR_SYNC wake-up.
  rt.sync_msg_queued.store(false, std::memory_order_release);

  uint64_t target_gen = 0;
  std::unordered_map<HWND, DesiredBlurSpec> specs_copy;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    specs_copy = rt.desired_specs;
    target_gen = rt.requested_sync_gen;
  }

  if (rt.init_failed || !rt.mag_initialized || !rt.compositor || !rt.effect_factory) {
    {
      std::lock_guard<std::mutex> lk(rt.mtx);
      if (target_gen > rt.completed_sync_gen) {
        rt.completed_sync_gen = target_gen;
      }
    }
    rt.sync_cv.notify_all();
    return;
  }

  // Prune dead owners first
  for (auto it = rt.companions.begin(); it != rt.companions.end();) {
    if (!IsWindow(it->first) || specs_copy.find(it->first) == specs_copy.end()) {
      destroy_companion(rt, it->second);
      it = rt.companions.erase(it);
    } else {
      ++it;
    }
  }

  std::vector<HWND> refresh_owners;
  const auto exclude_list = build_exclude_list(rt);
  for (const auto& [owner, spec] : specs_copy) {
    if (!IsWindow(owner)) continue;
    auto& comp = rt.companions[owner];
    comp.owner_hwnd = owner;

    if (!spec.enabled || spec.rects.empty() || spec.sigma_px <= 0.1f || !IsWindowVisible(owner)) {
      hide_companion(comp);
      continue;
    }

    std::vector<BlurShapeRect> inset_rects;
    inset_rects.reserve(spec.rects.size());
    int32_t bbox_l = 0, bbox_t = 0, bbox_r = 0, bbox_b = 0;
    for (const auto& raw_r : spec.rects) {
      if (raw_r.width < 4 || raw_r.height < 4) continue;
      BlurShapeRect ir{};
      compute_inset_rect(raw_r, ir);
      if (inset_rects.empty()) {
        bbox_l = ir.screen_x;
        bbox_t = ir.screen_y;
        bbox_r = ir.screen_x + ir.width;
        bbox_b = ir.screen_y + ir.height;
      } else {
        bbox_l = (std::min)(bbox_l, ir.screen_x);
        bbox_t = (std::min)(bbox_t, ir.screen_y);
        bbox_r = (std::max)(bbox_r, ir.screen_x + ir.width);
        bbox_b = (std::max)(bbox_b, ir.screen_y + ir.height);
      }
      inset_rects.push_back(ir);
    }
    if (inset_rects.empty()) {
      hide_companion(comp);
      continue;
    }

    const int32_t bbox_w = bbox_r - bbox_l;
    const int32_t bbox_h = bbox_b - bbox_t;

    const uint64_t poll_tick = ++rt.poll_tick_seq;
    uint64_t mon_frame_gen = 0;
    bool mon_has_frame = false;
    bool want_dxgi = rt.liquid_d3d.is_ready() && (spec.multi_rect || inset_rects[0].radius_px > 0);
    if (want_dxgi) {
      const int32_t cx = bbox_l + bbox_w / 2;
      const int32_t cy = bbox_t + bbox_h / 2;
      if (spec.multi_rect) {
        if (!comp.active || comp.last_rendered_frame_gen == 0) {
          RECT dock_excl{};
          const RECT* dock_excl_ptr = compute_dock_exclude_rect(rt, dock_excl) ? &dock_excl : nullptr;
          want_dxgi = rt.liquid_d3d.poll_monitor_for_point(
              cx, cy, mon_frame_gen, mon_has_frame, poll_tick, dock_excl_ptr) &&
              mon_has_frame;
        } else {
          mon_frame_gen = comp.last_rendered_frame_gen;
          mon_has_frame = true;
        }
      } else {
        if (!comp.d3d_clean_captured) {
          if (run_clean_dock_capture_pulse(rt, owner, comp.blur_hwnd, cx, cy, mon_frame_gen)) {
            mon_has_frame = true;
            comp.d3d_clean_captured = true;
          } else {
            want_dxgi = rt.liquid_d3d.poll_monitor_for_point(cx, cy, mon_frame_gen, mon_has_frame, poll_tick) &&
                mon_has_frame;
          }
        } else {
          mon_frame_gen = comp.last_rendered_frame_gen;
          mon_has_frame = mon_frame_gen != 0;
          if (!mon_has_frame) {
            want_dxgi = rt.liquid_d3d.poll_monitor_for_point(cx, cy, mon_frame_gen, mon_has_frame, poll_tick) &&
                mon_has_frame;
          }
        }
      }
    }

    const bool has_live_surface =
        comp.blur_hwnd && IsWindow(comp.blur_hwnd) &&
        comp.uses_d3d11 == want_dxgi &&
        (comp.uses_d3d11
             ? (comp.d3d_target.impl != nullptr)
             : (comp.mag_hwnd && IsWindow(comp.mag_hwnd) && comp.target && comp.root_visual));

    const int32_t reuse_margin = (spec.multi_rect && comp.uses_d3d11) ? 24 : 0;
    bool alloc_moved = false;
    bool fits_alloc =
        has_live_surface &&
        bbox_l >= comp.alloc_x && bbox_t >= comp.alloc_y &&
        bbox_r <= comp.alloc_x + comp.alloc_w &&
        bbox_b <= comp.alloc_y + comp.alloc_h;
    if (fits_alloc && reuse_margin > 0) {
      const POINT cpt{bbox_l + bbox_w / 2, bbox_t + bbox_h / 2};
      HMONITOR hmon = MonitorFromPoint(cpt, MONITOR_DEFAULTTONEAREST);
      MONITORINFO mi{};
      mi.cbSize = sizeof(mi);
      if (hmon && GetMonitorInfoW(hmon, &mi)) {
        const int32_t mon_l = static_cast<int32_t>(mi.rcMonitor.left);
        const int32_t mon_t = static_cast<int32_t>(mi.rcMonitor.top);
        const int32_t mon_r = static_cast<int32_t>(mi.rcMonitor.right);
        const int32_t mon_b = static_cast<int32_t>(mi.rcMonitor.bottom);
        const int32_t req_l = (std::min)(reuse_margin, (std::max)(0, bbox_l - mon_l));
        const int32_t req_t = (std::min)(reuse_margin, (std::max)(0, bbox_t - mon_t));
        const int32_t req_r = (std::min)(reuse_margin, (std::max)(0, mon_r - bbox_r));
        const int32_t req_b = (std::min)(reuse_margin, (std::max)(0, mon_b - bbox_b));
        if ((bbox_l - comp.alloc_x) < req_l ||
            (bbox_t - comp.alloc_y) < req_t ||
            (comp.alloc_x + comp.alloc_w - bbox_r) < req_r ||
            (comp.alloc_y + comp.alloc_h - bbox_b) < req_b) {
          fits_alloc = false;
        }
      }
    }
    if (!fits_alloc && has_live_surface && comp.uses_d3d11 && spec.multi_rect &&
        bbox_w + reuse_margin * 2 <= comp.alloc_w &&
        bbox_h + reuse_margin * 2 <= comp.alloc_h) {
      // Reuse existing DXGI swapchain & HWND across menu switches by translating alloc_x/alloc_y.
      int32_t new_ax = bbox_l - (comp.alloc_w - bbox_w) / 2;
      int32_t new_ay = bbox_t - (comp.alloc_h - bbox_h) / 2;
      const POINT cpt{bbox_l + bbox_w / 2, bbox_t + bbox_h / 2};
      HMONITOR hmon = MonitorFromPoint(cpt, MONITOR_DEFAULTTONEAREST);
      MONITORINFO mi{};
      mi.cbSize = sizeof(mi);
      if (hmon && GetMonitorInfoW(hmon, &mi)) {
        const int32_t mon_l = static_cast<int32_t>(mi.rcMonitor.left);
        const int32_t mon_t = static_cast<int32_t>(mi.rcMonitor.top);
        const int32_t mon_r = static_cast<int32_t>(mi.rcMonitor.right);
        const int32_t mon_b = static_cast<int32_t>(mi.rcMonitor.bottom);
        new_ax = std::clamp(new_ax, mon_l, (std::max)(mon_l, mon_r - comp.alloc_w));
        new_ay = std::clamp(new_ay, mon_t, (std::max)(mon_t, mon_b - comp.alloc_h));
      }
      if (new_ax <= bbox_l && new_ay <= bbox_t &&
          new_ax + comp.alloc_w >= bbox_r && new_ay + comp.alloc_h >= bbox_b) {
        comp.alloc_x = new_ax;
        comp.alloc_y = new_ay;
        alloc_moved = true;
        fits_alloc = true;
      }
    }
    if (!fits_alloc) {
      destroy_companion(rt, comp);
      int32_t ax = 0, ay = 0, aw = 0, ah = 0;
      compute_companion_alloc_bounds(
          spec.multi_rect, want_dxgi, inset_rects[0], bbox_l, bbox_t, bbox_w, bbox_h, ax, ay, aw, ah);
      bool created = false;
      if (want_dxgi) {
        created = ensure_dxgi_companion_created(rt, comp, owner, ax, ay, aw, ah);
        if (!created) {
          want_dxgi = false;
        }
      }
      if (!want_dxgi) {
        compute_companion_alloc_bounds(
            spec.multi_rect, false, inset_rects[0], bbox_l, bbox_t, bbox_w, bbox_h, ax, ay, aw, ah);
        created = ensure_companion_created(rt, comp, ax, ay, aw, ah);
      }
      if (!created) {
        hide_companion(comp);
        continue;
      }
    }

    const bool was_inactive = !comp.active;

    if (comp.uses_d3d11) {
      const bool needs_render =
          was_inactive ||
          alloc_moved ||
          comp.last_rendered_frame_gen != mon_frame_gen ||
          comp.d3d_rendered_rects != inset_rects ||
          std::fabs(comp.d3d_rendered_sigma - spec.sigma_px) > 0.02f ||
          std::fabs(comp.d3d_rendered_sat - spec.saturation) > 0.005f;
      if (needs_render &&
          !render_companion_d3d11(rt, comp, inset_rects, spec.sigma_px, spec.saturation, mon_frame_gen)) {
        // Fallback immediately to WC_MAGNIFIER if DXGI lost or render failed mid-frame.
        destroy_companion(rt, comp);
        int32_t ax = 0, ay = 0, aw = 0, ah = 0;
        compute_companion_alloc_bounds(
            spec.multi_rect, false, inset_rects[0], bbox_l, bbox_t, bbox_w, bbox_h, ax, ay, aw, ah);
        if (!ensure_companion_created(rt, comp, ax, ay, aw, ah)) {
          hide_companion(comp);
          continue;
        }
      } else {
        comp.applied_sigma = spec.sigma_px;
        comp.applied_sat = spec.saturation;
        comp.applied_multi_rect = spec.multi_rect;
        comp.applied_rects = std::move(inset_rects);
        comp.applied_x = bbox_l;
        comp.applied_y = bbox_t;
        comp.applied_w = bbox_w;
        comp.applied_h = bbox_h;
        comp.active = true;

        const bool need_show = was_inactive || !IsWindowVisible(comp.blur_hwnd);
        if (spec.multi_rect && need_show) {
          DWORD owner_cloaked = 0;
          DwmGetWindowAttribute(owner, DWMWA_CLOAKED, &owner_cloaked, sizeof(owner_cloaked));
          if (owner_cloaked != 0) {
            rt.liquid_d3d.park_hidden_for_open(comp.d3d_target);
          } else {
            rt.liquid_d3d.play_open_animation(comp.d3d_target, 0.0f);
          }
        }
        if (need_show || alloc_moved) {
          SetWindowPos(
              comp.blur_hwnd,
              owner,
              comp.alloc_x,
              comp.alloc_y,
              comp.alloc_w,
              comp.alloc_h,
              SWP_NOACTIVATE | (need_show ? SWP_SHOWWINDOW : 0));
        } else if (!is_companion_stacked_behind_owner(owner, comp.blur_hwnd)) {
          SetWindowPos(comp.blur_hwnd, owner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        continue;
      }
    }

    const bool region_changed =
        was_inactive || !comp.active || comp.applied_multi_rect != spec.multi_rect || comp.applied_rects != inset_rects;

    bool rgn_updated = false;
    if (region_changed) {
      while (comp.shape_visuals.size() > inset_rects.size()) {
        auto& back = comp.shape_visuals.back();
        if (back.visual) {
          comp.root_visual.Children().Remove(back.visual);
          back.visual.Clip(nullptr);
          back.visual.Brush(nullptr);
        }
        back.brush = nullptr;
        comp.shape_visuals.pop_back();
      }
      while (comp.shape_visuals.size() < inset_rects.size()) {
        auto clip_geom = rt.compositor.CreateRoundedRectangleGeometry();
        auto clip = rt.compositor.CreateGeometricClip(clip_geom);
        auto visual = rt.compositor.CreateSpriteVisual();
        visual.Clip(clip);
        comp.root_visual.Children().InsertAtTop(visual);
        comp.shape_visuals.push_back(BlurShapeVisual{std::move(visual), std::move(clip_geom)});
      }

      for (size_t i = 0; i < inset_rects.size(); ++i) {
        const auto& ir = inset_rects[i];
        auto& sv = comp.shape_visuals[i];
        const int32_t rel_x = ir.screen_x - comp.alloc_x;
        const int32_t rel_y = ir.screen_y - comp.alloc_y;
        sv.visual.Offset({static_cast<float>(rel_x), static_cast<float>(rel_y), 0.0f});
        sv.visual.Size({static_cast<float>(ir.width), static_cast<float>(ir.height)});
        sv.clip_geom.Offset({0.0f, 0.0f});
        sv.clip_geom.Size({static_cast<float>(ir.width), static_cast<float>(ir.height)});
        sv.clip_geom.CornerRadius({static_cast<float>(ir.radius_px), static_cast<float>(ir.radius_px)});

        if (!sv.brush) {
          auto brush = rt.effect_factory.CreateBrush();
          brush.SetSourceParameter(L"Backdrop", rt.backdrop_brush);
          sv.brush = std::move(brush);
          sv.applied_sigma = -1.0f;
          sv.applied_sat = -1.0f;
          sv.visual.Brush(sv.brush);
        }
      }

      const int32_t rel_x = bbox_l - comp.alloc_x;
      const int32_t rel_y = bbox_t - comp.alloc_y;
      if (spec.multi_rect) {
        HRGN rgn = build_multi_rect_window_rgn(inset_rects, comp.alloc_x, comp.alloc_y);
        if (rgn && SetWindowRgn(comp.blur_hwnd, rgn, was_inactive ? FALSE : TRUE)) {
          comp.rgn_l = rel_x;
          comp.rgn_t = rel_y;
          comp.rgn_r = rel_x + bbox_w;
          comp.rgn_b = rel_y + bbox_h;
          rgn_updated = true;
        } else if (rgn) {
          DeleteObject(rgn);
        }
      } else if (inset_rects[0].radius_px > 0) {
        const int32_t pad_x = (bbox_w >= bbox_h) ? 220 : 6;
        const int32_t pad_y = (bbox_w >= bbox_h) ? 6 : 220;
        const int32_t need_l = (std::max)(0, rel_x - 24);
        const int32_t need_r = (std::min)(comp.alloc_w, rel_x + bbox_w + 24);
        const int32_t need_t = (std::max)(0, rel_y - 2);
        const int32_t need_b = (std::min)(comp.alloc_h, rel_y + bbox_h + 2);
        if (comp.rgn_l < 0 || need_l < comp.rgn_l || need_r > comp.rgn_r || need_t < comp.rgn_t || need_b > comp.rgn_b) {
          const int32_t new_l = (std::max)(0, rel_x - pad_x);
          const int32_t new_t = (std::max)(0, rel_y - pad_y);
          const int32_t new_r = (std::min)(comp.alloc_w, rel_x + bbox_w + pad_x);
          const int32_t new_b = (std::min)(comp.alloc_h, rel_y + bbox_h + pad_y);
          HRGN rgn = CreateRectRgn(new_l, new_t, new_r, new_b);
          if (rgn && SetWindowRgn(comp.blur_hwnd, rgn, FALSE)) {
            comp.rgn_l = new_l;
            comp.rgn_t = new_t;
            comp.rgn_r = new_r;
            comp.rgn_b = new_b;
            rgn_updated = true;
          } else if (rgn) {
            DeleteObject(rgn);
          }
        }
      } else if (bbox_w < comp.alloc_w || bbox_h < comp.alloc_h || rel_x != 0 || rel_y != 0) {
        if (comp.rgn_l != rel_x || comp.rgn_t != rel_y || comp.rgn_r != rel_x + bbox_w || comp.rgn_b != rel_y + bbox_h) {
          HRGN rgn = CreateRectRgn(rel_x, rel_y, rel_x + bbox_w, rel_y + bbox_h);
          if (rgn && SetWindowRgn(comp.blur_hwnd, rgn, FALSE)) {
            comp.rgn_l = rel_x;
            comp.rgn_t = rel_y;
            comp.rgn_r = rel_x + bbox_w;
            comp.rgn_b = rel_y + bbox_h;
            rgn_updated = true;
          } else if (rgn) {
            DeleteObject(rgn);
          }
        }
      } else if (comp.rgn_l >= 0) {
        SetWindowRgn(comp.blur_hwnd, nullptr, FALSE);
        comp.rgn_l = -1;
        comp.rgn_t = -1;
        comp.rgn_r = -1;
        comp.rgn_b = -1;
        rgn_updated = true;
      }
    }

    for (size_t i = 0; i < comp.shape_visuals.size() && i < inset_rects.size(); ++i) {
      auto& sv = comp.shape_visuals[i];
      if (!sv.brush) continue;
      if (std::fabs(sv.applied_sigma - spec.sigma_px) > 0.02f) {
        sv.brush.Properties().InsertScalar(L"Blur.StandardDeviation", spec.sigma_px);
        sv.applied_sigma = spec.sigma_px;
      }
      if (std::fabs(sv.applied_sat - spec.saturation) > 0.005f) {
        sv.brush.Properties().InsertScalar(L"Sat.Saturation", spec.saturation);
        sv.applied_sat = spec.saturation;
      }
    }
    comp.applied_sigma = spec.sigma_px;
    comp.applied_sat = spec.saturation;

    comp.applied_multi_rect = spec.multi_rect;
    comp.applied_rects = std::move(inset_rects);
    comp.applied_x = bbox_l;
    comp.applied_y = bbox_t;
    comp.applied_w = bbox_w;
    comp.applied_h = bbox_h;
    comp.active = true;

    const bool show_needed = was_inactive || !IsWindowVisible(comp.blur_hwnd);
    if (comp.root_visual) {
      if (spec.multi_rect && show_needed) {
        DWORD owner_cloaked = 0;
        DwmGetWindowAttribute(owner, DWMWA_CLOAKED, &owner_cloaked, sizeof(owner_cloaked));
        comp.root_visual.Opacity(owner_cloaked != 0 ? 0.0f : 1.0f);
      } else if (show_needed) {
        comp.root_visual.Opacity(1.0f);
      }
    }
    if (show_needed) {
      // Show stationary full-span companion blur window directly behind owner_hwnd in Z-order.
      SetWindowPos(
          comp.blur_hwnd,
          owner,
          comp.alloc_x,
          comp.alloc_y,
          comp.alloc_w,
          comp.alloc_h,
          SWP_NOACTIVATE | SWP_SHOWWINDOW);
    } else if (!is_companion_stacked_behind_owner(owner, comp.blur_hwnd)) {
      SetWindowPos(comp.blur_hwnd, owner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    if (show_needed || rgn_updated || (!exclude_list.empty() && exclude_list != comp.last_excluded)) {
      refresh_owners.push_back(owner);
    }
  }

  for (HWND owner : refresh_owners) {
    auto it = rt.companions.find(owner);
    if (it != rt.companions.end() && it->second.active && !it->second.uses_d3d11) {
      refresh_magnifier_source(it->second, exclude_list);
    }
  }

  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    rt.applied_snapshots.clear();
    for (const auto& [owner, comp] : rt.companions) {
      rt.applied_snapshots[owner] = AppliedBlurSnapshot{
          comp.active,
          comp.applied_x,
          comp.applied_y,
          comp.applied_w,
          comp.applied_h,
          comp.applied_sigma,
          comp.blur_hwnd};
    }
    if (target_gen > rt.completed_sync_gen) {
      rt.completed_sync_gen = target_gen;
    }
  }

  update_adaptive_timer_locked(rt);
  rt.sync_cv.notify_all();
}

void process_timer_on_worker(BackdropBlurRuntime& rt) {
  if (rt.init_failed || !rt.mag_initialized) return;

  bool snapshot_dirty = false;
  bool any_popover_active = false;
  for (const auto& [owner, comp] : rt.companions) {
    if (comp.active && comp.uses_d3d11 && comp.applied_multi_rect && IsWindowVisible(owner)) {
      any_popover_active = true;
      break;
    }
  }

  RECT dock_excl{};
  const RECT* dock_excl_ptr = compute_dock_exclude_rect(rt, dock_excl) ? &dock_excl : nullptr;
  bool dock_pulse_due = false;
  if (!any_popover_active && rt.liquid_d3d.is_ready()) {
    HWND fg = GetForegroundWindow();
    if (fg && IsWindow(fg)) {
      DWORD fg_pid = 0;
      GetWindowThreadProcessId(fg, &fg_pid);
      if (fg_pid != 0 && fg_pid != GetCurrentProcessId() && !is_screenshot_foreground_window(fg)) {
        RECT fg_rc{};
        GetWindowRect(fg, &fg_rc);
        if (fg != rt.last_fg_hwnd || !EqualRect(&fg_rc, &rt.last_fg_rect)) {
          rt.last_fg_hwnd = fg;
          rt.last_fg_rect = fg_rc;
          rt.fg_dirty_at_ms = GetTickCount64();
          if (dock_excl_ptr != nullptr) {
            rt.dock_pulse_pending = true;
          }
        }
      }
    }
    if (rt.dock_pulse_pending && dock_excl_ptr != nullptr &&
        !is_screenshot_foreground_window(GetForegroundWindow()) &&
        (GetTickCount64() - rt.fg_dirty_at_ms >= 220)) {
      dock_pulse_due = true;
      rt.dock_pulse_pending = false;
    }
  }

  bool need_fallback_resync = false;
  const uint64_t poll_tick = ++rt.poll_tick_seq;
  const auto exclude_list = build_exclude_list(rt);
  for (auto it = rt.companions.begin(); it != rt.companions.end();) {
    HWND owner = it->first;
    auto& comp = it->second;
    if (!IsWindow(owner)) {
      destroy_companion(rt, comp);
      it = rt.companions.erase(it);
      snapshot_dirty = true;
      continue;
    }
    if (!IsWindowVisible(owner)) {
      if (comp.active) {
        snapshot_dirty = true;
      }
      hide_companion(comp);
      ++it;
      continue;
    }
    if (comp.active) {
      // Keep companion blur stacked immediately below owner_hwnd if Z-order shifted.
      if (!is_companion_stacked_behind_owner(owner, comp.blur_hwnd)) {
        SetWindowPos(comp.blur_hwnd, owner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      }
      if (comp.uses_d3d11) {
        if (any_popover_active) {
          // Never overwrite cached monitor texture while a visible DXGI popover is open (preserves WDA_NONE for screenshots).
          ++it;
          continue;
        }
        uint64_t frame_gen = 0;
        bool has_frame = false;
        const int32_t cx = comp.applied_x + comp.applied_w / 2;
        const int32_t cy = comp.applied_y + comp.applied_h / 2;
        if (dock_pulse_due && !comp.applied_multi_rect) {
          if (run_clean_dock_capture_pulse(rt, owner, comp.blur_hwnd, cx, cy, frame_gen)) {
            has_frame = true;
            comp.d3d_clean_captured = true;
            dock_pulse_due = false;
          }
        }
        if (!has_frame &&
            (!rt.liquid_d3d.poll_monitor_for_point(cx, cy, frame_gen, has_frame, poll_tick, dock_excl_ptr) ||
             !has_frame)) {
          need_fallback_resync = true;
        } else if (frame_gen != comp.last_rendered_frame_gen) {
          if (!render_companion_d3d11(
                  rt, comp, comp.applied_rects, comp.applied_sigma, comp.applied_sat, frame_gen)) {
            need_fallback_resync = true;
          }
        }
      } else {
        refresh_magnifier_source(comp, exclude_list);
      }
    }
    ++it;
  }

  if (snapshot_dirty) {
    std::lock_guard<std::mutex> lk(rt.mtx);
    rt.applied_snapshots.clear();
    for (const auto& [owner, comp] : rt.companions) {
      rt.applied_snapshots[owner] = AppliedBlurSnapshot{
          comp.active,
          comp.applied_x,
          comp.applied_y,
          comp.applied_w,
          comp.applied_h,
          comp.applied_sigma,
          comp.blur_hwnd};
    }
  }

  if (need_fallback_resync) {
    process_sync_on_worker(rt);
    return;
  }

  update_adaptive_timer_locked(rt);
}

void process_open_anim_on_worker(BackdropBlurRuntime& rt) {
  uint64_t target_gen = 0;
  std::unordered_map<HWND, PendingOpenAnim> anims_copy;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    anims_copy.swap(rt.pending_open_anims);
    target_gen = rt.requested_anim_gen;
  }

  for (const auto& [owner, req] : anims_copy) {
    auto it = rt.companions.find(owner);
    if (it == rt.companions.end() || !it->second.active) continue;
    auto& comp = it->second;

    if (comp.uses_d3d11) {
      if (!req.has_anim) {
        rt.liquid_d3d.play_open_animation(comp.d3d_target, 0.0f);
      } else {
        const float ox = std::clamp(req.anim.origin_x_norm, 0.0f, 1.0f);
        const float oy = std::clamp(req.anim.origin_y_norm, 0.0f, 1.0f);
        gg::LiquidGlassOpenAnimParams params{};
        params.spring_enabled = req.anim.spring_enabled != 0;
        params.center_x = static_cast<float>(comp.applied_x - comp.alloc_x) +
                          ox * static_cast<float>((std::max)(1, comp.applied_w));
        params.center_y = static_cast<float>(comp.applied_y - comp.alloc_y) +
                          oy * static_cast<float>((std::max)(1, comp.applied_h));
        params.initial_scale_x = std::clamp(req.anim.initial_scale_x, 0.25f, 1.5f);
        params.initial_scale_y = std::clamp(req.anim.initial_scale_y, 0.25f, 1.5f);
        params.initial_offset_y_px = std::clamp(req.anim.initial_offset_y_px, -120.0f, 120.0f);
        params.stiffness_x = std::clamp(req.anim.stiffness_x, 40.0f, 2000.0f);
        params.damping_x = std::clamp(req.anim.damping_x, 2.0f, 200.0f);
        params.mass_x = std::clamp(req.anim.mass_x, 0.1f, 10.0f);
        params.stiffness_y = std::clamp(req.anim.stiffness_y, 40.0f, 2000.0f);
        params.damping_y = std::clamp(req.anim.damping_y, 2.0f, 200.0f);
        params.mass_y = std::clamp(req.anim.mass_y, 0.1f, 10.0f);
        params.opacity_duration_sec = std::clamp(req.anim.opacity_duration_sec, 0.0f, 1.0f);
        rt.liquid_d3d.play_jelly_open_animation(comp.d3d_target, params);
      }
    } else if (comp.root_visual) {
      const float op_dur = req.has_anim ? std::clamp(req.anim.opacity_duration_sec, 0.0f, 1.0f) : 0.0f;
      if (op_dur <= 0.005f || !rt.compositor) {
        comp.root_visual.Opacity(1.0f);
      } else {
        try {
          auto anim = rt.compositor.CreateScalarKeyFrameAnimation();
          anim.InsertKeyFrame(0.0f, 0.0f);
          anim.InsertKeyFrame(1.0f, 1.0f);
          anim.Duration(wf::TimeSpan{static_cast<int64_t>(op_dur * 10000000.0f)});
          comp.root_visual.Opacity(1.0f);
          comp.root_visual.StartAnimation(L"Opacity", anim);
        } catch (...) {
          comp.root_visual.Opacity(1.0f);
        }
      }
    }
  }

  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (target_gen > rt.completed_anim_gen) {
      rt.completed_anim_gen = target_gen;
    }
  }
  rt.sync_cv.notify_all();
}

void process_close_anim_on_worker(BackdropBlurRuntime& rt) {
  uint64_t target_gen = 0;
  std::unordered_map<HWND, PendingCloseAnim> anims_copy;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    anims_copy.swap(rt.pending_close_anims);
    target_gen = rt.requested_close_anim_gen;
  }

  for (const auto& [owner, req] : anims_copy) {
    auto it = rt.companions.find(owner);
    if (it == rt.companions.end() || !it->second.active) continue;
    auto& comp = it->second;

    if (comp.uses_d3d11) {
      gg::LiquidGlassCloseAnimParams params{};
      if (!req.has_anim) {
        params.scale_enabled = false;
        params.duration_sec = 0.08f;
        params.opacity_duration_sec = 0.08f;
      } else {
        const float ox = std::clamp(req.anim.origin_x_norm, 0.0f, 1.0f);
        const float oy = std::clamp(req.anim.origin_y_norm, 0.0f, 1.0f);
        params.scale_enabled = req.anim.scale_enabled != 0;
        params.center_x = static_cast<float>(comp.applied_x - comp.alloc_x) +
                          ox * static_cast<float>((std::max)(1, comp.applied_w));
        params.center_y = static_cast<float>(comp.applied_y - comp.alloc_y) +
                          oy * static_cast<float>((std::max)(1, comp.applied_h));
        params.target_scale_x = std::clamp(req.anim.target_scale_x, 0.25f, 1.5f);
        params.target_scale_y = std::clamp(req.anim.target_scale_y, 0.25f, 1.5f);
        params.target_offset_y_px = std::clamp(req.anim.target_offset_y_px, -120.0f, 120.0f);
        params.duration_sec = std::clamp(req.anim.duration_sec, 0.0f, 1.0f);
        params.opacity_duration_sec = std::clamp(req.anim.opacity_duration_sec, 0.0f, 1.0f);
      }
      rt.liquid_d3d.play_jelly_close_animation(comp.d3d_target, params);
    } else if (comp.root_visual) {
      const float op_dur = req.has_anim ? std::clamp(req.anim.opacity_duration_sec, 0.0f, 1.0f) : 0.08f;
      if (op_dur <= 0.005f || !rt.compositor) {
        comp.root_visual.Opacity(0.0f);
      } else {
        try {
          auto anim = rt.compositor.CreateScalarKeyFrameAnimation();
          anim.InsertKeyFrame(0.0f, 1.0f);
          anim.InsertKeyFrame(1.0f, 0.0f);
          anim.Duration(wf::TimeSpan{static_cast<int64_t>(op_dur * 10000000.0f)});
          comp.root_visual.StartAnimation(L"Opacity", anim);
        } catch (...) {
          comp.root_visual.Opacity(0.0f);
        }
      }
    }
  }

  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (target_gen > rt.completed_close_anim_gen) {
      rt.completed_close_anim_gen = target_gen;
    }
  }
  rt.sync_cv.notify_all();
}

LRESULT CALLBACK blur_msg_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& rt = blur_rt();
  switch (msg) {
    case WM_GG_BLUR_SYNC:
      process_sync_on_worker(rt);
      return 0;
    case WM_GG_BLUR_OPEN_ANIM:
      process_open_anim_on_worker(rt);
      return 0;
    case WM_GG_BLUR_CLOSE_ANIM:
      process_close_anim_on_worker(rt);
      return 0;
    case WM_GG_BLUR_DESTROY: {
      HWND owner = reinterpret_cast<HWND>(wparam);
      {
        std::lock_guard<std::mutex> lk(rt.mtx);
        rt.desired_specs.erase(owner);
        rt.applied_snapshots.erase(owner);
        rt.pending_open_anims.erase(owner);
        rt.pending_close_anims.erase(owner);
      }
      auto it = rt.companions.find(owner);
      if (it != rt.companions.end()) {
        destroy_companion(rt, it->second);
        rt.companions.erase(it);
      }
      update_adaptive_timer_locked(rt);
      rt.sync_cv.notify_all();
      return 0;
    }
    case WM_TIMER:
      if (wparam == kBlurRefreshTimerId) {
        process_timer_on_worker(rt);
        return 0;
      }
      break;
    case WM_GG_BLUR_QUIT:
      PostQuitMessage(0);
      return 0;
    default:
      break;
  }
  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

bool init_composition_stack(BackdropBlurRuntime& rt) {
  HRESULT hr = RoInitialize(RO_INIT_SINGLETHREADED);
  const bool ro_inited = SUCCEEDED(hr);
  if (FAILED(hr) && hr != RPC_E_CHANGED_MODE) {
    return false;
  }

  DispatcherQueueOptions dq_opts{};
  dq_opts.dwSize = sizeof(dq_opts);
  dq_opts.threadType = DQTYPE_THREAD_CURRENT;
  dq_opts.apartmentType = DQTAT_COM_STA;
  if (FAILED(CreateDispatcherQueueController(dq_opts, rt.dq_controller.put()))) {
    if (ro_inited) RoUninitialize();
    return false;
  }

  if (!MagInitialize()) {
    rt.dq_controller = nullptr;
    if (ro_inited) RoUninitialize();
    return false;
  }
  rt.mag_initialized = true;

  try {
    rt.compositor = wuc::Compositor();
    rt.backdrop_brush = rt.compositor.CreateBackdropBrush();

    auto param = wuc::CompositionEffectSourceParameter(L"Backdrop");
    auto sat = winrt::make_self<SaturationD2DEffect>(param, 1.34f);
    auto blur = winrt::make_self<GaussianBlurD2DEffect>(sat.as<wge::IGraphicsEffectSource>(), 5.5f);
    rt.effect_factory = rt.compositor.CreateEffectFactory(
        blur.as<wge::IGraphicsEffect>(),
        {L"Blur.StandardDeviation", L"Sat.Saturation"});

    // Initialize D3D11 + HLSL Liquid Glass over DXGI Desktop Duplication (best-effort; falls back cleanly to Magnifier).
    rt.liquid_d3d.init(true);
    return true;
  } catch (...) {
    rt.liquid_d3d.shutdown();
    rt.effect_factory = nullptr;
    rt.backdrop_brush = nullptr;
    rt.compositor = nullptr;
    MagUninitialize();
    rt.mag_initialized = false;
    rt.dq_controller = nullptr;
    if (ro_inited) RoUninitialize();
    return false;
  }
}

void blur_worker_main() {
  SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  auto& rt = blur_rt();

  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (rt.stop_requested) {
      rt.init_failed = true;
      rt.ready = true;
      rt.ready_cv.notify_all();
      return;
    }
  }

  HINSTANCE hinst = GetModuleHandleW(nullptr);
  WNDCLASSEXW msg_wc{};
  msg_wc.cbSize = sizeof(msg_wc);
  msg_wc.lpfnWndProc = blur_msg_wnd_proc;
  msg_wc.hInstance = hinst;
  msg_wc.lpszClassName = kBlurMsgClassName;
  RegisterClassExW(&msg_wc);

  WNDCLASSEXW comp_wc{};
  comp_wc.cbSize = sizeof(comp_wc);
  comp_wc.lpfnWndProc = blur_companion_wnd_proc;
  comp_wc.hInstance = hinst;
  comp_wc.hbrBackground = nullptr;
  comp_wc.lpszClassName = kBlurCompanionClassName;
  RegisterClassExW(&comp_wc);

  HWND msg_hwnd = CreateWindowExW(
      0, kBlurMsgClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, hinst, nullptr);
  const bool comp_ok = msg_hwnd != nullptr && init_composition_stack(rt);

  bool should_pump = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.stop_requested) {
      rt.msg_hwnd = msg_hwnd;
      should_pump = (msg_hwnd != nullptr);
    }
    rt.init_failed = !comp_ok;
    rt.ready = true;
  }
  rt.ready_cv.notify_all();

  if (should_pump) {
    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
  }

  for (auto& [_, comp] : rt.companions) {
    destroy_companion(rt, comp);
  }
  rt.companions.clear();
  if (rt.current_timer_ms != 0 && msg_hwnd) {
    KillTimer(msg_hwnd, kBlurRefreshTimerId);
    rt.current_timer_ms = 0;
  }
  if (msg_hwnd) {
    DestroyWindow(msg_hwnd);
  }
  rt.liquid_d3d.shutdown();
  rt.effect_factory = nullptr;
  rt.backdrop_brush = nullptr;
  rt.compositor = nullptr;
  if (rt.mag_initialized) {
    MagUninitialize();
    rt.mag_initialized = false;
  }
  rt.dq_controller = nullptr;
  if (comp_ok) {
    RoUninitialize();
  }
}

void ensure_runtime_started() {
  auto& rt = blur_rt();
  std::unique_lock<std::mutex> lk(rt.mtx);
  if (rt.stop_requested) return;
  if (!rt.started) {
    rt.started = true;
    rt.ready = false;
    rt.worker = std::thread(blur_worker_main);
  }
  rt.ready_cv.wait(lk, [&rt]() { return rt.ready || rt.stop_requested; });
}

}  // namespace

void BackdropBlurRuntime::shutdown() {
  std::thread joiner;
  HWND msg_target = nullptr;
  {
    std::lock_guard<std::mutex> lk(mtx);
    stop_requested = true;
    desired_specs.clear();
    pending_open_anims.clear();
    pending_close_anims.clear();
    sync_msg_queued.store(false, std::memory_order_release);
    msg_target = msg_hwnd;
    msg_hwnd = nullptr;
    if (started) {
      started = false;
      joiner = std::move(worker);
    }
  }
  ready_cv.notify_all();
  sync_cv.notify_all();
  if (msg_target) {
    PostMessageW(msg_target, WM_GG_BLUR_QUIT, 0, 0);
  }
  if (joiner.joinable()) {
    joiner.join();
  }
}

namespace gg {

void prewarm_backdrop_blur_runtime() noexcept {
  try {
    auto& rt = blur_rt();
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (rt.started || rt.stop_requested) return;
    rt.started = true;
    rt.ready = false;
    rt.worker = std::thread(blur_worker_main);
  } catch (...) {
  }
}

void notify_backdrop_scene_activity() noexcept {
  blur_rt().last_activity_ms.store(GetTickCount64(), std::memory_order_relaxed);
}

void notify_owner_window_positioned(HWND owner_hwnd, bool visible) noexcept {
  (void)visible;
  if (!owner_hwnd) return;
  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  bool tracked = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.started || rt.stop_requested) return;
    auto it = rt.desired_specs.find(owner_hwnd);
    if (it != rt.desired_specs.end()) {
      tracked = true;
      ++rt.requested_sync_gen;
      msg_target = rt.msg_hwnd;
    }
  }
  if (tracked && msg_target) {
    rt.last_activity_ms.store(GetTickCount64(), std::memory_order_relaxed);
    if (!rt.sync_msg_queued.exchange(true, std::memory_order_acq_rel)) {
      PostMessageW(msg_target, WM_GG_BLUR_SYNC, 0, 0);
    }
  }
}

void destroy_window_backdrop_blur(HWND owner_hwnd) noexcept {
  if (!owner_hwnd) return;
  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  bool tracked = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.started || rt.stop_requested) return;
    tracked = rt.desired_specs.erase(owner_hwnd) > 0;
    msg_target = rt.msg_hwnd;
  }
  if (tracked && msg_target) {
    PostMessageW(msg_target, WM_GG_BLUR_DESTROY, reinterpret_cast<WPARAM>(owner_hwnd), 0);
  }
}

void shutdown_backdrop_blur_runtime() noexcept {
  blur_rt().shutdown();
}

HWND get_backdrop_blur_hwnd(HWND owner_hwnd) noexcept {
  if (!owner_hwnd) return nullptr;
  auto& rt = blur_rt();
  std::lock_guard<std::mutex> lk(rt.mtx);
  auto it = rt.applied_snapshots.find(owner_hwnd);
  if (it == rt.applied_snapshots.end() || !it->second.active) {
    return nullptr;
  }
  return it->second.blur_hwnd;
}

}  // namespace gg

namespace {

GgResult sync_backdrop_blur_spec(HWND owner, DesiredBlurSpec spec) {
  ensure_runtime_started();

  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  uint64_t wait_gen = 0;
  bool should_wait = false;
  bool init_failed = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (rt.stop_requested) {
      return gg::ok_result();
    }
    auto snap_it = rt.applied_snapshots.find(owner);
    const bool already_active =
        (snap_it != rt.applied_snapshots.end() && snap_it->second.active);
    should_wait = (spec.enabled && !already_active) || (!spec.enabled && already_active);
    init_failed = rt.init_failed;
    rt.desired_specs[owner] = std::move(spec);
    wait_gen = ++rt.requested_sync_gen;
    msg_target = rt.msg_hwnd;
  }
  rt.last_activity_ms.store(GetTickCount64(), std::memory_order_relaxed);
  if (msg_target && !rt.sync_msg_queued.exchange(true, std::memory_order_acq_rel)) {
    PostMessageW(msg_target, WM_GG_BLUR_SYNC, 0, 0);
  }
  if (should_wait && !init_failed) {
    std::unique_lock<std::mutex> lk(rt.mtx);
    rt.sync_cv.wait_for(lk, std::chrono::milliseconds(120), [&rt, wait_gen]() {
      return rt.completed_sync_gen >= wait_gen || rt.stop_requested;
    });
  }
  return gg::ok_result();
}

}  // namespace

extern "C" {

GgResult gg_sync_window_backdrop_blur(
    intptr_t owner_hwnd_raw,
    uint8_t enabled,
    int32_t screen_x,
    int32_t screen_y,
    int32_t width,
    int32_t height,
    int32_t radius_px,
    float blur_sigma_px,
    float saturation) {
  HWND owner = reinterpret_cast<HWND>(owner_hwnd_raw);
  if (!owner || !IsWindow(owner)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid owner HWND");
  }

  DesiredBlurSpec spec{};
  spec.multi_rect = false;
  spec.sigma_px = (std::max)(0.0f, (std::min)(64.0f, blur_sigma_px));
  spec.saturation = (std::max)(0.0f, (std::min)(3.0f, saturation));
  const int32_t w = (std::max)(0, (std::min)(8192, width));
  const int32_t h = (std::max)(0, (std::min)(8192, height));
  spec.enabled = enabled != 0 && w >= 4 && h >= 4 && spec.sigma_px > 0.1f;
  if (spec.enabled) {
    spec.rects.push_back(BlurShapeRect{
        screen_x,
        screen_y,
        w,
        h,
        (std::max)(0, radius_px),
    });
  }
  return sync_backdrop_blur_spec(owner, std::move(spec));
}

GgResult gg_sync_window_backdrop_blur_rects(
    intptr_t owner_hwnd_raw,
    uint8_t enabled,
    const GgRegionRect* screen_rects,
    uint32_t rect_count,
    float blur_sigma_px,
    float saturation) {
  HWND owner = reinterpret_cast<HWND>(owner_hwnd_raw);
  if (!owner || !IsWindow(owner)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid owner HWND");
  }

  DesiredBlurSpec spec{};
  spec.multi_rect = true;
  spec.sigma_px = (std::max)(0.0f, (std::min)(64.0f, blur_sigma_px));
  spec.saturation = (std::max)(0.0f, (std::min)(3.0f, saturation));
  if (enabled != 0 && screen_rects != nullptr && rect_count > 0 && spec.sigma_px > 0.1f) {
    const uint32_t limit = (std::min)(rect_count, uint32_t(32));
    spec.rects.reserve(limit);
    for (uint32_t i = 0; i < limit; ++i) {
      const int32_t w = (std::max)(0, (std::min)(8192, screen_rects[i].width));
      const int32_t h = (std::max)(0, (std::min)(8192, screen_rects[i].height));
      if (w < 4 || h < 4) continue;
      spec.rects.push_back(BlurShapeRect{
          screen_rects[i].x,
          screen_rects[i].y,
          w,
          h,
          (std::max)(0, screen_rects[i].radius),
      });
    }
    spec.enabled = !spec.rects.empty();
  }
  return sync_backdrop_blur_spec(owner, std::move(spec));
}

GgResult gg_get_window_backdrop_blur_state(
    intptr_t owner_hwnd_raw,
    uint8_t* out_active,
    int32_t* out_left,
    int32_t* out_top,
    int32_t* out_width,
    int32_t* out_height,
    float* out_sigma_px) {
  if (!out_active || !out_left || !out_top || !out_width || !out_height || !out_sigma_px) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output pointer");
  }
  *out_active = 0;
  *out_left = 0;
  *out_top = 0;
  *out_width = 0;
  *out_height = 0;
  *out_sigma_px = 0.0f;

  HWND owner = reinterpret_cast<HWND>(owner_hwnd_raw);
  if (!owner || !IsWindow(owner)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid owner HWND");
  }

  auto& rt = blur_rt();
  std::unique_lock<std::mutex> lk(rt.mtx);
  if (!rt.started || rt.init_failed) {
    return gg::ok_result();
  }

  const uint64_t wait_gen = rt.requested_sync_gen;
  if (rt.completed_sync_gen < wait_gen) {
    rt.sync_cv.wait_for(lk, std::chrono::milliseconds(500), [&rt, wait_gen]() {
      return rt.completed_sync_gen >= wait_gen || rt.stop_requested;
    });
  }

  auto snap_it = rt.applied_snapshots.find(owner);
  if (snap_it == rt.applied_snapshots.end() || !snap_it->second.active || !IsWindowVisible(owner)) {
    return gg::ok_result();
  }

  *out_active = 1;
  *out_left = snap_it->second.left;
  *out_top = snap_it->second.top;
  *out_width = snap_it->second.width;
  *out_height = snap_it->second.height;
  *out_sigma_px = snap_it->second.sigma_px;
  return gg::ok_result();
}

GgResult gg_play_window_backdrop_open_animation(
    intptr_t owner_hwnd_raw,
    const GgBackdropOpenAnim* anim) {
  HWND owner = reinterpret_cast<HWND>(owner_hwnd_raw);
  if (!owner || !IsWindow(owner)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid owner HWND");
  }

  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  uint64_t wait_gen = 0;
  bool should_wait = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.started || rt.stop_requested || rt.init_failed || !rt.msg_hwnd) {
      return gg::ok_result();
    }
    PendingOpenAnim pending{};
    if (anim != nullptr) {
      pending.has_anim = true;
      pending.anim = *anim;
    }
    rt.pending_open_anims[owner] = pending;
    wait_gen = ++rt.requested_anim_gen;
    msg_target = rt.msg_hwnd;
    auto snap_it = rt.applied_snapshots.find(owner);
    should_wait = (snap_it != rt.applied_snapshots.end() && snap_it->second.active);
  }

  rt.last_activity_ms.store(GetTickCount64(), std::memory_order_relaxed);
  if (msg_target) {
    PostMessageW(msg_target, WM_GG_BLUR_OPEN_ANIM, 0, 0);
  }
  if (should_wait) {
    std::unique_lock<std::mutex> lk(rt.mtx);
    rt.sync_cv.wait_for(lk, std::chrono::milliseconds(80), [&rt, wait_gen]() {
      return rt.completed_anim_gen >= wait_gen || rt.stop_requested;
    });
  }
  return gg::ok_result();
}

GgResult gg_play_window_backdrop_close_animation(
    intptr_t owner_hwnd_raw,
    const GgBackdropCloseAnim* anim) {
  HWND owner = reinterpret_cast<HWND>(owner_hwnd_raw);
  if (!owner || !IsWindow(owner)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid owner HWND");
  }

  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  uint64_t wait_gen = 0;
  bool should_wait = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.started || rt.stop_requested || rt.init_failed || !rt.msg_hwnd) {
      return gg::ok_result();
    }
    PendingCloseAnim pending{};
    if (anim != nullptr) {
      pending.has_anim = true;
      pending.anim = *anim;
    }
    rt.pending_close_anims[owner] = pending;
    wait_gen = ++rt.requested_close_anim_gen;
    msg_target = rt.msg_hwnd;
    auto snap_it = rt.applied_snapshots.find(owner);
    should_wait = (snap_it != rt.applied_snapshots.end() && snap_it->second.active);
  }

  rt.last_activity_ms.store(GetTickCount64(), std::memory_order_relaxed);
  if (msg_target) {
    PostMessageW(msg_target, WM_GG_BLUR_CLOSE_ANIM, 0, 0);
  }
  if (should_wait) {
    std::unique_lock<std::mutex> lk(rt.mtx);
    rt.sync_cv.wait_for(lk, std::chrono::milliseconds(80), [&rt, wait_gen]() {
      return rt.completed_close_anim_gen >= wait_gen || rt.stop_requested;
    });
  }
  return gg::ok_result();
}

}  // extern "C"
