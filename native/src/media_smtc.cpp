#include "common.hpp"

#include <winrt/base.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Media.Control.h>

#include <chrono>
#include <string>

namespace gg {

namespace wf = winrt::Windows::Foundation;
namespace wmc = winrt::Windows::Media::Control;

namespace {

struct ScopedWinrtApartment {
  bool uninit = false;
  ScopedWinrtApartment() noexcept {
    try {
      winrt::init_apartment(winrt::apartment_type::multi_threaded);
      uninit = true;
    } catch (const winrt::hresult_error&) {
      // Thread already initialized in STA or MTA; WinRT calls remain valid.
      uninit = false;
    } catch (...) {
      uninit = false;
    }
  }
  ~ScopedWinrtApartment() {
    if (uninit) {
      winrt::uninit_apartment();
    }
  }
  ScopedWinrtApartment(const ScopedWinrtApartment&) = delete;
  ScopedWinrtApartment& operator=(const ScopedWinrtApartment&) = delete;
};

template <typename AsyncOp>
bool wait_async_bounded(const AsyncOp& op, int timeout_ms = 150) noexcept {
  try {
    return op.wait_for(std::chrono::milliseconds(timeout_ms)) == wf::AsyncStatus::Completed;
  } catch (...) {
    return false;
  }
}

std::string simplify_app_name(const winrt::hstring& raw) {
  std::string s = winrt::to_string(raw);
  if (s.empty()) return {};
  const size_t bang = s.find('!');
  if (bang != std::string::npos) {
    s = s.substr(0, bang);
  }
  const size_t slash = s.find_last_of("\\/");
  if (slash != std::string::npos) {
    s = s.substr(slash + 1);
  }
  const size_t under = s.find('_');
  if (under != std::string::npos && under > 0) {
    s = s.substr(0, under);
  }
  if (s.size() > 4 && _stricmp(s.c_str() + s.size() - 4, ".exe") == 0) {
    s.resize(s.size() - 4);
  }
  const size_t dot = s.find_last_of('.');
  if (dot != std::string::npos && dot + 1 < s.size()) {
    s = s.substr(dot + 1);
  }
  if (!s.empty()) {
    s[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(s[0])));
  }
  return s;
}

}  // namespace

void query_media_status_internal(
    uint8_t& out_active,
    uint8_t& out_playing,
    std::string& out_title,
    std::string& out_artist,
    std::string& out_app) noexcept {
  out_active = 0;
  out_playing = 0;
  out_title.clear();
  out_artist.clear();
  out_app.clear();

  try {
    ScopedWinrtApartment winrt_guard;
    auto mgr_op = wmc::GlobalSystemMediaTransportControlsSessionManager::RequestAsync();
    if (!wait_async_bounded(mgr_op, 150)) {
      return;
    }
    auto mgr = mgr_op.GetResults();
    if (!mgr) return;

    auto session = mgr.GetCurrentSession();
    if (!session) {
      auto sessions = mgr.GetSessions();
      if (sessions && sessions.Size() > 0) {
        session = sessions.GetAt(0);
      }
    }
    if (!session) return;

    const auto playback = session.GetPlaybackInfo();
    const auto status = playback.PlaybackStatus();
    if (status == wmc::GlobalSystemMediaTransportControlsSessionPlaybackStatus::Closed) {
      return;
    }

    out_active = 1;
    out_playing =
        (status == wmc::GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing) ? 1 : 0;
    out_app = simplify_app_name(session.SourceAppUserModelId());

    auto props_op = session.TryGetMediaPropertiesAsync();
    if (wait_async_bounded(props_op, 150)) {
      auto props = props_op.GetResults();
      if (props) {
        out_title = winrt::to_string(props.Title());
        out_artist = winrt::to_string(props.Artist());
      }
    }
    if (out_title.empty() && out_artist.empty()) {
      out_active = 0;
      out_playing = 0;
    }
  } catch (...) {
    out_active = 0;
    out_playing = 0;
    out_title.clear();
    out_artist.clear();
    out_app.clear();
  }
}

GgResult media_control_internal(uint32_t action) noexcept {
  try {
    ScopedWinrtApartment winrt_guard;
    auto mgr_op = wmc::GlobalSystemMediaTransportControlsSessionManager::RequestAsync();
    if (!wait_async_bounded(mgr_op, 250)) {
      return err_result(ERROR_TIMEOUT, "SMTC manager timed out");
    }
    auto mgr = mgr_op.GetResults();
    if (!mgr) {
      return err_result(ERROR_NOT_FOUND, "SMTC manager unavailable");
    }
    auto session = mgr.GetCurrentSession();
    if (!session) {
      auto sessions = mgr.GetSessions();
      if (sessions && sessions.Size() > 0) {
        session = sessions.GetAt(0);
      }
    }
    if (!session) {
      return err_result(ERROR_NOT_FOUND, "No active media session");
    }

    wf::IAsyncOperation<bool> op = nullptr;
    switch (action) {
      case 0:
        op = session.TryTogglePlayPauseAsync();
        break;
      case 1:
        op = session.TrySkipNextAsync();
        break;
      case 2:
        op = session.TrySkipPreviousAsync();
        break;
      default:
        return err_result(ERROR_INVALID_PARAMETER, "unknown media control action");
    }
    if (op) {
      wait_async_bounded(op, 250);
    }
    return ok_result();
  } catch (const winrt::hresult_error& ex) {
    return hr_err(ex.code(), "SMTC control failed");
  } catch (...) {
    return err_result(-1, "SMTC control failed");
  }
}

}  // namespace gg
