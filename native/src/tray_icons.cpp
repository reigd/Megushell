#include "common.hpp"

#include <objidl.h>
#include <shellapi.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

constexpr uint32_t kTrayCopyDataSignature = 0x34753423u;
constexpr uint32_t kNidMinSize = 24u;
constexpr UINT_PTR kMaintTimerId = 1;
constexpr UINT_PTR kNotifyTimerId = 2;
constexpr UINT_PTR kResyncTimerId = 3;
constexpr UINT_PTR kStartupResyncTimerId = 4;
constexpr UINT kMaintTimerMs = 1500;
constexpr UINT kNotifyDebounceMs = 60;
constexpr UINT WM_GG_TRAY_REFRESH = WM_APP + 401;
constexpr UINT WM_GG_TRAY_POST_YIELD = WM_APP + 402;
constexpr UINT kPostYieldResyncDelayMs = 450;
constexpr UINT kZOrderRecoveryResyncDelayMs = 300;
constexpr UINT kStartupResyncFirstMs = 2000;
constexpr UINT kStartupResyncSecondMs = 4000;
constexpr ULONGLONG kRefreshCooldownMs = 2000;
constexpr ULONGLONG kAutoResyncCooldownMs = 1500;
constexpr ULONGLONG kSelfBroadcastWindowMs = 3000;

struct TrayIconEntry {
  std::string id;
  HWND owner_hwnd = nullptr;
  uint32_t uid = 0;
  uint32_t pid = 0;
  uint32_t callback_message = 0;
  uint32_t version = 0;
  uint32_t state = 0;
  bool has_guid = false;
  GUID guid{};
  std::string tooltip;
  std::string app_name;
  std::string exe_path;
  std::vector<uint8_t> icon_png;
  uint64_t icon_hash = 0;
  uint64_t order_seq = 0;
  RECT last_screen_rect{0, 0, 0, 0};
};

struct TrayMonitorState {
  std::mutex mtx;
  std::condition_variable cv;
  std::thread thread;
  HWND tray_hwnd = nullptr;
  HWND notify_hwnd = nullptr;
  DWORD thread_id = 0;
  UINT wm_taskbar_created = 0;
  bool started = false;
  bool thread_exited = false;
  std::atomic<bool> stopping{false};

  GgTrayChangedCallback callback = nullptr;
  void* callback_user_data = nullptr;

  std::vector<TrayIconEntry> entries;
  uint64_t next_order_seq = 1;
  uint64_t generation = 0;
  bool dirty = false;
  ULONGLONG last_self_broadcast_ms = 0;
  bool pending_resync = false;
  int startup_resync_stage = 0;

  // Thread-local WIC factory owned exclusively by the tray message-loop thread.
  IWICImagingFactory* wic = nullptr;
};

TrayMonitorState& tray_state() {
  static TrayMonitorState instance;
  return instance;
}

std::recursive_mutex g_shadow_yield_mtx;
std::atomic<int> g_shadow_yield_depth{0};
std::atomic<uint64_t> g_last_self_broadcast_ms{0};
std::atomic<uintptr_t> g_last_self_broadcast_explorer_hwnd{0};

uint32_t read_u32_le(const uint8_t* ptr) noexcept {
  uint32_t val = 0;
  std::memcpy(&val, ptr, sizeof(val));
  return val;
}

bool is_null_guid(const GUID& g) noexcept {
  const GUID zero{};
  return std::memcmp(&g, &zero, sizeof(GUID)) == 0;
}

std::string format_guid_id(const GUID& g) {
  char buf[64]{};
  std::snprintf(
      buf,
      sizeof(buf),
      "g:%08lX%04X%04X%02X%02X%02X%02X%02X%02X%02X%02X",
      static_cast<unsigned long>(g.Data1),
      static_cast<unsigned int>(g.Data2),
      static_cast<unsigned int>(g.Data3),
      g.Data4[0],
      g.Data4[1],
      g.Data4[2],
      g.Data4[3],
      g.Data4[4],
      g.Data4[5],
      g.Data4[6],
      g.Data4[7]);
  return std::string(buf);
}

std::string format_hwnd_uid_id(HWND owner_hwnd, uint32_t uid) {
  char buf[64]{};
  std::snprintf(
      buf,
      sizeof(buf),
      "h:%llX:%u",
      static_cast<unsigned long long>(reinterpret_cast<uintptr_t>(owner_hwnd)),
      static_cast<unsigned int>(uid));
  return std::string(buf);
}

uint64_t fnv1a_hash(const uint8_t* data, size_t len) noexcept {
  uint64_t h = 14695981039346656037ULL;
  for (size_t i = 0; i < len; ++i) {
    h ^= static_cast<uint64_t>(data[i]);
    h *= 1099511628211ULL;
  }
  return h;
}

std::string read_wide_z(const uint8_t* bytes, size_t max_chars) {
  std::wstring ws;
  ws.reserve(max_chars);
  for (size_t i = 0; i < max_chars; ++i) {
    uint16_t ch = 0;
    std::memcpy(&ch, bytes + i * 2, sizeof(ch));
    if (ch == 0) break;
    ws.push_back(static_cast<wchar_t>(ch));
  }
  return gg::wide_to_utf8(ws);
}

std::string query_process_exe_path(DWORD pid) {
  if (pid == 0) return {};
  gg::UniqueHandle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
  if (!proc.valid()) return {};
  std::wstring buf(1024, L'\0');
  DWORD size = static_cast<DWORD>(buf.size());
  if (!QueryFullProcessImageNameW(proc.h, 0, buf.data(), &size) || size == 0) {
    return {};
  }
  buf.resize(size);
  return gg::wide_to_utf8(buf);
}

