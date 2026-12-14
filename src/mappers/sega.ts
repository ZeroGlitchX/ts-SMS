import type { StateReader, StateWriter } from "../state.js";
// Standard Sega paging, with 16 KiB windows and a fixed interrupt-vector area.
export class SegaMapper {
    private readonly banks = new Uint8Array(3);
    private readonly ram: Uint8Array;
    private control = 0;
    private shift = 0;

    constructor(private readonly rom: Uint8Array, ramBytes: number) {
        if (![0, 8192, 16384, 32768].includes(ramBytes)) {
            throw new Error("Sega cartridge RAM must be 0, 8, 16 or 32 KiB");
        }
        this.ram = new Uint8Array(ramBytes);
        this.reset();
    }

    dirty = false;
    get ramBytes() { return this.ram.length; }

    writeRam(out: StateWriter) { out.bytes(this.ram); }

    readRam(input: StateReader) {
        const ram = new Uint8Array(this.ramBytes);
        input.bytes(ram);
        input.end();
        this.ram.set(ram);
        this.dirty = false;
    }

    writeState(out: StateWriter) {
        out.byte(this.control);
        out.byte(this.shift);
        out.bytes(this.banks);
        out.bytes(this.ram);
    }

    readState(input: StateReader) {
        this.control = input.byte();
        this.shift = input.byte(this.rom.length === 0x80000 ? 24 : 0);
        if (this.shift % 8) throw new Error("Invalid mapper shift");
        input.bytes(this.banks);
        input.bytes(this.ram);
    }

    reset(): void {
        this.banks.set([0, 1, 2]);
        this.control = this.shift = 0;
    }

    getState() {
        return { control: this.control, banks: [...this.banks], shift: this.shift, ramBytes: this.ram.length };
    }

    /** Null denotes a non-ROM address, including a selected but absent RAM chip. */
    romBank(address: number): number | null {
        if (address < 0x400) return 0;
        if (address >= 0xc000 || (address >= 0x8000 && (this.control & 8))) return null;
        const bank = this.banks[address >>> 14] + this.shift;
        return bank % Math.ceil(this.rom.length / 0x4000);
    }

    private ramOffset(address: number): number {
        if (!this.ram.length) return -1;
        if (address >= 0xc000) {
            // The optional top window always exposes RAM bank 0.
            return this.control & 0x10 ? (address & 0x3fff) % this.ram.length : -1;
        }
        if (address < 0x8000 || !(this.control & 8)) return -1;
        const bank = (this.control & 4) << 12;
        return (bank | (address & 0x3fff)) % this.ram.length;
    }

    read(address: number): number {
        const bank = this.romBank(address);
        if (bank !== null) return this.rom[(bank * 0x4000 + (address & 0x3fff)) % this.rom.length];
        const offset = this.ramOffset(address);
        return offset < 0 ? 0xff : this.ram[offset];
    }

    write(address: number, value: number): void {
        const offset = this.ramOffset(address);
        if (offset >= 0 && this.ram[offset] !== value) {
            this.ram[offset] = value;
            this.dirty = true;
        }
        if (address === 0xfffc) this.control = value;
        else if (address >= 0xfffd) {
            this.banks[address - 0xfffd] = value;
            // The 512 KiB variant latches the common shift only on a bank write.
            if (this.rom.length === 0x80000) this.shift = (-(this.control & 3) * 8) & 31;
        }
    }
}
