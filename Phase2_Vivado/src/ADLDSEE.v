// ADLDSEE.v -- top level / board wrapper for the EDGE Artix 7 board (XC7A50T-1FTG256C, 50 MHz clock).
// The design was written for a 100 MHz clock, so an MMCM (clock manager inside the FPGA)
// turns 50 MHz into 100 MHz, then the unchanged basys3_top logic runs on it.
//   50 MHz x 20 = 1000 MHz (VCO, must be 600..1200 MHz)   1000 MHz / 10 = 100 MHz
module ADLDSEE (
    input  wire        clk,        // 50 MHz oscillator, pin N11
    input  wire        pb_c,       // centre push button = reset (pressed = 1)
    input  wire [15:0] sw,
    output wire [15:0] led,
    output wire        uart_txd,   // to the PC over the USB cable
    output wire [1:0]  j11_out,    // J11 pin 5 = f_out, pin 6 = reference (scope)
    input  wire        j11_ref     // J11 pin 7 = external reference input
);
    wire clk_fb, clk100_raw, clk100, mmcm_locked;
    MMCME2_BASE #(
        .CLKIN1_PERIOD(20.0),          // 50 MHz in
        .CLKFBOUT_MULT_F(20.0),        // VCO = 1000 MHz
        .CLKOUT0_DIVIDE_F(10.0),       // 100 MHz out
        .DIVCLK_DIVIDE(1)
    ) u_mmcm (
        .CLKIN1(clk), .CLKFBIN(clk_fb), .CLKFBOUT(clk_fb),
        .CLKOUT0(clk100_raw), .LOCKED(mmcm_locked),
        .RST(1'b0), .PWRDWN(1'b0),
        .CLKOUT0B(), .CLKOUT1(), .CLKOUT1B(), .CLKOUT2(), .CLKOUT2B(), .CLKOUT3(), .CLKOUT3B(),
        .CLKOUT4(), .CLKOUT5(), .CLKOUT6(), .CLKFBOUTB()
    );
    BUFG u_bufg (.I(clk100_raw), .O(clk100));

    // hold the design in reset until the 100 MHz clock is stable
    basys3_top u_core (
        .clk(clk100), .btnC(pb_c | ~mmcm_locked), .sw(sw), .led(led),
        .ja_out(j11_out), .ja_ref(j11_ref), .uart_txd(uart_txd));
endmodule
