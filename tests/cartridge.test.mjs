import assert from "node:assert/strict";
import test from "node:test";
import { parseCartridge } from "../dist/cartridge.js";
import { firstProgram, prefixed, testRom } from "./fixtures.mjs";

test("Sega headers are little-endian and relative to the normalized payload", () => {
    for (const [size, flags, offset] of [
        [8192, 0x3a, 0x1ff0], [16384, 0x4b, 0x3ff0], [32768, 0x4c, 0x7ff0],
        [49152, 0x4d, 0x7ff0], [65536, 0x4e, 0x7ff0], [131072, 0x4f, 0x7ff0],
        [262144, 0x40, 0x7ff0], [524288, 0x41, 0x7ff0], [1048576, 0x42, 0x7ff0]
    ]) {
        const source = testRom([0xff, 0x24], size, flags);
        const raw = parseCartridge(source.buffer);
        const shifted = parseCartridge(prefixed(source));
        assert.deepEqual(raw.info.header, {
            offset, checksum: 0x0123, regionCode: flags >> 4,
            sizeCode: flags & 15, declaredBytes: size
        });
        assert.equal(raw.info.prefixBytes, 0);
        assert.equal(raw.info.sizeBytes, size);
        assert.deepEqual(shifted.info, { ...raw.info, prefixBytes: 512 });
        assert.deepEqual(shifted.rom, source);
        assert.deepEqual(raw.rom, source);
    }
});

test("a 128 KiB declaration does not cut off the second half of a 256 KiB payload", () => {
    const source = testRom([], 262144, 0x4f);
    const original = parseCartridge(source);
    source[source.length - 1] = 0x67;
    const { rom, info } = parseCartridge(prefixed(source));
    assert.equal(info.header.declaredBytes, 131072);
    assert.equal(info.sizeBytes, 262144);
    assert.equal(rom.at(-1), 0x67);
    assert.notEqual(info.id, original.info.id);
});

test("normalization respects Buffer view boundaries and owns a private copy", () => {
    const file = prefixed(firstProgram());
    const buffer = Buffer.alloc(file.length + 32, 0xbb);
    const view = buffer.subarray(16, -16);
    view.set(file);
    const original = Buffer.from(buffer);
    const { rom } = parseCartridge(view);
    assert.deepEqual(buffer, original);
    view.fill(0);
    assert.deepEqual(rom, firstProgram());
});

test("missing headers require explicit opt-in and cannot justify dropping a prefix", () => {
    const bytes = new Uint8Array(32768);
    bytes[0] = 0x76;
    const options = { allowHeaderless: true };
    assert.throws(() => parseCartridge(bytes), /Missing TMR SEGA/);
    const { rom, info } = parseCartridge(bytes, options);
    assert.equal(info.header, null);
    assert.deepEqual(rom, bytes);
    assert.throws(() => parseCartridge(prefixed(bytes), options), /Missing TMR SEGA/);
});

test("invalid lengths, partial headers and truncated payloads are rejected", () => {
    assert.throws(() => parseCartridge(new Uint8Array()), /Empty/);
    for (const bytes of [
        new Uint8Array(512), firstProgram().subarray(0, 0x7ff8),
        prefixed(firstProgram()).subarray(0, -1), new Uint8Array(32768 + 1),
        new Uint8Array(24576), new Uint8Array(2 ** 21)
    ]) {
        assert.throws(() => parseCartridge(bytes, { allowHeaderless: true }), /unsupported cartridge length/);
    }
    const truncated = testRom([], 131072, 0x4f).subarray(0, 65536);
    assert.throws(() => parseCartridge(truncated), /truncated.*131072.*65536/);
});

test("a misaligned or ambiguous header cannot silently change the payload origin", () => {
    const conflict = prefixed(firstProgram());
    conflict.set(Buffer.from("TMR SEGA"), 0x7ff0);
    assert.throws(() => parseCartridge(conflict), /Ambiguous/);
    const duplicate = firstProgram();
    duplicate.set(Buffer.from("TMR SEGA"), 0x1ff0);
    assert.throws(() => parseCartridge(duplicate), /Ambiguous/);
    const trailing = new Uint8Array(32768 + 512);
    trailing.set(firstProgram());
    assert.throws(() => parseCartridge(trailing), /Ambiguous/);
});
