#include "common.hpp"

#include <appmodel.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <propsys.h>
#include <propkey.h>
#include <propvarutil.h>
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdlib>
#include <cwctype>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

bool ends_with_ci(std::wstring_view haystack, std::wstring_view suffix) {
  if (haystack.size() < suffix.size()) return false;
  const std::wstring_view tail = haystack.substr(haystack.size() - suffix.size());
  return _wcsnicmp(tail.data(), suffix.data(), suffix.size()) == 0;
}

std::wstring to_lower_w(std::wstring_view in) {
  std::wstring out(in);
  for (wchar_t& ch : out) {
    ch = static_cast<wchar_t>(std::towlower(ch));
  }
  return out;
}

bool ends_with_ci_sv(std::wstring_view haystack, std::wstring_view suffix) noexcept {
  if (haystack.size() < suffix.size()) return false;
  const std::wstring_view tail = haystack.substr(haystack.size() - suffix.size());
  return _wcsnicmp(tail.data(), suffix.data(), suffix.size()) == 0;
}

bool contains_ci_sv(std::wstring_view haystack, std::wstring_view needle) {
  if (needle.empty()) return true;
  if (haystack.size() < needle.size()) return false;
  const std::wstring h_lower = to_lower_w(haystack);
  const std::wstring n_lower = to_lower_w(needle);
  return h_lower.find(n_lower) != std::wstring::npos;
}

std::wstring extract_exe_from_relaunch_command(std::wstring_view cmd) {
  while (!cmd.empty() && std::iswspace(cmd.front())) {
    cmd.remove_prefix(1);
  }
  if (cmd.empty()) return {};

  std::wstring raw_token;
  if (cmd.front() == L'"') {
    cmd.remove_prefix(1);
    const size_t end_quote = cmd.find(L'"');
    if (end_quote == std::wstring_view::npos) return {};
    raw_token.assign(cmd.substr(0, end_quote));
  } else {
    const std::wstring cmd_lower = to_lower_w(cmd);
    size_t exe_pos = std::wstring::npos;
    size_t search_from = 0;
    while ((search_from = cmd_lower.find(L".exe", search_from)) != std::wstring::npos) {
      const size_t after = search_from + 4;
      if (after == cmd_lower.size() || std::iswspace(cmd_lower[after])) {
        exe_pos = after;
        break;
      }
      search_from = after;
    }
    if (exe_pos != std::wstring::npos) {
      raw_token.assign(cmd.substr(0, exe_pos));
    } else {
      size_t ws = 0;
      while (ws < cmd.size() && !std::iswspace(cmd[ws])) {
        ++ws;
      }
      raw_token.assign(cmd.substr(0, ws));
    }
  }

  if (raw_token.empty()) return {};

  if (raw_token.find(L'%') != std::wstring::npos) {
    WCHAR expanded[MAX_PATH * 4]{};
    const DWORD n = ExpandEnvironmentStringsW(
        raw_token.c_str(), expanded, static_cast<DWORD>(std::size(expanded)));
    if (n > 0 && n < std::size(expanded)) {
      raw_token.assign(expanded);
    }
  }

  if (!ends_with_ci_sv(raw_token, L".exe")) return {};

  std::error_code ec;
  const std::filesystem::path candidate(raw_token);
  if (!std::filesystem::is_regular_file(candidate, ec)) return {};
  return candidate.wstring();
}

std::wstring query_process_exe_path(DWORD pid) {
  gg::UniqueHandle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
  if (!proc.valid()) return {};
  WCHAR buf[MAX_PATH * 2]{};
  DWORD size = static_cast<DWORD>(std::size(buf));
  if (!QueryFullProcessImageNameW(proc.h, 0, buf, &size)) return {};
  return std::wstring(buf, size);
}

std::wstring query_process_aumid(DWORD pid) {
  gg::UniqueHandle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
  if (!proc.valid()) return {};
  UINT32 len = 0;
  LONG rc = GetApplicationUserModelId(proc.h, &len, nullptr);
  if (rc != ERROR_INSUFFICIENT_BUFFER || len == 0) return {};
  std::wstring buf(len, L'\0');
  rc = GetApplicationUserModelId(proc.h, &len, buf.data());
  if (rc != ERROR_SUCCESS) return {};
  if (!buf.empty() && buf.back() == L'\0') buf.pop_back();
  return buf;
}

void query_window_app_user_model_props(
    HWND hwnd,
    std::wstring& out_aumid,
    std::wstring& out_relaunch_cmd) {
  out_aumid.clear();
  out_relaunch_cmd.clear();

  ComPtr<IPropertyStore> store;
  if (FAILED(SHGetPropertyStoreForWindow(hwnd, IID_PPV_ARGS(&store))) || !store) {
    return;
  }

  auto read_str = [&](REFPROPERTYKEY key, std::wstring& dst) {
    PROPVARIANT pv;
    PropVariantInit(&pv);
    if (SUCCEEDED(store->GetValue(key, &pv))) {
      if (pv.vt == VT_LPWSTR && pv.pwszVal) {
        dst = pv.pwszVal;
      } else {
        WCHAR tmp[1024]{};
        if (SUCCEEDED(PropVariantToString(pv, tmp, static_cast<UINT>(std::size(tmp))))) {
          dst = tmp;
        }
      }
      PropVariantClear(&pv);
    }
  };

  read_str(PKEY_AppUserModel_ID, out_aumid);
  read_str(PKEY_AppUserModel_RelaunchCommand, out_relaunch_cmd);
}

