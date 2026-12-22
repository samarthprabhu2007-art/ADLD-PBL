// twin.js -- drawing of the EDGE Artix 7 board, switches at the top as in the demo.
// Positions come from a photo of the real board, straightened to 1300 x 1000 units.
const SW_PINS = 'L5 L4 M4 M2 M1 N3 N2 N1 P1 P4 T8 R8 N6 T7 P8 M6'.split(' ');
const LED_PINS = 'J3 H3 J1 K1 L3 L2 K3 K2 K5 P6 R7 R6 T5 R5 T10 T9'.split(' ');
const PITCH = 67.6;
const x = index => 145 + index * PITCH;

const rect = (left, top, width, height, fill, extra = '') =>
  `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${fill}" ${extra}/>`;
const silk = (at, y, text, size = 15, fill = '#dfe8f5') =>
  `<text x="${at}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="middle">${text}</text>`;
const tag = (at, y, text) => {
  const width = text.length * 9.4 + 12;
  return rect(at - width / 2, y - 15, width, 20, '#e6ecf5', 'rx="2"') +
    `<text x="${at}" y="${y}" font-size="14" font-weight="700" fill="#123a78" text-anchor="middle">${text}</text>`;
};
const chip = (left, top, width, height, lines, size = 15) => {
  let pins = '';
  for (let at = left + 8; at < left + width - 6; at += 11) pins += rect(at, top - 7, 5, height + 14, '#c3c9ce');
  return pins + rect(left, top, width, height, '#23272d', 'rx="3"') + lines.map((line, i) =>
    silk(left + width / 2, top + height / 2 + (i - (lines.length - 1) / 2) * (size + 4) + size / 3, line, size, '#aab2bb')).join('');
};
const header = (left, top, columns, rows, pitch = 27) => {
  let holes = '';
  for (let c = 0; c < columns; c++) for (let r = 0; r < rows; r++) {
    holes += rect(left + 7 + c * pitch, top + 7 + r * pitch, 12, 12, '#050607');
  }
  return rect(left, top, columns * pitch, rows * pitch, '#1a1c20', 'rx="2"') + holes;
};
const button = (cx, cy, id = '') => `<g ${id && `id="${id}"`}>${rect(cx - 29, cy - 27, 58, 54, '#b9bdbb', 'rx="4"')}
  ${rect(cx - 23, cy - 21, 46, 42, '#1f2226', 'rx="3"')}<circle class="cap" cx="${cx}" cy="${cy}" r="17" fill="#2a50d8" stroke="#16308f" stroke-width="2"/></g>`;
const screw = (cx, cy) => `<circle cx="${cx}" cy="${cy}" r="22" fill="#cdd1cf" stroke="#8c9290" stroke-width="2"/>
  <path d="M${cx - 10} ${cy - 10}l20 20m0-20l-20 20" stroke="#7d8381" stroke-width="5"/>`;
const smallLed = (id, cx, cy) => `<g id="${id}" class="led"><circle class="halo" cx="${cx}" cy="${cy}" r="30"/>${rect(cx - 13, cy - 9, 26, 18, '#d8d3bd', 'class="lens" rx="2"')}</g>`;
const antenna = (left, top, width, fill) => {
  const step = (width - 28) / 5;
  return rect(left, top, width, 105, fill, 'rx="3"') +
    `<path d="M${left + 14} ${top + 12}v80h${step}v-52h${step}v52h${step}v-52h${step}v52h${step}v-80" fill="none" stroke="#d9c27a" stroke-width="6"/>`;
};
const inductor = (cx, cy) => rect(cx - 42, cy - 40, 84, 80, '#8f9598', 'rx="8"') +
  `<g transform="rotate(180 ${cx} ${cy})">${silk(cx, cy + 7, '2R2', 20, '#3f464a')}</g>`;
const note = (at, y, text) => silk(at, y, text, 21, '#202923');

function bracket(from, to, text) {
  const left = x(from - 1) - 24;
  const right = x(to - 1) + 24;
  return `<path d="M${left} -56v-12H${right}v12" fill="none" stroke="#56665c" stroke-width="2.5"/>${note((left + right) / 2, -78, text)}`;
}

