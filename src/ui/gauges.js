// 指針式時速表、轉速表（SVG）。考生主要看轉速表把船速保持在 18 節：
// 轉速表上標出「這艘船 18 節大約要幾轉」（綠）、直線加速 24 節（藍）、倒車加油 1800（黃）。

const NS = 'http://www.w3.org/2000/svg';
const A0 = 135, SPAN = 270; // 指針角度：0 在左下、滿刻度在右下（度，0＝右、順時針）

const el = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.appendChild(e);
  return e;
};
const pt = (deg, r) => { const a = deg * Math.PI / 180; return [50 + Math.cos(a) * r, 50 + Math.sin(a) * r]; };
const arc = (d0, d1, r) => {
  const [x0, y0] = pt(d0, r), [x1, y1] = pt(d1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

/**
 * @param {HTMLElement} box 放錶的容器
 * @param {{label:string, unit:string, max:number, major:number, minor:number, scale?:number, fmt?:(v:number)=>string}} opt
 *   scale：刻度數字除以多少（轉速表寫 0–6 代表 ×1000）；fmt：中間的數字讀數
 */
export function createGauge(box, opt) {
  const { label, unit, max, major, minor, scale = 1, fmt = (v) => v.toFixed(0) } = opt;
  const svg = el('svg', { viewBox: '0 0 100 100', class: 'gauge', role: 'img', 'aria-label': label }, box);
  el('circle', { cx: 50, cy: 50, r: 48, class: 'g-face' }, svg);
  const marks = el('g', {}, svg); // 目標刻度（依船型重畫）
  const ticks = el('g', { class: 'g-ticks' }, svg);
  const deg = (v) => A0 + SPAN * Math.min(Math.max(v, 0), max) / max;
  for (let v = 0; v <= max + 1e-9; v += minor) {
    const big = Math.abs(v / major - Math.round(v / major)) < 1e-6;
    const [x0, y0] = pt(deg(v), big ? 36 : 39), [x1, y1] = pt(deg(v), 43);
    el('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: big ? 'g-major' : 'g-minor' }, ticks);
    if (big) { const [tx, ty] = pt(deg(v), 28); el('text', { x: tx, y: ty + 3, class: 'g-num' }, ticks).textContent = String(Math.round(v / scale)); }
  }
  el('text', { x: 50, y: 70, class: 'g-label' }, svg).textContent = label;
  const read = el('text', { x: 50, y: 84, class: 'g-read' }, svg);
  el('text', { x: 50, y: 93, class: 'g-unit' }, svg).textContent = unit;
  const needle = el('line', { x1: 50, y1: 50, x2: 50, y2: 12, class: 'g-needle' }, svg);
  el('circle', { cx: 50, cy: 50, r: 4.5, class: 'g-hub' }, svg);

  /** 目標刻度：[{v, cls, title, band}]；band＝前後各多少的色帶 */
  function setMarks(list) {
    marks.replaceChildren();
    for (const m of list) {
      if (m.band) el('path', { d: arc(deg(m.v - m.band), deg(m.v + m.band), 45.5), class: `g-band ${m.cls}` }, marks);
      const [x0, y0] = pt(deg(m.v), 33), [x1, y1] = pt(deg(m.v), 47.5);
      const ln = el('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: `g-mark ${m.cls}` }, marks);
      if (m.title) el('title', {}, ln).textContent = m.title;
    }
  }
  let last = NaN;
  function set(v) {
    if (Math.abs(v - last) < max / 600) return;
    last = v;
    needle.setAttribute('transform', `rotate(${deg(v) + 90} 50 50)`);
    read.textContent = fmt(v);
  }
  set(0);
  return { set, setMarks, svg };
}
