import {
  heatUniforms,
  STEPS,
  STOPS,
  STRIDE,
  VECTORS,
  upload,
  type HeatLayer,
  type RectRenderer,
} from "./scene";

// Global décrit par la norme mais encore absent des types de TypeScript.
declare const GPUBufferUsage: Record<"UNIFORM" | "VERTEX" | "COPY_DST", number>;
declare const GPUTextureUsage: Record<"TEXTURE_BINDING" | "COPY_DST", number>;

const SHADER = `
@group(0) @binding(0) var<uniform> size: vec2f;
struct Out { @builtin(position) position: vec4f, @location(0) tint: vec4f }
@vertex fn vertex(
  @builtin(vertex_index) i: u32, @location(0) rect: vec4f, @location(1) color: vec4f,
) -> Out {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = (rect.xy + corner * rect.zw) / size * 2.0 - 1.0;
  return Out(vec4f(p.x, -p.y, 0.0, 1.0), color);
}
@fragment fn fragment(in: Out) -> @location(0) vec4f { return in.tint; }`;

const HEAT_SHADER = `
struct Heat { size: vec4f, heat: array<vec4f, ${VECTORS}> }
@group(0) @binding(0) var<uniform> u: Heat;
@group(0) @binding(1) var map: texture_2d<f32>;
struct Out { @builtin(position) position: vec4f, @location(0) at: vec2f }
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Out {
  let at = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = (u.heat[0].xy + at * u.heat[0].zw) / u.size.xy * 2.0 - 1.0;
  return Out(vec4f(p.x, -p.y, 0.0, 1.0), at);
}
fn threshold(i: i32) -> f32 { return u.heat[3 + i / 4][i % 4]; }
fn value(cell: vec2f) -> f32 {
  if (cell.y < 0.0 || cell.y >= u.heat[2].y) { return -1.0; }
  let column = cell.x - floor(cell.x / u.heat[2].x) * u.heat[2].x;
  return textureLoad(map, vec2i(i32(cell.y), i32(column)), 0).r;
}
// Les seuils vont en croissant : quatre comparaisons suffisent à trouver le bon intervalle.
fn intensity(v: f32) -> f32 {
  if (v < threshold(0)) { return 0.0; }
  var i = 0;
  for (var jump = ${STEPS / 2}; jump > 0; jump /= 2) {
    if (v >= threshold(i + jump)) { i += jump; }
  }
  let low = threshold(i);
  let high = threshold(i + 1);
  var part = 1.0;
  if (high > low) { part = min((v - low) / (high - low), 1.0); }
  return (f32(i) + part) / ${STEPS}.0;
}
@fragment fn fragment(in: Out) -> @location(0) vec4f {
  let p = vec2f(
    u.heat[1].x + in.at.x * u.heat[1].y,
    u.heat[1].z + (1.0 - in.at.y) * u.heat[1].w,
  );
  let v = value(floor(p));
  if (v < 0.0) { discard; }
  let reach = u.heat[2].w;
  var level = 0.0;
  if (reach == 0.0) { level = intensity(v); }
  else {
    // Moyenne des cases voisines connues, d'autant plus légères qu'elles sont loin.
    let center = p - 0.5;
    let base = floor(center);
    var total = 0.0;
    let least = select(0, -1, reach > 1.0);
    for (var i = least; i <= 1 - least; i++) {
      for (var j = least; j <= 1 - least; j++) {
        let cell = base + vec2f(f32(i), f32(j));
        let weights = max(vec2f(1.0) - abs(center - cell) / reach, vec2f(0.0));
        let weight = weights.x * weights.y;
        if (weight == 0.0) { continue; }
        let near = value(cell);
        if (near < 0.0) { continue; }
        level += weight * intensity(near);
        total += weight;
      }
    }
    level /= total;
  }
  let s = pow(level, u.heat[2].z) * ${STOPS - 1}.0;
  let stop = i32(min(floor(s), ${STOPS - 2}.0));
  return mix(u.heat[8 + stop], u.heat[9 + stop], s - f32(stop));
}`;

export async function createWebGpu(
  canvas: HTMLCanvasElement,
  onLost: () => void,
): Promise<RectRenderer> {
  const adapter = await (navigator as { gpu?: GPU }).gpu?.requestAdapter();
  if (!adapter) throw new Error("WebGPU indisponible");
  const device = await adapter.requestDevice();
  const context = canvas.getContext("webgpu") as GPUCanvasContext | null;
  if (!context) throw new Error("WebGPU indisponible");
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: "opaque" });

  const module = device.createShaderModule({ code: SHADER });
  const pipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    primitive: { topology: "triangle-strip" },
    vertex: {
      module,
      buffers: [
        {
          arrayStride: STRIDE * 4,
          stepMode: "instance",
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x4" },
            { shaderLocation: 1, offset: 16, format: "float32x4" },
          ],
        },
      ],
    },
    fragment: {
      module,
      targets: [
        {
          format,
          blend: {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
          },
        },
      ],
    },
  });
  const heatModule = device.createShaderModule({ code: HEAT_SHADER });
  const heatPipeline = await device.createRenderPipelineAsync({
    layout: "auto",
    primitive: { topology: "triangle-strip" },
    vertex: { module: heatModule },
    fragment: { module: heatModule, targets: [{ format }] },
  });
  const heatUniform = device.createBuffer({
    size: 16 + VECTORS * 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  let shown: HeatLayer["map"] | null = null;
  let texture: GPUTexture | null = null;
  let heatGroup: GPUBindGroup | null = null;
  const prepareHeat = (h: HeatLayer) => {
    if (shown !== h.map) {
      shown = h.map;
      for (let x = 0; x < h.map.width; x++) h.map.stale.add(x);
      texture?.destroy();
      texture = device.createTexture({
        size: [h.map.height, h.map.width],
        format: "r32float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      heatGroup = device.createBindGroup({
        layout: heatPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: heatUniform } },
          { binding: 1, resource: texture.createView() },
        ],
      });
    }
    const { data, height } = h.map;
    upload(h.map, (first, count) => {
      device.queue.writeTexture(
        { texture: texture!, origin: [0, first] },
        data,
        { offset: first * height * 4, bytesPerRow: height * 4 },
        [height, count],
      );
    });
    device.queue.writeBuffer(heatUniform, 0, new Float32Array([canvas.width, canvas.height]));
    device.queue.writeBuffer(heatUniform, 16, heatUniforms(h));
  };

  const uniform = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniform } }],
  });

  let rects: GPUBuffer | null = null;
  let disposed = false;
  void device.lost.then(() => {
    if (!disposed) onLost();
  });
  return {
    api: "WebGPU",
    draw(batch, [r, g, b], heat) {
      if (heat) prepareHeat(heat);
      if (!rects || rects.size < batch.data.byteLength) {
        rects?.destroy();
        rects = device.createBuffer({
          size: batch.data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      device.queue.writeBuffer(uniform, 0, new Float32Array([canvas.width, canvas.height]));
      device.queue.writeBuffer(rects, 0, batch.data, 0, batch.count * STRIDE);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: context.getCurrentTexture().createView(),
            clearValue: { r, g, b, a: 1 },
            loadOp: "clear",
            storeOp: "store",
          },
        ],
      });
      if (heat) {
        pass.setPipeline(heatPipeline);
        pass.setBindGroup(0, heatGroup);
        pass.draw(4);
      }
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, rects);
      pass.draw(4, batch.count);
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      disposed = true;
      device.destroy();
    },
  };
}
