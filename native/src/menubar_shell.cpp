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
#include <exdisp.h>
#include <powrprof.h>
#include <propvarutil.h>
#include <shellapi.h>
#include <shldisp.h>
#include <shlobj.h>
#include <shlwapi.h>
#include <shobjidl.h>
#include <wlanapi.h>
#include <wrl/client.h>

#include <algorithm>
#include <cmath>
#include <cwctype>
#include <filesystem>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using Microsoft::WRL::ComPtr;

namespace {

// Minimal COM interface for Windows 10/11 default audio endpoint switching (IPolicyConfig).
interface IPolicyConfig : public IUnknown {
 public:
  virtual HRESULT STDMETHODCALLTYPE GetMixFormat(PCWSTR, void**) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetDeviceFormat(PCWSTR, INT, void**) = 0;
  virtual HRESULT STDMETHODCALLTYPE ResetDeviceFormat(PCWSTR) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDeviceFormat(PCWSTR, void*, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetProcessingPeriod(PCWSTR, INT, PINT64, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetProcessingPeriod(PCWSTR, PINT64) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetShareMode(PCWSTR, void*) = 0;
  virtual HRESULT STDMETHODCALLTYPE GetPropertyValue(PCWSTR, const PROPERTYKEY&, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetPropertyValue(PCWSTR, const PROPERTYKEY&, PROPVARIANT*) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetDefaultEndpoint(PCWSTR wszDeviceId, ERole eRole) = 0;
  virtual HRESULT STDMETHODCALLTYPE SetEndpointVisibility(PCWSTR, INT) = 0;
};

constexpr CLSID kClsidPolicyConfigClient = {
    0x870af99c, 0x171d, 0x4f9e, {0xaf, 0x0d, 0xe6, 0x3d, 0xf4, 0x0c, 0x2b, 0xc9}};
constexpr IID kIidPolicyConfig = {
    0xf8679f50, 0x850a, 0x41cf, {0x9c, 0x72, 0x43, 0x0f, 0x29, 0x02, 0x90, 0xc8}};

// Minimal Win32 Bluetooth API structures for dynamic BluetoothAPIs.dll loading.
struct GgBluetoothFindRadioParams {
  DWORD dwSize;
};

struct GgBluetoothDeviceSearchParams {
  DWORD dwSize;
  BOOL fReturnAuthenticated;
  BOOL fReturnRemembered;
  BOOL fReturnUnknown;
  BOOL fReturnConnected;
  BOOL fIssueInquiry;
  UCHAR cTimeoutMultiplier;
  HANDLE hRadio;
};

struct GgBluetoothAddress {
  ULONGLONG ullLong;
};

struct GgBluetoothDeviceInfo {
  DWORD dwSize;
  GgBluetoothAddress Address;
  ULONG ulClassofDevice;
  BOOL fConnected;
  BOOL fRemembered;
  BOOL fAuthenticated;
  SYSTEMTIME stLastSeen;
  SYSTEMTIME stLastUsed;
  WCHAR szName[248];
};

// Minimal DXVA2 physical monitor structures for dynamic dxva2.dll loading.
struct GgPhysicalMonitor {
  HANDLE hPhysicalMonitor;
  WCHAR szPhysicalMonitorDescription[128];
};

struct GgLcdBrightness {
  UCHAR ucDisplayPolicy;
  UCHAR ucACBrightness;
  UCHAR ucDCBrightness;
};

constexpr DWORD kIoctlVideoQueryDisplayBrightness = 0x00230498;
constexpr DWORD kIoctlVideoSetDisplayBrightness = 0x0023049C;

struct DdcMonitorCache {
  using FnGetCount = BOOL(WINAPI*)(HMONITOR, DWORD*);
  using FnGetMons = BOOL(WINAPI*)(HMONITOR, DWORD, GgPhysicalMonitor*);
  using FnGetBright = BOOL(WINAPI*)(HANDLE, DWORD*, DWORD*, DWORD*);
  using FnSetBright = BOOL(WINAPI*)(HANDLE, DWORD);
  using FnDestroy = BOOL(WINAPI*)(DWORD, GgPhysicalMonitor*);

  std::mutex mtx;
  HMODULE dxva = nullptr;
  bool dxva_attempted = false;
  FnGetCount pCount = nullptr;
  FnGetMons pMons = nullptr;
  FnGetBright pGet = nullptr;
  FnSetBright pSet = nullptr;
  FnDestroy pDestroy = nullptr;

  HMONITOR mon = nullptr;
  std::vector<GgPhysicalMonitor> phys;
  DWORD min_b = 0;
  DWORD max_b = 0;
  bool has_last_set = false;
  uint8_t last_set_percent = 100;
  ULONGLONG last_set_tick_ms = 0;
  std::unordered_map<uintptr_t, ULONGLONG> unsupported_until;

  static uint8_t to_percent(DWORD val, DWORD min_val, DWORD max_val) noexcept {
    if (max_val <= min_val) return 100;
    const DWORD bounded = (std::max)(min_val, (std::min)(max_val, val));
    const double ratio = static_cast<double>(bounded - min_val) / static_cast<double>(max_val - min_val);
    return static_cast<uint8_t>((std::max)(0, (std::min)(100, static_cast<int>(std::lround(ratio * 100.0)))));
  }

  static DWORD to_hardware_value(uint8_t percent, DWORD min_val, DWORD max_val) noexcept {
    if (max_val <= min_val) return min_val;
    return min_val + static_cast<DWORD>(std::lround(
        (static_cast<double>(percent) / 100.0) * static_cast<double>(max_val - min_val)));
  }

  bool ensure_dxva() noexcept {
    if (!dxva_attempted) {
      dxva_attempted = true;
      dxva = LoadLibraryW(L"dxva2.dll");
      if (dxva) {
        pCount = reinterpret_cast<FnGetCount>(GetProcAddress(dxva, "GetNumberOfPhysicalMonitorsFromHMONITOR"));
        pMons = reinterpret_cast<FnGetMons>(GetProcAddress(dxva, "GetPhysicalMonitorsFromHMONITOR"));
        pGet = reinterpret_cast<FnGetBright>(GetProcAddress(dxva, "GetMonitorBrightness"));
        pSet = reinterpret_cast<FnSetBright>(GetProcAddress(dxva, "SetMonitorBrightness"));
        pDestroy = reinterpret_cast<FnDestroy>(GetProcAddress(dxva, "DestroyPhysicalMonitors"));
      }
    }
    return dxva != nullptr && pCount != nullptr && pMons != nullptr && pDestroy != nullptr;
  }

  void reset_monitors() noexcept {
    if (!phys.empty() && pDestroy != nullptr) {
      pDestroy(static_cast<DWORD>(phys.size()), phys.data());
    }
    phys.clear();
    mon = nullptr;
    min_b = 0;
    max_b = 0;
  }

  bool open_for_monitor(HMONITOR target_mon, DWORD* out_cur_b) {
    reset_monitors();
    if (!target_mon || !ensure_dxva() || !pGet) return false;
    DWORD num = 0;
    if (!pCount(target_mon, &num) || num == 0) return false;
    std::vector<GgPhysicalMonitor> next_phys(num);
    if (!pMons(target_mon, num, next_phys.data())) return false;

    DWORD next_min = 0, cur_b = 0, next_max = 0;
    if (!pGet(next_phys[0].hPhysicalMonitor, &next_min, &cur_b, &next_max) || next_max <= next_min) {
      pDestroy(num, next_phys.data());
      return false;
    }

    mon = target_mon;
    phys = std::move(next_phys);
    min_b = next_min;
    max_b = next_max;
    if (out_cur_b) *out_cur_b = cur_b;
    return true;
  }

  void query(uint8_t& out_supported, uint8_t& out_percent) {
    std::lock_guard<std::mutex> lock(mtx);
    HMONITOR target_mon = MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY);
    if (!target_mon) return;
    const uintptr_t mon_key = reinterpret_cast<uintptr_t>(target_mon);
    const ULONGLONG now_ms = GetTickCount64();

    // Avoid contending on the I2C/DDC bus right after a slider adjustment.
    if (has_last_set && mon == target_mon && !phys.empty() && max_b > min_b &&
        (now_ms - last_set_tick_ms) < 2500ULL) {
      out_supported = 1;
      out_percent = last_set_percent;
      return;
    }

    if (!ensure_dxva() || !pGet) return;

    if (mon == target_mon && !phys.empty() && max_b > min_b) {
      DWORD next_min = min_b, cur_b = 0, next_max = max_b;
      if (pGet(phys[0].hPhysicalMonitor, &next_min, &cur_b, &next_max) && next_max > next_min) {
        min_b = next_min;
        max_b = next_max;
        out_supported = 1;
        out_percent = to_percent(cur_b, min_b, max_b);
        return;
      }
      reset_monitors();
    }

    auto it = unsupported_until.find(mon_key);
    if (it != unsupported_until.end() && now_ms < it->second) {
      return;
    }

    DWORD cur_b = 0;
    if (open_for_monitor(target_mon, &cur_b)) {
      out_supported = 1;
      out_percent = to_percent(cur_b, min_b, max_b);
      unsupported_until.erase(mon_key);
      return;
    }

    unsupported_until[mon_key] = now_ms + 30000ULL;
  }

  bool set(uint8_t clamped) {
    std::lock_guard<std::mutex> lock(mtx);
    HMONITOR target_mon = MonitorFromPoint(POINT{0, 0}, MONITOR_DEFAULTTOPRIMARY);
    if (!target_mon || !ensure_dxva() || !pSet) return false;

    const bool was_warm = (mon == target_mon && !phys.empty() && max_b > min_b);
    DWORD cur_b = 0;
    if (!was_warm && !open_for_monitor(target_mon, &cur_b)) {
      return false;
    }

    auto write_once_with_turnaround_retry = [&](DWORD target_val) -> bool {
      if (pSet(phys[0].hPhysicalMonitor, target_val) != FALSE) {
        return true;
      }
      // Some DDC/CI monitors reject a SetVCP immediately after GetVCP (0xC0262582).
      Sleep(30);
      return pSet(phys[0].hPhysicalMonitor, target_val) != FALSE;
    };

    DWORD target_val = to_hardware_value(clamped, min_b, max_b);
    bool ok = write_once_with_turnaround_retry(target_val);

    if (!ok && was_warm) {
      if (open_for_monitor(target_mon, &cur_b)) {
        target_val = to_hardware_value(clamped, min_b, max_b);
        ok = write_once_with_turnaround_retry(target_val);
      }
    }

    if (ok) {
      has_last_set = true;
      last_set_percent = clamped;
      last_set_tick_ms = GetTickCount64();
      unsupported_until.erase(reinterpret_cast<uintptr_t>(target_mon));
    }
    return ok;
  }
};

DdcMonitorCache& ddc_cache() {
  // Intentionally leaked process-lifetime handle cache to avoid loader-lock cleanup on exit.
  static DdcMonitorCache* instance = new DdcMonitorCache();
  return *instance;
}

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

  // Dynamically probe wlanapi.dll once per process so machines without WLAN service never fail
  // and repeated status queries do not hammer the Windows loader lock.
  using FnWlanOpenHandle = DWORD(WINAPI*)(DWORD, PVOID, PDWORD, PHANDLE);
  using FnWlanCloseHandle = DWORD(WINAPI*)(HANDLE, PVOID);
  using FnWlanEnumInterfaces = DWORD(WINAPI*)(HANDLE, PVOID, PWLAN_INTERFACE_INFO_LIST*);
  using FnWlanQueryInterface =
      DWORD(WINAPI*)(HANDLE, const GUID*, WLAN_INTF_OPCODE, PVOID, PDWORD, PVOID*, PWLAN_OPCODE_VALUE_TYPE);
  using FnWlanFreeMemory = VOID(WINAPI*)(PVOID);

  struct WlanApiCache {
    HMODULE mod = nullptr;
    FnWlanOpenHandle pOpen = nullptr;
    FnWlanCloseHandle pClose = nullptr;
    FnWlanEnumInterfaces pEnum = nullptr;
    FnWlanQueryInterface pQuery = nullptr;
    FnWlanFreeMemory pFree = nullptr;
    WlanApiCache() {
      mod = LoadLibraryW(L"wlanapi.dll");
      if (mod) {
        pOpen = reinterpret_cast<FnWlanOpenHandle>(GetProcAddress(mod, "WlanOpenHandle"));
        pClose = reinterpret_cast<FnWlanCloseHandle>(GetProcAddress(mod, "WlanCloseHandle"));
        pEnum = reinterpret_cast<FnWlanEnumInterfaces>(GetProcAddress(mod, "WlanEnumInterfaces"));
        pQuery = reinterpret_cast<FnWlanQueryInterface>(GetProcAddress(mod, "WlanQueryInterface"));
        pFree = reinterpret_cast<FnWlanFreeMemory>(GetProcAddress(mod, "WlanFreeMemory"));
      }
    }
  };
  static const WlanApiCache wlan_api;

  if (wlan_api.pOpen && wlan_api.pClose && wlan_api.pEnum && wlan_api.pQuery && wlan_api.pFree) {
    DWORD neg_ver = 0;
    HANDLE client = nullptr;
    if (wlan_api.pOpen(2, nullptr, &neg_ver, &client) == ERROR_SUCCESS && client) {
      PWLAN_INTERFACE_INFO_LIST if_list = nullptr;
      if (wlan_api.pEnum(client, nullptr, &if_list) == ERROR_SUCCESS && if_list) {
        for (DWORD i = 0; i < if_list->dwNumberOfItems; ++i) {
          const auto& iface = if_list->InterfaceInfo[i];
          if (iface.isState != wlan_interface_state_connected) continue;
          DWORD data_size = 0;
          PWLAN_CONNECTION_ATTRIBUTES conn = nullptr;
          WLAN_OPCODE_VALUE_TYPE op_type = wlan_opcode_value_type_invalid;
          if (wlan_api.pQuery(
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
            wlan_api.pFree(conn);
            break;
          }
        }
        wlan_api.pFree(if_list);
      }
      wlan_api.pClose(client, nullptr);
    }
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
        float dev_vol = is_def ? out_level : 1.0f;
        bool dev_muted = is_def ? (out_muted != 0) : false;
        ComPtr<IAudioEndpointVolume> dev_ep;
        if (SUCCEEDED(dev->Activate(__uuidof(IAudioEndpointVolume), CLSCTX_ALL, nullptr, &dev_ep)) && dev_ep) {
          float s = 1.0f;
          if (SUCCEEDED(dev_ep->GetMasterVolumeLevelScalar(&s))) {
            dev_vol = (std::max)(0.0f, (std::min)(1.0f, s));
          }
          BOOL m = FALSE;
          if (SUCCEEDED(dev_ep->GetMute(&m))) {
            dev_muted = (m != FALSE);
          }
        }
        char vol_buf[24]{};
        std::snprintf(vol_buf, sizeof(vol_buf), "%.3f", static_cast<double>(dev_vol));

        if (!first) json += ",";
        first = false;
        json += "{\"id\":\"" + json_escape(gg::wide_to_utf8(dev_id_w)) + "\",";
        json += "\"name\":\"" + json_escape(friendly) + "\",";
        json += "\"isDefault\":";
        json += is_def ? "true" : "false";
        json += ",\"isMuted\":";
        json += dev_muted ? "true" : "false";
        json += ",\"volume\":";
        json += vol_buf;
        json += "}";
      }
      json += "]";
      if (json.size() < 1023) {
        out_devices_json = std::move(json);
      }
    }
  }
}

std::string format_hkl_hex(HKL hkl) {
  const uint64_t val = static_cast<uint64_t>(reinterpret_cast<uintptr_t>(hkl));
  char buf[32]{};
  std::snprintf(buf, sizeof(buf), "0x%llX", static_cast<unsigned long long>(val));
  return buf;
}

void describe_hkl(HKL hkl, std::string& out_code, std::string& out_name) {
  const LANGID lang_id = LOWORD(reinterpret_cast<uintptr_t>(hkl));
  const LCID lcid = MAKELCID(lang_id, SORT_DEFAULT);

  wchar_t iso[16]{};
  if (GetLocaleInfoW(lcid, LOCALE_SISO639LANGNAME, iso, static_cast<int>(std::size(iso))) > 0) {
    for (wchar_t& ch : iso) {
      if (ch == L'\0') break;
      ch = static_cast<wchar_t>(std::towupper(ch));
    }
    out_code = gg::wide_to_utf8(iso);
  }
  if (out_code.empty()) {
    out_code = "EN";
  } else if (out_code.size() > 3) {
    out_code.resize(2);
  }

  wchar_t lang_name[64]{};
  wchar_t country[16]{};
  GetLocaleInfoW(lcid, LOCALE_SENGLISHLANGUAGENAME, lang_name, static_cast<int>(std::size(lang_name)));
  GetLocaleInfoW(lcid, LOCALE_SISO3166CTRYNAME, country, static_cast<int>(std::size(country)));

  std::string base = lang_name[0] ? gg::wide_to_utf8(lang_name) : out_code;
  std::string ctry = country[0] ? gg::wide_to_utf8(country) : "";
  out_name = !ctry.empty() ? (base + " (" + ctry + ")") : base;
}

void query_input_source_status(
    std::string& out_code,
    std::string& out_name,
    std::string& out_json) {
  out_code = "EN";
  out_name = "English";
  out_json = "[]";

  HKL active_hkl = gg::resolve_foreground_keyboard_layout();

  describe_hkl(active_hkl, out_code, out_name);

  const int count = GetKeyboardLayoutList(0, nullptr);
  if (count <= 0) return;
  std::vector<HKL> list(static_cast<size_t>(count));
  const int got = GetKeyboardLayoutList(count, list.data());
  if (got <= 0) return;

  std::string json = "[";
  bool first = true;
  std::unordered_set<uintptr_t> seen;
  for (int i = 0; i < got; ++i) {
    const HKL h = list[static_cast<size_t>(i)];
    const uintptr_t raw = reinterpret_cast<uintptr_t>(h);
    if (!seen.insert(raw).second) continue;

    std::string code;
    std::string name;
    describe_hkl(h, code, name);
    const bool is_active = (h == active_hkl);
    const std::string entry =
        std::string(first ? "" : ",") +
        "{\"hkl\":\"" + format_hkl_hex(h) +
        "\",\"code\":\"" + json_escape(code) +
        "\",\"name\":\"" + json_escape(name) +
        "\",\"isActive\":" + (is_active ? "true" : "false") + "}";
    if (json.size() + entry.size() + 2 >= 1023) break;
    json += entry;
    first = false;
  }
  json += "]";
  out_json = std::move(json);
}

void query_bluetooth_status(
    uint8_t& out_available,
    uint8_t& out_enabled,
    std::string& out_devices_json) {
  out_available = 0;
  out_enabled = 0;
  out_devices_json = "[]";

  using FnFindFirstRadio = HANDLE(WINAPI*)(const GgBluetoothFindRadioParams*, HANDLE*);
  using FnFindRadioClose = BOOL(WINAPI*)(HANDLE);
  using FnFindFirstDevice = HANDLE(WINAPI*)(const GgBluetoothDeviceSearchParams*, GgBluetoothDeviceInfo*);
  using FnFindNextDevice = BOOL(WINAPI*)(HANDLE, GgBluetoothDeviceInfo*);
  using FnFindDeviceClose = BOOL(WINAPI*)(HANDLE);

  struct BluetoothApiCache {
    HMODULE mod = nullptr;
    FnFindFirstRadio pFindFirstRadio = nullptr;
    FnFindRadioClose pFindRadioClose = nullptr;
    FnFindFirstDevice pFindFirstDevice = nullptr;
    FnFindNextDevice pFindNextDevice = nullptr;
    FnFindDeviceClose pFindDeviceClose = nullptr;
    BluetoothApiCache() {
      mod = LoadLibraryW(L"BluetoothAPIs.dll");
      if (mod) {
        pFindFirstRadio = reinterpret_cast<FnFindFirstRadio>(GetProcAddress(mod, "BluetoothFindFirstRadio"));
        pFindRadioClose = reinterpret_cast<FnFindRadioClose>(GetProcAddress(mod, "BluetoothFindRadioClose"));
        pFindFirstDevice = reinterpret_cast<FnFindFirstDevice>(GetProcAddress(mod, "BluetoothFindFirstDevice"));
        pFindNextDevice = reinterpret_cast<FnFindNextDevice>(GetProcAddress(mod, "BluetoothFindNextDevice"));
        pFindDeviceClose = reinterpret_cast<FnFindDeviceClose>(GetProcAddress(mod, "BluetoothFindDeviceClose"));
      }
    }
  };
  static const BluetoothApiCache bt_api;
  if (!bt_api.mod) return;

  if (bt_api.pFindFirstRadio && bt_api.pFindRadioClose) {
    GgBluetoothFindRadioParams params{};
    params.dwSize = sizeof(params);
    HANDLE radio = nullptr;
    HANDLE find_radio = bt_api.pFindFirstRadio(&params, &radio);
    if (find_radio) {
      out_available = 1;
      out_enabled = 1;

      struct BtDev {
        std::string name;
        bool connected;
        std::string addr;
      };
      std::vector<BtDev> devs;
      if (bt_api.pFindFirstDevice && bt_api.pFindNextDevice && bt_api.pFindDeviceClose) {
        GgBluetoothDeviceSearchParams sp{};
        sp.dwSize = sizeof(sp);
        sp.fReturnAuthenticated = TRUE;
        sp.fReturnRemembered = TRUE;
        sp.fReturnConnected = TRUE;
        sp.fReturnUnknown = FALSE;
        sp.fIssueInquiry = FALSE;
        sp.cTimeoutMultiplier = 0;
        sp.hRadio = radio;

        GgBluetoothDeviceInfo info{};
        info.dwSize = sizeof(info);
        HANDLE find_dev = bt_api.pFindFirstDevice(&sp, &info);
        if (find_dev) {
          do {
            std::string dev_name = info.szName[0] ? gg::wide_to_utf8(info.szName) : "Bluetooth Device";
            char addr_buf[24]{};
            const ULONGLONG a = info.Address.ullLong;
            std::snprintf(
                addr_buf,
                sizeof(addr_buf),
                "%02X:%02X:%02X:%02X:%02X:%02X",
                static_cast<unsigned>((a >> 40) & 0xFF),
                static_cast<unsigned>((a >> 32) & 0xFF),
                static_cast<unsigned>((a >> 24) & 0xFF),
                static_cast<unsigned>((a >> 16) & 0xFF),
                static_cast<unsigned>((a >> 8) & 0xFF),
                static_cast<unsigned>(a & 0xFF));
            devs.push_back(BtDev{std::move(dev_name), info.fConnected != FALSE, addr_buf});
            if (devs.size() >= 12) break;
            ZeroMemory(&info, sizeof(info));
            info.dwSize = sizeof(info);
          } while (bt_api.pFindNextDevice(find_dev, &info));
          bt_api.pFindDeviceClose(find_dev);
        }
      }

      std::stable_sort(devs.begin(), devs.end(), [](const BtDev& a, const BtDev& b) {
        return a.connected && !b.connected;
      });

      std::string json = "[";
      bool first = true;
      for (size_t i = 0; i < (std::min)(devs.size(), size_t(6)); ++i) {
        const auto& d = devs[i];
        const std::string entry =
            std::string(first ? "" : ",") +
            "{\"name\":\"" + json_escape(d.name) +
            "\",\"connected\":" + (d.connected ? "true" : "false") +
            ",\"address\":\"" + json_escape(d.addr) + "\"}";
        if (json.size() + entry.size() + 2 >= 1023) break;
        json += entry;
        first = false;
      }
      json += "]";
      out_devices_json = std::move(json);

      if (radio) CloseHandle(radio);
      bt_api.pFindRadioClose(find_radio);
    }
  }
}

void query_display_brightness(uint8_t& out_supported, uint8_t& out_percent) {
  out_supported = 0;
  out_percent = 100;

  // 1. Fast internal laptop panel brightness via \\.\LCD IOCTL
  gg::UniqueHandle lcd(CreateFileW(
      L"\\\\.\\LCD",
      GENERIC_READ | GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE,
      nullptr,
      OPEN_EXISTING,
      0,
      nullptr));
  if (lcd.valid()) {
    GgLcdBrightness b{};
    DWORD ret = 0;
    if (DeviceIoControl(
            lcd.h,
            kIoctlVideoQueryDisplayBrightness,
            nullptr,
            0,
            &b,
            sizeof(b),
            &ret,
            nullptr)) {
      SYSTEM_POWER_STATUS sps{};
      const bool on_ac = GetSystemPowerStatus(&sps) && sps.ACLineStatus == 1;
      const UCHAR val = on_ac ? b.ucACBrightness : b.ucDCBrightness;
      out_supported = 1;
      out_percent = static_cast<uint8_t>((std::min)(100, static_cast<int>(val)));
      return;
    }
  }

  // 2. Cached DDC/CI physical monitor brightness via dxva2.dll (avoids per-call handle open/GetVCP overhead).
  ddc_cache().query(out_supported, out_percent);
}

uint8_t query_nearby_share_mode() noexcept {
  DWORD val = 0;
  DWORD sz = sizeof(val);
  if (RegGetValueW(
          HKEY_CURRENT_USER,
          L"Software\\Microsoft\\Windows\\CurrentVersion\\CDP",
          L"NearShareChannelUserAuthzPolicy",
          RRF_RT_REG_DWORD,
          nullptr,
          &val,
          &sz) == ERROR_SUCCESS) {
    if (val == 2) return 2;
    if (val == 1) return 1;
  }
  return 0;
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

bool is_large_borderless_window(HWND w, LONG_PTR style, const RECT& rc) noexcept {
  if ((style & WS_POPUP) == 0 || (style & WS_CHILD) != 0) {
    return false;
  }
  HMONITOR hmon = MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST);
  if (!hmon) return false;
  MONITORINFO mi{};
  mi.cbSize = sizeof(mi);
  if (!GetMonitorInfoW(hmon, &mi)) return false;
  const int32_t ww = rc.right - rc.left;
  const int32_t wh = rc.bottom - rc.top;
  const int32_t mw = mi.rcMonitor.right - mi.rcMonitor.left;
  const int32_t mh = mi.rcMonitor.bottom - mi.rcMonitor.top;
  return mw > 0 && mh > 0 && ww >= (mw * 3) / 4 && wh >= (mh * 3) / 4;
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
  const LONG_PTR style = GetWindowLongPtrW(w, GWL_STYLE);
  const bool large_borderless = is_large_borderless_window(w, style, rc);
  if (GetWindowTextLengthW(w) == 0 && !is_uwp_frame && !large_borderless) {
    return false;
  }
  if ((style & WS_MINIMIZEBOX) == 0 && !is_uwp_frame && !large_borderless) {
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

bool invoke_shell_toggle_desktop() noexcept {
  gg::ScopedComInit com;
  Microsoft::WRL::ComPtr<IShellDispatch4> shell_disp;
  const HRESULT hr = CoCreateInstance(
      CLSID_Shell, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&shell_disp));
  if (FAILED(hr) || !shell_disp) {
    return false;
  }
  return SUCCEEDED(shell_disp->ToggleDesktop());
}

void toggle_desktop_windows() {
  static std::mutex s_mtx;
  static std::vector<HWND> s_minimized;
  static bool s_used_shell_toggle = false;

  std::vector<HWND> to_restore;
  bool use_shell_toggle_restore = false;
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
      bool need_shell_toggle = false;
      for (HWND w : s_minimized) {
        const LONG_PTR st = GetWindowLongPtrW(w, GWL_STYLE);
        if ((st & WS_MINIMIZEBOX) == 0) {
          need_shell_toggle = true;
          break;
        }
        DWORD pid = 0;
        GetWindowThreadProcessId(w, &pid);
        if (pid != 0) {
          gg::UniqueHandle proc(OpenProcess(PROCESS_SET_INFORMATION, FALSE, pid));
          if (!proc.valid()) {
            need_shell_toggle = true;
            break;
          }
        }
      }

      const bool has_shell = gg::find_explorer_shell_tray_hwnd() != nullptr;
      s_used_shell_toggle = has_shell && need_shell_toggle && invoke_shell_toggle_desktop();
      if (s_used_shell_toggle) {
        Sleep(35);
      }
      for (HWND w : s_minimized) {
        if (!IsWindow(w) || IsIconic(w)) continue;
        const LONG_PTR st = GetWindowLongPtrW(w, GWL_STYLE);
        ShowWindowAsync(w, (st & WS_MINIMIZEBOX) ? SW_MINIMIZE : SW_FORCEMINIMIZE);
        if (!IsIconic(w) && (st & WS_MINIMIZEBOX) == 0) {
          ShowWindowAsync(w, SW_MINIMIZE);
        }
      }
      return;
    }
    if (!s_minimized.empty()) {
      to_restore = std::move(s_minimized);
      s_minimized.clear();
      use_shell_toggle_restore = s_used_shell_toggle;
      s_used_shell_toggle = false;
    }
  }

