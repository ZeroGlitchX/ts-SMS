import { parseCartridge, type Cartridge, type CartridgeInfo, type LoadOptions } from "./cartridge.js";
import { CodemastersMapper } from "./mappers/codemasters.js";
import { SegaMapper } from "./mappers/sega.js";
import { Z80, type Z80Bus } from "./z80.js";
import { clocks, type Revision, type Timing } from "./timing.js";
import { VDP } from "./vdp.js";
import { digestHex, StateReader, StateWriter } from "./state.js";
import { PSG } from "./psg.js";

export interface BusAccess {
    /** Start of the machine cycle, in T-states since power-on. */
    tState: number;
    pc: number;
    kind: "fetch" | "read" | "write" | "in" | "out" | "irq" | "nmi";
    address: number;
    value: number;
    bank: number | null;
}

export interface MachineOptions {
    timing?: Timing;
    fm?: boolean;
    vdp?: Revision;
    trace?: (access: BusAccess) => void;
}

export interface CartridgeOptions extends LoadOptions {
    mapper?: "flat" | "sega" | "codemasters";
    bios?: ArrayBuffer | Uint8Array;
    ramBytes?: 0 | 8192 | 16384 | 32768;
}

const RAM_START = 0xc000;
const RAM_SIZE = 0x2000;
const DIRECT_START = 0xa8; // No BIOS, card or expansion device
const DISABLE_CARTRIDGE = 0x40;
const DISABLE_RAM = 0x10;
const DISABLE_BIOS = 0x08;

export class MasterSystem {
    private ram = new Uint8Array(RAM_SIZE);
    private identity = "";
    private startup = "direct";
    private bios: Uint8Array | null = null;
    private readonly timing: Timing;
    private readonly fm: boolean;
    private readonly revision: Revision;
    private image: Cartridge | null = null;
    private mapper: SegaMapper | CodemastersMapper | null = null;
    private readonly trace: MachineOptions["trace"];
    private memoryControl = DIRECT_START;
    private ioControl = 0xff;
    private pad1 = 0;
    private pad2 = 0;
    private resetPressed = false;
    private psg: PSG;
    private externalIRQ = false;
    private vdp: VDP;
    private pausePressed = false;
    private instructionPC = 0;

    private readonly bus: Z80Bus = {
        read: (address, kind) => {
            const value = this.peek(address);
            this.record(kind, address, value);
            return value;
        },
        write: (address, value) => {
            this.record("write", address, value);
            // Both the RAM mirror and the cartridge see writes to $FFFC–FFFF.
            if (address >= RAM_START && !(this.memoryControl & DISABLE_RAM)) {
                this.ram[address & (RAM_SIZE - 1)] = value;
            }
            if (!(this.memoryControl & DISABLE_CARTRIDGE)) this.mapper?.write(address, value);
        },
        input: port => {
            this.syncPort();
            let value = 0xff;
            switch (port & 0xc1) {
                case 0x40: value = this.vdp.vCounter; break;
                case 0x41: value = this.vdp.hCounter; break;
                case 0x80: value = this.vdp.readData(); break;
                case 0x81: value = this.vdp.readStatus(); break;
                case 0xc0:
                    if (this.fm && (port & 255) === 0xf2) value = this.psg.fmControl ?? 0;
                    else if (!(this.memoryControl & 4)) {
                        value ^= this.pad1 | ((this.pad2 & 3) << 6);
                        if (!(this.ioControl & 1)) value = (value & ~32) | ((this.ioControl & 16) << 1);
                    }
                    break;
                case 0xc1:
                    if (!(this.memoryControl & 4)) {
                        value = (0x3f ^ (this.pad2 >> 2)) | this.thLevels();
                        if (this.resetPressed) value &= ~16;
                        if (!(this.ioControl & 4)) value = (value & ~8) | ((this.ioControl & 64) >> 3);
                    }
                    break;
            }
            this.record("in", port, value);
            return value;
        },
        output: (port, value) => {
            this.syncPort();
            this.record("out", port, value);
            if (this.fm && (port & 255) >= 0xf0 && (port & 255) <= 0xf2) {
                this.psg.writeFM(port & 255, value, this.cpu.tStates + 2);
                return;
            }
            switch (port & 0xc1) {
                case 0: this.memoryControl = value; break;
                case 1: {
                    const old = this.thLevels();
                    this.ioControl = value;
                    if (this.thLevels() & ~old) this.vdp.latchHorizontal();
                    break;
                }
                case 0x40:
                case 0x41: this.psg.write(value, this.cpu.tStates + 2); break;
                case 0x80: this.vdp.writeData(value); break;
                case 0x81: this.vdp.writeControl(value); break;
            }
        },
        acknowledge: kind => {
            this.record(kind, this.cpu.state.pc, 0xff);
            return 0xff;
        }
    };
    private cpu = new Z80(this.bus);

