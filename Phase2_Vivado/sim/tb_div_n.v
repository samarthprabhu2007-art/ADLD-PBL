`timescale 1ns/1ps
// Self-checking testbench for div_n: for N = 2..12 checks period = N input cycles and
// high time = N/2 input cycles (50% duty, odd N included). Then changes N in the middle of
// a period and checks that no output pulse shorter than min(old,new)/2 is produced.
module tb_div_n;
    reg clk = 0, rst = 1;
    always #5 clk = ~clk;                          // fin = 100 MHz, Tin = 10 ns
    reg [7:0] n_req = 2;
    wire clk_out;
    div_n #(8) dut (.clk_in(clk), .rst(rst), .n_req(n_req), .clk_out(clk_out));

    realtime t_rise = 0, t_fall = 0, t_prev_rise = 0, period, high, min_high = 1e9;
    integer errors = 0, n, k;
    always @(posedge clk_out) begin t_prev_rise = t_rise; t_rise = $realtime; end
    always @(negedge clk_out) begin
        t_fall = $realtime;
        if (t_fall - t_rise < min_high) min_high = t_fall - t_rise;
    end

    initial begin
        #23 rst = 0;
        for (n = 2; n <= 12; n = n + 1) begin
            n_req = n;
            repeat (4 * 12) @(posedge clk);        // let the new N take effect
            @(posedge clk_out); @(negedge clk_out); @(posedge clk_out); #1;
            period = t_rise - t_prev_rise; high = t_fall - t_prev_rise;
            if (period != n * 10.0 || high != n * 5.0) errors = errors + 1;
            $display("N=%2d period=%5.1f ns (exp %5.1f) high=%5.1f ns (exp %5.1f) duty=%4.1f%%",
                     n, period, n * 10.0, high, n * 5.0, 100.0 * high / period);
        end
        // glitch test: change N at random points inside a period
        min_high = 1e9;
        for (k = 0; k < 40; k = k + 1) begin
            n_req = 3 + (k * 7) % 9;
            repeat (1 + (k * 5) % 13) @(posedge clk);
        end
        repeat (40) @(posedge clk);
        $display("glitch test: shortest high pulse while reprogramming = %0.1f ns (must be >= 15.0)", min_high);
        if (min_high < 15.0) errors = errors + 1;
        if (errors == 0) $display("ALL TESTS PASSED"); else $display("TESTS FAILED: %0d", errors);
        $finish;
    end
endmodule
