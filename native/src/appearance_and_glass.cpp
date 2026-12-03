#include "common.hpp"

#include <d2d1_1.h>
#include <d2d1effects.h>
#include <d3d11.h>
#include <dwmapi.h>
#include <dxgi1_2.h>
#include <objbase.h>
#include <shellscalingapi.h>
#include <shobjidl.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <mutex>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace gg {
void shutdown_glass_cache();
}

namespace {

struct CoTaskStr {
  LPWSTR ptr = nullptr;
  ~CoTaskStr() {
    if (ptr) CoTaskMemFree(ptr);
  }
  CoTaskStr() = default;
  CoTaskStr(const CoTaskStr&) = delete;
  CoTaskStr& operator=(const CoTaskStr&) = delete;
};

struct MonitorEnumCtx {
  std::vector<GgMonitorInfo> list;
};

BOOL CALLBACK monitor_enum_proc(HMONITOR hmon, HDC, LPRECT, LPARAM lparam) {
  auto* ctx = reinterpret_cast<MonitorEnumCtx*>(lparam);
  MONITORINFOEXW mi{};
  mi.cbSize = sizeof(mi);
  if (!GetMonitorInfoW(hmon, &mi)) {
    return TRUE;
  }
  UINT dpiX = 96;
  UINT dpiY = 96;
  if (FAILED(GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &dpiX, &dpiY))) {
    dpiX = 96;
    dpiY = 96;
  }
  GgMonitorInfo info{};
  gg::copy_cstr(info.device_path, sizeof(info.device_path), gg::wide_to_utf8(mi.szDevice));
  info.left = mi.rcMonitor.left;
  info.top = mi.rcMonitor.top;
  info.right = mi.rcMonitor.right;
  info.bottom = mi.rcMonitor.bottom;
  info.work_left = mi.rcWork.left;
  info.work_top = mi.rcWork.top;
  info.work_right = mi.rcWork.right;
  info.work_bottom = mi.rcWork.bottom;
  info.dpi_x = dpiX;
  info.dpi_y = dpiY;
  info.is_primary = (mi.dwFlags & MONITORINFOF_PRIMARY) ? 1 : 0;
  ctx->list.push_back(info);
  return TRUE;
}

DWORD read_hkcu_dword(LPCWSTR subkey, LPCWSTR value_name, DWORD fallback) {
  DWORD data = fallback;
  DWORD size = sizeof(data);
  if (RegGetValueW(HKEY_CURRENT_USER, subkey, value_name, RRF_RT_REG_DWORD, nullptr, &data, &size) == ERROR_SUCCESS) {
    return data;
  }
  return fallback;
}

uint64_t query_file_mtime(const std::wstring& path) {
  if (path.empty()) return 0;
  WIN32_FILE_ATTRIBUTE_DATA data{};
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &data)) return 0;
  return (static_cast<uint64_t>(data.ftLastWriteTime.dwHighDateTime) << 32) |
         static_cast<uint64_t>(data.ftLastWriteTime.dwLowDateTime);
}

HRESULT load_wallpaper_bgra(
    IWICImagingFactory* wic,
    const std::wstring& file_path,
    COLORREF bg_color,
    DESKTOP_WALLPAPER_POSITION position,
    int target_w,
    int target_h,
    std::vector<uint8_t>& out_pbgra) {
  out_pbgra.assign(static_cast<size_t>(target_w) * static_cast<size_t>(target_h) * 4, 0);
  const uint8_t bg_r = GetRValue(bg_color);
  const uint8_t bg_g = GetGValue(bg_color);
  const uint8_t bg_b = GetBValue(bg_color);
  for (size_t i = 0; i < out_pbgra.size(); i += 4) {
    out_pbgra[i + 0] = bg_b;
    out_pbgra[i + 1] = bg_g;
    out_pbgra[i + 2] = bg_r;
    out_pbgra[i + 3] = 255;
  }

  if (file_path.empty()) {
    return S_OK;
  }

  ComPtr<IWICBitmapDecoder> decoder;
  HRESULT hr = wic->CreateDecoderFromFilename(
      file_path.c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnLoad, &decoder);
  if (FAILED(hr)) {
    return S_OK;
  }
  ComPtr<IWICBitmapFrameDecode> frame;
  hr = decoder->GetFrame(0, &frame);
  if (FAILED(hr)) return hr;

  UINT src_w = 0;
  UINT src_h = 0;
  hr = frame->GetSize(&src_w, &src_h);
  if (FAILED(hr) || src_w == 0 || src_h == 0) return hr;

  int draw_w = target_w;
  int draw_h = target_h;
  int dst_x = 0;
  int dst_y = 0;
  const double sx = static_cast<double>(target_w) / static_cast<double>(src_w);
  const double sy = static_cast<double>(target_h) / static_cast<double>(src_h);

  switch (position) {
    case DWPOS_FIT: {
      const double scale = (std::min)(sx, sy);
      draw_w = (std::max)(1, static_cast<int>(std::lround(src_w * scale)));
      draw_h = (std::max)(1, static_cast<int>(std::lround(src_h * scale)));
      dst_x = (target_w - draw_w) / 2;
      dst_y = (target_h - draw_h) / 2;
      break;
    }
    case DWPOS_CENTER: {
      draw_w = static_cast<int>(src_w);
      draw_h = static_cast<int>(src_h);
      dst_x = (target_w - draw_w) / 2;
      dst_y = (target_h - draw_h) / 2;
      break;
    }
    case DWPOS_STRETCH: {
      draw_w = target_w;
      draw_h = target_h;
      break;
    }
    case DWPOS_FILL:
    case DWPOS_SPAN:
    case DWPOS_TILE:
    default: {
      const double scale = (std::max)(sx, sy);
      draw_w = (std::max)(1, static_cast<int>(std::lround(src_w * scale)));
      draw_h = (std::max)(1, static_cast<int>(std::lround(src_h * scale)));
      dst_x = (target_w - draw_w) / 2;
      dst_y = (target_h - draw_h) / 2;
      break;
    }
  }

  ComPtr<IWICBitmapScaler> scaler;
  hr = wic->CreateBitmapScaler(&scaler);
  if (FAILED(hr)) return hr;
  hr = scaler->Initialize(frame.Get(), static_cast<UINT>(draw_w), static_cast<UINT>(draw_h), WICBitmapInterpolationModeFant);
  if (FAILED(hr)) return hr;

  ComPtr<IWICFormatConverter> conv;
  hr = wic->CreateFormatConverter(&conv);
  if (FAILED(hr)) return hr;
  hr = conv->Initialize(
      scaler.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0.0f, WICBitmapPaletteTypeCustom);
  if (FAILED(hr)) return hr;

  std::vector<uint8_t> scaled(static_cast<size_t>(draw_w) * static_cast<size_t>(draw_h) * 4);
  hr = conv->CopyPixels(nullptr, static_cast<UINT>(draw_w * 4), static_cast<UINT>(scaled.size()), scaled.data());
  if (FAILED(hr)) return hr;

  const int copy_x0 = (std::max)(0, dst_x);
  const int copy_y0 = (std::max)(0, dst_y);
  const int copy_x1 = (std::min)(target_w, dst_x + draw_w);
  const int copy_y1 = (std::min)(target_h, dst_y + draw_h);
  for (int y = copy_y0; y < copy_y1; ++y) {
    const int sy_idx = y - dst_y;
    const int sx_idx = copy_x0 - dst_x;
    const int span_px = copy_x1 - copy_x0;
    if (span_px <= 0) continue;
    const size_t src_off = (static_cast<size_t>(sy_idx) * static_cast<size_t>(draw_w) + static_cast<size_t>(sx_idx)) * 4;
    const size_t dst_off = (static_cast<size_t>(y) * static_cast<size_t>(target_w) + static_cast<size_t>(copy_x0)) * 4;
    std::memcpy(out_pbgra.data() + dst_off, scaled.data() + src_off, static_cast<size_t>(span_px) * 4);
  }
  return S_OK;
}

