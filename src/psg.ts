import type { StateReader, StateWriter } from "./state.js";
import { YM2413 } from "./ym2413.js";
import { clocks, type Timing } from "./timing.js";

// Sega SN76489-family PSG. One internal clock per 16 CPU T-states.
export const CPU_HZ = clocks.ntsc.cpuHz;
export const SAMPLE_RATE = 48000;
const levels = Int16Array.from({ length: 16 }, (_, n) => n === 15 ? 0 : Math.round(32767 * 10 ** (-n / 10)));

export class PSG {
    private readonly cpuHz: number;
    private readonly fullScale: number;

    private readonly fm?: YM2413;

    constructor(timing: Timing = "ntsc", fm = false) {
        if (fm) this.fm = new YM2413();
        this.cpuHz = clocks[timing].cpuHz;
        this.fullScale = 4 * 32767 * this.cpuHz;
    }

    private readonly periods = new Uint16Array(3);
    private readonly counters = new Uint16Array(3);
    private readonly outputs = new Uint8Array(3);
    private readonly attenuation = new Uint8Array(4).fill(15);
    private latch = 0;
    private noise = 0;
    private noiseCounter = 32;
    private shift = 0x8000;
    private noiseOutput = 0;
    private time = 0;
    private phase = 0;
    private area = 0;
    private level = 0;
    // Bound storage even for long-running headless clients that never drain audio.
    private readonly samples = new Float32Array(SAMPLE_RATE);
    private cursor = 0;
    private queued = 0;

    getState() {
        return {
            ...(this.fm ? { fm:this.fm.getState() } : {}),
            tStates: this.time, latch: this.latch, periods: [...this.periods],
            counters: [...this.counters], outputs: [...this.outputs], attenuation: [...this.attenuation],
            noise: this.noise, noiseCounter: this.noiseCounter, shift: this.shift,
            noiseOutput: this.noiseOutput, phase: this.phase, queued: this.queued
        };
    }

    writeState(out: StateWriter) {
        for (const n of this.periods) out.word(n);
        for (const n of this.counters) out.word(n);
        out.bytes(this.outputs);
        out.bytes(this.attenuation);
        out.byte(this.latch);
        out.byte(this.noise);
        out.word(this.noiseCounter);
        out.word(this.shift);
        out.byte(this.noiseOutput);
        out.number(this.phase);
        out.number(this.area);
        this.fm?.writeState(out);
        // Serialize pending samples in playback order, independent of ring position.
        out.word(this.queued);
        const start = this.cursor + this.samples.length - this.queued;
        for (let i = 0; i < this.queued; i++) out.sample(this.samples[(start + i) % this.samples.length]);
    }

    readState(input: StateReader, tStates: number) {
        this.time = tStates;
        for (const array of [this.periods, this.counters]) {
            for (let i = 0; i < array.length; i++) array[i] = input.word(1023);
        }
        for (let i = 0; i < 3; i++) this.outputs[i] = input.byte(1);
        for (let i = 0; i < 4; i++) this.attenuation[i] = input.byte(15);
        this.latch = input.byte(7);
        this.noise = input.byte(7);
        this.noiseCounter = input.word(256);
        if (!this.noiseCounter) throw new Error("Invalid noise counter");
        this.shift = input.word();
        this.noiseOutput = input.byte(1);
        this.phase = input.integer(0, this.cpuHz - 1);
        this.area = input.integer(-this.fullScale, this.fullScale);
        this.fm?.readState(input);
        this.queued = input.word(this.samples.length);
        this.cursor = this.queued % this.samples.length;
        for (let i = 0; i < this.queued; i++) this.samples[i] = input.sample();
        this.mix();
    }

    write(value: number, tState: number): void {
        this.advanceTo(tState);
        const select = value & 0x80;
        if (select) this.latch = (value >> 4) & 7;
        const channel = this.latch >> 1;
        if (this.latch & 1) {
            this.attenuation[channel] = value & 15;
        } else if (channel === 3) {
            this.noise = value & 7;
            this.shift = 0x8000;
            this.noiseOutput = 0;
            this.noiseCounter = 32 << (value & 3);
        } else {
            const old = this.periods[channel];
            this.periods[channel] = select
                ? (old & 0x3f0) | (value & 15)
                : (old & 15) | ((value & 63) << 4);
        }
        this.mix();
    }

    get fmControl() { return this.fm?.control; }

    writeFM(port: number, value: number, tState: number): void {
        if (!this.fm) return;
        this.advanceTo(tState);
        this.fm.write(port, value);
        this.mix();
    }

    private mix(): void {
        let sum = (this.noiseOutput ? 1 : -1) * levels[this.attenuation[3]];
        for (let c = 0; c < 3; c++) {
            const positive = this.periods[c] <= 1 || this.outputs[c];
            sum += (positive ? 1 : -1) * levels[this.attenuation[c]];
        }
        if (this.fm) {
            const mode = this.fm.control;
            if (mode === 1 || mode === 2) sum = 0;
            if (mode & 1) sum = Math.max(-131068, Math.min(131068, sum + 4 * this.fm.output));
        }
        this.level = sum;
    }

    private clock(): void {
        let shiftNoise = false;
        const linked = (this.noise & 3) === 3;
        for (let c = 0; c < 3; c++) {
            if (this.counters[c] > 1) {
                this.counters[c]--;
            } else {
                this.counters[c] = this.periods[c];
                this.outputs[c] ^= 1;
                if (c === 2 && linked && this.outputs[c]) shiftNoise = true;
            }
        }
        if (!linked && --this.noiseCounter === 0) {
            this.noiseCounter = 32 << (this.noise & 3);
            shiftNoise = true;
        }
        if (shiftNoise) {
            this.noiseOutput = this.shift & 1;
            const feedback = this.noiseOutput ^ (this.noise & 4 ? (this.shift >> 3) & 1 : 0);
            this.shift = (this.shift >> 1) | (feedback << 15);
        }
        this.mix();
    }

    // Integrate the piecewise constant output. One T-state is SAMPLE_RATE
    // units wide and one sample is cpuHz units wide, so phase stays integral.
    advanceTo(tState: number): void {
        if (tState < this.time) throw new RangeError("PSG time cannot run backwards");
        while (this.time < tState) {
            let step = Math.min(tState - this.time, 16 - (this.time & 15));
            if (this.fm) step = Math.min(step, 72 - this.time % 72);
            let units = step * SAMPLE_RATE;
            if (this.phase + units >= this.cpuHz) {
                const end = this.cpuHz - this.phase;
                this.samples[this.cursor] = (this.area + this.level * end) / this.fullScale;
                this.cursor = (this.cursor + 1) % this.samples.length;
                if (this.queued < this.samples.length) this.queued++;
                units -= end;
                this.area = this.phase = 0;
            }
            this.area += units * this.level;
            this.phase += units;
            this.time += step;
            if (this.fm && !(this.time % 72)) {
                this.fm.clock();
                this.mix();
            }
            if (!(this.time & 15)) this.clock();
        }
    }

    drain(): Float32Array {
        const result = new Float32Array(this.queued);
        const start = (this.cursor + this.samples.length - this.queued) % this.samples.length;
        const first = Math.min(this.samples.length - start, this.queued);
        result.set(this.samples.subarray(start, start + first));
        if (first < this.queued) result.set(this.samples.subarray(0, this.queued - first), first);
        this.queued = 0;
        return result;
    }
}
