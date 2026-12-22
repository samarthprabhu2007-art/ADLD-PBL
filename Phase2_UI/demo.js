// demo.js -- the Board demo page: live board or practice simulation, shown on the twin.
import { Chip } from './chip.js';
import { followLive, updateFeed } from './dashboard.js';
import { idealGain, lowestScore, PacketDecoder, withFrequency } from './telemetry.js';
import { Twin } from './twin.js';

const $ = Object.fromEntries([...document.querySelectorAll('#demo [id]')].map(node => [node.id, node]));
const WINDOW = 1000;   // ms of live samples that must agree before a step passes
const HISTORY = 10_000;  // ms of board data kept for the signals page
const PHOTO = 'Seen on the board, 22 Dec';
const STEPS = [
  { id: '400', switches: [4], title: '400 kHz',
    say: 'We ask for 8 times the 50 kHz reference. The loop speeds up until both beats line up, then LED 1 turns on.' },
  { id: '500', switches: [2, 4], title: '500 kHz',
    say: 'Same circuit, new number: 10 times 50 is 500 kHz. We only moved a switch.' },
  { id: '425', switches: [4, 12], title: '425 kHz', photo: PHOTO,
    say: 'Now 8 and a half times. The divider alternates between 8 and 9, so the average is 8.5. That is the fractional part.' },
  { id: '615', switches: [3, 4, 9, 11], title: '615.625 kHz',
    say: 'A harder fraction: 12 and 5 sixteenths. The LEDs only show whole kHz, so they move between 615 and 616.' },
  { id: 'lms', switches: [4, 12, 15], title: 'Learning off', unlocked: true,
    say: 'Same 425 kHz request, but the learning block is off. The wobble stays, so the lock detector refuses to lock and LED 1 goes dark.' },
  { id: 'max', switches: [], title: '12,800 kHz', photo: PHOTO,
    say: 'All switches off reads as N = 0, which the 8-bit divider treats as 256. That gives 12,800 kHz. A reading of 12,799 is also right, and it lights many more LEDs.' },
];

const state = {
  mode: 'practice', chosen: false, link: { status: 'absent', port: null }, step: STEPS[0],
  live: [], history: [], decoder: new PacketDecoder(), lastData: 0, resetAt: 0, streaming: false,
  practice: { on: new Set(), samples: [], history: [], time: 0, pressed: 0 },
};
const evidence = JSON.parse(localStorage.getItem('adldsee-evidence') || '{}');

function decode(on) {
  let n = 0;
  let f = 0;
  for (let i = 0; i < 8; i++) if (on.has(i + 1)) n |= 1 << i;
  for (let i = 0; i < 4; i++) if (on.has(i + 9)) f |= 1 << i;
  return { n, f, lms: !on.has(15), external: on.has(16) };
}

function encode({ n, f, lms }) {
  const on = new Set();
  for (let i = 0; i < 8; i++) if (n >> i & 1) on.add(i + 1);
  for (let i = 0; i < 4; i++) if (f >> i & 1) on.add(i + 9);
  if (!lms) on.add(15);
  return on;
}

const targetKhz = ({ n, f }) => ((n || 256) + f / 16) * 50;
const khz = value => value.toLocaleString('en-US', { maximumFractionDigits: 3 });
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const same = (a, b) => a.n === b.n && a.f === b.f && a.lms === b.lms;
const sorted = values => [...values].sort((a, b) => a - b);
const list = values => values.length < 2 ? values.join('') : `${values.slice(0, -1).join(', ')} and ${values.at(-1)}`;
const switchList = values => `${values.length > 1 ? 'switches' : 'switch'} ${list(values)}`;

// LED 1 is lock. LEDs 2 to 16 are the frequency in kHz, LED 2 worth 1.
function litLeds(meter, locked) {
  const lit = new Set(locked ? [1] : []);
  for (let i = 0; i < 15; i++) if (meter >> i & 1) lit.add(i + 2);
  return lit;
}

const chip = new Chip(decode(state.practice.on));
function runPractice() {
  const { practice } = state;
  practice.samples = chip.run(4_000_000).map(withFrequency);
  // Keep the last six changes for the signals page, on one continuous time line.
  practice.history = [...practice.history, ...practice.samples.map(row => ({ ...row, time: ++practice.time }))].slice(-240);
}

function feedSignals() {
  const real = state.mode === 'live';
  updateFeed({
    real, receiving: real ? performance.now() - state.lastData < 600 : true,
    samples: real ? state.history : state.practice.history,
    label: real ? `Live from your board on ${state.link.port}` : 'Practice simulation',
    kind: real ? 'Live board' : 'Practice simulation',
  });
}