struct GlassGpuCache {
  std::mutex mtx;
  ComPtr<ID3D11Device> d3d_dev;
  ComPtr<ID2D1Factory1> d2d_factory;
  ComPtr<ID2D1Device> d2d_dev;
  ComPtr<ID2D1DeviceContext> d2d_ctx;
  ComPtr<ID2D1Effect> blur_effect;

  std::wstring cached_path;
  uint64_t cached_mtime = 0;
  COLORREF cached_bg = 0;
  DESKTOP_WALLPAPER_POSITION cached_pos = DWPOS_FILL;
  int cached_w = 0;
  int cached_h = 0;
  ComPtr<ID2D1Bitmap1> src_bmp;
  ComPtr<ID2D1Bitmap1> target_bmp;
  ComPtr<ID2D1Bitmap1> cpu_bmp;
  float cached_blur_radius = -1.0f;
  std::vector<uint8_t> cached_png;

  void release_gpu_keep_png() {
    src_bmp.Reset();
    target_bmp.Reset();
    cpu_bmp.Reset();
    blur_effect.Reset();
    d2d_ctx.Reset();
    d2d_dev.Reset();
    d2d_factory.Reset();
    d3d_dev.Reset();
  }

  void reset_all() {
    cached_png.clear();
    cached_blur_radius = -1.0f;
    cached_mtime = 0;
    release_gpu_keep_png();
    cached_path.clear();
    cached_w = 0;
    cached_h = 0;
  }

  HRESULT ensure_devices() {
    if (d2d_ctx && blur_effect) return S_OK;

    D3D_FEATURE_LEVEL fl{};
    UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
    HRESULT hr = D3D11CreateDevice(
        nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, flags, nullptr, 0, D3D11_SDK_VERSION, &d3d_dev, &fl, nullptr);
    if (FAILED(hr)) {
      hr = D3D11CreateDevice(
          nullptr, D3D_DRIVER_TYPE_WARP, nullptr, flags, nullptr, 0, D3D11_SDK_VERSION, &d3d_dev, &fl, nullptr);
      if (FAILED(hr)) return hr;
    }

    ComPtr<IDXGIDevice> dxgi_dev;
    hr = d3d_dev.As(&dxgi_dev);
    if (FAILED(hr)) return hr;

    hr = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, IID_PPV_ARGS(&d2d_factory));
    if (FAILED(hr)) return hr;

    hr = d2d_factory->CreateDevice(dxgi_dev.Get(), &d2d_dev);
    if (FAILED(hr)) return hr;

    hr = d2d_dev->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE, &d2d_ctx);
    if (FAILED(hr)) return hr;

    hr = d2d_ctx->CreateEffect(CLSID_D2D1GaussianBlur, &blur_effect);
    if (FAILED(hr)) return hr;

    blur_effect->SetValue(D2D1_GAUSSIANBLUR_PROP_BORDER_MODE, D2D1_BORDER_MODE_HARD);
    blur_effect->SetValue(D2D1_GAUSSIANBLUR_PROP_OPTIMIZATION, D2D1_GAUSSIANBLUR_OPTIMIZATION_BALANCED);
    return S_OK;
  }
};

