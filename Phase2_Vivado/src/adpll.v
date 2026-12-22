// adpll.v -- All-digital fractional-N PLL (clock multiplier)  fout = (N + F/2^K) * fref
// Everything runs on ONE system clock (FPGA-friendly). "Edges" are 1-cycle enable pulses.
//
//  ref_p -> [PFD + TDC] -e-> [LMS canceller] -e_c-> [PI loop filter] -fcw-> [DCO (NCO)] -> dco_out
//               ^                 ^ residue r     |          ^ gear                  |
//               |                 |               +-> [perceptron lock detector]     |
//               +---- fb_p <---- [fractional-N divider /(N+F/16)] <-------------------+
//
// Blocks: adders, registers, counters, comparators, shifters, muxes, small multiplier.

// ------------------------------------------------------------ edge detector
module edge_det (input wire clk, rst, sig, output wire rise);
    reg [1:0] s;                                  // 2-FF synchroniser
    reg       d;                                  // previous value
    always @(posedge clk) if (rst) begin s <= 0; d <= 0; end
                          else     begin s <= {s[0], sig}; d <= s[1]; end
    assign rise = s[1] & ~d;                      // one-clock pulse on 0 -> 1
endmodule

// ------------------------------------------------------------ DCO = numerically controlled oscillator
// fout = fcw * fsys / 2^W   (phase accumulator = register + adder; MSB is the output clock)
module dco #(parameter W = 24) (
    input  wire         clk, rst,
    input  wire [W-1:0] fcw,
    output wire         dco_out,
    output wire         dco_rise                  // 1-cycle pulse on each rising edge of dco_out
);
    reg [W-1:0] acc;
    reg         msb_d;
    always @(posedge clk) if (rst) begin acc <= 0; msb_d <= 0; end
                          else     begin acc <= acc + fcw; msb_d <= acc[W-1]; end
    assign dco_out  = acc[W-1];
    assign dco_rise = acc[W-1] & ~msb_d;
endmodule

