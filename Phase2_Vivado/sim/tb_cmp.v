`timescale 1ns/1ps
// Compares the improved divider (div_n) with the textbook divider (naive_div) while N jumps.
module tb_cmp;
    reg clk = 0, rst = 1; always #5 clk = ~clk;
    reg [7:0] n_req = 9;
    wire a, b;
    div_n     #(8) good (.clk_in(clk), .rst(rst), .n_req(n_req), .clk_out(a));
    naive_div #(8) bad  (.clk_in(clk), .rst(rst), .n_req(n_req), .clk_out(b));
    realtime ra = 0, rb = 0, maxa = 0, maxb = 0;
    always @(posedge a) begin if (ra > 0 && $realtime - ra > maxa) maxa = $realtime - ra; ra = $realtime; end
    always @(posedge b) begin if (rb > 0 && $realtime - rb > maxb) maxb = $realtime - rb; rb = $realtime; end
    integer k;
    initial begin
        #23 rst = 0;
        for (k = 0; k < 200; k = k + 1) begin
            n_req = 3 + (k * 7) % 9;               // N jumps between 3 and 11
            repeat (1 + (k * 5) % 13) @(posedge clk);
        end
        $display("longest output period while N changes (legal max = 11 cycles = 110 ns):");
        $display("  div_n (shadow register) : %0.0f ns", maxa);
        $display("  naive mod-N             : %0.0f ns", maxb);
        if (maxa <= 110.0) $display("PASS: div_n never produced a glitch period");
        else               $display("FAIL: div_n produced a long period");
        $finish;
    end
endmodule
