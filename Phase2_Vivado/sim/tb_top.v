`timescale 1ns/1ps
// Board-level test of basys3_top INCLUDING the UART telemetry that the UI reads.
// It decodes the serial line exactly like the PC does, checks sync + checksum, prints each
// packet, and writes the raw bytes to uart_bytes.txt (one hex byte per line) so the UI can
// replay them:  python fracn_ui.py --replay-bytes uart_bytes.txt
// Script: 0-8 ms N=8 F=0 (400 kHz) | 8-16 ms N=10 (500 kHz) | 16-26 ms N=8 F=8 (425 kHz)
//         | 26-34 ms SW14=1 (LMS off) | 34-44 ms LMS on again | 44-56 ms N=12 F=5 (615.625 kHz)
module tb_top;
    reg clk = 0; always #5 clk = ~clk;
    reg btnC = 1;
    reg [15:0] sw = 16'h0008;                      // N = 8, F = 0
    wire [15:0] led; wire [1:0] ja; wire tx;
    basys3_top dut (.clk(clk), .btnC(btnC), .sw(sw), .led(led), .ja_out(ja), .ja_ref(1'b0), .uart_txd(tx));

    // ---------------- UART receiver model (460800 baud -> 2170 ns per bit)
    localparam real BIT = 1e9 / 460800.0;
    reg [7:0] b; integer i, fd, nbytes = 0;
    reg [7:0] pkt [0:19]; integer pi = 0, good = 0, bad = 0;
    reg [7:0] x; integer k;
    initial fd = $fopen("uart_bytes.txt");
    always begin
        @(negedge tx);                             // start bit
        #(BIT * 1.5);                              // middle of bit 0
        for (i = 0; i < 8; i = i + 1) begin b[i] = tx; #(BIT); end
        $fdisplay(fd, "%02x", b); nbytes = nbytes + 1;
        // packet framing
        if (pi == 0 && b != 8'hA5) pi = 0;
        else if (pi == 1 && b != 8'h5A) pi = (b == 8'hA5) ? 1 : 0;
        else begin
            pkt[pi] = b; pi = pi + 1;
            if (pi == 20) begin
                x = 0; for (k = 2; k < 19; k = k + 1) x = x ^ pkt[k];
                if (x == pkt[19]) begin
                    good = good + 1;
                    $display({"%6.2f ms pkt%0d N=%0d F=%0d locked=%0d lms_off=%0d khz=%0d",
                              " e_c=%0d emax=%0d fcw=%0d g=%0d lock_cmp=%0d"},
                        $realtime / 1e6, pkt[18], pkt[14], pkt[15][3:0], pkt[15][7], pkt[15][6],
                        {pkt[12], pkt[13]},
                        $signed({pkt[2], pkt[3]}), {pkt[4], pkt[5]}, {pkt[6], pkt[7], pkt[8]},
                        $signed({pkt[9], pkt[10], pkt[11]}), {pkt[16], pkt[17]});
                end else bad = bad + 1;
                pi = 0;
            end
        end
        if (pi == 0 && b == 8'hA5) begin pkt[0] = b; pi = 1; end
        #(BIT * 0.4);
    end

    initial begin
        #200 btnC = 0;
        #8_000_000  sw = 16'h000A;                 // N = 10        -> 500 kHz
        #8_000_000  sw = 16'h0808;                 // N = 8, F = 8  -> 425 kHz
        #10_000_000 sw = 16'h4808;                 // SW14 = 1 : LMS off
        #8_000_000  sw = 16'h0808;                 // LMS on again
        #10_000_000 sw = 16'h050C;                 // N = 12, F = 5 -> 615.625 kHz
        #12_000_000;
        $display("packets OK = %0d, bad checksum = %0d, bytes = %0d", good, bad, nbytes);
        if (good >= 54 && bad == 0) $display("UART TELEMETRY TEST PASSED");
        else                        $display("UART TELEMETRY TEST FAILED");
        $fclose(fd); $finish;
    end
endmodule
