"""
fracn_ml.py  --  Machine-learning part of the Self-Calibrating Fractional-N Clock Synthesizer
What this one file does (run it with:  python fracn_ml.py ):
  STEP 1  A "digital twin": a Python copy of the Verilog chip that gives the SAME numbers,
          clock by clock, as the Verilog simulation (checked against tb_adpll.v).
  STEP 2  Runs the twin 4 times to make data (3 runs to train, 1 unseen run to test).
  STEP 3  Turns every phase comparison into 2 features (x1, x2) and a true label (locked?).
  STEP 4  Trains the perceptron lock detector with logistic regression (gradient descent).
  STEP 5  Rounds the weights to small integers that the hardware can use (W1, W2, B).
  STEP 6  Tests the detector on the unseen run and compares it with 2 non-learning detectors.
  STEP 7  Puts the learnt weights back into the chip model and checks that it still locks.
  STEP 8  Studies the LMS spur canceller (the on-chip learning block): with vs without.
  STEP 9  Saves plots (PNG), a results file (ml_results.json) and CSV logs for the UI.
Needs:  pip install numpy matplotlib
Optional: use logs from the Verilog simulation instead of the twin:
        python fracn_ml.py --csv runA.csv runC.csv --test runB.csv
"""
import argparse
import csv
import json
import time
import numpy as np
import matplotlib
import matplotlib.pyplot as plt
# ============================================================================
# STEP 0  Settings that match the hardware (see adpll.v / basys3_top.v)
# ============================================================================
F_SYS   = 100_000_000          # FPGA board clock, 100 MHz
REF_DIV = 2000                 # reference = 100 MHz / 2000 = 50 kHz
F_REF   = F_SYS / REF_DIV      # 50 kHz -> one phase comparison every 20 us
NCO_BITS = 24                  # DCO phase accumulator width
H   = 16                       # oracle look-ahead: next 16 comparisons
TOL_PCT = 0.1                  # oracle: "locked" = FCW within 0.1 % of its correct value
TOL = 3                        # counter baseline detector: |e_c| <= 3 system clocks
CLOCKS_PER_MS = F_SYS // 1000  # 100 000 clocks = 1 ms
# test plan used in every run (same as tb_adpll.v), 10 ms per setting:
# N = 8 (400 kHz) -> N = 10 (500 kHz) -> N = 8 + 8/16 (425 kHz) -> N = 12 + 5/16 (615.625 kHz)
SCHEDULE = [(10 * CLOCKS_PER_MS, 8, 0),
            (10 * CLOCKS_PER_MS, 10, 0),
            (10 * CLOCKS_PER_MS, 8, 8),
            (10 * CLOCKS_PER_MS, 12, 5)]
# ============================================================================
# STEP 1  Digital twin of the Verilog design (adpll_top), one loop pass = one clock
# ============================================================================
def wrap(value, bits):
    """Make a Python integer behave like a signed Verilog register of 'bits' bits."""
    value &= (1 << bits) - 1
    return value - (1 << bits) if value >> (bits - 1) else value
