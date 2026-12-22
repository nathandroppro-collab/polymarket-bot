import {
  geoBounds,
  geoCentroid,
  geoCircle,
  geoContains,
  geoDistance,
  geoGraticule,
  geoInterpolate,
  geoOrthographic,
  geoPath,
} from "d3-geo";
import type { Feature, Geometry } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { isOpen, VENUES, type Venue } from "../calc/tools";
import { app, useApp } from "../state";
import { BY_ID, countryName } from "./countries";
import { sunAt, vector } from "./sun";
import { tr } from "../screens/model";

type Point = [number, number];
interface Land {
  code: string | null;
  shape: Feature;
  bounds: [Point, Point];
  center: Point;
  /** Largeur en degrés : décide à partir de quel agrandissement le nom s'écrit. */
  wide: number;
}
type Dot = readonly [number, number, number];
interface World {
  lands: Land[];
  borders: Feature;
  /** Points régulièrement espacés sur les terres : de loin, puis de près. */
  far: Dot[];
  near: Dot[];
}

let world: Promise<World> | null = null;
/** Lu une fois, à la première ouverture du globe. */
function load(): Promise<World> {
  world ??= import("world-atlas/countries-110m.json").then((m) => {
    const atlas = m.default as unknown as Topology<{
      countries: GeometryCollection<{ name: string }>;
      land: GeometryCollection;
    }>;
    const all = feature(atlas, atlas.objects.countries).features;
    const lands = all.map((shape): Land => {
      const bounds = geoBounds(shape);
      const [[west, south], [east, north]] = bounds;
      return {
        code: BY_ID.get(String(shape.id))?.code ?? null,
        shape,
        bounds,
        center: middle(shape),
        wide: Math.min((east - west + 360) % 360, 2 * (north - south)),
      };
    });
    const borders = { type: "Feature", properties: null, geometry: collect(all) } as const;
    return { lands, borders, ...scatter(lands) };
  });
  return world;
}
const collect = (all: Feature[]): Geometry => ({
  type: "GeometryCollection",
  geometries: all.map((f) => f.geometry),
});
/** Centre de la plus grande partie : celui de la France ne tombe pas dans l'Atlantique. */
function middle(shape: Feature): Point {
  const { geometry } = shape;
  if (geometry.type !== "MultiPolygon") return geoCentroid(shape);
  const size = (c: number[][][]) => {
    const [[a, b], [e, d]] = geoBounds({ type: "Polygon", coordinates: c });
    return ((e - a + 360) % 360) * (d - b);
  };
  const [most] = [...geometry.coordinates].sort((a, b) => size(b) - size(a));
  return geoCentroid({ type: "Polygon", coordinates: most! });
}

/** Agrandissement à partir duquel la trame serrée remplace l'autre. */
const CLOSE = 1.7;
/** Spirales régulières sur la sphère ; un planisphère peint dit quels points tombent sur une terre. */
function scatter(lands: Land[]): Pick<World, "far" | "near"> {
  const [w, h] = [1440, 720];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const x = (lon: number) => ((lon + 180) / 360) * w;
  const y = (lat: number) => ((90 - lat) / 180) * h;
  ctx.fillStyle = "#fff";
  for (const {
    shape: { geometry },
  } of lands) {
    const parts =
      geometry.type === "Polygon"
        ? [geometry.coordinates]
        : geometry.type === "MultiPolygon"
          ? geometry.coordinates
          : [];
    for (const rings of parts)
      // Une terre à cheval sur l'antiméridien se dessine des deux côtés de la carte.
      for (const shift of [-360, 0, 360]) {
        ctx.beginPath();
        for (const ring of rings) {
          let before = ring[0]![0]!;
          ring.forEach(([lon = 0, lat = 0], k) => {
            before = lon - 360 * Math.round((lon - before) / 360);
            const at = [x(before + shift), y(lat)] as const;
            if (k) ctx.lineTo(...at);
            else ctx.moveTo(...at);
          });
        }
        ctx.fill("evenodd");
      }
  }
  const { data } = ctx.getImageData(0, 0, w, h);
  const turn = Math.PI * (3 - Math.sqrt(5));
  const spiral = (count: number) => {
    const out: Dot[] = [];
    for (let i = 0; i < count; i++) {
      const lat = (Math.asin(1 - (2 * (i + 0.5)) / count) * 180) / Math.PI;
      const lon = (((i * turn * 180) / Math.PI) % 360) - 180;
      const at = 4 * (Math.floor(y(lat)) * w + Math.floor(x(lon)));
      if (data[at + 3]! > 127) out.push(vector([lon, lat]));
    }
    return out;
  };
  return { far: spiral(16_000), near: spiral(70_000) };
}

