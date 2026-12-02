#include "liquid_glass_d3d11.hpp"

#include <d3d11.h>
#include <d3dcompiler.h>
#include <dcomp.h>
#include <dxgi1_2.h>
#include <wrl/client.h>

#include <algorithm>
#include <cmath>
#include <cstring>

using Microsoft::WRL::ComPtr;

namespace gg {

namespace {

constexpr uint32_t kMaxLiquidTiles = 32;
constexpr int32_t kRoiBlurMarginPx = 48;

struct alignas(16) BlurCB {
  float texel_dx = 0.0f;
  float texel_dy = 0.0f;
  float dir_x = 1.0f;
  float dir_y = 0.0f;
  float sigma_px = 4.0f;
  float pad0 = 0.0f;
  float pad1 = 0.0f;
  float pad2 = 0.0f;
};
static_assert(sizeof(BlurCB) % 16 == 0, "BlurCB must be 16-byte aligned");

struct alignas(16) LiquidGlassCB {
  float origin_x = 0.0f;
  float origin_y = 0.0f;
  float roi_x = 0.0f;
  float roi_y = 0.0f;

  float roi_inv_w = 1.0f;
  float roi_inv_h = 1.0f;
  float sigma_px = 5.5f;
  float saturation = 1.34f;

  float refraction_strength = 1.0f;
  float roi_w = 1.0f;
  float roi_h = 1.0f;
  float tile_count = 0.0f;

  float tiles[kMaxLiquidTiles][4]{};
  float tile_radii[kMaxLiquidTiles][4]{};
};
static_assert(sizeof(LiquidGlassCB) % 16 == 0, "LiquidGlassCB must be 16-byte aligned");

constexpr char kLiquidGlassHlsl[] = R"(
Texture2D g_sharp_tex : register(t0);
Texture2D g_blur_tex : register(t1);
SamplerState g_sampler : register(s0);

cbuffer BlurCB : register(b0) {
  float2 g_texel_size;
  float2 g_blur_dir;
  float g_blur_sigma;
  float3 g_blur_pad;
};

cbuffer LiquidGlassCB : register(b1) {
  float4 g_origin_and_roi;
  float4 g_roi_inv_and_params;
  float4 g_optical;
  float4 g_tiles[32];
  float4 g_tile_radii[32];
};

struct VSOut {
  float4 pos : SV_Position;
  float2 uv : TEXCOORD0;
};

VSOut vs_main(uint vid : SV_VertexID) {
  VSOut o;
  float2 uv = float2((vid << 1) & 2, vid & 2);
  o.uv = uv;
  o.pos = float4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  return o;
}

float4 ps_blur_pass(VSOut i) : SV_Target {
  float sigma = max(0.35, g_blur_sigma);
  float step_px = max(1.0, sigma / 2.2);
  float2 step_uv = g_blur_dir * (step_px * g_texel_size);
  float inv_2s2 = 0.5 / (sigma * sigma);

  float4 acc = 0.0;
  float wsum = 0.0;
  [unroll]
  for (int k = -6; k <= 6; ++k) {
    float off_px = float(k) * step_px;
    float w = exp(-(off_px * off_px) * inv_2s2);
    acc += g_sharp_tex.SampleLevel(g_sampler, i.uv + step_uv * float(k), 0) * w;
    wsum += w;
  }
  return acc / max(1e-5, wsum);
}

float eval_rounded_box_sd(float2 p, float2 center, float2 half_size, float radius) {
  float r = clamp(radius, 0.0, min(half_size.x, half_size.y));
  float2 d = abs(p - center) - half_size + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}

float eval_scene_sd(float2 p, out float4 out_tile, out float out_radius) {
  int count = clamp((int)round(g_optical.w), 0, 32);
  float best_sd = 1e6;
  out_tile = float4(0.0, 0.0, 32.0, 32.0);
  out_radius = 0.0;
  [loop]
  for (int i = 0; i < count; ++i) {
    float4 tr = g_tiles[i];
    float r = g_tile_radii[i].x;
    float sd = eval_rounded_box_sd(p, tr.xy, tr.zw, r);
    if (sd < best_sd) {
      best_sd = sd;
      out_tile = tr;
      out_radius = r;
    }
  }
  return best_sd;
}

float2 eval_tile_grad(float2 p, float4 tile, float rad) {
  float2 rel = p - tile.xy;
  float2 sgn = float2(rel.x >= 0.0 ? 1.0 : -1.0, rel.y >= 0.0 ? 1.0 : -1.0);
  float r = clamp(rad, 0.0, min(tile.z, tile.w));
  float2 q = abs(rel) - tile.zw + r;
  float2 n2;
  if (q.x > 0.0 || q.y > 0.0) {
    float2 m = max(q, 0.0);
    float ml = length(m);
    n2 = (ml > 1e-4) ? (sgn * (m / ml)) : float2(0.0, 0.0);
  } else {
    float d_edge = max(q.x, q.y);
    float wx = exp((q.x - d_edge) * 1.5);
    float wy = exp((q.y - d_edge) * 1.5);
    float2 w = float2(wx, wy);
    float elen = length(w);
    n2 = (elen > 1e-4) ? (sgn * w / elen) : float2(0.0, 0.0);
  }
  return n2 * saturate(abs(rel) * 0.667);
}

float4 ps_liquid_glass(VSOut i) : SV_Target {
  float2 p = g_origin_and_roi.xy + i.pos.xy;
  float4 best_tile = 0.0;
  float best_rad = 0.0;
  float sd = eval_scene_sd(p, best_tile, best_rad);
  if (sd > 0.8) {
    return float4(0.0, 0.0, 0.0, 0.0);
  }

  float min_half = min(best_tile.z, best_tile.w);
  float2 n2 = eval_tile_grad(p, best_tile, best_rad);

  float bevel = clamp(min_half * 0.56, 12.0, 24.0);
  float d_in = max(0.0, -sd);
  float t = clamp(1.0 - d_in / bevel, 0.0, 1.0);
  float slope = pow(t, 1.85);
  float nz = sqrt(max(0.10, 1.0 - 0.88 * slope));
  float nxy_scale = sqrt(max(0.0, 1.0 - nz * nz));
  float3 N = normalize(float3(n2.x * nxy_scale, n2.y * nxy_scale, nz));

  float3 I = float3(0.0, 0.0, -1.0);
  float strength = g_optical.x;
  float thickness = (8.0 + 18.0 * smoothstep(0.0, 1.0, t)) * strength;
  float3 R_r = refract(I, N, 1.0 / 1.43);
  float3 R_g = refract(I, N, 1.0 / 1.50);
  float3 R_b = refract(I, N, 1.0 / 1.58);
  float2 disp_r = (R_r.xy / max(0.28, -R_r.z)) * thickness;
  float2 disp_g = (R_g.xy / max(0.28, -R_g.z)) * thickness;
  float2 disp_b = (R_b.xy / max(0.28, -R_b.z)) * thickness;

  float2 roi_org = g_origin_and_roi.zw;
  float2 roi_inv = g_roi_inv_and_params.xy;
  float2 uv_r = ((p + disp_r) - roi_org) * roi_inv;
  float2 uv_g = ((p + disp_g) - roi_org) * roi_inv;
  float2 uv_b = ((p + disp_b) - roi_org) * roi_inv;

  float3 sharp_col = float3(
      g_sharp_tex.SampleLevel(g_sampler, uv_r, 0).r,
      g_sharp_tex.SampleLevel(g_sampler, uv_g, 0).g,
      g_sharp_tex.SampleLevel(g_sampler, uv_b, 0).b);
  float3 blur_col = float3(
      g_blur_tex.SampleLevel(g_sampler, uv_r, 0).r,
      g_blur_tex.SampleLevel(g_sampler, uv_g, 0).g,
      g_blur_tex.SampleLevel(g_sampler, uv_b, 0).b);

  float sigma = g_roi_inv_and_params.z;
  float clear_factor = clamp(1.0 - (sigma - 6.0) / 14.0, 0.25, 1.0);
  float rim_clarity = pow(t, 1.35) * 0.78 * clear_factor * strength;
  float3 col = lerp(blur_col, sharp_col, rim_clarity);

  float lum = dot(col, float3(0.2126, 0.7152, 0.0722));
  col = saturate(lerp(float3(lum, lum, lum), col, g_roi_inv_and_params.w));

  float fresnel = pow(saturate(1.0 - N.z), 1.65);
  float3 L1 = normalize(float3(-0.56, -0.74, 0.37));
  float3 L2 = normalize(float3(0.46, 0.78, 0.42));
  float spec1 = pow(saturate(dot(N, L1)), 2.8);
  float spec2 = pow(saturate(dot(N, L2)), 3.2) * (0.45 + 0.55 * lum);
  float caustic = (0.34 * spec1 + 0.24 * spec2 + 0.09 * fresnel) * (0.35 + 0.65 * clear_factor) * strength;
  float edge_depth = fresnel * (1.0 - saturate(spec1 * 1.4 + spec2)) * 0.07 * strength;
  col = saturate(col * (1.0 - edge_depth) + float3(caustic, caustic, caustic));

  float cov = 1.0 - smoothstep(-0.65, 0.65, sd);
  return float4(col * cov, cov);
}
)";

struct RoiScratch {
  int32_t roi_w = 0;
  int32_t roi_h = 0;
  int32_t blur_w = 0;
  int32_t blur_h = 0;
  DXGI_FORMAT sharp_fmt = DXGI_FORMAT_UNKNOWN;
  ComPtr<ID3D11Texture2D> sharp_tex;
  ComPtr<ID3D11ShaderResourceView> sharp_srv;
  ComPtr<ID3D11Texture2D> tmp_tex;
  ComPtr<ID3D11ShaderResourceView> tmp_srv;
  ComPtr<ID3D11RenderTargetView> tmp_rtv;
  ComPtr<ID3D11Texture2D> blur_tex;
  ComPtr<ID3D11ShaderResourceView> blur_srv;
  ComPtr<ID3D11RenderTargetView> blur_rtv;

