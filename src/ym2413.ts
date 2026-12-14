import type { StateReader, StateWriter } from "./state.js";

/*! YM2413 patch data and synthesis adapted from emu2413 cfcf038.
The MIT License (MIT)

Copyright (c) 2001-2019 Mitsutaka Okazaki
Copyright (C) 2026 Mitsutaka Okazaki

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Each patch is laid out like the eight programmable instrument registers.
const presets = [
    [0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00], // 0: User
    [0x71,0x61,0x1e,0x17,0xd0,0x78,0x00,0x17], // 1: Violin
    [0x13,0x41,0x1a,0x0d,0xd8,0xf7,0x23,0x13], // 2: Guitar
    [0x13,0x01,0x99,0x00,0xf2,0xc4,0x21,0x23], // 3: Piano
    [0x11,0x61,0x0e,0x07,0x8d,0x64,0x70,0x27], // 4: Flute
    [0x32,0x21,0x1e,0x06,0xe1,0x76,0x01,0x28], // 5: Clarinet
    [0x31,0x22,0x16,0x05,0xe0,0x71,0x00,0x18], // 6: Oboe
    [0x21,0x61,0x1d,0x07,0x82,0x81,0x11,0x07], // 7: Trumpet
    [0x33,0x21,0x2d,0x13,0xb0,0x70,0x00,0x07], // 8: Organ
    [0x61,0x61,0x1b,0x06,0x64,0x65,0x10,0x17], // 9: Horn
    [0x41,0x61,0x0b,0x18,0x85,0xf0,0x81,0x07], // A: Synthesizer
    [0x33,0x01,0x83,0x11,0xea,0xef,0x10,0x04], // B: Harpsichord
    [0x17,0xc1,0x24,0x07,0xf8,0xf8,0x22,0x12], // C: Vibraphone
    [0x61,0x50,0x0c,0x05,0xd2,0xf5,0x40,0x42], // D: Synthsizer Bass
    [0x01,0x01,0x55,0x03,0xe9,0x90,0x03,0x02], // E: Acoustic Bass
    [0x41,0x41,0x89,0x03,0xf1,0xe4,0xc0,0x13], // F: Electric Guitar
    [0x01,0x01,0x18,0x0f,0xdf,0xf8,0x6a,0x6d], // R: Bass Drum (from VRC7)
    [0x01,0x01,0x00,0x00,0xc8,0xd8,0xa7,0x68], // R: High-Hat(M) / Snare Drum(C) (from VRC7)
    [0x05,0x01,0x00,0x00,0xf8,0xaa,0x59,0x55], // R: Tom-tom(M) / Top Cymbal(C) (from VRC7)
];
const multiples = [1,2,4,6,8,10,12,14,16,18,20,20,24,24,30,30];
const keyLevels = [0,18,24,27.75,30,32.25,33.75,35.25,36,37.5,38.25,39,39.75,40.5,41.25,42];
const steps = [0xaa, 0xba, 0xee, 0xfe];
const wave = Int16Array.from({length:1024}, (_, i) => Math.round(4095 * Math.sin((i + 0.5) * Math.PI / 512)));
const gain = Float64Array.from({length:128}, (_, i) => 2 ** (-i / 16));
const enum Stage { Damp, Attack, Decay, Sustain, Release }

class Operator {
    phase = 0;
    stage = Stage.Release;
    attenuation = 127;
    keyed = false;
    previous = 0;
    output = 0;

    key(on: boolean) {
        if (this.keyed === on) return;
        this.keyed = on;
        this.stage = on ? Stage.Damp : Stage.Release;
    }

    // Envelope levels are attenuation in 0.375 dB steps. The two low rate
    // bits select an eight-step pattern, the upper bits divide the clock.
    private envelope(counter: number, flags: number, ad: number, sr: number, scale: number, sustain: boolean) {
        const attack = ad >> 4;
        const target = sr >> 4;
        let rate: number;
        switch (this.stage) {
            case Stage.Damp: rate = 12; break;
            case Stage.Attack: rate = attack; break;
            case Stage.Decay:
                if ((this.attenuation >> 3) === target) { this.stage = Stage.Sustain; return; }
                rate = ad & 15;
                break;
            case Stage.Sustain: rate = (flags & 32) ? 0 : sr & 15; break;
            case Stage.Release: rate = sustain ? 5 : flags & 32 ? sr & 15 : 7; break;
        }
        if (!rate) return;
        const high = Math.min(15, rate + (scale >> 2));
        const shift = Math.max(0, 13 - high);
        const mask = (1 << shift) - 1;
        const pattern = steps[scale & 3];
        if (this.stage === Stage.Attack) {
            if (counter & mask & ~3) return;
            const index = high >= 12 ? (counter & 12) >> 1 : (counter >> shift) & 7;
            const bit = (pattern >> index) & 1;
            const change = high >= 12 ? 16 - high - bit : bit * 4;
            if (change) this.attenuation -= (this.attenuation >> change) + 1;
            if (this.attenuation <= 0) {
                this.stage = Stage.Decay;
                this.attenuation = 0;
            }
        } else if (!(counter & mask)) {
            let index = (counter >> shift) & 7;
            if (high === 13) index = ((counter & 12) >> 1) | (counter & 1);
            if (high === 14) index = (counter & 12) >> 1;
            const delta = high === 15 ? 2 : ((pattern >> index) & 1) + (high === 14 ? 1 : 0);
            this.attenuation = Math.min(127, this.attenuation + delta);
            if (this.stage === Stage.Damp && this.attenuation >= 123) {
                this.phase = 0;
                this.stage = Stage.Attack;
                if (attack + (scale >> 2) >= 15) {
                    this.stage = Stage.Decay;
                    this.attenuation = 0;
                }
            }
        }
    }

    clock(counter: number, patch: ArrayLike<number>, side: number, pitch: number, level: number,
          offset: number, percussionPhase = -1) {
        const flags = patch[side];
        const block = (pitch >> 9) & 7;
        const fnum = pitch & 511;
        const scale = flags & 16 ? (pitch >> 8) & 15 : block >> 1;
        this.envelope(counter, flags, patch[4+side], patch[6+side], scale, Boolean(pitch & 0x2000));
        let pm = 0;
        if (flags & 64) {
            const step = (counter >> 10) & 7;
            const depth = fnum >> 6;
            pm = (step & 1 ? depth >> 1 : step & 2 ? depth : 0) * (step >= 4 ? -1 : 1);
        }
        const increment = (((2 * fnum + pm) * multiples[flags & 15]) << block) >> 2;
        this.phase = (this.phase + increment) & 0x7ffff;
        const angle = percussionPhase >= 0 ? percussionPhase : ((this.phase >> 9) + offset) & 1023;
        this.previous = this.output;
        this.output = 0;
        if (this.attenuation >= 124 || ((patch[3] & (8 << side)) && angle >= 512)) return 0;
        const kl = patch[2+side] >> 6;
        if (kl) {
            const base = Math.max(0, keyLevels[fnum >> 5] - 6 * (7 - block));
            level += Math.floor((base >> (3 - kl)) / 0.375);
        }
        if (flags & 128) {
            const t = (counter >> 6) % 210;
            level += Math.min(t, 210 - t) >> 3;
        }
        this.output = Math.trunc(wave[angle] * gain[Math.min(127, this.attenuation + level)]);
        return this.output;
    }
}

/** One synthesis tick per 72 CPU clocks. The PSG integrates both sources
 * on its existing 48 kHz timeline, including writes between sample edges. */
