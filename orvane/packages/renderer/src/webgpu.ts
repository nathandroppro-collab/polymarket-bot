import { STRIDE, type RectRenderer } from "./index";

// Global décrit par la norme mais encore absent des types de TypeScript.
declare const GPUBufferUsage: Record<"UNIFORM" | "VERTEX" | "COPY_DST", number>;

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
    draw(batch, [r, g, b]) {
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
