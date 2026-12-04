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
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cwchar>
#include <memory>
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
constexpr UINT WM_GG_BLUR_WAKE = WM_APP + 315;
constexpr UINT WM_GG_BLUR_SAMPLE_TEST = WM_APP + 316;
constexpr UINT WM_GG_BLUR_SAMPLE_STRIP_LUM = WM_APP + 317;
constexpr UINT_PTR kBlurRefreshTimerId = 0x4742;
constexpr UINT_PTR kBlurAnimTimerId = 0x4743;
constexpr UINT kActiveIntervalMs = 16;   // ~60 Hz during cursor/scroll/window activity
constexpr UINT kIdleIntervalMs = 120;    // ~8 Hz when desktop is idle
constexpr UINT kAnimIntervalMs = 8;      // ~120 Hz capable world-locked jelly animation tick
constexpr ULONGLONG kActiveWindowMs = 900;
constexpr int32_t kRoiBlurMarginPx = 48;
constexpr int32_t kDockHoverPadPx = 160;
constexpr size_t kMaxMagFilterWindows = 25;
constexpr ULONGLONG kDockAnimRecaptureMinMs = 33;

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

struct MagRoiCapturer {
  HWND host_hwnd = nullptr;
  HWND mag_hwnd = nullptr;
  int32_t width = 0;
  int32_t height = 0;
  bool source_called = false;
  bool needs_prime = true;
  bool discard_callback = false;
  std::vector<HWND> applied_excluded;
  std::vector<uint8_t> pixels;
  int32_t captured_w = 0;
  int32_t captured_h = 0;
  uint32_t captured_stride = 0;
  bool captured_ok = false;

  static inline thread_local MagRoiCapturer* tl_active = nullptr;

  static BOOL CALLBACK scaling_callback(
      HWND,
      void* srcdata,
      MAGIMAGEHEADER srcheader,
      void*,
      MAGIMAGEHEADER,
      RECT,
      RECT,
      HRGN) noexcept {
    MagRoiCapturer* cap = tl_active;
    if (!cap || cap->discard_callback || !srcdata || srcheader.width == 0 || srcheader.height == 0 ||
        srcheader.stride < srcheader.width * 4u) {
      return TRUE;
    }
    const int32_t out_w = (std::min)(static_cast<int32_t>(srcheader.width), cap->width);
    const int32_t out_h = (std::min)(static_cast<int32_t>(srcheader.height), cap->height);
    if (out_w <= 0 || out_h <= 0) {
      return TRUE;
    }
    const size_t row_bytes = static_cast<size_t>(out_w) * 4u;
    const size_t total_bytes = row_bytes * static_cast<size_t>(out_h);
    try {
      if (cap->pixels.size() < total_bytes) {
        cap->pixels.resize(total_bytes);
      }
    } catch (...) {
      return FALSE;
    }
    const auto* src_bytes = static_cast<const uint8_t*>(srcdata);
    uint8_t* dst_bytes = cap->pixels.data();
    if (srcheader.stride == row_bytes) {
      std::memcpy(dst_bytes, src_bytes, total_bytes);
    } else {
      for (int32_t y = 0; y < out_h; ++y) {
        std::memcpy(
            dst_bytes + static_cast<size_t>(y) * row_bytes,
            src_bytes + static_cast<size_t>(y) * srcheader.stride,
            row_bytes);
      }
    }
    cap->captured_w = out_w;
    cap->captured_h = out_h;
    cap->captured_stride = static_cast<uint32_t>(row_bytes);
    cap->captured_ok = true;
    return TRUE;
  }

  void destroy() noexcept {
    if (mag_hwnd && IsWindow(mag_hwnd)) {
      DestroyWindow(mag_hwnd);
    }
    mag_hwnd = nullptr;
    if (host_hwnd && IsWindow(host_hwnd)) {
      DestroyWindow(host_hwnd);
    }
    host_hwnd = nullptr;
    width = 0;
    height = 0;
    source_called = false;
    needs_prime = true;
    discard_callback = false;
    applied_excluded.clear();
    captured_w = 0;
    captured_h = 0;
    captured_stride = 0;
    captured_ok = false;
  }

  void invalidate_filter() noexcept {
    applied_excluded.clear();
    source_called = true;
    needs_prime = true;
  }

  bool recreate_mag_child() noexcept {
    if (mag_hwnd && IsWindow(mag_hwnd)) {
      DestroyWindow(mag_hwnd);
    }
    mag_hwnd = nullptr;
    source_called = false;
    needs_prime = true;
    applied_excluded.clear();
    if (!host_hwnd || !IsWindow(host_hwnd) || width < 4 || height < 4) {
      return false;
    }
    HINSTANCE hinst = GetModuleHandleW(nullptr);
    mag_hwnd = CreateWindowExW(
        0,
        WC_MAGNIFIER,
        L"",
        WS_CHILD,
        0,
        0,
        width,
        height,
        host_hwnd,
        nullptr,
        hinst,
        nullptr);
    if (!mag_hwnd) {
      return false;
    }
    MAGTRANSFORM xform{};
    xform.v[0][0] = 1.0f;
    xform.v[1][1] = 1.0f;
    xform.v[2][2] = 1.0f;
    MagSetWindowTransform(mag_hwnd, &xform);
    if (!MagSetImageScalingCallback(mag_hwnd, scaling_callback)) {
      DestroyWindow(mag_hwnd);
      mag_hwnd = nullptr;
      return false;
    }
    return true;
  }

