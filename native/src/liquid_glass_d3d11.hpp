#pragma once

#include <windows.h>

#include <cstdint>
#include <memory>
#include <vector>

namespace gg {

struct LiquidGlassTileRect {
  int32_t screen_x = 0;
  int32_t screen_y = 0;
  int32_t width = 0;
  int32_t height = 0;
  int32_t radius_px = 0;
};

struct LiquidGlassRenderParams {
  int32_t origin_x = 0;
  int32_t origin_y = 0;
  int32_t width = 0;
  int32_t height = 0;
  float sigma_px = 5.5f;
  float saturation = 1.34f;
  float refraction_strength = 1.0f;
  std::vector<LiquidGlassTileRect> rects;
};

struct LiquidGlassSurfaceTarget {
  struct Impl;
  std::unique_ptr<Impl> impl;

  LiquidGlassSurfaceTarget() noexcept;
  ~LiquidGlassSurfaceTarget() noexcept;
  LiquidGlassSurfaceTarget(LiquidGlassSurfaceTarget&&) noexcept;
  LiquidGlassSurfaceTarget& operator=(LiquidGlassSurfaceTarget&&) noexcept;
  LiquidGlassSurfaceTarget(const LiquidGlassSurfaceTarget&) = delete;
  LiquidGlassSurfaceTarget& operator=(const LiquidGlassSurfaceTarget&) = delete;
};

class LiquidGlassD3D11Runtime {
 public:
  LiquidGlassD3D11Runtime() noexcept;
  ~LiquidGlassD3D11Runtime() noexcept;
  LiquidGlassD3D11Runtime(const LiquidGlassD3D11Runtime&) = delete;
  LiquidGlassD3D11Runtime& operator=(const LiquidGlassD3D11Runtime&) = delete;

  bool init(bool enable_duplication = true) noexcept;
  void shutdown() noexcept;
  bool is_ready() const noexcept;

  bool poll_monitor_for_point(
      int32_t screen_x,
      int32_t screen_y,
      uint64_t& out_frame_gen,
      bool& out_has_frame,
      uint64_t poll_tick = 0,
      const RECT* exclude_screen_rect = nullptr) noexcept;

  bool force_refresh_monitor_full(
      int32_t screen_x,
      int32_t screen_y,
      uint32_t timeout_ms,
      uint64_t& out_frame_gen,
      bool& out_has_frame) noexcept;

  bool create_surface_target(
      HWND hwnd,
      int32_t width,
      int32_t height,
      LiquidGlassSurfaceTarget& out) noexcept;

  void destroy_surface_target(LiquidGlassSurfaceTarget& target) noexcept;

  void play_open_animation(
      LiquidGlassSurfaceTarget& target,
      float duration_sec = 0.11f) noexcept;

  bool render_to_target(
      LiquidGlassSurfaceTarget& target,
      const LiquidGlassRenderParams& params) noexcept;

  bool render_offscreen_test(
      const uint32_t* src_bgra,
      int32_t src_w,
      int32_t src_h,
      const LiquidGlassRenderParams& params,
      std::vector<uint32_t>& out_bgra) noexcept;

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace gg
