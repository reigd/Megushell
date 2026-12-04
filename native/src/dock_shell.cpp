#include "common.hpp"

#include <propkey.h>
#include <propsys.h>
#include <propvarutil.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <tlhelp32.h>
#include <wrl/client.h>

#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <cwctype>
#include <filesystem>
#include <limits>
#include <string>
#include <unordered_set>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

constexpr wchar_t kRunRegPath[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t kStartupApprovedRunPath[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
constexpr wchar_t kTaskbandRegPath[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Taskband";

uint64_t fnv1a_64_hash(std::string_view s) noexcept {
  uint64_t h = 14695981039346656037ULL;
  for (unsigned char c : s) {
    h ^= c;
    h *= 1099511628211ULL;
  }
  return h;
}

std::wstring to_lower_w(std::wstring_view in) {
  std::wstring out(in);
  for (wchar_t& ch : out) {
    ch = static_cast<wchar_t>(std::towlower(ch));
  }
  return out;
}

bool ends_with_ci(std::wstring_view haystack, std::wstring_view suffix) {
  if (haystack.size() < suffix.size()) return false;
  const auto tail = haystack.substr(haystack.size() - suffix.size());
  return _wcsnicmp(tail.data(), suffix.data(), suffix.size()) == 0;
}

std::wstring query_proc_exe(DWORD pid) {
  gg::UniqueHandle h(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
  if (!h.valid()) return {};
  wchar_t buf[1024]{};
  DWORD len = static_cast<DWORD>(std::size(buf));
  if (!QueryFullProcessImageNameW(h.h, 0, buf, &len) || len == 0) return {};
  return std::wstring(buf, len);
}

std::wstring run_value_name_for_key(std::string_view app_id_utf8) {
  char buf[40]{};
  std::snprintf(buf, sizeof(buf), "GGShell_%016llx", static_cast<unsigned long long>(fnv1a_64_hash(app_id_utf8)));
  return gg::utf8_to_wide(buf);
}

std::vector<uint8_t> read_taskband_favorites_blob() {
  HKEY hkey = nullptr;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, kTaskbandRegPath, 0, KEY_READ, &hkey) != ERROR_SUCCESS) {
    return {};
  }
  DWORD type = 0;
  DWORD size = 0;
  std::vector<uint8_t> data;
  if (RegQueryValueExW(hkey, L"Favorites", nullptr, &type, nullptr, &size) == ERROR_SUCCESS &&
      type == REG_BINARY &&
      size > 0 &&
      size < 4 * 1024 * 1024) {
    data.resize(size);
    if (RegQueryValueExW(hkey, L"Favorites", nullptr, &type, data.data(), &size) != ERROR_SUCCESS) {
      data.clear();
    } else {
      data.resize(size);
    }
  }
  RegCloseKey(hkey);
  return data;
}

size_t find_utf16le_ci_in_blob(const std::vector<uint8_t>& blob, std::wstring_view needle_lower) {
  if (blob.size() < needle_lower.size() * 2 || needle_lower.empty()) {
    return (std::numeric_limits<size_t>::max)();
  }
  const size_t n = needle_lower.size();
  const size_t limit = blob.size() - n * 2;
  for (size_t i = 0; i <= limit; ++i) {
    bool match = true;
    for (size_t j = 0; j < n; ++j) {
      const uint16_t raw = static_cast<uint16_t>(blob[i + j * 2]) |
                           (static_cast<uint16_t>(blob[i + j * 2 + 1]) << 8);
      if (static_cast<wchar_t>(std::towlower(static_cast<wint_t>(raw))) != needle_lower[j]) {
        match = false;
        break;
      }
    }
    if (match) return i;
  }
  return (std::numeric_limits<size_t>::max)();
}

bool is_system_background_helper(std::wstring_view exe_lower) {
  static constexpr const wchar_t* kSkipNames[] = {
      L"\\explorer.exe",
      L"\\dwm.exe",
      L"\\csrss.exe",
      L"\\sihost.exe",
      L"\\ctfmon.exe",
      L"\\svchost.exe",
      L"\\conhost.exe",
      L"\\applicationframehost.exe",
      L"\\searchhost.exe",
      L"\\startmenuexperiencehost.exe",
      L"\\shellexperiencehost.exe",
      L"\\textinputhost.exe",
      L"\\widgets.exe",
      L"\\widgetservice.exe",
      L"\\runtimebroker.exe",
      L"\\dllhost.exe",
      L"\\backgroundtaskhost.exe",
      L"\\smartscreen.exe",
      L"\\securityhealthsystray.exe",
      L"\\msedgewebview2.exe",
      L"\\ggshell.exe",
      L"\\nvcontainer.exe",
      L"\\nvdisplay.container.exe",
      L"\\nvidia share.exe",
      L"\\nvidia overlay.exe",
      L"\\crashpad_handler.exe",
      L"\\opera_crashreporter.exe",
      L"\\steamwebhelper.exe",
      L"\\steamerrorreporter.exe",
      L"\\steamerrorreporter64.exe",
      L"\\gameoverlayui.exe",
      L"\\gameoverlayui64.exe",
      L"\\node.exe",
      L"\\cmd.exe",
      L"\\powershell.exe",
      L"\\pwsh.exe",
      L"\\openconsole.exe",
      L"\\lockapp.exe",
      L"\\screenclippinghost.exe",
  };
  for (const wchar_t* suffix : kSkipNames) {
    if (ends_with_ci(exe_lower, suffix)) return true;
  }
  if (exe_lower.find(L"\\windows\\systemapps\\") != std::wstring_view::npos ||
      exe_lower.find(L"\\windows\\immersivecontrolpanel\\") != std::wstring_view::npos ||
      exe_lower.find(L"\\windows\\syswow64\\") != std::wstring_view::npos ||
      exe_lower.find(L"\\windows\\servicing\\") != std::wstring_view::npos) {
    return true;
  }
  if (exe_lower.find(L"\\windows\\system32\\") != std::wstring_view::npos &&
      !ends_with_ci(exe_lower, L"\\notepad.exe")) {
    return true;
  }
  return false;
}

bool is_ignorable_hidden_class(HWND hwnd) {
  wchar_t cls[128]{};
  const int n = GetClassNameW(hwnd, cls, static_cast<int>(std::size(cls)));
  if (n <= 0) return true;
  return _wcsicmp(cls, L"IME") == 0 ||
         _wcsicmp(cls, L"MSCTFIME UI") == 0 ||
         _wcsicmp(cls, L"GDI+ Hook Window Class") == 0 ||
         _wcsicmp(cls, L"CicMarshalWndClass") == 0 ||
         _wcsicmp(cls, L"DDEMLMom") == 0;
}

std::string derive_display_name(const std::filesystem::path& p) {
  auto stem = p.stem().u8string();
  std::string out(reinterpret_cast<const char*>(stem.data()), stem.size());
  if (!out.empty() && out[0] >= 'a' && out[0] <= 'z') {
    out[0] = static_cast<char>(out[0] - ('a' - 'A'));
  }
  return out;
}

bool resolve_shell_link_fields(
    const std::filesystem::path& lnk_path,
    std::wstring& out_target,
    std::wstring& out_args,
    std::wstring& out_aumid) {
  out_target.clear();
  out_args.clear();
  out_aumid.clear();

  ComPtr<IShellLinkW> shell_link;
  HRESULT hr = CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&shell_link));
  if (FAILED(hr) || !shell_link) return false;

  ComPtr<IPersistFile> persist;
  hr = shell_link.As(&persist);
  if (FAILED(hr) || !persist) return false;

  hr = persist->Load(lnk_path.c_str(), STGM_READ);
  if (FAILED(hr)) return false;

  wchar_t target_w[1024]{};
  WIN32_FIND_DATAW fd{};
  if (FAILED(shell_link->GetPath(target_w, static_cast<int>(std::size(target_w)), &fd, SLGP_RAWPATH)) ||
      target_w[0] == L'\0') {
    shell_link->GetPath(target_w, static_cast<int>(std::size(target_w)), &fd, 0);
  }

  wchar_t expanded_w[1024]{};
  if (target_w[0] != L'\0') {
    DWORD ex_len = ExpandEnvironmentStringsW(target_w, expanded_w, static_cast<DWORD>(std::size(expanded_w)));
    if (ex_len == 0 || ex_len >= std::size(expanded_w)) {
      wcsncpy_s(expanded_w, target_w, _TRUNCATE);
    }
    out_target = expanded_w;
  }

  wchar_t args_w[1024]{};
  if (SUCCEEDED(shell_link->GetArguments(args_w, static_cast<int>(std::size(args_w))))) {
    out_args = args_w;
  }

  ComPtr<IPropertyStore> prop_store;
  if (SUCCEEDED(shell_link.As(&prop_store)) && prop_store) {
    PROPVARIANT pv{};
    PropVariantInit(&pv);
    if (SUCCEEDED(prop_store->GetValue(PKEY_AppUserModel_ID, &pv))) {
      if (pv.vt == VT_LPWSTR && pv.pwszVal) {
        out_aumid = pv.pwszVal;
      } else {
        wchar_t tmp[512]{};
        if (SUCCEEDED(PropVariantToString(pv, tmp, static_cast<UINT>(std::size(tmp))))) {
          out_aumid = tmp;
        }
      }
      PropVariantClear(&pv);
    }
  }
  return true;
}