    constructor(options: MachineOptions = {}) {
        this.trace = options.trace;
        this.fm = options.fm ?? false;
        this.timing = options.timing ?? "ntsc";
        this.revision = options.vdp ?? "sms1";
        if (!Object.hasOwn(clocks, this.timing) || !["sms1", "sms2"].includes(this.revision)) {
            throw new Error("Unsupported SMS timing or VDP revision");
        }
        this.vdp = new VDP(this.timing, this.revision);
        this.psg = new PSG(this.timing, this.fm);
    }

    get frameMilliseconds(): number {
        return 1000 * this.vdp.ticksPerFrame / (6 * clocks[this.timing].cpuHz);
    }

    get cartridge(): CartridgeInfo | null {
        return this.image?.info ?? null;
    }

    loadRom(input: ArrayBuffer | Uint8Array, options: CartridgeOptions = {}): CartridgeInfo {
        const candidate = parseCartridge(input, options);
        const region = candidate.info.header?.regionCode;
        if (region !== undefined && region >= 5 && region <= 7) {
            throw new Error("Game Gear cartridges are unsupported");
        }
        const banked = candidate.rom.length > RAM_START;
        const type = options.mapper ?? (banked || options.ramBytes ? "sega" : "flat");
        if (type !== "flat" && type !== "sega" && type !== "codemasters") throw new Error("Unsupported cartridge mapper");
        if (type === "flat" && (banked || options.ramBytes)) {
            throw new Error("Flat cartridges require at most 48 KiB ROM and no cartridge RAM");
        }
        const mapper = type === "sega" ? new SegaMapper(candidate.rom, options.ramBytes ?? 32768)
            : type === "codemasters" ? new CodemastersMapper(candidate.rom, options.ramBytes ?? 0) : null;
        const bios = options.bios === undefined ? null : new Uint8Array(options.bios).slice();
        if (bios && bios.length !== 8192) throw new Error("Expected an 8 KiB Master System BIOS");
        // All validation finishes before replacing the running machine.
        this.identity = type + "-" + (mapper?.ramBytes ?? 0) + "-" + digestHex(candidate.rom);
        this.startup = bios ? "bios-" + digestHex(bios) : "direct";
        this.bios = bios;
        this.image = candidate;
        this.mapper = mapper;
        this.powerOn();
        return candidate.info;
    }

    powerOn(): void {
        if (!this.image) throw new Error("No cartridge loaded");
        this.ram.fill(0);
        this.mapper?.reset();
        this.memoryControl = this.bios ? (DIRECT_START | DISABLE_CARTRIDGE) & ~DISABLE_BIOS : DIRECT_START;
        this.ioControl = 0xff;
        this.pad1 = this.pad2 = 0;
        this.resetPressed = false;
        this.psg = new PSG(this.timing, this.fm);
        this.externalIRQ = false;
        this.vdp = new VDP(this.timing, this.revision);
        this.pausePressed = false;
        this.cpu = new Z80(this.bus);
    }

    getState() {
        return {
            ...this.cpu.state, tStates: this.cpu.tStates, memoryControl: this.memoryControl,
            mapper: this.mapper?.getState() ?? null, ioControl: this.ioControl,
            pad1: this.pad1, pad2: this.pad2, resetPressed: this.resetPressed, pausePressed: this.pausePressed,
            vdp: this.vdp.getState(), psg: this.psg.getState()
        };
    }

    get saveKey(): string {
        return this.revision + "-" + this.timing + (this.fm ? "-fm-" : "-") + this.startup + "-" + this.batteryKey;
    }

    get batteryKey(): string {
        if (!this.image) throw new Error("No cartridge loaded");
        return this.identity;
    }

    get hasBattery(): boolean { return this.mapper instanceof SegaMapper && this.mapper.ramBytes > 0; }
    get batteryDirty(): boolean { return this.mapper instanceof SegaMapper && this.mapper.dirty; }

    saveBattery(): Uint8Array {
        if (!(this.mapper instanceof SegaMapper) || !this.mapper.ramBytes) throw new Error("No cartridge RAM");
        const output = new StateWriter("ram", this.batteryKey);
        this.mapper.writeRam(output);
        return output.finish();
    }

    loadBattery(record: Uint8Array): void {
        if (!(this.mapper instanceof SegaMapper) || !this.mapper.ramBytes) throw new Error("No cartridge RAM");
        this.mapper.readRam(new StateReader(record, "ram", this.batteryKey));
    }

    // Call only after the host synchronously commits the current battery image.
    markBatterySaved(): void { if (this.mapper instanceof SegaMapper) this.mapper.dirty = false; }

    saveState(): Uint8Array {
        const output = new StateWriter("state", this.saveKey);
        this.cpu.writeState(output);
        output.bytes(this.ram);
        this.mapper?.writeState(output);
        output.byte(this.memoryControl);
        output.byte(this.ioControl);
        output.byte(this.pad1);
        output.byte(this.pad2);
        output.flag(this.resetPressed);
        output.flag(this.pausePressed);
        output.flag(this.externalIRQ);
        this.vdp.writeState(output);
        this.psg.writeState(output);
        return output.finish();
    }