struct ChildUwpSearch {
  DWORD host_pid = 0;
  DWORD real_pid = 0;
};

BOOL CALLBACK find_real_uwp_child_proc(HWND child, LPARAM lparam) {
  auto* ctx = reinterpret_cast<ChildUwpSearch*>(lparam);
  DWORD pid = 0;
  GetWindowThreadProcessId(child, &pid);
  if (pid != 0 && pid != ctx->host_pid) {
    ctx->real_pid = pid;
    return FALSE;
  }
  return TRUE;
}

bool is_window_cloaked(HWND hwnd) {
  DWORD cloaked = 0;
  if (SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &cloaked, sizeof(cloaked)))) {
    return cloaked != 0;
  }
  return false;
}

bool is_taskbar_eligible(HWND hwnd) {
  if (!IsWindowVisible(hwnd)) return false;
  if (is_window_cloaked(hwnd)) return false;

  const LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
  if (ex & WS_EX_TOOLWINDOW) return false;
  if (ex & WS_EX_NOACTIVATE) return false;
  if (ex & WS_EX_LAYERED) {
    BYTE alpha = 255;
    DWORD flags = 0;
    if (GetLayeredWindowAttributes(hwnd, nullptr, &alpha, &flags) && (flags & LWA_ALPHA) && alpha == 0) {
      return false;
    }
  }

  HWND owner = GetWindow(hwnd, GW_OWNER);
  if (owner != nullptr && !(ex & WS_EX_APPWINDOW)) return false;

  WCHAR cls[128]{};
  if (GetClassNameW(hwnd, cls, 128) > 0) {
    if (_wcsicmp(cls, L"Progman") == 0 ||
        _wcsicmp(cls, L"WorkerW") == 0 ||
        _wcsicmp(cls, L"Shell_TrayWnd") == 0 ||
        _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0 ||
        _wcsicmp(cls, L"Windows.UI.Core.CoreWindow") == 0 ||
        _wcsicmp(cls, L"Shell_InputSwitchTopLevelWindow") == 0 ||
        _wcsicmp(cls, L"TaskListThumbnailWnd") == 0 ||
        _wcsicmp(cls, L"ForegroundStaging") == 0 ||
        _wcsicmp(cls, L"ApplicationManager_DesktopShellWindow") == 0 ||
        _wcsicmp(cls, L"XamlExplorerHostIslandWindow") == 0) {
      return false;
    }
  }

  RECT rc{};
  if (!GetWindowRect(hwnd, &rc) || (rc.right - rc.left) <= 0 || (rc.bottom - rc.top) <= 0) {
    return false;
  }
  if (!IsIconic(hwnd) && (rc.right - rc.left) <= 2 && (rc.bottom - rc.top) <= 2) {
    return false;
  }

  // Skip windows with zero title unless they are real hosted frames.
  if (GetWindowTextLengthW(hwnd) == 0 && _wcsicmp(cls, L"ApplicationFrameWindow") != 0) {
    return false;
  }
  return true;
}

#ifndef HSHELL_LANGUAGE
#define HSHELL_LANGUAGE 0x0008
#endif

constexpr UINT_PTR kInputLangPollTimerId = 0x474C;

struct TrackerRuntime {
  std::mutex mtx;
  std::condition_variable cv;
  std::thread thread;
  DWORD thread_id = 0;
  HWND shell_hwnd = nullptr;
  UINT wm_shellhook = 0;
  std::vector<HWINEVENTHOOK> winevent_hooks;
  std::atomic<bool> running{false};
  GgWindowEventCallback callback = nullptr;
  void* user_data = nullptr;
  HKL last_hkl = nullptr;

  std::mutex flash_mtx;
  std::unordered_map<HWND, ULONGLONG> flashing_hwnds;

  ~TrackerRuntime() { gg_stop_window_tracker(); }
};

TrackerRuntime& trk() {
  static TrackerRuntime instance;
  return instance;
}

void emit_tracker_event(uint32_t kind, HWND hwnd) {
  auto& t = trk();
  if (t.callback && hwnd) {
    t.callback(kind, reinterpret_cast<intptr_t>(hwnd), t.user_data);
  }
}

void poll_and_emit_input_lang_change(bool force_emit) noexcept {
  auto& t = trk();
  if (!t.callback) return;
  HWND fg = nullptr;
  HKL cur = gg::resolve_foreground_keyboard_layout(&fg);
  if (cur != nullptr && (force_emit || cur != t.last_hkl)) {
    t.last_hkl = cur;
    t.callback(13, reinterpret_cast<intptr_t>(fg), t.user_data);
  }
}

constexpr ULONGLONG kFlashAttentionTtlMs = 4500;

void clear_flashes_for_foreground_locked(
    std::unordered_map<HWND, ULONGLONG>& map,
    HWND fg_hwnd,
    DWORD fg_pid) noexcept {
  for (auto it = map.begin(); it != map.end();) {
    const HWND candidate = it->first;
    bool erase = (candidate == fg_hwnd) || !IsWindow(candidate);
    if (!erase && fg_pid != 0) {
      DWORD entry_pid = 0;
      GetWindowThreadProcessId(candidate, &entry_pid);
      if (entry_pid == fg_pid) {
        erase = true;
      }
    }
    if (erase) {
      it = map.erase(it);
    } else {
      ++it;
    }
  }
}