  void reset() noexcept {
    blur_rtv.Reset();
    blur_srv.Reset();
    blur_tex.Reset();
    tmp_rtv.Reset();
    tmp_srv.Reset();
    tmp_tex.Reset();
    sharp_srv.Reset();
    sharp_tex.Reset();
    roi_w = 0;
    roi_h = 0;
    blur_w = 0;
    blur_h = 0;
    sharp_fmt = DXGI_FORMAT_UNKNOWN;
  }
};

struct MonitorDuplication {
  HMONITOR hmon = nullptr;
  RECT desktop_rc{};
  ComPtr<IDXGIOutput1> output1;
  ComPtr<IDXGIOutputDuplication> dup;
  ComPtr<ID3D11Texture2D> desktop_tex;
  DXGI_FORMAT desktop_fmt = DXGI_FORMAT_B8G8R8A8_UNORM;
  int32_t tex_w = 0;
  int32_t tex_h = 0;
  bool has_frame = false;
  uint64_t frame_gen = 0;
  uint64_t last_polled_tick = 0;
  ULONGLONG retry_after_ms = 0;
};

}  // namespace

struct LiquidGlassSurfaceTarget::Impl {
  HWND hwnd = nullptr;
  int32_t width = 0;
  int32_t height = 0;
  ComPtr<IDXGISwapChain1> swap_chain;
  ComPtr<ID3D11RenderTargetView> rtv;
  ComPtr<IDCompositionTarget> dcomp_target;
  ComPtr<IDCompositionVisual> dcomp_visual;
  ComPtr<IDCompositionEffectGroup> effect_group;
  RoiScratch roi;
};

LiquidGlassSurfaceTarget::LiquidGlassSurfaceTarget() noexcept = default;
LiquidGlassSurfaceTarget::~LiquidGlassSurfaceTarget() noexcept = default;
LiquidGlassSurfaceTarget::LiquidGlassSurfaceTarget(LiquidGlassSurfaceTarget&&) noexcept = default;
LiquidGlassSurfaceTarget& LiquidGlassSurfaceTarget::operator=(LiquidGlassSurfaceTarget&&) noexcept = default;

struct LiquidGlassD3D11Runtime::Impl {
  bool ready = false;
  bool duplication_enabled = false;
  ComPtr<IDXGIFactory2> dxgi_factory;
  ComPtr<ID3D11Device> device;
  ComPtr<ID3D11DeviceContext> ctx;
  ComPtr<IDCompositionDevice> dcomp_device;

