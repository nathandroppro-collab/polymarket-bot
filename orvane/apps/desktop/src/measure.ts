export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  // Rang le plus proche : la valeur rendue a toujours été observée.
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? Number.NaN;
}

export function measureFrames(durationMs: number): Promise<{ fps: number; p99: number }> {
  return new Promise((resolve, reject) => {
    const gaps: number[] = [];
    let first = 0;
    let last = 0;
    // Une fenêtre masquée ne reçoit plus d'images : mieux vaut échouer que se figer.
    const guard = setTimeout(() => reject(new Error("NO_FRAMES")), durationMs * 3);
    const tick = (now: number) => {
      if (first === 0) first = now;
      else gaps.push(now - last);
      last = now;
      if (now - first < durationMs) return void requestAnimationFrame(tick);
      clearTimeout(guard);
      resolve({ fps: (gaps.length / (last - first)) * 1000, p99: percentile(gaps, 0.99) });
    };
    requestAnimationFrame(tick);
  });
}

export interface Graphics {
  webgpu: string | null;
  /** WebGL2 dans un canevas hors écran, donc utilisable dans un worker. */
  webglOffscreen: string | null;
  /** WebGL2 dans un canevas ordinaire, sur le fil principal. */
  webgl: string | null;
}

function webglName(canvas: OffscreenCanvas | HTMLCanvasElement): string | null {
  const gl = (canvas as HTMLCanvasElement).getContext("webgl2");
  if (!gl) return null;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return name;
}

let detected: Promise<Graphics> | undefined;
/**
 * Nom du pilote si la capacité existe vraiment, sinon `null`. Un seul essai par
 * session : libérer de force un contexte WebGL ferait perdre leur carte aux
 * graphiques déjà affichés en WebGPU (constaté avec Chromium).
 */
export function detectGraphics(): Promise<Graphics> {
  return (detected ??= detect());
}

async function detect(): Promise<Graphics> {
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<GpuAdapter | null> } }).gpu;
  const adapter = await gpu?.requestAdapter().catch(() => null);
  return {
    webgpu: adapter ? [adapter.info.vendor, adapter.info.architecture].join(" ").trim() : null,
    webglOffscreen:
      typeof OffscreenCanvas === "undefined" ? null : webglName(new OffscreenCanvas(1, 1)),
    webgl: webglName(document.createElement("canvas")),
  };
}

interface GpuAdapter {
  info: { vendor: string; architecture: string };
}
