"use strict";
/*
 * Scrollytelling spine (SOB-301): one sticky canvas where the same 12k+
 * day-cells reflow through every chart of the story as the reader scrolls.
 *
 *   step 0  full calendar — the clean era pulses
 *   step 1  camera crops to the May–Oct half of every year (the smoke season)
 *   step 2  camera zoom onto the 2012 Pole Creek stripe
 *   step 3  unhealthy fire-season cells detach and stack into yearly bars
 *   step 4  bars collapse to each year's worst reading, tracing the peak line
 *   step 5  cells re-sort by day-of-year, drawing the five era curves
 *   step 6  cells return home; the stat tiles land as a closing summary
 *
 * Every transition tweens per-cell targets produced by the pure layout
 * modules (CalendarLayout + StoryLayouts) — cells move, they never fade-swap.
 * Colors tween in OKLab. Cells are written into one ImageData buffer per
 * frame (memset-style row fills, no per-rect rasterization), then composited
 * under/over vector overlays, so a full 12k-cell frame stays well inside
 * 60fps on a mid-tier laptop.
 *
 * The scroller is a ~40-line scrollama equivalent (continuous progress from
 * scroll position — scrollama only emits threshold events, and the page has
 * a no-external-dependency rule). Progress is a pure function of scrollY, so
 * reversing and nav-jumping always land in a coherent state.
 *
 * Fallbacks: prefers-reduced-motion, no-JS, and narrow (<700px) viewports
 * keep the original static Phase-2 cards (this module simply never builds).
 */
