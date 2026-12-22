const SYSTEM_HZ = 100_000_000;
const REFERENCE_KHZ = 50;
const MAX_FCW = 2 ** 24 - 1;
const COLUMNS = ['t_ns', 'N', 'F', 'e_c', 'fcw', 'locked', 'g'];

export function withFrequency(sample) {
  const target = ((sample.n || 256) + sample.f / 16) * REFERENCE_KHZ; // N = 0 wraps to 256 in the divider
  const frequency = sample.fcw * SYSTEM_HZ / 2 ** 24 / 1000;
  return { ...sample, target, frequency, ppm: target ? (frequency - target) / target * 1e6 : null };
}

// Lowest score the lock detector can have given in a window whose largest |error| is peak.
export function lowestScore(peak) {
  return 28 - 2 * Math.min(peak, 15) - 2 * Math.min(2 * peak, 15);
}

// The LMS block should learn the output period, counted in 100 MHz clocks.
export function idealGain(target) {
  return SYSTEM_HZ / 1000 / target;
}

function fields(line) {
  return line.split(',').map(field => field.trim().replace(/^"([^"]*)"$/, '$1'));
}

export function readCsv(text, lmsDefault = null) {
  const lines = text.trim().split(/\r?\n/).filter(line => line.trim());
  const header = fields(lines.shift() || '');
  if (new Set(header).size !== header.length || COLUMNS.some(key => !header.includes(key))) {
    throw new Error(`Expected PLL CSV columns ${COLUMNS.join(', ')}`);
  }
  const keys = [...COLUMNS];
  if (header.includes('lms_off')) keys.push('lms_off');
  let previousTime = -1;
  const samples = lines.map((line, index) => {
    const values = fields(line);
    const row = Object.fromEntries(keys.map(key => {
      const value = values[header.indexOf(key)] || '';
      return [key, /^-?\d+$/.test(value) ? Number(value) : NaN];
    }));
    if (values.length !== header.length || Object.values(row).some(value => !Number.isSafeInteger(value)) ||
        row.t_ns <= previousTime || row.N < 0 || row.N > 255 || row.F < 0 || row.F > 15 ||
        row.fcw < 0 || row.fcw > MAX_FCW || row.e_c < -32768 || row.e_c > 32767 ||
        row.g < -524288 || row.g > 524287 || ![0, 1].includes(row.locked) ||
        ('lms_off' in row && ![0, 1].includes(row.lms_off))) {
      throw new Error(`Invalid telemetry on CSV row ${index + 2}`);
    }
    previousTime = row.t_ns;
    const lms = 'lms_off' in row ? !row.lms_off : lmsDefault;
    return withFrequency({
      time: row.t_ns / 1e6, n: row.N, f: row.F, error: row.e_c,
      fcw: row.fcw, locked: Boolean(row.locked), gain: -row.g / 16,
      lms, meter: null, acquisition: null,
    });
  });
  if (!samples.length) throw new Error('The CSV has no telemetry rows');
  return samples;
}

function signed(value, bits) {
  return value >= 2 ** (bits - 1) ? value - 2 ** bits : value;
}

// Decodes 20-byte telemetry packets from a byte stream. push() keeps an unfinished packet
// for the next call, so it serves both saved captures and the live board.
export class PacketDecoder {
  constructor() {
    this.rest = new Uint8Array();
    this.time = 0;
    this.previousSeq = null;
    this.stats = { received: 0, rejected: 0, missing: 0, duplicates: 0 };
  }

  push(chunk) {
    const bytes = new Uint8Array(this.rest.length + chunk.length);
    bytes.set(this.rest);
    bytes.set(chunk, this.rest.length);
    const samples = [];
    let offset = 0;
    while (offset + 20 <= bytes.length) {
      if (bytes[offset] !== 0xa5 || bytes[offset + 1] !== 0x5a) {
        offset++;
        continue;
      }
      const packet = bytes.subarray(offset, offset + 20);
      const checksum = packet.subarray(2, 19).reduce((value, byte) => value ^ byte, 0);
      if (checksum !== packet[19]) {
        this.stats.rejected++;
        offset++;
        continue;
      }
      offset += 20;
      const sample = this.sample(packet);
      if (sample) samples.push(sample);
    }
    this.rest = bytes.slice(offset);
    return samples;
  }

