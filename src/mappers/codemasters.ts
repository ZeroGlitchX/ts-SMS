import type { StateReader, StateWriter } from "../state.js";

// All three 16 KiB windows can be paged, including the vectors at $0000.
// The optional 8 KiB scratch RAM belongs to save states only.
export class CodemastersMapper {
    private readonly banks = new Uint8Array(3);
    private readonly ram: Uint8Array;

    constructor(private readonly rom: Uint8Array, readonly ramBytes: number) {
        if (rom.length < 32768 || (rom.length & (rom.length - 1))) {
            throw new Error("Codemasters requires a power of two ROM size of at least 32 KiB");
        }
        if (ramBytes !== 0 && ramBytes !== 8192) throw new Error("Codemasters RAM must be 0 or 8 KiB");
        this.ram = new Uint8Array(ramBytes);
        this.reset();
    }

    reset() {
        this.banks.set([0, 1, 0]);
        this.ram.fill(0xff);
    }

    getState() {
        return { banks: [...this.banks], ramBytes: this.ramBytes, ramEnabled: this.enabled };
    }

    private get enabled() { return Boolean(this.ramBytes && (this.banks[1] & 0x80)); }

    romBank(address: number): number | null {
        if (address >= 0xc000 || (address >= 0xa000 && this.enabled)) return null;
        return this.banks[address >>> 14] & ((this.rom.length >>> 14) - 1);
    }

    read(address: number) {
        if (address >= 0xc000) return 0xff;
        const bank = this.romBank(address);
        return bank === null ? this.ram[address - 0xa000] : this.rom[(bank << 14) | (address & 0x3fff)];
    }

    write(address: number, value: number) {
        if (address >= 0xc000) return;
        if (address >= 0xa000 && this.enabled) this.ram[address - 0xa000] = value;
        else this.banks[address >>> 14] = value;
    }

    writeState(out: StateWriter) {
        out.bytes(this.banks);
        out.bytes(this.ram);
    }

    readState(input: StateReader) {
        input.bytes(this.banks);
        input.bytes(this.ram);
    }
}
