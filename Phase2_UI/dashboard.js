import { buildTrace, idealGain, lowestScore, readCapture, readCsv } from './telemetry.js';
import { drawCursor, drawPlot, exportPlots, PLOTS, viewport } from './scope.js';

const element = id => document.getElementById(id);
const $ = Object.fromEntries([...document.querySelectorAll('#signals [id], .topbar [id]')].map(node => [node.id, node]));
const PRESETS = {
  demo: { label: 'Frequency sweep + LMS-off baseline', runs: [['demo_sweep.csv', true], ['lms_off.csv', false]] },
  on: { label: '425 kHz · LMS on', runs: [['lms_on.csv', true]] },
  off: { label: '425 kHz · LMS off', runs: [['lms_off.csv', false]] },
  verilog: { label: 'Vivado simulation of the board packets', capture: 'verilog_uart.txt' },
};
const plots = PLOTS.map(plot => ({ ...plot, canvas: element(`${plot.key === 'error' ? 'phase' : plot.key}-chart`) }));
const preset = $.preset;
const position = $.position;
const state = { trace: { samples: [], segments: [], duration: 0 }, index: 0, running: false, frame: 0, load: 0, preset: 'live', follow: true, feed: null, rows: '' };
const shown = (value, digits) => value == null ? '—' : Number(value.toFixed(digits)) === 0 ? (0).toFixed(digits) : value.toFixed(digits);
const integer = new Intl.NumberFormat('en-US');
const lmsText = value => value == null ? 'Unspecified' : value ? 'On' : 'Off';

function rebuildPlots() {
  for (const plot of plots) {
    const { width, height } = plot.canvas.getBoundingClientRect();
    if (!width || !height) continue;
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    plot.canvas.width = Math.round(width * ratio);
    plot.canvas.height = Math.round(height * ratio);
    const background = document.createElement('canvas');
    background.width = plot.canvas.width;
    background.height = plot.canvas.height;
    const ctx = background.getContext('2d');
    ctx.scale(ratio, ratio);
    plot.view = viewport(width, height, state.trace, plot.key);
    drawPlot(ctx, width, height, state.trace, plot, plot.view);
    plot.background = background;
    plot.ratio = ratio;
  }
  renderCursor();
}

function renderCursor() {
  const row = state.trace.samples[state.index];
  for (const plot of plots) {
    if (!plot.background) continue;
    const ctx = plot.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(plot.background, 0, 0);
    ctx.scale(plot.ratio, plot.ratio);
    drawCursor(ctx, plot.view, row, plot);
  }
}

function selectSample(index, force = false) {
  const row = state.trace.samples[index];
  if (!row || (index === state.index && !force)) return;
  const previousSegment = state.trace.samples[state.index]?.segment;
  state.index = index;
  const time = `${shown(row.time, 2)} ms`;
  position.value = index;
  position.setAttribute('aria-valuetext', `${time}, ${shown(row.frequency, 3)} kilohertz, ${row.locked ? 'locked' : 'acquiring'}`);
  $['position-text'].value = time;
  $['sample-time'].textContent = time;
  $.frequency.textContent = shown(row.frequency, 3);
  $.target.textContent = shown(row.target, 3);
  $.ppm.textContent = row.ppm > .5 ? `+${shown(row.ppm, 0)}` : shown(row.ppm, 0);
  $.ratio.textContent = `N + F/16 = ${row.n + row.f / 16}`;
  $.lock.textContent = row.locked ? 'Locked' : 'Not locked';
  $.lock.classList.toggle('good', row.locked);
  $['lock-time'].textContent = !row.locked ? row.lockMs === null ? 'No lock with this setting yet' : 'Lost the lock' : row.lockMs === null ? 'Acquisition time unavailable' : row.lockMs === 0 ? 'Lock held across setting' : `Acquired in ${shown(row.lockMs, 2)} ms`;
  $.registers.textContent = `N ${row.n} · F ${row.f}`;
  $.lms.textContent = lmsText(row.lms);
  $.meter.textContent = row.meter === null ? 'Unavailable in CSV' : `${row.meter} kHz`;
  $.peak.textContent = `${row.peak} clocks`;
  $.fcw.textContent = integer.format(row.fcw);
  drawLearning(row);
  $['phase-readout'].value = shown(row.error, 0);
  $['gain-readout'].value = shown(row.gain, 1);
  if (row.segment !== previousSegment || force) {
    $.results.rows[previousSegment]?.classList.remove('selected');
    $.results.rows[row.segment]?.classList.add('selected');
  }
  if (!state.running) showPlayLabel();
  renderCursor();
}