    loadState(record: Uint8Array, beforeCommit?: () => void): void {
        if (!this.image) throw new Error("No cartridge loaded");
        const input = new StateReader(record, "state", this.saveKey);
        // Stage everything, including cartridge RAM, before replacing any live device.
        const cpu = new Z80(this.bus);
        const ram = new Uint8Array(RAM_SIZE);
        const mapper = this.mapper instanceof CodemastersMapper
            ? new CodemastersMapper(this.image.rom, this.mapper.ramBytes)
            : this.mapper ? new SegaMapper(this.image.rom, this.mapper.ramBytes) : null;
        const vdp = new VDP(this.timing, this.revision);
        const psg = new PSG(this.timing, this.fm);
        cpu.readState(input);
        input.bytes(ram);
        mapper?.readState(input);
        const memoryControl = input.byte();
        const ioControl = input.byte();
        const pad1 = input.byte(63);
        const pad2 = input.byte(63);
        const resetPressed = input.flag();
        const pausePressed = input.flag();
        const externalIRQ = input.flag();
        vdp.readState(input, cpu.tStates);
        psg.readState(input, cpu.tStates);
        input.end();
        if (cpu.state.irq !== (externalIRQ || vdp.irq)) throw new Error("Invalid interrupt state");

        // The host can persist dirty RAM here. A rejected restore never
        // reaches storage, and a failed flush leaves the old machine live.
        beforeCommit?.();
        this.cpu = cpu;
        this.ram = ram;
        this.mapper = mapper;
        this.vdp = vdp;
        this.psg = psg;
        this.memoryControl = memoryControl;
        this.ioControl = ioControl;
        this.pad1 = pad1;
        this.pad2 = pad2;
        this.resetPressed = resetPressed;
        this.pausePressed = pausePressed;
        this.externalIRQ = externalIRQ;
    }

    setIRQ(asserted: boolean): void {
        this.externalIRQ = asserted;
        this.cpu.setIRQ(asserted || this.vdp.irq);
    }

    /** Active-high Up, Down, Left, Right, 1 and 2. Bus reads are active low. */
    setPad1(buttons: number): void { this.pad1 = buttons & 0x3f; }
    setPad2(buttons: number): void { this.pad2 = buttons & 0x3f; }
    setResetButton(pressed: boolean): void { this.resetPressed = pressed; }
    drainAudio(): Float32Array { return this.psg.drain(); }

    private thLevels(): number {
        // Both TH inputs are pulled high. Outputs use the export console levels.
        return (this.ioControl & 0x22 ? 0x40 : 0) | (this.ioControl & 0x88 ? 0x80 : 0);
    }

    private syncPort(): void {
        // Bus traces report the cycle start. I/O strobes follow two T-states later.
        this.vdp.advanceTo((this.cpu.tStates + 2) * 6);
    }

    setPauseButton(pressed: boolean): void {
        if (pressed && !this.pausePressed) this.cpu.requestNMI();
        this.pausePressed = pressed;
    }

    /** Debug reads do not advance time or emit a trace. */
    peek(address: number): number {
        if (!this.image) throw new Error("No cartridge loaded");
        address &= 0xffff;
        if (address >= RAM_START && !(this.memoryControl & DISABLE_RAM)) {
            return this.ram[address & (RAM_SIZE - 1)];
        }
        if (address < RAM_START && this.bios && !(this.memoryControl & DISABLE_BIOS)) {
            return this.bios[address & 0x1fff];
        }
        if (this.memoryControl & DISABLE_CARTRIDGE) return 0xff;
        if (this.mapper) return this.mapper.read(address);
        const rom = this.image.rom;
        return address < RAM_START ? rom[address % rom.length] : 0xff;
    }

    /** Execute one CPU step and return its duration in T-states. */
    step(): number {
        if (!this.image) throw new Error("No cartridge loaded");
        this.instructionPC = this.cpu.state.pc;
        const elapsed = this.cpu.step();
        this.vdp.advanceTo(this.cpu.tStates * 6);
        this.psg.advanceTo(this.cpu.tStates);
        this.cpu.setIRQ(this.externalIRQ || this.vdp.irq);
        return elapsed;
    }

    runFrame() {
        const frame = this.vdp.frameNumber;
        while (frame === this.vdp.frameNumber) this.step();
        return this.getFrame();
    }

    getFrame() { return this.vdp.getFrame(); }

    private record(kind: BusAccess["kind"], address: number, value: number): void {
        if (!this.trace) return;
        let bank = null;
        if ((kind === "fetch" || kind === "read") && address < RAM_START
            && !(this.memoryControl & DISABLE_CARTRIDGE) && (!this.bios || (this.memoryControl & DISABLE_BIOS)) && this.image) {
            bank = this.mapper ? this.mapper.romBank(address) : (address % this.image.rom.length) >>> 14;
        }
        this.trace({ tState: this.cpu.tStates, pc: this.instructionPC, kind, address, value, bank });
    }
}