  bool capture_roi(
      int32_t roi_l,
      int32_t roi_t,
      int32_t roi_w,
      int32_t roi_h,
      const std::vector<HWND>& base_exclude_list,
      HWND owner_hwnd = nullptr,
      HWND blur_hwnd = nullptr) noexcept {
    if (roi_w < 4 || roi_h < 4) return false;
    HINSTANCE hinst = GetModuleHandleW(nullptr);
    if (!host_hwnd || !IsWindow(host_hwnd)) {
      destroy();
      host_hwnd = CreateWindowExW(
          WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
          kBlurCompanionClassName,
          L"",
          WS_POPUP,
          0,
          0,
          roi_w,
          roi_h,
          nullptr,
          nullptr,
          hinst,
          nullptr);
      if (!host_hwnd) return false;
      SetLayeredWindowAttributes(host_hwnd, 0, 255, LWA_ALPHA);
      width = roi_w;
      height = roi_h;
      source_called = false;
      needs_prime = true;
      applied_excluded.clear();
    }

    std::vector<HWND> full_exclude;
    full_exclude.reserve(kMaxMagFilterWindows);
    auto push_unique = [&full_exclude](HWND hwnd) {
      if (!hwnd || !IsWindow(hwnd) || full_exclude.size() >= kMaxMagFilterWindows) return;
      if (std::find(full_exclude.begin(), full_exclude.end(), hwnd) == full_exclude.end()) {
        full_exclude.push_back(hwnd);
      }
    };
    push_unique(host_hwnd);
    push_unique(owner_hwnd);
    push_unique(blur_hwnd);
    for (HWND hwnd : base_exclude_list) {
      push_unique(hwnd);
      if (full_exclude.size() >= kMaxMagFilterWindows) break;
    }
    std::sort(full_exclude.begin(), full_exclude.end());

    const bool size_changed = (width != roi_w || height != roi_h);
    bool filter_changed = (full_exclude != applied_excluded);

    if (size_changed) {
      SetWindowPos(host_hwnd, nullptr, 0, 0, roi_w, roi_h, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
      width = roi_w;
      height = roi_h;
      needs_prime = true;
    }

    // On Windows 11, MagSetWindowFilterList stops updating once MagSetWindowSource has been called;
    // recreating the child WC_MAGNIFIER guarantees exclusions always take effect cleanly.
    if (!mag_hwnd || !IsWindow(mag_hwnd) || (source_called && (filter_changed || size_changed))) {
      if (!recreate_mag_child()) {
        return false;
      }
      filter_changed = true;
    }

    if (filter_changed || applied_excluded.empty()) {
      if (!MagSetWindowFilterList(
              mag_hwnd,
              MW_FILTERMODE_EXCLUDE,
              static_cast<int>(full_exclude.size()),
              const_cast<HWND*>(full_exclude.data()))) {
        return false;
      }
      applied_excluded = std::move(full_exclude);
    }

    struct ActiveGuard {
      MagRoiCapturer* prev;
      explicit ActiveGuard(MagRoiCapturer* cur) noexcept : prev(tl_active) { tl_active = cur; }
      ~ActiveGuard() { tl_active = prev; }
    } guard(this);

    RECT src{roi_l, roi_t, roi_l + roi_w, roi_t + roi_h};
    if (needs_prime) {
      discard_callback = true;
      BOOL prime_ok = MagSetWindowSource(mag_hwnd, src);
      if (prime_ok) {
        DwmFlush();
        prime_ok = MagSetWindowSource(mag_hwnd, src);
      }
      discard_callback = false;
      needs_prime = false;
      source_called = true;
      if (!prime_ok) {
        return false;
      }
    }

    captured_ok = false;
    captured_w = 0;
    captured_h = 0;
    captured_stride = 0;
    source_called = true;
    if (!MagSetWindowSource(mag_hwnd, src)) {
      return false;
    }
    return captured_ok && captured_w >= 4 && captured_h >= 4;
  }
};

struct CompanionGeomAnim {
  bool active = false;
  bool is_close = false;
  int64_t start_qpc = 0;
  float duration_sec = 0.0f;
  float origin_x_norm = 0.5f;
  float origin_y_norm = 0.0f;
  float start_scale_x = 1.0f;
  float start_scale_y = 1.0f;
  float start_offset_y_px = 0.0f;
  float target_scale_x = 1.0f;
  float target_scale_y = 1.0f;
  float target_offset_y_px = 0.0f;
  float stiffness_x = 320.0f;
  float damping_x = 20.5f;
  float mass_x = 1.08f;
  float stiffness_y = 280.0f;
  float damping_y = 17.8f;
  float mass_y = 1.15f;
};

struct BlurCompanionEntry {
  HWND owner_hwnd = nullptr;
  HWND blur_hwnd = nullptr;
  HWND mag_hwnd = nullptr;
  bool uses_d3d11 = false;
  bool uses_mag_capture = false;
  MagRoiCapturer mag_capturer;
  bool has_cached_roi = false;
  int32_t cached_roi_l = 0;
  int32_t cached_roi_t = 0;
  int32_t cached_roi_w = 0;
  int32_t cached_roi_h = 0;
  uint64_t last_roi_hash = 0;
  uint64_t last_checked_scroll_seq = 0;
  ULONGLONG last_mag_capture_ms = 0;
  gg::LiquidGlassSurfaceTarget d3d_target;
  CompanionGeomAnim geom_anim;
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

struct TestSampleRequest {
  std::mutex mtx;
  std::condition_variable cv;
  bool done = false;
  int32_t sx = 0;
  int32_t sy = 0;
  std::vector<HWND> exclude_hwnds;
  int r = 0;
  int g = 0;
  int b = 0;
  bool ok = false;
};

struct StripLuminanceRequest {
  std::mutex mtx;
  std::condition_variable cv;
  bool done = false;
  uint32_t monitor_index = 0;
  int32_t left = 0;
  int32_t top = 0;
  int32_t width = 0;
  int32_t height = 0;
  int32_t left_zone_width = 0;
  int32_t right_zone_width = 0;
  gg::StripLuminanceSample sample{};
  bool ok = false;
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
  std::unordered_map<uint32_t, MagRoiCapturer> strip_luminance_capturers;
  std::unordered_map<HWND, PendingOpenAnim> pending_open_anims;
  std::unordered_map<HWND, PendingCloseAnim> pending_close_anims;
  std::unordered_map<HWND, bool> cloaked_owners;
  uint64_t requested_sync_gen = 0;
  uint64_t completed_sync_gen = 0;
  uint64_t requested_anim_gen = 0;
  uint64_t completed_anim_gen = 0;
  uint64_t requested_close_anim_gen = 0;
  uint64_t completed_close_anim_gen = 0;
  std::atomic<HWND> msg_hwnd_atomic{nullptr};
  std::atomic<bool> sync_msg_queued{false};
  std::atomic<bool> wake_msg_queued{false};
  std::atomic<ULONGLONG> last_activity_ms{0};
  std::atomic<ULONGLONG> last_scroll_ms{0};
  std::atomic<uint64_t> scroll_activity_seq{0};
  UINT current_timer_ms = 0;
  bool anim_timer_active = false;
  int64_t qpc_freq = 0;

  // Worker-thread only COM / D3D11 / Composition state
  bool mag_initialized = false;
  winrt::com_ptr<ABI::Windows::System::IDispatcherQueueController> dq_controller;
  wuc::Compositor compositor{nullptr};
  wuc::CompositionEffectFactory effect_factory{nullptr};
  wuc::CompositionBackdropBrush backdrop_brush{nullptr};
  gg::LiquidGlassD3D11Runtime liquid_d3d;
  uint64_t poll_tick_seq = 0;
  std::vector<RECT> scratch_dirty_rects;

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

gg::LiquidGlassRenderParams build_liquid_glass_params(
    const BlurCompanionEntry& comp,
    const std::vector<BlurShapeRect>& inset_rects,
    float sigma_px,
    float saturation) noexcept {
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
        static_cast<float>(r.screen_x),
        static_cast<float>(r.screen_y),
        static_cast<float>(r.width),
        static_cast<float>(r.height),
        static_cast<float>(r.radius_px)});
  }
  return rparams;
}

int64_t query_qpc_now() noexcept {
  LARGE_INTEGER li{};
  QueryPerformanceCounter(&li);
  return static_cast<int64_t>(li.QuadPart);
}

void eval_companion_anim_state(
    const CompanionGeomAnim& anim,
    float t_sec,
    float& out_sx,
    float& out_sy,
    float& out_ty,
    bool& out_finished) noexcept {
  if (!anim.active) {
    out_sx = 1.0f;
    out_sy = 1.0f;
    out_ty = 0.0f;
    out_finished = true;
    return;
  }

  if (anim.is_close) {
    const float dur = (std::max)(0.005f, anim.duration_sec);
    const float u = std::clamp(t_sec / dur, 0.0f, 1.0f);
    float ease = 0.0f;
    float dy = 0.0f;
    gg::eval_cubic_bezier(0.36f, 0.02f, 0.24f, 1.0f, u, ease, dy);
    out_sx = 1.0f + (anim.target_scale_x - 1.0f) * ease;
    out_sy = 1.0f + (anim.target_scale_y - 1.0f) * ease;
    out_ty = anim.target_offset_y_px * ease;
    out_finished = (t_sec >= dur);
    return;
  }

  float vx = 0.0f;
  float vy = 0.0f;
  float vty = 0.0f;
  gg::eval_damped_spring(
      anim.start_scale_x, 1.0f, anim.stiffness_x, anim.damping_x, anim.mass_x, t_sec, out_sx, vx);
  gg::eval_damped_spring(
      anim.start_scale_y, 1.0f, anim.stiffness_y, anim.damping_y, anim.mass_y, t_sec, out_sy, vy);
  gg::eval_damped_spring(
      anim.start_offset_y_px, 0.0f, anim.stiffness_y, anim.damping_y, anim.mass_y, t_sec, out_ty, vty);

  const bool settled =
      t_sec >= anim.duration_sec ||
      (t_sec >= 0.45f &&
       std::fabs(out_sx - 1.0f) < 0.0008f &&
       std::fabs(out_sy - 1.0f) < 0.0008f &&
       std::fabs(out_ty) < 0.25f &&
       std::fabs(vx) < 0.005f &&
       std::fabs(vy) < 0.005f);
  if (settled) {
    out_sx = 1.0f;
    out_sy = 1.0f;
    out_ty = 0.0f;
    out_finished = true;
  } else {
    out_finished = false;
  }
}

