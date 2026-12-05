cmake_minimum_required(VERSION 3.28)
project(ggshell_native LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

option(GGSHELL_BUILD_TESTS "Build GoogleTest unit tests and spike harness" ON)

add_library(shellcore STATIC
  src/appearance_and_glass.cpp
  src/window_overlay.cpp
  src/liquid_glass_d3d11.cpp
  src/overlay_backdrop_blur.cpp
  src/menu_keyboard_hook.cpp
  src/game_dock_overlay.cpp
  src/appbar_and_fullscreen.cpp
  src/taskbar_guard.cpp
  src/window_tracker_and_icons.cpp
  src/dock_shell.cpp
  src/menubar_shell.cpp
  src/media_smtc.cpp
  src/tray_icons.cpp
)

target_include_directories(shellcore
  PUBLIC
    ${CMAKE_CURRENT_SOURCE_DIR}/include
  PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src
)

if (MSVC)
  target_compile_options(shellcore PRIVATE /W4 /permissive- /utf-8 /Zc:__cplusplus /EHsc)
  target_compile_definitions(shellcore PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
endif()

target_link_libraries(shellcore PUBLIC
  user32
  gdi32
  shell32
  shlwapi
  shcore
  ole32
  oleaut32
  uuid
  propsys
  dwmapi
  comctl32
  d2d1
  d3d11
  d3dcompiler
  dcomp
  dxgi
  dxguid
  windowscodecs
  magnification
  windowsapp
  coremessaging
  advapi32
  iphlpapi
  ws2_32
  powrprof
  taskschd
)

install(TARGETS shellcore ARCHIVE DESTINATION lib)

add_executable(guardian WIN32 guardian/main.cpp)
if (MSVC)
  target_compile_options(guardian PRIVATE /W4 /permissive- /utf-8 /Zc:__cplusplus /EHsc)
  target_compile_definitions(guardian PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
endif()
target_link_libraries(guardian PRIVATE user32 shell32)
install(TARGETS guardian RUNTIME DESTINATION bin)

if (GGSHELL_BUILD_TESTS)
  add_executable(spike_harness tests/spike_harness.cpp)
  if (MSVC)
    target_compile_options(spike_harness PRIVATE /W4 /permissive- /utf-8 /Zc:__cplusplus /EHsc)
    target_compile_definitions(spike_harness PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
  endif()
  target_link_libraries(spike_harness PRIVATE shellcore)

  include(FetchContent)
  FetchContent_Declare(
    googletest
    URL https://github.com/google/googletest/archive/refs/tags/v1.15.2.zip
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
  )
  set(gtest_force_shared_crt ON CACHE BOOL "" FORCE)
  FetchContent_MakeAvailable(googletest)

  enable_testing()
  add_executable(shellcore_tests tests/shellcore_tests.cpp)
  if (MSVC)
    target_compile_options(shellcore_tests PRIVATE /W4 /permissive- /utf-8 /Zc:__cplusplus /EHsc)
    target_compile_definitions(shellcore_tests PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
  endif()
  target_link_libraries(shellcore_tests PRIVATE shellcore GTest::gtest_main)

  add_executable(crash_dummy tests/crash_dummy.cpp)
  if (MSVC)
    target_compile_options(crash_dummy PRIVATE /W4 /permissive- /utf-8 /Zc:__cplusplus /EHsc)
    target_compile_definitions(crash_dummy PRIVATE UNICODE _UNICODE NOMINMAX WIN32_LEAN_AND_MEAN)
  endif()

  include(GoogleTest)
  gtest_discover_tests(shellcore_tests)
  add_dependencies(shellcore_tests guardian crash_dummy)
endif()
