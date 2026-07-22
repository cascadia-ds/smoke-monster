"use strict";
/*
 * Shared heat scale — the single color encoding for air-quality severity.
 * Every chart that colors by severity imports this; no chart defines its own palette.
 *
 * Dark theme: clean days sink into the background and smoke days glow —
 *   ember → orange → amber → white-hot at the top of the record.
 * Light theme: salience inverts — clean days stay paper-pale and smoke days
 *   burn down through orange to dark red and near-black.
 *
 * Both ramps are strictly monotonic in OKLCH lightness (validated), so severity
 * order survives every form of color-vision deficiency and grayscale printing.
 */
const HeatScale = (() => {
  // 8 evenly spaced ramp stops per theme, t = 0 … 1.
  const RAMPS = {
    dark:  ["#232120", "#45291a", "#712f10", "#a4390b", "#d44e08", "#f47b0c", "#ffc245", "#fff8ec"],
    light: ["#f2efe8", "#f4d9a6", "#f2af52", "#e97b16", "#cf4e07", "#a52605", "#6f0f04", "#380502"],
  };

  // Domain knots map onto the ramp at evenly spaced t positions, so each
  // threshold is a perceptually distinct step; between knots the color is
  // interpolated, which lets the single worst day outshine its neighbors.
  const SCALES = {
    aqi: {
      domain: [0, 50, 100, 150, 200, 300, 500, 1100],
      labels: ["0", "50", "100", "150", "200", "300", "500+", null],
      title: "Daily AQI",
    },
    peak: {
      domain: [0, 10, 25, 50, 100, 250, 650],
      labels: ["0", "10", "25", "50", "100", "250+", null],
      title: "Worst hour · µg/m³ PM2.5",
    },
  };

  function isDark() {
    const t = document.documentElement.dataset.theme;
    return t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  }
  const stops = () => RAMPS[isDark() ? "dark" : "light"];

  const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const RGB = { dark: RAMPS.dark.map(hex2rgb), light: RAMPS.light.map(hex2rgb) };
  function rampRgb(t) {
    const s = RGB[isDark() ? "dark" : "light"];
    const x = Math.max(0, Math.min(1, t)) * (s.length - 1);
    const i = Math.min(Math.floor(x), s.length - 2), f = x - i;
    const [a, b] = [s[i], s[i + 1]];
    return a.map((v, k) => Math.round(v + (b[k] - v) * f));
  }
  const ramp = t => "rgb(" + rampRgb(t).join(",") + ")";

  // value → t via the scale's domain knots (piecewise linear, clamped)
  function tOf(key, v) {
    const d = SCALES[key].domain, n = d.length - 1;
    if (v <= d[0]) return 0;
    if (v >= d[n]) return 1;
    let i = 0;
    while (v > d[i + 1]) i++;
    return (i + (v - d[i]) / (d[i + 1] - d[i])) / n;
  }

  // memoized per theme — day values repeat heavily across 15k calendar cells
  let memoTheme = null;
  const memoStr = { aqi: new Map(), peak: new Map() };
  const memoPack = { aqi: new Map(), peak: new Map() };
  function checkTheme() {
    const th = isDark() ? "dark" : "light";
    if (th !== memoTheme) {
      memoTheme = th;
      memoStr.aqi.clear(); memoStr.peak.clear();
      memoPack.aqi.clear(); memoPack.peak.clear();
      memoRgb.aqi.clear(); memoRgb.peak.clear();
    }
  }
  function color(key, v) {
    checkTheme();
    let c = memoStr[key].get(v);
    if (c === undefined) { c = ramp(tOf(key, v)); memoStr[key].set(v, c); }
    return c;
  }

  // rgb triple, memoized — crossfade animation precomputes OKLab from these
  const memoRgb = { aqi: new Map(), peak: new Map() };
  function rgbOf(key, v) {
    checkTheme();
    let c = memoRgb[key].get(v);
    if (c === undefined) { c = rampRgb(tOf(key, v)); memoRgb[key].set(v, c); }
    return c;
  }

  // ---- OKLab ↔ sRGB, for perceptual color interpolation ----
  const lin = v => { v /= 255; return v <= 0.04045 ? v/12.92 : ((v+0.055)/1.055) ** 2.4; };
  const delin = v => 255 * (v <= 0.0031308 ? 12.92*v : 1.055 * v**(1/2.4) - 0.055);
  function srgbToOklab([R, G, B]) {
    const r = lin(R), g = lin(G), b = lin(B);
    const l = Math.cbrt(0.4122214708*r + 0.5363325363*g + 0.0514459929*b);
    const m = Math.cbrt(0.2119034982*r + 0.6806995451*g + 0.1073969566*b);
    const s = Math.cbrt(0.0883024619*r + 0.2817188376*g + 0.6299787005*b);
    return [0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
            1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
            0.0259040371*l + 0.7827717662*m - 0.8086757660*s];
  }
  function oklabToSrgb([L, a, b2]) {
    const l = (L + 0.3963377774*a + 0.2158037573*b2) ** 3;
    const m = (L - 0.1055613458*a - 0.0638541728*b2) ** 3;
    const s = (L - 0.0894841775*a - 1.2914855480*b2) ** 3;
    const clamp = v => Math.max(0, Math.min(255, Math.round(delin(v))));
    return [clamp( 4.0767416621*l - 3.3077115913*m + 0.2309699292*s),
            clamp(-1.2684380046*l + 2.6097574011*m - 0.3413193965*s),
            clamp(-0.0041960863*l - 0.7034186147*m + 1.7076147010*s)];
  }

  // same color as a packed 32-bit pixel for direct ImageData writes
  const LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
  const packRGBA = (r, g, b, a) =>
    LE ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
       : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
  function packed(key, v) {
    checkTheme();
    let c = memoPack[key].get(v);
    if (c === undefined) {
      const [r, g, b] = rampRgb(tOf(key, v));
      c = LE ? (0xff000000 | (b << 16) | (g << 8) | r) >>> 0
             : ((r << 24) | (g << 16) | (b << 8) | 0xff) >>> 0;
      memoPack[key].set(v, c);
    }
    return c;
  }

  // Shared legend: gradient bar with threshold ticks + a "no data" chip.
  function legend(host, key) {
    const s = SCALES[key];
    host.replaceChildren();
    const title = document.createElement("span");
    title.className = "hl-title";
    title.textContent = s.title;
    const wrap = document.createElement("div");
    wrap.className = "hl-wrap";
    const bar = document.createElement("div");
    bar.className = "hl-bar";
    bar.style.background = "linear-gradient(to right," + stops().join(",") + ")";
    const ticks = document.createElement("div");
    ticks.className = "hl-ticks";
    const n = s.domain.length - 1;
    s.labels.forEach((lab, i) => {
      if (lab == null) return;
      const sp = document.createElement("span");
      sp.style.left = (100 * i / n) + "%";
      if (i === 0) sp.style.transform = "none";
      sp.textContent = lab;
      ticks.appendChild(sp);
    });
    wrap.append(bar, ticks);
    const chip = document.createElement("span");
    chip.className = "chip";
    const sw = document.createElement("span");
    sw.className = "sw empty";
    chip.append(sw, document.createTextNode("no data"));
    host.append(title, wrap, chip);
  }

  return {
    isDark, ramp, color, packed, packRGBA, rgbOf, srgbToOklab, oklabToSrgb, legend,
    aqi: v => color("aqi", v),
    peak: v => color("peak", v),
    AQI_DOMAIN: SCALES.aqi.domain,
    PEAK_DOMAIN: SCALES.peak.domain,
  };
})();