export class YM2413 {
    private readonly regs = new Uint8Array(64);
    private readonly operators = Array.from({length:18}, () => new Operator());
    private address = 0;
    private counter = 0;
    private noise = 1;
    control = 0;
    output = 0;

    getState() {
        return { control:this.control, address:this.address, registers:[...this.regs], ticks:this.counter };
    }

    write(port: number, value: number) {
        if (port === 0xf0) { this.address = value & 63; return; }
        if (port === 0xf2) { this.control = value & 3; return; }
        let index = this.address;
        if (index >= 0x10 && (index & 15) >= 9) index -= 9;
        this.regs[index] = value;
        if (index !== 14 && (index < 0x20 || index > 0x28)) return;
        const rhythm = this.regs[14];
        for (let ch = 0; ch < 9; ch++) {
            const drum = ch >= 6 && (rhythm & 32);
            const key = Boolean(this.regs[0x20+ch] & 16);
            this.operators[ch*2].key(drum ? Boolean(rhythm & [16,1,4][ch-6]) : key);
            this.operators[ch*2+1].key(drum ? Boolean(rhythm & [16,8,2][ch-6]) : key);
        }
    }

    clock() {
        this.counter++;
        const rhythm = this.regs[14] & 32;
        const hat = this.operators[14].phase >> 9;
        const cym = this.operators[17].phase >> 9;
        const metallic = ((hat >> 2 ^ hat >> 7) | (hat >> 3 ^ cym >> 5) | (cym >> 3 ^ cym >> 5)) & 1;
        let sum = 0;
        for (let ch = 0; ch < 9; ch++) {
            const drum = rhythm && ch >= 6;
            const pitch = this.regs[ch+0x10] | (this.regs[ch+0x20] << 8);
            const level = this.regs[ch+0x30];
            const instrument = drum ? ch + 10 : level >> 4;
            const patch = instrument ? presets[instrument] : this.regs;
            const mod = this.operators[2*ch];
            const carrier = this.operators[2*ch+1];
            const volume = (level & 15) * 8;
            if (drum && ch >= 7) {
                const noise = this.noise & 1;
                const hh = metallic ? (noise ? 720 : 564) : (noise ? 52 : 208);
                const snare = carrier.phase & (256 << 9) ? (noise ? 768 : 512) : (noise ? 0 : 256);
                sum += mod.clock(this.counter, patch, 0, pitch, (level >> 4)*8, 0, ch === 7 ? hh : -1);
                sum += carrier.clock(this.counter, patch, 1, pitch, volume, 0, ch === 7 ? snare : metallic ? 768 : 256);
            } else {
                const fb = patch[3] & 7;
                const feedback = fb ? (mod.previous + mod.output) >> (9 - fb) : 0;
                const phase = mod.clock(this.counter, patch, 0, pitch, (patch[2] & 63)*2, feedback);
                const tone = carrier.clock(this.counter, patch, 1, pitch, volume, phase & ~1);
                sum += drum ? tone : -tone >> 1;
            }
        }
        for (let i = 0; i < 18; i++) this.noise = (this.noise ^ (this.noise & 1 ? 0x800200 : 0)) >> 1;
        this.output = sum;
    }

    writeState(out: StateWriter) {
        out.bytes(this.regs);
        out.byte(this.control);
        out.byte(this.address);
        out.number(this.counter);
        out.number(this.noise);
        out.number(this.output);
        for (const op of this.operators) {
            out.number(op.phase);
            out.byte(op.stage);
            out.byte(op.attenuation);
            out.flag(op.keyed);
            out.number(op.previous);
            out.number(op.output);
        }
    }

    readState(input: StateReader) {
        input.bytes(this.regs);
        this.control = input.byte(3);
        this.address = input.byte(63);
        this.counter = input.integer(0, 2 ** 49);
        this.noise = input.integer(1, 0x7fffff);
        this.output = input.integer(-40960, 40960);
        for (const op of this.operators) {
            op.phase = input.integer(0, 0x7ffff);
            op.stage = input.byte(Stage.Release);
            op.attenuation = input.byte(127);
            op.keyed = input.flag();
            op.previous = input.integer(-4095,4095);
            op.output = input.integer(-4095,4095);
        }
    }
}
