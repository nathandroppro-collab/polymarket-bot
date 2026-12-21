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
  const draw = (api: "WebGPU" | "WebGL2") =>
    page.evaluate(async (only) => {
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
      made.draw(batch, [0, 0, 1, 1]);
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
      const points = [
        [0, 0],
        [7, 16],
        [8, 16],
        [11, 47],
        [11, 48],
        [29, 29],
        [11, 25],
      ] as const;
      return { api: made.api, pixels: points.map(([x, y]) => at(x, y)) };
    }, api);
  const [blue, red] = [
    [0, 0, 255],
    [255, 0, 0],
  ];
  for (const api of ["WebGL2", "WebGPU"] as const) {
    const result = await draw(api);
    expect(result?.api).toBe(api);
    expect(result!.pixels.slice(0, 5)).toEqual([blue, blue, red, red, blue]);
    // Demi-transparence : la moitié du fond, à un niveau près selon la carte.
    const [mixed, over] = result!.pixels.slice(5) as [number[], number[]];
    [0, 127.5, 127.5].forEach((v, i) => expect(Math.abs(mixed[i]! - v)).toBeLessThanOrEqual(1));
    [127.5, 127.5, 0].forEach((v, i) => expect(Math.abs(over[i]! - v)).toBeLessThanOrEqual(1));
  }
});
