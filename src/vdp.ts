import type { StateReader, StateWriter } from "./state.js";
import { clocks, type Revision, type Timing } from "./timing.js";

// Export SMS, 192-line Mode 4. The shared clock has six ticks per CPU
// T-state and four per dot. A scanline starts 47 dots before visible x=0.
export const WIDTH = 256;
export const HEIGHT = 192;
export const LINE_TICKS = 342 * 4;
export const FRAME_TICKS = LINE_TICKS * clocks.ntsc.lines;
const LEFT = 47 * 4;
// SMS1 timing references and the measured diagnostic results are in TECHNICAL.md.
const SCROLL = 21 * 4;
const VCOUNT = 23 * 4;
const FLAGS = 24 * 4;
const LINE_COUNT = 26 * 4;
const COLLISION = 59 * 4;
// Effective setup time for the CPU's instruction-boundary IRQ sample.
const IRQ_SETUP = 10;

export class VDP {
    private readonly clock;
    private readonly sms2: boolean;
    readonly ticksPerFrame: number;

    constructor(timing: Timing = "ntsc", revision: Revision = "sms1") {
        this.clock = clocks[timing];
        this.sms2 = revision === "sms2";
        this.ticksPerFrame = this.clock.lines * LINE_TICKS;
    }

    private get scanline(): number {
        return this.line <= this.clock.lastLinear ? this.line : this.line - (this.clock.lines - 256);
    }

    private readonly vram = new Uint8Array(0x4000);
    private readonly cram = new Uint8Array(32);
    private readonly reg = new Uint8Array(11);
    private address = 0;
    private second = false;
    private code = 0;
    private buffer = 0;

    private status = 0;
    private linePending = false;
    private frameIRQAt = Infinity;
    private lineIRQAt = Infinity;
    private lineCounter = 0;
    private horizontal = 0;
    private vertical = 0xff;
    private xScroll = 0;
    private yScroll = 0;
    private line = 0;
    private phase = 0;
    private frames = 0;
    private drawing = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    private complete = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    private readonly sprites = new Uint8Array(WIDTH);
    private readonly selected = new Uint8Array(8);
    private readonly collisions = new Uint8Array(WIDTH);
    private hasCollisions = false;
    private displaySeen = false;
    private visible = false;

    get frameNumber(): number { return this.frames; }
    get frameTicks(): number { return this.frames * this.ticksPerFrame; }
    get ticks(): number { return this.frameTicks + this.line * LINE_TICKS + this.phase; }
    get hCounter(): number { return this.horizontal; }
    get vCounter(): number { return this.vertical; }
    get irq(): boolean {
        return Boolean(((this.reg[1] & 0x20) && this.ticks >= this.frameIRQAt)
            || ((this.reg[0] & 0x10) && this.ticks >= this.lineIRQAt));
    }

    getState() {
        return {
            frame: this.frames, frameTicks: this.frameTicks, ticks: this.ticks, line: this.line,
            dot: this.phase >> 2, vCounter: this.vertical, hCounter: this.horizontal,
            status: this.status, lineCounter: this.lineCounter, linePending: this.linePending,
            framePending: Boolean(this.status & 0x80), irq: this.irq, address: this.address,
            commandPending: this.second, code: this.code, buffer: this.buffer, registers: [...this.reg]
        };
    }

    /** The RGBA view stays valid until the next completed frame. */
    getFrame() {
        return { number: this.frames, ticks: this.frameTicks, visible: this.visible, pixels: this.complete };
    }

    writeState(out: StateWriter) {
        out.bytes(this.vram);
        out.bytes(this.cram);
        out.bytes(this.reg);
        out.word(this.address);
        out.flag(this.second);
        out.byte(this.code);
        out.byte(this.buffer);
        out.byte(this.status);
        out.flag(this.linePending);
        if (this.status & 0x80) out.number(this.frameIRQAt);
        if (this.linePending) out.number(this.lineIRQAt);
        for (const n of [this.lineCounter, this.horizontal, this.vertical, this.xScroll, this.yScroll]) out.byte(n);
        out.bytes(this.sprites);
        out.bytes(this.collisions);
        out.flag(this.hasCollisions);
        out.flag(this.displaySeen);
        out.flag(this.visible);
        out.bytes(this.drawing);
        out.bytes(this.complete);
    }

