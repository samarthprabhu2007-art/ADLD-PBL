// uart_tx.v -- 8N1 UART transmitter (1 start bit, 8 data bits LSB first, 1 stop bit).
// CLKS_PER_BIT = f_clk / baud.  100 MHz / 460800 baud = 217.
module uart_tx #(parameter CLKS_PER_BIT = 217) (
    input  wire       clk, rst,
    input  wire       start,        // 1-clock pulse: send 'data'
    input  wire [7:0] data,
    output reg        tx,           // serial line, idles high
    output wire       busy
);
    reg [15:0] clk_cnt;             // counts clocks inside one bit
    reg [3:0]  bit_idx;             // 0 = start bit, 1..8 = data, 9 = stop
    reg [9:0]  shreg;               // {stop, data[7:0], start}
    reg        active;
    assign busy = active;
    always @(posedge clk) begin
        if (rst) begin tx <= 1'b1; active <= 1'b0; clk_cnt <= 0; bit_idx <= 0; end
        else if (!active) begin
            tx <= 1'b1;
            if (start) begin shreg <= {1'b1, data, 1'b0}; active <= 1'b1; clk_cnt <= 0; bit_idx <= 0; end
        end else begin
            tx <= shreg[bit_idx];
            if (clk_cnt == CLKS_PER_BIT - 1) begin
                clk_cnt <= 0;
                if (bit_idx == 4'd9) active <= 1'b0;
                else                 bit_idx <= bit_idx + 1'b1;
            end else clk_cnt <= clk_cnt + 1'b1;
        end
    end
endmodule