std::filesystem::path strip_verbatim_prefix(std::filesystem::path p) {
  std::wstring ws = p.wstring();
  if (ws.rfind(L"\\\\?\\UNC\\", 0) == 0) {
    return std::filesystem::path(L"\\\\" + ws.substr(8));
  }
  if (ws.rfind(L"\\\\?\\", 0) == 0) {
    return std::filesystem::path(ws.substr(4));
  }
  return p;
}

bool is_pinnable_target_extension(std::wstring_view ext_lower) noexcept {
  return ext_lower == L".exe" ||
         ext_lower == L".appref-ms" ||
         ext_lower == L".com" ||
         ext_lower == L".msc" ||
         ext_lower == L".bat" ||
         ext_lower == L".cmd";
}

bool is_bare_explorer_target(std::wstring_view exe_lower, std::wstring_view args_w, std::wstring_view aumid_w) noexcept {
  if (!aumid_w.empty() && _wcsicmp(std::wstring(aumid_w).c_str(), L"Microsoft.Windows.Explorer") == 0) {
    return true;
  }
  return ends_with_ci(exe_lower, L"\\explorer.exe") && args_w.empty();
}

}  // namespace

extern "C" {

void gg_free_taskbar_pins(GgTaskbarPin* ptr) {
  std::free(ptr);
}

GgResult gg_enumerate_taskbar_pins(GgTaskbarPin** out_pins, uint32_t* out_count) {
  if (!out_pins || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output");
  *out_pins = nullptr;
  *out_count = 0;

  try {
    gg::ScopedComInit com;
    PWSTR appdata_w = nullptr;
    HRESULT hr = SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appdata_w);
    if (FAILED(hr) || !appdata_w) {
      return gg::hr_err(hr, "SHGetKnownFolderPath(RoamingAppData) failed");
    }
    const std::filesystem::path pinned_dir =
        std::filesystem::path(appdata_w) / L"Microsoft" / L"Internet Explorer" / L"Quick Launch" / L"User Pinned" / L"TaskBar";
    CoTaskMemFree(appdata_w);

    std::error_code ec;
    if (!std::filesystem::exists(pinned_dir, ec) || !std::filesystem::is_directory(pinned_dir, ec)) {
      return gg::ok_result();
    }

    const auto favorites_blob = read_taskband_favorites_blob();
    const size_t kNotFound = (std::numeric_limits<size_t>::max)();
    bool favorites_matched_any = false;
    struct PinSortItem {
      size_t order_key = 0;
      std::filesystem::path lnk_path;
      std::wstring dedup_key;
      GgTaskbarPin pin{};
    };
    std::vector<PinSortItem> collected;

    for (const auto& entry : std::filesystem::directory_iterator(pinned_dir, ec)) {
      if (ec || !entry.is_regular_file(ec)) continue;
      const auto p = entry.path();
      if (_wcsicmp(p.extension().c_str(), L".lnk") != 0) continue;

      std::wstring expanded_w;
      std::wstring args_w;
      std::wstring aumid_w;
      if (!resolve_shell_link_fields(p, expanded_w, args_w, aumid_w)) continue;

      const auto fname_lower = to_lower_w(p.filename().wstring());
      size_t fav_offset = find_utf16le_ci_in_blob(favorites_blob, fname_lower);
      if (fav_offset == kNotFound && !aumid_w.empty()) {
        fav_offset = find_utf16le_ci_in_blob(favorites_blob, to_lower_w(aumid_w));
      }
      if (fav_offset != kNotFound) {
        favorites_matched_any = true;
      }

      // Skip bare File Explorer pin because GGShell keeps Finder (Explorer) anchored as slot 0.
      const std::wstring exe_lower = to_lower_w(expanded_w);
      if (is_bare_explorer_target(exe_lower, args_w, aumid_w)) {
        continue;
      }
      if (expanded_w.empty() && aumid_w.empty()) {
        continue;
      }

      PinSortItem item{};
      item.order_key = fav_offset;
      item.lnk_path = p;
      item.dedup_key = !aumid_w.empty()
                           ? (L"a:" + to_lower_w(aumid_w))
                           : (L"e:" + exe_lower + L"|" + to_lower_w(args_w));

      const auto u8_label = p.stem().u8string();
      const std::string label_utf8(reinterpret_cast<const char*>(u8_label.data()), u8_label.size());
      const std::string exe_utf8 = gg::wide_to_utf8(expanded_w);
      const std::string aumid_utf8 = gg::wide_to_utf8(aumid_w);
      const std::string args_utf8 = gg::wide_to_utf8(args_w);
      const std::string key = aumid_utf8 + "|" + exe_utf8 + "|" + args_utf8 + "|" + label_utf8;

      char id_buf[32]{};
      std::snprintf(id_buf, sizeof(id_buf), "pin-%012llx", static_cast<unsigned long long>(fnv1a_64_hash(key)));

      gg::copy_cstr(item.pin.id, sizeof(item.pin.id), id_buf);
      gg::copy_cstr(item.pin.label, sizeof(item.pin.label), label_utf8);
      gg::copy_cstr(item.pin.exe_path, sizeof(item.pin.exe_path), exe_utf8);
      gg::copy_cstr(item.pin.aumid, sizeof(item.pin.aumid), aumid_utf8);
      gg::copy_cstr(item.pin.args, sizeof(item.pin.args), args_utf8);
      collected.push_back(std::move(item));
    }

    if (favorites_matched_any) {
      collected.erase(
          std::remove_if(collected.begin(), collected.end(),
                         [kNotFound](const PinSortItem& x) { return x.order_key == kNotFound; }),
          collected.end());
    }

    std::stable_sort(collected.begin(), collected.end(), [](const PinSortItem& a, const PinSortItem& b) {
      if (a.order_key != b.order_key) return a.order_key < b.order_key;
      return a.lnk_path.filename().wstring() < b.lnk_path.filename().wstring();
    });

    std::unordered_set<std::wstring> seen_keys;
    std::vector<PinSortItem> unique_pins;
    unique_pins.reserve(collected.size());
    for (auto& item : collected) {
      if (!seen_keys.insert(item.dedup_key).second) continue;
      unique_pins.push_back(std::move(item));
      if (!favorites_matched_any && unique_pins.size() >= 16) break;
    }
    collected = std::move(unique_pins);

    if (collected.empty()) return gg::ok_result();

    auto* arr = static_cast<GgTaskbarPin*>(std::malloc(sizeof(GgTaskbarPin) * collected.size()));
    if (!arr) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    for (size_t i = 0; i < collected.size(); ++i) {
      arr[i] = collected[i].pin;
    }
    *out_pins = arr;
    *out_count = static_cast<uint32_t>(collected.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_taskbar_pins");
  }
}

GgResult gg_inspect_drop_path(const char* path_utf8, GgResolvedDropApp* out_app) {
  if (!path_utf8 || !out_app) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null drop inspect parameter");
  }
  std::memset(out_app, 0, sizeof(*out_app));

  try {
    gg::ScopedComInit com;
    std::filesystem::path raw_path = strip_verbatim_prefix(gg::path_from_utf8(path_utf8));
    std::error_code ec;
    if (!std::filesystem::exists(raw_path, ec) || std::filesystem::is_directory(raw_path, ec)) {
      return gg::ok_result();
    }

    const std::wstring ext_lower = to_lower_w(raw_path.extension().wstring());
    std::string label_utf8;
    std::string exe_utf8;
    std::string aumid_utf8;
    std::string args_utf8;
    std::string icon_source_utf8;

    const auto u8_full = raw_path.u8string();
    const std::string full_utf8(reinterpret_cast<const char*>(u8_full.data()), u8_full.size());

    if (ext_lower == L".lnk") {
      std::wstring target_w;
      std::wstring args_w;
      std::wstring aumid_w;
      if (!resolve_shell_link_fields(raw_path, target_w, args_w, aumid_w)) {
        return gg::ok_result();
      }
      const std::wstring target_lower = to_lower_w(target_w);
      if (is_bare_explorer_target(target_lower, args_w, aumid_w)) {
        return gg::ok_result();
      }
      bool target_ok = false;
      if (!aumid_w.empty()) {
        target_ok = true;
      } else if (!target_w.empty()) {
        const std::filesystem::path target_p(target_w);
        if (!std::filesystem::is_directory(target_p, ec)) {
          const std::wstring target_ext = to_lower_w(target_p.extension().wstring());
          target_ok = is_pinnable_target_extension(target_ext);
        }
      }
      if (!target_ok) {
        return gg::ok_result();
      }

      const auto u8_stem = raw_path.stem().u8string();
      label_utf8.assign(reinterpret_cast<const char*>(u8_stem.data()), u8_stem.size());
      exe_utf8 = gg::wide_to_utf8(target_w);
      aumid_utf8 = gg::wide_to_utf8(aumid_w);
      args_utf8 = gg::wide_to_utf8(args_w);
      icon_source_utf8 = full_utf8;
    } else if (ext_lower == L".exe") {
      const std::wstring canonical_w = gg::resolve_canonical_owner_exe(raw_path.wstring(), L"");
      std::string resolved_full_utf8 = full_utf8;
      if (!canonical_w.empty() && _wcsicmp(canonical_w.c_str(), raw_path.c_str()) != 0) {
        raw_path = std::filesystem::path(canonical_w);
        const auto u8_canonical = raw_path.u8string();
        resolved_full_utf8.assign(
            reinterpret_cast<const char*>(u8_canonical.data()), u8_canonical.size());
      }
      const std::wstring path_lower = to_lower_w(raw_path.wstring());
      if (ends_with_ci(path_lower, L"\\explorer.exe")) {
        return gg::ok_result();
      }
      label_utf8 = derive_display_name(raw_path);
      exe_utf8 = resolved_full_utf8;
      icon_source_utf8 = resolved_full_utf8;
    } else if (ext_lower == L".appref-ms") {
      const auto u8_stem = raw_path.stem().u8string();
      label_utf8.assign(reinterpret_cast<const char*>(u8_stem.data()), u8_stem.size());
      exe_utf8 = full_utf8;
      icon_source_utf8 = full_utf8;
    } else if (ext_lower == L".url") {
      wchar_t url_buf[1024]{};
      const DWORD len = GetPrivateProfileStringW(
          L"InternetShortcut",
          L"URL",
          L"",
          url_buf,
          static_cast<DWORD>(std::size(url_buf)),
          raw_path.c_str());
      if (len == 0 || url_buf[0] == L'\0') {
        return gg::ok_result();
      }
      const auto u8_stem = raw_path.stem().u8string();
      label_utf8.assign(reinterpret_cast<const char*>(u8_stem.data()), u8_stem.size());
      exe_utf8 = gg::wide_to_utf8(url_buf);
      icon_source_utf8 = full_utf8;
    } else {
      return gg::ok_result();
    }

    if (label_utf8.empty()) {
      label_utf8 = "Application";
    }
    const std::string key = aumid_utf8 + "|" + exe_utf8 + "|" + args_utf8 + "|" + label_utf8;
    char id_buf[32]{};
    std::snprintf(id_buf, sizeof(id_buf), "pin-%012llx", static_cast<unsigned long long>(fnv1a_64_hash(key)));

    out_app->is_pinnable_app = 1;
    gg::copy_cstr(out_app->id, sizeof(out_app->id), id_buf);
    gg::copy_cstr(out_app->label, sizeof(out_app->label), label_utf8);
    gg::copy_cstr(out_app->exe_path, sizeof(out_app->exe_path), exe_utf8);
    gg::copy_cstr(out_app->aumid, sizeof(out_app->aumid), aumid_utf8);
    gg::copy_cstr(out_app->args, sizeof(out_app->args), args_utf8);
    gg::copy_cstr(out_app->icon_source_path, sizeof(out_app->icon_source_path), icon_source_utf8);
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_inspect_drop_path");
  }
}

void gg_free_background_apps(GgBackgroundApp* ptr) {
  std::free(ptr);
}

GgResult gg_enumerate_background_apps(GgBackgroundApp** out_apps, uint32_t* out_count) {
  if (!out_apps || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output");
  *out_apps = nullptr;
  *out_count = 0;

  try {
    DWORD my_sid = 0;
    const DWORD self_pid = GetCurrentProcessId();
    ProcessIdToSessionId(self_pid, &my_sid);

    // Collect PIDs that already have a visible taskbar window AND PIDs owning hidden top-level tray/app windows.
    GgWindowInfo* visible_wins = nullptr;
    uint32_t visible_cnt = 0;
    std::unordered_set<uint32_t> visible_pids;
    if (gg_enumerate_windows(&visible_wins, &visible_cnt).code == 0 && visible_wins) {
      for (uint32_t i = 0; i < visible_cnt; ++i) {
        visible_pids.insert(visible_wins[i].pid);
      }
      gg_free_windows(visible_wins);
    }

    struct HiddenOwnerScan {
      DWORD self_pid;
      DWORD my_sid;
      std::unordered_set<uint32_t> owner_pids;
    } scan{self_pid, my_sid, {}};

    EnumWindows(
        [](HWND hwnd, LPARAM lp) -> BOOL {
          auto* s = reinterpret_cast<HiddenOwnerScan*>(lp);
          if (IsWindowVisible(hwnd)) return TRUE;
          if (is_ignorable_hidden_class(hwnd)) return TRUE;
          DWORD pid = 0;
          GetWindowThreadProcessId(hwnd, &pid);
          if (pid <= 4 || pid == s->self_pid) return TRUE;
          DWORD sid = 0;
          if (!ProcessIdToSessionId(pid, &sid) || sid != s->my_sid) return TRUE;
          s->owner_pids.insert(pid);
          return TRUE;
        },
        reinterpret_cast<LPARAM>(&scan));

    // Also inspect snapshot for processes owning hidden windows (deduped by lowercase exe path).
    gg::UniqueHandle snap(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
    if (!snap.valid()) {
      return gg::win32_err(GetLastError(), "CreateToolhelp32Snapshot failed");
    }

    std::unordered_set<std::wstring> seen_exes;
    std::vector<GgBackgroundApp> items;

    PROCESSENTRY32W pe{};
    pe.dwSize = sizeof(pe);
    if (Process32FirstW(snap.h, &pe)) {
      do {
        if (pe.th32ProcessID <= 4 || pe.th32ProcessID == self_pid) continue;
        if (visible_pids.contains(pe.th32ProcessID)) continue;
        if (!scan.owner_pids.contains(pe.th32ProcessID)) continue;

        const std::wstring exe = query_proc_exe(pe.th32ProcessID);
        if (exe.empty()) continue;
        const std::wstring exe_lower = to_lower_w(exe);
        if (is_system_background_helper(exe_lower)) continue;
        if (!seen_exes.insert(exe_lower).second) continue;

        GgBackgroundApp app{};
        app.pid = pe.th32ProcessID;
        gg::copy_cstr(app.exe_path, sizeof(app.exe_path), gg::wide_to_utf8(exe));
        gg::copy_cstr(app.name, sizeof(app.name), derive_display_name(std::filesystem::path(exe)));
        items.push_back(app);
      } while (Process32NextW(snap.h, &pe));
    }

    if (items.empty()) return gg::ok_result();

    auto* arr = static_cast<GgBackgroundApp*>(std::malloc(sizeof(GgBackgroundApp) * items.size()));
    if (!arr) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(arr, items.data(), sizeof(GgBackgroundApp) * items.size());
    *out_apps = arr;
    *out_count = static_cast<uint32_t>(items.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_background_apps");
  }
}

GgResult gg_launch_target(
    const char* kind_utf8,
    const char* exe_or_empty,
    const char* aumid_or_empty,
    const char* args_or_empty,
    const char* open_file_or_empty) {
  try {
    gg::ScopedComInit com;
    const std::string kind = kind_utf8 ? kind_utf8 : "app";
    const std::wstring exe_w = gg::utf8_to_wide(exe_or_empty ? exe_or_empty : "");
    const std::wstring aumid_w = gg::utf8_to_wide(aumid_or_empty ? aumid_or_empty : "");
    const std::wstring args_w = gg::utf8_to_wide(args_or_empty ? args_or_empty : "");
    const std::wstring file_w = gg::utf8_to_wide(open_file_or_empty ? open_file_or_empty : "");

    if (kind == "trash") {
      SHELLEXECUTEINFOW sei{};
      sei.cbSize = sizeof(sei);
      sei.lpVerb = L"open";
      sei.lpFile = L"shell:RecycleBinFolder";
      sei.nShow = SW_SHOWNORMAL;
      if (!ShellExecuteExW(&sei)) {
        return gg::win32_err(GetLastError(), "Failed to open Recycle Bin");
      }
      return gg::ok_result();
    }

    if (kind == "finder") {
      SHELLEXECUTEINFOW sei{};
      sei.cbSize = sizeof(sei);
      sei.lpVerb = L"open";
      sei.lpFile = L"explorer.exe";
      sei.lpParameters = file_w.empty() ? nullptr : file_w.c_str();
      sei.nShow = SW_SHOWNORMAL;
      if (!ShellExecuteExW(&sei)) {
        return gg::win32_err(GetLastError(), "Failed to launch File Explorer");
      }
      return gg::ok_result();
    }

    // UWP / AUMID launch (with optional dropped file activation)
    if (!aumid_w.empty()) {
      ComPtr<IApplicationActivationManager> aam;
      HRESULT hr = CoCreateInstance(
          CLSID_ApplicationActivationManager, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&aam));
      if (SUCCEEDED(hr) && aam) {
        DWORD pid = 0;
        if (!file_w.empty()) {
          ComPtr<IShellItem> item;
          if (SUCCEEDED(SHCreateItemFromParsingName(file_w.c_str(), nullptr, IID_PPV_ARGS(&item))) && item) {
            ComPtr<IShellItemArray> arr;
            if (SUCCEEDED(SHCreateShellItemArrayFromShellItem(item.Get(), IID_PPV_ARGS(&arr))) && arr) {
              hr = aam->ActivateForFile(aumid_w.c_str(), arr.Get(), L"Open", &pid);
              if (SUCCEEDED(hr)) return gg::ok_result();
            }
          }
        }
        hr = aam->ActivateApplication(
            aumid_w.c_str(), args_w.empty() ? nullptr : args_w.c_str(), AO_NONE, &pid);
        if (SUCCEEDED(hr)) return gg::ok_result();
      }
      // Fallback via explorer shell:AppsFolder\<AUMID> when EXE path is also missing
      if (exe_w.empty()) {
        const std::wstring target = L"shell:AppsFolder\\" + aumid_w;
        SHELLEXECUTEINFOW sei{};
        sei.cbSize = sizeof(sei);
        sei.lpVerb = L"open";
        sei.lpFile = target.c_str();
        sei.nShow = SW_SHOWNORMAL;
        if (!ShellExecuteExW(&sei)) {
          return gg::win32_err(GetLastError(), "Failed to launch UWP app");
        }
        return gg::ok_result();
      }
    }

    if (exe_w.empty()) {
      return gg::err_result(ERROR_INVALID_PARAMETER, "No launch target executable or AUMID");
    }

    std::wstring combined_params = args_w;
    if (!file_w.empty()) {
      if (!combined_params.empty()) combined_params += L" ";
      combined_params += L"\"" + file_w + L"\"";
    }

    SHELLEXECUTEINFOW sei{};
    sei.cbSize = sizeof(sei);
    sei.fMask = SEE_MASK_FLAG_NO_UI;
    sei.lpVerb = L"open";
    sei.lpFile = exe_w.c_str();
    sei.lpParameters = combined_params.empty() ? nullptr : combined_params.c_str();
    std::error_code ec;
    const auto parent = std::filesystem::path(exe_w).parent_path();
    const std::wstring work_dir = (!parent.empty() && std::filesystem::exists(parent, ec))
                                      ? parent.wstring()
                                      : std::wstring{};
    sei.lpDirectory = work_dir.empty() ? nullptr : work_dir.c_str();
    sei.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&sei)) {
      return gg::win32_err(GetLastError(), "ShellExecuteExW launch failed");
    }
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_launch_target");
  }
}

GgResult gg_hide_app_windows(const intptr_t* hwnds, uint32_t count) {
  if (!hwnds && count > 0) return gg::err_result(ERROR_INVALID_PARAMETER, "null hwnds");
  for (uint32_t i = 0; i < count; ++i) {
    HWND hwnd = reinterpret_cast<HWND>(hwnds[i]);
    if (IsWindow(hwnd) && !IsIconic(hwnd)) {
      ShowWindowAsync(hwnd, SW_MINIMIZE);
    }
  }
  return gg::ok_result();
}

GgResult gg_terminate_pids(const uint32_t* pids, uint32_t count, uint8_t force) {
  if (!pids && count > 0) return gg::err_result(ERROR_INVALID_PARAMETER, "null pids");
  const DWORD self_pid = GetCurrentProcessId();
  for (uint32_t i = 0; i < count; ++i) {
    const DWORD pid = pids[i];
    if (pid <= 4 || pid == self_pid) continue;
    if (force) {
      gg::UniqueHandle proc(OpenProcess(PROCESS_TERMINATE, FALSE, pid));
      if (proc.valid()) {
        TerminateProcess(proc.h, 1);
      }
    } else {
      EnumWindows(
          [](HWND hwnd, LPARAM lp) -> BOOL {
            const DWORD target_pid = static_cast<DWORD>(lp);
            DWORD win_pid = 0;
            GetWindowThreadProcessId(hwnd, &win_pid);
            if (win_pid == target_pid) {
              PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
            return TRUE;
          },
          static_cast<LPARAM>(pid));
    }
  }
  return gg::ok_result();
}

GgResult gg_show_in_explorer(const char* path_utf8) {
  if (!path_utf8 || path_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "empty path");
  }
  gg::ScopedComInit com;
  const std::wstring path_w = gg::utf8_to_wide(path_utf8);
  LPITEMIDLIST pidl = ILCreateFromPathW(path_w.c_str());
  if (!pidl) {
    // Fall back to parent folder in Explorer if direct item PIDL isn't resolvable.
    const auto parent = std::filesystem::path(path_w).parent_path();
    if (!parent.empty()) {
      ShellExecuteW(nullptr, L"open", parent.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }
    return gg::err_result(ERROR_FILE_NOT_FOUND, "ILCreateFromPathW failed");
  }
  const HRESULT hr = SHOpenFolderAndSelectItems(pidl, 0, nullptr, 0);
  ILFree(pidl);
  if (FAILED(hr)) return gg::hr_err(hr, "SHOpenFolderAndSelectItems failed");
  return gg::ok_result();
}

namespace {

GgResult query_hkcu_run_value(const std::wstring& val_name, uint8_t* out_enabled) {
  if (!out_enabled) return gg::err_result(ERROR_INVALID_PARAMETER, "null param");
  *out_enabled = 0;
  if (val_name.empty()) return gg::err_result(ERROR_INVALID_PARAMETER, "empty value name");
  HKEY hkey = nullptr;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, kRunRegPath, 0, KEY_READ, &hkey) != ERROR_SUCCESS) {
    return gg::ok_result();
  }
  DWORD type = 0;
  DWORD size = 0;
  if (RegQueryValueExW(hkey, val_name.c_str(), nullptr, &type, nullptr, &size) == ERROR_SUCCESS &&
      type == REG_SZ &&
      size > sizeof(wchar_t)) {
    *out_enabled = 1;
  }
  RegCloseKey(hkey);

  if (*out_enabled != 0) {
    HKEY happroved = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, kStartupApprovedRunPath, 0, KEY_READ, &happroved) == ERROR_SUCCESS) {
      DWORD app_type = 0;
      BYTE buf[64]{};
      DWORD app_size = static_cast<DWORD>(sizeof(buf));
      const LSTATUS app_st = RegQueryValueExW(
          happroved, val_name.c_str(), nullptr, &app_type, buf, &app_size);
      RegCloseKey(happroved);
      if (app_st == ERROR_SUCCESS && app_type == REG_BINARY && app_size >= 1) {
        // Windows Task Manager marks disabled Startup entries with bit 0 set (e.g. 0x03).
        if ((buf[0] & 0x01) != 0) {
          *out_enabled = 0;
        }
      }
    }
  }
  return gg::ok_result();
}

