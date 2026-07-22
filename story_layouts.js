"use strict";
/*
 * Pure geometry for the scrollytelling stages, in the same spirit as
 * calendar_layout.js: no DOM, no data mutation — just math that maps a
 * chart's value space onto one shared canvas box {W, H}. scrolly.js calls
 * these once per resize to build per-cell target positions, then tweens
 * between them inside a 60fps frame loop.
 *
 * Stage geometry mirrors the static Phase-2 charts (renderBars/renderPeaks/
 * renderSeason in smoke_story.html) so a settled scrolly state reads as the
 * same chart the fallback page shows.
 */
const StoryLayouts = (() => {

  // ---- stage: stacked fire-season bars (mirrors chart 2) ----
  // Each unhealthy day is one brick; a year's bar is its bricks stacked
  // bottom-up, so the bar height IS the day count on a 0–ymax scale.
  function barStack({ W, H, nYears, ymax = 30 }) {
    const ml = 46, mr = 14, mt = 54, mb = 34;
    const plotW = W - ml - mr, plotH = H - mt - mb;
    const band = plotW / nYears;
    const barW = Math.min(band * 0.66, 26);
    const sy = v => mt + plotH * (1 - v / ymax);
    const brickH = plotH / ymax;
    const xOf = i => ml + i * band + (band - barW) / 2;
    // brick j (0 = bottom) of year i → top-left corner
    const brickXY = (i, j) => ({ x: xOf(i), y: sy(j + 1) });
    return { ml, mr, mt, mb, plotW, plotH, band, barW, ymax, sy, brickH, xOf, brickXY };
  }

  // ---- stage: annual worst-day line (mirrors chart 3) ----
  // 0–500 (the official index) fills the frame; values above 500 pierce the
  // top rule into a compressed "beyond" zone sized so the record just fits.
  function peakLine({ W, H, nYears, maxVal = 1100 }) {
    const ml = 50, mr = 36, mt = 12, mb = 34;
    const beyondH = Math.max(90, Math.round(H * 0.22));
    const frameH = H - mt - beyondH - mb;
    const frameTop = mt + beyondH, frameBottom = frameTop + frameH;
    const plotW = W - ml - mr;
    const sx = i => ml + plotW * i / (nYears - 1);
    const beyondScale = (beyondH - 14) / (maxVal - 500);
    const sy = v => v <= 500 ? frameBottom - v / 500 * frameH
                             : frameTop - (v - 500) * beyondScale;
    return { ml, mr, mt, mb, plotW, frameTop, frameBottom, frameH, sx, sy };
  }

  // ---- stage: seasonal era curves (mirrors chart 4) ----
  // Cells re-sort by day-of-year; each lands on its era's smoothed curve.
  function seasonal({ W, H, ymax = 140 }) {
    const ml = 46, mr = 16, mt = 52, mb = 30;
    const plotW = W - ml - mr, plotH = H - mt - mb;
    const sx = doy => ml + plotW * (doy - 1) / 364;
    const sy = v => mt + plotH * (1 - v / ymax);
    return { ml, mr, mt, mb, plotW, plotH, ymax, sx, sy };
  }

  // ---- camera crop: horizontal-only stretch onto a day-of-year window ----
  // Rows keep their calendar y; days remap so [d0, d1] fills the plot width.
  // Out-of-window days extrapolate off-canvas, so tweening into this stage
  // reads as the camera pushing in on the smoke season.
  function seasonWindow({ cal, d0, d1 }) {
    const dayW = cal.plotW / (d1 - d0 + 1);
    return { d0, d1, dayW,
      cellW: Math.max(dayW - 1.2, 1.6),
      sx: doy => cal.ml + (doy - d0) * dayW };
  }

  // ---- camera zoom: uniform scale about a focus point, recentered ----
  // Applying this to every calendar cell gives per-cell zoom targets while
  // keeping the calendar layout itself untouched.
  function zoom({ scale, fx, fy, cx, cy }) {
    return {
      scale,
      x: x => (x - fx) * scale + cx,
      y: y => (y - fy) * scale + cy,
    };
  }

  return { barStack, peakLine, seasonal, seasonWindow, zoom };
})();
