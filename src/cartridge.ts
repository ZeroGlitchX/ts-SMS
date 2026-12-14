const HEADER_OFFSETS = [0x7ff0, 0x3ff0, 0x1ff0];
const PREFIX_BYTES = 512;
const SIZES = new Map([
    [0xA, 8192], [0xB, 16384], [0xC, 32768], [0xD, 49152],
    [0xE, 65536], [0xF, 131072], [0x0, 262144], [0x1, 524288], [0x2, 1048576]
]);
const PAYLOAD_SIZES = new Set(SIZES.values());

export interface CartridgeHeader {
    readonly offset: number;
    readonly checksum: number;
    readonly regionCode: number;
    readonly sizeCode: number;
    readonly declaredBytes: number | null;
}

export interface CartridgeInfo {
    readonly id: string;
    readonly sizeBytes: number;
    readonly prefixBytes: number;
    readonly header: CartridgeHeader | null;
}

export interface Cartridge {
    readonly rom: Uint8Array;
    readonly info: CartridgeInfo;
}

export interface LoadOptions {
    /** For explicit test programs. Never guess a prefix without a Sega header. */
    allowHeaderless?: boolean;
}

function readHeader(bytes: Uint8Array): CartridgeHeader | null {
    let header: CartridgeHeader | null = null;
    for (const offset of HEADER_OFFSETS) {
        if (offset + 16 > bytes.length) continue;
        if (String.fromCharCode(...bytes.subarray(offset, offset + 8)) !== "TMR SEGA") continue;
        if (header) throw new Error("Ambiguous cartridge: multiple Sega headers");

        const flags = bytes[offset + 15];
        const sizeCode = flags & 0x0f;
        header = {
            offset,
            checksum: bytes[offset + 10] | (bytes[offset + 11] << 8),
            regionCode: flags >>> 4,
            sizeCode,
            declaredBytes: SIZES.get(sizeCode) ?? null
        };
    }
    return header;
}

// A stable FNV-1a fingerprint for comparing normalized images.
function fingerprint(rom: Uint8Array): string {
    let hash = 0x811c9dc5;
    for (const byte of rom) hash = Math.imul(hash ^ byte, 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Parse the container independently of the available cartridge mappers. */
export function parseCartridge(input: ArrayBuffer | Uint8Array, options: LoadOptions = {}): Cartridge {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (bytes.length === 0) throw new Error("Empty cartridge");

    const prefixBytes = bytes.length % 8192;
    const sizeBytes = bytes.length - prefixBytes;
    if ((prefixBytes !== 0 && prefixBytes !== PREFIX_BYTES) || !PAYLOAD_SIZES.has(sizeBytes)) {
        throw new Error(`Truncated or unsupported cartridge length: ${bytes.length} bytes`);
    }

    const payload = bytes.subarray(prefixBytes);
    const header = readHeader(payload);
    if (prefixBytes && readHeader(bytes)) {
        throw new Error("Ambiguous cartridge: unshifted header conflicts with a possible prefix");
    }
    if (!header && (prefixBytes || !options.allowHeaderless)) {
        throw new Error("Missing TMR SEGA header");
    }
    if (header?.declaredBytes && header.declaredBytes > sizeBytes) {
        throw new Error(`Possibly truncated cartridge: header declares ${header.declaredBytes} bytes, found ${sizeBytes}`);
    }

    // Some full dumps declare a smaller size. Own all bytes, even for Node Buffer views.
    const rom = new Uint8Array(payload);
    const info: CartridgeInfo = { id: fingerprint(rom), sizeBytes, prefixBytes, header };
    return { rom, info };
}