void clear_startup_approved_run_value(const std::wstring& val_name) noexcept {
  if (val_name.empty()) return;
  HKEY happroved = nullptr;
  if (RegOpenKeyExW(HKEY_CURRENT_USER, kStartupApprovedRunPath, 0, KEY_SET_VALUE, &happroved) == ERROR_SUCCESS) {
    RegDeleteValueW(happroved, val_name.c_str());
    RegCloseKey(happroved);
  }
}

GgResult write_hkcu_run_value(const std::wstring& val_name, const std::wstring& cmd, uint8_t enabled) {
  if (val_name.empty()) return gg::err_result(ERROR_INVALID_PARAMETER, "empty value name");
  HKEY hkey = nullptr;
  LSTATUS st = RegCreateKeyExW(
      HKEY_CURRENT_USER, kRunRegPath, 0, nullptr, REG_OPTION_NON_VOLATILE, KEY_SET_VALUE | KEY_READ, nullptr, &hkey, nullptr);
  if (st != ERROR_SUCCESS) return gg::win32_err(static_cast<DWORD>(st), "RegCreateKeyExW(HKCU Run) failed");

  if (!enabled) {
    RegDeleteValueW(hkey, val_name.c_str());
    RegCloseKey(hkey);
    clear_startup_approved_run_value(val_name);
    return gg::ok_result();
  }
  if (cmd.empty()) {
    RegCloseKey(hkey);
    return gg::err_result(ERROR_INVALID_PARAMETER, "missing target command for open-at-login");
  }

  const DWORD bytes = static_cast<DWORD>((cmd.size() + 1) * sizeof(wchar_t));
  st = RegSetValueExW(
      hkey, val_name.c_str(), 0, REG_SZ, reinterpret_cast<const BYTE*>(cmd.c_str()), bytes);
  RegCloseKey(hkey);
  if (st != ERROR_SUCCESS) return gg::win32_err(static_cast<DWORD>(st), "RegSetValueExW failed");
  clear_startup_approved_run_value(val_name);
  return gg::ok_result();
}

}  // namespace

