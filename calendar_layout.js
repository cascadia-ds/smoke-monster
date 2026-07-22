"use strict";
/*
 * Pure calendar-grid geometry, shared by the canvas renderer and (later)
 * animation/scrollytelling stories. No DOM, no data — just math, so every
 * function here is safe to call inside a 60fps frame loop.
 *
 * Row = year, cell = day-of-year, 366 columns. Create one layout per chart:
 *
 *   const L = CalendarLayout.create({ width, yMin, yMax });
 *   L.dayToXY(new Date(2020, 8, 11))  → { x, y }   top-left corner of that cell
 *   L.cellXY(2020, 255)               → { x, y }   same, from (year, dayOfYear)
 *   L.xyToDay(px, py)                 → { year, doy, date } | null   hit-testing
 */
const CalendarLayout = (() => {
  const DEFAULTS = { ml: 46, mr: 4, mt: 6, mb: 22, cellH: 11, gap: 2 };

  // day-of-year via UTC arithmetic — immune to DST-shortened local days
  const doyOf = date =>
    (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) -
     Date.UTC(date.getFullYear(), 0, 1)) / 864e5 + 1;

  function create(opts) {
    const o = Object.assign({}, DEFAULTS, opts); // requires width, yMin, yMax
    const plotW = o.width - o.ml - o.mr;
    const dayW = plotW / 366;
    const rowH = o.cellH + o.gap;
    const rows = o.yMax - o.yMin + 1;
    const height = o.mt + rows * rowH + o.mb;
    const cellW = Math.max(dayW - 0.4, 1.6);

    const cellXY = (year, doy) => ({
      x: o.ml + (doy - 1) * dayW,
      y: o.mt + (year - o.yMin) * rowH,
    });

    const dayToXY = date => cellXY(date.getFullYear(), doyOf(date));

    function xyToDay(x, y) {
      const doy = Math.floor((x - o.ml) / dayW) + 1;
      const year = Math.floor((y - o.mt) / rowH) + o.yMin;
      if (doy < 1 || doy > 366 || year < o.yMin || year > o.yMax) return null;
      return { year, doy, date: new Date(year, 0, doy) };
    }

    return { ...o, plotW, dayW, rowH, rows, height, cellW, doyOf, cellXY, dayToXY, xyToDay };
  }

  return { create, doyOf, DEFAULTS };
})();