def simulate_chip(schedule, fcw0=60000, lms_on=True, W1=-2, W2=-2, B=28, lock_cnt=8, MU=3):
    """
    Cycle-accurate model of adpll_top. schedule = list of (clocks, N, F).
    Returns one row per phase comparison: (t_ns, N, F, e_raw, e_c, fcw, locked, g),
    exactly the columns that tb_adpll.v writes to its CSV log.
    """
    MASK = (1 << NCO_BITS) - 1
    MSB = 1 << (NCO_BITS - 1)
    half = REF_DIV // 2 - 1
    # --- registers after reset (same values as the Verilog 'if (rst)' branches)
    rc = rref = s0 = s1 = d = 0                        # reference divider + edge detector
    acc = msb_d = 0                                    # DCO
    cnt = (schedule[0][1] - 1) & 0xFF                  # fractional-N divider
    facc = facc_prev = fb = 0
    up = dn = perr = e = ev = 0                        # PFD + TDC
    g = e_c = ecv = 0                                  # LMS canceller
    e_prev = good = bad = locked = 0                   # perceptron lock detector
    integ = 0                                          # PI loop filter
    fcw = fcw0
    rows, t = [], 100
    for (n_clocks, N, F) in schedule:
        for _ in range(n_clocks):
            t += 10                                    # 10 ns per 100 MHz clock
            # ---- wires (combinational logic) computed from the present register values
            ref_p = s1 & (1 - d)                       # reference rising-edge pulse
            msb = 1 if acc & MSB else 0
            dco_rise = msb & (1 - msb_d)               # DCO rising-edge pulse
            r = facc_prev                              # residue of the edge just measured
            fcw_now = fcw
            if ev:                                     # LMS prediction and corrected error
                pred = (g * r) >> 8                    # (g*r) >>> (K+4)
                ec_n = wrap(e - wrap(pred, 16), 16)
                rows.append((t - 5, N, F, e, ec_n, fcw, locked, g))
            # ---- PI loop filter + perceptron (they react to e_c_valid)
            if ecv:
                if locked:
                    kp, ki = 2, 2                      # quiet gear
                elif F == 0:
                    kp, ki = 4, 5                      # fast gear, integer mode
                else:
                    kp, ki = 2, 3                      # fast gear, fractional mode (gentler)
                integ_n = wrap(integ + (e_c << ki), 32)
                f = wrap(fcw0 + (e_c << kp) + (integ_n >> 4), 32)
                x1 = min(abs(e_c), 15)
                x2 = min(abs(wrap(e_c - e_prev, 16)), 15)
                s = B + W1 * x1 + W2 * x2              # perceptron score
                new_locked = locked
                if not locked and s > 0 and good >= lock_cnt - 1:
                    new_locked = 1
                if locked and s <= 0 and bad >= 1:
                    new_locked = 0
                if s > 0:
                    bad, good = 0, min(good + 1, 15)
                else:
                    good, bad = 0, min(bad + 1, 15)
                e_prev, locked, integ = e_c, new_locked, integ_n
                fcw = 1 if f < 1 else f & MASK
            # ---- LMS canceller (sign-data LMS learning of g)
            new_ecv = ev
            if ev:
                e_c = ec_n
                if not lms_on:
                    g = 0
                elif r != 0:
                    g = wrap(g - (r << MU), 20) if ec_n < 0 else wrap(g + (r << MU), 20)
            ecv = new_ecv
            # ---- PFD + counter TDC
            step = 1 if (up and not dn) else (-1 if (dn and not up) else 0)
            perr_n = wrap(perr + step, 16)
            up_n, dn_n = up | ref_p, dn | fb
            if up_n and dn_n:                          # both edges seen -> report e
                up = dn = perr = 0
                e, ev = perr_n, 1
            else:
                up, dn, perr, ev = up_n, dn_n, perr_n, 0
            # ---- fractional-N divider: divide DCO edges by N or N+1
            fb = 0
            if dco_rise:
                if cnt == 0:
                    fb = 1
                    facc_prev = facc                   # remember the debt of THIS edge
                    fsum = facc + F
                    facc = fsum & 15
                    cnt = (N - 1 + (fsum >> 4)) & 0xFF
                else:
                    cnt -= 1
            # ---- DCO (phase accumulator), edge detector, reference divider
            msb_d, acc = msb, (acc + fcw_now) & MASK
            d, s1, s0 = s1, s0, rref
            if rc == half:
                rc, rref = 0, rref ^ 1
            else:
                rc += 1
    return rows
def rows_to_columns(rows):
    a = np.array(rows, dtype=np.int64)
    return {"t_ns": a[:, 0], "N": a[:, 1], "F": a[:, 2], "e_raw": a[:, 3], "e_c": a[:, 4],
            "fcw": a[:, 5], "locked": a[:, 6], "g": a[:, 7]}
def load_csv(path):
    """Read a log written by tb_adpll.v (or by this script)."""
    rows = [tuple(int(v) for v in r.values()) for r in csv.DictReader(open(path))]
    return rows_to_columns(rows)