GgResult gg_get_open_at_login(const char* app_id_utf8, uint8_t* out_enabled) {
  if (!app_id_utf8 || !out_enabled) return gg::err_result(ERROR_INVALID_PARAMETER, "null param");
  return query_hkcu_run_value(run_value_name_for_key(app_id_utf8), out_enabled);
}

GgResult gg_set_open_at_login(
    const char* app_id_utf8,
    const char* exe_or_empty,
    const char* aumid_or_empty,
    const char* args_or_empty,
    uint8_t enabled) {
  if (!app_id_utf8 || app_id_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "empty app id");
  }
  const std::wstring val_name = run_value_name_for_key(app_id_utf8);
  if (!enabled) {
    return write_hkcu_run_value(val_name, L"", 0);
  }

  const std::wstring exe_w = gg::utf8_to_wide(exe_or_empty ? exe_or_empty : "");
  const std::wstring aumid_w = gg::utf8_to_wide(aumid_or_empty ? aumid_or_empty : "");
  const std::wstring args_w = gg::utf8_to_wide(args_or_empty ? args_or_empty : "");

  std::wstring cmd;
  if (!aumid_w.empty()) {
    cmd = L"explorer.exe shell:AppsFolder\\" + aumid_w;
  } else if (!exe_w.empty()) {
    cmd = L"\"" + exe_w + L"\"";
    if (!args_w.empty()) {
      cmd += L" " + args_w;
    }
  }
  return write_hkcu_run_value(val_name, cmd, 1);
}

