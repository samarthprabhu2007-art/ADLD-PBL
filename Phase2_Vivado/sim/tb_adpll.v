`timescale 1ns/1ps
// Testbench: fsys = 100 MHz, fref = 100 MHz / 2000 = 50 kHz.
// Phase 1: N = 8           -> expect fout = 400 kHz
// Phase 2: N = 10          -> expect fout = 500 kHz   (runtime reprogramming)
// Phase 3: N = 8, F = 8/16 -> N = 8.5 -> expect fout = 425 kHz (fractional-N)
// Phase 4: N = 12, F = 5/16 -> N = 12.3125 -> expect fout = 615.625 kHz (odd fraction)
// Options (plusargs):  +FCW0=<start word>  +LOG=<file.csv>  +NOLMS (turn the LMS canceller off)
//                      +PHASE_MS=<ms per phase, default 8>
module tb_adpll;
    reg clk = 0, rst = 1;
    always #5 clk = ~clk;                          // 100 MHz

    reg [7:0]  n_req = 8;
    reg [3:0]  f_req = 0;
    reg [23:0] fcw0  = 24'd60000;                  // starts ~11% slow on purpose
    reg        lms_en = 1;
    integer    phase_ms = 8;
    reg [8*32-1:0] logname;
    initial begin
        if (!$value$plusargs("FCW0=%d", fcw0)) fcw0 = 24'd60000;
        if (!$value$plusargs("LOG=%s", logname)) logname = "adpll_log.csv";
        if (!$value$plusargs("PHASE_MS=%d", phase_ms)) phase_ms = 8;
        if ($test$plusargs("NOLMS")) lms_en = 0;
    end
    wire dco_out, locked, ref_mon, ev;
    wire signed [15:0] e;
    wire signed [19:0] g;
    wire [23:0] fcw;

    adpll_top #(.REF_DIV(2000)) dut (
        .clk(clk), .rst(rst), .ref_in(1'b0), .use_int_ref(1'b1),
        .n_req(n_req), .f_req(f_req), .fcw0(fcw0), .lms_en(lms_en),
        .dco_out(dco_out), .locked(locked), .e_mon(e), .fcw_mon(fcw), .ref_mon(ref_mon),
        .g_mon(g), .ev_mon(ev));

    integer fd, nedges, errors = 0;
    reg dco_d;

    // log every phase comparison: raw error, corrected error, control word, lock flag, LMS gain
    always @(posedge clk) if (dut.e_valid)
        $fdisplay(fd, "%0d,%0d,%0d,%0d,%0d,%0d,%0d,%0d", $time, n_req, f_req, dut.e,
                  dut.u_lms.ec_n, fcw, locked, dut.u_lms.g);

    // frequency counter: count DCO rising edges over a 2 ms gate
    task measure(input [8*24-1:0] label, input real expect_khz);
        real khz; begin
            nedges = 0; #(2_000_000);
            khz = nedges / 2.0;                    // edges per 2 ms -> kHz
            $display("%0s N=%0d F=%0d/16 fout=%0.1f kHz expected=%0.1f kHz locked=%0d",
                     label, n_req, f_req, khz, expect_khz, locked);
            if (khz < expect_khz - 1.0 || khz > expect_khz + 1.0) errors = errors + 1;
        end
    endtask
    always @(posedge clk) begin dco_d <= dco_out; if (dco_out & ~dco_d) nedges = nedges + 1; end

    initial begin
        #1;
        fd = $fopen(logname); $fdisplay(fd, "t_ns,N,F,e_raw,e_c,fcw,locked,g");
        #99 rst = 0;
        #(phase_ms * 1_000_000); measure("phase1", 400.0);
        n_req = 10;
        #(phase_ms * 1_000_000); measure("phase2", 500.0);
        n_req = 8; f_req = 8;
        #(phase_ms * 1_000_000); measure("phase3", 425.0);
        n_req = 12; f_req = 5;
        #(phase_ms * 1_000_000); measure("phase4", 615.625);
        if (errors == 0) $display("ALL FREQUENCY CHECKS PASSED");
        else             $display("FREQUENCY CHECKS FAILED: %0d", errors);
        $fclose(fd); $finish;
    end
endmodule