  if (use_shell_toggle_restore) {
    invoke_shell_toggle_desktop();
    Sleep(35);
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

namespace gg {

HKL resolve_foreground_keyboard_layout(HWND* out_focus_hwnd) noexcept {
  HWND fg = GetForegroundWindow();
  DWORD fg_tid = fg ? GetWindowThreadProcessId(fg, nullptr) : 0;
  HWND focus_hwnd = fg;
  DWORD resolved_tid = fg_tid;

  if (fg_tid != 0) {
    GUITHREADINFO gti{};
    gti.cbSize = sizeof(gti);
    if (GetGUIThreadInfo(fg_tid, &gti)) {
      HWND cand = gti.hwndFocus ? gti.hwndFocus : gti.hwndActive;
      if (cand && IsWindow(cand)) {
        focus_hwnd = cand;
        const DWORD cand_tid = GetWindowThreadProcessId(cand, nullptr);
        if (cand_tid != 0) {
          resolved_tid = cand_tid;
        }
      }
    }
    if (fg && (!focus_hwnd || focus_hwnd == fg)) {
      HWND core = FindWindowExW(fg, nullptr, L"Windows.UI.Core.CoreWindow", nullptr);
      if (core && IsWindow(core)) {
        const DWORD core_tid = GetWindowThreadProcessId(core, nullptr);
        if (core_tid != 0) {
          focus_hwnd = core;
          resolved_tid = core_tid;
        }
      }
    }
  }

  if (out_focus_hwnd) {
    *out_focus_hwnd = focus_hwnd ? focus_hwnd : fg;
  }
  HKL hkl = resolved_tid ? GetKeyboardLayout(resolved_tid) : nullptr;
  if (!hkl && fg_tid) {
    hkl = GetKeyboardLayout(fg_tid);
  }
  if (!hkl) {
    hkl = GetKeyboardLayout(0);
  }
  return hkl;
}

}  // namespace gg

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

    std::string input_code;
    std::string input_name;
    std::string input_json;
    query_input_source_status(input_code, input_name, input_json);
    gg::copy_cstr(out_status->input_source_code, sizeof(out_status->input_source_code), input_code);
    gg::copy_cstr(out_status->input_source_name, sizeof(out_status->input_source_name), input_name);
    gg::copy_cstr(out_status->input_sources_json, sizeof(out_status->input_sources_json), input_json);

    uint8_t bt_avail = 0;
    uint8_t bt_enabled = 0;
    std::string bt_json;
    query_bluetooth_status(bt_avail, bt_enabled, bt_json);
    out_status->bluetooth_available = bt_avail;
    out_status->bluetooth_enabled = bt_enabled;
    gg::copy_cstr(out_status->bluetooth_devices_json, sizeof(out_status->bluetooth_devices_json), bt_json);

    uint8_t bright_sup = 0;
    uint8_t bright_pct = 100;
    query_display_brightness(bright_sup, bright_pct);
    out_status->brightness_supported = bright_sup;
    out_status->brightness_percent = bright_pct;

    uint8_t m_active = 0;
    uint8_t m_playing = 0;
    std::string m_title;
    std::string m_artist;
    std::string m_app;
    gg::query_media_status_internal(m_active, m_playing, m_title, m_artist, m_app);
    out_status->media_active = m_active;
    out_status->media_playing = m_playing;
    gg::copy_cstr(out_status->media_title, sizeof(out_status->media_title), m_title);
    gg::copy_cstr(out_status->media_artist, sizeof(out_status->media_artist), m_artist);
    gg::copy_cstr(out_status->media_app, sizeof(out_status->media_app), m_app);
    out_status->nearby_share_mode = query_nearby_share_mode();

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

GgResult gg_set_default_audio_device(const char* device_id_utf8) {
  if (!device_id_utf8 || device_id_utf8[0] == '\0') {
    return gg::err_result(ERROR_INVALID_PARAMETER, "device_id is empty");
  }
  try {
    gg::ScopedComInit com;
    const std::wstring wide_id = gg::utf8_to_wide(device_id_utf8);
    if (wide_id.empty()) {
      return gg::err_result(ERROR_INVALID_PARAMETER, "invalid device_id");
    }
    ComPtr<IPolicyConfig> policy;
    HRESULT hr = CoCreateInstance(
        kClsidPolicyConfigClient, nullptr, CLSCTX_ALL, kIidPolicyConfig, reinterpret_cast<void**>(policy.GetAddressOf()));
    if (FAILED(hr) || !policy) {
      return gg::hr_err(hr, "CPolicyConfigClient CoCreateInstance failed");
    }
    hr = policy->SetDefaultEndpoint(wide_id.c_str(), eConsole);
    if (FAILED(hr)) return gg::hr_err(hr, "SetDefaultEndpoint(eConsole) failed");
    (void)policy->SetDefaultEndpoint(wide_id.c_str(), eMultimedia);
    (void)policy->SetDefaultEndpoint(wide_id.c_str(), eCommunications);
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_set_default_audio_device");
  }
}

GgResult gg_set_keyboard_layout(intptr_t target_hwnd, uint64_t hkl_value) {
  if (hkl_value == 0) {
    return gg::err_result(ERROR_INVALID_PARAMETER, "hkl_value must be non-zero");
  }
  HWND target = reinterpret_cast<HWND>(target_hwnd);
  if (!target || !IsWindow(target)) {
    target = GetForegroundWindow();
  }
  const HKL hkl = reinterpret_cast<HKL>(static_cast<uintptr_t>(hkl_value));
  ActivateKeyboardLayout(hkl, KLF_SETFORPROCESS);
  if (target && IsWindow(target)) {
    HWND focus_child = nullptr;
    const DWORD target_tid = GetWindowThreadProcessId(target, nullptr);
    if (target_tid != 0) {
      GUITHREADINFO gti{};
      gti.cbSize = sizeof(gti);
      if (GetGUIThreadInfo(target_tid, &gti) && gti.hwndFocus && IsWindow(gti.hwndFocus)) {
        focus_child = gti.hwndFocus;
      }
    }
    if (!focus_child) {
      HWND core = FindWindowExW(target, nullptr, L"Windows.UI.Core.CoreWindow", nullptr);
      if (core && IsWindow(core)) {
        focus_child = core;
      }
    }
    PostMessageW(target, WM_INPUTLANGCHANGEREQUEST, 0, static_cast<LPARAM>(hkl_value));
    if (focus_child && focus_child != target) {
      PostMessageW(focus_child, WM_INPUTLANGCHANGEREQUEST, 0, static_cast<LPARAM>(hkl_value));
    }
  }
  return gg::ok_result();
}

GgResult gg_set_display_brightness(uint8_t percent) {
  const uint8_t clamped = (std::min)(static_cast<uint8_t>(100), percent);

  gg::UniqueHandle lcd(CreateFileW(
      L"\\\\.\\LCD",
      GENERIC_READ | GENERIC_WRITE,
      FILE_SHARE_READ | FILE_SHARE_WRITE,
      nullptr,
      OPEN_EXISTING,
      0,
      nullptr));
  if (lcd.valid()) {
    GgLcdBrightness b{};
    b.ucDisplayPolicy = 3;  // both AC and DC
    b.ucACBrightness = clamped;
    b.ucDCBrightness = clamped;
    DWORD ret = 0;
    if (DeviceIoControl(
            lcd.h,
            kIoctlVideoSetDisplayBrightness,
            &b,
            sizeof(b),
            nullptr,
            0,
            &ret,
            nullptr)) {
      return gg::ok_result();
    }
  }

  if (ddc_cache().set(clamped)) {
    return gg::ok_result();
  }
  return gg::err_result(ERROR_NOT_SUPPORTED, "display does not support brightness control");
}

GgResult gg_media_control(uint32_t action) {
  return gg::media_control_internal(action);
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

  if (gg::is_game_dock_overlay_active()) {
    gg_set_game_dock_overlay(0, 0, 0);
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
  if (gg::is_game_dock_overlay_active()) {
    gg_set_game_dock_overlay(0, 0, 0);
  }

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
    case 4:   // tile-fill
    case 5:   // tile-center
    case 6:   // tile-left
    case 7:   // tile-right
    case 8:   // tile-top
    case 9:   // tile-bottom
    case 10:  // tile-top-left
    case 11:  // tile-top-right
    case 12:  // tile-bottom-left
    case 13:  // tile-bottom-right
    {
      if (IsZoomed(hwnd) || IsIconic(hwnd)) {
        ShowWindow(hwnd, SW_RESTORE);
      }
      HMONITOR mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
      MONITORINFO mi{};
      mi.cbSize = sizeof(mi);
      if (!mon || !GetMonitorInfoW(mon, &mi)) {
        return gg::win32_err(GetLastError(), "GetMonitorInfoW failed");
      }
      const RECT work = mi.rcWork;
      const int work_w = (std::max)(320L, work.right - work.left);
      const int work_h = (std::max)(240L, work.bottom - work.top);
      const int half_w = work_w / 2;
      const int half_h = work_h / 2;

      RECT target_rc = work;
      switch (cmd) {
        case 4:  // tile-fill
          target_rc = work;
          break;
        case 5: {  // tile-center
          RECT cur_rc{};
          GetWindowRect(hwnd, &cur_rc);
          const int cur_w = (std::max)(320L, (std::min)(static_cast<LONG>(work_w * 0.85), cur_rc.right - cur_rc.left));
          const int cur_h = (std::max)(240L, (std::min)(static_cast<LONG>(work_h * 0.85), cur_rc.bottom - cur_rc.top));
          target_rc.left = work.left + (work_w - cur_w) / 2;
          target_rc.top = work.top + (work_h - cur_h) / 2;
          target_rc.right = target_rc.left + cur_w;
          target_rc.bottom = target_rc.top + cur_h;
          break;
        }
        case 6:  // tile-left
          target_rc = {work.left, work.top, work.left + half_w, work.bottom};
          break;
        case 7:  // tile-right
          target_rc = {work.left + half_w, work.top, work.right, work.bottom};
          break;
        case 8:  // tile-top
          target_rc = {work.left, work.top, work.right, work.top + half_h};
          break;
        case 9:  // tile-bottom
          target_rc = {work.left, work.top + half_h, work.right, work.bottom};
          break;
        case 10:  // tile-top-left
          target_rc = {work.left, work.top, work.left + half_w, work.top + half_h};
          break;
        case 11:  // tile-top-right
          target_rc = {work.left + half_w, work.top, work.right, work.top + half_h};
          break;
        case 12:  // tile-bottom-left
          target_rc = {work.left, work.top + half_h, work.left + half_w, work.bottom};
          break;
        case 13:  // tile-bottom-right
          target_rc = {work.left + half_w, work.top + half_h, work.right, work.bottom};
          break;
      }

      // Compensate for Windows 11 invisible DWM shadow/resize border so tiled edges flush cleanly.
      RECT win_rc{}, frame_rc{};
      int pad_l = 0, pad_t = 0, pad_r = 0, pad_b = 0;
      if (GetWindowRect(hwnd, &win_rc) &&
          SUCCEEDED(DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &frame_rc, sizeof(frame_rc)))) {
        pad_l = frame_rc.left - win_rc.left;
        pad_t = frame_rc.top - win_rc.top;
        pad_r = win_rc.right - frame_rc.right;
        pad_b = win_rc.bottom - frame_rc.bottom;
      }

      const int x = target_rc.left - pad_l;
      const int y = target_rc.top - pad_t;
      const int w = (target_rc.right - target_rc.left) + pad_l + pad_r;
      const int h = (target_rc.bottom - target_rc.top) + pad_t + pad_b;
      SetWindowPos(hwnd, nullptr, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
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

    struct LnkFile {
      std::filesystem::path path;
      std::wstring name;
      int64_t mtime_ms;
    };
    std::vector<LnkFile> lnk_files;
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
      lnk_files.push_back(LnkFile{p, p.stem().wstring(), ms});
    }

    std::sort(lnk_files.begin(), lnk_files.end(), [](const LnkFile& a, const LnkFile& b) {
      return a.mtime_ms > b.mtime_ms;
    });

    struct Entry {
      std::wstring name;
      std::wstring target;
      int64_t mtime_ms;
    };
    std::vector<Entry> candidates;
    const size_t inspect_limit = (std::min)(lnk_files.size(), size_t(32));
    for (size_t i = 0; i < inspect_limit; ++i) {
      const auto& lf = lnk_files[i];
      ComPtr<IShellLinkW> link;
      if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link)))) continue;
      ComPtr<IPersistFile> pf;
      if (FAILED(link.As(&pf)) || FAILED(pf->Load(lf.path.c_str(), STGM_READ))) continue;