    readState(input: StateReader, tStates: number) {
        // The bus catches up both devices after every step. Recover the exact
        // sub-dot position, including any overshoot at a frame boundary.
        const ticks = tStates * 6;
        this.frames = Math.floor(ticks / this.ticksPerFrame);
        this.line = Math.floor((ticks % this.ticksPerFrame) / LINE_TICKS);
        this.phase = ticks % LINE_TICKS;
        input.bytes(this.vram);
        input.bytes(this.cram);
        input.bytes(this.reg);
        this.address = input.word(0x3fff);
        this.second = input.flag();
        this.code = input.byte(3);
        this.buffer = input.byte();
        this.status = input.byte();
        this.linePending = input.flag();
        this.frameIRQAt = this.status & 0x80 ? input.integer(0, ticks + IRQ_SETUP) : Infinity;
        this.lineIRQAt = this.linePending ? input.integer(0, ticks + IRQ_SETUP) : Infinity;
        this.lineCounter = input.byte();
        this.horizontal = input.byte();
        this.vertical = input.byte();
        this.xScroll = input.byte();
        this.yScroll = input.byte();
        input.bytes(this.sprites);
        input.bytes(this.collisions);
        this.hasCollisions = input.flag();
        this.displaySeen = input.flag();
        this.visible = input.flag();
        input.bytes(this.drawing);
        input.bytes(this.complete);
    }

    latchHorizontal(): void {
        const count = (this.phase - LEFT) >> 3;
        this.horizontal = count < -23 ? 0x93 : count & 255;
    }

    writeControl(value: number): void {
        this.second = !this.second;
        if (this.second) {
            this.address = (this.address & 0x3f00) | value;
            return;
        }
        this.address = ((value & 0x3f) << 8) | (this.address & 255);
        this.code = value >>> 6;
        if (this.code === 0) this.prefetch();
        if (this.code === 2 && (value & 15) < this.reg.length) {
            this.reg[value & 15] = this.address & 255;
        }
    }

    private prefetch(): void {
        this.buffer = this.vram[this.address];
        this.address = (this.address + 1) & 0x3fff;
    }

    readData(): number {
        this.second = false;
        const result = this.buffer;
        this.prefetch();
        return result;
    }

    writeData(value: number): void {
        this.second = false;
        if (this.code === 3) this.cram[this.address & 31] = value & 63;
        else this.vram[this.address] = value;
        this.buffer = value;
        this.address = (this.address + 1) & 0x3fff;
    }

    readStatus(): number {
        this.second = this.linePending = false;
        this.frameIRQAt = this.lineIRQAt = Infinity;
        const result = this.status;
        this.status = 0;
        return result;
    }

    /** Process events through an absolute timestamp, including partial lines. */
    advanceTo(ticks: number): void {
        let remaining = ticks - this.ticks;
        if (remaining < 0) throw new RangeError("VDP time cannot run backwards");
        while (remaining > 0) {
            const start = this.phase;
            const end = Math.min(LINE_TICKS, start + remaining);
            if (start < SCROLL && end >= SCROLL) {
                this.xScroll = (this.line < 16 && (this.reg[0] & 0x40)) ? 0 : this.reg[8];
                if (!this.line) this.yScroll = this.reg[9];
            }
            if (start < VCOUNT && end >= VCOUNT) {
                this.vertical = this.scanline;
            }
            if (start < FLAGS && end >= FLAGS) {
                if (this.line === 193 && !(this.status & 0x80)) {
                    this.status |= 0x80;
                    this.frameIRQAt = this.ticks - start + FLAGS + IRQ_SETUP;
                }
                this.selectSprites();
            }
            if (start < LINE_COUNT && end >= LINE_COUNT) this.countLine();
            if (this.hasCollisions && (this.reg[1] & 0x40) && end >= COLLISION && !(this.status & 0x20)) {
                const from = Math.max(0, ((start - COLLISION) >> 2) + 1);
                const to = Math.min(WIDTH, ((end - COLLISION) >> 2) + 1);
                for (let x = from; x < to; x++) {
                    if (this.collisions[x]) this.status |= 0x20;
                }
            }
            if (end >= LEFT && start < LEFT + WIDTH * 4 && this.line < HEIGHT) {
                const from = Math.max(0, ((start - LEFT) >> 2) + 1);
                const to = Math.min(WIDTH, ((end - LEFT) >> 2) + 1);
                this.render(from, to);
            }
            remaining -= end - start;
            this.phase = end;
            if (end === LINE_TICKS) {
                this.phase = 0;
                if (++this.line === this.clock.lines) {
                    this.line = 0;
                    this.frames++;
                    const old = this.complete;
                    this.complete = this.drawing;
                    this.drawing = old;
                    this.visible = this.displaySeen;
                    this.displaySeen = false;
                }
            }
        }
    }

    private countLine(): void {
        // The counter reloads throughout vertical blanking. Underflow on
        // the line preceding active video can already request IRQ at line 0.
        if (this.line > HEIGHT) this.lineCounter = this.reg[10];
        else if (this.lineCounter === 0) {
            if (!this.linePending) this.lineIRQAt = this.ticks - this.phase + LINE_COUNT + IRQ_SETUP;
            this.linePending = true;
            this.lineCounter = this.reg[10];
        } else this.lineCounter--;
    }