  sample(packet) {
    const seq = packet[18];
    const elapsed = this.previousSeq === null ? 1 : (seq - this.previousSeq + 256) % 256;
    this.previousSeq = seq;
    if (elapsed === 0) {
      this.stats.duplicates++;
      return null;
    }
    this.time += elapsed;
    this.stats.missing += elapsed - 1;
    this.stats.received++;
    const word = start => (packet[start] << 8) | packet[start + 1];
    const triple = start => (packet[start] << 16) | word(start + 1);
    const lockCount = word(16);
    return withFrequency({
      time: this.time, n: packet[14], f: packet[15] & 15, error: signed(word(2), 16), peak: word(4),
      fcw: triple(6), locked: Boolean(packet[15] & 128), gain: -signed(triple(9), 24) / 16,
      lms: !(packet[15] & 64), meter: word(12), acquisition: lockCount === 65535 ? null : lockCount * 0.02,
      gap: elapsed > 1, seq,
    });
  }
}

export function readCapture(text) {
  const tokens = text.trim().split(/\s+/);
  if (tokens.some(token => !/^(?:0x)?[a-f\d]{2}$/i.test(token))) {
    throw new Error('Expected two-digit hexadecimal bytes separated by spaces or line breaks');
  }
  const decoder = new PacketDecoder();
  const samples = decoder.push(Uint8Array.from(tokens, token => parseInt(token, 16)));
  if (!samples.length) throw new Error(`No valid UART packets found (${decoder.stats.rejected} checksum errors)`);
  return { samples, packetStats: decoder.stats };
}

export function buildTrace(sources) {
  const samples = [];
  const segments = [];
  for (const [sourceIndex, source] of sources.entries()) {
    const offset = samples.at(-1)?.time ?? 0;
    let segment;
    let previous;
    let lockedSince = null;
    let peakHead = 0;
    let peakQueue = [];
    for (const row of source.samples) {
      const time = offset + row.time;
      const newSegment = !segment || row.n !== previous.n || row.f !== previous.f || row.lms !== previous.lms;
      if (newSegment) {
        segment = { start: samples.length, from: offset + (previous?.time ?? 0), source: source.label, sourceIndex };
        segments.push(segment);
        lockedSince = null;
        peakHead = 0;
        peakQueue = [];
      }
      const index = samples.length;
      const sample = { ...row, time, segment: segments.length - 1, breakLine: row.gap || (!previous && sourceIndex > 0) };
      samples.push(sample);
      if (row.meter === null && segment.acquisition == null) {
        if (!row.locked) segment.sawUnlock = true;
        else if (segment.sawUnlock) segment.acquisition = time - segment.from;
        else if (time - segment.from >= 0.32 && Math.abs(row.ppm ?? Infinity) <= 1000) segment.acquisition = 0;
      }
      sample.lockMs = row.meter === null ? segment.acquisition ?? null : row.acquisition;
      if (row.peak === undefined) {
        while (peakHead < peakQueue.length && peakQueue[peakHead].time < time - 1) peakHead++;
        const value = Math.abs(sample.error);
        while (peakHead < peakQueue.length && peakQueue.at(-1).value <= value) peakQueue.pop();
        peakQueue.push({ time, value });
        sample.peak = peakQueue[peakHead].value;
      }
      const inTolerance = row.ppm !== null && Math.abs(row.ppm) <= 1000 &&
        (row.meter === null || Math.abs(row.meter - row.target) <= 1.5);
      if (!row.locked || row.gap) lockedSince = null;
      if (row.locked) {
        // Each valid UART packet summarizes the preceding millisecond.
        lockedSince ??= time - (row.meter === null ? 0 : 1);
        if (time - lockedSince >= 5 && inTolerance && segment.passingIndex === undefined) segment.passingIndex = index;
      }
      segment.end = index;
      previous = row;
    }
  }
  for (const segment of segments) {
    segment.sample = samples[segment.passingIndex ?? segment.end];
    segment.result = segment.passingIndex !== undefined ? 'Pass' :
      samples[segment.end].time - segment.from >= 6 ? 'Fail' : 'Incomplete';
  }
  return { samples, segments, duration: samples.at(-1)?.time ?? 0 };
}