(() => {
const REDUCE = matchMedia("(prefers-reduced-motion: reduce)");
const MIN_WIDTH = 700;
const N_STEPS = 7;
const WIN_D0 = 121, WIN_D1 = 304; // season-window crop: May 1 – Oct 31 (non-leap doys, like MONTH_DOY)
const STAG = 0.3;             // share of each transition spent on per-cell stagger
const PULSE_MS = 2400;        // clean-era pulse period

const cssv = n => getComputedStyle(document.body).getPropertyValue(n).trim();
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = t => t * t * (3 - 2 * t);
const NUMF = new Intl.NumberFormat("en-US");

// ---------- cells (built once — geometry-independent metadata) ----------
const YEARS_MIN = 1983, YEARS_MAX = 2026;
const ANNUAL = DATA.annual;                       // 1983–2025; 2026 is partial
const N_YEARS = ANNUAL.length;
const yearIdx = new Map(ANNUAL.map((a, i) => [a.y, i]));
const eraOf = y => y < 1990 ? 0 : y < 2000 ? 1 : y < 2010 ? 2 : y < 2020 ? 3 : 4;

const CELLS = DATA.daily
  .map(d => ({ year: d[0], doy: d[1], aqi: d[2] }))
  .sort((a, b) => a.year - b.year || a.doy - b.doy); // newest drawn last → on top
const N = CELLS.length;

// brick membership: unhealthy (AQI>100) fire-season (Jun–Oct) day of a full year
{
  const perYear = new Map(ANNUAL.map(a => [a.y, []]));
  for (const c of CELLS) {
    const list = perYear.get(c.year);
    if (!list || c.aqi <= 100) continue;
    const d0 = CalendarLayout.doyOf(new Date(c.year, 5, 1));
    const d1 = CalendarLayout.doyOf(new Date(c.year, 9, 31));
    if (c.doy >= d0 && c.doy <= d1) list.push(c);
  }
  let bad = 0;
  for (const a of ANNUAL) {
    const list = perYear.get(a.y).sort((p, q) => p.aqi - q.aqi || p.doy - q.doy);
    list.forEach((c, j) => { c.brick = j; }); // j = 0 is the bottom of the stack
    if (list.length !== a.s101) bad++;
  }
  console[bad ? "error" : "log"](`[selftest] scrolly bricks ${bad ? bad + " year mismatches vs s101" : "match s101 for all " + N_YEARS + " years"}`);
}
// each full year's worst day becomes that year's point on the peak line
{
  const byKey = new Map(CELLS.map((c, i) => [c.year * 1000 + c.doy, i]));
  let missing = 0;
  for (const a of ANNUAL) {
    const d = new Date(a.maxd + "T12:00:00");
    const i = byKey.get(a.y * 1000 + CalendarLayout.doyOf(d));
    if (i == null) { missing++; continue; }
    CELLS[i].worst = yearIdx.get(a.y);
  }
  if (missing) console.error(`[selftest] scrolly: ${missing} worst-day cells not found`);
}
// step-1 narration fact-check: the May–Oct window claims are hardcoded in
// STEPS below — flag them the day a data refresh makes them stale
{
  const month = c => new Date(c.year, 0, c.doy).getMonth(); // 0-based
  const un = CELLS.filter(c => c.aqi > 100);
  const win = un.filter(c => month(c) >= 4 && month(c) <= 9).length;
  const augSep = un.filter(c => month(c) === 7 || month(c) === 8).length;
  const mayYears = new Set(un.filter(c => month(c) === 4).map(c => c.year));
  const preMay = [...mayYears].filter(y => y < 2017).length;
  const ok = un.length === 185 && win === 165 && augSep === 121 && preMay === 0 && mayYears.size === 8;
  console[ok ? "log" : "error"](`[selftest] season-window narration ${ok
    ? `facts hold: ${win}/${un.length} unhealthy days in May–Oct, May smoke only since 2017`
    : `STALE: ${win}/${un.length} in window, ${mayYears.size} May years (${preMay} before 2017) — update STEPS[1]`}`);
}

// ---------- narration ----------
const STEPS = [
  { title: "Four decades of days, one grid",
    body: "Each row is a year, each cell one monitored day in Deschutes County — the hotter the color, the worse the air. For the first twenty-five years, fire season after fire season goes by pale: from 1983 through 2007, not a single unhealthy smoke day." },
  { title: "The smoke has a season",
    body: "Crop the calendar to May through October and almost nothing is lost: 165 of the record's 185 unhealthy days — nine in ten — fall in this half of the year, and August and September alone hold nearly two-thirds of the full record. The season is also stretching backward: before 2017 there is no unhealthy May day at all; eight of the last ten years have at least one." },
  { title: "Then: September 2012",
    body: "The Pole Creek Fire burned for three weeks southwest of Sisters, and the calendar picks up a stripe it never had before. On September 18 the daily index reached 988 — the record's first reading beyond the official chart, nearly double its 500-point ceiling." },
  { title: "The smoke days stack up",
    body: "Pull every unhealthy fire-season day — AQI over 100, June through October — out of the calendar and pile them by year. Before 2008 there is nothing to stack. Since 2012 only three fire seasons have stayed clean, and 2017 alone put 27 days on the pile." },
  { title: "The worst day keeps getting worse",
    body: "Collapse each year's pile to its single worst reading. For three decades the annual peak never cleared 200. Since 2012 it has twice left the official 0–500 index entirely: 988 during Pole Creek, then 1,099 in the 2020 Labor Day smoke." },
  { title: "Summer became the bad season",
    body: "Now let every day find its place in the year. In the 1980s Bend's air was worst in winter — wood-stove smoke — and cleanest in high summer. Era by era the shape inverts: the winter hump deflates while a late-summer spike erupts that the first half of the record simply does not have." },
  { title: "The same days, in four numbers",
    body: "" }, // stat tiles (#kpis) are moved here at build time — see SOB-301 PR note
];

// ---------- module state ----------
const S = {
  built: false, sec: null, nav: null, canvas: null, g: null,
  off: null, offCtx: null, img: null, buf: null,
  W: 0, H: 0, dpr: 1, gw: 0, gh: 0,
  stages: null, delays: null, geo: null, C: null,
  anchors: [], stepEls: [], navBtns: [],
  P: -1, freeze: null, raf: 0, inView: false,
  kpiHome: null,                 // where #kpis goes back on teardown
  io: null, mo: null,
  scratch: null,
  perf: { frames: [], last: 0 },
};
// scratch buffers for the frame loop (allocated once)
function allocScratch() {
  S.scratch = { x: new Float32Array(N), y: new Float32Array(N), w: new Float32Array(N),
                h: new Float32Array(N), a: new Float32Array(N), c: new Uint32Array(N) };
}

// ---------- stage caches ----------
function makeStage() {
  return { x: new Float32Array(N), y: new Float32Array(N), w: new Float32Array(N),
           h: new Float32Array(N), a: new Float32Array(N),
           rgb: new Uint8Array(3 * N), lab: new Float32Array(3 * N) };
}
function setCell(st, i, x, y, w, h, a, rgb) {
  st.x[i] = x; st.y[i] = y; st.w[i] = w; st.h[i] = h; st.a[i] = a;
  st.rgb[3*i] = rgb[0]; st.rgb[3*i+1] = rgb[1]; st.rgb[3*i+2] = rgb[2];
}
function finishStage(st) {
  for (let i = 0; i < N; i++) {
    const lab = HeatScale.srgbToOklab([st.rgb[3*i], st.rgb[3*i+1], st.rgb[3*i+2]]);
    st.lab[3*i] = lab[0]; st.lab[3*i+1] = lab[1]; st.lab[3*i+2] = lab[2];
  }
}

function rebuildCaches() {
  const W = S.W, H = S.H;
  const C = S.C = {
    page: cssv("--page"), surface: cssv("--surface-1"),
    text: cssv("--text-primary"), text2: cssv("--text-secondary"),
    muted: cssv("--text-muted"), grid: cssv("--grid"),
    baseline: cssv("--baseline"), accent: cssv("--series-1"),
  };
  // era colors: four graduated neutrals, the 2020s in the accent
  const eb = hexRgb(C.baseline), es = hexRgb(C.text2);
  const eraRgb = [0, 1, 2, 3].map(i => mixRgb(eb, es, i / 3));
  eraRgb.push(hexRgb(C.accent));
  C.eraRgb = eraRgb;

  const geo = S.geo = {};
  // -- calendar (stages 0 and 5) --
  const rows = YEARS_MAX - YEARS_MIN + 1;
  const calMT = 10, calMB = 30;
  const cellH = Math.max(3, Math.floor((H - calMT - calMB) / rows) - 2);
  const cal = geo.cal = CalendarLayout.create({
    width: W, yMin: YEARS_MIN, yMax: YEARS_MAX, ml: 46, mr: 14, mt: calMT, mb: calMB, cellH, gap: 2 });
  geo.calYOff = Math.max(0, Math.round((H - cal.height) / 2));
  geo.pulseBand = (() => {  // rounded box around the clean-era rows, 1983–2007
    const y0 = cal.cellXY(1983, 1).y + geo.calYOff - 3;
    const y1 = cal.cellXY(2007, 1).y + geo.calYOff + cal.cellH + 3;
    return { x: cal.ml - 4, y: y0, w: cal.plotW + 8, h: y1 - y0 };
  })();

  // -- season window (stage 1): the May–Oct half of every year --
  const crop = geo.crop = StoryLayouts.seasonWindow({ cal, d0: WIN_D0, d1: WIN_D1 });
  geo.mayBand = (() => { // May smoke is new — box the May column, 2017 to now
    const y0 = cal.cellXY(2017, 1).y + geo.calYOff - 3;
    const y1 = cal.cellXY(YEARS_MAX, 1).y + geo.calYOff + cal.cellH + 3;
    return { x: crop.sx(WIN_D0) - 3, y: y0, w: crop.sx(152) - crop.sx(WIN_D0), h: y1 - y0 };
  })();

  // -- zoom (stage 2): focus on Aug–Oct of the 2012 row --
  const D0 = 240, D1 = 291; // Aug 27 – Oct 17
  const sHoriz = W * 0.86 / ((D1 - D0) * cal.dayW);
  const sVert = (H / 7.5) / cal.rowH;
  const zs = Math.min(sHoriz, sVert);
  const fc = cal.cellXY(2012, (D0 + D1) / 2);
  const Z = geo.zoom = StoryLayouts.zoom({
    scale: zs, fx: fc.x + cal.dayW / 2, fy: fc.y + geo.calYOff + cal.cellH / 2,
    cx: W * 0.5, cy: H * 0.44 });
  geo.zoomBracket = (() => {  // Pole Creek window, Sep 9 – Oct 2 (doy 253–276)
    const x0 = Z.x(cal.cellXY(2012, 253).x) - 4;
    const x1 = Z.x(cal.cellXY(2012, 277).x) + 4;
    const y0 = Z.y(cal.cellXY(2012, 1).y + geo.calYOff) - 4;
    return { x: x0, y: y0, w: x1 - x0, h: cal.rowH * zs + 6 };
  })();

  // -- bars (stage 3), line (stage 4), season (stage 5) --
  const bar = geo.bar = StoryLayouts.barStack({ W, H, nYears: N_YEARS });
  const maxPeak = Math.max(...ANNUAL.map(a => a.max));
  const line = geo.line = StoryLayouts.peakLine({ W, H, nYears: N_YEARS, maxVal: maxPeak });
  geo.linePts = ANNUAL.map((a, i) => [line.sx(i), line.sy(a.max)]);
  const sea = geo.sea = StoryLayouts.seasonal({ W, H });

  const stages = S.stages = Array.from({ length: N_STEPS }, makeStage);
  const [CAL, WIN, ZOOM, BARS, LINE, SEA, HOME] = stages;
  const DOT = 9;
  for (let i = 0; i < N; i++) {
    const c = CELLS[i];
    const heat = HeatScale.rgbOf("aqi", c.aqi);
    const p0 = cal.cellXY(c.year, c.doy);
    const x0 = p0.x, y0 = p0.y + geo.calYOff;
    setCell(CAL, i, x0, y0, cal.cellW, cal.cellH, 255, heat);
    // season window: rows stay put, days stretch onto the May–Oct span;
    // off-season days slide off-frame and fade out
    const inWin = c.doy >= WIN_D0 && c.doy <= WIN_D1;
    setCell(WIN, i, crop.sx(c.doy), y0, crop.cellW, cal.cellH, inWin ? 255 : 0, heat);
    // zoom: pure camera transform of the calendar position
    const zw = Math.max(cal.dayW * zs - Math.min(2, cal.dayW * zs * 0.2), 1);
    const zh = Math.max(cal.rowH * zs - Math.min(3, cal.rowH * zs * 0.2), 1);
    setCell(ZOOM, i, Z.x(x0), Z.y(y0), zw, zh, 255, heat);
    // bars: bricks stack; everything else stays put as a ghost calendar
    if (c.brick != null) {
      const b = bar.brickXY(yearIdx.get(c.year), c.brick);
      setCell(BARS, i, b.x, b.y + 0.6, bar.barW, Math.max(bar.brickH - 1.2, 1), 255, heat);
    } else {
      setCell(BARS, i, x0, y0, cal.cellW, cal.cellH, 26, heat);
    }
    // line: each year's worst cell becomes its point; the rest converge & vanish
    if (c.worst != null) {
      setCell(LINE, i, line.sx(c.worst) - DOT / 2, line.sy(ANNUAL[c.worst].max) - DOT / 2, DOT, DOT, 255, heat);
    } else if (c.brick != null) {
      const yi = yearIdx.get(c.year);
      setCell(LINE, i, line.sx(yi) - 2, line.sy(ANNUAL[yi].max) - 2, 4, 4, 0, heat);
    } else {
      setCell(LINE, i, x0, y0, cal.cellW, cal.cellH, 0, heat);
    }
    // season: land on the era curve at this cell's day-of-year
    const doy = Math.min(c.doy, 365), era = eraOf(c.year);
    const v = DATA.profiles[era].vals[doy - 1];
    setCell(SEA, i, sea.sx(doy) - 1.5, sea.sy(v) - 1.5, 3, 3, 255, eraRgb[era]);
    // home: back to the calendar, dimmed under the closing stat tiles
    setCell(HOME, i, x0, y0, cal.cellW, cal.cellH, 150, heat);
  }
  stages.forEach(finishStage);
  WIN.lab = CAL.lab; WIN.rgb = CAL.rgb;   // identical colors → skip color lerp
  ZOOM.lab = CAL.lab; ZOOM.rgb = CAL.rgb;

  // per-transition stagger delays (0..1 per cell); the two camera moves
  // (cal→window, window→zoom) tween as one rigid sheet, so no stagger
  const byYear = new Float32Array(N), byDoy = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    byYear[i] = (CELLS[i].year - YEARS_MIN) / (YEARS_MAX - YEARS_MIN);
    byDoy[i] = CELLS[i].doy / 366;
  }
  S.delays = [null, null, byYear, byYear, byDoy, byYear];
}

// ---------- overlays (axes, labels, annotations per stage) ----------
function label(g, text, x, y, { font = "12px system-ui", fill, align = "left", weight = "", halo = true } = {}) {
  g.font = (weight ? weight + " " : "") + font;
  g.textAlign = align;
  if (halo) {
    g.lineWidth = 3.5; g.lineJoin = "round";
    g.strokeStyle = S.C.page;
    const ga = g.globalAlpha; g.globalAlpha = ga * 0.75;
    g.strokeText(text, x, y);
    g.globalAlpha = ga;
  }
  g.fillStyle = fill || S.C.text2;
  g.fillText(text, x, y);
}
const MONTH_DOY = [1,32,60,91,121,152,182,213,244,274,305,335];
const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

function calAxes(g) {
  const { cal, calYOff } = S.geo;
  g.textAlign = "left"; g.font = "11px system-ui"; g.fillStyle = S.C.muted;
  MONTH_DOY.forEach((d, i) => g.fillText(MONTHS[i], cal.cellXY(YEARS_MIN, d).x, calYOff + cal.height - 12));
  g.textAlign = "right";
  for (let y = YEARS_MIN; y <= YEARS_MAX; y++)
    if (y % 5 === 0 || y === YEARS_MIN || y === YEARS_MAX)
      g.fillText(y, cal.ml - 8, cal.cellXY(y, 1).y + calYOff + cal.cellH - 1);
  g.textAlign = "left";
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.roundRect(x, y, w, h, r);
}

const OV = [
  { // 0 · calendar + clean-era pulse
    under(g) {},
    over(g, a, P, time) {
      calAxes(g);
      const fade = Math.max(0, 1 - P * 2);
      if (fade <= 0) return;
      const pulse = 0.5 + 0.5 * Math.sin(time / PULSE_MS * 2 * Math.PI);
      const b = S.geo.pulseBand, ga = g.globalAlpha;
      g.globalAlpha = ga * fade * (0.05 + 0.06 * pulse);
      g.fillStyle = S.C.accent; roundRect(g, b.x, b.y, b.w, b.h, 6); g.fill();
      g.globalAlpha = ga * fade * (0.35 + 0.3 * pulse);
      g.strokeStyle = S.C.accent; g.lineWidth = 1.5; roundRect(g, b.x, b.y, b.w, b.h, 6); g.stroke();
      g.globalAlpha = ga * fade;
      label(g, "1983–2007: zero unhealthy fire-season days", b.x + b.w - 8, b.y + 16,
        { fill: S.C.text, align: "right", weight: "600" });
      g.globalAlpha = ga;
    },
  },
  { // 1 · season window: May–Oct across all years, the new May smoke boxed
    under(g) {},
    over(g) {
      const { cal, calYOff, crop, mayBand: b } = S.geo;
      g.font = "11px system-ui"; g.fillStyle = S.C.muted; g.textAlign = "right";
      for (let y = YEARS_MIN; y <= YEARS_MAX; y++)
        if (y % 5 === 0 || y === YEARS_MIN || y === YEARS_MAX)
          g.fillText(y, cal.ml - 8, cal.cellXY(y, 1).y + calYOff + cal.cellH - 1);
      g.textAlign = "left";
      for (let m = 4; m <= 9; m++)
        g.fillText(MONTHS[m], crop.sx(MONTH_DOY[m]), calYOff + cal.height - 12);
      g.strokeStyle = S.C.accent; g.lineWidth = 1.5;
      roundRect(g, b.x, b.y, b.w, b.h, 5); g.stroke();
      label(g, "smoke now arrives in May — unheard of before 2017", b.x, b.y - 8,
        { fill: S.C.text, weight: "600" });
    },
  },
  { // 2 · zoom: Pole Creek annotation + visible-row year labels
    under(g) {},
    over(g) {
      const { cal, calYOff, zoom: Z, zoomBracket: b } = S.geo;
      g.font = "12px system-ui"; g.textAlign = "left"; g.fillStyle = S.C.muted;
      for (let y = YEARS_MIN; y <= YEARS_MAX; y++) {
        const ly = Z.y(cal.cellXY(y, 1).y + calYOff) + cal.rowH * Z.scale / 2 + 4;
        if (ly > 18 && ly < S.H - 24) label(g, y, 10, ly, { fill: y === 2012 ? S.C.text : S.C.muted, weight: y === 2012 ? "600" : "" });
      }
      g.strokeStyle = S.C.text; g.lineWidth = 1.5;
      roundRect(g, b.x, b.y, b.w, b.h, 5); g.stroke();
      label(g, "Pole Creek Fire · Sep 9 – Oct 2, 2012", b.x, b.y - 30, { fill: S.C.text, weight: "650", font: "14px system-ui" });
      label(g, "Sep 18: AQI 988 — the record's first day beyond the 500-point index", b.x, b.y - 12, { fill: S.C.text2 });
    },
  },
  { // 3 · stacked bars: count axis + year axis + top totals
    under(g, a) {
      const { bar } = S.geo;
      g.font = "11px system-ui";
      for (const v of [0, 10, 20, 30]) {
        g.strokeStyle = v ? S.C.grid : S.C.baseline; g.lineWidth = 1;
        g.beginPath(); g.moveTo(bar.ml, bar.sy(v)); g.lineTo(S.W - bar.mr, bar.sy(v)); g.stroke();
        g.fillStyle = S.C.muted; g.textAlign = "right";
        g.fillText(v, bar.ml - 7, bar.sy(v) + 4);
      }
      g.textAlign = "left";
    },
    over(g) {
      const { bar } = S.geo;
      label(g, "Fire-season days above AQI 100, per year", bar.ml, bar.mt - 24, { fill: S.C.text, weight: "650", font: "14px system-ui" });
      g.font = "11px system-ui"; g.fillStyle = S.C.muted; g.textAlign = "center";
      ANNUAL.forEach((y, i) => {
        if (y.y % 5 === 0) g.fillText(y.y, bar.xOf(i) + bar.barW / 2, bar.sy(0) + 16);
      });
      [...ANNUAL].sort((p, q) => q.s101 - p.s101).slice(0, 3).forEach(y => {
        const i = yearIdx.get(y.y);
        label(g, y.s101, bar.xOf(i) + bar.barW / 2, bar.sy(y.s101) - 5, { fill: S.C.text, align: "center", weight: "600", font: "11.5px system-ui" });
      });
      g.textAlign = "left";
    },
  },
  { // 4 · peak line: index frame, beyond-zone, progressive path, fire labels
    under(g) {
      const { line } = S.geo;
      const BANDS = [[0,50,25],[50,100,75],[100,150,125],[150,200,175],[200,300,250],[300,500,400]];
      for (const [lo, hi, rep] of BANDS) {
        g.fillStyle = HeatScale.color("aqi", rep);
        const ga = g.globalAlpha; g.globalAlpha = ga * 0.10;
        g.fillRect(line.ml, line.sy(hi), line.plotW, line.sy(lo) - line.sy(hi));
        g.globalAlpha = ga;
      }
      g.font = "11px system-ui";
      for (const v of [0, 100, 200, 300, 400, 500]) {
        if (v && v < 500) {
          g.strokeStyle = S.C.grid; g.lineWidth = 1;
          g.beginPath(); g.moveTo(line.ml, line.sy(v)); g.lineTo(S.W - line.mr, line.sy(v)); g.stroke();
        }
        g.fillStyle = S.C.muted; g.textAlign = "right";
        g.fillText(NUMF.format(v), line.ml - 7, line.sy(v) + 4);
      }
      g.textAlign = "left";
      g.strokeStyle = S.C.baseline; g.lineWidth = 1;
      g.strokeRect(line.ml, line.frameTop, line.plotW, line.frameH);
      g.strokeStyle = S.C.muted; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(line.ml, line.frameTop); g.lineTo(S.W - line.mr, line.frameTop); g.stroke();
      g.fillStyle = S.C.muted; g.font = "10.5px system-ui";
      g.fillText("beyond the standard index", line.ml + 6, line.frameTop - 7);
      g.fillText("hazardous 301–500", line.ml + 6, line.sy(500) + 14);
      ANNUAL.forEach((a, i) => {
        if (a.y % 5 === 0) { g.textAlign = "center"; g.fillText(a.y, line.sx(i), line.frameBottom + 16); }
      });
      g.textAlign = "left";
    },
    over(g, a, P) {
      const { line, linePts } = S.geo;
      label(g, "Each year's single worst day", line.ml, line.frameTop - 26, { fill: S.C.text, weight: "650", font: "14px system-ui" });
      // progressive path: draws left-to-right as the bars→line transition
      // completes (line is stage 4, so its transition spans P 3→4)
      const f = smooth(clamp01((P - 3.5) / 0.5)) * (linePts.length - 1);
      const nSeg = Math.floor(f);
      if (nSeg > 0) {
        g.strokeStyle = S.C.accent; g.lineWidth = 2; g.lineJoin = g.lineCap = "round";
        const ga = g.globalAlpha; g.globalAlpha = ga * 0.9;
        g.beginPath(); g.moveTo(linePts[0][0], linePts[0][1]);
        for (let i = 1; i <= nSeg; i++) g.lineTo(linePts[i][0], linePts[i][1]);
        if (nSeg < linePts.length - 1) {
          const t = f - nSeg, [x0, y0] = linePts[nSeg], [x1, y1] = linePts[nSeg + 1];
          g.lineTo(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
        }
        g.stroke(); g.globalAlpha = ga;
      }
      // named-fire labels on the two beyond-index spikes (fires.json, async)
      const names = new Map();
      if (typeof FIRE_LIST !== "undefined")
        for (const fz of FIRE_LIST) if (!names.has(+fz.start.slice(0, 4))) names.set(+fz.start.slice(0, 4), fz.name);
      ANNUAL.forEach((y, i) => {
        if (y.max <= 500) return;
        const px = line.sx(i), py = Math.max(line.sy(y.max), 16);
        const left = px > line.ml + line.plotW * 0.55;
        const x = left ? px - 10 : px + 10, align = left ? "right" : "left";
        label(g, names.get(y.y) || y.y, x, py + 4, { fill: S.C.text, align, weight: "600" });
        label(g, "AQI " + NUMF.format(y.max), x, py + 18, { fill: S.C.text2, align, font: "11px system-ui" });
      });
    },
  },
  { // 5 · seasonal curves: AQI axis, month axis, era labels at each peak
    under(g) {
      const { sea } = S.geo;
      g.font = "11px system-ui";
      for (const v of [0, 50, 100]) {
        g.strokeStyle = v ? S.C.grid : S.C.baseline; g.lineWidth = 1;
        g.beginPath(); g.moveTo(sea.ml, sea.sy(v)); g.lineTo(S.W - sea.mr, sea.sy(v)); g.stroke();
        g.fillStyle = S.C.muted; g.textAlign = "right";
        g.fillText(v, sea.ml - 7, sea.sy(v) + 4);
      }
      g.textAlign = "left"; g.fillStyle = S.C.muted;
      MONTH_DOY.forEach((d, i) => g.fillText(MONTHS[i], sea.sx(d), sea.sy(0) + 18));
    },
    over(g) {
      const { sea } = S.geo;
      label(g, "Average AQI by time of year, era by era", sea.ml, sea.mt - 22, { fill: S.C.text, weight: "650", font: "14px system-ui" });
      DATA.profiles.forEach((p, pi) => {
        let pk = 0; p.vals.forEach((v, i) => { if (v > p.vals[pk]) pk = i; });
        const last = pi === DATA.profiles.length - 1;
        const x = Math.min(sea.sx(pk + 1), S.W - 14);
        const y = Math.max(sea.sy(p.vals[pk]) - 8 - (pi === 1 ? 13 : 0), sea.mt + 2);
        label(g, p.label, x, y, { align: "end", weight: last ? "650" : "",
          fill: last ? S.C.accent : S.C.text2, font: last ? "12.5px system-ui" : "11.5px system-ui" });
      });
    },
  },
  { // 6 · home: the dimmed calendar under the closing stat tiles
    under(g) {},
    over(g) { const ga = g.globalAlpha; g.globalAlpha = ga * 0.7; calAxes(g); g.globalAlpha = ga; },
  },
];

// ---------- frame renderer ----------
function render(P, timeMs) {
  P = Math.max(0, Math.min(N_STEPS - 1, P));
  const i = Math.min(Math.floor(P), N_STEPS - 2);
  const t = P - i;
  const A = S.stages[i], B = S.stages[i + 1];
  const del = S.delays[i], sameLab = A.lab === B.lab;
  const { x: SX, y: SY, w: SW, h: SH, a: SA, c: SC } = S.scratch;
  const { buf, gw, gh, dpr } = S;

  for (let c = 0; c < N; c++) {
    let td;
    if (t <= 0) td = 0;
    else if (t >= 1) td = 1;
    else {
      let lt = del ? (t - del[c] * STAG) / (1 - STAG) : t;
      td = smooth(clamp01(lt));
    }
    const a = A.a[c] + (B.a[c] - A.a[c]) * td;
    SA[c] = a;
    if (a < 1) continue;
    SX[c] = A.x[c] + (B.x[c] - A.x[c]) * td;
    SY[c] = A.y[c] + (B.y[c] - A.y[c]) * td;
    SW[c] = A.w[c] + (B.w[c] - A.w[c]) * td;
    SH[c] = A.h[c] + (B.h[c] - A.h[c]) * td;
    let r, gg, b;
    if (sameLab || td <= 0) { r = A.rgb[3*c]; gg = A.rgb[3*c+1]; b = A.rgb[3*c+2]; }
    else if (td >= 1) { r = B.rgb[3*c]; gg = B.rgb[3*c+1]; b = B.rgb[3*c+2]; }
    else {
      const L = A.lab[3*c] + (B.lab[3*c] - A.lab[3*c]) * td;
      const la = A.lab[3*c+1] + (B.lab[3*c+1] - A.lab[3*c+1]) * td;
      const lb = A.lab[3*c+2] + (B.lab[3*c+2] - A.lab[3*c+2]) * td;
      [r, gg, b] = HeatScale.oklabToSrgb([L, la, lb]);
    }
    SC[c] = HeatScale.packRGBA(r, gg, b, Math.min(255, a) | 0);
  }

  // two passes so late-drawn translucent ghosts can't punch holes in solid
  // cells (the buffer overwrites — it doesn't blend cell-over-cell)
  buf.fill(0);
  for (let pass = 0; pass < 2; pass++) {
    for (let c = 0; c < N; c++) {
      const a = SA[c];
      if (a < 1) continue;
      const opaque = a >= 248;
      if ((pass === 0) === opaque) continue;
      let x0 = Math.round(SX[c] * dpr), y0 = Math.round(SY[c] * dpr);
      let x1 = Math.round((SX[c] + SW[c]) * dpr), y1 = Math.round((SY[c] + SH[c]) * dpr);
      if (x0 < 0) x0 = 0; if (y0 < 0) y0 = 0;
      if (x1 > gw) x1 = gw; if (y1 > gh) y1 = gh;
      if (x1 <= x0) continue;
      const px = SC[c];
      for (let r = y0; r < y1; r++) buf.fill(px, r * gw + x0, r * gw + x1);
    }
  }
  S.offCtx.putImageData(S.img, 0, 0);

  const g = S.g;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, S.W, S.H);
  const aOut = t <= 0 ? 1 : t >= 1 ? 0 : 1 - smooth(Math.min(t / 0.45, 1));
  const aIn = t <= 0 ? 0 : t >= 1 ? 1 : smooth(clamp01((t - 0.55) / 0.45));
  if (aOut > 0.01) { g.globalAlpha = aOut; OV[i].under(g, aOut, P, timeMs); }
  if (aIn > 0.01) { g.globalAlpha = aIn; OV[i + 1].under(g, aIn, P, timeMs); }
  g.globalAlpha = 1;
  g.drawImage(S.off, 0, 0, S.W, S.H);
  if (aOut > 0.01) { g.globalAlpha = aOut; OV[i].over(g, aOut, P, timeMs); }
  if (aIn > 0.01) { g.globalAlpha = aIn; OV[i + 1].over(g, aIn, P, timeMs); }
  g.globalAlpha = 1;
}

// ---------- scroller (scrollama-equivalent: progress ← scrollY) ----------
function computeAnchors() {
  S.anchors = S.stepEls.map(el => {
    const card = el.querySelector(".step-card");
    const r = card.getBoundingClientRect();
    return scrollY + r.top + r.height * 0.5;
  });
}
function progressFromScroll() {
  const marker = scrollY + innerHeight * 0.78;
  const A = S.anchors;
  if (marker <= A[0]) return 0;
  if (marker >= A[N_STEPS - 1]) return N_STEPS - 1;
  let k = 0;
  while (marker > A[k + 1]) k++;
  const u = (marker - A[k]) / (A[k + 1] - A[k]);
  return k + clamp01((u - 0.18) / 0.64); // 18% settle plateau at each end
}

function frame(now) {
  S.raf = requestAnimationFrame(frame);
  const P = S.freeze != null ? S.freeze : progressFromScroll();
  const pulsing = P < 0.5 && S.freeze == null;
  if (Math.abs(P - S.P) < 1e-4 && !pulsing) { S.perf.last = 0; return; }
  const t0 = performance.now();
  render(P, now);
  S.P = P;
  const idx = Math.round(P);
  S.navBtns.forEach((b, i) => {
    b.classList.toggle("on", i === idx);
    if (i === idx) b.setAttribute("aria-current", "step");
    else b.removeAttribute("aria-current");
  });
  // frame-time bookkeeping for the SOB-301 perf acceptance check
  if (S.perf.last) S.perf.frames.push(now - S.perf.last);
  S.perf.last = now;
  if (S.perf.frames.length > 4000) S.perf.frames.splice(0, 2000);
  render.lastCost = performance.now() - t0;
}
window.__scrollyPerf = () => {
  const f = S.perf.frames;
  if (!f.length) return { frames: 0 };
  const sorted = [...f].sort((a, b) => a - b);
  return { frames: f.length,
    max: +Math.max(...f).toFixed(1),
    p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
    avg: +(f.reduce((a, b) => a + b, 0) / f.length).toFixed(1),
    over32: f.filter(d => d > 32).length,
    lastRenderMs: +(render.lastCost || 0).toFixed(1) };
};
window.__scrollyPerfReset = () => { S.perf.frames.length = 0; S.perf.last = 0; };

// ---------- build / teardown ----------
// The spine tells the AQI story. While the lost-outdoor-days view (SOB-303)
// is on, the page falls back to the static cards, which carry the reframing.
function shouldRun() {
  return !REDUCE.matches && innerWidth >= MIN_WIDTH
    && !document.body.classList.contains("lost-view");
}

function build() {
  if (S.built) return;
  S.built = true;
  const wrap = document.querySelector(".wrap");
  const firstCard = wrap.querySelector(".fallback-chart");

  const sec = S.sec = document.createElement("section");
  sec.id = "scrollySec";
  sec.setAttribute("aria-label", "Scroll story: four decades of Bend air quality");
  const sticky = document.createElement("div");
  sticky.className = "scrolly-sticky";
  const cv = S.canvas = document.createElement("canvas");
  cv.setAttribute("aria-hidden", "true");
  sticky.appendChild(cv);
  const stepsBox = document.createElement("div");
  stepsBox.className = "scrolly-steps";
  S.stepEls = STEPS.map((st, i) => {
    const step = document.createElement("div");
    step.className = "scrolly-step" + (i === N_STEPS - 1 ? " step-close" : "");
    const card = document.createElement("div");
    card.className = "step-card";
    const h = document.createElement("h2"); h.textContent = st.title;
    card.appendChild(h);
    if (st.body) { const p = document.createElement("p"); p.textContent = st.body; card.appendChild(p); }
    step.appendChild(card);
    stepsBox.appendChild(step);
    return step;
  });
  sec.append(sticky, stepsBox);
  wrap.insertBefore(sec, firstCard);

  // SOB-301 decision: the stat tiles stop being an up-front spoiler and land
  // as the closing summary, after the reader has scrolled through the proof.
  const kpis = document.getElementById("kpis");
  S.kpiHome = { parent: kpis.parentNode, next: kpis.nextSibling };
  const closeCard = S.stepEls[N_STEPS - 1].querySelector(".step-card");
  closeCard.appendChild(kpis);
  const outro = document.createElement("p");
  outro.className = "scrolly-outro";
  outro.textContent = `Every figure above is drawn from the record you just scrolled through — ${NUMF.format(N)} monitored days, one county, 1983 to 2026. Full annual figures are in the table below.`;
  closeCard.appendChild(outro);

  const nav = S.nav = document.createElement("nav");
  nav.className = "scrolly-nav";
  nav.setAttribute("aria-label", "Story steps");
  S.navBtns = STEPS.map((st, i) => {
    const b = document.createElement("button");
    b.setAttribute("aria-label", `Step ${i + 1}: ${st.title}`);
    b.addEventListener("click", () => {
      scrollTo({ top: S.anchors[i] - innerHeight * 0.78 + 2, behavior: "smooth" });
    });
    nav.appendChild(b);
    return b;
  });
  document.body.appendChild(nav);
  document.body.classList.add("scrolly-on");

  sizeCanvas();
  allocScratch();
  rebuildCaches();
  computeAnchors();

  S.io = new IntersectionObserver(entries => {
    S.inView = entries[0].isIntersecting;
    document.body.classList.toggle("scrolly-in-view", S.inView);
    nav.inert = !S.inView; // invisible dots must not take keyboard focus
    if (S.inView && !S.raf) S.raf = requestAnimationFrame(frame);
    else if (!S.inView && S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; S.perf.last = 0; }
  }, { rootMargin: "15% 0px" });
  S.io.observe(sec);

  // theme changes re-resolve every color (heat ramps + overlay ink)
  S.mo = new MutationObserver(() => { rebuildCaches(); S.P = -1; });
  S.mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  applyFreezeHash();
  S.P = -1;
  render(S.freeze != null ? S.freeze : progressFromScroll(), performance.now());
}

function sizeCanvas() {
  const wrap = document.querySelector(".wrap");
  S.W = Math.min(wrap.clientWidth - 40, 1120); // content box: clientWidth minus wrap padding
  S.H = Math.min(640, Math.round(innerHeight * 0.62));
  S.dpr = devicePixelRatio || 1;
  const cv = S.canvas;
  cv.width = S.gw = Math.round(S.W * S.dpr);
  cv.height = S.gh = Math.round(S.H * S.dpr);
  cv.style.width = S.W + "px"; cv.style.height = S.H + "px";
  S.g = cv.getContext("2d");
  S.off = document.createElement("canvas");
  S.off.width = S.gw; S.off.height = S.gh;
  S.offCtx = S.off.getContext("2d");
  S.img = S.offCtx.createImageData(S.gw, S.gh);
  S.buf = new Uint32Array(S.img.data.buffer);
}

function teardown() {
  if (!S.built) return;
  S.built = false;
  cancelAnimationFrame(S.raf); S.raf = 0;
  S.io?.disconnect(); S.mo?.disconnect();
  const kpis = document.getElementById("kpis");
  if (S.kpiHome) S.kpiHome.parent.insertBefore(kpis, S.kpiHome.next);
  S.sec?.remove(); S.nav?.remove();
  document.body.classList.remove("scrolly-on", "scrolly-in-view", "scrolly-frozen");
  S.sec = S.nav = null; S.P = -1; S.freeze = null;
  // release the big per-cell caches and pixel buffers
  S.stages = S.delays = S.scratch = null;
  S.off = S.offCtx = S.img = S.buf = S.canvas = S.g = null;
  // the fallback charts skipped re-renders while hidden (clientWidth 0) —
  // now that they're visible again, render them at the real viewport width
  if (typeof renderAll === "function") renderAll();
}

function sync() {
  if (shouldRun() && !S.built) build();
  else if (!shouldRun() && S.built) teardown();
  else if (S.built) {
    sizeCanvas(); rebuildCaches(); computeAnchors(); S.P = -1;
    render(S.freeze != null ? S.freeze : progressFromScroll(), performance.now());
  }
}

// dev hook for screenshot rigs: #sstep=2.5 freezes the canvas mid-transition
function applyFreezeHash() {
  if (!S.built) return;
  const m = location.hash.match(/^#sstep=([\d.]+)$/);
  if (m) {
    S.freeze = Math.max(0, Math.min(N_STEPS - 1, +m[1]));
    document.body.classList.add("scrolly-frozen");
    scrollTo(0, S.sec.getBoundingClientRect().top + scrollY + innerHeight * 0.5);
  } else {
    S.freeze = null;
    document.body.classList.remove("scrolly-frozen");
  }
  S.P = -1;
  render(S.freeze != null ? S.freeze : progressFromScroll(), performance.now());
}
addEventListener("hashchange", applyFreezeHash);

REDUCE.addEventListener("change", sync);
addEventListener("viewchange", sync); // AQI ⇄ lost-outdoor-days toggle (SOB-303)
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (S.built) { rebuildCaches(); S.P = -1; }
});
let rszT;
addEventListener("resize", () => { clearTimeout(rszT); rszT = setTimeout(sync, 160); });
// anchors shift as fonts/images settle
addEventListener("load", () => { if (S.built) computeAnchors(); });

sync();
})();