      wchar_t target[MAX_PATH * 2]{};
      if (FAILED(link->GetPath(target, static_cast<int>(std::size(target)), nullptr, SLGP_RAWPATH)) ||
          target[0] == L'\0') {
        continue;
      }
      // Never block the Menu Bar on offline SMB/UNC shares or unmapped network drives.
      if (target[0] == L'\\' && target[1] == L'\\') continue;
      if (std::iswalpha(target[0]) && target[1] == L':' && (target[2] == L'\\' || target[2] == L'/')) {
        wchar_t root[4]{target[0], L':', L'\\', L'\0'};
        const UINT drive_type = GetDriveTypeW(root);
        if (drive_type == DRIVE_REMOTE || drive_type == DRIVE_NO_ROOT_DIR) continue;
      }
      if (GetFileAttributesW(target) == INVALID_FILE_ATTRIBUTES) continue;

      candidates.push_back(Entry{lf.name, target, lf.mtime_ms});
    }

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

namespace {

bool is_explorer_cabinet_window(HWND hwnd) {
  if (!hwnd || !IsWindow(hwnd)) return false;
  wchar_t cls[64]{};
  const int len = GetClassNameW(hwnd, cls, static_cast<int>(std::size(cls)));
  if (len <= 0) return false;
  return _wcsicmp(cls, L"CabinetWClass") == 0 || _wcsicmp(cls, L"ExploreWClass") == 0;
}

int64_t current_unix_ms() {
  FILETIME ft{};
  GetSystemTimeAsFileTime(&ft);
  ULARGE_INTEGER ui{};
  ui.LowPart = ft.dwLowDateTime;
  ui.HighPart = ft.dwHighDateTime;
  if (ui.QuadPart <= 116444736000000000ULL) return 0;
  return static_cast<int64_t>((ui.QuadPart - 116444736000000000ULL) / 10000ULL);
}

std::wstring normalize_folder_path(std::wstring p) {
  while (p.size() > 3 && (p.back() == L'\\' || p.back() == L'/')) {
    p.pop_back();
  }
  if (p.size() == 2 && p[1] == L':') {
    p.push_back(L'\\');
  }
  return p;
}

bool extract_browser_folder_path(
    IWebBrowserApp* browser,
    HWND expected_active_tab,
    std::wstring& out_path) {
  out_path.clear();
  if (!browser) return false;

  ComPtr<IServiceProvider> sp;
  if (SUCCEEDED(browser->QueryInterface(IID_PPV_ARGS(&sp))) && sp) {
    ComPtr<IShellBrowser> shell_browser;
    if (SUCCEEDED(sp->QueryService(SID_STopLevelBrowser, IID_PPV_ARGS(&shell_browser))) && shell_browser) {
      if (expected_active_tab != nullptr) {
        HWND tab_hwnd = nullptr;
        if (SUCCEEDED(shell_browser->GetWindow(&tab_hwnd)) &&
            tab_hwnd != nullptr &&
            tab_hwnd != expected_active_tab) {
          return false;
        }
      }

      ComPtr<IShellView> shell_view;
      if (SUCCEEDED(shell_browser->QueryActiveShellView(&shell_view)) && shell_view) {
        ComPtr<IFolderView> folder_view;
        if (SUCCEEDED(shell_view.As(&folder_view)) && folder_view) {
          ComPtr<IPersistFolder2> persist_folder;
          if (SUCCEEDED(folder_view->GetFolder(IID_PPV_ARGS(&persist_folder))) && persist_folder) {
            LPITEMIDLIST pidl = nullptr;
            if (SUCCEEDED(persist_folder->GetCurFolder(&pidl)) && pidl) {
              wchar_t path_buf[MAX_PATH * 2]{};
              const BOOL ok = SHGetPathFromIDListW(pidl, path_buf);
              CoTaskMemFree(pidl);
              if (ok && path_buf[0] != L'\0') {
                out_path = path_buf;
                return true;
              }
            }
          }
        }
      }
    }
  }

  BSTR url_bstr = nullptr;
  if (SUCCEEDED(browser->get_LocationURL(&url_bstr)) && url_bstr) {
    wchar_t path_buf[MAX_PATH * 2]{};
    DWORD cap = static_cast<DWORD>(std::size(path_buf));
    const HRESULT hr = PathCreateFromUrlW(url_bstr, path_buf, &cap, 0);
    SysFreeString(url_bstr);
    if (SUCCEEDED(hr) && path_buf[0] != L'\0') {
      out_path = path_buf;
      return true;
    }
  }
  return false;
}

}  // namespace