gg::LiquidGlassRenderParams build_animated_liquid_glass_params(
    const BlurCompanionEntry& comp,
    const std::vector<BlurShapeRect>& base_inset_rects,
    float sigma_px,
    float saturation,
    int32_t anchor_l,
    int32_t anchor_t,
    int32_t anchor_w,
    int32_t anchor_h,
    int64_t now_qpc,
    int64_t qpc_freq,
    bool& out_finished) noexcept {
  gg::LiquidGlassRenderParams rparams =
      build_liquid_glass_params(comp, base_inset_rects, sigma_px, saturation);
  if (!comp.geom_anim.active) {
    out_finished = false;
    return rparams;
  }

  const double freq = qpc_freq > 0 ? static_cast<double>(qpc_freq) : 10000000.0;
  const float t_sec = static_cast<float>(
      (std::max)(0.0, static_cast<double>(now_qpc - comp.geom_anim.start_qpc) / freq));
  float sx = 1.0f;
  float sy = 1.0f;
  float ty = 0.0f;
  eval_companion_anim_state(comp.geom_anim, t_sec, sx, sy, ty, out_finished);

  const float anchor_x = static_cast<float>(anchor_l) +
                         comp.geom_anim.origin_x_norm * static_cast<float>((std::max)(1, anchor_w));
  const float anchor_y = static_cast<float>(anchor_t) +
                         comp.geom_anim.origin_y_norm * static_cast<float>((std::max)(1, anchor_h));
  std::vector<gg::LiquidGlassTileRect> scaled_rects;
  gg::compute_scaled_liquid_glass_rects(
      rparams.rects, anchor_x, anchor_y, sx, sy, ty, scaled_rects);
  rparams.rects = std::move(scaled_rects);
  return rparams;
}

bool render_companion_d3d11(
    BackdropBlurRuntime& rt,
    BlurCompanionEntry& comp,
    const std::vector<BlurShapeRect>& inset_rects,
    float sigma_px,
    float saturation,
    uint64_t frame_gen) noexcept {
  if (!comp.uses_d3d11 || inset_rects.empty()) return false;
  const gg::LiquidGlassRenderParams rparams =
      build_liquid_glass_params(comp, inset_rects, sigma_px, saturation);
  if (!rt.liquid_d3d.render_to_target(comp.d3d_target, rparams)) {
    return false;
  }
  comp.uses_mag_capture = false;
  comp.has_cached_roi = false;
  comp.last_roi_hash = 0;
  comp.last_rendered_frame_gen = frame_gen;
  comp.d3d_rendered_rects = inset_rects;
  comp.d3d_rendered_sigma = sigma_px;
  comp.d3d_rendered_sat = saturation;
  return true;
}

