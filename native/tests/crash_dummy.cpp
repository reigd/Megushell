#include <windows.h>

#include <filesystem>
#include <fstream>
#include <string>
#include <string_view>

namespace {

std::filesystem::path marker_path() {
  wchar_t buf[MAX_PATH * 2]{};
  DWORD n = GetModuleFileNameW(nullptr, buf, static_cast<DWORD>(std::size(buf)));
  return std::filesystem::path(std::wstring_view(buf, n)).parent_path() / L"guardian_fallback_marker.txt";
}

enum class DummyWindowMode {
  Normal,
  Maximized,
  Fullscreen,
};

void show_test_window(DummyWindowMode mode, DWORD duration_ms) {
  WNDCLASSEXW wc{};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DefWindowProcW;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"GGShellCrashDummyWindow";
  RegisterClassExW(&wc);

  int x = 120;
  int y = 120;
  int w = 480;
  int h = 320;
  DWORD style = WS_OVERLAPPEDWINDOW | WS_VISIBLE;
  if (mode == DummyWindowMode::Maximized) {
    style = WS_OVERLAPPEDWINDOW | WS_VISIBLE | WS_MAXIMIZE;
    x = CW_USEDEFAULT;
    y = CW_USEDEFAULT;
    w = CW_USEDEFAULT;
    h = CW_USEDEFAULT;
  } else if (mode == DummyWindowMode::Fullscreen) {
    style = WS_POPUP | WS_VISIBLE;
    x = 0;
    y = 0;
    w = GetSystemMetrics(SM_CXSCREEN);
    h = GetSystemMetrics(SM_CYSCREEN);
  }

  HWND hwnd = CreateWindowExW(
      0, L"GGShellCrashDummyWindow", L"GGShell Test Window", style, x, y, w, h, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (hwnd) {
    if (mode == DummyWindowMode::Maximized) {
      ShowWindow(hwnd, SW_SHOWMAXIMIZED);
    }
    SetForegroundWindow(hwnd);
    const DWORD start = GetTickCount();
    MSG msg{};
    while (GetTickCount() - start < duration_ms) {
      while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
      }
      Sleep(15);
    }
    DestroyWindow(hwnd);
  }
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc >= 2) {
    std::wstring_view arg1(argv[1]);
    if (arg1 == L"--crash") {
      return 137;
    }
    if (arg1 == L"--fullscreen-ms" && argc >= 3) {
      DWORD ms = static_cast<DWORD>(std::stoul(std::wstring(argv[2])));
      show_test_window(DummyWindowMode::Fullscreen, ms);
      return 0;
    }
    if (arg1 == L"--maximized-ms" && argc >= 3) {
      DWORD ms = static_cast<DWORD>(std::stoul(std::wstring(argv[2])));
      show_test_window(DummyWindowMode::Maximized, ms);
      return 0;
    }
    if (arg1 == L"--window-ms" && argc >= 3) {
      DWORD ms = static_cast<DWORD>(std::stoul(std::wstring(argv[2])));
      show_test_window(DummyWindowMode::Normal, ms);
      return 0;
    }
  }

  // Default (no args): act as test fallback shell marker for guardian CTest.
  std::ofstream f(marker_path(), std::ios::trunc);
  f << "fallback_ok\n";
  return 0;
}