std::string stem_from_exe_path(const std::string& exe_path) {
  if (exe_path.empty()) return {};
  std::filesystem::path p = gg::path_from_utf8(exe_path);
  std::string stem = gg::wide_to_utf8(p.stem().wstring());
  return stem;
}

bool encode_hicon_to_png(
    IWICImagingFactory* wic,
    HICON hicon,
    std::vector<uint8_t>& out_png) {
  out_png.clear();
  if (!wic || !hicon) return false;

  ComPtr<IWICBitmap> raw_bmp;
  HRESULT hr = wic->CreateBitmapFromHICON(hicon, &raw_bmp);
  if (FAILED(hr) || !raw_bmp) {
    return false;
  }

  UINT w = 0;
  UINT h = 0;
  hr = raw_bmp->GetSize(&w, &h);
  if (FAILED(hr) || w == 0 || h == 0) {
    return false;
  }

  ComPtr<IWICBitmapSource> source = raw_bmp;
  UINT target_w = w;
  UINT target_h = h;
  if (w > 128 || h > 128) {
    target_w = 64;
    target_h = 64;
    ComPtr<IWICBitmapScaler> scaler;
    hr = wic->CreateBitmapScaler(&scaler);
    if (SUCCEEDED(hr) && scaler) {
      hr = scaler->Initialize(source.Get(), target_w, target_h, WICBitmapInterpolationModeHighQualityCubic);
      if (SUCCEEDED(hr)) {
        source = scaler;
      } else {
        target_w = w;
        target_h = h;
      }
    }
  }

  ComPtr<IWICFormatConverter> converter;
  hr = wic->CreateFormatConverter(&converter);
  if (FAILED(hr) || !converter) {
    return false;
  }
  hr = converter->Initialize(
      source.Get(),
      GUID_WICPixelFormat32bppBGRA,
      WICBitmapDitherTypeNone,
      nullptr,
      0.0,
      WICBitmapPaletteTypeCustom);
  if (FAILED(hr)) {
    return false;
  }

  ComPtr<IStream> mem_stream;
  hr = CreateStreamOnHGlobal(nullptr, TRUE, &mem_stream);
  if (FAILED(hr) || !mem_stream) {
    return false;
  }

  ComPtr<IWICBitmapEncoder> encoder;
  hr = wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder);
  if (SUCCEEDED(hr)) hr = encoder->Initialize(mem_stream.Get(), WICBitmapEncoderNoCache);

  ComPtr<IWICBitmapFrameEncode> frame_enc;
  if (SUCCEEDED(hr)) hr = encoder->CreateNewFrame(&frame_enc, nullptr);
  if (SUCCEEDED(hr)) hr = frame_enc->Initialize(nullptr);
  if (SUCCEEDED(hr)) hr = frame_enc->SetSize(target_w, target_h);

  WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
  if (SUCCEEDED(hr)) hr = frame_enc->SetPixelFormat(&fmt);
  if (SUCCEEDED(hr)) hr = frame_enc->WriteSource(converter.Get(), nullptr);
  if (SUCCEEDED(hr)) hr = frame_enc->Commit();
  if (SUCCEEDED(hr)) hr = encoder->Commit();
  if (FAILED(hr)) {
    return false;
  }

  STATSTG stat{};
  hr = mem_stream->Stat(&stat, STATFLAG_NONAME);
  if (FAILED(hr) || stat.cbSize.QuadPart == 0 || stat.cbSize.QuadPart > 2 * 1024 * 1024) {
    return false;
  }

  LARGE_INTEGER zero{};
  hr = mem_stream->Seek(zero, STREAM_SEEK_SET, nullptr);
  if (FAILED(hr)) {
    return false;
  }

  out_png.resize(static_cast<size_t>(stat.cbSize.QuadPart));
  ULONG read_bytes = 0;
  hr = mem_stream->Read(out_png.data(), static_cast<ULONG>(out_png.size()), &read_bytes);
  if (FAILED(hr) || read_bytes == 0) {
    out_png.clear();
    return false;
  }
  out_png.resize(read_bytes);
  return true;
}

bool extract_exe_fallback_png(
    IWICImagingFactory* wic,
    const std::string& exe_path,
    std::vector<uint8_t>& out_png) {
  out_png.clear();
  if (!wic || exe_path.empty()) return false;
  std::wstring wpath = gg::utf8_to_wide(exe_path);
  if (wpath.empty()) return false;

  HICON hi_res = nullptr;
  UINT icon_id = 0;
  if (PrivateExtractIconsW(wpath.c_str(), 0, 64, 64, &hi_res, &icon_id, 1, 0) > 0 && hi_res) {
    const bool ok = encode_hicon_to_png(wic, hi_res, out_png);
    DestroyIcon(hi_res);
    if (ok && !out_png.empty()) return true;
  }

  SHFILEINFOW sfi{};
  if (!SHGetFileInfoW(wpath.c_str(), 0, &sfi, sizeof(sfi), SHGFI_ICON | SHGFI_LARGEICON)) {
    return false;
  }
  bool ok = false;
  if (sfi.hIcon) {
    ok = encode_hicon_to_png(wic, sfi.hIcon, out_png);
    DestroyIcon(sfi.hIcon);
  }
  return ok;
}

