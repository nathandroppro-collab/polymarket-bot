import { STRIDE, type RectRenderer } from "./index";

const VERTEX = `#version 300 es
uniform vec2 size;
layout(location = 0) in vec4 rect;
layout(location = 1) in vec4 color;
out vec4 tint;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = (rect.xy + corner * rect.zw) / size * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  tint = color;
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 tint;
out vec4 pixel;
void main() { pixel = tint; }`;

export function createWebGl(canvas: HTMLCanvasElement, onLost: () => void): Promise<RectRenderer> {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) return Promise.reject(new Error("WebGL2 indisponible"));
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    return Promise.reject(new Error(gl.getProgramInfoLog(program) ?? "WebGL2"));
  const size = gl.getUniformLocation(program, "size");
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const location of [0, 1]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 4, gl.FLOAT, false, STRIDE * 4, location * 16);
    gl.vertexAttribDivisor(location, 1);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(program);

  let disposed = false;
  let capacity = 0;
  canvas.addEventListener("webglcontextlost", () => {
    if (!disposed) onLost();
  });
  return Promise.resolve({
    api: "WebGL2",
    draw(batch, [r, g, b]) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.clearColor(r, g, b, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (batch.data.byteLength > capacity) {
        capacity = batch.data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, capacity, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data, 0, batch.count * STRIDE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.count);
    },
    dispose() {
      disposed = true;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  });
}