// ------------------------------------------------------------ fractional-N divider (the "%N" box)
// Programmable down-counter + accumulator (dual-modulus N / N+1).
// Divides by N+1 on accumulator overflow, else by N -> average ratio N + F/2^K.
// N and F are read only at terminal count (glitch-free).
// residue = accumulator value that set the length of the period that JUST ended, i.e. the
// fractional phase debt of the feedback edge the PFD is measuring now (LMS needs exactly this).
module fracn_div #(parameter W = 8, K = 4) (
    input  wire         clk, rst,
    input  wire         ce,                       // one pulse per input (DCO) edge
    input  wire [W-1:0] n_req,                    // integer part (>= 2)
    input  wire [K-1:0] f_req,                    // fractional part, in units of 1/2^K
    output reg          fb_pulse,                 // one pulse every N (or N+1) input edges
    output wire [K-1:0] residue                   // fractional phase debt of the latest fb edge
);
    reg [W-1:0] cnt;
    reg [K-1:0] facc, facc_prev;
    assign residue = facc_prev;
    wire [K:0] fsum = facc + f_req;               // carry = fsum[K]
    always @(posedge clk) begin
        fb_pulse <= 1'b0;
        if (rst) begin cnt <= n_req - 1'b1; facc <= 0; facc_prev <= 0; end
        else if (ce) begin
            if (cnt == 0) begin                   // terminal count
                fb_pulse  <= 1'b1;
                facc_prev <= facc;                // debt of THIS edge (sent to the LMS block)
                facc      <= (f_req == 0) ? {K{1'b0}} : fsum[K-1:0];   // integer mode: no debt
                cnt      <= n_req - 1'b1 + fsum[K];   // reload N-1 or N (=> /N or /N+1)
            end else
                cnt <= cnt - 1'b1;
        end
    end
endmodule

// ------------------------------------------------------------ tri-state PFD + counter TDC
// UP is set by a ref edge, DN by a fb edge, both cleared when both are set (classic PFD).
// While exactly one is set we count system clocks: e = (#UP clocks) - (#DN clocks).
// e > 0 : feedback is late/slow -> speed up the DCO.
module pfd_tdc #(parameter EW = 16) (
    input  wire                 clk, rst,
    input  wire                 ref_p, fb_p,
    output reg  signed [EW-1:0] e,                // phase error in system-clock units
    output reg                  e_valid,
    output reg                  up, dn
);
    reg  signed [EW-1:0] perr;
    wire signed [EW-1:0] step   = (up & ~dn) ? 1 : (dn & ~up) ? -1 : 0;
    wire signed [EW-1:0] perr_n = perr + step;
    wire up_n = up | ref_p;
    wire dn_n = dn | fb_p;
    always @(posedge clk) begin
        e_valid <= 1'b0;
        if (rst) begin up <= 0; dn <= 0; perr <= 0; e <= 0; end
        else if (up_n & dn_n) begin               // both edges seen -> reset PFD, report error
            up <= 0; dn <= 0;
            e <= perr_n; e_valid <= 1'b1; perr <= 0;
        end else begin
            up <= up_n; dn <= dn_n; perr <= perr_n;
        end
    end
endmodule

// ------------------------------------------------------------ perceptron lock detector (AI/ML)
// Features per comparison: x1 = min(|e|,15), x2 = min(|e - e_prev|,15)  (4-bit each)
// score = B + W1*x1 + W2*x2  (weights trained offline in Python: fracn_ml.py)
// locked asserts after LOCK_CNT consecutive positive scores; drops on 2 non-positive scores.
module perceptron_lock #(
    parameter signed [7:0] W1 = -8'sd2, W2 = -8'sd2, B = 8'sd28,   // from fracn_ml.py
    parameter LOCK_CNT = 8,
    parameter EW = 16
)(
    input  wire                 clk, rst,
    input  wire signed [EW-1:0] e,
    input  wire                 e_valid,
    output reg                  locked,
    output reg  signed [11:0]   score
);
    reg signed [EW-1:0] e_prev;
    reg [3:0] good, bad;
    function [3:0] sat4abs(input signed [EW-1:0] v);
        reg [EW-1:0] a; begin a = v[EW-1] ? -v : v; sat4abs = (a > 15) ? 4'd15 : a[3:0]; end
    endfunction
    wire [3:0] x1 = sat4abs(e);
    wire [3:0] x2 = sat4abs(e - e_prev);
    // pipeline stage: register the features first, score them on the next clock
    // (splits one long path in two so the design meets timing at 100 MHz)
    reg  [3:0] x1_r, x2_r;
    reg        v_r;
    always @(posedge clk) begin
        if (rst) begin e_prev <= 0; x1_r <= 0; x2_r <= 0; v_r <= 0; end
        else begin
            v_r <= e_valid;
            if (e_valid) begin x1_r <= x1; x2_r <= x2; e_prev <= e; end
        end
    end
    wire signed [11:0] s = B + W1 * $signed({1'b0, x1_r}) + W2 * $signed({1'b0, x2_r});
    always @(posedge clk) begin
        if (rst) begin good <= 0; bad <= 0; locked <= 0; score <= 0; end
        else if (v_r) begin
            score <= s;
            if (s > 0) begin bad <= 0;  if (good != 4'hF) good <= good + 1; end
            else       begin good <= 0; if (bad  != 4'hF) bad  <= bad + 1;  end
            if (!locked && s > 0  && good >= LOCK_CNT - 1) locked <= 1'b1;
            if ( locked && s <= 0 && bad  >= 1)            locked <= 1'b0;
        end
    end
endmodule

// ------------------------------------------------------------ LMS fractional-spur canceller (learning)
// In fractional-N mode the feedback edge is early/late by (residue/2^K) DCO periods, so the
// raw error e has a large saw-tooth that is NOT a real phase error. We predict it as g*r and
// subtract it. The gain g (sys clocks per DCO period, Q.4) is LEARNT online by sign-data LMS:
//      e_c = e - (g*r) >> (K+4) ;   g <= g + sign(e_c) * (r << MU)
// A larger debt r makes the feedback edge EARLY (e more negative), so g settles at a NEGATIVE
// value: g/16 = -(DCO period in system clocks). MU = 3 -> step = 8*r (in Q.4 units).
module lms_cancel #(parameter K = 4, EW = 16, MU = 3) (
    input  wire                 clk, rst,
    input  wire                 en,               // 1 = learn and cancel, 0 = bypass (g forced to 0)
    input  wire signed [EW-1:0] e,
    input  wire                 e_valid,
    input  wire        [K-1:0]  r,
    output reg  signed [EW-1:0] e_c,
    output reg                  e_c_valid,
    output reg  signed [19:0]   g                 // learnt gain, Q.4
);
    wire signed [31:0]   pred = (g * $signed({1'b0, r})) >>> (K + 4);
    wire signed [EW-1:0] ec_n = e - pred[EW-1:0];
    always @(posedge clk) begin
        e_c_valid <= e_valid;
        if (rst) begin g <= 0; e_c <= 0; end
        else if (e_valid) begin
            e_c <= ec_n;
            if (!en)
                g <= 0;                           // bypass: prediction = 0, so e_c = e
            else if (r != 0)
                g <= ec_n[EW-1] ? g - ($signed({1'b0, r}) <<< MU)
                                : g + ($signed({1'b0, r}) <<< MU);
        end
    end
endmodule

// ------------------------------------------------------------ PI loop filter with gear shifting
// fcw = FCW0 + (e << KP) + (integ >> 4),   integ += (e << KI)
// Unlocked: high gain (fast acquisition). Locked: low gain (low jitter).
// Fractional mode (F != 0) uses a gentler acquisition gain so that the loop does not chase the
// fractional saw-tooth and the LMS block can learn it instead.
module loop_filter #(parameter W = 24, EW = 16,
                     parameter KP_FAST = 4, KI_FAST = 5,     // integer mode, unlocked
                     parameter KP_FRAC = 2, KI_FRAC = 3,     // fractional mode, unlocked
                     parameter KP_SLOW = 2, KI_SLOW = 2) (   // locked (quiet gear)
    input  wire                 clk, rst,
    input  wire signed [EW-1:0] e,
    input  wire                 e_valid,
    input  wire                 locked,
    input  wire                 frac,             // 1 when F != 0
    input  wire        [W-1:0]  fcw0,
    output reg         [W-1:0]  fcw
);
    reg  signed [31:0] integ;
    wire [3:0] kp = locked ? KP_SLOW : (frac ? KP_FRAC : KP_FAST);
    wire [3:0] ki = locked ? KI_SLOW : (frac ? KI_FRAC : KI_FAST);
    wire signed [31:0] ee      = e;
    wire signed [31:0] integ_n = integ + (ee <<< ki);
    wire signed [31:0] f       = $signed({8'd0, fcw0}) + (ee <<< kp) + (integ_n >>> 4);
    always @(posedge clk) begin
        if (rst) begin integ <= 0; fcw <= fcw0; end
        else if (e_valid) begin
            integ <= integ_n;
            fcw   <= (f < 1) ? 1 : f[W-1:0];
        end
    end
endmodule

// ------------------------------------------------------------ top level
module adpll_top #(parameter W = 24, NW = 8, K = 4, REF_DIV = 2000) (
    input  wire          clk,            // system clock (100 MHz on Basys-3 / Nexys A7)
    input  wire          rst,
    input  wire          ref_in,         // external reference clock (used when use_int_ref = 0)
    input  wire          use_int_ref,    // 1 = internal fref = fsys / REF_DIV
    input  wire [NW-1:0] n_req,
    input  wire [K-1:0]  f_req,
    input  wire [W-1:0]  fcw0,           // free-running (centre) frequency word
    input  wire          lms_en,         // 1 = LMS canceller on (normal), 0 = off (baseline)
    output wire          dco_out,        // synthesised clock = (N + F/16) * fref
    output wire          locked,
    output wire signed [15:0] e_mon,     // corrected phase error e_c
    output wire [W-1:0]  fcw_mon,
    output wire          ref_mon,        // the reference actually used (for the scope)
    output wire signed [19:0] g_mon,     // learnt LMS gain (Q.4)        -> UI telemetry
    output wire          ev_mon          // 1-clock pulse per comparison -> UI telemetry
);
    // internal reference: divide-by-REF_DIV (toggle at REF_DIV/2)
    reg [15:0] rc; reg rref;
    always @(posedge clk) if (rst) begin rc <= 0; rref <= 0; end
        else if (rc == REF_DIV/2 - 1) begin rc <= 0; rref <= ~rref; end else rc <= rc + 1;

    wire ref_sel = use_int_ref ? rref : ref_in;
    wire ref_p, dco_rise, fb_p, e_valid, up, dn;
    wire signed [15:0] e;
    wire [W-1:0] fcw;
    wire signed [11:0] score;
    wire [K-1:0] residue;
    wire signed [15:0] e_c;
    wire e_c_valid;
    wire signed [19:0] g;

    edge_det u_ed (.clk(clk), .rst(rst), .sig(ref_sel), .rise(ref_p));
    dco #(W) u_dco (.clk(clk), .rst(rst), .fcw(fcw), .dco_out(dco_out), .dco_rise(dco_rise));
    fracn_div #(NW, K) u_div (.clk(clk), .rst(rst), .ce(dco_rise), .n_req(n_req), .f_req(f_req),
                              .fb_pulse(fb_p), .residue(residue));
    pfd_tdc u_pfd (.clk(clk), .rst(rst), .ref_p(ref_p), .fb_p(fb_p), .e(e), .e_valid(e_valid),
                   .up(up), .dn(dn));
    lms_cancel #(.K(K)) u_lms (.clk(clk), .rst(rst), .en(lms_en), .e(e), .e_valid(e_valid),
                   .r(residue), .e_c(e_c), .e_c_valid(e_c_valid), .g(g));
    perceptron_lock u_lock (.clk(clk), .rst(rst), .e(e_c), .e_valid(e_c_valid),
                            .locked(locked), .score(score));
    loop_filter #(W) u_lf (.clk(clk), .rst(rst), .e(e_c), .e_valid(e_c_valid), .locked(locked),
                           .frac(|f_req), .fcw0(fcw0), .fcw(fcw));

    assign e_mon   = e_c;
    assign fcw_mon = fcw;
    assign ref_mon = ref_sel;
    assign g_mon   = g;
    assign ev_mon  = e_c_valid;
endmodule
