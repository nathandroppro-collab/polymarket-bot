import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";
import { launchOptions } from "../playwright.config";

test.use({
  launchOptions: {
    ...launchOptions,
    args: ["--enable-unsafe-webgpu", "--use-webgpu-adapter=swiftshader"],
  },
});

test("WebGPU et WebGL2 donnent les pixels attendus", async ({ page }) => {
  const output = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(import.meta.resolve("@orvane/renderer")),
        formats: ["iife"],
        name: "renderer",
      },
    },
  });
  const [bundle] = [output].flat() as { output: { code: string }[] }[];
  // Page vide : l'application, elle, afficherait ses propres canevas.
  await page.route("**/vide", (route) => route.fulfill({ contentType: "text/html", body: "" }));
  await page.goto("/vide");
  await page.evaluate(`${bundle!.output[0]!.code}; window.renderer = renderer`);
  // Avec une carte simulée, le navigateur plante en affichant un canevas WebGPU.
  // Le dessin est donc fait par le vrai rendu, mais dans une texture ordinaire.
  await page.evaluate(() => {
    const target: { device?: GPUDevice; texture?: GPUTexture } = {};
    Object.assign(window, { target });
    Object.assign(GPUCanvasContext.prototype, {
      configure({ device, format }: GPUCanvasConfiguration) {
        const RENDER_AND_COPY = 0x10 | 0x01;
        const size = [64, 64];
        target.device = device;
        target.texture = device.createTexture({ size, format, usage: RENDER_AND_COPY });
      },
      getCurrentTexture: () => target.texture,
    });
  });
  const places = [
    [0, 0],
    [7, 16],
    [8, 16],
    [11, 47],
    [11, 48],
    [29, 29],
    [11, 25],
    [33, 60],
    [33, 50],
    [41, 60],
    [41, 50],
    [50, 60],
    [50, 50],
    [57, 60],
  ] as const;
  const draw = (api: "WebGPU" | "WebGL2", smooth = 0) =>
    page.evaluate(
      async ([only, smooth, places]) => {
        const w = window as unknown as {
          renderer: typeof import("@orvane/renderer");
          target: { device: GPUDevice; texture: GPUTexture };
        };
        const SIZE = 64;
        const host = document.createElement("div");
        const made = await w.renderer.createRenderer(host, () => undefined, only);
        if (!made) return null;
        const canvas = host.querySelector("canvas")!;
        canvas.width = canvas.height = SIZE;
        const batch = new w.renderer.RectBatch();
        batch.add(8, 16, 4, 32, [1, 0, 0, 1]);
        batch.add(10, 20, 20, 10, [0, 1, 0, 0.5]);
        // Carte de 4 colonnes × 2 lignes dans le coin bas droit ; la première colonne
        // affichée est la troisième, et la dernière revient au début.
        const map = new w.renderer.HeatMap(4, 2);
        map.column(2).set([0, 16]);
        map.column(3).set([8, -1]);
        map.column(0).set([4, 40]);
        const heat = {
          map,
          ...{ x: 32, y: 48, width: 24, height: 16, first: 2, columns: 3, bottom: 0, rows: 2 },
          thresholds: Array.from({ length: 17 }, (_, i) => i),
          contrast: 1,
          smooth,
          colors: Array.from({ length: 8 }, (_, i) => [i / 7, i / 7, i / 7, 1] as const),
        };
        made.draw(batch, [0, 0, 1, 1], heat);
        let data: Uint8ClampedArray;
        if (only === "WebGL2") {
          const copy = new OffscreenCanvas(SIZE, SIZE).getContext("2d")!;
          copy.drawImage(canvas, 0, 0);
          ({ data } = copy.getImageData(0, 0, SIZE, SIZE));
        } else {
          const { device, texture } = w.target;
          const [COPY_DST, MAP_READ] = [0x08, 0x01];
          const buffer = device.createBuffer({
            size: SIZE * SIZE * 4,
            usage: COPY_DST | MAP_READ,
          });
          const encoder = device.createCommandEncoder();
          encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
          device.queue.submit([encoder.finish()]);
          await buffer.mapAsync(MAP_READ);
          data = new Uint8ClampedArray(buffer.getMappedRange());
          if (texture.format.startsWith("bgra"))
            for (let i = 0; i < data.length; i += 4)
              [data[i], data[i + 2]] = [data[i + 2]!, data[i]!];
        }
        const at = (x: number, y: number) => {
          const start = (y * SIZE + x) * 4;
          return [...data.slice(start, start + 3)];
        };
        return { api: made.api, pixels: places.map(([x, y]) => at(x, y)) };
      },
      [api, smooth, places] as const,
    );
  const [blue, red] = [
    [0, 0, 255],
    [255, 0, 0],
  ];
  for (const api of ["WebGL2", "WebGPU"] as const) {
    const result = await draw(api);
    expect(result?.api).toBe(api);
    expect(result!.pixels.slice(0, 5)).toEqual([blue, blue, red, red, blue]);
    // Demi-transparence : la moitié du fond, à un niveau près selon la carte.
    const [mixed, over] = result!.pixels.slice(5, 7) as [number[], number[]];
    [0, 127.5, 127.5].forEach((v, i) => expect(Math.abs(mixed[i]! - v)).toBeLessThanOrEqual(1));
    // Valeurs 0, 16, 8, inconnue, 4, au-delà du maximum, puis hors de la carte.
    const shades = [0, 255, 127.5, null, 63.75, 255, null];
    result!.pixels.slice(7).forEach((pixel, i) => {
      const shade = shades[i];
      if (shade === null || shade === undefined) expect(pixel).toEqual(blue);
      else for (const v of pixel) expect(Math.abs(v - shade)).toBeLessThanOrEqual(1);
    });
    [127.5, 127.5, 0].forEach((v, i) => expect(Math.abs(over[i]! - v)).toBeLessThanOrEqual(1));
    // Lissage : moyenne des intensités voisines connues, pondérée par la distance.
    // La carte est circulaire : la colonne 0 est aussi la 4.
    const known: Record<string, number> = {
      ...{ "0,0": 0.25, "0,1": 1, "2,0": 0, "2,1": 1, "3,0": 0.5, "4,0": 0.25, "4,1": 1 },
    };
    for (const reach of [1, 2]) {
      const smooth = await draw(api, reach);
      const points = [
        [33, 60],
        [33, 50],
        [41, 60],
        [50, 60],
        [50, 50],
      ] as const;
      for (const [x, y] of points) {
        const [column, row] = [2 + (x + 0.5 - 32) / 8, (64 - y - 0.5) / 8];
        let [sum, total] = [0, 0];
        for (const [key, value] of Object.entries(known)) {
          const [c, r] = key.split(",").map(Number) as [number, number];
          const near = (d: number) => Math.max(0, 1 - Math.abs(d) / reach);
          const weight = near(column - c - 0.5) * near(row - r - 0.5);
          sum += weight * value;
          total += weight;
        }
        const pixel = smooth!.pixels[places.findIndex(([a, b]) => a === x && b === y)]!;
        for (const v of pixel) expect(Math.abs(v - (sum / total) * 255)).toBeLessThanOrEqual(1.5);
      }
    }
  }
});
