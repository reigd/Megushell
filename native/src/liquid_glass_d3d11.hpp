#pragma once

#include <windows.h>

#include <cstdint>
#include <memory>
#include <vector>

namespace gg {

struct LiquidGlassTileRect {
  float screen_x = 0.0f;
  float screen_y = 0.0f;
  float width = 0.0f;
  float height = 0.0f;
  float radius_px = 0.0f;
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

struct LiquidGlassOpenAnimParams {
  bool spring_enabled = false;
  float center_x = 0.0f;
  float center_y = 0.0f;
  float initial_scale_x = 1.0f;
  float initial_scale_y = 1.0f;
  float initial_offset_y_px = 0.0f;
  float stiffness_x = 460.0f;
  float damping_x = 21.5f;
  float mass_x = 0.82f;
  float stiffness_y = 410.0f;
  float damping_y = 18.5f;
  float mass_y = 0.88f;
  float opacity_duration_sec = 0.13f;
};

struct LiquidGlassCloseAnimParams {
  bool scale_enabled = true;
  float center_x = 0.0f;
  float center_y = 0.0f;
  float target_scale_x = 0.8f;
  float target_scale_y = 0.66f;
  float target_offset_y_px = -8.0f;
  float duration_sec = 0.22f;
  float opacity_duration_sec = 0.19f;
};

void eval_damped_spring(
    float x0,
    float target,
    float stiffness,
    float damping,
    float mass,
    float t,
    float& out_x,
    float& out_v) noexcept;

void eval_cubic_bezier(
    float x1,
    float y1,
    float x2,
    float y2,
    float t_norm,
    float& out_y,
    float& out_dy_dt) noexcept;

void compute_scaled_liquid_glass_rects(
    const std::vector<LiquidGlassTileRect>& base_rects,
    float anchor_x,
    float anchor_y,
    float scale_x,
    float scale_y,
    float offset_y_px,
    std::vector<LiquidGlassTileRect>& out_rects) noexcept;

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

  void park_hidden_for_open(LiquidGlassSurfaceTarget& target) noexcept;

  void play_open_animation(
      LiquidGlassSurfaceTarget& target,
      float duration_sec = 0.11f) noexcept;

  void play_jelly_open_animation(
      LiquidGlassSurfaceTarget& target,
      const LiquidGlassOpenAnimParams& params) noexcept;

  void play_jelly_close_animation(
      LiquidGlassSurfaceTarget& target,
      const LiquidGlassCloseAnimParams& params) noexcept;

  bool poll_monitor_dirty_rects(
      int32_t screen_x,
      int32_t screen_y,
      uint64_t poll_tick,
      std::vector<RECT>& out_dirty_rects,
      bool& out_full_dirty,
      bool& out_has_update) noexcept;

  bool render_roi_pixels_to_target(
      LiquidGlassSurfaceTarget& target,
      const uint8_t* src_bgra,
      int32_t src_w,
      int32_t src_h,
      uint32_t src_stride,
      int32_t roi_l,
      int32_t roi_t,
      const LiquidGlassRenderParams& params) noexcept;

  bool rerender_cached_roi_to_target(
      LiquidGlassSurfaceTarget& target,
      const LiquidGlassRenderParams& params) noexcept;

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
