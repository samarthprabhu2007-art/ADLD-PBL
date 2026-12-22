// telemetry.v -- sends one 20-byte status packet over the UART every time 'tick' pulses
// (every 1 ms from the frequency meter). The PC user interface (fracn_ui.py) decodes it.
//
// Packet (big-endian, 20 bytes):
//  [0]=0xA5 [1]=0x5A           sync bytes
//  [2..3]   e_c                corrected phase error (signed 16, system clocks) at the tick
//  [4..5]   emax               largest |e_c| seen during the last 1 ms
//  [6..8]   fcw                DCO frequency control word (24 bit)  f_dco = fcw*100e6/2^24
//  [9..11]  g                  LMS gain, Q.4, sign-extended to 24 bit (-g/16 = DCO period in clocks)
//  [12..13] khz                measured f_out in kHz (frequency meter, 1 ms gate)
//  [14]     N                  integer divide ratio (switches)
//  [15]     {locked,lms_off,2'b0,F}  lock flag, LMS-off switch, fractional part
//  [16..17] lock_cmp           comparisons (x 20 us) from last reset / N,F change to lock;
//                              0xFFFF = still waiting, 0 = change made without losing lock
//  [18]     seq                packet counter (UI uses it to detect lost packets)
//  [19]     chk                XOR of bytes 2..18
module telemetry #(parameter CLKS_PER_BIT = 217) (
    input  wire               clk, rst,
    input  wire               tick,          // 1-clock pulse, starts a packet
    input  wire signed [15:0] e_c,
    input  wire               ev,            // 1-clock pulse per comparison (e_c valid)
    input  wire        [23:0] fcw,
    input  wire signed [19:0] g,
    input  wire        [14:0] khz,
    input  wire        [7:0]  n,
    input  wire        [3:0]  f,
    input  wire               locked,
    input  wire               lms_off,       // SW[14]: LMS canceller switched off
    output wire               tx
);
    // ---- largest |e_c| in the current 1 ms window
    wire [15:0] abs_e = e_c[15] ? -e_c : e_c;
    reg  [15:0] emax_run, emax;
    // ---- lock-time measurement
    reg  [7:0]  n_d;  reg [3:0] f_d;
    reg  [15:0] cmp_cnt, lock_cmp;
    reg         waiting, seen_unlock;
    wire        changed = (n != n_d) || (f != f_d);
    always @(posedge clk) begin
        if (rst) begin
            emax_run <= 0; emax <= 0; n_d <= n; f_d <= f;
            cmp_cnt <= 0; lock_cmp <= 16'hFFFF; waiting <= 1'b1; seen_unlock <= 1'b0;
        end else begin
            // window maximum
            if (tick) begin emax <= emax_run; emax_run <= 0; end
            else if (ev && abs_e > emax_run) emax_run <= abs_e;
            // lock timer
            n_d <= n; f_d <= f;
            if (changed) begin
                cmp_cnt <= 0; lock_cmp <= 16'hFFFF; waiting <= 1'b1; seen_unlock <= 1'b0;
            end else if (waiting && ev) begin
                if (cmp_cnt != 16'hFFFE) cmp_cnt <= cmp_cnt + 1'b1;
                if (!locked) seen_unlock <= 1'b1;
                if (locked && seen_unlock) begin                 // re-locked: store the time
                    lock_cmp <= cmp_cnt + 1'b1; waiting <= 1'b0;
                end else if (locked && !seen_unlock && cmp_cnt >= 15) begin
                    lock_cmp <= 16'd0;          waiting <= 1'b0;   // never lost lock
                end
            end
        end
    end

    // ---- packet buffer and byte sender
    reg [7:0] pkt [0:19];
    reg [4:0] idx;
    reg       sending, start;
    reg [7:0] seq;
    wire      busy;
    reg [7:0] chk;
    integer i;
    uart_tx #(CLKS_PER_BIT) u_tx (.clk(clk), .rst(rst), .start(start), .data(pkt[idx]), .tx(tx), .busy(busy));

    always @(posedge clk) begin
        start <= 1'b0;
        if (rst) begin sending <= 1'b0; idx <= 0; seq <= 0; end
        else if (tick && !sending) begin
            pkt[0]  <= 8'hA5;            pkt[1]  <= 8'h5A;
            pkt[2]  <= e_c[15:8];        pkt[3]  <= e_c[7:0];
            pkt[4]  <= emax_run[15:8];   pkt[5]  <= emax_run[7:0];
            pkt[6]  <= fcw[23:16];       pkt[7]  <= fcw[15:8];   pkt[8] <= fcw[7:0];
            pkt[9]  <= {{4{g[19]}}, g[19:16]}; pkt[10] <= g[15:8]; pkt[11] <= g[7:0];
            pkt[12] <= {1'b0, khz[14:8]}; pkt[13] <= khz[7:0];
            pkt[14] <= n;
            pkt[15] <= {locked, lms_off, 2'b00, f};
            pkt[16] <= lock_cmp[15:8];   pkt[17] <= lock_cmp[7:0];
            pkt[18] <= seq;
            pkt[19] <= e_c[15:8] ^ e_c[7:0] ^ emax_run[15:8] ^ emax_run[7:0]
                     ^ fcw[23:16] ^ fcw[15:8] ^ fcw[7:0]
                     ^ {{4{g[19]}}, g[19:16]} ^ g[15:8] ^ g[7:0]
                     ^ {1'b0, khz[14:8]} ^ khz[7:0] ^ n ^ {locked, lms_off, 2'b00, f}
                     ^ lock_cmp[15:8] ^ lock_cmp[7:0] ^ seq;
            seq <= seq + 1'b1;
            idx <= 0; sending <= 1'b1; start <= 1'b1;
        end else if (sending && !busy && !start) begin
            if (idx == 5'd19) sending <= 1'b0;
            else begin idx <= idx + 1'b1; start <= 1'b1; end
        end
    end
endmodule