  ComPtr<ID3D11VertexShader> vs;
  ComPtr<ID3D11PixelShader> ps_blur;
  ComPtr<ID3D11PixelShader> ps_glass;
  ComPtr<ID3D11SamplerState> sampler;
  ComPtr<ID3D11RasterizerState> rs_state;
  ComPtr<ID3D11BlendState> blend_disabled;
  ComPtr<ID3D11Buffer> blur_cb;
  ComPtr<ID3D11Buffer> glass_cb;

  RoiScratch test_roi;
  std::vector<MonitorDuplication> monitors;

  bool compile_shaders() noexcept {
    ComPtr<ID3DBlob> vs_blob;
    ComPtr<ID3DBlob> ps_blur_blob;
    ComPtr<ID3DBlob> ps_glass_blob;
    ComPtr<ID3DBlob> err;
    constexpr UINT flags = D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3;

    if (FAILED(D3DCompile(
            kLiquidGlassHlsl, sizeof(kLiquidGlassHlsl) - 1, nullptr, nullptr, nullptr,
            "vs_main", "vs_5_0", flags, 0, &vs_blob, &err))) {
      return false;
    }
    if (FAILED(D3DCompile(
            kLiquidGlassHlsl, sizeof(kLiquidGlassHlsl) - 1, nullptr, nullptr, nullptr,
            "ps_blur_pass", "ps_5_0", flags, 0, &ps_blur_blob, &err))) {
      return false;
    }
    if (FAILED(D3DCompile(
            kLiquidGlassHlsl, sizeof(kLiquidGlassHlsl) - 1, nullptr, nullptr, nullptr,
            "ps_liquid_glass", "ps_5_0", flags, 0, &ps_glass_blob, &err))) {
      return false;
    }

    if (FAILED(device->CreateVertexShader(
            vs_blob->GetBufferPointer(), vs_blob->GetBufferSize(), nullptr, &vs))) {
      return false;
    }
    if (FAILED(device->CreatePixelShader(
            ps_blur_blob->GetBufferPointer(), ps_blur_blob->GetBufferSize(), nullptr, &ps_blur))) {
      return false;
    }
    if (FAILED(device->CreatePixelShader(
            ps_glass_blob->GetBufferPointer(), ps_glass_blob->GetBufferSize(), nullptr, &ps_glass))) {
      return false;
    }

    D3D11_SAMPLER_DESC sd{};
    sd.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    sd.AddressU = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.AddressV = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    sd.ComparisonFunc = D3D11_COMPARISON_NEVER;
    sd.MaxLOD = D3D11_FLOAT32_MAX;
    if (FAILED(device->CreateSamplerState(&sd, &sampler))) {
      return false;
    }

    D3D11_RASTERIZER_DESC rd{};
    rd.FillMode = D3D11_FILL_SOLID;
    rd.CullMode = D3D11_CULL_NONE;
    rd.DepthClipEnable = FALSE;
    if (FAILED(device->CreateRasterizerState(&rd, &rs_state))) {
      return false;
    }

    D3D11_BLEND_DESC bd{};
    bd.RenderTarget[0].BlendEnable = FALSE;
    bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    if (FAILED(device->CreateBlendState(&bd, &blend_disabled))) {
      return false;
    }

    D3D11_BUFFER_DESC cb_desc{};
    cb_desc.Usage = D3D11_USAGE_DEFAULT;
    cb_desc.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    cb_desc.ByteWidth = sizeof(BlurCB);
    if (FAILED(device->CreateBuffer(&cb_desc, nullptr, &blur_cb))) {
      return false;
    }

    cb_desc.ByteWidth = sizeof(LiquidGlassCB);
    if (FAILED(device->CreateBuffer(&cb_desc, nullptr, &glass_cb))) {
      return false;
    }
    return true;
  }

  bool ensure_roi_textures(RoiScratch& roi, int32_t w, int32_t h, DXGI_FORMAT sharp_fmt) noexcept {
    if (w <= 0 || h <= 0) return false;
    const int32_t bw = (std::max)(4, (w + 1) / 2);
    const int32_t bh = (std::max)(4, (h + 1) / 2);
    if (roi.sharp_tex && roi.tmp_tex && roi.blur_tex &&
        roi.roi_w == w && roi.roi_h == h &&
        roi.blur_w == bw && roi.blur_h == bh &&
        roi.sharp_fmt == sharp_fmt) {
      return true;
    }
    roi.reset();

    D3D11_TEXTURE2D_DESC sharp_desc{};
    sharp_desc.Width = static_cast<UINT>(w);
    sharp_desc.Height = static_cast<UINT>(h);
    sharp_desc.MipLevels = 1;
    sharp_desc.ArraySize = 1;
    sharp_desc.Format = sharp_fmt;
    sharp_desc.SampleDesc.Count = 1;
    sharp_desc.Usage = D3D11_USAGE_DEFAULT;
    sharp_desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    if (FAILED(device->CreateTexture2D(&sharp_desc, nullptr, &roi.sharp_tex)) ||
        FAILED(device->CreateShaderResourceView(roi.sharp_tex.Get(), nullptr, &roi.sharp_srv))) {
      roi.reset();
      return false;
    }

    D3D11_TEXTURE2D_DESC blur_desc = sharp_desc;
    blur_desc.Width = static_cast<UINT>(bw);
    blur_desc.Height = static_cast<UINT>(bh);
    blur_desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
    blur_desc.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    if (FAILED(device->CreateTexture2D(&blur_desc, nullptr, &roi.tmp_tex)) ||
        FAILED(device->CreateShaderResourceView(roi.tmp_tex.Get(), nullptr, &roi.tmp_srv)) ||
        FAILED(device->CreateRenderTargetView(roi.tmp_tex.Get(), nullptr, &roi.tmp_rtv))) {
      roi.reset();
      return false;
    }
    if (FAILED(device->CreateTexture2D(&blur_desc, nullptr, &roi.blur_tex)) ||
        FAILED(device->CreateShaderResourceView(roi.blur_tex.Get(), nullptr, &roi.blur_srv)) ||
        FAILED(device->CreateRenderTargetView(roi.blur_tex.Get(), nullptr, &roi.blur_rtv))) {
      roi.reset();
      return false;
    }

    roi.roi_w = w;
    roi.roi_h = h;
    roi.blur_w = bw;
    roi.blur_h = bh;
    roi.sharp_fmt = sharp_fmt;
    return true;
  }