GlassGpuCache& glass_cache() {
  // Intentional leak on process exit if gg_core_shutdown() is not called,
  // avoiding COM/D3D11 Release() during DllMain/atexit teardown.
  static GlassGpuCache* instance = new GlassGpuCache();
  return *instance;
}

HRESULT encode_bgra_pixels_to_png(
    IWICImagingFactory* wic,
    int width,
    int height,
    UINT pitch,
    const BYTE* pixels,
    std::vector<uint8_t>& out_png) {
  if (!wic || !pixels || width <= 0 || height <= 0) return E_INVALIDARG;

  ComPtr<IStream> mem_stream;
  HRESULT hr = CreateStreamOnHGlobal(nullptr, TRUE, &mem_stream);
  if (FAILED(hr)) return hr;

  ComPtr<IWICBitmapEncoder> encoder;
  hr = wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder);
  if (SUCCEEDED(hr)) hr = encoder->Initialize(mem_stream.Get(), WICBitmapEncoderNoCache);

  ComPtr<IWICBitmapFrameEncode> frame_enc;
  if (SUCCEEDED(hr)) hr = encoder->CreateNewFrame(&frame_enc, nullptr);
  if (SUCCEEDED(hr)) hr = frame_enc->Initialize(nullptr);
  if (SUCCEEDED(hr)) hr = frame_enc->SetSize(static_cast<UINT>(width), static_cast<UINT>(height));

  WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
  if (SUCCEEDED(hr)) hr = frame_enc->SetPixelFormat(&fmt);
  if (SUCCEEDED(hr)) {
    hr = frame_enc->WritePixels(
        static_cast<UINT>(height),
        pitch,
        pitch * static_cast<UINT>(height),
        const_cast<BYTE*>(pixels));
  }
  if (SUCCEEDED(hr)) hr = frame_enc->Commit();
  if (SUCCEEDED(hr)) hr = encoder->Commit();
  if (FAILED(hr)) return hr;

  HGLOBAL hg = nullptr;
  hr = GetHGlobalFromStream(mem_stream.Get(), &hg);
  if (FAILED(hr) || !hg) return E_FAIL;

  const SIZE_T bytes_len = GlobalSize(hg);
  void* locked = GlobalLock(hg);
  if (!locked) return E_FAIL;
  out_png.resize(bytes_len);
  std::memcpy(out_png.data(), locked, bytes_len);
  GlobalUnlock(hg);
  return S_OK;
}

HRESULT capture_screen_bgra_and_luminance(
    int left,
    int top,
    int width,
    int height,
    int target_w,
    int target_h,
    std::vector<uint8_t>& out_bgra,
    double& out_luminance) {
  HDC screen_dc = GetDC(nullptr);
  if (!screen_dc) return HRESULT_FROM_WIN32(GetLastError());

  HDC mem_dc = CreateCompatibleDC(screen_dc);
  if (!mem_dc) {
    const DWORD err = GetLastError();
    ReleaseDC(nullptr, screen_dc);
    return HRESULT_FROM_WIN32(err);
  }

  BITMAPINFO bmi{};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = target_w;
  bmi.bmiHeader.biHeight = -target_h;  // top-down
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;

  void* dib_bits = nullptr;
  HBITMAP dib = CreateDIBSection(screen_dc, &bmi, DIB_RGB_COLORS, &dib_bits, nullptr, 0);
  if (!dib || !dib_bits) {
    const DWORD err = GetLastError();
    if (dib) DeleteObject(dib);
    DeleteDC(mem_dc);
    ReleaseDC(nullptr, screen_dc);
    return HRESULT_FROM_WIN32(err ? err : ERROR_OUTOFMEMORY);
  }

  HGDIOBJ old_obj = SelectObject(mem_dc, dib);
  BOOL blt_ok = FALSE;
  if (target_w == width && target_h == height) {
    blt_ok = BitBlt(mem_dc, 0, 0, target_w, target_h, screen_dc, left, top, SRCCOPY | CAPTUREBLT);
  } else {
    SetStretchBltMode(mem_dc, HALFTONE);
    SetBrushOrgEx(mem_dc, 0, 0, nullptr);
    blt_ok = StretchBlt(
        mem_dc, 0, 0, target_w, target_h, screen_dc, left, top, width, height, SRCCOPY | CAPTUREBLT);
  }
  const DWORD blt_err = blt_ok ? ERROR_SUCCESS : GetLastError();

  if (blt_ok) {
    const size_t pixel_count = static_cast<size_t>(target_w) * static_cast<size_t>(target_h);
    out_bgra.resize(pixel_count * 4u);
    std::memcpy(out_bgra.data(), dib_bits, pixel_count * 4u);

    double lum_sum = 0.0;
    size_t lum_samples = 0;
    const size_t stride = (std::max)(size_t{1}, pixel_count / 2048u);
    for (size_t i = 0; i < pixel_count; ++i) {
      const size_t off = i * 4u;
      // GDI BitBlt leaves X8 alpha byte undefined; force opaque 255 for Direct2D/WIC PNG.
      out_bgra[off + 3] = 255;
      if ((i % stride) == 0) {
        const double b = static_cast<double>(out_bgra[off + 0]) / 255.0;
        const double g = static_cast<double>(out_bgra[off + 1]) / 255.0;
        const double r = static_cast<double>(out_bgra[off + 2]) / 255.0;
        lum_sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        ++lum_samples;
      }
    }
    out_luminance =
        lum_samples > 0 ? (std::max)(0.0, (std::min)(1.0, lum_sum / static_cast<double>(lum_samples))) : 0.5;
  }

  SelectObject(mem_dc, old_obj);
  DeleteObject(dib);
  DeleteDC(mem_dc);
  ReleaseDC(nullptr, screen_dc);
  return blt_ok ? S_OK : HRESULT_FROM_WIN32(blt_err ? blt_err : ERROR_GEN_FAILURE);
}

