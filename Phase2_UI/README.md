# Phase 2 · Board demo and telemetry dashboard

Run from the project root with Python 3.10+ and a current browser. On Windows nothing else is needed. On macOS or Linux, run `pip install pyserial` to read the board. Press Ctrl+C in the terminal to stop.

```powershell
python Phase2_UI/run_dashboard.py
```

| Page | What it is for |
| --- | --- |
| Board demo | Digital twin of the EDGE Artix 7 board, six demo steps, expected and measured frequency, LED reading |
| ML and signals | Live LMS and lock detector values from the board or Practice, and replay of recorded traces |
| Vivado build | Build results, programming steps and the design files |

**Real board** reads the USB serial port and only listens. The port is found by its FT2232 USB id. Use `--serial COM5` to choose one. The packets do not include switches 13, 14 and 16. **Practice** runs `chip.js`, a clock-by-clock copy of the design. Its packets match all 55 packets of the Vivado simulation in `verilog_uart.txt`.

A step is marked as passed on the board after one second of live packets with the right switches, lock state and frequency. These marks are stored in the browser.

## Live signals

**ML and signals** follows whatever **Board demo** is using, the real board or Practice, five times a second over the last 10 seconds. **Freeze** or a click on a chart stops it for inspection and **Go live** resumes. The bar at the top says whether the page is live, frozen or recorded. The packets carry the largest phase error per millisecond and not the perceptron score, so the page shows the lowest score that error allows. The lock decision itself comes from the chip.

## Trace replay

Pick a trace under **Show**. **Frequency sweep + LMS off** uses `demo_sweep.csv`, generated with `Phase2_ML/fracn_ml.py` at 400, 500, 425, and 615.625 kHz for 12, 12, 15, and 15 ms respectively. A separate 425 kHz LMS-off run follows. The LMS-on and LMS-off presets use the paired comparison traces. **Open trace file** accepts a PLL CSV or the whitespace-separated hexadecimal output of `tb_top.v`. Imports are read in the browser.

Press **Restart** to return to the start or **Play** to advance the synchronized cursor. Click a chart, use the keyboard on the timeline, or pick **Inspect** beside a verification result to inspect a sample. The verification table evaluates the whole loaded trace. **Save plots** exports the three plots as PNG and **Save results** exports the verification table as CSV.

The dashboard uses `t_ns` for CSV timing. CSV acquisition times are estimates from the phase comparisons, and the phase-error peak is taken over the preceding 1 ms of the current setting. An independent frequency-meter reading is available in UART captures. The UART capture decoder follows the 20-byte layout and XOR checksum in the UI guide. The verification table checks the frequency tolerance after a 5 ms lock window. At least 6 ms of observations are required before an unsuccessful segment is marked as a failure.

## How live data flows

`board_link.py` reads the serial port at 460800 baud, one 20-byte packet per millisecond. `run_dashboard.py` streams the raw bytes to the page at `/live`. `PacketDecoder` in `telemetry.js` checks and decodes them, for the live board and for saved captures.
