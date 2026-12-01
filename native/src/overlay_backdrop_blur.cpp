#include "common.hpp"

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
};

struct BlurShapeVisual {
  wuc::SpriteVisual visual{nullptr};
  wuc::CompositionRoundedRectangleGeometry clip_geom{nullptr};
};

struct BlurCompanionEntry {
  HWND owner_hwnd = nullptr;
  HWND blur_hwnd = nullptr;
  HWND mag_hwnd = nullptr;
  wucd::DesktopWindowTarget target{nullptr};
  wuc::ContainerVisual root_visual{nullptr};
  std::vector<BlurShapeVisual> shape_visuals;
  wuc::CompositionEffectBrush brush{nullptr};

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
  uint64_t requested_sync_gen = 0;
  uint64_t completed_sync_gen = 0;
  std::atomic<bool> sync_msg_queued{false};
  std::atomic<ULONGLONG> last_activity_ms{0};
  UINT current_timer_ms = 0;

  // Worker-thread only COM / Composition state
  bool mag_initialized = false;
  winrt::com_ptr<ABI::Windows::System::IDispatcherQueueController> dq_controller;
  wuc::Compositor compositor{nullptr};
  wuc::CompositionEffectFactory effect_factory{nullptr};
  wuc::CompositionBackdropBrush backdrop_brush{nullptr};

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
    const POINT center_pt{bbox_x + bbox_w / 2, bbox_y + bbox_h / 2};
    HMONITOR hmon = MonitorFromPoint(center_pt, MONITOR_DEFAULTTONEAREST);
    MONITORINFO mi{};
    mi.cbSize = sizeof(mi);
    if (!hmon || !GetMonitorInfoW(hmon, &mi)) {
      out_ax = bbox_x - 24;
      out_ay = bbox_y - 24;
      out_aw = bbox_w + 48;
      out_ah = bbox_h + 48;
      return;
    }
    const int32_t pad = 24;
    const int32_t raw_l = (std::max)(static_cast<int32_t>(mi.rcMonitor.left), bbox_x - pad);
    const int32_t raw_t = (std::max)(static_cast<int32_t>(mi.rcMonitor.top), bbox_y - pad);
    const int32_t raw_r = (std::min)(static_cast<int32_t>(mi.rcMonitor.right), bbox_x + bbox_w + pad);
    const int32_t raw_b = (std::min)(static_cast<int32_t>(mi.rcMonitor.bottom), bbox_y + bbox_h + pad);
    out_ax = (std::min)(bbox_x, raw_l);
    out_ay = (std::min)(bbox_y, raw_t);
    out_aw = (std::max)(bbox_w, raw_r - out_ax);
    out_ah = (std::max)(bbox_h, raw_b - out_ay);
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
    out_ay = by - 16;
    out_aw = bw + 128;
    out_ah = bh + 32;
    return;
  }

  if (bw >= bh) {
    out_ax = (std::min)(bx - 64, static_cast<int32_t>(mi.rcMonitor.left));
    const int32_t right = (std::max)(bx + bw + 64, static_cast<int32_t>(mi.rcMonitor.right));
    out_aw = (std::max)(bw, right - out_ax);
    out_ay = by - 16;
    out_ah = bh + 32;
  } else {
    out_ay = (std::min)(by - 64, static_cast<int32_t>(mi.rcMonitor.top));
    const int32_t bottom = (std::max)(by + bh + 64, static_cast<int32_t>(mi.rcMonitor.bottom));
    out_ah = (std::max)(bh, bottom - out_ay);
    out_ax = bx - 16;
    out_aw = bw + 32;
  }
}

std::vector<HWND> build_exclude_list(const BackdropBlurRuntime& rt) {
  std::vector<HWND> hwnds;
  gg::collect_overlay_hwnds(hwnds);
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
  comp.active = false;
}