HRESULT gpu_blur_cached_and_encode_png(
    const std::wstring& wallpaper_path,
    COLORREF bg_color,
    DESKTOP_WALLPAPER_POSITION pos,
    int width,
    int height,
    float blur_radius,
    std::vector<uint8_t>& out_png) {
  auto& gc = glass_cache();
  std::lock_guard<std::mutex> lk(gc.mtx);

  const uint64_t wall_mtime = query_file_mtime(wallpaper_path);
  const float quantized_blur = std::round((std::max)(0.0f, blur_radius) * 10.0f) / 10.0f;
  const bool meta_match = gc.cached_path == wallpaper_path &&
                          gc.cached_mtime == wall_mtime &&
                          gc.cached_bg == bg_color &&
                          gc.cached_pos == pos &&
                          gc.cached_w == width &&
                          gc.cached_h == height;

  if (meta_match && !gc.cached_png.empty() && std::fabs(gc.cached_blur_radius - quantized_blur) < 0.01f) {
    out_png = gc.cached_png;
    return S_OK;
  }

  ComPtr<IWICImagingFactory> wic;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
  if (FAILED(hr)) return hr;

  hr = gc.ensure_devices();
  if (FAILED(hr)) return hr;

  const bool cache_hit = meta_match && gc.src_bmp && gc.target_bmp && gc.cpu_bmp;

  if (!cache_hit) {
    gc.cached_png.clear();
    gc.cached_blur_radius = -1.0f;
    std::vector<uint8_t> pbgra;
    hr = load_wallpaper_bgra(wic.Get(), wallpaper_path, bg_color, pos, width, height, pbgra);
    if (FAILED(hr)) return hr;

    gc.src_bmp.Reset();
    gc.target_bmp.Reset();
    gc.cpu_bmp.Reset();

    D2D1_BITMAP_PROPERTIES1 src_props = D2D1::BitmapProperties1(
        D2D1_BITMAP_OPTIONS_NONE,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
    hr = gc.d2d_ctx->CreateBitmap(
        D2D1::SizeU(static_cast<UINT32>(width), static_cast<UINT32>(height)),
        pbgra.data(),
        static_cast<UINT32>(width * 4),
        &src_props,
        &gc.src_bmp);
    if (FAILED(hr)) return hr;

    D2D1_BITMAP_PROPERTIES1 target_props = D2D1::BitmapProperties1(
        D2D1_BITMAP_OPTIONS_TARGET,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
    hr = gc.d2d_ctx->CreateBitmap(
        D2D1::SizeU(static_cast<UINT32>(width), static_cast<UINT32>(height)),
        nullptr,
        0,
        &target_props,
        &gc.target_bmp);
    if (FAILED(hr)) return hr;

    D2D1_BITMAP_PROPERTIES1 cpu_props = D2D1::BitmapProperties1(
        D2D1_BITMAP_OPTIONS_CPU_READ | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
        D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
    hr = gc.d2d_ctx->CreateBitmap(
        D2D1::SizeU(static_cast<UINT32>(width), static_cast<UINT32>(height)),
        nullptr,
        0,
        &cpu_props,
        &gc.cpu_bmp);
    if (FAILED(hr)) return hr;

    gc.cached_path = wallpaper_path;
    gc.cached_mtime = wall_mtime;
    gc.cached_bg = bg_color;
    gc.cached_pos = pos;
    gc.cached_w = width;
    gc.cached_h = height;
  }

  gc.blur_effect->SetInput(0, gc.src_bmp.Get());
  gc.blur_effect->SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION, (std::max)(0.0f, blur_radius));

  gc.d2d_ctx->SetTarget(gc.target_bmp.Get());
  gc.d2d_ctx->BeginDraw();
  gc.d2d_ctx->Clear(D2D1::ColorF(0, 0, 0, 1));
  gc.d2d_ctx->DrawImage(gc.blur_effect.Get());
  hr = gc.d2d_ctx->EndDraw();
  if (FAILED(hr)) return hr;

  hr = gc.cpu_bmp->CopyFromBitmap(nullptr, gc.target_bmp.Get(), nullptr);
  if (FAILED(hr)) return hr;

  D2D1_MAPPED_RECT mapped{};
  hr = gc.cpu_bmp->Map(D2D1_MAP_OPTIONS_READ, &mapped);
  if (FAILED(hr)) return hr;

  hr = encode_bgra_pixels_to_png(wic.Get(), width, height, mapped.pitch, mapped.bits, out_png);
  gc.cpu_bmp->Unmap();
  if (FAILED(hr)) return hr;

  gc.cached_blur_radius = quantized_blur;
  gc.cached_png = out_png;
  return S_OK;
}

struct TopLumCache {
  std::mutex mtx;
  uint32_t monitor_index = UINT32_MAX;
  int32_t strip_px = 0;
  int32_t left_w = 0;
  int32_t right_w = 0;
  std::wstring wallpaper_path;
  uint64_t wallpaper_mtime = 0;
  COLORREF bg_color = 0;
  DESKTOP_WALLPAPER_POSITION pos = DWPOS_FILL;
  gg::StripLuminanceSample sample{};
};

TopLumCache& top_lum_cache() {
  static TopLumCache cache;
  return cache;
}

HRESULT resolve_monitor_wallpaper_spec(
    uint32_t monitor_index,
    int& out_mon_w,
    int& out_mon_h,
    std::wstring& out_path,
    COLORREF& out_bg,
    DESKTOP_WALLPAPER_POSITION& out_pos) {
  MonitorEnumCtx mon_ctx;
  EnumDisplayMonitors(nullptr, nullptr, monitor_enum_proc, reinterpret_cast<LPARAM>(&mon_ctx));
  if (mon_ctx.list.empty()) {
    return HRESULT_FROM_WIN32(ERROR_NOT_FOUND);
  }
  const uint32_t idx = monitor_index < mon_ctx.list.size() ? monitor_index : 0;
  const auto& mon = mon_ctx.list[idx];
  out_mon_w = (std::max)(1, mon.right - mon.left);
  out_mon_h = (std::max)(1, mon.bottom - mon.top);

  out_path.clear();
  out_bg = RGB(27, 58, 92);
  out_pos = DWPOS_FILL;

  ComPtr<IDesktopWallpaper> desk;
  HRESULT hr = CoCreateInstance(CLSID_DesktopWallpaper, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&desk));
  if (SUCCEEDED(hr)) {
    desk->GetBackgroundColor(&out_bg);
    desk->GetPosition(&out_pos);

    UINT count = 0;
    if (SUCCEEDED(desk->GetMonitorDevicePathCount(&count)) && count > 0) {
      const UINT id_idx = idx < count ? idx : 0;
      CoTaskStr mon_id;
      if (SUCCEEDED(desk->GetMonitorDevicePathAt(id_idx, &mon_id.ptr)) && mon_id.ptr) {
        CoTaskStr wp_str;
        if (SUCCEEDED(desk->GetWallpaper(mon_id.ptr, &wp_str.ptr)) && wp_str.ptr) {
          out_path = wp_str.ptr;
        }
      }
    }
    if (out_path.empty()) {
      CoTaskStr wp_str;
      if (SUCCEEDED(desk->GetWallpaper(nullptr, &wp_str.ptr)) && wp_str.ptr) {
        out_path = wp_str.ptr;
      }
    }
  }
  return S_OK;
}

}  // namespace

