const COLORS = {
  background: '#15221e', grid: '#344740', faint: '#283b33', text: '#b1c4b9',
  bright: '#f0f5ef', target: '#a5b7ad', mint: '#8ce3af', gold: '#edba90', lock: '#244538',
};
const FONT = '11px Consolas, monospace';
export const PLOTS = [
  { key: 'frequency', title: 'Output frequency (kHz)', color: COLORS.mint },
  { key: 'error', title: 'Corrected phase error (clocks)', color: COLORS.gold },
  { key: 'gain', title: 'LMS gain −g/16 (clocks)', color: COLORS.mint },
];

function tickStep(extent) {
  const power = 10 ** Math.floor(Math.log10(extent));
  return ([1, 2, 2.5, 5, 10].find(step => step * power >= extent) || 10) * power;
}

function tickText(value) {
  return Number(value.toFixed(8)).toString();
}

export function viewport(width, height, trace, key) {
  const box = { left: 56, top: key === 'frequency' ? 24 : 8, right: width - 12, bottom: height - (key === 'gain' ? 24 : 10) };
  let min = Infinity;
  let max = -Infinity;
  for (const row of trace.samples) {
    min = Math.min(min, row[key], key === 'frequency' ? row.target : 0);
    max = Math.max(max, row[key], key === 'frequency' ? row.target : 0);
  }
  if (!trace.samples.length) [min, max] = [0, 1];
  const delta = max - min;
  const step = tickStep(Math.max(1, delta) / (key === 'frequency' ? 4 : 2));
  const low = Math.floor((delta ? min - delta * .05 : min - 1) / step) * step;
  const high = Math.ceil((delta ? max + delta * .05 : max + 1) / step) * step;
  const duration = trace.duration || 1;
  return {
    ...box, low, high, step, duration,
    x: time => box.left + time / duration * (box.right - box.left),
    y: value => box.bottom - (value - low) / (high - low) * (box.bottom - box.top),
  };
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

export function drawPlot(ctx, width, height, trace, plot, view) {
  const { left, right, top, bottom, x, y, low, high, step, duration } = view;
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);
  const { samples, segments } = trace;
  ctx.font = FONT;
  ctx.lineWidth = 1;
  if (plot.key === 'frequency') {
    ctx.fillStyle = COLORS.lock;
    let lockStart = null;
    for (let index = 0; index < samples.length; index++) {
      const row = samples[index];
      if (lockStart !== null && (!row.locked || row.breakLine)) {
        const end = row.breakLine ? samples[index - 1].time : row.time;
        ctx.fillRect(x(lockStart), top, x(end) - x(lockStart), bottom - top);
        lockStart = null;
      }
      if (row.locked) lockStart ??= row.time;
    }
    if (lockStart !== null) ctx.fillRect(x(lockStart), top, right - x(lockStart), bottom - top);
  }

  ctx.fillStyle = COLORS.text;
  ctx.strokeStyle = COLORS.grid;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  for (let value = low; value <= high + step * .001; value += step) {
    line(ctx, left, y(value), right, y(value));
    ctx.fillText(tickText(value), left - 8, y(value));
  }
  ctx.strokeStyle = COLORS.faint;
  ctx.textAlign = 'center';
  const timeStep = tickStep(duration / Math.max(2, Math.floor((right - left) / 90)));
  for (let time = 0; time <= duration + timeStep * .001; time += timeStep) {
    line(ctx, x(time), top, x(time), bottom);
    if (plot.key === 'gain') ctx.fillText(`${tickText(time)} ms`, x(time), bottom + 14);
  }

  ctx.textAlign = 'left';
  let labelEnd = left;
  for (const segment of segments) {
    const at = x(segment.from);
    if (segment.from) {
      ctx.strokeStyle = COLORS.target;
      ctx.setLineDash([2, 5]);
      line(ctx, at, top, at, bottom);
      ctx.setLineDash([]);
    }
    if (plot.key !== 'frequency') continue;
    const row = samples[segment.start];
    const label = row.lms === false ? 'LMS off' : row.f ? `${row.n}+${row.f}/16` : `N=${row.n}`;
    const textWidth = ctx.measureText(label).width;
    if (at + 5 >= labelEnd && at + 5 + textWidth <= right) {
      ctx.fillText(label, at + 5, 11);
      labelEnd = at + textWidth + 12;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top - 1, right - left + 1, bottom - top + 2);
  ctx.clip();
  if (plot.key === 'frequency') {
    ctx.strokeStyle = COLORS.target;
    ctx.setLineDash([5, 4]);
    segments.forEach((segment, index) => {
      const next = segments[index + 1];
      const targetY = y(samples[segment.start].target);
      line(ctx, x(segment.from), targetY, x(next?.from ?? duration), targetY);
    });
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = plot.color;
  ctx.lineJoin = 'round';
  ctx.lineWidth = plot.key === 'frequency' ? 1.65 : 1.1;
  ctx.beginPath();
  for (const [index, row] of samples.entries()) {
    const args = [x(row.time), y(row[plot.key])];
    if (!index || row.breakLine) ctx.moveTo(...args);
    else ctx.lineTo(...args);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawCursor(ctx, view, sample, plot) {
  if (!sample) return;
  const x = view.x(sample.time);
  const y = view.y(sample[plot.key]);
  ctx.strokeStyle = COLORS.bright;
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  line(ctx, x, view.top, x, view.bottom);
  ctx.setLineDash([]);
  ctx.fillStyle = COLORS.background;
  ctx.strokeStyle = plot.color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, 3.5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.stroke();
}

export function exportPlots(trace, selected) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 700;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = COLORS.bright;
  ctx.font = '24px Segoe UI, sans-serif';
  ctx.fillText('Fractional-N · Signal trace', 24, 34);
  ctx.font = '14px Segoe UI, sans-serif';
  ctx.fillStyle = COLORS.text;
  ctx.fillText(`${trace.label}  |  Cursor ${selected.time.toFixed(2)} ms`, 24, 58);
  let top = 98;
  for (const [index, plot] of PLOTS.entries()) {
    const height = [224, 130, 153][index];
    ctx.fillStyle = COLORS.bright;
    ctx.font = '15px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(plot.title, 24, top - 8);
    ctx.save();
    ctx.translate(24, top);
    const width = 1152;
    const view = viewport(width, height, trace, plot.key);
    drawPlot(ctx, width, height, trace, plot, view);
    drawCursor(ctx, view, selected, plot);
    ctx.restore();
    top += height + 28;
  }
  return canvas;
}