GgResult gg_get_shell_autostart(const char* value_name_utf8, uint8_t* out_enabled) {
  if (!value_name_utf8 || value_name_utf8[0] == '\0' || !out_enabled) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "invalid shell autostart param");
  }
  return query_hkcu_run_value(gg::utf8_to_wide(value_name_utf8), out_enabled);
}

GgResult gg_set_shell_autostart(
    const char* value_name_utf8,
    const char* exe_utf8,
    const char* args_utf8,
    uint8_t enabled) {
  if (!value_name_utf8 || value_name_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "empty autostart value name");
  }
  const std::wstring val_name = gg::utf8_to_wide(value_name_utf8);
  if (!enabled) {
    return write_hkcu_run_value(val_name, L"", 0);
  }
  const std::wstring exe_w = gg::utf8_to_wide(exe_utf8 ? exe_utf8 : "");
  const std::wstring args_w = gg::utf8_to_wide(args_utf8 ? args_utf8 : "");
  std::wstring cmd = exe_w.empty() ? std::wstring{} : (L"\"" + exe_w + L"\"");
  if (!cmd.empty() && !args_w.empty()) {
    cmd += L" " + args_w;
  }
  return write_hkcu_run_value(val_name, cmd, 1);
}

GgResult gg_position_window(
    intptr_t hwnd_raw,
    int32_t left,
    int32_t top,
    int32_t width,
    int32_t height,
    uint8_t show,
    uint8_t topmost) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (!IsWindow(hwnd)) return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid HWND");
  const UINT flags = SWP_NOACTIVATE | (show ? SWP_SHOWWINDOW : SWP_HIDEWINDOW);
  HWND insert_after = topmost ? HWND_TOPMOST : HWND_NOTOPMOST;
  if (!SetWindowPos(hwnd, insert_after, left, top, width, height, flags)) {
    return gg::win32_err(GetLastError(), "SetWindowPos failed");
  }
  gg::notify_owner_window_positioned(hwnd, show != 0);
  return gg::ok_result();
}