  void copy_frame_preserving_rect(
      MonitorDuplication& mon,
      ID3D11Texture2D* src_tex,
      const RECT* exclude_screen_rect) noexcept {
    if (!mon.has_frame || !exclude_screen_rect) {
      ctx->CopyResource(mon.desktop_tex.Get(), src_tex);
      return;
    }
    const int32_t ex_l = std::clamp(
        static_cast<int32_t>(exclude_screen_rect->left - mon.desktop_rc.left), 0, mon.tex_w);
    const int32_t ex_t = std::clamp(
        static_cast<int32_t>(exclude_screen_rect->top - mon.desktop_rc.top), 0, mon.tex_h);
    const int32_t ex_r = std::clamp(
        static_cast<int32_t>(exclude_screen_rect->right - mon.desktop_rc.left), 0, mon.tex_w);
    const int32_t ex_b = std::clamp(
        static_cast<int32_t>(exclude_screen_rect->bottom - mon.desktop_rc.top), 0, mon.tex_h);
    if (ex_r <= ex_l || ex_b <= ex_t) {
      ctx->CopyResource(mon.desktop_tex.Get(), src_tex);
      return;
    }

    auto copy_band = [&](int32_t l, int32_t t, int32_t r, int32_t b) {
      if (r <= l || b <= t) return;
      D3D11_BOX box{
          static_cast<UINT>(l),
          static_cast<UINT>(t),
          0,
          static_cast<UINT>(r),
          static_cast<UINT>(b),
          1,
      };
      ctx->CopySubresourceRegion(
          mon.desktop_tex.Get(), 0, static_cast<UINT>(l), static_cast<UINT>(t), 0, src_tex, 0, &box);
    };
    copy_band(0, 0, mon.tex_w, ex_t);
    copy_band(0, ex_b, mon.tex_w, mon.tex_h);
    copy_band(0, ex_t, ex_l, ex_b);
    copy_band(ex_r, ex_t, mon.tex_w, ex_b);
  }

  bool acquire_monitor_frame(
      MonitorDuplication& mon,
      UINT timeout_ms,
      const RECT* exclude_screen_rect = nullptr) noexcept {
    if (!mon.dup) return false;
    DXGI_OUTDUPL_FRAME_INFO info{};
    ComPtr<IDXGIResource> res;
    HRESULT hr = mon.dup->AcquireNextFrame(timeout_ms, &info, &res);
    if (hr == DXGI_ERROR_WAIT_TIMEOUT) {
      return mon.has_frame;
    }
    if (FAILED(hr)) {
      mon.dup.Reset();
      mon.has_frame = false;
      mon.retry_after_ms = GetTickCount64() + 250;
      return false;
    }

    bool copied = false;
    ComPtr<ID3D11Texture2D> src_tex;
    if (res && SUCCEEDED(res.As(&src_tex)) && src_tex) {
      D3D11_TEXTURE2D_DESC sd{};
      src_tex->GetDesc(&sd);
      if (!mon.desktop_tex || mon.tex_w != static_cast<int32_t>(sd.Width) ||
          mon.tex_h != static_cast<int32_t>(sd.Height) || mon.desktop_fmt != sd.Format) {
        mon.desktop_tex.Reset();
        mon.has_frame = false;
        D3D11_TEXTURE2D_DESC dst_desc{};
        dst_desc.Width = sd.Width;
        dst_desc.Height = sd.Height;
        dst_desc.MipLevels = 1;
        dst_desc.ArraySize = 1;
        dst_desc.Format = sd.Format;
        dst_desc.SampleDesc.Count = 1;
        dst_desc.Usage = D3D11_USAGE_DEFAULT;
        dst_desc.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        if (SUCCEEDED(device->CreateTexture2D(&dst_desc, nullptr, &mon.desktop_tex))) {
          mon.tex_w = static_cast<int32_t>(sd.Width);
          mon.tex_h = static_cast<int32_t>(sd.Height);
          mon.desktop_fmt = sd.Format;
        }
      }
      if (mon.desktop_tex) {
        copy_frame_preserving_rect(mon, src_tex.Get(), exclude_screen_rect);
        copied = true;
      }
    }
    mon.dup->ReleaseFrame();
    if (copied) {
      mon.has_frame = true;
      ++mon.frame_gen;
    }
    return mon.has_frame;
  }

  bool ensure_monitor_duplication(MonitorDuplication& mon) noexcept {
    if (mon.dup) return true;
    const ULONGLONG now = GetTickCount64();
    if (now < mon.retry_after_ms) return false;
    if (!mon.output1 || !device) return false;
    HRESULT hr = mon.output1->DuplicateOutput(device.Get(), &mon.dup);
    if (FAILED(hr) || !mon.dup) {
      mon.retry_after_ms = now + 250;
      return false;
    }
    acquire_monitor_frame(mon, 80);
    return true;
  }

  MonitorDuplication* find_monitor_for_point(int32_t x, int32_t y) noexcept {
    const POINT pt{x, y};
    HMONITOR target_mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
    for (auto& m : monitors) {
      if (m.hmon == target_mon) return &m;
    }
    for (auto& m : monitors) {
      if (x >= m.desktop_rc.left && x < m.desktop_rc.right &&
          y >= m.desktop_rc.top && y < m.desktop_rc.bottom) {
        return &m;
      }
    }
    return monitors.empty() ? nullptr : &monitors[0];
  }