function switches() {
  return SW_PINS.map((pin, i) => `<g class="switch" data-switch="${i + 1}" role="switch" tabindex="0" aria-checked="false" aria-label="Switch ${i + 1}">
    <title>Switch ${i + 1} · sw[${i}] · FPGA pin ${pin}</title>
    ${rect(x(i) - 26, 38, 52, 116, '#c8b987', 'rx="3"')}${rect(x(i) - 26, 38, 52, 116, 'url(#metal)', 'rx="3"')}
    ${rect(x(i) - 15, 50, 30, 66, '#101114')}
    <g class="lever">${rect(x(i) - 14, 8, 28, 58, '#26282d', 'rx="3"')}<path d="M${x(i) - 14} 18h28m-28 9h28m-28 9h28" stroke="#4d525a" stroke-width="2.5"/></g>
    <text x="${x(i)}" y="145" font-size="24" font-weight="700" fill="#241f10" text-anchor="middle">${i + 1}</text>
    ${rect(x(i) - 32, 0, 64, 160, 'none', 'class="ring" rx="8"')}
    <path class="arrow down" d="M${x(i) - 13} 82h26l-13 22z"/><path class="arrow up" d="M${x(i) - 13} 100h26l-13 -22z"/></g>`).join('');
}

function leds() {
  return LED_PINS.map((pin, i) => `<g class="led" data-led="${i + 1}"><title>LED ${i + 1} · led[${i}] · FPGA pin ${pin}</title>
    <circle class="halo" cx="${x(i)}" cy="192" r="34"/>${rect(x(i) - 10, 177, 20, 30, '#d8d3bd', 'class="lens" rx="2"')}
    ${silk(x(i), 232, i + 1, 20)}</g>`).join('');
}

function digits() {
  const segments = 'M8 6h34M8 50h34M8 94h34M5 10v36M45 10v36M5 54v36M45 54v36';
  return [0, 1, 2, 3].map(i => `<path d="${segments}" transform="translate(${908 + i * 76} 288)" stroke="#5a5f66" stroke-width="7" stroke-linecap="round"/>`).join('');
}

const TWIN_SVG = `<svg viewBox="-66 -106 1392 1166" role="group" aria-label="Drawing of the EDGE Artix 7 board with 16 switches and 16 LEDs">
  <defs><linearGradient id="metal" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".45"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient>
  <radialGradient id="glow"><stop stop-color="#ff5136" stop-opacity=".95"/><stop offset=".45" stop-color="#ff2a1a" stop-opacity=".45"/><stop offset="1" stop-color="#ff2a1a" stop-opacity="0"/></radialGradient></defs>
  ${antenna(50, 950, 165, '#15171b')}${antenna(262, 950, 145, '#1c56a0')}
  ${header(106, -44, 8, 1, 28)}${header(565, -44, 15, 1, 29)}
  ${rect(0, 0, 1300, 1000, '#164a94', 'rx="6"')}${rect(5, 5, 1290, 990, 'none', 'rx="4" stroke="#2f66b4" stroke-width="2"')}
  ${header(-6, 165, 2, 11)}${button(50, 100)}${tag(50, 60, 'RESET')}${screw(1243, 37)}${screw(222, 778)}${screw(1050, 850)}
  ${leds()}${switches()}
  ${button(256, 280)}${button(134, 367)}${button(357, 367)}${button(252, 465)}${button(256, 367, 'middle-button')}
  <circle id="middle-ring" cx="256" cy="367" r="44"/>${tag(252, 516, 'BUTTONS')}
  ${smallLed('done-led', 377, 425)}${silk(377, 456, 'DONE LED', 14)}
  ${rect(499, 290, 185, 183, '#2b2e34', 'rx="4"')}${rect(507, 298, 169, 167, '#33373e', 'rx="3"')}
  ${silk(591, 376, 'ARTIX 7', 24, '#c2c8cf')}${silk(591, 404, 'XC7A50T', 18, '#a8b0b9')}
  ${chip(796, 325, 64, 66, ['U14'])}${tag(828, 422, 'FLASH')}
  ${rect(885, 268, 327, 142, '#e3e5e4', 'rx="3"')}${rect(892, 275, 313, 126, '#17191d')}${digits()}${tag(1048, 436, '7 SEGMENT DISP')}
  ${header(1240, 290, 2, 6, 25)}${tag(1250, 466, 'ADC DAC')}
  <circle cx="1248" cy="110" r="26" fill="#17181b"/><circle cx="1248" cy="178" r="25" fill="#c9b7a5"/><path d="M1234 190v-22h9v18h9v-18h9v22" fill="none" stroke="#8a4a3a" stroke-width="3"/>${tag(1248, 226, 'LDR')}
  ${rect(394, 556, 78, 58, '#cfd2cf', 'rx="8"')}${silk(433, 591, '50.000', 16, '#3b4146')}${tag(433, 543, 'CLOCK')}
  ${chip(484, 530, 226, 112, ['winbond', 'W9825G6KH-6'], 19)}${tag(594, 510, 'SDRAM')}
  <g transform="rotate(180 850 592)"><text x="870" y="612" font-size="56" font-weight="800" fill="#eef3fb" text-anchor="middle" textLength="150">EDGE</text><path d="M744 574h38M750 592h32M756 610h26" stroke="#eef3fb" stroke-width="10"/></g>
  <g transform="rotate(180 795 505)">${silk(795, 484, 'ARTIX 7', 21)}${silk(795, 510, 'FPGA Development', 21)}${silk(795, 536, 'Board', 21)}</g>
  ${rect(-60, 512, 150, 100, '#17191c', 'rx="4"')}${rect(-66, 540, 26, 44, '#b9bec0', 'rx="4"')}${tag(66, 505, 'AUDIO OUT')}
  ${rect(2, 645, 142, 134, '#c2bda3', 'rx="4"')}${tag(74, 800, 'MICRO SD')}
  <circle cx="274" cy="690" r="68" fill="#1b1d20"/><circle cx="274" cy="690" r="42" fill="#24272b"/><circle cx="274" cy="690" r="10" fill="#4a4231"/>${tag(274, 612, 'BUZZER')}${header(356, 640, 1, 3)}
  ${inductor(462, 708)}${inductor(632, 704)}${inductor(801, 700)}
  ${rect(976, 588, 50, 118, '#c6c9c8', 'rx="25"')}${chip(1096, 612, 128, 128, ['FTDI', 'FT2232HL'])}${chip(1000, 744, 62, 54, [''])}
  ${rect(40, 820, 172, 134, '#c9c39f', 'rx="4"')}${silk(126, 896, 'WiFi', 30, '#5d583c')}
  ${rect(262, 806, 145, 146, '#1f5fae', 'rx="3"')}${rect(298, 850, 72, 72, '#23272d', 'rx="3"')}${tag(334, 836, 'BLE')}
  ${rect(480, 850, 292, 150, '#121316', 'rx="4"')}${rect(520, 1000, 212, 46, '#b9b39a', 'rx="8"')}${rect(484, 1000, 28, 24, '#c9b266')}${rect(740, 1000, 28, 24, '#c9b266')}${tag(626, 838, 'VGA')}
  ${rect(828, 878, 132, 126, '#b8b3a2', 'rx="4"')}${tag(894, 866, 'HDMI')}
  ${rect(1066, 905, 110, 135, '#d2cba9', 'rx="4"')}${rect(1080, 1040, 82, 20, '#2b2e33')}${tag(1120, 893, 'USB PROG UART')}
  ${rect(1196, 850, 98, 150, '#141518', 'rx="5"')}${rect(1180, 775, 114, 52, '#cfc7a8', 'rx="3"')}${rect(1206, 786, 46, 30, '#17181b')}
  ${smallLed('power-led', 1140, 801)}${silk(1128, 772, 'POWER ON', 14)}
  ${bracket(1, 8, 'N: whole number')}${bracket(9, 12, 'F: sixteenths')}${bracket(13, 14, 'unused')}
  ${note(x(14), -78, 'LMS')}${note(x(14), -54, 'off')}${note(x(15), -78, 'ext')}${note(x(15), -54, 'ref')}
</svg>`;