bool is_internal_helper_window(HWND hwnd) noexcept {
  WCHAR cls[96]{};
  const int len = GetClassNameW(hwnd, cls, static_cast<int>(std::size(cls)));
  if (len <= 0) return false;
  return _wcsicmp(cls, L"GGShellBackdropBlurMsgWnd") == 0 ||
         _wcsicmp(cls, L"GGShellBackdropBlurWnd") == 0 ||
         _wcsicmp(cls, L"GGShellAppBarHost") == 0 ||
         _wcsicmp(cls, L"GGShellAppBarMsg") == 0 ||
         _wcsicmp(cls, L"GGShellShadowTrayWnd") == 0 ||
         _wcsicmp(cls, L"GGShellWindowTrackerMsg") == 0 ||
         _wcsicmp(cls, L"GGShellMenuHookMsg") == 0 ||
         _wcsicmp(cls, L"GGShellMagHost") == 0 ||
         _wcsicmp(cls, L"Magnifier") == 0;
}

void CALLBACK win_event_proc(
    HWINEVENTHOOK,
    DWORD event,
    HWND hwnd,
    LONG idObject,
    LONG idChild,
    DWORD,
    DWORD) {
  if (idObject != OBJID_WINDOW || idChild != CHILDID_SELF || !hwnd) return;
  if (event != EVENT_OBJECT_DESTROY && event != EVENT_SYSTEM_FOREGROUND) {
    if ((GetWindowLongW(hwnd, GWL_STYLE) & WS_CHILD) != 0) return;
    if (GetAncestor(hwnd, GA_ROOT) != hwnd) return;
  } else if (event == EVENT_OBJECT_DESTROY) {
    if ((GetWindowLongW(hwnd, GWL_STYLE) & WS_CHILD) != 0) return;
  }
  if (is_internal_helper_window(hwnd)) return;

  uint32_t kind = 0;
  switch (event) {
    case EVENT_SYSTEM_FOREGROUND:
      kind = 1;
      break;
    case EVENT_OBJECT_CREATE:
      kind = 2;
      break;
    case EVENT_OBJECT_DESTROY:
      kind = 3;
      break;
    case EVENT_OBJECT_SHOW:
      kind = 4;
      gg::clamp_window_below_top_appbar(hwnd);
      break;
    case EVENT_OBJECT_HIDE:
      kind = 5;
      break;
    case EVENT_OBJECT_NAMECHANGE: {
      if (!IsWindowVisible(hwnd)) return;
      if ((GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) != 0) return;
      static std::atomic<ULONGLONG> last_name_emit_ms{0};
      const ULONGLONG now = GetTickCount64();
      ULONGLONG prev = last_name_emit_ms.load(std::memory_order_relaxed);
      if (now - prev < 100) return;
      if (!last_name_emit_ms.compare_exchange_strong(prev, now, std::memory_order_acq_rel)) {
        return;
      }
      kind = 6;
      break;
    }
    case EVENT_SYSTEM_MINIMIZESTART:
      kind = 7;
      break;
    case EVENT_SYSTEM_MINIMIZEEND:
      kind = 8;
      gg::clamp_window_below_top_appbar(hwnd);
      break;
    case EVENT_OBJECT_CLOAKED:
      kind = 9;
      break;
    case EVENT_OBJECT_UNCLOAKED:
      kind = 10;
      break;
    case EVENT_SYSTEM_MOVESIZEEND:
      kind = 12;
      gg::clamp_window_below_top_appbar(hwnd);
      break;
    case EVENT_OBJECT_LOCATIONCHANGE: {
      if (GetAncestor(hwnd, GA_ROOT) != hwnd || !IsWindowVisible(hwnd)) return;
      if (IsZoomed(hwnd) && (GetAsyncKeyState(VK_LBUTTON) & 0x8000) == 0) {
        gg::clamp_window_below_top_appbar(hwnd);
      }
      gg::notify_backdrop_scene_activity();
      static std::atomic<ULONGLONG> last_loc_emit_ms{0};
      const ULONGLONG now = GetTickCount64();
      ULONGLONG prev = last_loc_emit_ms.load(std::memory_order_relaxed);
      if (now - prev < 120) return;
      if (!last_loc_emit_ms.compare_exchange_strong(prev, now, std::memory_order_acq_rel)) {
        return;
      }
      kind = 12;
      break;
    }
    default:
      return;
  }
  if (event == EVENT_SYSTEM_FOREGROUND) {
    gg::clamp_window_below_top_appbar(hwnd);
    DWORD fg_pid = 0;
    GetWindowThreadProcessId(hwnd, &fg_pid);
    std::lock_guard<std::mutex> lk(trk().flash_mtx);
    clear_flashes_for_foreground_locked(trk().flashing_hwnds, hwnd, fg_pid);
  } else if (event == EVENT_OBJECT_DESTROY) {
    std::lock_guard<std::mutex> lk(trk().flash_mtx);
    trk().flashing_hwnds.erase(hwnd);
  }
  gg::notify_backdrop_scene_activity();
  emit_tracker_event(kind, hwnd);
}