bool compute_capture_roi_bounds(
    const std::vector<BlurShapeRect>& inset_rects,
    bool is_dock_capsule,
    bool include_spring_overshoot,
    int32_t& out_l,
    int32_t& out_t,
    int32_t& out_w,
    int32_t& out_h) noexcept {
  if (inset_rects.empty()) return false;
  int32_t min_l = inset_rects[0].screen_x;
  int32_t min_t = inset_rects[0].screen_y;
  int32_t max_r = min_l + inset_rects[0].width;
  int32_t max_b = min_t + inset_rects[0].height;
  for (size_t i = 1; i < inset_rects.size(); ++i) {
    min_l = (std::min)(min_l, inset_rects[i].screen_x);
    min_t = (std::min)(min_t, inset_rects[i].screen_y);
    max_r = (std::max)(max_r, inset_rects[i].screen_x + inset_rects[i].width);
    max_b = (std::max)(max_b, inset_rects[i].screen_y + inset_rects[i].height);
  }

  int32_t pad_l = kRoiBlurMarginPx;
  int32_t pad_t = kRoiBlurMarginPx;
  int32_t pad_r = kRoiBlurMarginPx;
  int32_t pad_b = kRoiBlurMarginPx;
  if (is_dock_capsule) {
    if ((max_r - min_l) >= (max_b - min_t)) {
      pad_l += kDockHoverPadPx;
      pad_r += kDockHoverPadPx;
    } else {
      pad_t += kDockHoverPadPx;
      pad_b += kDockHoverPadPx;
    }
  }
  if (include_spring_overshoot) {
    const int32_t span_w = (std::max)(0, max_r - min_l);
    const int32_t span_h = (std::max)(0, max_b - min_t);
    const int32_t over_x = (std::max)(16, span_w / 16);
    pad_l += over_x;
    pad_r += over_x;
    pad_t += 16;
    pad_b += (std::max)(24, span_h / 16);
  }

  int32_t clamp_l = GetSystemMetrics(SM_XVIRTUALSCREEN);
  int32_t clamp_t = GetSystemMetrics(SM_YVIRTUALSCREEN);
  int32_t clamp_r = clamp_l + GetSystemMetrics(SM_CXVIRTUALSCREEN);
  int32_t clamp_b = clamp_t + GetSystemMetrics(SM_CYVIRTUALSCREEN);
  const POINT cpt{(min_l + max_r) / 2, (min_t + max_b) / 2};
  HMONITOR hmon = MonitorFromPoint(cpt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (hmon && GetMonitorInfoW(hmon, &mi)) {
    clamp_l = static_cast<int32_t>(mi.rcMonitor.left);
    clamp_t = static_cast<int32_t>(mi.rcMonitor.top);
    clamp_r = static_cast<int32_t>(mi.rcMonitor.right);
    clamp_b = static_cast<int32_t>(mi.rcMonitor.bottom);
  }

  const int32_t roi_l = (std::max)(clamp_l, min_l - pad_l);
  const int32_t roi_t = (std::max)(clamp_t, min_t - pad_t);
  const int32_t roi_r = (std::min)(clamp_r, max_r + pad_r);
  const int32_t roi_b = (std::min)(clamp_b, max_b + pad_b);
  out_l = roi_l;
  out_t = roi_t;
  out_w = roi_r - roi_l;
  out_h = roi_b - roi_t;
  return out_w >= 4 && out_h >= 4;
}

bool compute_companion_capture_roi_bounds(
    const BlurCompanionEntry& comp,
    const std::vector<BlurShapeRect>& inset_rects,
    bool is_dock_capsule,
    int32_t& out_l,
    int32_t& out_t,
    int32_t& out_w,
    int32_t& out_h) noexcept {
  if (!is_dock_capsule || comp.alloc_w < 4 || comp.alloc_h < 4 || inset_rects.empty()) {
    return compute_capture_roi_bounds(
        inset_rects, is_dock_capsule, !is_dock_capsule, out_l, out_t, out_w, out_h);
  }

  int32_t min_l = inset_rects[0].screen_x;
  int32_t min_t = inset_rects[0].screen_y;
  int32_t max_r = min_l + inset_rects[0].width;
  int32_t max_b = min_t + inset_rects[0].height;
  for (size_t i = 1; i < inset_rects.size(); ++i) {
    min_l = (std::min)(min_l, inset_rects[i].screen_x);
    min_t = (std::min)(min_t, inset_rects[i].screen_y);
    max_r = (std::max)(max_r, inset_rects[i].screen_x + inset_rects[i].width);
    max_b = (std::max)(max_b, inset_rects[i].screen_y + inset_rects[i].height);
  }

  int32_t clamp_l = GetSystemMetrics(SM_XVIRTUALSCREEN);
  int32_t clamp_t = GetSystemMetrics(SM_YVIRTUALSCREEN);
  int32_t clamp_r = clamp_l + GetSystemMetrics(SM_CXVIRTUALSCREEN);
  int32_t clamp_b = clamp_t + GetSystemMetrics(SM_CYVIRTUALSCREEN);
  const POINT cpt{comp.alloc_x + comp.alloc_w / 2, comp.alloc_y + comp.alloc_h / 2};
  HMONITOR hmon = MonitorFromPoint(cpt, MONITOR_DEFAULTTONEAREST);
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (hmon && GetMonitorInfoW(hmon, &mi)) {
    clamp_l = static_cast<int32_t>(mi.rcMonitor.left);
    clamp_t = static_cast<int32_t>(mi.rcMonitor.top);
    clamp_r = static_cast<int32_t>(mi.rcMonitor.right);
    clamp_b = static_cast<int32_t>(mi.rcMonitor.bottom);
  }

  int32_t roi_l = comp.alloc_x;
  int32_t roi_t = comp.alloc_y;
  int32_t roi_r = comp.alloc_x + comp.alloc_w;
  int32_t roi_b = comp.alloc_y + comp.alloc_h;
  if (comp.alloc_w >= comp.alloc_h) {
    roi_t -= kRoiBlurMarginPx;
    roi_b += kRoiBlurMarginPx;
  } else {
    roi_l -= kRoiBlurMarginPx;
    roi_r += kRoiBlurMarginPx;
  }

  int32_t req_l = 0, req_t = 0, req_w = 0, req_h = 0;
  if (compute_capture_roi_bounds(inset_rects, false, false, req_l, req_t, req_w, req_h)) {
    roi_l = (std::min)(roi_l, req_l);
    roi_t = (std::min)(roi_t, req_t);
    roi_r = (std::max)(roi_r, req_l + req_w);
    roi_b = (std::max)(roi_b, req_t + req_h);
  }

  roi_l = (std::max)(clamp_l, roi_l);
  roi_t = (std::max)(clamp_t, roi_t);
  roi_r = (std::min)(clamp_r, roi_r);
  roi_b = (std::min)(clamp_b, roi_b);
  out_l = roi_l;
  out_t = roi_t;
  out_w = roi_r - roi_l;
  out_h = roi_b - roi_t;
  return out_w >= 4 && out_h >= 4;
}

bool compute_minimal_blur_bbox(
    const std::vector<BlurShapeRect>& inset_rects,
    int32_t& out_l,
    int32_t& out_t,
    int32_t& out_r,
    int32_t& out_b) noexcept {
  int32_t w = 0, h = 0;
  if (!compute_capture_roi_bounds(inset_rects, false, false, out_l, out_t, w, h)) {
    return false;
  }
  out_r = out_l + w;
  out_b = out_t + h;
  return true;
}

uint64_t compute_roi_hash(
    const uint8_t* pixels,
    int32_t w,
    int32_t h,
    uint32_t stride) noexcept {
  if (!pixels || w <= 0 || h <= 0 || stride < static_cast<uint32_t>(w) * 4u) {
    return 0;
  }
  uint64_t hval = 14695981039346656037ull;
  auto mix = [&hval](uint64_t v) noexcept {
    hval ^= v;
    hval *= 1099511628211ull;
  };
  mix(static_cast<uint64_t>(w));
  mix(static_cast<uint64_t>(h));

  auto hash_pixel = [&](int32_t x, int32_t y) noexcept {
    uint32_t px = 0;
    std::memcpy(&px, pixels + static_cast<size_t>(y) * stride + static_cast<size_t>(x) * 4u, sizeof(px));
    mix(px);
  };

  for (int32_t x = 0; x < w; ++x) {
    hash_pixel(x, 0);
    if (h > 1) hash_pixel(x, h - 1);
  }
  for (int32_t y = 1; y + 1 < h; ++y) {
    hash_pixel(0, y);
    if (w > 1) hash_pixel(w - 1, y);
  }
  for (int32_t y = 1; y + 1 < h; y += 2) {
    for (int32_t x = 1; x + 1 < w; x += 2) {
      hash_pixel(x, y);
    }
  }
  return hval == 0 ? 1 : hval;
}

bool rects_intersect_roi(
    const std::vector<RECT>& dirty_rects,
    int32_t roi_l,
    int32_t roi_t,
    int32_t roi_w,
    int32_t roi_h) noexcept {
  if (roi_w <= 0 || roi_h <= 0) return false;
  const int32_t roi_r = roi_l + roi_w;
  const int32_t roi_b = roi_t + roi_h;
  for (const auto& rc : dirty_rects) {
    if (rc.right > roi_l && rc.left < roi_r && rc.bottom > roi_t && rc.top < roi_b) {
      return true;
    }
  }
  return false;
}

std::vector<HWND> build_exclude_list(const BackdropBlurRuntime& rt) {
  std::vector<HWND> hwnds;
  gg::collect_overlay_hwnds(hwnds);
  if (HWND shield = gg::get_game_shield_hwnd(); shield && IsWindow(shield)) {
    hwnds.push_back(shield);
  }
  for (const auto& [owner, comp] : rt.companions) {
    if (owner && IsWindow(owner)) hwnds.push_back(owner);
    if (comp.blur_hwnd && IsWindow(comp.blur_hwnd) && IsWindowVisible(comp.blur_hwnd)) {
      hwnds.push_back(comp.blur_hwnd);
    }
    if (comp.mag_capturer.host_hwnd && IsWindow(comp.mag_capturer.host_hwnd)) {
      hwnds.push_back(comp.mag_capturer.host_hwnd);
    }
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

void hide_companion(BackdropBlurRuntime& rt, BlurCompanionEntry& comp) {
  if (comp.uses_d3d11 && comp.d3d_target.impl) {
    rt.liquid_d3d.park_hidden_for_open(comp.d3d_target);
  }
  if (comp.blur_hwnd && IsWindow(comp.blur_hwnd) && IsWindowVisible(comp.blur_hwnd)) {
    ShowWindow(comp.blur_hwnd, SW_HIDE);
  }
  if (comp.root_visual) {
    comp.root_visual.Opacity(1.0f);
  }
  comp.mag_capturer.invalidate_filter();
  comp.active = false;
  comp.geom_anim.active = false;
  comp.has_cached_roi = false;
  comp.last_roi_hash = 0;
  comp.last_mag_capture_ms = 0;
}

bool is_owner_cloaked_or_pending_open_anim(BackdropBlurRuntime& rt, HWND owner) noexcept {
  DWORD owner_cloaked = 0;
  DwmGetWindowAttribute(owner, DWMWA_CLOAKED, &owner_cloaked, sizeof(owner_cloaked));
  if (owner_cloaked != 0) {
    return true;
  }
  std::lock_guard<std::mutex> lk(rt.mtx);
  auto cloak_it = rt.cloaked_owners.find(owner);
  if (cloak_it != rt.cloaked_owners.end() && cloak_it->second) {
    return true;
  }
  return rt.pending_open_anims.find(owner) != rt.pending_open_anims.end();
}

void destroy_companion(BackdropBlurRuntime& rt, BlurCompanionEntry& comp) {
  comp.active = false;
  comp.geom_anim.active = false;
  comp.uses_d3d11 = false;
  comp.uses_mag_capture = false;
  comp.mag_capturer.destroy();
  comp.has_cached_roi = false;
  comp.cached_roi_l = 0;
  comp.cached_roi_t = 0;
  comp.cached_roi_w = 0;
  comp.cached_roi_h = 0;
  comp.last_roi_hash = 0;
  comp.last_checked_scroll_seq = 0;
  comp.last_mag_capture_ms = 0;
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
  BOOL disable_transitions = TRUE;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &disable_transitions, sizeof(disable_transitions));

  if (!rt.liquid_d3d.create_surface_target(blur_hwnd, aw, ah, comp.d3d_target)) {
    DestroyWindow(blur_hwnd);
    return false;
  }

  (void)owner;
  comp.uses_d3d11 = true;
  comp.uses_mag_capture = false;
  comp.has_cached_roi = false;
  comp.last_roi_hash = 0;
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
  BOOL disable_transitions = TRUE;
  DwmSetWindowAttribute(blur_hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &disable_transitions, sizeof(disable_transitions));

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

void update_anim_timer_locked(BackdropBlurRuntime& rt) {
  if (!rt.msg_hwnd || rt.init_failed) return;
  bool any_anim = false;
  for (const auto& [_, comp] : rt.companions) {
    if (comp.active && comp.uses_d3d11 && comp.geom_anim.active) {
      any_anim = true;
      break;
    }
  }
  if (any_anim) {
    if (!rt.anim_timer_active) {
      SetTimer(rt.msg_hwnd, kBlurAnimTimerId, kAnimIntervalMs, nullptr);
      rt.anim_timer_active = true;
    }
  } else if (rt.anim_timer_active) {
    KillTimer(rt.msg_hwnd, kBlurAnimTimerId);
    rt.anim_timer_active = false;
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
  std::vector<HWND> exclude_list = build_exclude_list(rt);
  for (const auto& [owner, spec] : specs_copy) {
    if (!IsWindow(owner)) continue;
    auto& comp = rt.companions[owner];
    comp.owner_hwnd = owner;

    if (!spec.enabled || spec.rects.empty() || spec.sigma_px <= 0.1f || !IsWindowVisible(owner)) {
      hide_companion(rt, comp);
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
      hide_companion(rt, comp);
      continue;
    }

    const int32_t bbox_w = bbox_r - bbox_l;
    const int32_t bbox_h = bbox_b - bbox_t;

    const uint64_t poll_tick = ++rt.poll_tick_seq;
    bool want_dxgi = rt.liquid_d3d.is_ready() && (spec.multi_rect || inset_rects[0].radius_px > 0);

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
        hide_companion(rt, comp);
        continue;
      }
      // Rebuild exclude_list immediately after creating a companion HWND so the first capture excludes it.
      exclude_list = build_exclude_list(rt);
    }

    const bool was_inactive = !comp.active;

    if (comp.uses_d3d11) {
      const bool need_show = was_inactive || !IsWindowVisible(comp.blur_hwnd);
      if (need_show) {
        // Park companion at opacity 0 before showing it so MagSetWindowFilterList registers a
        // visible WS_EX_NOREDIRECTIONBITMAP HWND with DWM cleanly without visual flash.
        rt.liquid_d3d.park_hidden_for_open(comp.d3d_target);
        SetWindowPos(
            comp.blur_hwnd,
            owner,
            comp.alloc_x,
            comp.alloc_y,
            comp.alloc_w,
            comp.alloc_h,
            SWP_NOACTIVATE | SWP_SHOWWINDOW);
        comp.mag_capturer.invalidate_filter();
        exclude_list = build_exclude_list(rt);
      }

      const int32_t cx = bbox_l + bbox_w / 2;
      const int32_t cy = bbox_t + bbox_h / 2;
      bool dxgi_full_dirty = false;
      bool dxgi_has_update = false;
      const bool dxgi_ok = rt.liquid_d3d.poll_monitor_dirty_rects(
          cx, cy, poll_tick, rt.scratch_dirty_rects, dxgi_full_dirty, dxgi_has_update);
      const bool dxgi_dirty_intersects_cached =
          comp.has_cached_roi &&
          dxgi_ok &&
          dxgi_has_update &&
          (dxgi_full_dirty ||
           rects_intersect_roi(
               rt.scratch_dirty_rects,
               comp.cached_roi_l,
               comp.cached_roi_t,
               comp.cached_roi_w,
               comp.cached_roi_h));

      const bool needs_render =
          was_inactive ||
          alloc_moved ||
          !comp.has_cached_roi ||
          dxgi_dirty_intersects_cached ||
          comp.d3d_rendered_rects != inset_rects ||
          std::fabs(comp.d3d_rendered_sigma - spec.sigma_px) > 0.02f ||
          std::fabs(comp.d3d_rendered_sat - spec.saturation) > 0.005f;

      bool rendered_ok = !needs_render;
      if (needs_render) {
        const ULONGLONG now = GetTickCount64();
        bool anim_finished = false;
        const gg::LiquidGlassRenderParams rparams = comp.geom_anim.active
            ? build_animated_liquid_glass_params(
                  comp,
                  inset_rects,
                  spec.sigma_px,
                  spec.saturation,
                  bbox_l,
                  bbox_t,
                  bbox_w,
                  bbox_h,
                  query_qpc_now(),
                  rt.qpc_freq,
                  anim_finished)
            : build_liquid_glass_params(comp, inset_rects, spec.sigma_px, spec.saturation);
        int32_t req_l = 0, req_t = 0, req_r = 0, req_b = 0;
        const bool have_req = compute_minimal_blur_bbox(inset_rects, req_l, req_t, req_r, req_b);
        const bool dock_anim_reuse =
            !spec.multi_rect &&
            comp.d3d_rendered_rects != inset_rects &&
            comp.last_mag_capture_ms != 0 &&
            (now - comp.last_mag_capture_ms) < kDockAnimRecaptureMinMs;
        const bool can_reuse_cached_roi =
            !was_inactive &&
            !alloc_moved &&
            comp.has_cached_roi &&
            comp.uses_mag_capture &&
            (!dxgi_dirty_intersects_cached || dock_anim_reuse) &&
            have_req &&
            req_l >= comp.cached_roi_l &&
            req_t >= comp.cached_roi_t &&
            req_r <= comp.cached_roi_l + comp.cached_roi_w &&
            req_b <= comp.cached_roi_t + comp.cached_roi_h;

        if (can_reuse_cached_roi &&
            rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, rparams)) {
          comp.d3d_rendered_rects = inset_rects;
          comp.d3d_rendered_sigma = spec.sigma_px;
          comp.d3d_rendered_sat = spec.saturation;
          rendered_ok = true;
        } else {
          int32_t roi_l = 0, roi_t = 0, roi_w = 0, roi_h = 0;
          HWND visible_blur = IsWindowVisible(comp.blur_hwnd) ? comp.blur_hwnd : nullptr;
          if (compute_companion_capture_roi_bounds(
                  comp, inset_rects, !spec.multi_rect, roi_l, roi_t, roi_w, roi_h) &&
              comp.mag_capturer.capture_roi(
                  roi_l, roi_t, roi_w, roi_h, exclude_list, owner, visible_blur)) {
            if (comp.mag_capturer.host_hwnd &&
                std::find(exclude_list.begin(), exclude_list.end(), comp.mag_capturer.host_hwnd) ==
                    exclude_list.end()) {
              exclude_list = build_exclude_list(rt);
            }
            comp.last_mag_capture_ms = now;
            const uint64_t new_hash = compute_roi_hash(
                comp.mag_capturer.pixels.data(),
                comp.mag_capturer.captured_w,
                comp.mag_capturer.captured_h,
                comp.mag_capturer.captured_stride);
            const bool same_cached_pixels =
                comp.has_cached_roi &&
                comp.uses_mag_capture &&
                roi_l == comp.cached_roi_l &&
                roi_t == comp.cached_roi_t &&
                comp.mag_capturer.captured_w == comp.cached_roi_w &&
                comp.mag_capturer.captured_h == comp.cached_roi_h &&
                new_hash == comp.last_roi_hash;
            if (same_cached_pixels) {
              const bool params_changed =
                  comp.d3d_rendered_rects != inset_rects ||
                  std::fabs(comp.d3d_rendered_sigma - spec.sigma_px) > 0.02f ||
                  std::fabs(comp.d3d_rendered_sat - spec.saturation) > 0.005f;
              if (!params_changed ||
                  rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, rparams)) {
                comp.d3d_rendered_rects = inset_rects;
                comp.d3d_rendered_sigma = spec.sigma_px;
                comp.d3d_rendered_sat = spec.saturation;
                rendered_ok = true;
              }
            } else if (rt.liquid_d3d.render_roi_pixels_to_target(
                           comp.d3d_target,
                           comp.mag_capturer.pixels.data(),
                           comp.mag_capturer.captured_w,
                           comp.mag_capturer.captured_h,
                           comp.mag_capturer.captured_stride,
                           roi_l,
                           roi_t,
                           rparams)) {
              comp.uses_mag_capture = true;
              comp.has_cached_roi = true;
              comp.cached_roi_l = roi_l;
              comp.cached_roi_t = roi_t;
              comp.cached_roi_w = comp.mag_capturer.captured_w;
              comp.cached_roi_h = comp.mag_capturer.captured_h;
              comp.last_roi_hash = new_hash;
              comp.d3d_rendered_rects = inset_rects;
              comp.d3d_rendered_sigma = spec.sigma_px;
              comp.d3d_rendered_sat = spec.saturation;
              rendered_ok = true;
            }
          }
          // Never fall back to unexcluded DXGI monitor capture on a live companion; keep the clean cached ROI instead.
          if (!rendered_ok && comp.has_cached_roi && comp.uses_mag_capture &&
              have_req &&
              req_l >= comp.cached_roi_l &&
              req_t >= comp.cached_roi_t &&
              req_r <= comp.cached_roi_l + comp.cached_roi_w &&
              req_b <= comp.cached_roi_t + comp.cached_roi_h) {
            if (rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, rparams)) {
              comp.d3d_rendered_rects = inset_rects;
              comp.d3d_rendered_sigma = spec.sigma_px;
              comp.d3d_rendered_sat = spec.saturation;
            }
            rendered_ok = true;
          }
        }
      }

      if (!rendered_ok) {
        // Fallback immediately to WC_MAGNIFIER + Composition if D3D11 path failed.
        destroy_companion(rt, comp);
        int32_t ax = 0, ay = 0, aw = 0, ah = 0;
        compute_companion_alloc_bounds(
            spec.multi_rect, false, inset_rects[0], bbox_l, bbox_t, bbox_w, bbox_h, ax, ay, aw, ah);
        if (!ensure_companion_created(rt, comp, ax, ay, aw, ah)) {
          hide_companion(rt, comp);
          continue;
        }
        exclude_list = build_exclude_list(rt);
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

        if (need_show) {
          if (spec.multi_rect) {
            if (!is_owner_cloaked_or_pending_open_anim(rt, owner)) {
              rt.liquid_d3d.play_open_animation(comp.d3d_target, 0.0f);
            }
          } else {
            rt.liquid_d3d.play_open_animation(comp.d3d_target, 0.0f);
          }
        } else if (alloc_moved) {
          SetWindowPos(
              comp.blur_hwnd,
              owner,
              comp.alloc_x,
              comp.alloc_y,
              comp.alloc_w,
              comp.alloc_h,
              SWP_NOACTIVATE);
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
        comp.root_visual.Opacity(is_owner_cloaked_or_pending_open_anim(rt, owner) ? 0.0f : 1.0f);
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
  update_anim_timer_locked(rt);
  rt.sync_cv.notify_all();
}

void process_timer_on_worker(BackdropBlurRuntime& rt) {
  if (rt.init_failed || !rt.mag_initialized) return;

  bool snapshot_dirty = false;
  bool need_fallback_resync = false;
  const uint64_t poll_tick = ++rt.poll_tick_seq;
  const uint64_t cur_scroll_seq = rt.scroll_activity_seq.load(std::memory_order_acquire);
  const ULONGLONG last_scroll = rt.last_scroll_ms.load(std::memory_order_relaxed);
  const ULONGLONG now = GetTickCount64();
  std::vector<HWND> exclude_list = build_exclude_list(rt);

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
      hide_companion(rt, comp);
      ++it;
      continue;
    }
    if (comp.active) {
      // Keep companion blur stacked immediately below owner_hwnd if Z-order shifted.
      if (!is_companion_stacked_behind_owner(owner, comp.blur_hwnd)) {
        SetWindowPos(comp.blur_hwnd, owner, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      }
      if (comp.uses_d3d11) {
        int32_t roi_l = comp.cached_roi_l;
        int32_t roi_t = comp.cached_roi_t;
        int32_t roi_w = comp.cached_roi_w;
        int32_t roi_h = comp.cached_roi_h;
        bool have_roi = comp.has_cached_roi && roi_w >= 4 && roi_h >= 4;
        if (!have_roi) {
          have_roi = compute_companion_capture_roi_bounds(
              comp, comp.applied_rects, !comp.applied_multi_rect, roi_l, roi_t, roi_w, roi_h);
        }

        const int32_t cx = comp.applied_x + comp.applied_w / 2;
        const int32_t cy = comp.applied_y + comp.applied_h / 2;
        bool full_dirty = false;
        bool has_update = false;
        const bool dxgi_ok = rt.liquid_d3d.poll_monitor_dirty_rects(
            cx, cy, poll_tick, rt.scratch_dirty_rects, full_dirty, has_update);
        const bool scroll_pending =
            (comp.last_checked_scroll_seq != cur_scroll_seq) ||
            (last_scroll != 0 && (now - last_scroll) <= 250);
        comp.last_checked_scroll_seq = cur_scroll_seq;

        const bool should_capture =
            !comp.has_cached_roi ||
            ((!comp.geom_anim.active || scroll_pending) &&
             (!dxgi_ok ||
              scroll_pending ||
              (has_update &&
               (full_dirty ||
                !have_roi ||
                rects_intersect_roi(rt.scratch_dirty_rects, roi_l, roi_t, roi_w, roi_h)))));

        if (should_capture) {
          bool handled = false;
          if (have_roi &&
              comp.mag_capturer.capture_roi(
                  roi_l, roi_t, roi_w, roi_h, exclude_list, owner, comp.blur_hwnd)) {
            if (comp.mag_capturer.host_hwnd &&
                std::find(exclude_list.begin(), exclude_list.end(), comp.mag_capturer.host_hwnd) ==
                    exclude_list.end()) {
              exclude_list = build_exclude_list(rt);
            }
            comp.last_mag_capture_ms = now;
            const uint64_t new_hash = compute_roi_hash(
                comp.mag_capturer.pixels.data(),
                comp.mag_capturer.captured_w,
                comp.mag_capturer.captured_h,
                comp.mag_capturer.captured_stride);
            if (!comp.has_cached_roi || !comp.uses_mag_capture || new_hash != comp.last_roi_hash) {
              bool anim_finished = false;
              const gg::LiquidGlassRenderParams rparams = comp.geom_anim.active
                  ? build_animated_liquid_glass_params(
                        comp,
                        comp.applied_rects,
                        comp.applied_sigma,
                        comp.applied_sat,
                        comp.applied_x,
                        comp.applied_y,
                        comp.applied_w,
                        comp.applied_h,
                        query_qpc_now(),
                        rt.qpc_freq,
                        anim_finished)
                  : build_liquid_glass_params(
                        comp, comp.applied_rects, comp.applied_sigma, comp.applied_sat);
              if (rt.liquid_d3d.render_roi_pixels_to_target(
                      comp.d3d_target,
                      comp.mag_capturer.pixels.data(),
                      comp.mag_capturer.captured_w,
                      comp.mag_capturer.captured_h,
                      comp.mag_capturer.captured_stride,
                      roi_l,
                      roi_t,
                      rparams)) {
                comp.uses_mag_capture = true;
                comp.has_cached_roi = true;
                comp.cached_roi_l = roi_l;
                comp.cached_roi_t = roi_t;
                comp.cached_roi_w = comp.mag_capturer.captured_w;
                comp.cached_roi_h = comp.mag_capturer.captured_h;
                comp.last_roi_hash = new_hash;
                rt.last_activity_ms.store(now, std::memory_order_relaxed);
                handled = true;
              }
            } else {
              // Background unchanged since previous capture: skip Present() so DXGI stays quiet.
              handled = true;
            }
          }
          // Never overwrite a live companion with unexcluded DXGI monitor capture; keep cached frame
          // on transient capture misses and only resync if no valid frame exists yet.
          if (!handled && !comp.has_cached_roi) {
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
      const int64_t now_qpc = query_qpc_now();
      if (!req.has_anim) {
        if (comp.geom_anim.active) {
          comp.geom_anim.active = false;
          if (comp.has_cached_roi) {
            const gg::LiquidGlassRenderParams base_params = build_liquid_glass_params(
                comp, comp.applied_rects, comp.applied_sigma, comp.applied_sat);
            rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, base_params);
          }
        }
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

        if (params.spring_enabled) {
          comp.geom_anim = CompanionGeomAnim{};
          comp.geom_anim.active = true;
          comp.geom_anim.is_close = false;
          comp.geom_anim.start_qpc = now_qpc;
          comp.geom_anim.duration_sec = 0.82f;
          comp.geom_anim.origin_x_norm = ox;
          comp.geom_anim.origin_y_norm = oy;
          comp.geom_anim.start_scale_x = params.initial_scale_x;
          comp.geom_anim.start_scale_y = params.initial_scale_y;
          comp.geom_anim.start_offset_y_px = params.initial_offset_y_px;
          comp.geom_anim.stiffness_x = params.stiffness_x;
          comp.geom_anim.damping_x = params.damping_x;
          comp.geom_anim.mass_x = params.mass_x;
          comp.geom_anim.stiffness_y = params.stiffness_y;
          comp.geom_anim.damping_y = params.damping_y;
          comp.geom_anim.mass_y = params.mass_y;

          if (comp.has_cached_roi) {
            bool anim_finished = false;
            const gg::LiquidGlassRenderParams anim_params = build_animated_liquid_glass_params(
                comp,
                comp.applied_rects,
                comp.applied_sigma,
                comp.applied_sat,
                comp.applied_x,
                comp.applied_y,
                comp.applied_w,
                comp.applied_h,
                now_qpc,
                rt.qpc_freq,
                anim_finished);
            rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, anim_params);
          }
        } else if (comp.geom_anim.active) {
          comp.geom_anim.active = false;
          if (comp.has_cached_roi) {
            const gg::LiquidGlassRenderParams base_params = build_liquid_glass_params(
                comp, comp.applied_rects, comp.applied_sigma, comp.applied_sat);
            rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, base_params);
          }
        }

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
  update_anim_timer_locked(rt);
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
      float ox = 0.5f;
      float oy = 0.0f;
      if (!req.has_anim) {
        params.scale_enabled = false;
        params.duration_sec = 0.08f;
        params.opacity_duration_sec = 0.08f;
      } else {
        ox = std::clamp(req.anim.origin_x_norm, 0.0f, 1.0f);
        oy = std::clamp(req.anim.origin_y_norm, 0.0f, 1.0f);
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

      if (params.scale_enabled && params.duration_sec > 0.005f) {
        comp.geom_anim = CompanionGeomAnim{};
        comp.geom_anim.active = true;
        comp.geom_anim.is_close = true;
        comp.geom_anim.start_qpc = query_qpc_now();
        comp.geom_anim.duration_sec = params.duration_sec;
        comp.geom_anim.origin_x_norm = ox;
        comp.geom_anim.origin_y_norm = oy;
        comp.geom_anim.target_scale_x = params.target_scale_x;
        comp.geom_anim.target_scale_y = params.target_scale_y;
        comp.geom_anim.target_offset_y_px = params.target_offset_y_px;
      } else {
        comp.geom_anim.active = false;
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
  update_anim_timer_locked(rt);
  rt.sync_cv.notify_all();
}

void process_anim_timer_on_worker(BackdropBlurRuntime& rt) {
  if (rt.init_failed || !rt.mag_initialized) return;
  const int64_t now_qpc = query_qpc_now();
  for (auto& [_, comp] : rt.companions) {
    if (!comp.active || !comp.uses_d3d11 || !comp.geom_anim.active || !comp.has_cached_roi) {
      continue;
    }
    bool finished = false;
    const gg::LiquidGlassRenderParams rparams = build_animated_liquid_glass_params(
        comp,
        comp.applied_rects,
        comp.applied_sigma,
        comp.applied_sat,
        comp.applied_x,
        comp.applied_y,
        comp.applied_w,
        comp.applied_h,
        now_qpc,
        rt.qpc_freq,
        finished);
    rt.liquid_d3d.rerender_cached_roi_to_target(comp.d3d_target, rparams);
    if (finished) {
      comp.geom_anim.active = false;
    }
  }
  update_anim_timer_locked(rt);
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
    case WM_GG_BLUR_WAKE:
      rt.wake_msg_queued.store(false, std::memory_order_release);
      update_adaptive_timer_locked(rt);
      process_timer_on_worker(rt);
      return 0;
    case WM_GG_BLUR_DESTROY: {
      HWND owner = reinterpret_cast<HWND>(wparam);
      {
        std::lock_guard<std::mutex> lk(rt.mtx);
        rt.desired_specs.erase(owner);
        rt.applied_snapshots.erase(owner);
        rt.pending_open_anims.erase(owner);
        rt.pending_close_anims.erase(owner);
        rt.cloaked_owners.erase(owner);
      }
      auto it = rt.companions.find(owner);
      if (it != rt.companions.end()) {
        destroy_companion(rt, it->second);
        rt.companions.erase(it);
      }
      update_adaptive_timer_locked(rt);
      update_anim_timer_locked(rt);
      rt.sync_cv.notify_all();
      return 0;
    }
    case WM_TIMER:
      if (wparam == kBlurAnimTimerId) {
        process_anim_timer_on_worker(rt);
        return 0;
      }
      if (wparam == kBlurRefreshTimerId) {
        process_timer_on_worker(rt);
        return 0;
      }
      break;
    case WM_GG_BLUR_SAMPLE_TEST: {
      std::unique_ptr<std::shared_ptr<TestSampleRequest>> req_holder(
          reinterpret_cast<std::shared_ptr<TestSampleRequest>*>(wparam));
      if (!req_holder || !*req_holder) return 0;
      const auto req = *req_holder;
      if (!rt.init_failed && rt.mag_initialized) {
        constexpr int32_t kBox = 16;
        MagRoiCapturer cap;
        if (cap.capture_roi(
                req->sx - kBox / 2,
                req->sy - kBox / 2,
                kBox,
                kBox,
                req->exclude_hwnds,
                nullptr,
                nullptr) &&
            cap.captured_w > 0 && cap.captured_h > 0 &&
            cap.pixels.size() >= static_cast<size_t>(cap.captured_h) * cap.captured_stride) {
          const int32_t cx = cap.captured_w / 2;
          const int32_t cy = cap.captured_h / 2;
          const uint8_t* px = cap.pixels.data() +
                              static_cast<size_t>(cy) * cap.captured_stride +
                              static_cast<size_t>(cx) * 4u;
          std::lock_guard<std::mutex> lk(req->mtx);
          req->b = px[0];
          req->g = px[1];
          req->r = px[2];
          req->ok = true;
        }
        cap.destroy();
      }
      {
        std::lock_guard<std::mutex> lk(req->mtx);
        req->done = true;
        req->cv.notify_all();
      }
      return 0;
    }
    case WM_GG_BLUR_SAMPLE_STRIP_LUM: {
      std::unique_ptr<std::shared_ptr<StripLuminanceRequest>> req_holder(
          reinterpret_cast<std::shared_ptr<StripLuminanceRequest>*>(wparam));
      if (!req_holder || !*req_holder) return 0;
      const auto req = *req_holder;
      if (!rt.init_failed && rt.mag_initialized && req->width >= 4 && req->height >= 4) {
        const RECT strip_roi{
            req->left - 8,
            req->top - 8,
            req->left + req->width + 8,
            req->top + req->height + 8,
        };
        std::vector<HWND> strip_exclude;
        const std::vector<HWND> all_excl = build_exclude_list(rt);
        strip_exclude.reserve(all_excl.size());
        for (HWND h : all_excl) {
          if (!h || !IsWindow(h) || !IsWindowVisible(h)) continue;
          RECT wrc{};
          RECT inter{};
          if (GetWindowRect(h, &wrc) && IntersectRect(&inter, &wrc, &strip_roi)) {
            strip_exclude.push_back(h);
          }
        }
        std::sort(strip_exclude.begin(), strip_exclude.end());

        MagRoiCapturer& cap = rt.strip_luminance_capturers[req->monitor_index];
        if (cap.capture_roi(
                req->left,
                req->top,
                req->width,
                req->height,
                strip_exclude,
                nullptr,
                nullptr) &&
            cap.captured_w > 0 && cap.captured_h > 0 &&
            cap.pixels.size() >= static_cast<size_t>(cap.captured_h) * cap.captured_stride) {
          gg::StripLuminanceSample sample{};
          gg::compute_bgra_strip_zone_luminance(
              cap.pixels.data(),
              cap.captured_w,
              cap.captured_h,
              cap.captured_stride,
              req->left_zone_width,
              req->right_zone_width,
              sample);
          std::lock_guard<std::mutex> lk(req->mtx);
          req->sample = sample;
          req->ok = true;
        }
      }
      {
        std::lock_guard<std::mutex> lk(req->mtx);
        req->done = true;
        req->cv.notify_all();
      }
      return 0;
    }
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
  LARGE_INTEGER qpc_freq_li{};
  QueryPerformanceFrequency(&qpc_freq_li);
  rt.qpc_freq = static_cast<int64_t>(qpc_freq_li.QuadPart);
  const bool comp_ok = msg_hwnd != nullptr && init_composition_stack(rt);

  bool should_pump = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    if (!rt.stop_requested) {
      rt.msg_hwnd = msg_hwnd;
      rt.msg_hwnd_atomic.store(msg_hwnd, std::memory_order_release);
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
  for (auto& [_, cap] : rt.strip_luminance_capturers) {
    cap.destroy();
  }
  rt.strip_luminance_capturers.clear();
  if (rt.current_timer_ms != 0 && msg_hwnd) {
    KillTimer(msg_hwnd, kBlurRefreshTimerId);
    rt.current_timer_ms = 0;
  }
  if (rt.anim_timer_active && msg_hwnd) {
    KillTimer(msg_hwnd, kBlurAnimTimerId);
    rt.anim_timer_active = false;
  }
  rt.msg_hwnd_atomic.store(nullptr, std::memory_order_release);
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
    cloaked_owners.clear();
    sync_msg_queued.store(false, std::memory_order_release);
    wake_msg_queued.store(false, std::memory_order_release);
    msg_hwnd_atomic.store(nullptr, std::memory_order_release);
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

void notify_backdrop_scroll_activity() noexcept {
  auto& rt = blur_rt();
  const ULONGLONG now = GetTickCount64();
  rt.last_activity_ms.store(now, std::memory_order_relaxed);
  rt.last_scroll_ms.store(now, std::memory_order_relaxed);
  rt.scroll_activity_seq.fetch_add(1, std::memory_order_release);
  HWND msg_target = rt.msg_hwnd_atomic.load(std::memory_order_acquire);
  if (msg_target && !rt.wake_msg_queued.exchange(true, std::memory_order_acq_rel)) {
    PostMessageW(msg_target, WM_GG_BLUR_WAKE, 0, 0);
  }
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

void notify_owner_cloaked_state(HWND owner_hwnd, bool cloaked) noexcept {
  if (!owner_hwnd) return;
  auto& rt = blur_rt();
  std::lock_guard<std::mutex> lk(rt.mtx);
  if (rt.stop_requested) return;
  if (cloaked) {
    rt.cloaked_owners[owner_hwnd] = true;
  } else {
    rt.cloaked_owners.erase(owner_hwnd);
  }
}

void destroy_window_backdrop_blur(HWND owner_hwnd) noexcept {
  if (!owner_hwnd) return;
  auto& rt = blur_rt();
  HWND msg_target = nullptr;
  bool tracked = false;
  {
    std::lock_guard<std::mutex> lk(rt.mtx);
    rt.cloaked_owners.erase(owner_hwnd);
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

bool sample_composited_rgb_for_test(
    int32_t sx,
    int32_t sy,
    const std::vector<HWND>& exclude_hwnds,
    int& out_r,
    int& out_g,
    int& out_b) {
  ensure_runtime_started();
  auto& rt = blur_rt();
  HWND target = rt.msg_hwnd_atomic.load(std::memory_order_acquire);
  if (!target || !IsWindow(target)) return false;

  auto req = std::make_shared<TestSampleRequest>();
  req->sx = sx;
  req->sy = sy;
  req->exclude_hwnds = exclude_hwnds;
  auto* holder = new std::shared_ptr<TestSampleRequest>(req);
  if (!PostMessageW(target, WM_GG_BLUR_SAMPLE_TEST, reinterpret_cast<WPARAM>(holder), 0)) {
    delete holder;
    return false;
  }

  std::unique_lock<std::mutex> lk(req->mtx);
  if (!req->cv.wait_for(lk, std::chrono::milliseconds(2000), [&] { return req->done; })) {
    return false;
  }
  if (!req->ok) return false;
  out_r = req->r;
  out_g = req->g;
  out_b = req->b;
  return true;
}

void compute_bgra_strip_zone_luminance(
    const uint8_t* bgra,
    int32_t width,
    int32_t height,
    uint32_t stride,
    int32_t left_zone_width_px,
    int32_t right_zone_width_px,
    StripLuminanceSample& out_sample) noexcept {
  out_sample = StripLuminanceSample{0.5, 0.5, 0.5};
  if (!bgra || width <= 0 || height <= 0 || stride < static_cast<uint32_t>(width) * 4u) {
    return;
  }

  const int32_t step_x = (std::max)(int32_t{1}, width / 240);
  const int32_t step_y = (std::max)(int32_t{1}, height / 12);
  const int32_t min_zone = (std::min)(width, int32_t{48});
  const int32_t left_limit = (left_zone_width_px > 0)
      ? std::clamp(left_zone_width_px, min_zone, width)
      : (std::max)(min_zone, (width * 42) / 100);
  const int32_t right_start = (right_zone_width_px > 0)
      ? std::clamp(width - right_zone_width_px, int32_t{0}, (std::max)(int32_t{0}, width - min_zone))
      : (std::min)((std::max)(int32_t{0}, width - min_zone), (width * 62) / 100);

  double overall_sum = 0.0;
  size_t overall_count = 0;
  double left_sum = 0.0;
  size_t left_count = 0;
  double right_sum = 0.0;
  size_t right_count = 0;

  for (int32_t y = 0; y < height; y += step_y) {
    const uint8_t* row = bgra + static_cast<size_t>(y) * stride;
    for (int32_t x = 0; x < width; x += step_x) {
      const uint8_t* px = row + static_cast<size_t>(x) * 4u;
      const double b = static_cast<double>(px[0]) / 255.0;
      const double g = static_cast<double>(px[1]) / 255.0;
      const double r = static_cast<double>(px[2]) / 255.0;
      const double lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      overall_sum += lum;
      ++overall_count;
      if (x < left_limit) {
        left_sum += lum;
        ++left_count;
      }
      if (x >= right_start) {
        right_sum += lum;
        ++right_count;
      }
    }
  }

  const double overall =
      overall_count > 0 ? std::clamp(overall_sum / static_cast<double>(overall_count), 0.0, 1.0) : 0.5;
  const double left =
      left_count > 0 ? std::clamp(left_sum / static_cast<double>(left_count), 0.0, 1.0) : overall;
  const double right =
      right_count > 0 ? std::clamp(right_sum / static_cast<double>(right_count), 0.0, 1.0) : overall;
  out_sample = StripLuminanceSample{overall, left, right};
}

bool sample_live_strip_luminance(
    uint32_t monitor_index,
    int32_t left_px,
    int32_t top_px,
    int32_t width_px,
    int32_t height_px,
    int32_t left_zone_width_px,
    int32_t right_zone_width_px,
    StripLuminanceSample& out_sample) noexcept {
  out_sample = StripLuminanceSample{0.5, 0.5, 0.5};
  if (width_px < 4 || height_px < 4) return false;
  try {
    ensure_runtime_started();
    auto& rt = blur_rt();
    HWND target = rt.msg_hwnd_atomic.load(std::memory_order_acquire);
    if (!target || !IsWindow(target)) return false;

    auto req = std::make_shared<StripLuminanceRequest>();
    req->monitor_index = monitor_index;
    req->left = left_px;
    req->top = top_px;
    req->width = width_px;
    req->height = height_px;
    req->left_zone_width = left_zone_width_px;
    req->right_zone_width = right_zone_width_px;

    auto* holder = new std::shared_ptr<StripLuminanceRequest>(req);
    if (!PostMessageW(target, WM_GG_BLUR_SAMPLE_STRIP_LUM, reinterpret_cast<WPARAM>(holder), 0)) {
      delete holder;
      return false;
    }

    std::unique_lock<std::mutex> lk(req->mtx);
    if (!req->cv.wait_for(lk, std::chrono::milliseconds(500), [&] { return req->done; })) {
      return false;
    }
    if (!req->ok) return false;
    out_sample = req->sample;
    return true;
  } catch (...) {
    return false;
  }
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
    rt.sync_cv.wait_for(lk, std::chrono::milliseconds(400), [&rt, wait_gen]() {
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