std::vector<TrayIconEntry>::iterator find_entry_locked(
    std::vector<TrayIconEntry>& entries,
    HWND owner_hwnd,
    uint32_t uid,
    bool has_guid,
    const GUID& guid) {
  if (has_guid && !is_null_guid(guid)) {
    for (auto it = entries.begin(); it != entries.end(); ++it) {
      if (it->has_guid && IsEqualGUID(it->guid, guid)) {
        return it;
      }
    }
  }
  if (owner_hwnd != nullptr) {
    for (auto it = entries.begin(); it != entries.end(); ++it) {
      if (it->owner_hwnd == owner_hwnd && it->uid == uid) {
        return it;
      }
    }
  }
  return entries.end();
}

void schedule_notify_locked(TrayMonitorState& st) noexcept {
  st.dirty = true;
  if (st.tray_hwnd && IsWindow(st.tray_hwnd)) {
    SetTimer(st.tray_hwnd, kNotifyTimerId, kNotifyDebounceMs, nullptr);
  }
}

bool ensure_topmost_shadow(HWND hwnd) noexcept {
  if (!hwnd || !IsWindow(hwnd)) return false;
  if (g_shadow_yield_depth.load(std::memory_order_acquire) > 0) return false;
  if (FindWindowW(L"Shell_TrayWnd", nullptr) != hwnd) {
    SetWindowPos(
        hwnd,
        HWND_TOPMOST,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    return true;
  }
  return false;
}

LRESULT forward_copydata_to_explorer(WPARAM wparam, LPARAM lparam, UINT timeout_ms) noexcept {
  HWND explorer = gg::find_explorer_shell_tray_hwnd();
  if (!explorer || !IsWindow(explorer)) {
    return 0;
  }
  DWORD_PTR res = 0;
  if (SendMessageTimeoutW(
          explorer,
          WM_COPYDATA,
          wparam,
          lparam,
          SMTO_ABORTIFHUNG | SMTO_NORMAL,
          timeout_ms,
          &res)) {
    return static_cast<LRESULT>(res);
  }
  return 0;
}

bool handle_notify_icon_copydata(const COPYDATASTRUCT* cds) {
  if (!cds || !cds->lpData || cds->cbData < 32) {
    return false;
  }
  const auto* data = static_cast<const uint8_t*>(cds->lpData);
  const uint32_t sig = read_u32_le(data + 0x00);
  if (sig != kTrayCopyDataSignature) {
    return false;
  }
  const uint32_t dw_message = read_u32_le(data + 0x04);
  const uint8_t* nid = data + 0x08;
  const uint32_t nid_avail = cds->cbData - 0x08;
  const uint32_t cb_size = read_u32_le(nid + 0x00);
  if (cb_size < kNidMinSize) {
    return false;
  }
  const uint32_t eff = (std::min)(nid_avail, cb_size);
  if (eff < kNidMinSize) {
    return false;
  }

  const uint32_t raw_hwnd = read_u32_le(nid + 0x04);
  HWND owner_hwnd = reinterpret_cast<HWND>(static_cast<uintptr_t>(raw_hwnd));
  const uint32_t uid = read_u32_le(nid + 0x08);
  const uint32_t flags = read_u32_le(nid + 0x0C);
  const uint32_t callback_msg = read_u32_le(nid + 0x10);
  const uint32_t raw_hicon = read_u32_le(nid + 0x14);
  HICON hicon = reinterpret_cast<HICON>(static_cast<uintptr_t>(raw_hicon));

  bool has_tip = false;
  std::string tip;
  if ((flags & NIF_TIP) != 0) {
    if (eff >= 0x18 + 256) {
      tip = read_wide_z(nid + 0x18, 128);
      has_tip = true;
    } else if (eff >= 0x18 + 128) {
      tip = read_wide_z(nid + 0x18, 64);
      has_tip = true;
    }
  }

  bool has_state = false;
  uint32_t state_val = 0;
  uint32_t state_mask = 0;
  if ((flags & NIF_STATE) != 0 && eff >= 0x120) {
    state_val = read_u32_le(nid + 0x118);
    state_mask = read_u32_le(nid + 0x11C);
    has_state = true;
  }

  uint32_t version_val = 0;
  const bool has_version_field = eff >= 0x324;
  if (has_version_field) {
    version_val = read_u32_le(nid + 0x320);
  }

  bool has_guid = false;
  GUID guid{};
  if ((flags & NIF_GUID) != 0 && eff >= 0x3B8) {
    std::memcpy(&guid, nid + 0x3A8, sizeof(GUID));
    if (!is_null_guid(guid)) {
      has_guid = true;
    }
  }

  std::string fallback_exe_path;
  if (cds->cbData >= 0x3C4 + 520) {
    fallback_exe_path = read_wide_z(data + 0x3C4, 260);
  }

  auto& st = tray_state();
  if (owner_hwnd != nullptr && (owner_hwnd == st.tray_hwnd || owner_hwnd == st.notify_hwnd)) {
    return true;
  }

  // Extract PNG synchronously while HICON is guaranteed valid in the sender's call.
  std::vector<uint8_t> extracted_png;
  bool extracted_icon_ok = false;
  if ((dw_message == NIM_ADD || dw_message == NIM_MODIFY) &&
      (flags & NIF_ICON) != 0 &&
      hicon != nullptr) {
    extracted_icon_ok = encode_hicon_to_png(st.wic, hicon, extracted_png);
  }

  DWORD owner_pid = 0;
  if (owner_hwnd != nullptr) {
    GetWindowThreadProcessId(owner_hwnd, &owner_pid);
  }
  std::string resolved_exe = query_process_exe_path(owner_pid);
  if (resolved_exe.empty() && !fallback_exe_path.empty()) {
    resolved_exe = std::move(fallback_exe_path);
  }

  std::lock_guard<std::mutex> lk(st.mtx);
  auto it = find_entry_locked(st.entries, owner_hwnd, uid, has_guid, guid);

  if (dw_message == NIM_DELETE) {
    if (it != st.entries.end()) {
      const bool was_visible = (it->state & NIS_HIDDEN) == 0;
      st.entries.erase(it);
      if (was_visible) {
        schedule_notify_locked(st);
      }
    }
    return true;
  }

  if (dw_message == NIM_SETVERSION) {
    if (it != st.entries.end() && has_version_field) {
      it->version = version_val;
    }
    return true;
  }

  if (dw_message != NIM_ADD && dw_message != NIM_MODIFY) {
    return true;
  }

  bool created = false;
  if (it == st.entries.end()) {
    if (owner_hwnd == nullptr || !IsWindow(owner_hwnd)) {
      return true;
    }
    TrayIconEntry fresh;
    fresh.id = has_guid ? format_guid_id(guid) : format_hwnd_uid_id(owner_hwnd, uid);
    fresh.owner_hwnd = owner_hwnd;
    fresh.uid = uid;
    fresh.pid = owner_pid;
    fresh.has_guid = has_guid;
    fresh.guid = guid;
    fresh.order_seq = st.next_order_seq++;
    st.entries.push_back(std::move(fresh));
    it = std::prev(st.entries.end());
    created = true;
  }

  const bool old_hidden = (it->state & NIS_HIDDEN) != 0;
  const std::string old_tip = it->tooltip;
  const uint64_t old_hash = it->icon_hash;

  if (owner_hwnd != nullptr) {
    it->owner_hwnd = owner_hwnd;
    it->uid = uid;
  }
  if (owner_pid != 0) {
    it->pid = owner_pid;
  }
  if (!resolved_exe.empty() && it->exe_path.empty()) {
    it->exe_path = resolved_exe;
    it->app_name = stem_from_exe_path(it->exe_path);
  }
  if (has_guid && !it->has_guid) {
    it->has_guid = true;
    it->guid = guid;
    it->id = format_guid_id(guid);
  }
  if ((flags & NIF_MESSAGE) != 0) {
    it->callback_message = callback_msg;
  }
  if (has_tip) {
    it->tooltip = std::move(tip);
  }
  if (has_state) {
    it->state = (it->state & ~state_mask) | (state_val & state_mask);
  }

  if (extracted_icon_ok && !extracted_png.empty()) {
    it->icon_hash = fnv1a_hash(extracted_png.data(), extracted_png.size());
    it->icon_png = std::move(extracted_png);
  } else if (it->icon_png.empty() && !it->exe_path.empty()) {
    std::vector<uint8_t> exe_png;
    if (extract_exe_fallback_png(st.wic, it->exe_path, exe_png) && !exe_png.empty()) {
      it->icon_hash = fnv1a_hash(exe_png.data(), exe_png.size());
      it->icon_png = std::move(exe_png);
    }
  }

  const bool new_hidden = (it->state & NIS_HIDDEN) != 0;
  const bool changed = created ||
                       (old_hidden != new_hidden) ||
                       (old_tip != it->tooltip) ||
                       (old_hash != it->icon_hash);
  if (changed && (!new_hidden || old_hidden != new_hidden)) {
    schedule_notify_locked(st);
  }
  return true;
}

LRESULT handle_get_rect_copydata(const COPYDATASTRUCT* cds, WPARAM wparam, LPARAM lparam) {
  if (cds && cds->lpData && cds->cbData >= 40) {
    const auto* data = static_cast<const uint8_t*>(cds->lpData);
    if (read_u32_le(data + 0x00) == kTrayCopyDataSignature) {
      const uint32_t sub = read_u32_le(data + 0x04);
      const uint32_t raw_hwnd = read_u32_le(data + 0x10);
      HWND owner_hwnd = reinterpret_cast<HWND>(static_cast<uintptr_t>(raw_hwnd));
      const uint32_t uid = read_u32_le(data + 0x14);
      GUID guid{};
      std::memcpy(&guid, data + 0x18, sizeof(GUID));
      const bool has_guid = !is_null_guid(guid);

      RECT rc{0, 0, 0, 0};
      bool has_rect = false;
      {
        auto& st = tray_state();
        std::lock_guard<std::mutex> lk(st.mtx);
        auto it = find_entry_locked(st.entries, owner_hwnd, uid, has_guid, guid);
        if (it != st.entries.end() &&
            it->last_screen_rect.right > it->last_screen_rect.left &&
            it->last_screen_rect.bottom > it->last_screen_rect.top) {
          rc = it->last_screen_rect;
          has_rect = true;
        }
      }

      if (has_rect) {
        if (sub == 1) {
          return static_cast<LRESULT>(MAKELONG(
              static_cast<uint16_t>(static_cast<int16_t>(rc.left)),
              static_cast<uint16_t>(static_cast<int16_t>(rc.top))));
        }
        if (sub == 2) {
          return static_cast<LRESULT>(MAKELONG(
              static_cast<uint16_t>(rc.right - rc.left),
              static_cast<uint16_t>(rc.bottom - rc.top)));
        }
      }
    }
  }
  return forward_copydata_to_explorer(wparam, lparam, 200);
}

void schedule_resync_on_tray_thread(HWND hwnd, TrayMonitorState& st, UINT delay_ms) noexcept {
  st.pending_resync = true;
  if (hwnd && IsWindow(hwnd)) {
    SetTimer(hwnd, kResyncTimerId, delay_ms, nullptr);
  }
}

bool trigger_taskbar_created_broadcast(TrayMonitorState& st) noexcept {
  if (st.wm_taskbar_created == 0) return false;
  if (g_shadow_yield_depth.load(std::memory_order_acquire) > 0) {
    schedule_resync_on_tray_thread(st.tray_hwnd, st, 250);
    return false;
  }
  ensure_topmost_shadow(st.tray_hwnd);
  g_last_self_broadcast_explorer_hwnd.store(
      reinterpret_cast<uintptr_t>(gg::find_explorer_shell_tray_hwnd()),
      std::memory_order_release);
  const ULONGLONG now_ms = GetTickCount64();
  st.last_self_broadcast_ms = now_ms;
  g_last_self_broadcast_ms.store(now_ms, std::memory_order_release);
  st.pending_resync = false;
  SendNotifyMessageW(HWND_BROADCAST, st.wm_taskbar_created, 0, 0);
  return true;
}

LRESULT CALLBACK tray_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& st = tray_state();

  if (msg == WM_COPYDATA) {
    const auto* cds = reinterpret_cast<const COPYDATASTRUCT*>(lparam);
    if (cds) {
      if (cds->dwData == 1) {
        const bool parsed = handle_notify_icon_copydata(cds);
        const LRESULT fwd = forward_copydata_to_explorer(wparam, lparam, 200);
        return parsed ? 1 : fwd;
      }
      if (cds->dwData == 3) {
        return handle_get_rect_copydata(cds, wparam, lparam);
      }
    }
    return forward_copydata_to_explorer(wparam, lparam, 500);
  }

  if (msg == WM_TIMER) {
    if (wparam == kMaintTimerId) {
      if (ensure_topmost_shadow(hwnd)) {
        schedule_resync_on_tray_thread(hwnd, st, kZOrderRecoveryResyncDelayMs);
      }
      bool pruned_visible = false;
      {
        std::lock_guard<std::mutex> lk(st.mtx);
        for (auto it = st.entries.begin(); it != st.entries.end();) {
          if (!it->owner_hwnd || !IsWindow(it->owner_hwnd)) {
            if ((it->state & NIS_HIDDEN) == 0) {
              pruned_visible = true;
            }
            it = st.entries.erase(it);
          } else {
            ++it;
          }
        }
        if (pruned_visible) {
          schedule_notify_locked(st);
        }
      }
      return 0;
    }

    if (wparam == kNotifyTimerId) {
      KillTimer(hwnd, kNotifyTimerId);
      GgTrayChangedCallback cb = nullptr;
      void* ud = nullptr;
      uint64_t gen = 0;
      {
        std::lock_guard<std::mutex> lk(st.mtx);
        if (!st.dirty) return 0;
        st.dirty = false;
        st.generation += 1;
        gen = st.generation;
        cb = st.callback;
        ud = st.callback_user_data;
      }
      if (cb && !st.stopping.load(std::memory_order_acquire)) {
        cb(gen, ud);
      }
      return 0;
    }

    if (wparam == kResyncTimerId) {
      KillTimer(hwnd, kResyncTimerId);
      if (!st.pending_resync) return 0;
      if (g_shadow_yield_depth.load(std::memory_order_acquire) > 0) {
        SetTimer(hwnd, kResyncTimerId, 250, nullptr);
        return 0;
      }
      ensure_topmost_shadow(hwnd);
      const ULONGLONG now_ms = GetTickCount64();
      const ULONGLONG elapsed = now_ms - st.last_self_broadcast_ms;
      if (st.last_self_broadcast_ms != 0 && elapsed < kAutoResyncCooldownMs) {
        SetTimer(hwnd, kResyncTimerId, static_cast<UINT>(kAutoResyncCooldownMs - elapsed + 50), nullptr);
        return 0;
      }
      trigger_taskbar_created_broadcast(st);
      return 0;
    }

    if (wparam == kStartupResyncTimerId) {
      KillTimer(hwnd, kStartupResyncTimerId);
      if (st.startup_resync_stage == 0) {
        st.startup_resync_stage = 1;
        SetTimer(hwnd, kStartupResyncTimerId, kStartupResyncSecondMs, nullptr);
      } else {
        st.startup_resync_stage = 2;
      }
      trigger_taskbar_created_broadcast(st);
      return 0;
    }
  }

  if (msg == WM_GG_TRAY_POST_YIELD) {
    ensure_topmost_shadow(hwnd);
    schedule_resync_on_tray_thread(hwnd, st, kPostYieldResyncDelayMs);
    return 0;
  }

  if (msg == WM_GG_TRAY_REFRESH) {
    if (g_shadow_yield_depth.load(std::memory_order_acquire) > 0) {
      schedule_resync_on_tray_thread(hwnd, st, 200);
      return 0;
    }
    ensure_topmost_shadow(hwnd);
    const ULONGLONG now_ms = GetTickCount64();
    if (st.last_self_broadcast_ms == 0 || (now_ms - st.last_self_broadcast_ms) >= kRefreshCooldownMs) {
      trigger_taskbar_created_broadcast(st);
    } else {
      schedule_resync_on_tray_thread(
          hwnd,
          st,
          static_cast<UINT>(kRefreshCooldownMs - (now_ms - st.last_self_broadcast_ms) + 50));
    }
    return 0;
  }

  if (st.wm_taskbar_created != 0 && msg == st.wm_taskbar_created) {
    if (!gg::is_self_taskbar_created_broadcast()) {
      ensure_topmost_shadow(hwnd);
      schedule_resync_on_tray_thread(hwnd, st, 500);
    }
    return 0;
  }

  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

void post_tray_mouse_sequence(
    HWND owner_hwnd,
    uint32_t callback_message,
    uint32_t version,
    uint32_t uid,
    uint32_t action,
    int32_t screen_x,
    int32_t screen_y) noexcept {
  if (version >= NOTIFYICON_VERSION_4) {
    const WPARAM wp = MAKEWPARAM(
        static_cast<uint16_t>(static_cast<int16_t>(screen_x)),
        static_cast<uint16_t>(static_cast<int16_t>(screen_y)));
    auto lp = [uid](WORD ev) noexcept -> LPARAM {
      return MAKELPARAM(ev, static_cast<uint16_t>(uid & 0xFFFFu));
    };
    switch (action) {
      case 0:
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_LBUTTONDOWN));
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_LBUTTONUP));
        PostMessageW(owner_hwnd, callback_message, wp, lp(NIN_SELECT));
        break;
      case 1:
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_LBUTTONDBLCLK));
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_LBUTTONUP));
        break;
      case 2:
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_RBUTTONDOWN));
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_RBUTTONUP));
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_CONTEXTMENU));
        break;
      case 3:
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_MBUTTONDOWN));
        PostMessageW(owner_hwnd, callback_message, wp, lp(WM_MBUTTONUP));
        break;
      default:
        break;
    }
    return;
  }

  const WPARAM wp = static_cast<WPARAM>(uid);
  switch (action) {
    case 0:
      PostMessageW(owner_hwnd, callback_message, wp, WM_LBUTTONDOWN);
      PostMessageW(owner_hwnd, callback_message, wp, WM_LBUTTONUP);
      if (version == NOTIFYICON_VERSION) {
        PostMessageW(owner_hwnd, callback_message, wp, NIN_SELECT);
      }
      break;
    case 1:
      PostMessageW(owner_hwnd, callback_message, wp, WM_LBUTTONDBLCLK);
      PostMessageW(owner_hwnd, callback_message, wp, WM_LBUTTONUP);
      break;
    case 2:
      PostMessageW(owner_hwnd, callback_message, wp, WM_RBUTTONDOWN);
      PostMessageW(owner_hwnd, callback_message, wp, WM_RBUTTONUP);
      if (version == NOTIFYICON_VERSION) {
        PostMessageW(owner_hwnd, callback_message, wp, WM_CONTEXTMENU);
      }
      break;
    case 3:
      PostMessageW(owner_hwnd, callback_message, wp, WM_MBUTTONDOWN);
      PostMessageW(owner_hwnd, callback_message, wp, WM_MBUTTONUP);
      break;
    default:
      break;
  }
}

}  // namespace