GgResult gg_get_cursor_and_modifiers(int32_t* out_x, int32_t* out_y, uint8_t* out_alt_down) {
  if (!out_x || !out_y || !out_alt_down) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  }
  POINT pt{};
  GetCursorPos(&pt);
  *out_x = pt.x;
  *out_y = pt.y;
  *out_alt_down = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0 ? 1 : 0;
  return gg::ok_result();
}

GgResult gg_query_recycle_bin_state(GgRecycleBinState* out_state) {
  if (!out_state) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "null out_state parameter");
  }
  std::memset(out_state, 0, sizeof(*out_state));
  SHQUERYRBINFO info{};
  info.cbSize = sizeof(SHQUERYRBINFO);
  const HRESULT hr = SHQueryRecycleBinW(nullptr, &info);
  if (FAILED(hr)) {
    return gg::hr_err(hr, "SHQueryRecycleBinW failed");
  }
  const uint64_t items = info.i64NumItems > 0 ? static_cast<uint64_t>(info.i64NumItems) : 0ULL;
  const uint64_t bytes = info.i64Size > 0 ? static_cast<uint64_t>(info.i64Size) : 0ULL;
  out_state->item_count = items;
  out_state->total_size_bytes = bytes;
  out_state->has_items = (items > 0ULL || bytes > 0ULL) ? 1 : 0;
  return gg::ok_result();
}

GgResult gg_empty_recycle_bin(void) {
  gg::ScopedComInit com;
  if (gg::is_game_dock_overlay_active()) {
    gg_set_game_dock_overlay(0, 0, 0);
  }
  const HRESULT hr = SHEmptyRecycleBinW(nullptr, nullptr, 0);
  if (SUCCEEDED(hr) || hr == E_UNEXPECTED || hr == E_ABORT ||
      hr == HRESULT_FROM_WIN32(ERROR_CANCELLED)) {
    return gg::ok_result();
  }
  return gg::hr_err(hr, "SHEmptyRecycleBinW failed");
}

}  // extern "C"