LRESULT CALLBACK shell_hook_wnd_proc(HWND hwnd, UINT msg, WPARAM wparam, LPARAM lparam) {
  auto& t = trk();
  if (msg == WM_TIMER && wparam == kInputLangPollTimerId) {
    poll_and_emit_input_lang_change(false);
    return 0;
  }
  if (msg == WM_INPUTLANGCHANGE) {
    poll_and_emit_input_lang_change(true);
    return 0;
  }
  if (t.wm_shellhook != 0 && msg == t.wm_shellhook) {
    HWND target = reinterpret_cast<HWND>(lparam);
    if (wparam == HSHELL_FLASH) {
      if (!target || !IsWindow(target)) return 0;
      HWND fg = GetForegroundWindow();
      HWND fg_root = fg ? GetAncestor(fg, GA_ROOTOWNER) : nullptr;
      HWND target_root = GetAncestor(target, GA_ROOTOWNER);
      if (fg == target ||
          (fg_root && fg_root == target) ||
          (target_root && (target_root == fg || target_root == fg_root))) {
        return 0;
      }
      {
        std::lock_guard<std::mutex> lk(t.flash_mtx);
        t.flashing_hwnds[target] = GetTickCount64();
      }
      emit_tracker_event(11, target);
    } else if (wparam == HSHELL_REDRAW) {
      bool erased = false;
      {
        std::lock_guard<std::mutex> lk(t.flash_mtx);
        erased = t.flashing_hwnds.erase(target) > 0;
      }
      if (erased) {
        emit_tracker_event(11, target);
      }
    } else if (wparam == HSHELL_LANGUAGE) {
      poll_and_emit_input_lang_change(true);
    }
    return 0;
  }
  return DefWindowProcW(hwnd, msg, wparam, lparam);
}

uint64_t fnv1a_64(std::string_view s) {
  uint64_t h = 14695981039346656037ULL;
  for (unsigned char c : s) {
    h ^= c;
    h *= 1099511628211ULL;
  }
  return h;
}