  void run_blur_passes(RoiScratch& roi, float sigma_px) noexcept {
    ID3D11ShaderResourceView* null_srvs[2] = {nullptr, nullptr};
    ID3D11RenderTargetView* null_rtvs[1] = {nullptr};

    D3D11_VIEWPORT vp{};
    vp.Width = static_cast<float>(roi.blur_w);
    vp.Height = static_cast<float>(roi.blur_h);
    vp.MaxDepth = 1.0f;

    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(vs.Get(), nullptr, 0);
    ctx->RSSetState(rs_state.Get());
    ctx->RSSetViewports(1, &vp);
    const float blend_factor[4] = {0, 0, 0, 0};
    ctx->OMSetBlendState(blend_disabled.Get(), blend_factor, 0xFFFFFFFFu);

    ID3D11SamplerState* smp = sampler.Get();
    ctx->PSSetSamplers(0, 1, &smp);
    ID3D11Buffer* cb = blur_cb.Get();
    ctx->PSSetConstantBuffers(0, 1, &cb);
    ctx->PSSetShader(ps_blur.Get(), nullptr, 0);

    const bool two_pass = sigma_px > 9.0f;
    const float pass_sigma = two_pass ? (sigma_px * 0.70710678f) : sigma_px;
    const int pass_count = two_pass ? 2 : 1;

    for (int p = 0; p < pass_count; ++p) {
      const bool from_sharp = (p == 0);
      ID3D11ShaderResourceView* src_h = from_sharp ? roi.sharp_srv.Get() : roi.blur_srv.Get();
      const float h_dx = from_sharp ? (1.0f / static_cast<float>(roi.roi_w)) : (1.0f / static_cast<float>(roi.blur_w));
      const float h_dy = from_sharp ? (1.0f / static_cast<float>(roi.roi_h)) : (1.0f / static_cast<float>(roi.blur_h));
      const float h_sigma = from_sharp ? pass_sigma : (pass_sigma * 0.5f);

      // Horizontal pass -> half-res tmp_rtv
      ctx->PSSetShaderResources(0, 1, null_srvs);
      ID3D11RenderTargetView* rtv_tmp = roi.tmp_rtv.Get();
      ctx->OMSetRenderTargets(1, &rtv_tmp, nullptr);
      BlurCB bcb{h_dx, h_dy, 1.0f, 0.0f, h_sigma};
      ctx->UpdateSubresource(blur_cb.Get(), 0, nullptr, &bcb, 0, 0);
      ctx->PSSetShaderResources(0, 1, &src_h);
      ctx->Draw(3, 0);

      // Vertical pass -> half-res blur_rtv
      ctx->PSSetShaderResources(0, 1, null_srvs);
      ctx->OMSetRenderTargets(1, null_rtvs, nullptr);
      ID3D11RenderTargetView* rtv_blur = roi.blur_rtv.Get();
      ctx->OMSetRenderTargets(1, &rtv_blur, nullptr);
      bcb.texel_dx = 1.0f / static_cast<float>(roi.blur_w);
      bcb.texel_dy = 1.0f / static_cast<float>(roi.blur_h);
      bcb.dir_x = 0.0f;
      bcb.dir_y = 1.0f;
      bcb.sigma_px = pass_sigma * 0.5f;
      ctx->UpdateSubresource(blur_cb.Get(), 0, nullptr, &bcb, 0, 0);
      ID3D11ShaderResourceView* srv_tmp = roi.tmp_srv.Get();
      ctx->PSSetShaderResources(0, 1, &srv_tmp);
      ctx->Draw(3, 0);
      ctx->PSSetShaderResources(0, 1, null_srvs);
      ctx->OMSetRenderTargets(1, null_rtvs, nullptr);
    }
  }

  bool render_glass_pass(
      RoiScratch& roi,
      ID3D11RenderTargetView* dst_rtv,
      const LiquidGlassRenderParams& params,
      int32_t roi_l,
      int32_t roi_t) noexcept {
    if (!dst_rtv || params.width <= 0 || params.height <= 0 || roi.roi_w <= 0 || roi.roi_h <= 0) {
      return false;
    }
    run_blur_passes(roi, params.sigma_px);

    LiquidGlassCB cb_data{};
    cb_data.origin_x = static_cast<float>(params.origin_x);
    cb_data.origin_y = static_cast<float>(params.origin_y);
    cb_data.roi_x = static_cast<float>(roi_l);
    cb_data.roi_y = static_cast<float>(roi_t);
    cb_data.roi_inv_w = 1.0f / static_cast<float>(roi.roi_w);
    cb_data.roi_inv_h = 1.0f / static_cast<float>(roi.roi_h);
    cb_data.sigma_px = params.sigma_px;
    cb_data.saturation = params.saturation;
    cb_data.refraction_strength = params.refraction_strength;
    cb_data.roi_w = static_cast<float>(roi.roi_w);
    cb_data.roi_h = static_cast<float>(roi.roi_h);

    const uint32_t count = static_cast<uint32_t>((std::min)(params.rects.size(), size_t(kMaxLiquidTiles)));
    cb_data.tile_count = static_cast<float>(count);
    for (uint32_t i = 0; i < count; ++i) {
      const auto& r = params.rects[i];
      const float hw = static_cast<float>(r.width) * 0.5f;
      const float hh = static_cast<float>(r.height) * 0.5f;
      cb_data.tiles[i][0] = static_cast<float>(r.screen_x) + hw;
      cb_data.tiles[i][1] = static_cast<float>(r.screen_y) + hh;
      cb_data.tiles[i][2] = hw;
      cb_data.tiles[i][3] = hh;
      cb_data.tile_radii[i][0] = static_cast<float>(r.radius_px);
    }

    const float clear_rgba[4] = {0.0f, 0.0f, 0.0f, 0.0f};
    ctx->ClearRenderTargetView(dst_rtv, clear_rgba);

    D3D11_VIEWPORT vp{};
    vp.Width = static_cast<float>(params.width);
    vp.Height = static_cast<float>(params.height);
    vp.MaxDepth = 1.0f;

    ctx->IASetInputLayout(nullptr);
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->VSSetShader(vs.Get(), nullptr, 0);
    ctx->RSSetState(rs_state.Get());
    ctx->RSSetViewports(1, &vp);
    const float blend_factor[4] = {0, 0, 0, 0};
    ctx->OMSetBlendState(blend_disabled.Get(), blend_factor, 0xFFFFFFFFu);

    ctx->OMSetRenderTargets(1, &dst_rtv, nullptr);
    ctx->UpdateSubresource(glass_cb.Get(), 0, nullptr, &cb_data, 0, 0);
    ID3D11Buffer* cb = glass_cb.Get();
    ctx->PSSetConstantBuffers(1, 1, &cb);
    ID3D11SamplerState* smp = sampler.Get();
    ctx->PSSetSamplers(0, 1, &smp);
    ID3D11ShaderResourceView* srvs[2] = {roi.sharp_srv.Get(), roi.blur_srv.Get()};
    ctx->PSSetShaderResources(0, 2, srvs);
    ctx->PSSetShader(ps_glass.Get(), nullptr, 0);
    ctx->Draw(3, 0);

    ID3D11ShaderResourceView* null_srvs[2] = {nullptr, nullptr};
    ID3D11RenderTargetView* null_rtvs[1] = {nullptr};
    ctx->PSSetShaderResources(0, 2, null_srvs);
    ctx->OMSetRenderTargets(1, null_rtvs, nullptr);
    return true;
  }
};

