// basys3_top.v -- board wrapper for Digilent Basys-3 (Artix-7 XC7A35T, 100 MHz clock).
// SW[7:0]  = N (integer divide ratio, use 2..255)      SW[11:8] = F (fraction, F/16)
// SW[14]   = 1: LMS canceller OFF (g held at 0) to show the "without ML" baseline
// SW[15]   = 1: use external reference on JA3 instead of the internal 50 kHz reference
// BTNC     = reset
// LED[0]   = locked (perceptron lock detector)
// LED[15:1]= measured output frequency in kHz (binary), updated every 1 ms
// JA1      = synthesised clock dco_out (scope probe)    JA2 = reference clock
// UART TX  = telemetry packet every 1 ms, 460800 baud 8N1, over the USB cable (PROG/UART port)
module basys3_top #(parameter GATE = 100_000,        // clocks per 1 ms gate at 100 MHz
                    parameter CLKS_PER_BIT = 217) (  // 100 MHz / 460800 baud
    input  wire        clk,
    input  wire        btnC,
    input  wire [15:0] sw,
    output wire [15:0] led,
    output wire [1:0]  ja_out,     // JA1, JA2
    input  wire        ja_ref,     // JA3
    output wire        uart_txd    // to the PC (USB-UART bridge)
);
    // ---- synchronise the push button and switches to the 100 MHz clock (2 flip-flops each)
    reg [16:0] sync1 = 0, sync2 = 0;   // '= 0' sets the power-up value on the FPGA
    always @(posedge clk) begin sync1 <= {btnC, sw}; sync2 <= sync1; end
    wire        rst      = sync2[16];
    wire [15:0] sw_s     = sync2[15:0];
    wire [7:0]  n_sw     = sw_s[7:0];
    wire [3:0]  f_sw     = sw_s[11:8];
    wire        lms_freeze = sw_s[14];

    wire dco_out, locked, ref_mon, ev;
    wire signed [15:0] e;
    wire signed [19:0] g;
    wire [23:0] fcw;
    adpll_top #(.REF_DIV(2000)) u_pll (
        .clk(clk), .rst(rst), .ref_in(ja_ref), .use_int_ref(~sw_s[15]),
        .n_req(n_sw), .f_req(f_sw), .fcw0(24'd67109),        // centre ~400 kHz
        .lms_en(~lms_freeze),                                // SW[14] up = LMS off
        .dco_out(dco_out), .locked(locked), .e_mon(e), .fcw_mon(fcw), .ref_mon(ref_mon),
        .g_mon(g), .ev_mon(ev));

    // ---- frequency meter: count DCO rising edges in a 1 ms gate -> kHz
    reg [16:0] gate; reg [14:0] cnt, khz; reg d; reg tick;
    always @(posedge clk) begin
        d <= dco_out; tick <= 1'b0;
        if (rst) begin gate <= 0; cnt <= 0; khz <= 0; end
        else if (gate == GATE - 1) begin gate <= 0; khz <= cnt; cnt <= 0; tick <= 1'b1; end
        else begin gate <= gate + 1'b1; if (dco_out & ~d) cnt <= cnt + 1'b1; end
    end

    telemetry #(CLKS_PER_BIT) u_tel (.clk(clk), .rst(rst), .tick(tick), .e_c(e), .ev(ev),
        .fcw(fcw), .g(g), .khz(khz), .n(n_sw), .f(f_sw), .locked(locked),
        .lms_off(lms_freeze), .tx(uart_txd));

    assign led    = {khz, locked};
    assign ja_out = {ref_mon, dco_out};
endmodule