namespace gg {

ScopedYieldShadowTray::ScopedYieldShadowTray() noexcept {
  try {
    g_shadow_yield_mtx.lock();
    locked_ = true;
    HWND tray_hwnd = nullptr;
    {
      auto& st = tray_state();
      std::lock_guard<std::mutex> lk(st.mtx);
      tray_hwnd = st.tray_hwnd;
    }
    if (tray_hwnd && IsWindow(tray_hwnd)) {
      const int prev = g_shadow_yield_depth.fetch_add(1, std::memory_order_acq_rel);
      yielded_hwnd_ = tray_hwnd;
      if (prev == 0) {
        SetWindowPos(tray_hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        SetWindowPos(tray_hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      }
    }
  } catch (...) {
  }
}

ScopedYieldShadowTray::~ScopedYieldShadowTray() noexcept {
  try {
    if (yielded_hwnd_) {
      if (g_shadow_yield_depth.fetch_sub(1, std::memory_order_acq_rel) == 1 && IsWindow(yielded_hwnd_)) {
        SetWindowPos(yielded_hwnd_, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        PostMessageW(yielded_hwnd_, WM_GG_TRAY_POST_YIELD, 0, 0);
      }
    }
  } catch (...) {
  }
  if (locked_) {
    g_shadow_yield_mtx.unlock();
  }
}

void shutdown_tray_monitor() noexcept {
  gg_stop_tray_monitor();
}

bool is_self_taskbar_created_broadcast() noexcept {
  const uint64_t last_ms = g_last_self_broadcast_ms.load(std::memory_order_acquire);
  if (last_ms == 0) return false;
  const uint64_t now_ms = GetTickCount64();
  if (now_ms < last_ms || (now_ms - last_ms) >= kSelfBroadcastWindowMs) {
    return false;
  }
  const HWND cur_explorer = gg::find_explorer_shell_tray_hwnd();
  const HWND recorded_explorer =
      reinterpret_cast<HWND>(g_last_self_broadcast_explorer_hwnd.load(std::memory_order_acquire));
  return cur_explorer == recorded_explorer;
}

}  // namespace gg

extern "C" {

GgResult gg_start_tray_monitor(GgTrayChangedCallback cb, void* user_data) {
  try {
    auto& st = tray_state();
    std::unique_lock<std::mutex> lk(st.mtx);
    st.callback = cb;
    st.callback_user_data = user_data;
    if (st.started && st.tray_hwnd && IsWindow(st.tray_hwnd)) {
      HWND hwnd = st.tray_hwnd;
      lk.unlock();
      PostMessageW(hwnd, WM_GG_TRAY_REFRESH, 0, 0);
      return gg::ok_result();
    }

    if (st.thread.joinable()) {
      auto old_thread = std::move(st.thread);
      lk.unlock();
      old_thread.join();
      lk.lock();
    }

    st.stopping.store(false, std::memory_order_release);
    st.started = false;
    st.thread_exited = false;

    st.thread = std::thread([&st] {
      gg::ScopedComInit com(COINIT_APARTMENTTHREADED);
      ComPtr<IWICImagingFactory> wic_factory;
      (void)CoCreateInstance(
          CLSID_WICImagingFactory,
          nullptr,
          CLSCTX_INPROC_SERVER,
          IID_PPV_ARGS(&wic_factory));
      st.wic = wic_factory.Get();

      HINSTANCE hinst = GetModuleHandleW(nullptr);
      WNDCLASSEXW wc_tray{};
      wc_tray.cbSize = sizeof(wc_tray);
      wc_tray.lpfnWndProc = tray_wnd_proc;
      wc_tray.hInstance = hinst;
      wc_tray.lpszClassName = L"Shell_TrayWnd";
      RegisterClassExW(&wc_tray);

      WNDCLASSEXW wc_notify{};
      wc_notify.cbSize = sizeof(wc_notify);
      wc_notify.lpfnWndProc = DefWindowProcW;
      wc_notify.hInstance = hinst;
      wc_notify.lpszClassName = L"TrayNotifyWnd";
      RegisterClassExW(&wc_notify);

      const UINT created_msg = RegisterWindowMessageW(L"TaskbarCreated");
      HWND tray = CreateWindowExW(
          WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
          L"Shell_TrayWnd",
          L"",
          WS_POPUP,
          0,
          0,
          0,
          0,
          nullptr,
          nullptr,
          hinst,
          nullptr);

      HWND notify = nullptr;
      if (tray) {
        notify = CreateWindowExW(
            0,
            L"TrayNotifyWnd",
            L"",
            WS_CHILD,
            0,
            0,
            0,
            0,
            tray,
            nullptr,
            hinst,
            nullptr);
        ChangeWindowMessageFilterEx(tray, WM_COPYDATA, MSGFLT_ALLOW, nullptr);
        if (created_msg != 0) {
          ChangeWindowMessageFilterEx(tray, created_msg, MSGFLT_ALLOW, nullptr);
        }
        SetWindowPos(
            tray,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        SetTimer(tray, kMaintTimerId, kMaintTimerMs, nullptr);
      }

      {
        std::lock_guard<std::mutex> g(st.mtx);
        st.wm_taskbar_created = created_msg;
        st.tray_hwnd = tray;
        st.notify_hwnd = notify;
        st.thread_id = GetCurrentThreadId();
        st.started = (tray != nullptr);
        st.thread_exited = (tray == nullptr);
      }
      st.cv.notify_all();

      if (tray) {
        st.pending_resync = false;
        st.startup_resync_stage = 0;
        trigger_taskbar_created_broadcast(st);
        SetTimer(tray, kStartupResyncTimerId, kStartupResyncFirstMs, nullptr);
        MSG msg{};
        while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
          TranslateMessage(&msg);
          DispatchMessageW(&msg);
        }
        KillTimer(tray, kMaintTimerId);
        KillTimer(tray, kNotifyTimerId);
        KillTimer(tray, kResyncTimerId);
        KillTimer(tray, kStartupResyncTimerId);
        if (notify && IsWindow(notify)) {
          DestroyWindow(notify);
        }
        DestroyWindow(tray);
      }

      st.wic = nullptr;
      wic_factory.Reset();
      {
        std::lock_guard<std::mutex> g(st.mtx);
        st.tray_hwnd = nullptr;
        st.notify_hwnd = nullptr;
        st.thread_id = 0;
        st.started = false;
        st.thread_exited = true;
      }
      st.cv.notify_all();
    });

    st.cv.wait(lk, [&] { return st.started || st.thread_exited; });
    if (!st.started) {
      return gg::win32_err(GetLastError(), "failed to create shadow Shell_TrayWnd");
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_start_tray_monitor");
  }
}

void gg_stop_tray_monitor(void) {
  auto& st = tray_state();
  std::thread joiner;
  DWORD tid = 0;
  {
    std::lock_guard<std::mutex> lk(st.mtx);
    st.stopping.store(true, std::memory_order_release);
    st.callback = nullptr;
    st.callback_user_data = nullptr;
    tid = st.thread_id;
    if (st.thread.joinable()) {
      joiner = std::move(st.thread);
    }
    st.entries.clear();
    st.dirty = false;
  }
  if (tid != 0) {
    PostThreadMessageW(tid, WM_QUIT, 0, 0);
  }
  if (joiner.joinable()) {
    joiner.join();
  }
  g_last_self_broadcast_ms.store(0, std::memory_order_release);
  g_last_self_broadcast_explorer_hwnd.store(0, std::memory_order_release);
  {
    std::lock_guard<std::mutex> lk(st.mtx);
    st.last_self_broadcast_ms = 0;
    st.pending_resync = false;
    st.startup_resync_stage = 0;
  }
}

GgResult gg_enumerate_tray_icons(GgTrayIconInfo** out_icons, uint32_t* out_count) {
  if (!out_icons || !out_count) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null out parameter");
  }
  *out_icons = nullptr;
  *out_count = 0;

  try {
    auto& st = tray_state();
    std::vector<TrayIconEntry> snapshot;
    {
      std::lock_guard<std::mutex> lk(st.mtx);
      for (auto it = st.entries.begin(); it != st.entries.end();) {
        if (!it->owner_hwnd || !IsWindow(it->owner_hwnd)) {
          it = st.entries.erase(it);
        } else {
          if ((it->state & NIS_HIDDEN) == 0) {
            snapshot.push_back(*it);
          }
          ++it;
        }
      }
    }

    if (snapshot.empty()) {
      return gg::ok_result();
    }

    std::sort(snapshot.begin(), snapshot.end(), [](const TrayIconEntry& a, const TrayIconEntry& b) {
      return a.order_seq < b.order_seq;
    });

    auto* arr = static_cast<GgTrayIconInfo*>(std::calloc(snapshot.size(), sizeof(GgTrayIconInfo)));
    if (!arr) {
      return gg::err_result(ERROR_OUTOFMEMORY, "out of memory allocating tray icon array");
    }

    for (size_t i = 0; i < snapshot.size(); ++i) {
      const auto& src = snapshot[i];
      auto& dst = arr[i];
      gg::copy_cstr(dst.id, sizeof(dst.id), src.id);
      dst.owner_hwnd = reinterpret_cast<intptr_t>(src.owner_hwnd);
      dst.uid = src.uid;
      dst.pid = src.pid;
      dst.callback_message = src.callback_message;
      dst.version = src.version;
      gg::copy_cstr(dst.tooltip, sizeof(dst.tooltip), src.tooltip);
      gg::copy_cstr(dst.app_name, sizeof(dst.app_name), src.app_name);
      gg::copy_cstr(dst.exe_path, sizeof(dst.exe_path), src.exe_path);
      if (!src.icon_png.empty()) {
        auto* png_copy = static_cast<uint8_t*>(std::malloc(src.icon_png.size()));
        if (png_copy) {
          std::memcpy(png_copy, src.icon_png.data(), src.icon_png.size());
          dst.icon_png = png_copy;
          dst.icon_png_len = static_cast<uint32_t>(src.icon_png.size());
        }
      }
    }

    *out_icons = arr;
    *out_count = static_cast<uint32_t>(snapshot.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_tray_icons");
  }
}

void gg_free_tray_icons(GgTrayIconInfo* icons, uint32_t count) {
  if (!icons) return;
  for (uint32_t i = 0; i < count; ++i) {
    if (icons[i].icon_png) {
      std::free(icons[i].icon_png);
      icons[i].icon_png = nullptr;
    }
  }
  std::free(icons);
}

GgResult gg_tray_icon_interact(
    const char* id_utf8,
    uint32_t action,
    int32_t screen_x,
    int32_t screen_y,
    int32_t rect_left,
    int32_t rect_top,
    int32_t rect_right,
    int32_t rect_bottom) {
  if (!id_utf8 || id_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "tray icon id is empty");
  }
  if (action > 3) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "invalid tray icon action");
  }

  HWND owner_hwnd = nullptr;
  uint32_t uid = 0;
  uint32_t pid = 0;
  uint32_t callback_message = 0;
  uint32_t version = 0;

  auto& st = tray_state();
  {
    std::lock_guard<std::mutex> lk(st.mtx);
    auto it = std::find_if(st.entries.begin(), st.entries.end(), [id_utf8](const TrayIconEntry& e) {
      return e.id == id_utf8;
    });
    if (it == st.entries.end()) {
      return gg::err_result(ERROR_NOT_FOUND, "tray icon not found");
    }
    if (rect_right > rect_left && rect_bottom > rect_top) {
      it->last_screen_rect = RECT{rect_left, rect_top, rect_right, rect_bottom};
    }
    owner_hwnd = it->owner_hwnd;
    uid = it->uid;
    pid = it->pid;
    callback_message = it->callback_message;
    version = it->version;

    if (!owner_hwnd || !IsWindow(owner_hwnd)) {
      const bool was_visible = (it->state & NIS_HIDDEN) == 0;
      st.entries.erase(it);
      if (was_visible) {
        schedule_notify_locked(st);
      }
      return gg::ok_result();
    }
  }

  if (pid != 0) {
    AllowSetForegroundWindow(pid);
  }
  SetForegroundWindow(owner_hwnd);

  if (callback_message == 0) {
    if (action == 0 || action == 1) {
      return gg_activate_window(reinterpret_cast<intptr_t>(owner_hwnd));
    }
    return gg::ok_result();
  }

  post_tray_mouse_sequence(
      owner_hwnd,
      callback_message,
      version,
      uid,
      action,
      screen_x,
      screen_y);
  return gg::ok_result();
}

GgResult gg_tray_refresh_icons(void) {
  auto& st = tray_state();
  HWND hwnd = nullptr;
  {
    std::lock_guard<std::mutex> lk(st.mtx);
    hwnd = st.tray_hwnd;
  }
  if (!hwnd || !IsWindow(hwnd)) {
    return gg::err_result(ERROR_NOT_READY, "tray monitor is not running");
  }
  PostMessageW(hwnd, WM_GG_TRAY_REFRESH, 0, 0);
  return gg::ok_result();
}

}  // extern "C"
