# Demo guide

## What we built

A clock synthesizer. You choose a number on the switches, and the chip makes a clock that many times faster than a 50 kHz reference.

**Output frequency = (N + F/16) x 50 kHz**

## What happens inside, step by step

1. **Switches** give N (switches 1 to 8) and F (switches 9 to 12).
2. **The reference** is a steady 50 kHz beat, made from the 50 MHz clock on the board.
3. **Compare.** The output is divided by N + F/16 and timed against the reference.
4. **Learn.** A fraction causes a regular wobble. The LMS block learns its size and removes it. This is machine learning on the chip.
5. **Correct.** The leftover error makes the output a little faster or slower.
6. **Decide.** A small perceptron, trained in Python, decides whether the loop is locked and turns on LED 1.
7. **Report.** The chip sends its state over USB 1,000 times a second. The dashboard draws it on the digital twin.

## Before the demo

1. Connect the board by USB and switch it on.
2. In Vivado: Open Hardware Manager, Open Target, Auto Connect, Program Device, choose `ADLDSEE.bit`. Wait for the DONE light.
3. Double-click `Start_dashboard.bat`. Keep its black window open.
4. Check that the page says "Live from your board".

## The demo

Hold the board with the switches at the top. Count from the left. Down, towards the LEDs, is ON. After each change, press the middle button of the five.

| Step | Switches ON | Expected | LEDs ON |
| --- | --- | --- | --- |
| 1 | 4 | 400 kHz | 1, 6, 9, 10 |
| 2 | 2, 4 | 500 kHz | 1, 4, 6, 7, 8, 9, 10 |
| 3 | 4, 12 | 425 kHz | 1, 2, 5, 7, 9, 10 |
| 4 | 3, 4, 9, 11 | 615.625 kHz | 1, 5, 7, 8, 11 for 616. For 615: 1, 2, 3, 4, 7, 8, 11 |
| 5 | 4, 12, 15 | 425 kHz, not locked | 2, 5, 7, 9, 10. LED 1 stays off |
| 6 | none | 12,800 kHz | 1, 11, 14, 15. A reading of 12,799 is also right and lights more LEDs |

LED 1 means locked. LEDs 2 to 16 are worth 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 and so on, in kHz. Add up the lit ones to get the frequency.

Keep switch 16 off. It selects an outside reference that is not connected. Switches 13 and 14 do nothing.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| No data, DONE light off | Program `ADLDSEE.bit` again. The chip forgets it when power is lost |
| No data, DONE light on | Let go of the middle button and check the USB cable |
| Port used by another program | Close PuTTY, Tera Term or any other serial monitor |
| Not locked | Press the middle button once and check that switch 16 is off |
| Board not available at all | Click Practice. It simulates the same design |
