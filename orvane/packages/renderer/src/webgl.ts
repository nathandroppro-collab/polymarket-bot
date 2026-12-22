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

const HEAT_VERTEX = `#version 300 es
uniform vec2 size;
uniform vec4 heat[${VECTORS}];
out vec2 at;
void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = (heat[0].xy + at * heat[0].zw) / size * 2.0 - 1.0;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
const HEAT_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 heat[${VECTORS}];
uniform highp sampler2D map;
in vec2 at;
out vec4 pixel;
float threshold(int i) { return heat[3 + i / 4][i % 4]; }
float value(vec2 cell) {
  if (cell.y < 0.0 || cell.y >= heat[2].y) return -1.0;
  return texelFetch(map, ivec2(int(cell.y), int(mod(cell.x, heat[2].x))), 0).r;
}
// Les seuils vont en croissant : quatre comparaisons suffisent à trouver le bon intervalle.
float intensity(float v) {
  if (v < threshold(0)) return 0.0;
  int i = 0;
  for (int jump = ${STEPS / 2}; jump > 0; jump /= 2) if (v >= threshold(i + jump)) i += jump;
  float low = threshold(i);
  float high = threshold(i + 1);
  float part = high > low ? min((v - low) / (high - low), 1.0) : 1.0;
  return (float(i) + part) / ${STEPS}.0;
}
void main() {
  vec2 p = vec2(heat[1].x + at.x * heat[1].y, heat[1].z + (1.0 - at.y) * heat[1].w);
  float v = value(floor(p));
  if (v < 0.0) discard;
  float reach = heat[2].w;
  float level = 0.0;
  if (reach == 0.0) level = intensity(v);
  else {
    // Moyenne des cases voisines connues, d'autant plus légères qu'elles sont loin.
    vec2 center = p - 0.5;
    vec2 base = floor(center);
    float total = 0.0;
    int least = reach > 1.0 ? -1 : 0;
    for (int i = least; i <= 1 - least; i++) for (int j = least; j <= 1 - least; j++) {
      vec2 cell = base + vec2(float(i), float(j));
      vec2 weights = max(1.0 - abs(center - cell) / reach, 0.0);
      float weight = weights.x * weights.y;
      if (weight == 0.0) continue;
      float near = value(cell);
      if (near < 0.0) continue;
      level += weight * intensity(near);
      total += weight;
    }
    level /= total;
  }
  float s = pow(level, heat[2].z) * ${STOPS - 1}.0;
  int stop = int(min(floor(s), ${STOPS - 2}.0));
  pixel = mix(heat[8 + stop], heat[9 + stop], s - float(stop));
}`;

function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? "WebGL2");
  return program;
}

export function createWebGl(canvas: HTMLCanvasElement, onLost: () => void): RectRenderer {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl) throw new Error("WebGL2 indisponible");
  const program = build(gl, VERTEX, FRAGMENT);
  const heatProgram = build(gl, HEAT_VERTEX, HEAT_FRAGMENT);
  const heatSize = gl.getUniformLocation(heatProgram, "size");
  const heatData = gl.getUniformLocation(heatProgram, "heat");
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
  let disposed = false;
  let capacity = 0;
  canvas.addEventListener("webglcontextlost", () => {
    if (!disposed) onLost();
  });
  let shown: HeatLayer["map"] | null = null;
  let texture: WebGLTexture | null = null;
  const drawHeat = (h: HeatLayer) => {
    if (shown !== h.map) {
      shown = h.map;
      for (let x = 0; x < h.map.width; x++) h.map.stale.add(x);
      gl.deleteTexture(texture);
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, h.map.height, h.map.width);
      // Les textures flottantes ne se lissent pas : chaque case garde sa valeur exacte.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    const { data, height } = h.map;
    upload(h.map, (first, count) => {
      const part = data.subarray(first * height, (first + count) * height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, first, height, count, gl.RED, gl.FLOAT, part);
    });
    gl.useProgram(heatProgram);
    gl.uniform2f(heatSize, canvas.width, canvas.height);
    gl.uniform4fv(heatData, heatUniforms(h));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  return {
    api: "WebGL2",
    draw(batch, [r, g, b], heat) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(r, g, b, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (heat) drawHeat(heat);
      gl.useProgram(program);
      gl.uniform2f(size, canvas.width, canvas.height);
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
  };
}
