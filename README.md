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
- [UI and FPGA testing guide](3_UI_FPGA_Integration_Testing_Guide.pdf) covers UART telemetry and verification. It was written for a Basys 3. The board in use is an EDGE Artix 7 (XC7A50T), so follow the [demo guide](DEMO_GUIDE.md) for switches, LEDs and buttons.
- [Vivado design](Phase2_Vivado/README.md) holds the Verilog, pin file, testbenches and the bitstream for the EDGE Artix 7 board.
- [ML handoff](Phase2_ML/README.md) contains reproduction commands, test results, and the integration settings `W1 = -2`, `W2 = -2`, `B = 28`. The Python model scored 93.1% on the held-out trace.
- [ML bundle](ADLD_Phase2_ML.zip) packages the Python script, plots, CSVs, and handoff for offline use.

## Live board demo

1. Connect the EDGE Artix 7 board by USB and program it with `Phase2_Vivado/build_results/ADLDSEE.bit`.
2. Double-click `Start_dashboard.bat`, or run `python Phase2_UI/run_dashboard.py`.
3. Follow the [demo guide](DEMO_GUIDE.md).

The dashboard shows a digital twin of the board that follows the real switches and LEDs. Without a board it runs a simulation of the same design. See the [dashboard guide](Phase2_UI/README.md) for the replay tools.