HRESULT save_hbitmap_as_png(
    IWICImagingFactory* wic,
    HBITMAP hbmp,
    const std::filesystem::path& dst,
    uint8_t* out_is_full_bleed) {
  BITMAP bmp{};
  if (GetObjectW(hbmp, sizeof(bmp), &bmp) == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0) {
    return E_FAIL;
  }
  const int w = bmp.bmWidth;
  const int h = bmp.bmHeight;

  BITMAPINFO bi{};
  bi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bi.bmiHeader.biWidth = w;
  bi.bmiHeader.biHeight = -h;  // top-down
  bi.bmiHeader.biPlanes = 1;
  bi.bmiHeader.biBitCount = 32;
  bi.bmiHeader.biCompression = BI_RGB;

  std::vector<uint8_t> pixels(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
  HDC screen_dc = GetDC(nullptr);
  const int scanlines = GetDIBits(screen_dc, hbmp, 0, static_cast<UINT>(h), pixels.data(), &bi, DIB_RGB_COLORS);
  ReleaseDC(nullptr, screen_dc);
  if (scanlines == 0) return E_FAIL;

  // Guard against legacy opaque icons where all alpha bytes are zero.
  bool any_alpha = false;
  for (size_t i = 3; i < pixels.size(); i += 4) {
    if (pixels[i] != 0) {
      any_alpha = true;
      break;
    }
  }
  if (!any_alpha) {
    for (size_t i = 3; i < pixels.size(); i += 4) {
      pixels[i] = 255;
    }
  }

  const uint8_t full_bleed = gg_classify_icon_bgra_full_bleed(pixels.data(), w, h);
  if (out_is_full_bleed) {
    *out_is_full_bleed = full_bleed;
  }

  std::error_code ec;
  if (dst.has_parent_path()) {
    std::filesystem::create_directories(dst.parent_path(), ec);
  }
  auto tmp = dst;
  tmp += L".tmp";

  ComPtr<IWICStream> stream;
  HRESULT hr = wic->CreateStream(&stream);
  if (FAILED(hr)) return hr;
  hr = stream->InitializeFromFilename(tmp.c_str(), GENERIC_WRITE);
  if (FAILED(hr)) return hr;

  ComPtr<IWICBitmapEncoder> enc;
  hr = wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &enc);
  if (SUCCEEDED(hr)) hr = enc->Initialize(stream.Get(), WICBitmapEncoderNoCache);

  ComPtr<IWICBitmapFrameEncode> frame;
  if (SUCCEEDED(hr)) hr = enc->CreateNewFrame(&frame, nullptr);
  if (SUCCEEDED(hr)) hr = frame->Initialize(nullptr);
  if (SUCCEEDED(hr)) hr = frame->SetSize(static_cast<UINT>(w), static_cast<UINT>(h));

  WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
  if (SUCCEEDED(hr)) hr = frame->SetPixelFormat(&fmt);
  if (SUCCEEDED(hr)) {
    hr = frame->WritePixels(
        static_cast<UINT>(h), static_cast<UINT>(w * 4), static_cast<UINT>(pixels.size()), pixels.data());
  }
  if (SUCCEEDED(hr)) hr = frame->Commit();
  if (SUCCEEDED(hr)) hr = enc->Commit();
  frame.Reset();
  enc.Reset();
  stream.Reset();
  if (FAILED(hr)) {
    std::filesystem::remove(tmp, ec);
    return hr;
  }

  std::filesystem::rename(tmp, dst, ec);
  if (ec) {
    std::filesystem::remove(tmp, ec);
    return HRESULT_FROM_WIN32(static_cast<DWORD>(ec.value()));
  }
  // Write 1-byte full-bleed classification sidecar for fast O(1) cache hits.
  auto meta_path = dst;
  meta_path += L".bleed";
  HANDLE mf = CreateFileW(
      meta_path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (mf != INVALID_HANDLE_VALUE) {
    const char flag = full_bleed ? '1' : '0';
    DWORD written = 0;
    WriteFile(mf, &flag, 1, &written, nullptr);
    CloseHandle(mf);
  }
  return S_OK;
}

bool is_buried_under_normal_window(HWND hwnd) noexcept {
  if (!hwnd || !IsWindow(hwnd)) return false;
  if ((GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0) {
    return false;
  }
  for (HWND prev = GetWindow(hwnd, GW_HWNDPREV); prev != nullptr; prev = GetWindow(prev, GW_HWNDPREV)) {
    if ((GetWindowLongPtrW(prev, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0) {
      continue;
    }
    if (!IsIconic(prev) && is_taskbar_eligible(prev)) {
      return true;
    }
  }
  return false;
}

}  // namespace

namespace gg {

std::wstring resolve_canonical_owner_exe(
    std::wstring_view raw_exe,
    std::wstring_view relaunch_cmd) {
  if (raw_exe.empty()) return {};

  const std::filesystem::path raw_path(raw_exe);
  const std::wstring fname_lower = to_lower_w(raw_path.filename().wstring());
  const bool is_steam_helper = (fname_lower == L"steamwebhelper.exe");
  const bool is_generic_helper = (fname_lower.find(L"helper") != std::wstring::npos);

  if (is_steam_helper || is_generic_helper) {
    if (!relaunch_cmd.empty() &&
        !contains_ci_sv(relaunch_cmd, L"--app-id=") &&
        !contains_ci_sv(relaunch_cmd, L"--profile-directory=")) {
      const std::wstring candidate = extract_exe_from_relaunch_command(relaunch_cmd);
      if (!candidate.empty()) {
        const std::wstring cand_fname_lower =
            to_lower_w(std::filesystem::path(candidate).filename().wstring());
        if (!ends_with_ci_sv(cand_fname_lower, L"_proxy.exe") &&
            (candidate.size() != raw_exe.size() ||
             _wcsnicmp(candidate.data(), raw_exe.data(), raw_exe.size()) != 0)) {
          return candidate;
        }
      }
    }

    if (is_steam_helper) {
      std::error_code ec;
      std::filesystem::path dir = raw_path.parent_path();
      for (int depth = 0; depth < 4 && !dir.empty(); ++depth) {
        const std::filesystem::path candidate = dir / L"steam.exe";
        if (std::filesystem::is_regular_file(candidate, ec)) {
          return candidate.wstring();
        }
        const std::filesystem::path parent = dir.parent_path();
        if (parent == dir) break;
        dir = parent;
      }
    }
  }

  return std::wstring(raw_exe);
}

}  // namespace gg

extern "C" {

void gg_free_windows(GgWindowInfo* ptr) {
  std::free(ptr);
}

GgResult gg_enumerate_windows(GgWindowInfo** out_windows, uint32_t* out_count) {
  if (!out_windows || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output");
  *out_windows = nullptr;
  *out_count = 0;

  try {
    gg::ScopedComInit com;
    HWND effective_fg = GetForegroundWindow();
    if (gg::is_game_dock_overlay_active()) {
      HWND saved = gg::get_game_overlay_saved_hwnd();
      if (saved && IsWindow(saved) && IsWindowVisible(saved)) {
        effective_fg = saved;
      }
    }

    struct EnumCtx {
      std::vector<GgWindowInfo> items;
      HWND fg;
      DWORD self_pid;
    } ctx{{}, effective_fg, GetCurrentProcessId()};

    EnumWindows(
        [](HWND hwnd, LPARAM lp) -> BOOL {
          auto* c = reinterpret_cast<EnumCtx*>(lp);
          if (!is_taskbar_eligible(hwnd)) return TRUE;

          DWORD pid = 0;
          GetWindowThreadProcessId(hwnd, &pid);
          if (pid == 0 || pid == c->self_pid) return TRUE;

          std::wstring exe = query_process_exe_path(pid);
          std::wstring aumid;
          std::wstring relaunch_cmd;
          query_window_app_user_model_props(hwnd, aumid, relaunch_cmd);
          uint8_t is_uwp = 0;

          if (ends_with_ci(exe, L"\\ApplicationFrameHost.exe")) {
            is_uwp = 1;
            ChildUwpSearch search{pid, 0};
            EnumChildWindows(hwnd, find_real_uwp_child_proc, reinterpret_cast<LPARAM>(&search));
            if (search.real_pid != 0) {
              pid = search.real_pid;
              std::wstring real_exe = query_process_exe_path(pid);
              if (!real_exe.empty()) exe = std::move(real_exe);
            } else if (aumid.empty()) {
              return TRUE;
            }
          }

          if (aumid.empty()) {
            aumid = query_process_aumid(pid);
            if (!aumid.empty()) is_uwp = 1;
          }

          if (!is_uwp && !exe.empty()) {
            std::wstring canonical_exe = gg::resolve_canonical_owner_exe(exe, relaunch_cmd);
            if (!canonical_exe.empty() && _wcsicmp(canonical_exe.c_str(), exe.c_str()) != 0) {
              exe = std::move(canonical_exe);
              aumid.clear();
            }
          }

          if (ends_with_ci(exe, L"\\searchhost.exe") ||
              ends_with_ci(exe, L"\\startmenuexperiencehost.exe") ||
              ends_with_ci(exe, L"\\shellexperiencehost.exe") ||
              ends_with_ci(exe, L"\\textinputhost.exe") ||
              ends_with_ci(exe, L"\\lockapp.exe") ||
              ends_with_ci(exe, L"\\screenclippinghost.exe") ||
              ends_with_ci(exe, L"\\widgets.exe")) {
            return TRUE;
          }

          WCHAR title_w[260]{};
          GetWindowTextW(hwnd, title_w, static_cast<int>(std::size(title_w)));

          GgWindowInfo info{};
          info.hwnd = reinterpret_cast<intptr_t>(hwnd);
          info.pid = pid;
          gg::copy_cstr(info.title, sizeof(info.title), gg::wide_to_utf8(title_w));
          gg::copy_cstr(info.exe_path, sizeof(info.exe_path), gg::wide_to_utf8(exe));
          gg::copy_cstr(info.aumid, sizeof(info.aumid), gg::wide_to_utf8(aumid));
          info.is_minimized = IsIconic(hwnd) ? 1 : 0;
          info.is_foreground = (hwnd == c->fg) ? 1 : 0;
          info.is_uwp = is_uwp;
          {
            std::lock_guard<std::mutex> lk(trk().flash_mtx);
            auto it = trk().flashing_hwnds.find(hwnd);
            if (it != trk().flashing_hwnds.end()) {
              if (GetTickCount64() - it->second <= kFlashAttentionTtlMs) {
                info.is_flashing = 1;
              } else {
                trk().flashing_hwnds.erase(it);
                info.is_flashing = 0;
              }
            } else {
              info.is_flashing = 0;
            }
          }
          c->items.push_back(info);
          return TRUE;
        },
        reinterpret_cast<LPARAM>(&ctx));

    if (ctx.items.empty()) return gg::ok_result();

    if (ctx.fg != nullptr) {
      const bool has_fg = std::any_of(ctx.items.begin(), ctx.items.end(), [](const GgWindowInfo& w) {
        return w.is_foreground != 0;
      });
      if (!has_fg) {
        HWND root_owner = GetAncestor(ctx.fg, GA_ROOTOWNER);
        if (root_owner && root_owner != ctx.fg) {
          const intptr_t owner_raw = reinterpret_cast<intptr_t>(root_owner);
          for (auto& w : ctx.items) {
            if (w.hwnd == owner_raw) {
              w.is_foreground = 1;
              break;
            }
          }
        }
      }
    }

    auto* arr = static_cast<GgWindowInfo*>(std::malloc(sizeof(GgWindowInfo) * ctx.items.size()));
    if (!arr) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(arr, ctx.items.data(), sizeof(GgWindowInfo) * ctx.items.size());
    *out_windows = arr;
    *out_count = static_cast<uint32_t>(ctx.items.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_windows");
  }
}

GgResult gg_start_window_tracker(GgWindowEventCallback cb, void* user_data) {
  try {
    auto& t = trk();
    std::unique_lock<std::mutex> lk(t.mtx);
    if (t.running.load(std::memory_order_acquire)) {
      t.callback = cb;
      t.user_data = user_data;
      return gg::ok_result();
    }

    t.callback = cb;
    t.user_data = user_data;
    bool ready = false;
    t.thread = std::thread([&t, &ready] {
      WNDCLASSEXW wc{};
      wc.cbSize = sizeof(wc);
      wc.lpfnWndProc = shell_hook_wnd_proc;
      wc.hInstance = GetModuleHandleW(nullptr);
      wc.lpszClassName = L"GGShellWindowTrackerHost";
      RegisterClassExW(&wc);

      HWND host = CreateWindowExW(
          0, L"GGShellWindowTrackerHost", L"", WS_POPUP, 0, 0, 1, 1, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
      t.shell_hwnd = host;
      t.wm_shellhook = RegisterWindowMessageW(L"SHELLHOOK");
      RegisterShellHookWindow(host);
      t.last_hkl = gg::resolve_foreground_keyboard_layout();
      SetTimer(host, kInputLangPollTimerId, 150, nullptr);

      const DWORD events[][2] = {
          {EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND},
          {EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND},
          {EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND},
          {EVENT_OBJECT_CREATE, EVENT_OBJECT_HIDE},
          {EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE},
          {EVENT_OBJECT_NAMECHANGE, EVENT_OBJECT_NAMECHANGE},
          {EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED},
      };
      for (const auto& pair : events) {
        HWINEVENTHOOK h = SetWinEventHook(
            pair[0], pair[1], nullptr, win_event_proc, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        if (h) t.winevent_hooks.push_back(h);
      }

      {
        std::lock_guard<std::mutex> g(t.mtx);
        t.thread_id = GetCurrentThreadId();
        t.running.store(true, std::memory_order_release);
        ready = true;
      }
      t.cv.notify_all();

      MSG msg{};
      while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }

      for (HWINEVENTHOOK h : t.winevent_hooks) {
        UnhookWinEvent(h);
      }
      t.winevent_hooks.clear();
      if (t.shell_hwnd) {
        KillTimer(t.shell_hwnd, kInputLangPollTimerId);
        DeregisterShellHookWindow(t.shell_hwnd);
        DestroyWindow(t.shell_hwnd);
        t.shell_hwnd = nullptr;
      }
      t.running.store(false, std::memory_order_release);
    });
    t.cv.wait(lk, [&] { return ready; });
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_start_window_tracker");
  }
}

void gg_stop_window_tracker(void) {
  auto& t = trk();
  std::thread joiner;
  {
    std::lock_guard<std::mutex> lk(t.mtx);
    if (t.thread.joinable()) {
      PostThreadMessageW(t.thread_id, WM_QUIT, 0, 0);
      joiner = std::move(t.thread);
    }
    t.callback = nullptr;
    t.user_data = nullptr;
  }
  if (joiner.joinable()) joiner.join();
}

GgResult gg_activate_window(intptr_t hwnd_raw) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");

  if (IsIconic(hwnd)) {
    DWORD_PTR unused = 0;
    const LRESULT sent = SendMessageTimeoutW(
        hwnd, WM_SYSCOMMAND, SC_RESTORE, 0, SMTO_ABORTIFHUNG | SMTO_NORMAL, 250, &unused);
    if (sent == 0 || IsIconic(hwnd)) {
      ShowWindowAsync(hwnd, SW_RESTORE);
    }
  }
  AllowSetForegroundWindow(ASFW_ANY);

  HWND fg = GetForegroundWindow();
  DWORD fg_tid = fg ? GetWindowThreadProcessId(fg, nullptr) : 0;
  DWORD target_tid = GetWindowThreadProcessId(hwnd, nullptr);
  DWORD cur_tid = GetCurrentThreadId();

  bool attached_fg = false;
  bool attached_target = false;
  if (fg_tid != 0 && fg_tid != cur_tid) {
    attached_fg = AttachThreadInput(cur_tid, fg_tid, TRUE) != FALSE;
  }
  if (target_tid != 0 && target_tid != cur_tid && target_tid != fg_tid) {
    attached_target = AttachThreadInput(cur_tid, target_tid, TRUE) != FALSE;
  }

  SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
  BringWindowToTop(hwnd);
  BOOL ok = SetForegroundWindow(hwnd);
  if (!ok || GetForegroundWindow() != hwnd) {
    SwitchToThisWindow(hwnd, TRUE);
    SetWindowPos(hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    BringWindowToTop(hwnd);
    ok = SetForegroundWindow(hwnd);
  }

  if (is_buried_under_normal_window(hwnd)) {
    SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
    ok = SetForegroundWindow(hwnd);
  }

  if (attached_target) {
    AttachThreadInput(cur_tid, target_tid, FALSE);
  }
  if (attached_fg) {
    AttachThreadInput(cur_tid, fg_tid, FALSE);
  }
  const bool raised =
      (ok != FALSE) ||
      (GetForegroundWindow() == hwnd) ||
      (IsWindow(hwnd) && !IsIconic(hwnd) && !is_buried_under_normal_window(hwnd));
  return raised ? gg::ok_result()
                : gg::err_result(-1, "SetForegroundWindow rejected by OS foreground lock");
}

GgResult gg_close_window(intptr_t hwnd_raw) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  if (!PostMessageW(hwnd, WM_CLOSE, 0, 0)) {
    return gg::win32_err(GetLastError(), "PostMessageW(WM_CLOSE) failed");
  }
  return gg::ok_result();
}

uint8_t gg_classify_icon_bgra_full_bleed(const uint8_t* bgra, int32_t width, int32_t height) {
  if (!bgra || width < 16 || height < 16) return 0;

  auto alpha_at = [&](int x, int y) -> uint8_t {
    const int cx = (std::max)(0, (std::min)(width - 1, x));
    const int cy = (std::max)(0, (std::min)(height - 1, y));
    return bgra[(static_cast<size_t>(cy) * static_cast<size_t>(width) + static_cast<size_t>(cx)) * 4 + 3];
  };

  int samples = 0;
  int opaque = 0;
  const int y_top = (height * 16) / 100;
  const int y_bot = (height * 84) / 100;
  const int x_left = (width * 16) / 100;
  const int x_right = (width * 84) / 100;

  for (int pct = 22; pct <= 78; pct += 4) {
    const int x = (width * pct) / 100;
    const int y = (height * pct) / 100;
    samples += 4;
    if (alpha_at(x, y_top) >= 180) ++opaque;
    if (alpha_at(x, y_bot) >= 180) ++opaque;
    if (alpha_at(x_left, y) >= 180) ++opaque;
    if (alpha_at(x_right, y) >= 180) ++opaque;
  }

  // Also ensure the icon actually spans near the edge box (not a tiny centered badge with blank border)
  int mid_edge_opaque = 0;
  const int cx = width / 2;
  const int cy = height / 2;
  if (alpha_at(cx, (height * 10) / 100) >= 160) ++mid_edge_opaque;
  if (alpha_at(cx, (height * 90) / 100) >= 160) ++mid_edge_opaque;
  if (alpha_at((width * 10) / 100, cy) >= 160) ++mid_edge_opaque;
  if (alpha_at((width * 90) / 100, cy) >= 160) ++mid_edge_opaque;

  return (samples > 0 && opaque * 100 >= samples * 88 && mid_edge_opaque >= 3) ? 1 : 0;
}

GgResult gg_extract_icon_png_with_meta(
    const char* aumid_or_empty,
    const char* exe_path_or_empty,
    int32_t size_px,
    const char* cache_dir_utf8,
    char* out_png_path_utf8,
    uint32_t out_path_cap,
    uint8_t* out_is_full_bleed) {
  if (!cache_dir_utf8 || !out_png_path_utf8 || out_path_cap == 0) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "invalid icon path parameters");
  }
  out_png_path_utf8[0] = '\0';
  if (out_is_full_bleed) *out_is_full_bleed = 0;

  try {
    const std::string aumid = aumid_or_empty ? aumid_or_empty : "";
    const std::string exe = exe_path_or_empty ? exe_path_or_empty : "";
    if (aumid.empty() && exe.empty()) {
      return gg::err_result(ERROR_INVALID_PARAMETER, "both aumid and exe_path are empty");
    }

    const int32_t px = (std::max)(32, (std::min)(512, size_px));
    const std::string key = aumid + "|" + exe + "|" + std::to_string(px);
    char hex_name[32]{};
    std::snprintf(hex_name, sizeof(hex_name), "%016llx.png", static_cast<unsigned long long>(fnv1a_64(key)));

    const auto dst = gg::path_from_utf8(cache_dir_utf8) / hex_name;
    auto meta_path = dst;
    meta_path += L".bleed";
    if (std::filesystem::exists(dst)) {
      if (out_is_full_bleed && std::filesystem::exists(meta_path)) {
        HANDLE mf = CreateFileW(
            meta_path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (mf != INVALID_HANDLE_VALUE) {
          char ch = '0';
          DWORD read_bytes = 0;
          if (ReadFile(mf, &ch, 1, &read_bytes, nullptr) && read_bytes == 1) {
            *out_is_full_bleed = (ch == '1') ? 1 : 0;
          }
          CloseHandle(mf);
        }
      }
      const auto u8 = dst.u8string();
      const std::string utf8(reinterpret_cast<const char*>(u8.data()), u8.size());
      gg::copy_cstr(out_png_path_utf8, out_path_cap, utf8);
      return gg::ok_result();
    }

    gg::ScopedComInit com;
    ComPtr<IWICImagingFactory> wic;
    HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
    if (FAILED(hr)) return gg::hr_err(hr, "WIC factory failed");

    auto try_extract = [&](const std::wstring& parsing_name, HBITMAP& out_bmp) -> HRESULT {
      ComPtr<IShellItemImageFactory> factory;
      HRESULT h = SHCreateItemFromParsingName(parsing_name.c_str(), nullptr, IID_PPV_ARGS(&factory));
      if (FAILED(h) || !factory) return h;
      SIZE sz{px, px};
      h = factory->GetImage(sz, SIIGBF_ICONONLY | SIIGBF_BIGGERSIZEOK, &out_bmp);
      if (FAILED(h)) {
        h = factory->GetImage(sz, SIIGBF_RESIZETOFIT | SIIGBF_BIGGERSIZEOK, &out_bmp);
      }
      return h;
    };

    HBITMAP hbmp = nullptr;
    if (!aumid.empty()) {
      const std::wstring shell_path = L"shell:AppsFolder\\" + gg::utf8_to_wide(aumid);
      hr = try_extract(shell_path, hbmp);
    }
    if ((!hbmp || FAILED(hr)) && !exe.empty()) {
      hr = try_extract(gg::utf8_to_wide(exe), hbmp);
    }
    if (FAILED(hr) || !hbmp) {
      return gg::hr_err(hr, "IShellItemImageFactory::GetImage failed");
    }

    uint8_t bleed = 0;
    hr = save_hbitmap_as_png(wic.Get(), hbmp, dst, &bleed);
    DeleteObject(hbmp);
    if (FAILED(hr)) return gg::hr_err(hr, "saving icon PNG failed");
    if (out_is_full_bleed) *out_is_full_bleed = bleed;

    const auto u8 = dst.u8string();
    const std::string utf8(reinterpret_cast<const char*>(u8.data()), u8.size());
    gg::copy_cstr(out_png_path_utf8, out_path_cap, utf8);
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_extract_icon_png");
  }
}

GgResult gg_extract_icon_png(
    const char* aumid_or_empty,
    const char* exe_path_or_empty,
    int32_t size_px,
    const char* cache_dir_utf8,
    char* out_png_path_utf8,
    uint32_t out_path_cap) {
  return gg_extract_icon_png_with_meta(
      aumid_or_empty, exe_path_or_empty, size_px, cache_dir_utf8, out_png_path_utf8, out_path_cap, nullptr);
}

}  // extern "C"