// What the two machine-learning blocks are doing at the selected sample.
function drawLearning(row) {
  const ideal = idealGain(row.target);
  const learnt = Math.abs(row.gain - ideal) <= ideal * .15;
  $['ml-lms'].textContent = row.lms === false ? 'Off' : row.f ? `${shown(row.gain, 0)} ticks` : 'Not needed';
  $['ml-lms-note'].textContent = row.lms === false ? 'Switch 15 is on, so the wobble is not removed'
    : !row.f ? 'A whole number has no wobble to learn'
      : `${learnt ? 'Learnt' : 'Still learning'}. The ideal value is ${shown(ideal, 0)}`;
  $['ml-error'].textContent = `${shown(row.error, 0)} ${Math.abs(row.error) === 1 ? 'tick' : 'ticks'}`;
  $['ml-error-note'].textContent = `Largest in the last millisecond: ${row.peak}`;
  const score = lowestScore(row.peak);
  $['ml-score'].textContent = score > 0 ? `${score} or more` : `down to ${score}`;
  $['ml-score'].classList.toggle('good', score > 0);
}

function showPlayLabel() {
  const live = state.preset === 'live';
  $.play.textContent = live ? state.follow ? 'Freeze' : 'Go live'
    : state.index === state.trace.samples.length - 1 ? 'Replay' : 'Play';
  $.speed.hidden = live;
}

function showSource() {
  const live = state.preset === 'live';
  const feed = state.feed;
  const [kind, text] = !live ? ['recorded', 'Recorded trace. It does not follow the board.']
    : !state.follow ? ['recorded', 'Frozen. Press Go live to follow the switches again.']
      : !feed?.receiving ? ['lost', 'Waiting for data from the board']
        : feed.real ? ['live', 'Live from your board. Move a switch and watch this page change.']
          : ['practice', 'Following Practice, a simulation. Move switches on the Board demo page.'];
  if ($['signal-source'].textContent !== text) $['signal-source'].textContent = text;
  $['signal-source'].className = `signal-source ${kind}`;
  $['back-live'].hidden = live && state.follow;
}

function showLiveTrace() {
  const { samples, label, kind } = state.feed;
  if (!samples.length) return;
  const start = samples[0].time - 1;
  state.trace = { ...buildTrace([{ label, samples: samples.map(row => ({ ...row, time: row.time - start })) }]), label, kind };
  position.max = state.trace.samples.length - 1;
  for (const control of [position, $.play, $.restart, $.export, $['save-plots']]) control.disabled = false;
  $['trace-label'].textContent = label;
  $['source-note'].textContent = `${kind} · last ${state.trace.duration >= 1000 ? `${shown(state.trace.duration / 1000, 0)} s` : `${shown(state.trace.duration, 0)} ms`}`;
  $['packet-stats'].hidden = true;
  // Rebuild the table only when a result changes, so its buttons stay clickable.
  const rows = state.trace.segments.map(({ sample, result }) => [sample.n, sample.f, sample.lms, result]).join(';');
  if (rows !== state.rows) {
    state.rows = rows;
    renderResults();
  }
  state.index = state.trace.samples.length - 1;
  rebuildPlots();
  selectSample(state.index, true);
}

// demo.js calls this a few times a second with the newest board or practice samples.
export function updateFeed(feed) {
  state.feed = feed;
  if (state.preset === 'live' && state.follow && feed.receiving && !$['frequency-chart'].closest('[hidden]')) showLiveTrace();
  showSource();
}

export function followLive() {
  state.load++;
  pause();
  state.preset = 'live';
  state.follow = true;
  state.rows = '';
  preset.value = 'live';
  $['source-error'].hidden = true;
  if (state.feed) updateFeed(state.feed);
  showPlayLabel();
}

// Stop following so that one moment can be inspected.
function freeze() {
  pause();
  if (state.preset !== 'live') return;
  state.follow = false;
  showSource();
  showPlayLabel();
}

function nearestSample(target) {
  const rows = state.trace.samples;
  let low = 0;
  let high = rows.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rows[mid].time < target) low = mid + 1;
    else high = mid;
  }
  return low > 0 && target - rows[low - 1].time < rows[low].time - target ? low - 1 : low;
}