function current() {
  const live = state.mode === 'live';
  const all = live ? state.live : state.practice.samples;
  const last = all.at(-1);
  let from = all.length;
  while (from > 0 && same(all[from - 1], last) && (!live || last.time - all[from - 1].time < WINDOW)) from--;
  const recent = all.slice(live ? from : Math.max(from, all.length - 8));
  const receiving = !live || (all.length > 0 && performance.now() - state.lastData < 600);
  return { live, last, recent, receiving, on: live ? (last ? encode(last) : new Set()) : state.practice.on };
}

function verdict(view) {
  const want = decode(new Set(state.step.switches));
  if (!view.receiving) {
    const help = {
      stopped: 'The dashboard program has stopped. Double-click Start_dashboard.bat again.',
      absent: 'Board not found. Plug in its USB cable and switch it on.',
      busy: `${state.link.port} is being used by another program. Close any serial monitor and wait a second.`,
    }[state.link.status] || 'The board is connected but sends nothing. Let go of the middle button and check the DONE light. If DONE is off, load ADLDSEE.bit in Vivado again.';
    return { kind: 'wait', text: help };
  }
  if (!same(view.last, want)) {
    const low = !view.last.locked && (view.last.n === 1 || view.last.n === 2);
    return { kind: 'wait', text: `Move the marked switches first.${low ? ` N = ${view.last.n} is too low for this design to lock, so LED 1 is off. It needs N = 3 or more.` : ''}` };
  }
  if (!view.live && view.on.has(16)) return { kind: 'bad', text: 'Switch 16 selects an outside reference that is not connected. Turn it off.' };
  if (view.live && view.recent.at(-1).time - view.recent[0].time < WINDOW - 5) return { kind: 'wait', text: 'Measuring for one second…' };
  const target = targetKhz(want);
  const meter = mean(view.recent.map(row => row.meter));
  const close = Math.abs(meter - target) <= Math.max(1.5, target / 1000);
  const where = view.live ? 'on the real board' : 'in the simulation';
  if (state.step.unlocked) {
    return close && view.recent.every(row => !row.locked)
      ? { kind: 'good', pass: true, text: `As expected ${where}: right average speed, but no lock without learning.` }
      : { kind: 'bad', text: 'Expected the right average speed with no lock. Press the middle button and wait a second.' };
  }
  if (close && view.recent.every(row => row.locked)) return { kind: 'good', pass: true, text: `Match ${where}. Locked at the frequency we asked for.` };
  if (view.live) return { kind: 'bad', text: 'Not locked yet. Press the middle button once and wait a second. Switch 16 must be off.' };
  return { kind: 'bad', text: 'Not locked. Press the middle button on the drawing. If it stays like this, the setting does not settle.' };
}

function badge(step) {
  if (evidence[step.id]) return ['real', `Passed on the board, ${evidence[step.id]}`];
  return step.photo ? ['real', step.photo] : ['', 'Simulation only so far'];
}

