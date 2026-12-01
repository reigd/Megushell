#define _WINSOCK_DEPRECATED_NO_WARNINGS
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>

#include "common.hpp"

#include <dwmapi.h>
#include <mmdeviceapi.h>
#include <endpointvolume.h>
#include <propkey.h>
#include <functiondiscoverykeys_devpkey.h>
#include <powrprof.h>
#include <propvarutil.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <wlanapi.h>
#include <wrl/client.h>

#include <algorithm>
#include <cmath>
#include <cwctype>
#include <filesystem>
#include <mutex>
#include <string>
#include <unordered_set>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

std::string json_escape(std::string_view in) {
  std::string out;
  out.reserve(in.size() + 8);
  for (unsigned char c : in) {
    switch (c) {
      case '"':
        out += "\\\"";
        break;
      case '\\':
        out += "\\\\";
        break;
      case '\b':
        out += "\\b";
        break;
      case '\f':
        out += "\\f";
        break;
      case '\n':
        out += "\\n";
        break;
      case '\r':
        out += "\\r";
        break;
      case '\t':
        out += "\\t";
        break;
      default:
        if (c < 0x20) {
          char buf[8]{};
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  return out;
}

void query_network_status(
    uint8_t& out_kind,
    uint8_t& out_signal,
    std::string& out_name,
    std::string& out_ipv4) {
  out_kind = 0;
  out_signal = 0;
  out_name.clear();
  out_ipv4.clear();

  // Check active wired Ethernet vs IEEE 802.11 via GetAdaptersAddresses.
  ULONG buf_len = 16384;
  std::vector<uint8_t> buf(buf_len);
  auto* addrs = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(buf.data());
  ULONG rc = GetAdaptersAddresses(
      AF_INET,
      GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
      nullptr,
      addrs,
      &buf_len);
  if (rc == ERROR_BUFFER_OVERFLOW && buf_len > 0) {
    buf.resize(buf_len);
    addrs = reinterpret_cast<PIP_ADAPTER_ADDRESSES>(buf.data());
    rc = GetAdaptersAddresses(
        AF_INET,
        GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER,
        nullptr,
        addrs,
        &buf_len);
  }

  std::string wifi_iface_name;
  std::string wifi_ip;
  if (rc == NO_ERROR) {
    for (PIP_ADAPTER_ADDRESSES cur = addrs; cur != nullptr; cur = cur->Next) {
      if (cur->OperStatus != IfOperStatusUp || cur->IfType == IF_TYPE_SOFTWARE_LOOPBACK) {
        continue;
      }
      // Prefer physical non-virtual adapters with an IPv4 unicast address.
      std::string ip_str;
      for (PIP_ADAPTER_UNICAST_ADDRESS ua = cur->FirstUnicastAddress; ua != nullptr; ua = ua->Next) {
        if (!ua->Address.lpSockaddr || ua->Address.lpSockaddr->sa_family != AF_INET) continue;
        const auto* sa = reinterpret_cast<const sockaddr_in*>(ua->Address.lpSockaddr);
        char ip_buf[INET_ADDRSTRLEN]{};
        if (InetNtopA(AF_INET, &sa->sin_addr, ip_buf, sizeof(ip_buf))) {
          ip_str = ip_buf;
          break;
        }
      }
      if (ip_str.empty() || ip_str.rfind("169.254.", 0) == 0) continue;

      const std::wstring desc_w = cur->Description ? cur->Description : L"";
      const std::string friendly = cur->FriendlyName ? gg::wide_to_utf8(cur->FriendlyName) : "Network";
      const bool looks_virtual =
          desc_w.find(L"Virtual") != std::wstring::npos ||
          desc_w.find(L"Hyper-V") != std::wstring::npos ||
          desc_w.find(L"VMware") != std::wstring::npos ||
          desc_w.find(L"VPN") != std::wstring::npos ||
          desc_w.find(L"Loopback") != std::wstring::npos;
      if (looks_virtual) continue;

      if (cur->IfType == IF_TYPE_ETHERNET_CSMACD && out_kind != 2) {
        out_kind = 2;
        out_name = friendly;
        out_ipv4 = ip_str;
      } else if (cur->IfType == IF_TYPE_IEEE80211 && wifi_ip.empty()) {
        wifi_iface_name = friendly;
        wifi_ip = ip_str;
      }
    }
  }

  // Dynamically probe wlanapi.dll so machines/sandboxes without WLAN service never fail.
  using FnWlanOpenHandle = DWORD(WINAPI*)(DWORD, PVOID, PDWORD, PHANDLE);
  using FnWlanCloseHandle = DWORD(WINAPI*)(HANDLE, PVOID);
  using FnWlanEnumInterfaces = DWORD(WINAPI*)(HANDLE, PVOID, PWLAN_INTERFACE_INFO_LIST*);
  using FnWlanQueryInterface =
      DWORD(WINAPI*)(HANDLE, const GUID*, WLAN_INTF_OPCODE, PVOID, PDWORD, PVOID*, PWLAN_OPCODE_VALUE_TYPE);
  using FnWlanFreeMemory = VOID(WINAPI*)(PVOID);

  if (HMODULE wlan = LoadLibraryW(L"wlanapi.dll")) {
    auto pOpen = reinterpret_cast<FnWlanOpenHandle>(GetProcAddress(wlan, "WlanOpenHandle"));
    auto pClose = reinterpret_cast<FnWlanCloseHandle>(GetProcAddress(wlan, "WlanCloseHandle"));
    auto pEnum = reinterpret_cast<FnWlanEnumInterfaces>(GetProcAddress(wlan, "WlanEnumInterfaces"));
    auto pQuery = reinterpret_cast<FnWlanQueryInterface>(GetProcAddress(wlan, "WlanQueryInterface"));
    auto pFree = reinterpret_cast<FnWlanFreeMemory>(GetProcAddress(wlan, "WlanFreeMemory"));
    if (pOpen && pClose && pEnum && pQuery && pFree) {
      DWORD neg_ver = 0;
      HANDLE client = nullptr;
      if (pOpen(2, nullptr, &neg_ver, &client) == ERROR_SUCCESS && client) {
        PWLAN_INTERFACE_INFO_LIST if_list = nullptr;
        if (pEnum(client, nullptr, &if_list) == ERROR_SUCCESS && if_list) {
          for (DWORD i = 0; i < if_list->dwNumberOfItems; ++i) {
            const auto& iface = if_list->InterfaceInfo[i];
            if (iface.isState != wlan_interface_state_connected) continue;
            DWORD data_size = 0;
            PWLAN_CONNECTION_ATTRIBUTES conn = nullptr;
            WLAN_OPCODE_VALUE_TYPE op_type = wlan_opcode_value_type_invalid;
            if (pQuery(
                    client,
                    &iface.InterfaceGuid,
                    wlan_intf_opcode_current_connection,
                    nullptr,
                    &data_size,
                    reinterpret_cast<PVOID*>(&conn),
                    &op_type) == ERROR_SUCCESS &&
                conn) {
              const auto& ssid = conn->wlanAssociationAttributes.dot11Ssid;
              const size_t len = (std::min)(static_cast<size_t>(ssid.uSSIDLength), sizeof(ssid.ucSSID));
              std::string ssid_str(reinterpret_cast<const char*>(ssid.ucSSID), len);
              out_signal = static_cast<uint8_t>(
                  (std::min)(100UL, conn->wlanAssociationAttributes.wlanSignalQuality));
              // Ethernet takes icon precedence when cable is active (per Agent.md section 3).
              if (out_kind != 2) {
                out_kind = 1;
                out_name = !ssid_str.empty() ? ssid_str : (!wifi_iface_name.empty() ? wifi_iface_name : "Wi-Fi");
                if (out_ipv4.empty()) out_ipv4 = wifi_ip;
              }
              pFree(conn);
              break;
            }
          }
          pFree(if_list);
        }
        pClose(client, nullptr);
      }
    }
    FreeLibrary(wlan);
  }

  if (out_kind == 0 && !wifi_ip.empty()) {
    out_kind = 1;
    out_signal = 80;
    out_name = wifi_iface_name.empty() ? "Wi-Fi" : wifi_iface_name;
    out_ipv4 = wifi_ip;
  }
}

void query_audio_status(float& out_level, uint8_t& out_muted, std::string& out_devices_json) {
  out_level = 0.72f;
  out_muted = 0;
  out_devices_json = "[]";

  ComPtr<IMMDeviceEnumerator> enumr;
  if (FAILED(CoCreateInstance(
          __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumr))) ||
      !enumr) {
    return;
  }

  std::wstring default_id;
  ComPtr<IMMDevice> def_dev;
  if (SUCCEEDED(enumr->GetDefaultAudioEndpoint(eRender, eMultimedia, &def_dev)) && def_dev) {
    LPWSTR raw_id = nullptr;
    if (SUCCEEDED(def_dev->GetId(&raw_id)) && raw_id) {
      default_id = raw_id;
      CoTaskMemFree(raw_id);
    }
    ComPtr<IAudioEndpointVolume> ep_vol;
    if (SUCCEEDED(def_dev->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, &ep_vol)) && ep_vol) {
      float scalar = 0.72f;
      if (SUCCEEDED(ep_vol->GetMasterVolumeLevelScalar(&scalar))) {
        out_level = (std::max)(0.0f, (std::min)(1.0f, scalar));
      }
      BOOL muted = FALSE;
      if (SUCCEEDED(ep_vol->GetMute(&muted))) {
        out_muted = muted ? 1 : 0;
      }
    }
  }

  ComPtr<IMMDeviceCollection> devs;
  if (SUCCEEDED(enumr->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devs)) && devs) {
    UINT count = 0;
    if (SUCCEEDED(devs->GetCount(&count))) {
      std::string json = "[";
      bool first = true;
      const UINT capped = (std::min)(count, 8u);
      for (UINT i = 0; i < capped; ++i) {
        ComPtr<IMMDevice> dev;
        if (FAILED(devs->Item(i, &dev)) || !dev) continue;
        LPWSTR raw_id = nullptr;
        std::wstring dev_id_w;
        if (SUCCEEDED(dev->GetId(&raw_id)) && raw_id) {
          dev_id_w = raw_id;
          CoTaskMemFree(raw_id);
        }
        std::string friendly = "Output Device";
        ComPtr<IPropertyStore> store;
        if (SUCCEEDED(dev->OpenPropertyStore(STGM_READ, &store)) && store) {
          PROPVARIANT var;
          PropVariantInit(&var);
          if (SUCCEEDED(store->GetValue(PKEY_Device_FriendlyName, &var)) && var.vt == VT_LPWSTR && var.pwszVal) {
            friendly = gg::wide_to_utf8(var.pwszVal);
          }
          PropVariantClear(&var);
        }
        const bool is_def = (!default_id.empty() && default_id == dev_id_w);
        if (!first) json += ",";
        first = false;
        json += "{\"id\":\"" + json_escape(gg::wide_to_utf8(dev_id_w)) + "\",";
        json += "\"name\":\"" + json_escape(friendly) + "\",";
        json += "\"isDefault\":";
        json += is_def ? "true" : "false";
        json += "}";
      }
      json += "]";
      if (json.size() < 1023) {
        out_devices_json = std::move(json);
      }
    }
  }
}

