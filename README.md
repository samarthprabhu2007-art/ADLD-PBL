# ADLD PBL · Fractional-N Clock Synthesizer

Phase 1 demonstrates a programmable fractional clock divider in Logisim. Phase 2 extends the divider into an all-digital PLL with adaptive phase-error correction and an ML-based lock detector.

## Phase 1 · Logisim divider

Open [`fracn.circ`](fracn.circ) in Logisim-evolution. The `Dashboard` circuit checks the number of input clock ticks for 16 output pulses. The average divide ratio is `N + F/16`.

| Input | Target output | N | F | Expected input ticks for 16 pulses |
| --- | --- | ---: | ---: | ---: |
| 500 Hz | 250 Hz | 2 | 0 | 32 |
| 700 Hz | 200 Hz | 3 | 8 | 56 |

For a custom run, pause the clock ticks, set `Reset = 1` and `Custom = 1`, and enter `N` and `F`. Set `Reset = 0`, resume ticks, and check `Done` and `Pass`.

[Logisim guide](Logisim_Guide_FracN_Divider.pdf) · [Phase 1 slides](ADLD_PBL_Phase_1.pptx) · [Demo screenshot](fracn_demo.png)

## Phase 2 · Synthesizer and ML

- [Project guide](ADLD_Project_Guide_Learning_FracN_Clock_Synthesizer.pdf) covers the full design and implementation plan.
- [ML guide](1_ML_Guide_FracN_Synthesizer.pdf) explains the Python PLL model, training workflow, and LMS experiment.
- [Verilog guide](2_Verilog_Guide_FracN_Synthesizer.pdf) contains the RTL listings and testbenches.
- [UI and FPGA testing guide](3_UI_FPGA_Integration_Testing_Guide.pdf) covers Basys 3 setup, UART telemetry, and verification.
- [ML handoff](Phase2_ML/README.md) contains reproduction commands, test results, and the integration settings `W1 = -2`, `W2 = -2`, `B = 28`. The Python model scored 93.1% on the held-out trace.
- [ML bundle](ADLD_Phase2_ML.zip) packages the Python script, plots, CSVs, and handoff for offline use.

## Dashboard replay

Run `python Phase2_UI/run_dashboard.py` from the project root to open the dashboard in your browser. It can replay the bundled simulation traces, a PLL CSV, or a UART hex capture. See the [dashboard guide](Phase2_UI/README.md) for controls, exports, and the FPGA integration handoff.
