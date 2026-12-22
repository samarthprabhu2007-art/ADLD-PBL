// naive_div.v -- the "textbook" mod-N divider used as the BASELINE for comparison.
// Up-counter + equality comparator, N used directly (no shadow register), output = compare
// (cnt < N/2). Problem: if N is lowered while cnt >= new N-1, the counter runs on to
// 2^W-1 and wraps -> one period of up to 256 input cycles (a huge glitch in the PLL loop).
module naive_div #(parameter W = 8) (
    input  wire         clk_in, rst,
    input  wire [W-1:0] n_req,
    output wire         clk_out
);
    reg [W-1:0] cnt;
    always @(posedge clk_in)
        if (rst || cnt == n_req - 1'b1) cnt <= 0; else cnt <= cnt + 1'b1;
    assign clk_out = (cnt < (n_req >> 1));   // combinational -> glitchy, odd N is not 50%
endmodule
