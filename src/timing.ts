// Export consoles in 192-line Mode 4. Use the same timing selection for the
// beam, sound integration and browser pacing. The region nibble cannot pick it.
export const clocks = {
    ntsc: { cpuHz: 3579545, lines: 262, lastLinear: 0xda },
    pal:  { cpuHz: 3546893, lines: 313, lastLinear: 0xf2 }
} as const;

export type Timing = keyof typeof clocks;
export type Revision = "sms1" | "sms2";