function pause() {
  state.running = false;
  cancelAnimationFrame(state.frame);
  showPlayLabel();
}

function play() {
  if (!state.trace.samples.length) return;
  if (state.preset === 'live') {
    if (state.follow) freeze();
    else followLive();
    return;
  }
  if (state.running) {
    pause();
    return;
  }
  if (state.index === state.trace.samples.length - 1) selectSample(0);
  state.running = true;
  $.play.textContent = 'Pause';
  let target = state.trace.samples[state.index].time;
  let last = performance.now();
  function advance(now) {
    if (!state.running) return;
    if (now - last >= 32) {
      target += Math.min(now - last, 100) * Number($.speed.value) / 1000;
      last = now;
      selectSample(nearestSample(target));
      if (target >= state.trace.duration) {
        pause();
        return;
      }
    }
    state.frame = requestAnimationFrame(advance);
  }
  state.frame = requestAnimationFrame(advance);
}

function renderResults() {
  const rows = document.createDocumentFragment();
  const live = state.preset === 'live';
  const names = live ? { Pass: 'Locked', Fail: 'No lock', Incomplete: 'Too short' } : {};
  for (const segment of state.trace.segments) {
    const { sample, result } = segment;
    const row = document.createElement('tr');
    const values = [names[result] ?? result, `${sample.n || 256} + ${sample.f}/16`, lmsText(sample.lms), shown(sample.target, 3),
      shown(sample.frequency, 3), shown(sample.ppm, 0), shown(sample.lockMs, 2), sample.peak];
    for (const [index, value] of values.entries()) {
      const cell = row.insertCell();
      cell.textContent = value;
      if (index === 0) cell.className = result === 'Pass' ? 'good' : result === 'Fail' ? 'bad' : '';
    }
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.textContent = 'Inspect';
    jump.setAttribute('aria-label', `Inspect N ${sample.n}, F ${sample.f}, LMS ${lmsText(sample.lms)}`);
    const number = rows.childElementCount;
    jump.addEventListener('click', () => {
      freeze();
      const segment = state.trace.segments[number];
      if (segment) selectSample(segment.passingIndex ?? segment.end);
      position.focus();
    });
    row.insertCell().append(jump);
    rows.append(row);
  }
  $.results.replaceChildren(rows);
  const passing = state.trace.segments.filter(segment => segment.result === 'Pass').length;
  const failed = state.trace.segments.filter(segment => segment.result === 'Fail').length;
  const incomplete = state.trace.segments.length - passing - failed;
  const baseline = state.trace.segments.some(segment => segment.result === 'Fail' && segment.sample.lms === false);
  $.summary.textContent = live ? `Switch settings seen in this window: ${passing} locked, ${failed} without lock${incomplete ? `, ${incomplete} too short to judge` : ''}` : `${passing} passed · ${failed} failed${incomplete ? ` · ${incomplete} incomplete` : ''}${baseline ? ' · LMS-off baseline included' : ''}`;
}

function showTrace(trace, preferFractional = false) {
  pause();
  state.trace = trace;
  state.index = 0;
  position.max = trace.samples.length - 1;
  for (const control of [position, $.play, $.restart, $.export, $['save-plots']]) control.disabled = false;
  $['trace-label'].textContent = trace.label;
  $['source-note'].textContent = `${trace.kind} · ${integer.format(trace.samples.length)} samples · ${shown(trace.duration, 2)} ms`;
  const stats = trace.packetStats;
  $['packet-stats'].hidden = !stats;
  if (stats) $['packet-stats'].textContent = `${stats.received} packets · ${stats.rejected} bad checksum · ${stats.missing} missing · ${stats.duplicates} repeated`;
  renderResults();
  const fractional = preferFractional && trace.segments.find(segment => segment.sample.f && segment.result === 'Pass');
  const initial = fractional ? fractional.passingIndex : 0;
  rebuildPlots();
  selectSample(initial, true);
}

async function loadTrace(action, presetValue) {
  const request = ++state.load;
  $['source-error'].hidden = true;
  const previousNote = $['source-note'].textContent;
  $['source-note'].textContent = 'Loading trace…';
  try {
    const trace = await action();
    if (request !== state.load) return;
    state.preset = presetValue;
    preset.value = presetValue;
    state.rows = '';
    showTrace(trace, presetValue === 'demo');
    showSource();
  } catch (error) {
    if (request !== state.load) return;
    preset.value = state.preset;
    $['source-error'].textContent = error.message;
    $['source-error'].hidden = false;
    $['source-note'].textContent = previousNote === 'Loading trace…' ? '' : previousNote;
  }
}