bool enable_shutdown_privilege() {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &token)) {
    return false;
  }
  LUID luid{};
  bool ok = false;
  if (LookupPrivilegeValueW(nullptr, SE_SHUTDOWN_NAME, &luid)) {
    TOKEN_PRIVILEGES tp{};
    tp.PrivilegeCount = 1;
    tp.Privileges[0].Luid = luid;
    tp.Privileges[0].Attributes = SE_PRIVILEGE_ENABLED;
    ok = AdjustTokenPrivileges(token, FALSE, &tp, sizeof(tp), nullptr, nullptr) != FALSE &&
         GetLastError() == ERROR_SUCCESS;
  }
  CloseHandle(token);
  return ok;
}

bool ends_with_ci(std::wstring_view haystack, std::wstring_view suffix) noexcept {
  if (haystack.size() < suffix.size()) return false;
  const std::wstring_view tail = haystack.substr(haystack.size() - suffix.size());
  return _wcsnicmp(tail.data(), suffix.data(), suffix.size()) == 0;
}

bool is_desktop_toggle_eligible(HWND w) noexcept {
  if (!w || !IsWindow(w) || !IsWindowVisible(w) || IsIconic(w)) {
    return false;
  }
  DWORD cloaked = 0;
  if (SUCCEEDED(DwmGetWindowAttribute(w, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked != 0) {
    return false;
  }
  const LONG_PTR ex = GetWindowLongPtrW(w, GWL_EXSTYLE);
  if (ex & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) {
    return false;
  }
  if (ex & WS_EX_LAYERED) {
    BYTE alpha = 255;
    DWORD flags = 0;
    if (GetLayeredWindowAttributes(w, nullptr, &alpha, &flags) && (flags & LWA_ALPHA) && alpha == 0) {
      return false;
    }
  }
  if (GetWindow(w, GW_OWNER) != nullptr && (ex & WS_EX_APPWINDOW) == 0) {
    return false;
  }

  wchar_t cls[128]{};
  if (GetClassNameW(w, cls, static_cast<int>(std::size(cls))) > 0) {
    if (_wcsicmp(cls, L"Progman") == 0 ||
        _wcsicmp(cls, L"WorkerW") == 0 ||
        _wcsicmp(cls, L"Shell_TrayWnd") == 0 ||
        _wcsicmp(cls, L"Shell_SecondaryTrayWnd") == 0 ||
        _wcsicmp(cls, L"Windows.UI.Core.CoreWindow") == 0 ||
        _wcsicmp(cls, L"Shell_InputSwitchTopLevelWindow") == 0 ||
        _wcsicmp(cls, L"TaskListThumbnailWnd") == 0 ||
        _wcsicmp(cls, L"ForegroundStaging") == 0 ||
        _wcsicmp(cls, L"ApplicationManager_DesktopShellWindow") == 0 ||
        _wcsicmp(cls, L"XamlExplorerHostIslandWindow") == 0 ||
        _wcsicmp(cls, L"MultitaskingViewFrame") == 0 ||
        _wcsicmp(cls, L"EdgeUiInputTopWndClass") == 0 ||
        _wcsicmp(cls, L"EdgeUiInputWndClass") == 0 ||
        _wcsicmp(cls, L"DummyDWMListenerWindow") == 0 ||
        _wcsicmp(cls, L"Shell_CharmWindow") == 0) {
      return false;
    }
  }

  RECT rc{};
  if (!GetWindowRect(w, &rc) || (rc.right - rc.left) <= 2 || (rc.bottom - rc.top) <= 2) {
    return false;
  }
  const bool is_uwp_frame = (_wcsicmp(cls, L"ApplicationFrameWindow") == 0);
  if (GetWindowTextLengthW(w) == 0 && !is_uwp_frame) {
    return false;
  }
  const LONG_PTR style = GetWindowLongPtrW(w, GWL_STYLE);
  if ((style & WS_MINIMIZEBOX) == 0 && !is_uwp_frame) {
    return false;
  }

  DWORD pid = 0;
  GetWindowThreadProcessId(w, &pid);
  if (pid != 0) {
    gg::UniqueHandle proc(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
    if (proc.valid()) {
      WCHAR buf[MAX_PATH * 2]{};
      DWORD size = static_cast<DWORD>(std::size(buf));
      if (QueryFullProcessImageNameW(proc.h, 0, buf, &size) && size > 0) {
        const std::wstring_view exe(buf, size);
        static constexpr const wchar_t* kExcluded[] = {
            L"\\searchhost.exe",
            L"\\startmenuexperiencehost.exe",
            L"\\shellexperiencehost.exe",
            L"\\textinputhost.exe",
            L"\\lockapp.exe",
            L"\\screenclippinghost.exe",
            L"\\widgets.exe",
        };
        for (const wchar_t* suffix : kExcluded) {
          if (ends_with_ci(exe, suffix)) return false;
        }
      }
    }
  }
  return true;
}

void toggle_desktop_windows() {
  static std::mutex s_mtx;
  static std::vector<HWND> s_minimized;

  std::vector<HWND> to_restore;
  {
    std::lock_guard<std::mutex> lock(s_mtx);
    std::vector<HWND> visible;
    EnumWindows(
        [](HWND w, LPARAM lp) -> BOOL {
          auto* list = reinterpret_cast<std::vector<HWND>*>(lp);
          if (is_desktop_toggle_eligible(w)) {
            list->push_back(w);
          }
          return TRUE;
        },
        reinterpret_cast<LPARAM>(&visible));

    if (!visible.empty()) {
      s_minimized = std::move(visible);
      for (HWND w : s_minimized) {
        ShowWindowAsync(w, SW_MINIMIZE);
      }
      return;
    }
    if (!s_minimized.empty()) {
      to_restore = std::move(s_minimized);
      s_minimized.clear();
    }
  }

  HWND frontmost = nullptr;
  for (HWND w : to_restore) {
    if (IsWindow(w)) {
      frontmost = w;
      break;
    }
  }
  for (auto it = to_restore.rbegin(); it != to_restore.rend(); ++it) {
    HWND w = *it;
    if (IsWindow(w) && IsIconic(w)) {
      ShowWindowAsync(w, SW_RESTORE);
    }
  }
  if (frontmost && IsWindow(frontmost)) {
    gg_activate_window(reinterpret_cast<intptr_t>(frontmost));
  }
}

}  // namespace

extern "C" {

GgResult gg_query_system_status(GgSystemStatus* out_status) {
  if (!out_status) return gg::err_result(ERROR_INVALID_PARAMETER, "out_status is null");
  *out_status = GgSystemStatus{};

  try {
    gg::ScopedComInit com;

    SYSTEM_POWER_STATUS sps{};
    if (GetSystemPowerStatus(&sps)) {
      const bool no_battery = (sps.BatteryFlag & 128) != 0 || sps.BatteryFlag == 255;
      out_status->has_battery = no_battery ? 0 : 1;
      out_status->on_ac_power = (sps.ACLineStatus == 1) ? 1 : 0;
      out_status->is_charging = ((sps.BatteryFlag & 8) != 0) ? 1 : 0;
      out_status->battery_percent =
          sps.BatteryLifePercent <= 100 ? sps.BatteryLifePercent : (no_battery ? 100 : 0);
      out_status->battery_seconds_remaining =
          sps.BatteryLifeTime == BATTERY_LIFE_UNKNOWN ? -1 : static_cast<int32_t>(sps.BatteryLifeTime);
    }

    uint8_t net_kind = 0;
    uint8_t wifi_sig = 0;
    std::string net_name;
    std::string ipv4;
    query_network_status(net_kind, wifi_sig, net_name, ipv4);
    out_status->network_kind = net_kind;
    out_status->wifi_signal = wifi_sig;
    gg::copy_cstr(out_status->network_name, sizeof(out_status->network_name), net_name);
    gg::copy_cstr(out_status->ipv4, sizeof(out_status->ipv4), ipv4);

    float vol = 0.72f;
    uint8_t muted = 0;
    std::string devs_json;
    query_audio_status(vol, muted, devs_json);
    out_status->volume_level = vol;
    out_status->volume_muted = muted;
    gg::copy_cstr(out_status->audio_devices_json, sizeof(out_status->audio_devices_json), devs_json);

    wchar_t user_buf[128]{};
    DWORD user_len = static_cast<DWORD>(std::size(user_buf));
    if (GetUserNameW(user_buf, &user_len) && user_len > 1) {
      gg::copy_cstr(out_status->username, sizeof(out_status->username), gg::wide_to_utf8(user_buf));
    } else {
      gg::copy_cstr(out_status->username, sizeof(out_status->username), "User");
    }

    wchar_t time_fmt[64]{};
    if (GetLocaleInfoEx(LOCALE_NAME_USER_DEFAULT, LOCALE_SSHORTTIME, time_fmt, static_cast<int>(std::size(time_fmt))) >
        0) {
      out_status->os_prefers_24h = std::wcschr(time_fmt, L'H') != nullptr ? 1 : 0;
    }

    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_query_system_status");
  }
}

GgResult gg_set_master_volume(float level, uint8_t muted) {
  try {
    gg::ScopedComInit com;
    ComPtr<IMMDeviceEnumerator> enumr;
    HRESULT hr = CoCreateInstance(
        __uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumr));
    if (FAILED(hr) || !enumr) return gg::hr_err(hr, "IMMDeviceEnumerator failed");

    ComPtr<IMMDevice> dev;
    hr = enumr->GetDefaultAudioEndpoint(eRender, eMultimedia, &dev);
    if (FAILED(hr) || !dev) return gg::hr_err(hr, "GetDefaultAudioEndpoint failed");

    ComPtr<IAudioEndpointVolume> ep_vol;
    hr = dev->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, &ep_vol);
    if (FAILED(hr) || !ep_vol) return gg::hr_err(hr, "IAudioEndpointVolume activate failed");

    const float clamped = (std::max)(0.0f, (std::min)(1.0f, level));
    hr = ep_vol->SetMasterVolumeLevelScalar(clamped, nullptr);
    if (FAILED(hr)) return gg::hr_err(hr, "SetMasterVolumeLevelScalar failed");

    hr = ep_vol->SetMute(muted ? TRUE : FALSE, nullptr);
    if (FAILED(hr)) return gg::hr_err(hr, "SetMute failed");

    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_master_volume");
  }
}

GgResult gg_send_shortcut_to_hwnd(
    intptr_t hwnd_raw,
    uint8_t ctrl,
    uint8_t alt,
    uint8_t shift,
    uint8_t win,
    uint16_t vk_code) {
  HWND target = reinterpret_cast<HWND>(hwnd_raw);
  if (!target || !IsWindow(target)) {
    target = GetForegroundWindow();
  }
  if (!target || !IsWindow(target)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "no valid target window");
  }
  DWORD target_pid = 0;
  GetWindowThreadProcessId(target, &target_pid);
  if (target_pid == GetCurrentProcessId()) {
    return gg::err_result(ERROR_ACCESS_DENIED, "refusing to send synthetic shortcut to GGShell itself");
  }
  if (vk_code == 0) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "vk_code must be non-zero");
  }

  if (GetForegroundWindow() != target) {
    gg_activate_window(reinterpret_cast<intptr_t>(target));
  }

  std::vector<INPUT> inputs;
  auto push_key = [&](WORD vk, bool up) {
    INPUT inp{};
    inp.type = INPUT_KEYBOARD;
    inp.ki.wVk = vk;
    inp.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
    inputs.push_back(inp);
  };

  if (ctrl) push_key(VK_CONTROL, false);
  if (alt) push_key(VK_MENU, false);
  if (shift) push_key(VK_SHIFT, false);
  if (win) push_key(VK_LWIN, false);
  push_key(vk_code, false);
  push_key(vk_code, true);
  if (win) push_key(VK_LWIN, true);
  if (shift) push_key(VK_SHIFT, true);
  if (alt) push_key(VK_MENU, true);
  if (ctrl) push_key(VK_CONTROL, true);

  const UINT sent = SendInput(static_cast<UINT>(inputs.size()), inputs.data(), sizeof(INPUT));
  if (sent == 0) {
    return gg::win32_err(GetLastError(), "SendInput blocked (possible UIPI elevation mismatch)");
  }
  return gg::ok_result();
}