/** Teinte d'un pays : la couleur dit le signe, l'intensité la grandeur, de 0 à 1. */
export interface Shade {
  ink: "accent" | "buy" | "sell";
  part: number;
}
export interface Scene {
  selected: string | null;
  venues: boolean;
  night: boolean;
  names: boolean;
  spin: boolean;
  /** `null` : carte sans donnée. */
  levels: ReadonlyMap<string, Shade> | null;
}
export interface Frame {
  x: number;
  y: number;
  radius: number;
}
export interface Hover {
  code: string | null;
  venue: Venue | null;
  x: number;
  y: number;
}
const FRAMES_MS = 1000 / 30;
const [NEAR, FAR] = [0.85, 9];

export class GlobeView {
  private readonly canvas = document.createElement("canvas");
  private readonly ctx = this.canvas.getContext("2d")!;
  private readonly projection = geoOrthographic().clipAngle(90).precision(0.5);
  private world: World | null = null;
  private scene: Scene;
  private frame: Frame = { x: 0, y: 0, radius: 1 };
  private zoom = 1;
  private rotation: Point = [new Date().getTimezoneOffset() / 4, -28];
  private hover: Hover | null = null;
  private pressed: { x: number; y: number; moved: boolean } | null = null;
  private speed: Point = [0, 0];
  private flight: { from: number; run: (part: number) => void } | null = null;
  private asked = 0;
  private painted = 0;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    private readonly host: HTMLElement,
    scene: Scene,
    private readonly events: {
      hover: (h: Hover | null) => void;
      pick: (code: string | null) => void;
    },
  ) {
    this.scene = scene;
    host.prepend(this.canvas);
    const listen = <K extends keyof HTMLElementEventMap>(
      type: K,
      run: (e: HTMLElementEventMap[K]) => void,
    ) => {
      this.canvas.addEventListener(type, run as EventListener, { passive: false });
    };
    listen("pointerdown", (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.pressed = { x: e.clientX, y: e.clientY, moved: false };
      this.speed = [0, 0];
      this.flight = null;
    });
    listen("pointermove", (e) => this.move(e));
    listen("pointerup", (e) => {
      const { pressed } = this;
      this.pressed = null;
      if (pressed && !pressed.moved) this.events.pick(this.at(e)?.code ?? null);
      this.wake();
    });
    listen("pointercancel", () => (this.pressed = null));
    listen("pointerleave", () => this.tell(null));
    listen("wheel", (e) => {
      e.preventDefault();
      this.scaleBy(Math.exp(-e.deltaY * 0.0016));
    });
    const minute = setInterval(() => this.wake(), 30_000);
    this.cleanup.push(
      () => clearInterval(minute),
      useApp.subscribe((s, before) => {
        if (s.settings !== before.settings) this.wake();
      }),
    );
    void document.fonts.ready.then(() => this.wake());
    void load().then((w) => {
      this.world = w;
      this.host.dataset["ready"] = "true";
      this.wake();
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.asked);
    for (const end of this.cleanup) end();
    this.canvas.remove();
  }
  place(width: number, height: number, frame: Frame): void {
    const scale = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * scale);
    this.canvas.height = Math.round(height * scale);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.frame = frame;
    this.wake();
  }
  show(scene: Scene): void {
    this.scene = scene;
    this.wake();
  }
  scaleBy(factor: number): void {
    this.zoom = Math.min(FAR, Math.max(NEAR, this.zoom * factor));
    this.wake();
  }
  turn(lon: number, lat: number): void {
    this.flight = null;
    this.rotation = [
      this.rotation[0] + lon / this.zoom,
      this.tilt(this.rotation[1] + lat / this.zoom),
    ];
    this.wake();
  }
  /** Amène un pays ou une ville au centre, d'un mouvement. */
  fly(to: string | Point): void {
    const target =
      typeof to === "string" ? this.world?.lands.find((l) => l.code === to)?.center : to;
    const point = target ?? VENUES.find((v) => v.country === to)?.at;
    if (!point) return;
    const path = geoInterpolate(this.center(), [...point] as Point);
    const wide =
      typeof to === "string" ? (this.world?.lands.find((l) => l.code === to)?.wide ?? 6) : 6;
    const [first, last] = [this.zoom, Math.max(1, Math.min(4, 42 / Math.max(6, wide)))];
    const run = (part: number) => {
      const eased = 1 - (1 - part) ** 3;
      const [lon, lat] = path(eased);
      this.rotation = [-lon, -lat];
      this.zoom = first * (last / first) ** eased;
    };
    this.speed = [0, 0];
    if (moving()) this.flight = { from: performance.now(), run };
    else run(1);
    this.wake();
  }
  /** Pays au milieu du disque. */
  middle(): string | null {
    return this.landAt(this.center())?.code ?? null;
  }

  private center(): Point {
    return [-this.rotation[0], -this.rotation[1]];
  }
  private readonly tilt = (v: number) => Math.max(-85, Math.min(85, v));

  private move(e: PointerEvent): void {
    const { pressed } = this;
    if (!pressed) {
      this.tell(this.at(e));
      return;
    }
    const [dx, dy] = [e.clientX - pressed.x, e.clientY - pressed.y];
    if (!pressed.moved && Math.hypot(dx, dy) < 4) return;
    pressed.moved = true;
    Object.assign(pressed, { x: e.clientX, y: e.clientY });
    const degrees = 180 / Math.PI / (this.frame.radius * this.zoom);
    this.speed = [dx * degrees, -dy * degrees];
    this.rotation = [this.rotation[0] + this.speed[0], this.tilt(this.rotation[1] + this.speed[1])];
    this.tell(null);
    this.wake();
  }
  private tell(h: Hover | null): void {
    if (h?.code === this.hover?.code && h?.venue === this.hover?.venue && !h) return;
    const same = h?.code === this.hover?.code && h?.venue === this.hover?.venue;
    this.hover = h;
    this.canvas.style.cursor = h?.code ? "pointer" : "grab";
    this.events.hover(h);
    if (!same) this.wake();
  }
  private at(e: PointerEvent): Hover | null {
    const box = this.canvas.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    if (Math.hypot(x - this.frame.x, y - this.frame.y) > this.frame.radius) return null;
    this.aim();
    if (this.scene.venues) {
      let [best, least]: [Venue | null, number] = [null, 11];
      for (const v of VENUES) {
        const p = this.visible(v.at) && this.projection([...v.at]);
        const far = p ? Math.hypot(p[0] - x, p[1] - y) : Infinity;
        if (far < least) [best, least] = [v, far];
      }
      if (best) return { code: best.country, venue: best, x, y };
    }
    const point = this.projection.invert?.([x, y]);
    const land = point && this.landAt(point);
    return land?.code ? { code: land.code, venue: null, x, y } : null;
  }
  private landAt(point: Point): Land | null {
    const [lon, lat] = point;
    for (const l of this.world?.lands ?? []) {
      const [[west, south], [east, north]] = l.bounds;
      if (lat < south || lat > north) continue;
      if (west <= east ? lon < west || lon > east : lon < west && lon > east) continue;
      if (geoContains(l.shape, point)) return l;
    }
    return null;
  }
  private readonly visible = (at: readonly [number, number]) =>
    geoDistance([...at], this.center()) < 1.5;

  private wake(): void {
    this.asked ||= requestAnimationFrame(this.step);
  }
  private readonly step = (now: number) => {
    this.asked = 0;
    let again = false;
    if (this.flight) {
      const part = Math.min(1, Math.max(0, (now - this.flight.from) / 700));
      this.flight.run(part);
      if (part < 1) again = true;
      else this.flight = null;
    } else if (!this.pressed) {
      const [a, b] = this.speed;
      if (moving() && Math.hypot(a, b) > 0.01 / this.zoom) {
        this.rotation = [this.rotation[0] + a, this.tilt(this.rotation[1] + b)];
        this.speed = [a * 0.94, b * 0.94];
        again = true;
      } else if (this.scene.spin && moving() && document.visibilityState === "visible") {
        // Trente images par seconde suffisent à une rotation lente.
        if (now - this.painted < FRAMES_MS - 2) {
          this.wake();
          return;
        }
        this.rotation = [
          this.rotation[0] + Math.min(100, now - this.painted) * 0.004,
          this.rotation[1],
        ];
        again = true;
      }
    }
    this.painted = now;
    this.paint();
    if (again) this.wake();
  };
  private aim(): void {
    const { x, y, radius } = this.frame;
    this.projection
      .translate([x, y])
      .scale(radius * this.zoom)
      .rotate(this.rotation);
  }

  private paint(): void {
    const { ctx, frame, world: earth, scene } = this;
    const scale = window.devicePixelRatio || 1;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width / scale, this.canvas.height / scale);
    if (frame.radius < 20) return;
    this.aim();
    const css = getComputedStyle(this.host);
    const ink = (name: string) => css.getPropertyValue(`--${name}`).trim();
    const colors = {
      ground: ink("ground"),
      panel: ink("panel"),
      raised: ink("raised"),
      line: ink("line"),
      text: ink("text"),
      muted: ink("muted"),
      accent: ink("accent"),
      buy: ink("buy"),
      sell: ink("sell"),
    };
    const path = geoPath(this.projection, ctx);
    const radius = Math.min(frame.radius, frame.radius * this.zoom);
    const now = Date.now();
    const sun = sunAt(now);
    const disc = () => {
      ctx.beginPath();
      ctx.arc(frame.x, frame.y, radius, 0, 2 * Math.PI);
    };
    const line = (shape: Parameters<typeof path>[0], color: string, width = 1, alpha = 1) => {
      ctx.beginPath();
      path(shape);
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.globalAlpha = 1;
    };
    const fill = (shape: Parameters<typeof path>[0], color: string, alpha = 1) => {
      ctx.beginPath();
      path(shape);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    ctx.save();
    disc();
    ctx.clip();
    ctx.fillStyle = colors.panel;
    ctx.fill();
    // Un méridien toutes les heures.
    line(geoGraticule().step([15, 15])(), colors.line, 1, 0.55);
    if (earth) {
      fill(earth.borders, colors.raised);
      if (scene.levels)
        for (const l of earth.lands) {
          const level = l.code ? scene.levels.get(l.code) : undefined;
          if (level) fill(l.shape, colors[level.ink], 0.1 + 0.75 * level.part);
        }
      if (!scene.levels) this.paintDots(earth, scene.night ? vector(sun) : null, colors);
      line(earth.borders, colors.muted, 1, 0.4);
    }
    if (scene.night) {
      const night: Point = [sun[0] > 0 ? sun[0] - 180 : sun[0] + 180, -sun[1]];
      const dark = geoCircle().center(night).radius(90)();
      // Assombrir la moitié du globe fausserait la lecture des teintes : le trait suffit.
      if (!scene.levels) fill(dark, colors.ground, 0.32);
      line(dark, colors.accent, 1, 0.55);
    }
    const chosen = earth?.lands.find((l) => l.code !== null && l.code === scene.selected);
    const over = earth?.lands.find((l) => l.code !== null && l.code === this.hover?.code);
    if (over) fill(over.shape, colors.text, 0.12);
    if (chosen) {
      if (!scene.levels) fill(chosen.shape, colors.accent, 0.28);
      line(chosen.shape, colors.accent, 1.6);
    }
    const taken: [number, number, number, number][] = [];
    if (scene.venues) this.paintVenues(now, taken, colors);
    if (scene.names && earth) this.paintNames(earth, taken, colors);
    ctx.restore();
    disc();
    ctx.strokeStyle = colors.muted;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  private paintDots(
    earth: World,
    sun: [number, number, number] | null,
    colors: { text: string; muted: string },
  ): void {
    const { ctx, frame } = this;
    const size = this.frame.radius * this.zoom;
    const [lon, lat] = this.center().map((v) => (v * Math.PI) / 180) as Point;
    const [cl, sl, cp, sp] = [Math.cos(lon), Math.sin(lon), Math.cos(lat), Math.sin(lat)];
    const dot = Math.min(2.6, Math.max(1, size / (this.zoom < CLOSE ? 230 : 460)));
    const [day, night] = [new Path2D(), new Path2D()];
    for (const [x, y, z] of this.zoom < CLOSE ? earth.far : earth.near) {
      const ahead = x * cl + y * sl;
      if (ahead * cp + z * sp <= 0.02) continue;
      const px = frame.x + (y * cl - x * sl) * size;
      const py = frame.y - (z * cp - ahead * sp) * size;
      if (Math.abs(px - frame.x) > frame.radius || Math.abs(py - frame.y) > frame.radius) continue;
      const lit = !sun || x * sun[0] + y * sun[1] + z * sun[2] > 0;
      (lit ? day : night).rect(px - dot / 2, py - dot / 2, dot, dot);
    }
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = colors.text;
    ctx.fill(day);
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = colors.muted;
    ctx.fill(night);
    ctx.globalAlpha = 1;
  }

  private font(): void {
    const { fontFamily } = getComputedStyle(this.host);
    this.ctx.font = `12px ${fontFamily}`;
    this.ctx.textBaseline = "middle";
  }
  /** Écrit un texte s'il ne recouvre rien ; rend vrai s'il est écrit. */
  private label(
    text: string,
    x: number,
    y: number,
    taken: [number, number, number, number][],
    color: string,
    back: string,
  ): boolean {
    const { ctx } = this;
    const wide = ctx.measureText(text).width;
    const box: [number, number, number, number] = [x - 2, y - 8, x + wide + 2, y + 8];
    // Un nom coupé par le bord du disque ne se lit pas.
    const { x: cx, y: cy, radius } = this.frame;
    const reach = radius * Math.min(1, this.zoom);
    if (Math.hypot(Math.max(cx - box[0], box[2] - cx), Math.abs(y - cy) + 8) > reach) return false;
    if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]))
      return false;
    taken.push(box);
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = back;
    ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    return true;
  }
  private paintVenues(
    now: number,
    taken: [number, number, number, number][],
    colors: { buy: string; muted: string; text: string; ground: string; accent: string },
  ): void {
    const { ctx, scene } = this;
    const { language } = app.get().settings;
    const shown = VENUES.flatMap((v) => {
      const p = this.visible(v.at) ? this.projection([...v.at]) : null;
      return p ? [{ v, x: p[0], y: p[1], open: isOpen(v, now) }] : [];
    });
    for (const { v, x, y, open } of shown) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, 2 * Math.PI);
      ctx.fillStyle = open ? colors.buy : colors.ground;
      ctx.fill();
      ctx.strokeStyle = open ? colors.buy : colors.muted;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (v.country === scene.selected || v === this.hover?.venue) {
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, 2 * Math.PI);
        ctx.strokeStyle = colors.accent;
        ctx.stroke();
      }
      taken.push([x - 5, y - 5, x + 5, y + 5]);
    }
    this.font();
    // Les places ouvertes écrivent leur nom les premières.
    for (const { v, x, y, open } of shown.sort((a, b) => Number(b.open) - Number(a.open)))
      this.label(
        tr(v.name, language),
        x + 9,
        y,
        taken,
        open ? colors.text : colors.muted,
        colors.ground,
      );
  }
  private paintNames(
    earth: World,
    taken: [number, number, number, number][],
    colors: { muted: string; ground: string },
  ): void {
    this.font();
    const { language } = app.get().settings;
    const size = (this.frame.radius * this.zoom * Math.PI) / 180;
    const list = earth.lands
      .filter((l) => l.code && l.wide * size > 58 && this.visible(l.center))
      .sort((a, b) => b.wide - a.wide);
    for (const l of list) {
      const p = this.projection(l.center);
      if (!p) continue;
      const text = countryName(l.code!, language);
      const wide = this.ctx.measureText(text).width;
      this.label(text, p[0] - wide / 2, p[1], taken, colors.muted, colors.ground);
    }
  }
}
const moving = () =>
  app.get().settings.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches;
