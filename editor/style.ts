// All styling for the timeline frame. Colours come from Orca's theme variables; the two state
// hues are mixed into the theme background so they stay soft in light and dark alike.
export const CSS = String.raw`
:root {
  --bg: var(--orca-background, #fff);
  --fg: var(--orca-foreground, #111);
  --muted: var(--orca-muted-foreground, #6b7280);
  --line: color-mix(in oklab, var(--orca-border, #e5e7eb) 100%, transparent);
  --line-soft: color-mix(in oklab, var(--orca-border, #e5e7eb) 55%, transparent);
  --grid: color-mix(in oklab, var(--orca-border, #e5e7eb) 38%, transparent);
  --hover: color-mix(in oklab, var(--orca-accent, #f3f4f6) 70%, transparent);
  --ring: var(--orca-ring, #6366f1);
  --radius: 6px;

  --work-hue: #1f9d6f;
  --wait-hue: #c98a12;
  --now-hue: #e5484d;
  --work-fill: color-mix(in oklab, var(--work-hue) 22%, var(--bg));
  --work-edge: color-mix(in oklab, var(--work-hue) 34%, var(--bg));
  --work-ink: color-mix(in oklab, var(--work-hue) 55%, var(--fg));
  --wait-fill: color-mix(in oklab, var(--wait-hue) 26%, var(--bg));
  --wait-edge: color-mix(in oklab, var(--wait-hue) 42%, var(--bg));
  --wait-ink: color-mix(in oklab, var(--wait-hue) 55%, var(--fg));
  --gap-band: color-mix(in oklab, var(--muted) 16%, transparent);

  --label-w: 280px;
  --col-dur: 44px;
  --col-tok: 40px;
  --axis-h: 28px;
  --bot-h: 32px;
  --worker-h: 24px;
}
html.dark {
  --work-hue: #34b989;
  --wait-hue: #e0a33a;
  --work-fill: color-mix(in oklab, var(--work-hue) 34%, var(--bg));
  --work-edge: color-mix(in oklab, var(--work-hue) 48%, var(--bg));
  --work-ink: color-mix(in oklab, var(--work-hue) 45%, var(--fg));
  --wait-fill: color-mix(in oklab, var(--wait-hue) 36%, var(--bg));
  --wait-edge: color-mix(in oklab, var(--wait-hue) 52%, var(--bg));
  --wait-ink: color-mix(in oklab, var(--wait-hue) 50%, var(--fg));
  --gap-band: color-mix(in oklab, var(--muted) 22%, transparent);
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: var(--bg);
  color: var(--fg);
  font: 12.5px/1.4 var(--orca-font-sans, -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif);
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
  user-select: none;
}
.num { font-variant-numeric: tabular-nums; }
button { font: inherit; color: inherit; }

/* ---------- header ---------- */
.app { display: flex; flex-direction: column; height: 100vh; }
.bar {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 16px; flex-wrap: wrap; row-gap: 6px;
  border-bottom: 1px solid var(--line);
}
.title { font-size: 13px; font-weight: 600; letter-spacing: -0.01em; white-space: nowrap; }
.group { display: inline-flex; align-items: center; gap: 2px; }
.btn {
  height: 24px; min-width: 24px; padding: 0 8px;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid transparent; border-radius: var(--radius);
  background: transparent; color: var(--fg); cursor: pointer; font-size: 12px; white-space: nowrap;
}
.btn:hover { background: var(--hover); }
.btn:focus-visible { outline: 1.5px solid var(--ring); outline-offset: 1px; }
.btn.outline { border-color: var(--line); }
.btn.icon { padding: 0; width: 24px; color: var(--muted); }
.btn.icon:hover { color: var(--fg); }
.btn svg { width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.date {
  position: relative; height: 24px; padding: 0 6px; border-radius: var(--radius);
  display: inline-flex; align-items: center; font-size: 12px; font-weight: 500; cursor: pointer; white-space: nowrap;
}
.date:hover { background: var(--hover); }
.date input { position: absolute; inset: 0; opacity: 0; cursor: pointer; width: 100%; }
.date input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; width: 100%; height: 100%; cursor: pointer; }
.spacer { flex: 1; }
.stats { display: inline-flex; align-items: center; gap: 14px; color: var(--muted); font-size: 12px; margin-left: 6px; white-space: nowrap; }
.stats b { color: var(--fg); font-weight: 500; }
.stat.dim { color: color-mix(in oklab, var(--muted) 80%, var(--bg)); }
.stat.warn { color: var(--wait-ink); }
.legend { display: inline-flex; align-items: center; gap: 12px; color: var(--muted); font-size: 11.5px; white-space: nowrap; }
.legend i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; vertical-align: 0; }
.legend .work { background: var(--work-hue); opacity: 0.7; }
.legend .wait { background: var(--wait-hue); opacity: 0.75; }
.zoom-level { color: var(--muted); font-size: 11px; min-width: 40px; text-align: center; }
.zoom-hint { color: color-mix(in oklab, var(--muted) 62%, var(--bg)); font-size: 10.5px; white-space: nowrap; margin-right: -4px; }
.banner {
  margin: 8px 16px 0; padding: 7px 10px; border-radius: var(--radius); font-size: 12px;
  border: 1px solid color-mix(in oklab, var(--orca-destructive, #e5484d) 40%, var(--bg));
  background: color-mix(in oklab, var(--orca-destructive, #e5484d) 8%, var(--bg));
}

/* ---------- grid ---------- */
.viewport { position: relative; flex: 1; overflow: auto; overscroll-behavior: contain; }
.viewport.dragging { cursor: grabbing; }
.canvas { position: relative; }
.grid { position: absolute; top: var(--axis-h); bottom: 0; pointer-events: none; z-index: 0; }
.grid i { position: absolute; top: 0; bottom: 0; border-left: 1px solid var(--grid); }
.row { display: flex; position: relative; }
.label {
  position: sticky; left: 0; z-index: 3; flex: 0 0 var(--label-w); width: var(--label-w);
  background: var(--bg); border-right: 1px solid var(--line-soft);
  display: flex; align-items: center; gap: 6px; padding: 0 12px; min-width: 0;
}
.track { position: relative; flex: none; z-index: 1; }
.row.axis { position: sticky; top: 0; z-index: 5; height: var(--axis-h); background: var(--bg); border-bottom: 1px solid var(--line-soft); }
.row.axis .label { z-index: 6; justify-content: space-between; }
.tick { position: absolute; top: 0; bottom: 0; }
.tick span {
  position: absolute; left: 5px; top: 7px; font-size: 10.5px; color: var(--muted); white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tick::before { content: ''; position: absolute; left: 0; bottom: 0; height: 4px; border-left: 1px solid var(--line-soft); }
.tick.major::before { height: 8px; border-left-color: var(--line); }
.tick.midnight span { color: var(--fg); font-weight: 600; }
.gapband {
  position: absolute; bottom: 0; height: 3px; background: var(--gap-band); border-radius: 2px; cursor: help;
}
.gapband::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 12px; }
.axis-now {
  position: absolute; top: 5px; transform: translateX(-50%); z-index: 2;
  font-size: 10px; font-weight: 600; color: #fff; background: var(--now-hue);
  padding: 0 5px; line-height: 16px; border-radius: 4px; font-variant-numeric: tabular-nums; white-space: nowrap;
}
.nowline { position: absolute; top: var(--axis-h); bottom: 0; width: 0; border-left: 1px solid color-mix(in oklab, var(--now-hue) 70%, transparent); z-index: 2; pointer-events: none; }
.future { position: absolute; top: var(--axis-h); bottom: 0; right: 0; background: color-mix(in oklab, var(--muted) 3%, transparent); pointer-events: none; }

.row.bot { height: var(--bot-h); }
.row.bot + .row.bot, .row.worker + .row.bot, .row.quietrow { border-top: 1px solid var(--line-soft); }
.row.hosthead { height: 26px; }
.row.hosthead:not(:nth-child(3)) { border-top: 1px solid var(--line); }
.row.hosthead .label { align-items: flex-end; padding-bottom: 4px; gap: 8px; }
.hostname { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10.5px; font-weight: 600; color: var(--muted); letter-spacing: 0.04em; text-transform: uppercase; }
.hoststate { flex: none; white-space: nowrap; }
.hoststate { font-size: 10.5px; color: var(--wait-ink); }
.row.worker { height: var(--worker-h); }
.row.quietrow { height: 28px; }
.row.quietrow .name { color: var(--muted); font-size: 12px; cursor: pointer; }
.row.bot.quiet .name { color: var(--muted); font-weight: 400; }
.row:not(.axis):not(.hosthead):hover .label { background: color-mix(in oklab, var(--hover) 100%, var(--bg)); }
.row:not(.axis):not(.hosthead):hover .track { background-color: color-mix(in oklab, var(--hover) 35%, transparent); }
.row.last-of-lane { height: calc(var(--worker-h) + 4px); }

.chev {
  width: 14px; height: 14px; flex: none; border: 0; padding: 0; background: none; color: var(--muted);
  display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; cursor: pointer;
}
.chev:hover { background: var(--hover); color: var(--fg); }
.chev svg { width: 11px; height: 11px; stroke: currentColor; fill: none; stroke-width: 1.8; transition: transform 120ms ease; }
.chev.closed svg { transform: rotate(-90deg); }
.chev.none { visibility: hidden; }
.name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row.bot .name { font-weight: 500; }
.meta-r {
  flex: none; display: grid; grid-template-columns: var(--col-dur) var(--col-tok); column-gap: 4px;
  color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; text-align: right;
}
.meta-r > span { overflow: hidden; white-space: nowrap; }
.meta-r .tok { color: color-mix(in oklab, var(--muted) 80%, var(--bg)); }
.row.worker .meta-r { font-size: 10.5px; }
.meta-r.colhead { font-size: 10px; letter-spacing: 0.03em; }
.meta-r.colhead > span { cursor: help; }
.colhead-scope { font-size: 10px; color: var(--muted); letter-spacing: 0.03em; }
.more { flex: none; font-size: 10px; color: var(--muted); padding: 0 5px; line-height: 15px; border-radius: 4px; background: var(--hover); }
.nodata { color: color-mix(in oklab, var(--muted) 70%, var(--bg)); font-weight: 400; }

/* provider mark: one colour, follows the text */
.pv { flex: none; width: 13px; height: 13px; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); }
.pv svg { width: 12px; height: 12px; }
.pv.letter b { width: 11px; height: 11px; border-radius: 3px; display: inline-flex; align-items: center; justify-content: center;
  font-size: 8px; font-weight: 700; line-height: 1; color: var(--bg); background: var(--muted); }
.pv.none { visibility: hidden; }
.row.worker .pv svg, .row.worker .pv.letter b { width: 10px; height: 10px; }
.row.worker .pv.letter b { font-size: 7px; }
.row.worker .label { padding-left: 38px; color: color-mix(in oklab, var(--fg) 72%, var(--muted)); font-size: 12px; }
.row.worker .label::before {
  content: ''; position: absolute; left: 18px; top: 0; bottom: 50%; width: 11px;
  border-left: 1px solid var(--line-soft); border-bottom: 1px solid var(--line-soft); border-bottom-left-radius: 4px;
}
.row.worker:not(.last-of-lane) .label::after {
  content: ''; position: absolute; left: 18px; top: 50%; bottom: 0; border-left: 1px solid var(--line-soft);
}
.row.worker.last-of-lane .label::before { bottom: calc(50% + 2px); }

/* ---------- blocks ---------- */
.seg {
  position: absolute; border-radius: 3px; overflow: hidden; cursor: pointer;
  display: flex; align-items: center; padding: 0 5px; white-space: nowrap;
  font-size: 10.5px; font-weight: 500; font-variant-numeric: tabular-nums;
  transition: filter 80ms ease;
}
.seg.work { background: var(--work-fill); box-shadow: inset 0 0 0 1px var(--work-edge); color: var(--work-ink); }
.seg.wait { background: var(--wait-fill); box-shadow: inset 0 0 0 1px var(--wait-edge); color: var(--wait-ink); }
.seg:hover { filter: brightness(0.96) saturate(1.1); }
html.dark .seg:hover { filter: brightness(1.12); }
.seg.selected { outline: 1.5px solid var(--ring); outline-offset: 1px; z-index: 1; }
.row.bot .seg { top: 7px; height: 18px; }
.row.worker .seg { top: 5px; height: 14px; font-size: 10px; padding: 0 4px; }
.seg span { overflow: hidden; text-overflow: clip; }

/* ---------- empty ---------- */
.stage { position: relative; flex: 1; display: flex; min-height: 0; }
.empty[hidden] { display: none; }
.empty {
  position: absolute; left: 0; right: 0; top: calc(var(--axis-h) + 72px);
  display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center; pointer-events: none;
}
.empty h3 { margin: 0; font-size: 13px; font-weight: 500; }
.empty p { margin: 0; font-size: 12px; color: var(--muted); max-width: 360px; }

/* ---------- popover ---------- */
.tip {
  position: fixed; z-index: 50; min-width: 240px; max-width: 340px; pointer-events: none;
  background: var(--orca-popover, var(--bg)); color: var(--orca-popover-foreground, var(--fg));
  border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px;
  box-shadow: 0 8px 24px -8px rgba(0,0,0,0.18), 0 2px 6px -2px rgba(0,0,0,0.08);
  font-size: 12px; opacity: 0; transform: translateY(2px); transition: opacity 90ms ease, transform 90ms ease;
}
html.dark .tip { box-shadow: 0 10px 28px -8px rgba(0,0,0,0.6); }
.tip.show { opacity: 1; transform: none; }
.tip.pinned { pointer-events: auto; transition: none; }
.tip h4 { margin: 0 0 2px; font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tip .who { color: var(--muted); margin-bottom: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tip dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; }
.tip dt { color: var(--muted); }
.tip dd { margin: 0; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip { display: inline-flex; align-items: center; gap: 5px; }
.chip i { width: 7px; height: 7px; border-radius: 2px; display: inline-block; }
.chip.work i { background: var(--work-hue); }
.chip.wait i { background: var(--wait-hue); }
.tip .actions { margin-top: 10px; display: flex; gap: 6px; }
.tip .actions .btn { height: 24px; font-size: 12px; }
.tip .hint { margin-top: 8px; color: var(--muted); font-size: 11px; }
.tip .doing { margin: -2px 0 6px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tip .said { margin: 0 0 8px; color: var(--muted); line-height: 1.4; font-size: 11.5px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.tip dd.model { display: flex; align-items: center; gap: 5px; }
.tip dd.model .pv { color: var(--fg); }
.tip dd.use { display: grid; grid-template-columns: auto auto; justify-content: start; column-gap: 8px; row-gap: 1px; font-size: 11px; color: var(--muted); }
.tip dd.use b { font-weight: 500; color: var(--fg); text-align: right; }
.tip dd.use .dim, .tip dd.use b.dim { color: color-mix(in oklab, var(--muted) 75%, var(--bg)); }
.tip .dim { color: var(--muted); }
.tip .glist { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
.tip .glist li { display: grid; grid-template-columns: auto auto auto 1fr; align-items: center; gap: 8px; white-space: nowrap; }
.tip .glist .chip { font-size: 0; gap: 0; }
.tip .glist em { font-style: normal; color: var(--muted); overflow: hidden; text-overflow: ellipsis; }

.toast {
  position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 60;
  background: var(--orca-popover, var(--bg)); border: 1px solid var(--line); border-radius: 8px;
  padding: 8px 12px; font-size: 12px; box-shadow: 0 8px 24px -10px rgba(0,0,0,0.25);
}

/* ---------- narrow ---------- */
@media (max-width: 1320px) {
  .legend { display: none; }
}
@media (max-width: 1080px) {
  .stats .stat.dim { display: none; }
}
@media (max-width: 960px) {
  .zoom-hint { display: none; }
}
@media (max-width: 760px) {
  :root { --label-w: 160px; --col-tok: 0px; }
  .stats .stat.dim { display: none; }
  .bar { padding: 8px 10px; }
  .label { padding-left: 8px; padding-right: 8px; }
  .row.worker .label { padding-left: 30px; }
  .row.worker .label::before, .row.worker .label::after { left: 14px; }
  .meta-r { column-gap: 0; }
  .meta-r .tok { display: none; }
}
`
