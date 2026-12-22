// chip.js -- the ADLDSEE design in JavaScript, one loop pass per 100 MHz clock.
// Port of simulate_chip() in Phase2_ML/fracn_ml.py plus the frequency meter and telemetry
// block from Phase2_Vivado/src. Practice mode uses it when no board is connected.
const GATE = 100_000;
const HALF_REF = 999;
const s16 = value => (value << 16) >> 16;
const s20 = value => (value << 12) >> 12;
const sat = value => Math.min(Math.abs(value), 15);

export class Chip {
  constructor(settings, fcw0 = 67109) {
    this.set(settings);
    this.fcw0 = fcw0;
    this.reset();
  }

  // n 0..255, f 0..15, lms true/false, external true when switch 16 selects the J11 reference
  set({ n, f, lms = true, external = false }) {
    Object.assign(this, { n, f, lms, external });
  }

  reset() {
    Object.assign(this, {
      rc: 0, rref: 0, s0: 0, s1: 0, d: 0, acc: 0, msbD: 0, cnt: (this.n - 1) & 255,
      facc: 0, faccPrev: 0, fb: 0, up: 0, dn: 0, perr: 0, e: 0, ev: 0, g: 0, ec: 0, ecv: 0,
      ePrev: 0, good: 0, bad: 0, locked: 0, integ: 0, fcw: this.fcw0,
      gate: 0, count: 0, khz: 0, tick: 0, emax: 0, nD: this.n, fD: this.f,
      cmp: 0, lockCmp: 65535, waiting: 1, seenUnlock: 0, ms: 0,
    });
  }

  // Runs the chip and returns one telemetry sample per millisecond, like the UART packets.
  run(clocks) {
    const { n, f, lms, external, fcw0 } = this;
    let { rc, rref, s0, s1, d, acc, msbD, cnt, facc, faccPrev, fb, up, dn, perr, e, ev, g, ec, ecv,
      ePrev, good, bad, locked, integ, fcw, gate, count, khz, tick, emax, nD, fD, cmp, lockCmp,
      waiting, seenUnlock, ms } = this;
    const samples = [];
    for (let clock = 0; clock < clocks; clock++) {
      const refP = s1 & (1 - d);
      const msb = acc >>> 23;
      const rise = msb & (1 - msbD);
      const residue = faccPrev;
      const fcwNow = fcw;
      const lockedNow = locked;

      if (tick) {
        ms++;
        samples.push({ time: ms, n, f, error: ec, peak: emax, fcw, locked: Boolean(locked), gain: -g / 16,
          lms, meter: khz, acquisition: lockCmp === 65535 ? null : lockCmp * 0.02 });
        emax = 0;
      } else if (ecv && Math.abs(ec) > emax) emax = Math.abs(ec);
      if (n !== nD || f !== fD) {
        cmp = 0; lockCmp = 65535; waiting = 1; seenUnlock = 0;
      } else if (waiting && ecv) {
        if (lockedNow && seenUnlock) { lockCmp = cmp + 1; waiting = 0; }
        else if (lockedNow && cmp >= 15) { lockCmp = 0; waiting = 0; }
        if (!lockedNow) seenUnlock = 1;
        if (cmp !== 65534) cmp++;
      }
      nD = n; fD = f;
      tick = 0;
      if (gate === GATE - 1) { gate = 0; khz = count & 32767; count = 0; tick = 1; }
      else { gate++; count += rise; }

      if (ecv) {
        const kp = locked ? 2 : f ? 2 : 4;
        const ki = locked ? 2 : f ? 3 : 5;
        integ = (integ + (ec << ki)) | 0;
        const next = (fcw0 + (ec << kp) + (integ >> 4)) | 0;
        const score = 28 - 2 * sat(ec) - 2 * sat(s16(ec - ePrev));
        if (!locked && score > 0 && good >= 7) locked = 1;
        else if (locked && score <= 0 && bad >= 1) locked = 0;
        if (score > 0) { bad = 0; good = Math.min(good + 1, 15); }
        else { good = 0; bad = Math.min(bad + 1, 15); }
        ePrev = ec;
        fcw = next < 1 ? 1 : next & 0xffffff;
      }
      const evNow = ev;
      if (ev) {
        ec = s16(e - s16((g * residue) >> 8));
        if (!lms) g = 0;
        else if (residue) g = s20(ec < 0 ? g - (residue << 3) : g + (residue << 3));
      }
      ecv = evNow;

      const perrNext = s16(perr + (up && !dn ? 1 : dn && !up ? -1 : 0));
      const upNext = up | refP;
      const dnNext = dn | fb;
      if (upNext && dnNext) { up = dn = perr = 0; e = perrNext; ev = 1; }
      else { up = upNext; dn = dnNext; perr = perrNext; ev = 0; }

      fb = 0;
      if (rise) {
        if (cnt === 0) {
          fb = 1;
          faccPrev = facc;
          const sum = facc + f;
          facc = f ? sum & 15 : 0;
          cnt = (n - 1 + (sum >> 4)) & 255;
        } else cnt--;
      }
      msbD = msb;
      acc = (acc + fcwNow) & 0xffffff;
      d = s1; s1 = s0; s0 = external ? 0 : rref;
      if (rc === HALF_REF) { rc = 0; rref ^= 1; } else rc++;
    }
    Object.assign(this, { rc, rref, s0, s1, d, acc, msbD, cnt, facc, faccPrev, fb, up, dn, perr, e, ev,
      g, ec, ecv, ePrev, good, bad, locked, integ, fcw, gate, count, khz, tick, emax, nD, fD, cmp,
      lockCmp, waiting, seenUnlock, ms });
    return samples;
  }
}
