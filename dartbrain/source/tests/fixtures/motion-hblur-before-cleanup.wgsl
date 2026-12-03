
@group(0) @binding(0) var sourceTexture: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var<storage, read_write> currentGray: array<u32>;
@group(0) @binding(3) var<storage, read_write> hBlur: array<u32>;

struct Params {
  analyzeSize: u32,
  _pad0: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(4) var<uniform> params: Params;

fn sampleDownscaledRgb(uv: vec2<f32>) -> vec3<f32> {
  let sourceDimensions = textureDimensions(sourceTexture);
  if (sourceDimensions.x <= params.analyzeSize && sourceDimensions.y <= params.analyzeSize) {
    return textureSampleLevel(sourceTexture, sourceSampler, uv, 0.0).rgb;
  }

  let sourceSize = vec2<f32>(f32(sourceDimensions.x), f32(sourceDimensions.y));
  let minUv = vec2<f32>(0.5, 0.5) / sourceSize;
  let maxUv = vec2<f32>(1.0, 1.0) - minUv;
  var rgbSum = vec3<f32>(0.0, 0.0, 0.0);

  for (var sampleY = 0u; sampleY < 4u; sampleY = sampleY + 1u) {
    for (var sampleX = 0u; sampleX < 4u; sampleX = sampleX + 1u) {
      let sampleOffset = ((vec2<f32>(f32(sampleX), f32(sampleY)) + vec2<f32>(0.5, 0.5)) / 4.0) - vec2<f32>(0.5, 0.5);
      let sampleUv = clamp(uv + (sampleOffset / f32(params.analyzeSize)), minUv, maxUv);
      rgbSum = rgbSum + textureSampleLevel(sourceTexture, sourceSampler, sampleUv, 0.0).rgb;
    }
  }

  return rgbSum / 16.0;
}

fn sampleGrayAt(x: i32, y: i32) -> u32 {
  let uvf = vec2<f32>(f32(x), f32(y)) + vec2<f32>(0.5, 0.5);
  let uv = uvf / f32(params.analyzeSize);
  let rgb = sampleDownscaledRgb(uv);
  let grayF = dot(rgb, vec3<f32>(0.299, 0.587, 0.114)) * 255.0;
  return u32(round(clamp(grayF, 0.0, 255.0)));
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= params.analyzeSize || id.y >= params.analyzeSize) {
    return;
  }

  let x = i32(id.x);
  let y = i32(id.y);
  let size = i32(params.analyzeSize);
  let index = id.y * params.analyzeSize + id.x;

  // Horizontal 5-tap Gaussian [1, 4, 6, 4, 1] — each neighbour re-samples the source
  // independently so there is no cross-thread data dependency inside the dispatch.
  var hSum = u32(0);
  let weights = array<i32, 5>(1, 4, 6, 4, 1);
  for (var i = 0u; i < 5u; i = i + 1u) {
    let ox = i32(i) - 2i;
    let sx = clamp(x + ox, 0i, size - 1i);
    let g = sampleGrayAt(sx, y);
    hSum = hSum + g * u32(weights[i]);
  }
  hBlur[index] = hSum;

  // Also store the raw (un-blurred) centre-pixel grayscale — unused by the motion
  // pipeline but kept so the CPU/GPU paths write identical state for tests.
  currentGray[index] = sampleGrayAt(x, y);
}
