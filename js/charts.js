// Haven — small hand-rolled canvas charts (zero dependencies).
// Follows the dataviz reference palette: fixed categorical hue order, thin
// marks, 2px surface gaps, direct labels on the top few series only, a
// legend for every multi-series chart, and hover tooltips on all forms.
const Haven_Charts = (() => {
  const SERIES = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6', '--series-7', '--series-8'];

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function dpr() { return Math.max(1, window.devicePixelRatio || 1); }

  function fitCanvas(canvas) {
    const ratio = dpr();
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (canvas.width !== w * ratio || canvas.height !== h * ratio) {
      canvas.width = w * ratio;
      canvas.height = h * ratio;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return { ctx, w, h };
  }

  function ensureTooltip(wrap) {
    let tip = wrap.querySelector('.chart-tooltip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'chart-tooltip';
      wrap.appendChild(tip);
    }
    return tip;
  }

  function showTip(tip, x, y, html) {
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
    tip.innerHTML = html;
    tip.style.opacity = '1';
  }
  function hideTip(tip) { tip.style.opacity = '0'; }

  function buildLegend(container, items) {
    container.innerHTML = '';
    items.forEach(item => {
      const el = document.createElement('div');
      el.className = 'legend-item';
      el.innerHTML = `<span class="legend-swatch" style="background:${item.color}"></span>${item.label}`;
      container.appendChild(el);
    });
  }

  // ---- Donut: spending by category -----------------------------------
  function donut(canvas, legendEl, data, opts = {}) {
    // data: [{label, value}] sorted desc by caller
    const wrap = canvas.parentElement;
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const total = data.reduce((s, d) => s + d.value, 0);
    const cx = w / 2, cy = h / 2;
    const outerR = Math.min(w, h) / 2 - 6;
    const innerR = outerR * 0.62;
    const gap = 0.018; // radians, surface gap between segments

    let start = -Math.PI / 2;
    const segs = [];
    const colored = data.slice(0, 8);
    const rest = data.slice(8);
    const restTotal = rest.reduce((s, d) => s + d.value, 0);
    const items = restTotal > 0 ? colored.concat([{ label: 'Other', value: restTotal }]) : colored;

    items.forEach((d, i) => {
      const frac = total > 0 ? d.value / total : 0;
      const angle = frac * Math.PI * 2;
      const color = i < SERIES.length ? cssVar(SERIES[i]) : cssVar('--text-muted');
      const a0 = start + gap / 2;
      const a1 = start + angle - gap / 2;
      if (a1 > a0) {
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, a0, a1);
        ctx.arc(cx, cy, innerR, a1, a0, true);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      }
      segs.push({ a0: start, a1: start + angle, color, label: d.label, value: d.value, frac });
      start += angle;
    });

    if (items.length === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
      ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
      ctx.closePath();
      ctx.fillStyle = cssVar('--gridline');
      ctx.fill();
    }

    ctx.fillStyle = cssVar('--text-primary');
    ctx.font = '650 16px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.centerLabel || '', cx, cy - 8);
    ctx.font = '500 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = cssVar('--text-muted');
    ctx.fillText(opts.centerSub || '', cx, cy + 12);

    if (legendEl) {
      buildLegend(legendEl, items.map((d, i) => ({
        color: i < SERIES.length ? cssVar(SERIES[i]) : cssVar('--text-muted'),
        label: `${d.label} · ${opts.formatValue ? opts.formatValue(d.value) : d.value}`
      })));
    }

    const tip = ensureTooltip(wrap);
    canvas.onmousemove = canvas.ontouchstart = canvas.ontouchmove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const pt = e.touches ? e.touches[0] : e;
      const x = pt.clientX - rect.left, y = pt.clientY - rect.top;
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < innerR || dist > outerR) { hideTip(tip); return; }
      let ang = Math.atan2(dy, dx);
      if (ang < -Math.PI / 2) ang += Math.PI * 2;
      const seg = segs.find(s => ang >= s.a0 && ang <= s.a1);
      if (seg) {
        showTip(tip, x, y, `<b>${seg.label}</b> ${opts.formatValue ? opts.formatValue(seg.value) : seg.value} (${Math.round(seg.frac * 100)}%)`);
      } else hideTip(tip);
    };
    canvas.onmouseleave = () => hideTip(tip);
  }

  // ---- Grouped bar: income vs expense per month -----------------------
  function barTrend(canvas, legendEl, months, opts = {}) {
    // months: [{label, income, expense}]
    const wrap = canvas.parentElement;
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const padL = 40, padB = 22, padT = 10, padR = 8;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const maxVal = Math.max(1, ...months.map(m => Math.max(m.income, m.expense)));
    const niceMax = maxVal * 1.15;

    // gridlines
    ctx.strokeStyle = cssVar('--gridline');
    ctx.lineWidth = 1;
    const steps = 4;
    ctx.fillStyle = cssVar('--text-muted');
    ctx.font = '500 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= steps; i++) {
      const y = padT + plotH - (plotH * i / steps);
      ctx.beginPath();
      ctx.moveTo(padL, y + 0.5);
      ctx.lineTo(w - padR, y + 0.5);
      ctx.stroke();
      const val = (niceMax * i / steps);
      ctx.fillText(opts.formatAxis ? opts.formatAxis(val) : Math.round(val), padL - 6, y);
    }

    const groupW = plotW / months.length;
    const barW = Math.min(16, groupW * 0.28);
    const gap = 4;
    const bars = [];
    const incomeColor = cssVar('--series-3');
    const expenseColor = cssVar('--series-2');

    months.forEach((m, i) => {
      const gx = padL + groupW * i + groupW / 2;
      const ih = (m.income / niceMax) * plotH;
      const eh = (m.expense / niceMax) * plotH;
      const ix = gx - barW - gap / 2;
      const ex = gx + gap / 2;
      const iy = padT + plotH - ih;
      const ey = padT + plotH - eh;
      drawRoundTopRect(ctx, ix, iy, barW, ih, 3, incomeColor);
      drawRoundTopRect(ctx, ex, ey, barW, eh, 3, expenseColor);
      bars.push({ x: ix, y: iy, w: barW, h: ih, label: m.label, kind: 'Income', val: m.income });
      bars.push({ x: ex, y: ey, w: barW, h: eh, label: m.label, kind: 'Expenses', val: m.expense });

      ctx.fillStyle = cssVar('--text-muted');
      ctx.font = '500 10px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(m.label, gx, h - padB + 6);
    });

    ctx.strokeStyle = cssVar('--baseline');
    ctx.beginPath();
    ctx.moveTo(padL, padT + plotH + 0.5);
    ctx.lineTo(w - padR, padT + plotH + 0.5);
    ctx.stroke();

    if (legendEl) {
      buildLegend(legendEl, [
        { color: incomeColor, label: 'Income' },
        { color: expenseColor, label: 'Expenses' },
      ]);
    }

    const tip = ensureTooltip(wrap);
    canvas.onmousemove = canvas.ontouchstart = canvas.ontouchmove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const pt = e.touches ? e.touches[0] : e;
      const x = pt.clientX - rect.left, y = pt.clientY - rect.top;
      const hit = bars.find(b => x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= padT + plotH);
      if (hit) showTip(tip, x, hit.y, `<b>${hit.label}</b> ${hit.kind}: ${opts.formatValue ? opts.formatValue(hit.val) : hit.val}`);
      else hideTip(tip);
    };
    canvas.onmouseleave = () => hideTip(tip);
  }

  function drawRoundTopRect(ctx, x, y, w, h, r, color) {
    if (h <= 0) return;
    r = Math.min(r, w / 2, h);
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  // ---- Line: net worth over time --------------------------------------
  function lineTrend(canvas, points, opts = {}) {
    // points: [{label, value}]
    const wrap = canvas.parentElement;
    const { ctx, w, h } = fitCanvas(canvas);
    ctx.clearRect(0, 0, w, h);
    const padL = 48, padB = 22, padT = 14, padR = 10;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    if (points.length === 0) return;
    const vals = points.map(p => p.value);
    let min = Math.min(0, ...vals), max = Math.max(...vals);
    if (max === min) max = min + 1;
    const range = max - min;
    const pad = range * 0.1;
    min -= pad; max += pad;

    const xAt = i => padL + (points.length === 1 ? plotW / 2 : (plotW * i / (points.length - 1)));
    const yAt = v => padT + plotH - ((v - min) / (max - min)) * plotH;

    ctx.strokeStyle = cssVar('--gridline');
    ctx.lineWidth = 1;
    ctx.fillStyle = cssVar('--text-muted');
    ctx.font = '500 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const v = min + (max - min) * i / steps;
      const y = yAt(v);
      ctx.beginPath();
      ctx.moveTo(padL, y + 0.5);
      ctx.lineTo(w - padR, y + 0.5);
      ctx.stroke();
      ctx.fillText(opts.formatAxis ? opts.formatAxis(v) : Math.round(v), padL - 6, y);
    }

    // zero baseline emphasis
    if (min < 0 && max > 0) {
      ctx.strokeStyle = cssVar('--baseline');
      ctx.beginPath();
      ctx.moveTo(padL, yAt(0) + 0.5);
      ctx.lineTo(w - padR, yAt(0) + 0.5);
      ctx.stroke();
    }

    const color = cssVar('--series-1');
    // area fill
    ctx.beginPath();
    points.forEach((p, i) => { const x = xAt(i), y = yAt(p.value); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.lineTo(xAt(points.length - 1), yAt(min));
    ctx.lineTo(xAt(0), yAt(min));
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, color + '33');
    grad.addColorStop(1, color + '02');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    points.forEach((p, i) => { const x = xAt(i), y = yAt(p.value); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    points.forEach((p, i) => {
      const x = xAt(i), y = yAt(p.value);
      ctx.beginPath();
      ctx.arc(x, y, i === points.length - 1 ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = cssVar('--surface-1');
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    });

    const labelEvery = Math.ceil(points.length / 6);
    ctx.fillStyle = cssVar('--text-muted');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    points.forEach((p, i) => {
      if (i % labelEvery === 0 || i === points.length - 1) ctx.fillText(p.label, xAt(i), h - padB + 6);
    });

    const tip = ensureTooltip(wrap);
    canvas.onmousemove = canvas.ontouchstart = canvas.ontouchmove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const pt = e.touches ? e.touches[0] : e;
      const x = pt.clientX - rect.left;
      let closest = 0, bestDist = Infinity;
      points.forEach((p, i) => { const d = Math.abs(xAt(i) - x); if (d < bestDist) { bestDist = d; closest = i; } });
      const p = points[closest];
      showTip(tip, xAt(closest), yAt(p.value), `<b>${p.label}</b> ${opts.formatValue ? opts.formatValue(p.value) : p.value}`);
    };
    canvas.onmouseleave = () => hideTip(tip);
  }

  return { donut, barTrend, lineTrend, SERIES, cssVar };
})();