GgResult gg_window_command(intptr_t hwnd_raw, uint32_t cmd) {
  HWND hwnd = reinterpret_cast<HWND>(hwnd_raw);
  if (cmd == 3) {
    // Restore all minimized normal top-level windows (Show All).
    const DWORD self_pid = GetCurrentProcessId();
    EnumWindows(
        [](HWND w, LPARAM self) -> BOOL {
          if (!IsWindowVisible(w) || !IsIconic(w)) return TRUE;
          DWORD pid = 0;
          GetWindowThreadProcessId(w, &pid);
          if (pid == static_cast<DWORD>(self)) return TRUE;
          const LONG_PTR ex = GetWindowLongPtrW(w, GWL_EXSTYLE);
          if (ex & WS_EX_TOOLWINDOW) return TRUE;
          ShowWindowAsync(w, SW_RESTORE);
          return TRUE;
        },
        static_cast<LPARAM>(self_pid));
    return gg::ok_result();
  }

  if (!hwnd || !IsWindow(hwnd)) {
    return gg::err_result(ERROR_INVALID_WINDOW_HANDLE, "invalid target HWND");
  }
  switch (cmd) {
    case 0:
      ShowWindowAsync(hwnd, SW_MINIMIZE);
      return gg::ok_result();
    case 1:
      ShowWindowAsync(hwnd, IsZoomed(hwnd) ? SW_RESTORE : SW_MAXIMIZE);
      return gg::ok_result();
    case 2: {
      DWORD pid = 0;
      GetWindowThreadProcessId(hwnd, &pid);
      struct Collect {
        DWORD pid;
        std::vector<HWND> list;
      } ctx{pid, {}};
      EnumWindows(
          [](HWND w, LPARAM lp) -> BOOL {
            auto* c = reinterpret_cast<Collect*>(lp);
            if (!IsWindowVisible(w)) return TRUE;
            DWORD wpid = 0;
            GetWindowThreadProcessId(w, &wpid);
            if (wpid == c->pid) {
              const LONG_PTR ex = GetWindowLongPtrW(w, GWL_EXSTYLE);
              if (!(ex & WS_EX_TOOLWINDOW)) {
                c->list.push_back(w);
              }
            }
            return TRUE;
          },
          reinterpret_cast<LPARAM>(&ctx));
      for (auto it = ctx.list.rbegin(); it != ctx.list.rend(); ++it) {
        if (*it != hwnd) {
          SetWindowPos(*it, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
      }
      gg_activate_window(hwnd_raw);
      return gg::ok_result();
    }
    default:
      return gg::err_result(ERROR_INVALID_PARAMETER, "unknown window command");
  }
}

GgResult gg_enumerate_recent_items(GgRecentItem** out_items, uint32_t* out_count) {
  if (!out_items || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  *out_items = nullptr;
  *out_count = 0;

  try {
    gg::ScopedComInit com;
    PWSTR recent_dir = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_Recent, 0, nullptr, &recent_dir)) || !recent_dir) {
      return gg::ok_result();
    }
    const std::filesystem::path recent_path(recent_dir);
    CoTaskMemFree(recent_dir);

    struct Entry {
      std::wstring name;
      std::wstring target;
      int64_t mtime_ms;
    };
    std::vector<Entry> candidates;
    std::error_code ec;
    for (const auto& dir_ent : std::filesystem::directory_iterator(recent_path, ec)) {
      if (!dir_ent.is_regular_file(ec)) continue;
      const auto& p = dir_ent.path();
      if (_wcsicmp(p.extension().c_str(), L".lnk") != 0) continue;

      WIN32_FILE_ATTRIBUTE_DATA fad{};
      int64_t ms = 0;
      if (GetFileAttributesExW(p.c_str(), GetFileExInfoStandard, &fad)) {
        ULARGE_INTEGER ui{};
        ui.LowPart = fad.ftLastWriteTime.dwLowDateTime;
        ui.HighPart = fad.ftLastWriteTime.dwHighDateTime;
        ms = static_cast<int64_t>((ui.QuadPart > 116444736000000000ULL)
                                      ? ((ui.QuadPart - 116444736000000000ULL) / 10000ULL)
                                      : 0);
      }

      ComPtr<IShellLinkW> link;
      if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link)))) continue;
      ComPtr<IPersistFile> pf;
      if (FAILED(link.As(&pf)) || FAILED(pf->Load(p.c_str(), STGM_READ))) continue;

      wchar_t target[MAX_PATH * 2]{};
      if (FAILED(link->GetPath(target, static_cast<int>(std::size(target)), nullptr, SLGP_RAWPATH)) ||
          target[0] == L'\0') {
        continue;
      }
      if (!std::filesystem::exists(target, ec)) continue;

      candidates.push_back(Entry{p.stem().wstring(), target, ms});
    }

    std::sort(candidates.begin(), candidates.end(), [](const Entry& a, const Entry& b) {
      return a.mtime_ms > b.mtime_ms;
    });

    std::vector<GgRecentItem> list;
    std::unordered_set<std::wstring> seen_targets;
    for (const auto& c : candidates) {
      std::wstring lower = c.target;
      for (auto& ch : lower) ch = static_cast<wchar_t>(std::towlower(ch));
      if (!seen_targets.insert(lower).second) continue;

      GgRecentItem item{};
      gg::copy_cstr(item.label, sizeof(item.label), gg::wide_to_utf8(c.name));
      gg::copy_cstr(item.path, sizeof(item.path), gg::wide_to_utf8(c.target));
      item.is_app = lower.size() >= 4 && lower.rfind(L".exe") == lower.size() - 4 ? 1 : 0;
      item.modified_ms = c.mtime_ms;
      list.push_back(item);
      if (list.size() >= 10) break;
    }

    if (list.empty()) return gg::ok_result();

    auto* buf = static_cast<GgRecentItem*>(std::malloc(sizeof(GgRecentItem) * list.size()));
    if (!buf) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(buf, list.data(), sizeof(GgRecentItem) * list.size());
    *out_items = buf;
    *out_count = static_cast<uint32_t>(list.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_recent_items");
  }
}