LiquidGlassD3D11Runtime::LiquidGlassD3D11Runtime() noexcept
    : impl_(std::make_unique<Impl>()) {}

LiquidGlassD3D11Runtime::~LiquidGlassD3D11Runtime() noexcept {
  shutdown();
}

bool LiquidGlassD3D11Runtime::init(bool enable_duplication) noexcept {
  shutdown();
  impl_ = std::make_unique<Impl>();
  impl_->duplication_enabled = enable_duplication;

  if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&impl_->dxgi_factory))) || !impl_->dxgi_factory) {
    shutdown();
    return false;
  }

  constexpr UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
  const D3D_FEATURE_LEVEL levels[] = {
      D3D_FEATURE_LEVEL_11_1,
      D3D_FEATURE_LEVEL_11_0,
  };
  D3D_FEATURE_LEVEL out_fl{};

  ComPtr<IDXGIAdapter1> chosen_adapter;
  if (enable_duplication) {
    HMONITOR primary_mon = MonitorFromPoint({0, 0}, MONITOR_DEFAULTTOPRIMARY);
    for (UINT ai = 0;; ++ai) {
      ComPtr<IDXGIAdapter1> adapter;
      if (impl_->dxgi_factory->EnumAdapters1(ai, &adapter) == DXGI_ERROR_NOT_FOUND) break;
      bool matches_primary = false;
      bool has_attached = false;
      for (UINT oi = 0;; ++oi) {
        ComPtr<IDXGIOutput> out;
        if (adapter->EnumOutputs(oi, &out) == DXGI_ERROR_NOT_FOUND) break;
        DXGI_OUTPUT_DESC od{};
        if (SUCCEEDED(out->GetDesc(&od)) && od.AttachedToDesktop) {
          has_attached = true;
          if (od.Monitor == primary_mon) {
            matches_primary = true;
            break;
          }
        }
      }
      if (matches_primary || (!chosen_adapter && has_attached)) {
        chosen_adapter = adapter;
        if (matches_primary) break;
      }
    }
    if (!chosen_adapter) {
      shutdown();
      return false;
    }

    HRESULT hr = D3D11CreateDevice(
        chosen_adapter.Get(),
        D3D_DRIVER_TYPE_UNKNOWN,
        nullptr,
        flags,
        levels,
        ARRAYSIZE(levels),
        D3D11_SDK_VERSION,
        &impl_->device,
        &out_fl,
        &impl_->ctx);
    if (FAILED(hr) || !impl_->device || !impl_->ctx) {
      shutdown();
      return false;
    }

    ComPtr<IDXGIDevice> dxgi_dev;
    if (FAILED(impl_->device.As(&dxgi_dev)) ||
        FAILED(DCompositionCreateDevice(dxgi_dev.Get(), IID_PPV_ARGS(&impl_->dcomp_device))) ||
        !impl_->dcomp_device) {
      shutdown();
      return false;
    }

    for (UINT oi = 0;; ++oi) {
      ComPtr<IDXGIOutput> out;
      if (chosen_adapter->EnumOutputs(oi, &out) == DXGI_ERROR_NOT_FOUND) break;
      DXGI_OUTPUT_DESC od{};
      if (FAILED(out->GetDesc(&od)) || !od.AttachedToDesktop) continue;
      ComPtr<IDXGIOutput1> out1;
      if (FAILED(out.As(&out1)) || !out1) continue;
      MonitorDuplication mon{};
      mon.hmon = od.Monitor;
      mon.desktop_rc = od.DesktopCoordinates;
      mon.output1 = std::move(out1);
      impl_->monitors.push_back(std::move(mon));
    }
    if (impl_->monitors.empty()) {
      shutdown();
      return false;
    }
  } else {
    HRESULT hr = D3D11CreateDevice(
        nullptr,
        D3D_DRIVER_TYPE_HARDWARE,
        nullptr,
        flags,
        levels,
        ARRAYSIZE(levels),
        D3D11_SDK_VERSION,
        &impl_->device,
        &out_fl,
        &impl_->ctx);
    if (FAILED(hr) || !impl_->device || !impl_->ctx) {
      hr = D3D11CreateDevice(
          nullptr,
          D3D_DRIVER_TYPE_WARP,
          nullptr,
          flags,
          levels,
          ARRAYSIZE(levels),
          D3D11_SDK_VERSION,
          &impl_->device,
          &out_fl,
          &impl_->ctx);
    }
    if (FAILED(hr) || !impl_->device || !impl_->ctx) {
      shutdown();
      return false;
    }
  }

  if (!impl_->compile_shaders()) {
    shutdown();
    return false;
  }

  if (enable_duplication && !impl_->monitors.empty()) {
    impl_->ensure_monitor_duplication(impl_->monitors[0]);
  }
  impl_->ready = true;
  return true;
}

void LiquidGlassD3D11Runtime::shutdown() noexcept {
  if (!impl_) return;
  impl_->ready = false;
  impl_->monitors.clear();
  impl_->test_roi.reset();
  impl_->glass_cb.Reset();
  impl_->blur_cb.Reset();
  impl_->blend_disabled.Reset();
  impl_->rs_state.Reset();
  impl_->sampler.Reset();
  impl_->ps_glass.Reset();
  impl_->ps_blur.Reset();
  impl_->vs.Reset();
  impl_->dcomp_device.Reset();
  impl_->ctx.Reset();
  impl_->device.Reset();
  impl_->dxgi_factory.Reset();
}

bool LiquidGlassD3D11Runtime::is_ready() const noexcept {
  return impl_ && impl_->ready;
}

