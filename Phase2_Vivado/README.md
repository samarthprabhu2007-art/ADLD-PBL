# Phase 2 · Vivado design for the EDGE Artix 7 board

| Folder | Contents |
| --- | --- |
| `src` | Verilog. `ADLDSEE.v` is the top level |
| `constraints` | `ADLDSEE.xdc`, the pin of every switch, LED and button |
| `sim` | Testbenches. `tb_adpll` checks four frequencies, `tb_top` checks the USB packets |
| `build_results` | `ADLDSEE.bit`, timing and utilization reports, simulation logs |

To program the board you only need `build_results/ADLDSEE.bit`. In Vivado: Open Hardware Manager, Open Target, Auto Connect, Program Device.

To rebuild the project from these files (tested with Vivado 2026.2):

```powershell
vivado -mode batch -source create_project.tcl
```

This makes a new project in `ADLDSEE_repo` in your home folder and does not touch an existing one. The setup slack is 0.966 ns at 100 MHz.

`basys3_top.v` keeps its name from the first board. `ADLDSEE.v` wraps it and turns the 50 MHz clock into 100 MHz.