void destroy_companion(BlurCompanionEntry& comp) {
  comp.active = false;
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
  for (auto& sv : comp.shape_visuals) {
    if (sv.visual) {
      sv.visual.Clip(nullptr);
      sv.visual.Brush(nullptr);
    }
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
  comp.brush = nullptr;
  if (comp.mag_hwnd && IsWindow(comp.mag_hwnd)) {
    DestroyWindow(comp.mag_hwnd);
    comp.mag_hwnd = nullptr;
  }
  if (comp.blur_hwnd && IsWindow(comp.blur_hwnd)) {
    DestroyWindow(comp.blur_hwnd);
    comp.blur_hwnd = nullptr;
  }
}

bool ensure_companion_created(
    BackdropBlurRuntime& rt,
    BlurCompanionEntry& comp,
    int32_t ax,
    int32_t ay,
    int32_t aw,
    int32_t ah) {
  if (comp.blur_hwnd && IsWindow(comp.blur_hwnd) && comp.mag_hwnd && IsWindow(comp.mag_hwnd) && comp.target &&
      comp.root_visual) {
    return true;
  }
  destroy_companion(comp);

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

    auto brush = rt.effect_factory.CreateBrush();
    brush.SetSourceParameter(L"Backdrop", rt.backdrop_brush);

    auto root_visual = rt.compositor.CreateContainerVisual();
    root_visual.Size({static_cast<float>(aw), static_cast<float>(ah)});
    target.Root(root_visual);

    comp.blur_hwnd = blur_hwnd;
    comp.mag_hwnd = mag_hwnd;
    comp.target = std::move(target);
    comp.root_visual = std::move(root_visual);
    comp.shape_visuals.clear();
    comp.brush = std::move(brush);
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
      destroy_companion(it->second);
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

    const bool fits_alloc =
        comp.blur_hwnd && IsWindow(comp.blur_hwnd) && comp.mag_hwnd && IsWindow(comp.mag_hwnd) && comp.target &&
        comp.root_visual &&
        bbox_l >= comp.alloc_x && bbox_t >= comp.alloc_y &&
        bbox_r <= comp.alloc_x + comp.alloc_w &&
        bbox_b <= comp.alloc_y + comp.alloc_h;
    if (!fits_alloc) {
      destroy_companion(comp);
      int32_t ax = 0, ay = 0, aw = 0, ah = 0;
      compute_companion_alloc_bounds(
          spec.multi_rect, inset_rects[0], bbox_l, bbox_t, bbox_w, bbox_h, ax, ay, aw, ah);
      if (!ensure_companion_created(rt, comp, ax, ay, aw, ah)) {
        hide_companion(comp);
        continue;
      }
    }

    const bool was_inactive = !comp.active;
    const bool region_changed =
        was_inactive || comp.applied_multi_rect != spec.multi_rect || comp.applied_rects != inset_rects;

    bool rgn_updated = false;
    if (region_changed) {
      while (comp.shape_visuals.size() > inset_rects.size()) {
        auto& back = comp.shape_visuals.back();
        if (back.visual) {
          comp.root_visual.Children().Remove(back.visual);
          back.visual.Clip(nullptr);
          back.visual.Brush(nullptr);
        }
        comp.shape_visuals.pop_back();
      }
      while (comp.shape_visuals.size() < inset_rects.size()) {
        auto clip_geom = rt.compositor.CreateRoundedRectangleGeometry();
        auto clip = rt.compositor.CreateGeometricClip(clip_geom);
        auto visual = rt.compositor.CreateSpriteVisual();
        visual.Brush(comp.brush);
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

    if (std::fabs(comp.applied_sigma - spec.sigma_px) > 0.02f) {
      comp.brush.Properties().InsertScalar(L"Blur.StandardDeviation", spec.sigma_px);
      comp.applied_sigma = spec.sigma_px;
    }
    if (std::fabs(comp.applied_sat - spec.saturation) > 0.005f) {
      comp.brush.Properties().InsertScalar(L"Sat.Saturation", spec.saturation);
      comp.applied_sat = spec.saturation;
    }

    comp.applied_multi_rect = spec.multi_rect;
    comp.applied_rects = std::move(inset_rects);
    comp.applied_x = bbox_l;
    comp.applied_y = bbox_t;
    comp.applied_w = bbox_w;
    comp.applied_h = bbox_h;
    comp.active = true;

    if (was_inactive) {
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

    if (was_inactive || rgn_updated || (!exclude_list.empty() && exclude_list != comp.last_excluded)) {
      refresh_owners.push_back(owner);
    }
  }

  for (HWND owner : refresh_owners) {
    auto it = rt.companions.find(owner);
    if (it != rt.companions.end() && it->second.active) {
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
          comp.applied_sigma};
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
  const auto exclude_list = build_exclude_list(rt);
  for (auto it = rt.companions.begin(); it != rt.companions.end();) {
    HWND owner = it->first;
    auto& comp = it->second;
    if (!IsWindow(owner)) {
      destroy_companion(comp);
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
      refresh_magnifier_source(comp, exclude_list);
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
          comp.applied_sigma};
    }
  }

  update_adaptive_timer_locked(rt);
}

LRESULT CALLBACK blur_msg_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& rt = blur_rt();
  switch (msg) {
    case WM_GG_BLUR_SYNC:
      process_sync_on_worker(rt);
      return 0;
    case WM_GG_BLUR_DESTROY: {
      HWND owner = reinterpret_cast<HWND>(wparam);
      {
        std::lock_guard<std::mutex> lk(rt.mtx);
        rt.desired_specs.erase(owner);
        rt.applied_snapshots.erase(owner);
      }
      auto it = rt.companions.find(owner);
      if (it != rt.companions.end()) {
        destroy_companion(it->second);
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
    auto sat = winrt::make_self<SaturationD2DEffect>(param, 1.2f);
    auto blur = winrt::make_self<GaussianBlurD2DEffect>(sat.as<wge::IGraphicsEffectSource>(), 12.5f);
    rt.effect_factory = rt.compositor.CreateEffectFactory(
        blur.as<wge::IGraphicsEffect>(),
        {L"Blur.StandardDeviation", L"Sat.Saturation"});
    return true;
  } catch (...) {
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
    destroy_companion(comp);
  }
  rt.companions.clear();
  if (rt.current_timer_ms != 0 && msg_hwnd) {
    KillTimer(msg_hwnd, kBlurRefreshTimerId);
    rt.current_timer_ms = 0;
  }
  if (msg_hwnd) {
    DestroyWindow(msg_hwnd);
  }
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

}  // extern "C"