namespace gg {
void shutdown_glass_cache() {
  std::lock_guard<std::mutex> lk(glass_cache().mtx);
  glass_cache().reset_all();
}
void shutdown_menu_keyboard_hook();
void shutdown_appbar_runtime();
void shutdown_taskbar_watcher();

}  // namespace gg

extern "C" {

GgResult gg_core_init(void) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  gg::prewarm_backdrop_blur_runtime();
  return gg::ok_result();
}

void gg_core_shutdown(void) {
  gg::shutdown_game_dock_overlay();
  gg_stop_window_tracker();
  gg::shutdown_menu_keyboard_hook();
  gg::shutdown_appbar_runtime();
  gg::shutdown_tray_monitor();
  gg::shutdown_taskbar_watcher();
  gg::shutdown_backdrop_blur_runtime();
  gg::shutdown_glass_cache();
}

void gg_free_buffer(void* ptr) {
  std::free(ptr);
}

void gg_free_monitors(GgMonitorInfo* ptr) {
  std::free(ptr);
}

GgResult gg_get_system_appearance(GgSystemAppearance* out_appearance) {
  if (!out_appearance) return gg::err_result(ERROR_INVALID_PARAMETER, "out_appearance is null");
  try {
    *out_appearance = GgSystemAppearance{};
    const DWORD apps_light = read_hkcu_dword(
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", 1);
    const DWORD transparency = read_hkcu_dword(
        L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"EnableTransparency", 1);
    BOOL anim_enabled = TRUE;
    SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &anim_enabled, 0);

    out_appearance->dark_mode = apps_light == 0 ? 1 : 0;
    out_appearance->reduce_transparency = transparency == 0 ? 1 : 0;
    out_appearance->reduce_motion = anim_enabled == FALSE ? 1 : 0;

    DWORD accent_abgr = read_hkcu_dword(L"Software\\Microsoft\\Windows\\DWM", L"AccentColor", 0xFFFF840A);
    const unsigned r = accent_abgr & 0xFFu;
    const unsigned g = (accent_abgr >> 8) & 0xFFu;
    const unsigned b = (accent_abgr >> 16) & 0xFFu;
    char hex_buf[16]{};
    std::snprintf(hex_buf, sizeof(hex_buf), "#%02x%02x%02x", r, g, b);
    gg::copy_cstr(out_appearance->accent_hex, sizeof(out_appearance->accent_hex), hex_buf);
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_get_system_appearance");
  }
}