export class Twin {
  constructor(root, onSwitch, onReset) {
    root.innerHTML = TWIN_SVG;
    this.root = root;
    this.switches = [...root.querySelectorAll('.switch')];
    this.leds = [...root.querySelectorAll('[data-led]')];
    this.reset = root.querySelector('#middle-button');
    const activate = (node, action) => {
      node.addEventListener('click', action);
      node.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        action();
      });
    };
    for (const node of this.switches) activate(node, () => onSwitch(Number(node.dataset.switch)));
    this.reset.setAttribute('role', 'button');
    this.reset.setAttribute('tabindex', '0');
    this.reset.setAttribute('aria-label', 'Middle button, start again');
    activate(this.reset, onReset);
  }

  // on: Set of switches that are down. target: Set wanted by the selected demo step.
  draw({ on, target, lit, powered, configured, interactive, pressed, hintReset }) {
    this.root.classList.toggle('interactive', interactive);
    for (const [i, node] of this.switches.entries()) {
      const down = on.has(i + 1);
      node.classList.toggle('on', down);
      node.classList.toggle('move-down', !down && target.has(i + 1));
      node.classList.toggle('move-up', down && !target.has(i + 1));
      node.setAttribute('aria-checked', down);
      node.setAttribute('aria-disabled', !interactive);
    }
    for (const [i, node] of this.leds.entries()) node.classList.toggle('lit', lit.has(i + 1));
    this.root.querySelector('#power-led').classList.toggle('lit', powered);
    this.root.querySelector('#done-led').classList.toggle('lit', configured);
    this.reset.classList.toggle('pressed', pressed);
    this.root.querySelector('#middle-ring').classList.toggle('show', hintReset);
  }
}
