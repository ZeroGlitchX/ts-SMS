// Build original test images in memory. No ROM files or assembler needed.
export function testRom(program = [], size = 0x8000, flags = 0x4c) {
    const rom = new Uint8Array(size);
    const offset = Math.min(size, 0x8000) - 16;
    rom.set(program);
    rom.set(Buffer.from("TMR SEGA"), offset);
    const sum = rom.subarray(0, offset).reduce((total, byte) => total + byte, 0);
    rom[offset + 10] = sum & 0xff;
    rom[offset + 11] = (sum >>> 8) & 0xff;
    rom[offset + 15] = flags;
    return rom;
}

export function firstProgram() {
    return testRom([
        0xf3,             // DI
        0x31, 0xf0, 0xdf, // LD SP,$DFF0
        0x3e, 0x5a,       // LD A,$5A
        0x32, 0x00, 0xc1, // LD ($C100),A
        0x76              // HALT
    ]);
}

export function prefixed(rom) {
    const file = new Uint8Array(rom.length + 512);
    file.fill(0xaa, 0, 512);
    file.set(rom, 512);
    return file;
}

// Read the pad into background color zero on every iteration. Console
// Reset flips color bit 4. The Pause NMI toggles bit 2 in work RAM.
// A sustained A4 tone makes queued browser audio observable as well.
export function inputProgram() {
    const out = (port, value) => [0x3e, value, 0xd3, port];
    const setup = [0xf3, 0x31, 0xf0, 0xdf, ...out(0xbf,4), ...out(0xbf,0x80),
        ...out(0xbf,0x40), ...out(0xbf,0x81), ...out(0x7f,0x8e),
        ...out(0x7f,0x0f), ...out(0x7f,0x92)];
    const rom = testRom([...setup,
        ...out(0xbf,0), ...out(0xbf,0xc0),
        0xdb,0xdc, 0x2f, 0xe6,0x3f, 0x47,         // B = ~pad & 63
        0xdb,0xdd, 0x2f, 0xe6,0x10, 0xa8, 0x47,   // XOR Reset
        0x3a,0,0xc0, 0xa8, 0xd3,0xbe,             // XOR Pause flag, write CRAM
        0xc3,setup.length,0]);
    rom.set([0xf5,0x3a,0,0xc0,0xee,4,0x32,0,0xc0,0xf1,0xed,0x45], 0x66);
    return rom;
}

// Display battery byte zero as the background. Only a nonzero pad writes it.
export function batteryProgram() {
    const out = (port, value) => [0x3e, value, 0xd3, port];
    const setup = [0xf3, 0x31, 0xf0, 0xdf, 0x3e, 8, 0x32, 0xfc, 0xff,
        ...out(0xbf,4), ...out(0xbf,0x80), ...out(0xbf,0x40), ...out(0xbf,0x81),
        ...out(0x7f,0x8e), ...out(0x7f,0x0f), ...out(0x7f,0x92),
        ...out(0x7f,0xe5), ...out(0x7f,0xf6)];
    const rom = testRom([...setup,
        0xdb,0xdc, 0x2f, 0xe6,0x3f, 0x28,3, 0x32,0,0x80, // save if pressed
        ...out(0xbf,0), ...out(0xbf,0xc0),
        0x3a,0,0x80, 0xd3,0xbe, 0xdb,0xdd, 0x32,0,0xc1, // read other pad into RAM
        0xc3,setup.length,0], 0x10000, 0x4e);
    rom.set([0xf5,0x3a,1,0xc1,0x3c,0x32,1,0xc1,0xf1,0xed,0x45], 0x66);
    return rom;
}

// Original firmware fixture. Leave a marker for the cartridge, then execute
// the memory-control write and jump to the cartridge from work RAM.
export function bootProgram() {
    const bios = new Uint8Array(8192);
    bios.set([0xf3, 0x3e,4, 0x32,0,0xc0, // LD ($c000),4
        0x21,0x20,0, 0x11,0,0xc2, 0x01,7,0, 0xed,0xb0, // LDIR
        0xc3,0,0xc2]);
    bios.set([0x3e,0xa8,0xd3,0x3e,0xc3,0,0],0x20);
    return bios;
}