GgResult gg_enumerate_open_explorer_folders(
    intptr_t focus_hwnd_raw,
    GgRecentItem** out_items,
    uint32_t* out_count) {
  if (!out_items || !out_count) return gg::err_result(ERROR_INVALID_PARAMETER, "null output parameter");
  *out_items = nullptr;
  *out_count = 0;

  try {
    HWND focus = nullptr;
    if (focus_hwnd_raw != 0) {
      focus = (focus_hwnd_raw == -1)
                  ? GetForegroundWindow()
                  : reinterpret_cast<HWND>(focus_hwnd_raw);
      if (focus) {
        if (HWND root = GetAncestor(focus, GA_ROOT)) {
          focus = root;
        }
      }
      if (!is_explorer_cabinet_window(focus)) {
        return gg::ok_result();
      }
    }

    gg::ScopedComInit com(COINIT_APARTMENTTHREADED);
    ComPtr<IShellWindows> shell_windows;
    if (FAILED(CoCreateInstance(CLSID_ShellWindows, nullptr, CLSCTX_ALL, IID_PPV_ARGS(&shell_windows))) ||
        !shell_windows) {
      return gg::ok_result();
    }

    long count = 0;
    if (FAILED(shell_windows->get_Count(&count)) || count <= 0) {
      return gg::ok_result();
    }

    std::vector<std::wstring> paths;
    std::unordered_set<std::wstring> seen_lower;
    auto push_path = [&](const std::wstring& raw, bool front) {
      std::error_code ec;
      if (raw.empty() || !std::filesystem::is_directory(raw, ec)) return;
      std::wstring norm = normalize_folder_path(raw);
      std::wstring lower = norm;
      for (auto& ch : lower) ch = static_cast<wchar_t>(std::towlower(ch));
      if (!seen_lower.insert(lower).second) return;
      if (front) {
        paths.insert(paths.begin(), std::move(norm));
      } else {
        paths.push_back(std::move(norm));
      }
    };

    const HWND fg_hwnd = GetForegroundWindow();
    auto collect_pass = [&](bool use_active_tab_filter) {
      for (long i = 0; i < count; ++i) {
        VARIANT idx{};
        idx.vt = VT_I4;
        idx.lVal = i;
        ComPtr<IDispatch> disp;
        if (FAILED(shell_windows->Item(idx, &disp)) || !disp) continue;

        ComPtr<IWebBrowserApp> browser;
        if (FAILED(disp.As(&browser)) || !browser) continue;

        SHANDLE_PTR b_hwnd_raw = 0;
        if (FAILED(browser->get_HWND(&b_hwnd_raw)) || b_hwnd_raw == 0) continue;
        HWND b_hwnd = reinterpret_cast<HWND>(b_hwnd_raw);

        if (focus != nullptr) {
          if (b_hwnd != focus) continue;
        } else if (!is_explorer_cabinet_window(b_hwnd)) {
          continue;
        }

        HWND active_tab = use_active_tab_filter
                              ? FindWindowExW(b_hwnd, nullptr, L"ShellTabWindowClass", nullptr)
                              : nullptr;
        std::wstring folder_path;
        if (!extract_browser_folder_path(browser.Get(), active_tab, folder_path)) {
          continue;
        }
        push_path(folder_path, focus == nullptr && b_hwnd == fg_hwnd);
      }
    };

    collect_pass(true);
    if (focus != nullptr && paths.empty()) {
      collect_pass(false);
    }

    if (paths.empty()) {
      return gg::ok_result();
    }

    const int64_t now_ms = current_unix_ms();
    std::vector<GgRecentItem> list;
    const size_t limit = (std::min<size_t>)(paths.size(), 16);
    list.reserve(limit);
    for (size_t i = 0; i < limit; ++i) {
      const std::wstring& norm = paths[i];
      std::filesystem::path fp(norm);
      std::wstring leaf = fp.filename().wstring();
      if (leaf.empty()) {
        leaf = norm;
        while (leaf.size() > 2 && (leaf.back() == L'\\' || leaf.back() == L'/')) {
          leaf.pop_back();
        }
      }
      GgRecentItem item{};
      gg::copy_cstr(item.label, sizeof(item.label), gg::wide_to_utf8(leaf));
      gg::copy_cstr(item.path, sizeof(item.path), gg::wide_to_utf8(norm));
      item.is_app = 0;
      item.modified_ms = now_ms - static_cast<int64_t>(i);
      list.push_back(item);
    }

    auto* buf = static_cast<GgRecentItem*>(std::malloc(sizeof(GgRecentItem) * list.size()));
    if (!buf) return gg::err_result(ERROR_OUTOFMEMORY, "malloc failed");
    std::memcpy(buf, list.data(), sizeof(GgRecentItem) * list.size());
    *out_items = buf;
    *out_count = static_cast<uint32_t>(list.size());
    return gg::ok_result();
  } catch (const std::exception& ex) {
    return gg::err_result(-1, ex.what());
  } catch (...) {
    return gg::err_result(-1, "unknown error in gg_enumerate_open_explorer_folders");
  }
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
  if (action == "system-info") {
    ShellExecuteW(nullptr, L"open", L"msinfo32.exe", nullptr, nullptr, SW_SHOWNORMAL);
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
  if (action == "keyboard-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:typing", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "datetime-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:dateandtime", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "nearby-share") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:nearbysharing", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "focus-settings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:quiethours", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "screen-mirroring") {
    ShellExecuteW(nullptr, L"open", L"DisplaySwitch.exe", nullptr, nullptr, SW_SHOWNORMAL);
    return gg::ok_result();
  }
  if (action == "task-view") {
    INPUT inputs[4]{};
    inputs[0].type = INPUT_KEYBOARD;
    inputs[0].ki.wVk = VK_LWIN;
    inputs[1].type = INPUT_KEYBOARD;
    inputs[1].ki.wVk = VK_TAB;
    inputs[2].type = INPUT_KEYBOARD;
    inputs[2].ki.wVk = VK_TAB;
    inputs[2].ki.dwFlags = KEYEVENTF_KEYUP;
    inputs[3].type = INPUT_KEYBOARD;
    inputs[3].ki.wVk = VK_LWIN;
    inputs[3].ki.dwFlags = KEYEVENTF_KEYUP;
    if (SendInput(4, inputs, sizeof(INPUT)) == 0) {
      return gg::win32_err(GetLastError(), "SendInput Win+Tab failed");
    }
    return gg::ok_result();
  }
  if (action == "empty-trash") {
    return gg_empty_recycle_bin();
  }
  if (action == "show-desktop") {
    toggle_desktop_windows();
    return gg::ok_result();
  }
  if (action == "open-folder") {
    if (!arg_utf8 || arg_utf8[0] == '\0') {
      return gg::err_result(ERROR_INVALID_PARAMETER, "missing folder key");
    }
    if (gg::is_game_dock_overlay_active()) {
      gg_set_game_dock_overlay(0, 0, 0);
    }
    const std::string key(arg_utf8);
    if (key == "applications") {
      ShellExecuteW(nullptr, L"open", L"explorer.exe", L"shell:AppsFolder", nullptr, SW_SHOWNORMAL);
      return gg::ok_result();
    }
    if (key == "utilities") {
      ShellExecuteW(nullptr, L"open", L"control.exe", nullptr, nullptr, SW_SHOWNORMAL);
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
    else if (key == "recents") folder_id = FOLDERID_Recent;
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
    if (gg::is_game_dock_overlay_active()) {
      gg_set_game_dock_overlay(0, 0, 0);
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
  if (action == "app-properties") {
    if (!arg_utf8 || arg_utf8[0] == '\0') {
      return gg::err_result(ERROR_INVALID_PARAMETER, "missing path argument");
    }
    if (gg::is_game_dock_overlay_active()) {
      gg_set_game_dock_overlay(0, 0, 0);
    }
    const std::wstring wpath = gg::utf8_to_wide(arg_utf8);
    if (!SHObjectProperties(nullptr, SHOP_FILEPATH, wpath.c_str(), nullptr)) {
      SHELLEXECUTEINFOW sei{};
      sei.cbSize = sizeof(sei);
      sei.fMask = SEE_MASK_INVOKEIDLIST | SEE_MASK_FLAG_NO_UI;
      sei.lpVerb = L"properties";
      sei.lpFile = wpath.c_str();
      sei.nShow = SW_SHOWNORMAL;
      if (!ShellExecuteExW(&sei)) {
        return gg::win32_err(GetLastError(), "ShellExecuteExW app-properties failed");
      }
    }
    return gg::ok_result();
  }
  if (action == "reveal-in-explorer") {
    if (!arg_utf8 || arg_utf8[0] == '\0') {
      return gg::err_result(ERROR_INVALID_PARAMETER, "missing path argument");
    }
    if (gg::is_game_dock_overlay_active()) {
      gg_set_game_dock_overlay(0, 0, 0);
    }
    const std::wstring wpath = gg::utf8_to_wide(arg_utf8);
    gg::ScopedComInit com(COINIT_APARTMENTTHREADED);
    PIDLIST_ABSOLUTE pidl = ILCreateFromPathW(wpath.c_str());
    if (pidl) {
      const HRESULT hr = SHOpenFolderAndSelectItems(pidl, 0, nullptr, 0);
      ILFree(pidl);
      if (SUCCEEDED(hr)) {
        return gg::ok_result();
      }
    }
    const std::wstring params = L"/select,\"" + wpath + L"\"";
    HINSTANCE exec_res =
        ShellExecuteW(nullptr, L"open", L"explorer.exe", params.c_str(), nullptr, SW_SHOWNORMAL);
    if (reinterpret_cast<intptr_t>(exec_res) <= 32) {
      return gg::win32_err(GetLastError(), "ShellExecuteW reveal-in-explorer failed");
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