bool LiquidGlassD3D11Runtime::poll_monitor_for_point(
    int32_t screen_x,
    int32_t screen_y,
    uint64_t& out_frame_gen,
    bool& out_has_frame,
    uint64_t poll_tick,
    const RECT* exclude_screen_rect) noexcept {
  out_frame_gen = 0;
  out_has_frame = false;
  if (!is_ready() || !impl_->duplication_enabled) return false;

  auto* mon = impl_->find_monitor_for_point(screen_x, screen_y);
  if (!mon) return false;
  if (poll_tick != 0 && mon->last_polled_tick == poll_tick && mon->has_frame && mon->desktop_tex) {
    out_frame_gen = mon->frame_gen;
    out_has_frame = true;
    return true;
  }
  if (!impl_->ensure_monitor_duplication(*mon)) {
    return false;
  }
  const UINT wait_ms = mon->has_frame ? 0u : 16u;
  impl_->acquire_monitor_frame(*mon, wait_ms, exclude_screen_rect);
  if (poll_tick != 0) {
    mon->last_polled_tick = poll_tick;
  }
  out_frame_gen = mon->frame_gen;
  out_has_frame = mon->has_frame && mon->desktop_tex != nullptr;
  return out_has_frame;
}

bool LiquidGlassD3D11Runtime::force_refresh_monitor_full(
    int32_t screen_x,
    int32_t screen_y,
    uint32_t timeout_ms,
    uint64_t& out_frame_gen,
    bool& out_has_frame) noexcept {
  out_frame_gen = 0;
  out_has_frame = false;
  if (!is_ready() || !impl_->duplication_enabled) return false;

  auto* mon = impl_->find_monitor_for_point(screen_x, screen_y);
  if (!mon || !impl_->ensure_monitor_duplication(*mon)) {
    return false;
  }
  impl_->acquire_monitor_frame(*mon, timeout_ms, nullptr);
  out_frame_gen = mon->frame_gen;
  out_has_frame = mon->has_frame && mon->desktop_tex != nullptr;
  return out_has_frame;
}

bool LiquidGlassD3D11Runtime::create_surface_target(
    HWND hwnd,
    int32_t width,
    int32_t height,
    LiquidGlassSurfaceTarget& out) noexcept {
  destroy_surface_target(out);
  if (!is_ready() || !impl_->dcomp_device || !hwnd || width < 4 || height < 4) {
    return false;
  }

  auto ti = std::make_unique<LiquidGlassSurfaceTarget::Impl>();
  ti->hwnd = hwnd;
  ti->width = width;
  ti->height = height;

  DXGI_SWAP_CHAIN_DESC1 scd{};
  scd.Width = static_cast<UINT>(width);
  scd.Height = static_cast<UINT>(height);
  scd.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  scd.Stereo = FALSE;
  scd.SampleDesc.Count = 1;
  scd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  scd.BufferCount = 2;
  scd.Scaling = DXGI_SCALING_STRETCH;
  scd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL;
  scd.AlphaMode = DXGI_ALPHA_MODE_PREMULTIPLIED;

  if (FAILED(impl_->dxgi_factory->CreateSwapChainForComposition(
          impl_->device.Get(), &scd, nullptr, &ti->swap_chain)) ||
      !ti->swap_chain) {
    return false;
  }

  ComPtr<ID3D11Texture2D> backbuf;
  if (FAILED(ti->swap_chain->GetBuffer(0, IID_PPV_ARGS(&backbuf))) ||
      FAILED(impl_->device->CreateRenderTargetView(backbuf.Get(), nullptr, &ti->rtv)) ||
      !ti->rtv) {
    return false;
  }

  if (FAILED(impl_->dcomp_device->CreateTargetForHwnd(hwnd, TRUE, &ti->dcomp_target)) ||
      FAILED(impl_->dcomp_device->CreateVisual(&ti->dcomp_visual)) ||
      FAILED(impl_->dcomp_device->CreateEffectGroup(&ti->effect_group)) ||
      FAILED(ti->effect_group->SetOpacity(1.0f)) ||
      FAILED(ti->dcomp_visual->SetEffect(ti->effect_group.Get())) ||
      FAILED(ti->dcomp_visual->SetContent(ti->swap_chain.Get())) ||
      FAILED(ti->dcomp_target->SetRoot(ti->dcomp_visual.Get())) ||
      FAILED(impl_->dcomp_device->Commit())) {
    return false;
  }

  out.impl = std::move(ti);
  return true;
}

void LiquidGlassD3D11Runtime::destroy_surface_target(LiquidGlassSurfaceTarget& target) noexcept {
  if (!target.impl) return;
  if (target.impl->dcomp_target) {
    target.impl->dcomp_target->SetRoot(nullptr);
  }
  if (target.impl->dcomp_visual) {
    target.impl->dcomp_visual->SetEffect(nullptr);
    target.impl->dcomp_visual->SetContent(nullptr);
  }
  target.impl->effect_group.Reset();
  target.impl->roi.reset();
  if (impl_ && impl_->dcomp_device) {
    impl_->dcomp_device->Commit();
  }
  target.impl.reset();
}

void LiquidGlassD3D11Runtime::play_open_animation(
    LiquidGlassSurfaceTarget& target,
    float duration_sec) noexcept {
  if (!is_ready() || !impl_->dcomp_device || !target.impl || !target.impl->effect_group) {
    return;
  }
  if (duration_sec <= 0.005f) {
    target.impl->effect_group->SetOpacity(1.0f);
    impl_->dcomp_device->Commit();
    return;
  }
  ComPtr<IDCompositionAnimation> anim;
  if (FAILED(impl_->dcomp_device->CreateAnimation(&anim)) || !anim) {
    return;
  }
  const float d = duration_sec;
  const float c1 = 3.0f / d;
  const float c2 = -3.0f / (d * d);
  const float c3 = 1.0f / (d * d * d);
  if (SUCCEEDED(anim->AddCubic(0.0, 0.0f, c1, c2, c3)) &&
      SUCCEEDED(anim->End(static_cast<double>(d), 1.0f)) &&
      SUCCEEDED(target.impl->effect_group->SetOpacity(anim.Get()))) {
    impl_->dcomp_device->Commit();
  }
}