GgResult gg_get_monitors(GgMonitorInfo** out_monitors, uint32_t* out_count) {
  if (!out_monitors || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output pointer");
  *out_monitors = nullptr;
  *out_count = 0;

  try {
    gg::ScopedComInit com;
    MonitorEnumCtx ctx;
    EnumDisplayMonitors(nullptr, nullptr, monitor_enum_proc, reinterpret_cast<LPARAM>(&ctx));

    DESKTOP_WALLPAPER_POSITION pos = DWPOS_FILL;
    COLORREF bg_col = RGB(27, 58, 92);
    ComPtr<IDesktopWallpaper> wallpaper;
    if (SUCCEEDED(CoCreateInstance(CLSID_DesktopWallpaper, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&wallpaper)))) {
      wallpaper->GetPosition(&pos);
      wallpaper->GetBackgroundColor(&bg_col);
    }

    for (auto& m : ctx.list) {
      m.wallpaper_position = static_cast<uint32_t>(pos);
      m.bg_color_rgb = static_cast<uint32_t>(
          (GetRValue(bg_col) << 16) | (GetGValue(bg_col) << 8) | GetBValue(bg_col));
    }

    if (ctx.list.empty()) {
      return gg::ok_result();
    }

    auto* arr = static_cast<GgMonitorInfo*>(std::malloc(sizeof(GgMonitorInfo) * ctx.list.size()));
    if (!arr) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(arr, ctx.list.data(), sizeof(GgMonitorInfo) * ctx.list.size());
    *out_monitors = arr;
    *out_count = static_cast<uint32_t>(ctx.list.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_get_monitors");
  }
}

GgResult gg_capture_blurred_wallpaper_png(
    uint32_t monitor_index,
    float blur_radius,
    uint8_t** out_png,
    uint32_t* out_len,
    int32_t* out_width,
    int32_t* out_height,
    double* out_elapsed_ms) {
  if (!out_png || !out_len || !out_width || !out_height || !out_elapsed_ms) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }
  *out_png = nullptr;
  *out_len = 0;

  try {
    const auto t0 = std::chrono::steady_clock::now();
    gg::ScopedComInit com;

    int mon_w = 0;
    int mon_h = 0;
    std::wstring wallpaper_path;
    COLORREF bg_color = RGB(27, 58, 92);
    DESKTOP_WALLPAPER_POSITION pos = DWPOS_FILL;
    HRESULT hr = resolve_monitor_wallpaper_spec(monitor_index, mon_w, mon_h, wallpaper_path, bg_color, pos);
    if (FAILED(hr)) {
      return gg::err_result(ERROR_NOT_FOUND, "no monitors found");
    }

    const double scale = (std::min)(0.5, 1280.0 / static_cast<double>(mon_w));
    const int target_w = (std::max)(64, static_cast<int>(std::lround(mon_w * scale)));
    const int target_h = (std::max)(64, static_cast<int>(std::lround(mon_h * scale)));

    std::vector<uint8_t> png_bytes;
    hr = gpu_blur_cached_and_encode_png(
        wallpaper_path, bg_color, pos, target_w, target_h, blur_radius * static_cast<float>(scale), png_bytes);
    if (FAILED(hr)) return gg::hr_err(hr, "Direct2D GPU blur failed");

    auto* out_buf = static_cast<uint8_t*>(std::malloc(png_bytes.size()));
    if (!out_buf) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(out_buf, png_bytes.data(), png_bytes.size());

    const auto t1 = std::chrono::steady_clock::now();
    *out_png = out_buf;
    *out_len = static_cast<uint32_t>(png_bytes.size());
    *out_width = target_w;
    *out_height = target_h;
    *out_elapsed_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_capture_blurred_wallpaper_png");
  }
}