    private color(row: number, column: number, highRow = row): number {
        const bit = 7 - column;
        const v = this.vram;
        return ((v[row] >> bit) & 1) | (((v[row + 1] >> bit) & 1) << 1)
            | (((v[highRow + 2] >> bit) & 1) << 2) | (((v[highRow + 3] >> bit) & 1) << 3);
    }

    // Sprite order and collisions are independent of background priority.
    // Stage the pixels now, but raise collision only when the beam reaches one.
    private selectSprites(): void {
        this.sprites.fill(0);
        this.collisions.fill(0);
        this.hasCollisions = false;
        const r = this.reg;
        if (!(r[0] & 4)) return;
        const table = (r[5] & 0x7e) << 7;
        const attributes = table | (this.sms2 ? 0x80 : (r[5] & 1) << 7);
        const tall = r[1] & 2;
        const zoom = r[1] & 1;
        const height = (tall ? 16 : 8) << zoom;
        const shift = r[0] & 8;
        const mask = this.sms2 ? 255 : ((r[6] & 3) << 6) | 0x3f;
        let count = 0;
        const y = this.scanline;
        for (let i = 0; i < 64; i++) {
            const top = this.vram[table + i];
            if (top === 0xd0) break;
            const offset = (y - top - 1) & 255;
            if (offset >= height) continue;
            if (count === 8) {
                if (this.line < HEIGHT) this.status |= 0x40;
                break;
            }
            this.selected[count++] = i;
        }
        for (let slot = 0; slot < count; slot++) {
            const i = this.selected[slot];
            const offset = (y - this.vram[table + i] - 1) & 255;
            // SMS1 doubles all heights, but the last four occupied slots
            // on each line miss horizontal zoom. The SMS2 fixed this.
            const zoomX = this.sms2 || slot < count - 4 ? zoom : 0;
            const left = this.vram[attributes + 2 * i] - shift;
            let tile = this.vram[attributes + 2 * i + 1] & mask;
            if (tall) tile &= ~1;
            const row = ((r[6] & 4) << 11) + tile * 32 + (offset >> zoom) * 4;
            for (let j = 0; j < (8 << zoomX); j++) {
                const x = left + j;
                if (x < 0 || x >= WIDTH) continue;
                const pixel = this.color(row, j >> zoomX);
                if (!pixel) continue;
                if (this.sprites[x]) {
                    this.hasCollisions = true;
                    this.collisions[x] = 1;
                } else this.sprites[x] = pixel | 16;
            }
        }
    }

    private render(from: number, to: number): void {
        const r = this.reg;
        const enabled = Boolean((r[0] & 4) && (r[1] & 0x40));
        const y = this.line;
        const backdrop = 16 | (r[7] & 15);
        const base = (r[2] & 14) << 10;
        const rowMask = this.sms2 || (r[2] & 1) ? 31 : 15;
        // Legacy SMS1 mask bits select the low and high plane pairs independently.
        const lowMask = this.sms2 ? 511 : (r[3] << 1) | 1;
        const highMask = this.sms2 ? 511 : ((r[4] & 7) << 6) | 63;
        const fine = this.xScroll & 7;
        const scrolledY = (y + this.yScroll) % 224;
        const output = this.drawing;
        if (enabled && from < to) this.displaySeen = true;
        for (let x = from; x < to; x++) {
            let index = backdrop;
            if (enabled && !(x < 8 && (r[0] & 0x20))) {
                const sx = (Math.max(x, fine) - this.xScroll) & 255;
                const sy = x >= 192 + fine && (r[0] & 0x80) ? y : scrolledY;
                const entry = base | (((sy >> 3) & rowMask) << 6) | ((sx >> 3) << 1);
                const flags = this.vram[entry + 1];
                const tile = this.vram[entry] | ((flags & 1) << 8);
                const offset = ((flags & 4 ? ~sy : sy) & 7) << 2;
                const color = x < fine ? 0 : this.color((tile & lowMask) * 32 + offset,
                    (flags & 2 ? ~sx : sx) & 7, (tile & highMask) * 32 + offset);
                index = color | ((flags & 8) << 1);
                if (this.sprites[x] && !(color && (flags & 16))) index = this.sprites[x];
            }
            const rgb = this.cram[index];
            const target = (y * WIDTH + x) * 4;
            output[target] = (rgb & 3) * 85;
            output[target + 1] = ((rgb >> 2) & 3) * 85;
            output[target + 2] = (rgb >> 4) * 85;
            output[target + 3] = 255;
        }
    }
}