void gg_free_recent_items(GgRecentItem* ptr) {
  std::free(ptr);
}

GgResult gg_open_system_action(const char* action_utf8, const char* arg_utf8) {
  if (!action_utf8 || action_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "empty action");
  }
  const std::string action(action_utf8);

  if (action == "about-pc") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:about", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "system-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "store") {
    ShellExecuteW(nullptr, L"open", L"ms-windows-store:", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "network-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:network-status", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "power-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:powersleep", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "sound-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:sound", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "bluetooth-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:bluetooth", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "display-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:display", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "show-desktop") {
    toggle_desktop_windows();
    return gg::ok_result();
  }
  if (action == "open-folder") {
    if (!arg_utf8 || arg_utf8[0] == '\0') {
      return gg::err_result(ERROR_INVALID_PARAMETER, "missing folder key");
    }
    const std::string key(arg_utf8);
    if (key == "applications") {
      ShellExecuteW(nullptr, L"open", L"explorer.exe", L"shell:AppsFolder", nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }
    if (key == "computer") {
      ShellExecuteW(nullptr, L"open", L"explorer.exe", L"shell:MyComputerFolder", nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }
    if (key == "network") {
      ShellExecuteW(nullptr, L"open", L"explorer.exe", L"shell:NetworkPlacesFolder", nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }
    if (key == "trash") {
      ShellExecuteW(nullptr, L"open", L"explorer.exe", L"shell:RecycleBinFolder", nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }

    KNOWNFOLDERID folder_id{};
    if (key == "home") folder_id = FOLDERID_Profile;
    else if (key == "desktop") folder_id = FOLDERID_Desktop;
    else if (key == "documents") folder_id = FOLDERID_Documents;
    else if (key == "downloads") folder_id = FOLDERID_Downloads;
    else {
      return gg::err_result(ERROR_INVALID_PARAMETER, "unsupported folder key");
    }

    gg::ScopedComInit com;
    PWSTR raw_path = nullptr;
    HRESULT hr = SHGetKnownFolderPath(folder_id, 0, nullptr, &raw_path);
    if (FAILED(hr) || !raw_path) {
      return gg::hr_err(hr, "SHGetKnownFolderPath failed");
    }
    std::wstring target(raw_path);
    CoTaskMemFree(raw_path);
    ShellExecuteW(nullptr, L"open", L"explorer.exe", target.c_str(), nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "open-path") {
    if (!arg_utf8 || arg_utf8[0] == '\0') {
      return gg::err_result(ERROR_INVALID_PARAMETER, "missing path argument");
    }
    const std::wstring wpath = gg::utf8_to_wide(arg_utf8);
    SHELLEXECUTEINFOW sei{};
    sei.cbSize = sizeof(sei);
    sei.fMask = SEE_MASK_FLAG_NO_UI;
    sei.lpVerb = L"open";
    sei.lpFile = wpath.c_str();
    sei.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&sei)) {
      return gg::win32_err(GetLastError(), "ShellExecuteExW open-path failed");
    }
    return gg::ok_result();
  }
  if (action == "lock") {
    if (!LockWorkStation()) {
      return gg::win32_err(GetLastError(), "LockWorkStation failed");
    }
    return gg::ok_result();
  }
  if (action == "sleep") {
    if (!SetSuspendState(FALSE, FALSE, FALSE)) {
      return gg::win32_err(GetLastError(), "SetSuspendState failed");
    }
    return gg::ok_result();
  }
  if (action == "logoff") {
    if (!ExitWindowsEx(EWX_LOGOFF, SHTDN_REASON_MAJOR_OTHER)) {
      return gg::win32_err(GetLastError(), "ExitWindowsEx(EWX_LOGOFF) failed");
    }
    return gg::ok_result();
  }
  if (action == "restart") {
    enable_shutdown_privilege();
    if (!ExitWindowsEx(EWX_REBOOT | EWX_FORCEIFHUNG, SHTDN_REASON_MAJOR_OTHER)) {
      return gg::win32_err(GetLastError(), "ExitWindowsEx(EWX_REBOOT) failed");
    }
    return gg::ok_result();
  }
  if (action == "shutdown") {
    enable_shutdown_privilege();
    if (!ExitWindowsEx(EWX_SHUTDOWN | EWX_POWEROFF | EWX_FORCEIFHUNG, SHTDN_REASON_MAJOR_OTHER)) {
      return gg::win32_err(GetLastError(), "ExitWindowsEx(EWX_SHUTDOWN) failed");
    }
    return gg::ok_result();
  }

  return gg::err_result(ERROR_INVALID_PARAMETER, "unknown system action");
}

}  // extern "C"