GgResult gg_capture_blurred_screen_rect_png(
    int32_t left,
    int32_t top,
    int32_t width,
    int32_t height,
    float blur_radius,
    uint8_t** out_png,
    uint32_t* out_len,
    int32_t* out_width,
    int32_t* out_height,
    double* out_luminance,
    double* out_elapsed_ms) {
  if (!out_png || !out_len || !out_width || !out_height || !out_luminance || !out_elapsed_ms) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }
  *out_png = nullptr;
  *out_len = 0;
  *out_width = 0;
  *out_height = 0;
  *out_luminance = 0.5;
  *out_elapsed_ms = 0.0;

  try {
    const auto t0 = std::chrono::steady_clock::now();
    gg::ScopedComInit com;

    const int src_w = (std::max)(16, (std::min)(4096, width));
    const int src_h = (std::max)(16, (std::min)(4096, height));
    const double scale = (std::min)(1.0, 960.0 / static_cast<double>(src_w));
    const int target_w = (std::max)(16, static_cast<int>(std::lround(src_w * scale)));
    const int target_h = (std::max)(16, static_cast<int>(std::lround(src_h * scale)));

    std::vector<uint8_t> bgra;
    double lum = 0.5;
    HRESULT hr = capture_screen_bgra_and_luminance(
        left, top, src_w, src_h, target_w, target_h, bgra, lum);
    if (FAILED(hr)) return gg::hr_err(hr, "desktop screen capture failed");

    ComPtr<IWICImagingFactory> wic;
    hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
    if (FAILED(hr)) return gg::hr_err(hr, "IWICImagingFactory failed");

    std::vector<uint8_t> png_bytes;
    const float effective_blur = (std::max)(0.0f, blur_radius) * static_cast<float>(scale);
    if (effective_blur > 0.25f) {
      auto& gc = glass_cache();
      std::lock_guard<std::mutex> lk(gc.mtx);
      hr = gc.ensure_devices();
      if (SUCCEEDED(hr)) {
        ComPtr<ID2D1Bitmap1> src_bmp;
        ComPtr<ID2D1Bitmap1> target_bmp;
        ComPtr<ID2D1Bitmap1> cpu_bmp;
        D2D1_BITMAP_PROPERTIES1 src_props = D2D1::BitmapProperties1(
            D2D1_BITMAP_OPTIONS_NONE,
            D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
        hr = gc.d2d_ctx->CreateBitmap(
            D2D1::SizeU(static_cast<UINT32>(target_w), static_cast<UINT32>(target_h)),
            bgra.data(),
            static_cast<UINT32>(target_w * 4),
            &src_props,
            &src_bmp);
        if (SUCCEEDED(hr)) {
          D2D1_BITMAP_PROPERTIES1 target_props = D2D1::BitmapProperties1(
              D2D1_BITMAP_OPTIONS_TARGET,
              D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
          hr = gc.d2d_ctx->CreateBitmap(
              D2D1::SizeU(static_cast<UINT32>(target_w), static_cast<UINT32>(target_h)),
              nullptr,
              0,
              &target_props,
              &target_bmp);
        }
        if (SUCCEEDED(hr)) {
          D2D1_BITMAP_PROPERTIES1 cpu_props = D2D1::BitmapProperties1(
              D2D1_BITMAP_OPTIONS_CPU_READ | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
              D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
          hr = gc.d2d_ctx->CreateBitmap(
              D2D1::SizeU(static_cast<UINT32>(target_w), static_cast<UINT32>(target_h)),
              nullptr,
              0,
              &cpu_props,
              &cpu_bmp);
        }
        if (SUCCEEDED(hr)) {
          gc.blur_effect->SetInput(0, src_bmp.Get());
          gc.blur_effect->SetValue(D2D1_GAUSSIANBLUR_PROP_STANDARD_DEVIATION, effective_blur);
          gc.d2d_ctx->SetTarget(target_bmp.Get());
          gc.d2d_ctx->BeginDraw();
          gc.d2d_ctx->Clear(D2D1::ColorF(0, 0, 0, 1));
          gc.d2d_ctx->DrawImage(gc.blur_effect.Get());
          hr = gc.d2d_ctx->EndDraw();
        }
        if (SUCCEEDED(hr)) {
          hr = cpu_bmp->CopyFromBitmap(nullptr, target_bmp.Get(), nullptr);
        }
        if (SUCCEEDED(hr)) {
          D2D1_MAPPED_RECT mapped{};
          hr = cpu_bmp->Map(D2D1_MAP_OPTIONS_READ, &mapped);
          if (SUCCEEDED(hr)) {
            hr = encode_bgra_pixels_to_png(wic.Get(), target_w, target_h, mapped.pitch, mapped.bits, png_bytes);
            cpu_bmp->Unmap();
          }
        }
      }
      if (FAILED(hr)) {
        png_bytes.clear();
        hr = encode_bgra_pixels_to_png(
            wic.Get(), target_w, target_h, static_cast<UINT>(target_w * 4), bgra.data(), png_bytes);
      }
    } else {
      hr = encode_bgra_pixels_to_png(
          wic.Get(), target_w, target_h, static_cast<UINT>(target_w * 4), bgra.data(), png_bytes);
    }
    if (FAILED(hr)) return gg::hr_err(hr, "screen PNG encode failed");

    auto* out_buf = static_cast<uint8_t*>(std::malloc(png_bytes.size()));
    if (!out_buf) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(out_buf, png_bytes.data(), png_bytes.size());

    const auto t1 = std::chrono::steady_clock::now();
    *out_png = out_buf;
    *out_len = static_cast<uint32_t>(png_bytes.size());
    *out_width = target_w;
    *out_height = target_h;
    *out_luminance = lum;
    *out_elapsed_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_capture_blurred_screen_rect_png");
  }
}

void gg_dwm_flush_frame(void) {
  DwmFlush();
}

GgResult gg_release_glass_gpu(void) {
  try {
    auto& gc = glass_cache();
    std::lock_guard<std::mutex> lk(gc.mtx);
    gc.release_gpu_keep_png();
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_release_glass_gpu");
  }
}

GgResult gg_sample_monitor_top_luminance_zones(
    uint32_t monitor_index,
    int32_t strip_height_px,
    int32_t left_width_px,
    int32_t right_width_px,
    GgTopLuminanceZones* out_zones) {
  if (!out_zones) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "out_zones is null");
  }
  out_zones->overall = 0.5;
  out_zones->left = 0.5;
  out_zones->right = 0.5;

  try {
    gg::ScopedComInit com;
    MonitorEnumCtx mon_ctx;
    EnumDisplayMonitors(nullptr, nullptr, monitor_enum_proc, reinterpret_cast<LPARAM>(&mon_ctx));
    if (mon_ctx.list.empty()) {
      return gg::err_result(ERROR_NOT_FOUND, "no monitors found");
    }
    const uint32_t idx = monitor_index < mon_ctx.list.size() ? monitor_index : 0;
    const auto& mon = mon_ctx.list[idx];
    const int32_t mon_w = (std::max)(int32_t{1}, mon.right - mon.left);
    const int32_t mon_h = (std::max)(int32_t{1}, mon.bottom - mon.top);
    const int32_t clamped_strip = (std::max)(int32_t{8}, (std::min)(int32_t{128}, strip_height_px));
    const int32_t clamped_left = (std::max)(int32_t{0}, (std::min)(mon_w, left_width_px));
    const int32_t clamped_right = (std::max)(int32_t{0}, (std::min)(mon_w, right_width_px));

    gg::StripLuminanceSample live_sample{};
    if (gg::sample_live_strip_luminance(
            idx,
            mon.left,
            mon.top,
            mon_w,
            clamped_strip,
            clamped_left,
            clamped_right,
            live_sample)) {
      out_zones->overall = live_sample.overall;
      out_zones->left = live_sample.left;
      out_zones->right = live_sample.right;
      return gg::ok_result();
    }

    int spec_w = mon_w;
    int spec_h = mon_h;
    std::wstring wallpaper_path;
    COLORREF bg_color = RGB(27, 58, 92);
    DESKTOP_WALLPAPER_POSITION pos = DWPOS_FILL;
    if (FAILED(resolve_monitor_wallpaper_spec(monitor_index, spec_w, spec_h, wallpaper_path, bg_color, pos))) {
      return gg::err_result(ERROR_NOT_FOUND, "no monitors found");
    }

    const uint64_t wall_mtime = query_file_mtime(wallpaper_path);
    auto& cache = top_lum_cache();
    {
      std::lock_guard<std::mutex> lk(cache.mtx);
      if (cache.monitor_index == monitor_index &&
          cache.strip_px == clamped_strip &&
          cache.left_w == clamped_left &&
          cache.right_w == clamped_right &&
          cache.wallpaper_path == wallpaper_path &&
          cache.wallpaper_mtime == wall_mtime &&
          cache.bg_color == bg_color &&
          cache.pos == pos) {
        out_zones->overall = cache.sample.overall;
        out_zones->left = cache.sample.left;
        out_zones->right = cache.sample.right;
        return gg::ok_result();
      }
    }

    if (wallpaper_path.empty()) {
      const double r = static_cast<double>(GetRValue(bg_color)) / 255.0;
      const double g = static_cast<double>(GetGValue(bg_color)) / 255.0;
      const double b = static_cast<double>(GetBValue(bg_color)) / 255.0;
      const double lum = std::clamp(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.0, 1.0);
      const gg::StripLuminanceSample sample{lum, lum, lum};
      std::lock_guard<std::mutex> lk(cache.mtx);
      cache.monitor_index = monitor_index;
      cache.strip_px = clamped_strip;
      cache.left_w = clamped_left;
      cache.right_w = clamped_right;
      cache.wallpaper_path = wallpaper_path;
      cache.wallpaper_mtime = wall_mtime;
      cache.bg_color = bg_color;
      cache.pos = pos;
      cache.sample = sample;
      out_zones->overall = sample.overall;
      out_zones->left = sample.left;
      out_zones->right = sample.right;
      return gg::ok_result();
    }

    ComPtr<IWICImagingFactory> wic;
    HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
    if (FAILED(hr)) return gg::hr_err(hr, "IWICImagingFactory failed");

    const int sample_w = 160;
    const int sample_h =
        (std::max)(12, static_cast<int>(std::lround(160.0 * static_cast<double>(spec_h) / static_cast<double>(spec_w))));
    std::vector<uint8_t> pbgra;
    hr = load_wallpaper_bgra(wic.Get(), wallpaper_path, bg_color, pos, sample_w, sample_h, pbgra);
    if (FAILED(hr)) return gg::hr_err(hr, "load_wallpaper_bgra failed");

    const double row_scale = static_cast<double>(sample_h) / static_cast<double>(spec_h);
    const int rows = (std::min)(sample_h, (std::max)(2, static_cast<int>(std::ceil(clamped_strip * row_scale))));
    const double col_scale = static_cast<double>(sample_w) / static_cast<double>(spec_w);
    const int32_t scaled_left =
        clamped_left > 0 ? (std::max)(1, static_cast<int32_t>(std::lround(clamped_left * col_scale))) : 0;
    const int32_t scaled_right =
        clamped_right > 0 ? (std::max)(1, static_cast<int32_t>(std::lround(clamped_right * col_scale))) : 0;

    gg::StripLuminanceSample sample{};
    gg::compute_bgra_strip_zone_luminance(
        pbgra.data(),
        sample_w,
        rows,
        static_cast<uint32_t>(sample_w * 4),
        scaled_left,
        scaled_right,
        sample);
    {
      std::lock_guard<std::mutex> lk(cache.mtx);
      cache.monitor_index = monitor_index;
      cache.strip_px = clamped_strip;
      cache.left_w = clamped_left;
      cache.right_w = clamped_right;
      cache.wallpaper_path = wallpaper_path;
      cache.wallpaper_mtime = wall_mtime;
      cache.bg_color = bg_color;
      cache.pos = pos;
      cache.sample = sample;
    }
    out_zones->overall = sample.overall;
    out_zones->left = sample.left;
    out_zones->right = sample.right;
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_sample_monitor_top_luminance_zones");
  }
}