function drawSteps() {
  $.steps.replaceChildren(...STEPS.map((step, index) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.setAttribute('aria-pressed', step === state.step);
    const [kind, text] = badge(step);
    node.append(Object.assign(document.createElement('span'), { className: 'step-title', textContent: `${index + 1}. ${step.title}` }),
      Object.assign(document.createElement('span'), { className: `step-badge ${kind}`, textContent: text }));
    node.addEventListener('click', () => {
      state.step = step;
      for (const other of $.steps.children) other.setAttribute('aria-pressed', other === node);
      draw();
    });
    return node;
  }));
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function drawInstructions(view, wanted) {
  const down = sorted(wanted).filter(number => !view.on.has(number));
  const up = sorted(view.on).filter(number => !wanted.has(number));
  const lines = [];
  if (down.length) lines.push(`Turn on ${switchList(down)}: slide down, towards the LEDs.`);
  if (up.length) lines.push(`Turn off ${switchList(up)}: slide up, away from the LEDs.`);
  if (!lines.length) lines.push(wanted.size ? `Switches are set: only ${list(sorted(wanted))} on.` : 'Switches are set: all 16 off.');
  lines.push(view.live ? 'Press the middle button of the five.' : 'Press the middle button on the drawing.', 'Read the LEDs.');
  if ($.todo.dataset.lines !== lines.join()) {
    $.todo.dataset.lines = lines.join();
    $.todo.replaceChildren(...lines.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  }
  return down.length + up.length > 0;
}

function drawLedSum(view, expected) {
  const { last, receiving } = view;
  const lit = receiving ? litLeds(last.meter, last.locked) : new Set();
  for (const [i, node] of [...$['led-row'].children].entries()) {
    node.classList.toggle('lit', lit.has(i + 1));
    node.classList.toggle('expected', expected.has(i + 1));
  }
  const weights = sorted(lit).filter(led => led > 1).map(led => khz(2 ** (led - 2)));
  setText($['led-sum'], !receiving ? 'Waiting for the board.' :
    `${weights.length ? `${weights.join(' + ')} = ${khz(last.meter)} kHz` : '0 kHz'}. LED 1 is ${last.locked ? 'on: locked' : 'off: not locked'}.`);
  return lit;
}

function drawInside(view) {
  if (!view.receiving) return;
  const { last } = view;
  const whole = last.n || 256;
  setText($['in-ask'], last.f ? `${whole} + ${last.f}/16 = ${whole + last.f / 16}` : `${whole}`);
  setText($['in-error'], `${last.error} ${Math.abs(last.error) === 1 ? 'tick' : 'ticks'}`);
  setText($['in-lms'], !last.lms ? 'Off (switch 15)' : last.f ? `${last.gain.toFixed(0)} ticks learnt` : 'Not needed');
  setText($['in-lms-note'], !last.f ? 'Whole numbers have no wobble. Try 425 kHz to see it learn.' : last.lms
    ? `A fraction causes a regular wobble. This block learns its size and removes it. The ideal value here is ${idealGain(targetKhz(last)).toFixed(0)}.`
    : 'Without it, the wobble from the fraction stays in the error.');
  setText($['in-dco'], `${khz(Number(last.frequency.toFixed(1)))} kHz`);
  setText($['in-word'], last.fcw.toLocaleString('en-US'));
  // The packet has the largest error of each ms, which bounds the lowest score in that time.
  const peak = Math.max(...view.recent.slice(-20).map(row => row.peak));
  const score = lowestScore(peak);
  setText($['in-lock'], last.locked ? 'Locked' : 'Not locked');
  setText($['in-score'], score > 0 ? `at least ${score}` : `possibly as low as ${score}`);
  setText($['in-time'], last.locked && last.acquisition ? `It locked ${last.acquisition.toFixed(2)} ms after the last change.` : '');
}

function draw() {
  const view = current();
  const wanted = new Set(state.step.switches);
  const target = targetKhz(decode(wanted));
  const moves = drawInstructions(view, wanted);
  const lit = drawLedSum(view, litLeds(Math.round(target), !state.step.unlocked));
  const result = verdict(view);
  const now = performance.now();
  twin.draw({
    on: view.on, target: view.receiving ? wanted : view.on, lit, interactive: !view.live,
    powered: view.receiving || state.link.status === 'silent', configured: view.receiving,
    pressed: view.live ? view.receiving && now - state.resetAt < 400 : now < state.practice.pressed,
    hintReset: view.receiving && !moves && result.kind === 'bad',
  });
  const span = view.recent.length ? view.recent.at(-1).time - view.recent[0].time + 1 : 0;
  setText($.want, khz(target));
  setText($['want-lock'], state.step.unlocked ? 'LED 1 should stay off' : 'LED 1 should be on');
  setText($.got, view.receiving ? khz(view.last.meter) : '—');
  setText($['got-label'], view.live ? 'Real board measures' : 'Simulation measures');
  setText($['got-average'], !view.live ? 'Not a board measurement' : !view.receiving ? ''
    : `Average ${khz(Number(mean(view.recent.map(row => row.meter)).toFixed(1)))} over ${(span / 1000).toFixed(1)} s`);
  setText($.verdict, result.text);
  $.verdict.className = `verdict ${result.kind}`;
  setText($.say, state.step.say);
  setText($['switch-note'], view.live ? 'Move the real switches. This picture follows your board. Amber marks what to change. The board does not report switches 13, 14 and 16, so check those by eye.'
    : 'Click a switch to move it. Amber marks what to change.');
  $['set-switches'].hidden = view.live;
  $['mode-live'].setAttribute('aria-pressed', view.live);
  $['mode-practice'].setAttribute('aria-pressed', !view.live);
  $['source-line'].className = `source-line ${view.live ? view.receiving ? 'live' : 'lost' : ''}`;
  setText($['source-line'], !view.live ? 'Simulation of the same design, clock by clock'
    : view.receiving ? `Live from your board on ${state.link.port}` : 'No data from the board right now');
  drawInside(view);
  if (view.live && result.pass && STEPS.includes(state.step) && !evidence[state.step.id]) {
    evidence[state.step.id] = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    localStorage.setItem('adldsee-evidence', JSON.stringify(evidence));
    drawSteps();
  }
}

function setMode(mode) {
  state.mode = mode;
  if (mode === 'practice' && !state.practice.samples.length) runPractice();
  draw();
  feedSignals();
}

function changePractice(on) {
  state.practice.on = on;
  chip.set(decode(on));
  runPractice();
  draw();
  feedSignals();
}

function resetPractice() {
  state.practice.pressed = performance.now() + 250;
  chip.reset();
  runPractice();
  draw();
  feedSignals();
  setTimeout(draw, 280);
}

const twin = new Twin($.twin, number => {
  if (state.mode === 'live') return;
  const on = new Set(state.practice.on);
  if (!on.delete(number)) on.add(number);
  changePractice(on);
}, () => { if (state.mode === 'practice') resetPractice(); });

$['led-row'].append(...Array.from({ length: 16 }, (_, i) => {
  const node = document.createElement('li');
  node.innerHTML = `<b>${i + 1}</b><i></i><span>${i ? khz(2 ** (i - 1)) : 'Lock'}</span>`;
  return node;
}));

$['mode-live'].addEventListener('click', () => { state.chosen = true; setMode('live'); });
$['mode-practice'].addEventListener('click', () => { state.chosen = true; setMode('practice'); });
$['set-switches'].addEventListener('click', () => {
  state.practice.on = new Set(state.step.switches);
  chip.set(decode(state.practice.on));
  resetPractice();
});
$['open-live'].addEventListener('click', () => {
  location.hash = 'signals';
  followLive();
});
$['custom-form'].addEventListener('submit', event => {
  event.preventDefault();
  const asked = Number($.custom.value);
  const sixteenths = Math.round(asked / 3.125);
  const setting = { n: sixteenths >> 4, f: sixteenths & 15, lms: true };
  const target = targetKhz(setting);
  const settled = new Chip(setting).run(3_500_000).slice(-8).map(withFrequency);
  const locks = settled.every(row => row.locked && Math.abs(row.meter - target) <= 1.6);
  state.step = { title: `${khz(target)} kHz`, switches: [...encode(setting)],
    say: `${khz(target)} divided by 50 is ${setting.n}${setting.f ? ` and ${setting.f} sixteenths` : ''}. The switches spell that in binary.` };
  $['custom-note'].textContent = `${target === asked ? 'Exact setting' : 'Nearest setting'}: ${khz(target)} kHz. ${locks ? 'It locks in the simulation.' : 'It does not hold lock in the simulation, so avoid it in the demo.'}`;
  drawSteps();
  draw();
});

function showTab() {
  const pages = ['demo', 'signals', 'vivado'];
  const page = pages.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'demo';
  for (const id of pages) {
    document.getElementById(id).hidden = id !== page;
    const link = document.querySelector(`.tabs a[href="#${id}"]`);
    if (id === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  feedSignals();
}
addEventListener('hashchange', showTab);

const stream = new EventSource('/live');
stream.addEventListener('status', event => {
  state.link = JSON.parse(event.data);
  if (state.mode === 'live') draw();
});
stream.addEventListener('data', event => {
  const rows = state.decoder.push(Uint8Array.from(atob(event.data), char => char.charCodeAt(0)));
  if (!rows.length) return;
  for (const row of rows) {
    // The packet counter restarts at 0 when the middle button is released.
    if (row.gap && row.seq === 0) {
      state.resetAt = performance.now();
      state.live = [];
    }
    state.live.push(row);
    state.history.push(row);
  }
  if (state.live.length > 2 * WINDOW) state.live.splice(0, state.live.length - 2 * WINDOW);
  if (state.history.length > HISTORY) state.history.splice(0, state.history.length - HISTORY);
  state.lastData = performance.now();
  if (!state.streaming) {
    state.streaming = true;
    if (!state.chosen) {
      state.mode = 'live';
      // Open on the step the real switches are already set to.
      state.step = STEPS.find(step => same(decode(new Set(step.switches)), rows.at(-1))) ?? state.step;
      drawSteps();
    }
  }
  if (state.mode === 'live') draw();
});
stream.addEventListener('error', () => { state.link = { status: 'stopped', port: null }; });
setInterval(() => {
  if (state.mode !== 'live') return;
  draw();
  feedSignals();
}, 200);

const mlRows = document.getElementById('ml-rows');
fetch('/ml_results.json').then(response => response.json()).then(results => {
  const names = ['Learnt weights', 'Weights on the board', 'Guessed weights', 'Simple counter, no learning'];
  for (const [i, row] of results.test[0].entries()) {
    const line = mlRows.insertRow();
    for (const value of [names[i] ?? row.name, `${(row.accuracy * 100).toFixed(1)}%`, row.false_lock, row.missed_lock]) line.insertCell().textContent = value;
  }
}).catch(() => { mlRows.insertRow().insertCell().textContent = 'Cannot load Phase2_ML/ml_results.json'; });

drawSteps();
setMode('practice');
showTab();