def save_csv(path, rows):
    with open(path, "w", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(["t_ns", "N", "F", "e_raw", "e_c", "fcw", "locked", "g"])
        w.writerows(rows)
# ============================================================================
# STEP 3  Features and labels
# ============================================================================
def make_dataset(run):
    """
    Features (what the hardware can see):  x1 = min(|e_c|,15),  x2 = min(|e_c - previous e_c|,15)
    Label (oracle, only possible offline):  1 = truly locked = the control word FCW is within
    0.1 % of its correct value (N + F/16) * f_ref * 2^24 / f_sys now AND for the next 16 comparisons.
    """
    e_c = run["e_c"]
    x1 = np.minimum(np.abs(e_c), 15)
    x2 = np.minimum(np.abs(np.diff(e_c, prepend=0)), 15)
    target = (run["N"] + run["F"] / 16) * F_REF * 2 ** NCO_BITS / F_SYS
    good = np.abs(run["fcw"] - target) / target * 100 <= TOL_PCT
    y = np.array([1 if good[i:i + H].all() else 0 for i in range(len(e_c))])
    n = len(e_c) - H                                   # last 16 have no full look-ahead
    X = np.stack([x1, x2], axis=1)[:n].astype(float)
    return X, y[:n], e_c[:n]
# ============================================================================
# STEP 4  Logistic regression trained by gradient descent (numpy only)
# ============================================================================
def sigmoid(z):
    return 1.0 / (1.0 + np.exp(-z))
def train_logistic(X, y, epochs=4000, lr=0.05):
    Xb = np.hstack([X / 15.0, np.ones((len(X), 1))])  # scale features to 0..1, add bias column
    w = np.zeros(3)                                    # [w1, w2, b]
    losses = []
    for epoch in range(epochs):
        p = sigmoid(Xb @ w)                            # predicted probability of "locked"
        grad = Xb.T @ (p - y) / len(y)                 # gradient of the cross-entropy loss
        w -= lr * grad                                 # one gradient-descent step
        if epoch % 50 == 0:
            eps = 1e-9
            losses.append(-np.mean(y * np.log(p + eps) + (1 - y) * np.log(1 - p + eps)))
    return w, losses
# ============================================================================
# STEP 5  Quantise to small integers for the hardware
# ============================================================================
def quantise(w, scale=8):
    W1 = int(np.round(w[0] / 15 * scale))
    W2 = int(np.round(w[1] / 15 * scale))
    B = int(np.round(w[2] * scale))
    return W1, W2, B
# ============================================================================
# STEP 6  Detectors (bit-exact copies of the hardware rule) and scoring
# ============================================================================
def perceptron_detector(X, W1, W2, B, lock_cnt=8):
    out, good, bad, locked = [], 0, 0, 0
    for x1, x2 in X.astype(int):
        s = B + W1 * x1 + W2 * x2
        if not locked and s > 0 and good >= lock_cnt - 1:
            locked = 1
        elif locked and s <= 0 and bad >= 1:
            locked = 0
        if s > 0:
            bad, good = 0, min(good + 1, 15)
        else:
            good, bad = 0, min(bad + 1, 15)
        out.append(locked)
    return np.array(out)
def counter_detector(e, lock_cnt=8):
    """Classic non-learning detector: |e| <= TOL for 8 comparisons in a row."""
    out, run = [], 0
    for v in e:
        run = run + 1 if abs(v) <= TOL else 0
        out.append(1 if run >= lock_cnt else 0)
    return np.array(out)
def score(name, pred, y):
    false_lock = int(np.sum((pred == 1) & (y == 0)))
    missed = int(np.sum((pred == 0) & (y == 1)))
    acc = float(np.mean(pred == y))
    print(f"   {name:<34} accuracy = {acc * 100:5.1f} %   "
          f"false-lock = {false_lock:4d}   missed-lock = {missed:4d}")
    return {"name": name, "accuracy": acc, "false_lock": false_lock, "missed_lock": missed}
def lock_times(cols):
    """Time (ms) from each N/F change (and from reset) to the first locked comparison."""
    t, lk = cols["t_ns"], cols["locked"]
    key = cols["N"] * 16 + cols["F"]
    starts = [0] + [i for i in range(1, len(key)) if key[i] != key[i - 1]]
    out = []
    for s in starts:
        t0 = 100 if s == 0 else t[s]
        hits = np.where(lk[s:] == 1)[0]
        # skip comparisons that still carry the old lock (the flag drops 2 comparisons later)
        if s > 0:
            drop = np.where(lk[s:] == 0)[0]
            hits = hits[hits > drop[0]] if len(drop) else hits[:1]
        label = f"N={cols['N'][s]} F={cols['F'][s]}"
        out.append((label, (t[s + hits[0]] - t0) / 1e6 if len(hits) else None))
    return out
# ============================================================================
# MAIN
# ============================================================================
def main():
    ap = argparse.ArgumentParser(description="ML part of the fractional-N synthesizer")
    ap.add_argument("--csv", nargs="*", help="training logs from tb_adpll.v (optional)")
    ap.add_argument("--test", nargs="*", help="test log(s) from tb_adpll.v (optional)")
    ap.add_argument("--no-show", action="store_true", help="save plots without opening windows")
    args = ap.parse_args()
    if args.no_show:
        matplotlib.use("Agg")
    results = {}
    # ---------------- STEP 2  make the data
    print("STEP 2  Making data with the digital twin (takes a few seconds per run) ...")
    if args.csv:
        train_runs = [load_csv(p) for p in args.csv]
        test_runs = [load_csv(p) for p in args.test]
    else:
        runs = {}
        plan = [("runA", 60000, SCHEDULE, True),          # training
                ("runC", 52000, SCHEDULE, True),          # training
                ("runD", 60000, [(10 * CLOCKS_PER_MS, 8, 8)], False),   # training, LMS off
                ("runB", 78000, SCHEDULE, True)]          # TEST (never used for training)
        for name, fcw0, sched, lms_on in plan:
            t0 = time.time()
            rows = simulate_chip(sched, fcw0=fcw0, lms_on=lms_on)
            save_csv(f"{name}.csv", rows)
            runs[name] = rows_to_columns(rows)
            print(f"   {name}: FCW0 = {fcw0}, LMS {'on ' if lms_on else 'off'}, {len(rows)} comparisons, "
                  f"{time.time() - t0:.1f} s  -> saved {name}.csv")
        train_runs = [runs["runA"], runs["runC"], runs["runD"]]
        test_runs = [runs["runB"]]
    # ---------------- STEP 3  features + labels
    print("STEP 3  Building features x1, x2 and oracle labels ...")
    parts = [make_dataset(r) for r in train_runs]
    X = np.vstack([p[0] for p in parts])
    y = np.concatenate([p[1] for p in parts])
    print(f"   training samples = {len(y)}, of which truly locked = {int(y.sum())}")
    # ---------------- STEP 4  train
    print("STEP 4  Training logistic regression (4000 gradient-descent steps) ...")
    w, losses = train_logistic(X, y)
    print(f"   float weights (features scaled by 1/15): w1 = {w[0]:.2f}  w2 = {w[1]:.2f}  b = {w[2]:.2f}")
    print(f"   loss: start {losses[0]:.3f} -> end {losses[-1]:.3f}")
    # ---------------- STEP 5  quantise
    W1, W2, B = quantise(w)
    print("STEP 5  Integer weights for the hardware:")
    print(f"   W1 = {W1}, W2 = {W2}, B = {B}")
    print(f"   Verilog: perceptron_lock #(.W1({W1}), .W2({W2}), .B({B})) "
          f"  (rule: lock-score > 0  <=>  {B} {W1:+d}*x1 {W2:+d}*x2 > 0)")
    results["float_weights"] = [float(v) for v in w]
    results["hw_weights"] = {"W1": W1, "W2": W2, "B": B}
    # ---------------- STEP 6  test on the unseen run
    print("STEP 6  Testing on the unseen run ...")
    results["test"] = []
    for k, run in enumerate(test_runs):
        Xt, yt, et = make_dataset(run)
        print(f"   test run {k}: {len(yt)} comparisons, {int(yt.sum())} truly locked")
        results["test"].append([
            score(f"perceptron learnt ({W1},{W2},{B})", perceptron_detector(Xt, W1, W2, B), yt),
            score("perceptron in Verilog (-2,-2,28)", perceptron_detector(Xt, -2, -2, 28), yt),
            score("perceptron (guessed -3,-2,10)", perceptron_detector(Xt, -3, -2, 10), yt),
            score("counter (|e|<=3, 8 in a row)", counter_detector(et), yt)])
    # ---------------- STEP 7  closed-loop check with the learnt weights
    print("STEP 7  Closed-loop check: chip model with the learnt weights ...")
    check = rows_to_columns(simulate_chip(SCHEDULE, fcw0=60000, W1=W1, W2=W2, B=B))
    results["lock_times_ms"] = []
    for label, ms in lock_times(check):
        print(f"   {label:<10} locked after {ms:.2f} ms" if ms is not None else f"   {label:<10} NOT locked")
        results["lock_times_ms"].append([label, ms])
    seg = [(check["N"] == 8) & (check["F"] == 0), check["N"] == 10, check["F"] == 8, check["F"] == 5]
    exp = [400.0, 500.0, 425.0, 615.625]
    results["freq_check"] = []
    for m, fexp in zip(seg, exp):
        f_meas = np.mean(check["fcw"][m][-100:]) * F_SYS / 2 ** NCO_BITS / 1000
        print(f"   expected {fexp:7.3f} kHz  -> DCO average (from FCW) {f_meas:7.3f} kHz")
        results["freq_check"].append([fexp, float(f_meas)])
    # ---------------- STEP 8  LMS canceller: with vs without
    print("STEP 8  LMS spur canceller study, N = 8 + 8/16 (425 kHz) ...")
    frac = [(10 * CLOCKS_PER_MS, 8, 8)]
    on = rows_to_columns(simulate_chip(frac, fcw0=60000, lms_on=True))
    off = rows_to_columns(simulate_chip(frac, fcw0=60000, lms_on=False))
    save_csv("lms_on.csv", list(zip(*[on[k] for k in on])))
    save_csv("lms_off.csv", list(zip(*[off[k] for k in off])))
    last = slice(-300, None)
    lms = {}
    for name, c in [("without LMS", off), ("with LMS", on)]:
        rms = float(np.sqrt(np.mean(c["e_c"][last].astype(float) ** 2)))
        mx = int(np.max(np.abs(c["e_c"][last])))
        ripple = int(np.ptp(c["fcw"][last]))
        ever = bool(c["locked"].any())
        print(f"   {name:<12} RMS error = {rms:6.1f} clocks   max |e_c| = {mx:4d}   "
              f"FCW ripple = {ripple:5d} ({100 * ripple / np.mean(c['fcw'][last]):.2f} %)   locks: {ever}")
        lms[name] = {"rms": rms, "max": mx, "fcw_ripple": ripple, "locks": ever}
    true_period = 2 ** NCO_BITS / np.mean(on["fcw"][last])
    print(f"   learnt g/16 = {on['g'][-1] / 16:.1f} clocks (negative by design), "
          f"true DCO period = {true_period:.1f} clocks")
    print(f"   improvement in RMS error = {lms['without LMS']['rms'] / lms['with LMS']['rms']:.0f}x")
    lms["g_final_clocks"] = float(on["g"][-1] / 16)
    lms["true_period_clocks"] = float(true_period)
    results["lms"] = lms
    # ---------------- STEP 9  plots + results file
    print("STEP 9  Saving plots and ml_results.json ...")
    fig, ax = plt.subplots(2, 2, figsize=(12, 8))
    tm = check["t_ns"] / 1e6
    ax[0, 0].plot(tm, check["fcw"] * F_SYS / 2 ** NCO_BITS / 1000, lw=1)
    ax[0, 0].set(title="Output frequency (from FCW)", xlabel="time (ms)", ylabel="kHz")
    ax[0, 0].step(tm, 320 + 40 * check["locked"], where="post", color="green", lw=1, label="locked (high)")
    ax[0, 0].legend(loc="lower right")
    ax[0, 1].plot(np.arange(len(losses)) * 50, losses)
    ax[0, 1].set(title="Training loss (cross-entropy)", xlabel="gradient step", ylabel="loss")
    to = off["t_ns"] / 1e6
    ax[1, 0].plot(to, off["e_c"], color="grey", lw=0.8, label="without LMS")
    ax[1, 0].plot(to, on["e_c"], color="red", lw=0.8, label="with LMS")
    ax[1, 0].set(title="Phase error in fractional mode (N = 8.5)", xlabel="time (ms)",
                 ylabel="e_c (clocks)", ylim=(-150, 150))
    ax[1, 0].legend()
    ax[1, 1].plot(to, -on["g"] / 16, label="learnt  -g / 16")
    ax[1, 1].axhline(true_period, color="k", ls="--", label=f"true DCO period {true_period:.0f}")
    ax[1, 1].set(title="LMS gain learning", xlabel="time (ms)", ylabel="clocks")
    ax[1, 1].legend()
    fig.tight_layout()
    fig.savefig("ml_results.png", dpi=130)
    # decision boundary picture
    fig2, a2 = plt.subplots(figsize=(5, 5))
    a2.scatter(X[y == 0, 0] + np.random.uniform(-.3, .3, (y == 0).sum()),
               X[y == 0, 1] + np.random.uniform(-.3, .3, (y == 0).sum()), s=6, c="tab:red", label="not locked")
    a2.scatter(X[y == 1, 0] + np.random.uniform(-.3, .3, (y == 1).sum()),
               X[y == 1, 1] + np.random.uniform(-.3, .3, (y == 1).sum()), s=6, c="tab:green", label="locked")
    xs = np.linspace(0, 15, 50)
    if W2 != 0:
        a2.plot(xs, -(B + W1 * xs) / W2, "k-", label=f"{B} {W1:+d}x1 {W2:+d}x2 = 0")
    a2.set(xlim=(-1, 16), ylim=(-1, 16), xlabel="x1 = |e_c|", ylabel="x2 = |change in e_c|",
           title="Perceptron decision line")
    a2.legend(loc="upper right", fontsize=8)
    fig2.tight_layout()
    fig2.savefig("perceptron_boundary.png", dpi=130)
    json.dump(results, open("ml_results.json", "w"), indent=2)
    print("Done. Files: ml_results.png, perceptron_boundary.png, ml_results.json,")
    print("             runA/B/C/D.csv, lms_on.csv, lms_off.csv")
    if not args.no_show:
        plt.show()
if __name__ == "__main__":
    main()