function loadPreset(key) {
  const { label, runs, capture } = PRESETS[key];
  return loadTrace(async () => {
    if (capture) {
      const response = await fetch(`/traces/${capture}`);
      if (!response.ok) throw new Error(`Cannot load ${capture}`);
      const input = readCapture(await response.text());
      return { ...buildTrace([{ label: capture, samples: input.samples }]), label, kind: 'Vivado simulation', packetStats: input.packetStats };
    }
    const sources = await Promise.all(runs.map(async ([filename, lms]) => {
      const response = await fetch(`/traces/${filename}`);
      if (!response.ok) throw new Error(`Cannot load ${filename}. Check the Phase2_ML folder`);
      return { label: filename, samples: readCsv(await response.text(), lms) };
    }));
    return { ...buildTrace(sources), label, kind: 'Python simulation' };
  }, key);
}

function openFile(file) {
  return loadTrace(async () => {
    if (file.size > 3 * 1024 * 1024) throw new Error('Choose a trace file smaller than 3 MB');
    const text = await file.text();
    const csv = file.name.toLowerCase().endsWith('.csv');
    const hint = /^lms_(on|off)\.csv$/i.exec(file.name)?.[1]?.toLowerCase();
    const input = csv ? { samples: readCsv(text, hint == null ? null : hint === 'on') } : readCapture(text);
    return { ...buildTrace([{ label: file.name, samples: input.samples }]), label: file.name,
      kind: csv ? 'CSV replay' : 'UART capture replay', packetStats: input.packetStats };
  }, '');
}

function save(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

function csvField(value) {
  return typeof value === 'string' ? `"${value.replaceAll('"', '""')}"` : value ?? '';
}

$.export.addEventListener('click', () => {
  const header = 'result,N,F,lms,target_khz,dco_khz,error_ppm,lock_ms,peak_error_clocks,meter_khz,source';
  const results = state.trace.segments.map(({ sample, result }) => {
    const { n, f, lms, target, frequency, ppm, lockMs, peak, meter } = sample;
    return [result, n, f, lmsText(lms), target, frequency.toFixed(6), ppm?.toFixed(2), lockMs?.toFixed(3), peak, meter, state.trace.kind].map(csvField).join(',');
  });
  save(new Blob([[header, ...results].join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }), 'fracn_verification.csv');
});
$['save-plots'].addEventListener('click', () => exportPlots(state.trace, state.trace.samples[state.index]).toBlob(blob => {
  if (blob) save(blob, 'fracn_signal_trace.png');
}, 'image/png'));

preset.prepend(new Option('Imported trace', ''));
preset.options[0].hidden = true;
preset.value = 'live';
preset.addEventListener('change', () => {
  if (preset.value === 'live') followLive();
  else if (preset.value) loadPreset(preset.value);
});
$['back-live'].addEventListener('click', followLive);
$['open-file'].addEventListener('click', () => $['trace-file'].click());
$['trace-file'].addEventListener('change', event => {
  const file = event.target.files[0];
  if (file) openFile(file);
  event.target.value = '';
});
$.play.addEventListener('click', play);
$.restart.addEventListener('click', () => { freeze(); selectSample(0); });
position.addEventListener('input', () => { const index = Number(position.value); freeze(); selectSample(index); });
for (const plot of plots) {
  plot.canvas.addEventListener('click', event => {
    if (!state.trace.samples.length || !plot.view) return;
    const { left, right, duration } = plot.view;
    const time = (event.offsetX - left) / (right - left) * duration;
    freeze();
    selectSample(nearestSample(time));
  });
}
if (document.fullscreenEnabled) {
  $.fullscreen.hidden = false;
  $.fullscreen.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      $['source-error'].textContent = 'The browser could not enter full screen';
      $['source-error'].hidden = false;
    }
  });
  document.addEventListener('fullscreenchange', () => {
    $.fullscreen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
  });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && state.running) pause(); });
const observer = new ResizeObserver(rebuildPlots);
for (const plot of plots) observer.observe(plot.canvas);
showPlayLabel();
showSource();
