# Phase 2 ML training handoff

Training and verification used the Python PLL model in the ML guide. The training logs were `runA.csv`, `runC.csv`, and `runD.csv`. The entire `runB.csv` trace was held out for evaluation. The model trained on 4,442 comparisons, and cross-entropy fell from 0.693 to 0.157.

## Verilog integration

Use `W1 = -2`, `W2 = -2`, and `B = 28`, as specified by the guide for the existing RTL. The training run quantized to `B = 30`, and both bias values gave identical predictions across all 1,979 held-out comparisons. The Python closed-loop model also locked at all four settings with `B = 28`. The lock detector asserts after eight consecutive positive scores and clears after two consecutive nonpositive scores.

The LMS canceller adapts its gain `g` during operation. The Python training script exports the lock detector weights. The LMS comparison uses the last 300 comparisons at a target of 425 kHz.

## Simulation results

| Detector on held-out run B | Accuracy | False-lock samples | Missed-lock samples |
| --- | ---: | ---: | ---: |
| Trained weights `(-2, -2, 30)` | 93.1% | 51 | 86 |
| RTL settings `(-2, -2, 28)` | 93.1% | 51 | 86 |
| Guessed weights `(-3, -2, 10)` | 75.5% | 51 | 434 |
| Fixed threshold counter | 82.3% | 48 | 302 |

| Closed-loop target (kHz) | Frequency from mean FCW (kHz) | Model lock time (ms) |
| ---: | ---: | ---: |
| 400.000 | 400.000 | 0.43 |
| 500.000 | 500.000 | 0.68 |
| 425.000 | 425.000 | 3.34 |
| 615.625 | 615.630 | 3.48 |

With LMS enabled, RMS phase error fell from 62.0 to 0.9 system-clock cycles (about 68 times lower), and peak-to-peak FCW ripple fell from 536 to 21. These figures come from the Python model. FPGA measurements are part of hardware integration.

## Reproduce

Run these commands from the extracted folder with Python 3.10 or newer.

```powershell
python -m pip install numpy matplotlib
python fracn_ml.py --no-show
```

The script saves `ml_results.json`, `ml_results.png`, `perceptron_boundary.png`, and six CSV traces. The CSV columns match the Verilog testbench format. You can also pass your teammate's exported traces to the same script. Run in a separate output directory to preserve the included simulation results.

```powershell
python fracn_ml.py --csv runA.csv runC.csv runD.csv --test runB.csv --no-show
```
