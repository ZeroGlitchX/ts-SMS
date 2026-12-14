// Save records contain no cartridge image. Both the key and the record include
// the machine profile, so copying bytes to another slot cannot bypass matching.
import { hash, digestLength } from "fast-sha256";

export function digestHex(rom: Uint8Array): string {
    return Array.from(hash(rom), byte => byte.toString(16).padStart(2, "0")).join("");
}

type Kind = "state" | "ram";
const versions = { state: 1, ram: 1 };
const limits = { state: 640 * 1024, ram: 33 * 1024 };

export class StateWriter {
    private readonly data: Uint8Array;
    private readonly view: DataView;
    private offset = 0;

    constructor(kind: Kind, profile: string) {
        this.data = new Uint8Array(limits[kind]);
        this.view = new DataView(this.data.buffer);
        this.bytes(Uint8Array.from("ts-sms/" + kind, c => c.charCodeAt(0)));
        this.byte(versions[kind]);
        this.bytes(Uint8Array.from(profile + "\0", c => c.charCodeAt(0)));
    }

    byte(value: number) { this.view.setUint8(this.offset++, value); }
    flag(value: boolean) { this.byte(value ? 1 : 0); }
    word(value: number) { this.view.setUint16(this.offset, value, true); this.offset += 2; }
    number(value: number) { this.view.setFloat64(this.offset, value, true); this.offset += 8; }
    sample(value: number) { this.view.setFloat32(this.offset, value, true); this.offset += 4; }
    bytes(value: Uint8Array | Uint8ClampedArray) {
        this.data.set(value, this.offset);
        this.offset += value.length;
    }

    finish(): Uint8Array {
        this.bytes(hash(this.data.subarray(0, this.offset)));
        return this.data.slice(0, this.offset);
    }
}

export class StateReader {
    private readonly data: Uint8Array;
    private readonly view: DataView;
    private offset = 0;

    constructor(record: Uint8Array, kind: Kind, profile: string) {
        if (!(record instanceof Uint8Array) || record.length <= digestLength || record.length > limits[kind]) {
            throw new Error("Invalid save length");
        }
        this.data = record.subarray(0, -digestLength);
        this.view = new DataView(this.data.buffer, this.data.byteOffset, this.data.length);
        if (!hash(this.data).every((byte, i) => byte === record[this.data.length + i])) {
            throw new Error("Corrupt save checksum");
        }
        if (!this.matches("ts-sms/" + kind) || this.byte() !== versions[kind]) {
            throw new Error("Unsupported save format or version");
        }
        if (!this.matches(profile + "\0")) throw new Error("Save belongs to another cartridge or profile");
    }

    private matches(text: string) {
        for (const c of text) if (this.byte() !== c.charCodeAt(0)) return false;
        return true;
    }

    byte(max = 255) {
        const value = this.view.getUint8(this.offset++);
        if (value > max) throw new Error("Invalid save byte");
        return value;
    }
    flag() { return this.byte(1) === 1; }
    word(max = 65535) {
        const value = this.view.getUint16(this.offset, true);
        this.offset += 2;
        if (value > max) throw new Error("Invalid save word");
        return value;
    }
    integer(min: number, max: number) {
        const value = this.view.getFloat64(this.offset, true);
        this.offset += 8;
        if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error("Invalid save number");
        return value;
    }
    sample() {
        const value = this.view.getFloat32(this.offset, true);
        this.offset += 4;
        if (!(Math.abs(value) <= 1)) throw new Error("Invalid audio sample");
        return value;
    }
    bytes(target: Uint8Array | Uint8ClampedArray) {
        if (this.offset + target.length > this.data.length) throw new Error("Truncated save");
        target.set(this.data.subarray(this.offset, this.offset + target.length));
        this.offset += target.length;
    }
    end() {
        if (this.offset !== this.data.length) throw new Error("Unexpected save length");
    }
}
