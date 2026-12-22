// div_n.v -- Programmable divide-by-N with 50% duty cycle for ANY N (odd or even)
// and glitch-free runtime reprogramming (a new N is taken only at the end of a period).
// fout = fin / N.   Valid N: 2 .. 2^W-1 (N < 2 is treated as 2).
// Blocks used (all in the ADLD syllabus): register, binary counter, magnitude
// comparator, 2:1 muxes, one negative-edge D flip-flop, OR gate.
module div_n #(parameter W = 8) (
    input  wire         clk_in,   // input clock fin
    input  wire         rst,      // synchronous, active-high
    input  wire [W-1:0] n_req,    // requested divide ratio (may change at any time)
    output wire         clk_out   // fout = fin / N, 50% duty
);
    reg [W-1:0] n_act;            // shadow register: the N actually in use
    reg [W-1:0] cnt;              // counts 0 .. N-1
    reg         pos_q, neg_q;

    wire [W-1:0] n_safe   = (n_req < 2) ? 2 : n_req;
    wire         last     = (cnt == n_act - 1'b1);
    wire [W-1:0] cnt_next = last ? {W{1'b0}} : cnt + 1'b1;
    wire [W-1:0] n_next   = last ? n_safe : n_act;   // N changes only at the wrap

    always @(posedge clk_in) begin
        if (rst) begin
            cnt   <= 0;
            n_act <= n_safe;
            pos_q <= 1'b1;                           // cnt=0 is in the high half
        end else begin
            cnt   <= cnt_next;
            n_act <= n_next;
            pos_q <= (cnt_next < (n_next >> 1));     // high for floor(N/2) cycles
        end
    end

    always @(negedge clk_in) begin                   // half-cycle delayed copy
        if (rst) neg_q <= 1'b0;
        else     neg_q <= pos_q;
    end

    // odd N: OR stretches the high time by half a cycle -> exactly N/2 high
    assign clk_out = n_act[0] ? (pos_q | neg_q) : pos_q;
endmodule