bool LiquidGlassD3D11Runtime::render_to_target(
    LiquidGlassSurfaceTarget& target,
    const LiquidGlassRenderParams& params) noexcept {
  if (!is_ready() || !impl_->duplication_enabled || !target.impl || !target.impl->rtv ||
      params.rects.empty() || params.width < 4 || params.height < 4) {
    return false;
  }

  const int32_t cx = params.origin_x + params.width / 2;
  const int32_t cy = params.origin_y + params.height / 2;
  auto* mon = impl_->find_monitor_for_point(cx, cy);
  if (!mon || !mon->has_frame || !mon->desktop_tex) {
    return false;
  }

  const int32_t mon_l = mon->desktop_rc.left;
  const int32_t mon_t = mon->desktop_rc.top;
  const int32_t mon_r = mon_l + mon->tex_w;
  const int32_t mon_b = mon_t + mon->tex_h;

  int32_t min_l = params.rects[0].screen_x;
  int32_t min_t = params.rects[0].screen_y;
  int32_t max_r = min_l + params.rects[0].width;
  int32_t max_b = min_t + params.rects[0].height;
  for (size_t i = 1; i < params.rects.size(); ++i) {
    min_l = (std::min)(min_l, params.rects[i].screen_x);
    min_t = (std::min)(min_t, params.rects[i].screen_y);
    max_r = (std::max)(max_r, params.rects[i].screen_x + params.rects[i].width);
    max_b = (std::max)(max_b, params.rects[i].screen_y + params.rects[i].height);
  }

  const int32_t roi_l = (std::max)(mon_l, min_l - kRoiBlurMarginPx);
  const int32_t roi_t = (std::max)(mon_t, min_t - kRoiBlurMarginPx);
  const int32_t roi_r = (std::min)(mon_r, max_r + kRoiBlurMarginPx);
  const int32_t roi_b = (std::min)(mon_b, max_b + kRoiBlurMarginPx);
  const int32_t roi_w = roi_r - roi_l;
  const int32_t roi_h = roi_b - roi_t;
  if (roi_w < 4 || roi_h < 4) {
    return false;
  }

  if (!impl_->ensure_roi_textures(target.impl->roi, roi_w, roi_h, mon->desktop_fmt)) {
    return false;
  }

  D3D11_BOX box{};
  box.left = static_cast<UINT>(roi_l - mon_l);
  box.top = static_cast<UINT>(roi_t - mon_t);
  box.right = static_cast<UINT>(roi_r - mon_l);
  box.bottom = static_cast<UINT>(roi_b - mon_t);
  box.front = 0;
  box.back = 1;
  impl_->ctx->CopySubresourceRegion(
      target.impl->roi.sharp_tex.Get(), 0, 0, 0, 0, mon->desktop_tex.Get(), 0, &box);

  if (!impl_->render_glass_pass(target.impl->roi, target.impl->rtv.Get(), params, roi_l, roi_t)) {
    return false;
  }

  HRESULT pres_hr = target.impl->swap_chain->Present(0, 0);
  if (FAILED(pres_hr)) {
    return false;
  }
  return SUCCEEDED(impl_->dcomp_device->Commit());
}

bool LiquidGlassD3D11Runtime::render_offscreen_test(
    const uint32_t* src_bgra,
    int32_t src_w,
    int32_t src_h,
    const LiquidGlassRenderParams& params,
    std::vector<uint32_t>& out_bgra) noexcept {
  if (!is_ready() || !src_bgra || src_w < 4 || src_h < 4 ||
      params.width < 4 || params.height < 4 || params.rects.empty()) {
    return false;
  }
  if (!impl_->ensure_roi_textures(impl_->test_roi, src_w, src_h, DXGI_FORMAT_B8G8R8A8_UNORM)) {
    return false;
  }

  impl_->ctx->UpdateSubresource(
      impl_->test_roi.sharp_tex.Get(),
      0,
      nullptr,
      src_bgra,
      static_cast<UINT>(src_w) * 4u,
      0);

  D3D11_TEXTURE2D_DESC dst_desc{};
  dst_desc.Width = static_cast<UINT>(params.width);
  dst_desc.Height = static_cast<UINT>(params.height);
  dst_desc.MipLevels = 1;
  dst_desc.ArraySize = 1;
  dst_desc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  dst_desc.SampleDesc.Count = 1;
  dst_desc.Usage = D3D11_USAGE_DEFAULT;
  dst_desc.BindFlags = D3D11_BIND_RENDER_TARGET;

  ComPtr<ID3D11Texture2D> out_tex;
  ComPtr<ID3D11RenderTargetView> out_rtv;
  if (FAILED(impl_->device->CreateTexture2D(&dst_desc, nullptr, &out_tex)) ||
      FAILED(impl_->device->CreateRenderTargetView(out_tex.Get(), nullptr, &out_rtv))) {
    return false;
  }

  if (!impl_->render_glass_pass(impl_->test_roi, out_rtv.Get(), params, 0, 0)) {
    return false;
  }

  D3D11_TEXTURE2D_DESC stg_desc = dst_desc;
  stg_desc.Usage = D3D11_USAGE_STAGING;
  stg_desc.BindFlags = 0;
  stg_desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;

  ComPtr<ID3D11Texture2D> staging;
  if (FAILED(impl_->device->CreateTexture2D(&stg_desc, nullptr, &staging))) {
    return false;
  }
  impl_->ctx->CopyResource(staging.Get(), out_tex.Get());

  D3D11_MAPPED_SUBRESOURCE mapped{};
  if (FAILED(impl_->ctx->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped))) {
    return false;
  }
  try {
    out_bgra.resize(static_cast<size_t>(params.width) * static_cast<size_t>(params.height));
  } catch (...) {
    impl_->ctx->Unmap(staging.Get(), 0);
    return false;
  }
  const auto* src_bytes = static_cast<const uint8_t*>(mapped.pData);
  for (int32_t y = 0; y < params.height; ++y) {
    std::memcpy(
        out_bgra.data() + static_cast<size_t>(y) * static_cast<size_t>(params.width),
        src_bytes + static_cast<size_t>(y) * mapped.RowPitch,
        static_cast<size_t>(params.width) * 4u);
  }
  impl_->ctx->Unmap(staging.Get(), 0);
  return true;
}

}  // namespace gg
