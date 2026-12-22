# Phase 2 · Clock telemetry dashboard

Run from the project root with Python 3.10+ and a current browser. The launcher opens the UI and serves the bundled simulation traces over loopback. Press Ctrl+C in the terminal to stop it.

```powershell
python Phase2_UI/run_dashboard.py
```

The default replay uses `demo_sweep.csv`, generated with `Phase2_ML/fracn_ml.py` at 400, 500, 425, and 615.625 kHz for 12, 12, 15, and 15 ms respectively. A separate 425 kHz LMS-off run follows. The LMS-on and LMS-off presets use the paired comparison traces. **Open trace file** accepts a PLL CSV or the whitespace-separated hexadecimal output of `tb_top.v`. Imports are read in the browser.

Press **Restart** to return to the start or **Play** to advance the synchronized cursor. Click a chart, use the keyboard on the timeline, or pick **Inspect** beside a verification result to inspect a sample. The verification table evaluates the whole loaded trace. **Save plots** exports the three plots as PNG and **Save results** exports the verification table as CSV.

The dashboard uses `t_ns` for CSV timing. CSV acquisition times are estimates from the phase comparisons, and the phase-error peak is taken over the preceding 1 ms of the current setting. An independent frequency-meter reading is available in UART captures. The UART capture decoder follows the 20-byte layout and XOR checksum in the UI guide. The verification table checks the frequency tolerance after a 5 ms lock window. At least 6 ms of observations are required before an unsuccessful segment is marked as a failure.

## FPGA integration handoff

`telemetry.js` keeps CSV and UART capture decoding separate from presentation. For board integration, feed decoded UART samples into the view using the existing sample fields. The guide's serial settings are 460800 baud and one telemetry packet per millisecond. The present launcher serves the offline UI and fixed trace files.
