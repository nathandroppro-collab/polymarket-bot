const RAD = Math.PI / 180;

/** Longitude et latitude où le Soleil est au zénith ; à un quart de degré près. */
export function sunAt(ms: number): [number, number] {
  const days = ms / 86_400_000 - 10_957.5;
  const mean = (280.46 + 0.9856474 * days) * RAD;
  const anomaly = (357.528 + 0.9856003 * days) * RAD;
  const ecliptic = mean + (1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = (23.439 - 0.0000004 * days) * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const sidereal = (18.697374558 + 24.06570982441908 * days) * 15 * RAD;
  const lon = (ascension - sidereal) / RAD;
  return [((((lon + 180) % 360) + 360) % 360) - 180, declination / RAD];
}

/** Point de la sphère de rayon 1. */
export function vector([lon, lat]: readonly [number, number]): [number, number, number] {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}