GgResult gg_sample_monitor_top_luminance(
    uint32_t monitor_index,
    int32_t strip_height_px,
    double* out_luminance) {
  if (!out_luminance) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "out_luminance is null");
  }
  *out_luminance = 0.5;
  GgTopLuminanceZones zones{0.5, 0.5, 0.5};
  GgResult res = gg_sample_monitor_top_luminance_zones(monitor_index, strip_height_px, 0, 0, &zones);
  if (res.code == 0) {
    *out_luminance = zones.overall;
  }
  return res;
}

GgResult gg_apply_dwm_backdrop_fallback(intptr_t hwnd_raw, int32_t backdrop_type) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  MARGINS margins{-1, -1, -1, -1};
  HRESULT hr = DwmExtendFrameIntoClientArea(hwnd, &margins);
  if (FAILED(hr)) return gg::hr_err(hr, "DwmExtendFrameIntoClientArea failed");

  DWM_SYSTEMBACKDROP_TYPE type = DWMSBT_TRANSIENTWINDOW;
  if (backdrop_type == 1) type = DWMSBT_NONE;
  else if (backdrop_type == 2) type = DWMSBT_MAINWINDOW;
  else if (backdrop_type == 3) type = DWMSBT_TRANSIENTWINDOW;
  else if (backdrop_type == 4) type = DWMSBT_TABBEDWINDOW;

  hr = DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, &type, sizeof(type));
  if (FAILED(hr)) return gg::hr_err(hr, "DwmSetWindowAttribute(DWMWA_SYSTEMBACKDROP_TYPE) failed");
  return gg::ok_result();
}

GgResult gg_get_text_scale_factor(float* out_scale) {
  if (!out_scale) return gg::err_result(ERROR_INVALID_PARAMETER, "out_scale is null");
  const DWORD pct = read_hkcu_dword(
      L"Software\\Microsoft\\Accessibility", L"TextScaleFactor", 100);
  const float raw = static_cast<float>(pct) / 100.0f;
  *out_scale = (std::max)(1.0f, (std::min)(2.25f, raw));
  return gg::ok_result();
}

}  // extern "C"
