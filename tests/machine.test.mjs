import assert from "node:assert/strict";
import test from "node:test";
import { MasterSystem } from "../dist/masterSystem.js";
import { Z80 } from "../dist/z80.js";
import { firstProgram, prefixed, testRom } from "./fixtures.mjs";

test("the original program executes in 38 T-states with the same trace for both layouts", () => {
    for (const file of [firstProgram(), prefixed(firstProgram())]) {
        const events = [];
        const sms = new MasterSystem({ trace: event => events.push(event) });
        const info = sms.loadRom(file);
        assert.equal(info.sizeBytes, 32768);
        file.fill(0); // The caller can reuse the input after loading.
        assert.deepEqual(Array.from({ length: 5 }, () => sms.step()), [4, 10, 7, 13, 4]);
        const state = sms.getState();
        assert.equal(state.halted, true);
        assert.equal(state.pc, 0x000a);
        assert.equal(state.sp, 0xdff0);
        assert.equal(state.a, 0x5a);
        assert.equal(state.tStates, 38);
        assert.equal(sms.peek(0xc100), 0x5a);
        assert.equal(sms.peek(0xe100), 0x5a);
        assert.deepEqual(sms.getState(), state);
        assert.deepEqual(events.map(({ tState, pc, kind, address, value }) =>
            [tState, pc, kind, address, value]), [
            [ 0, 0, "fetch", 0, 0xf3],
            [ 4, 1, "fetch", 1, 0x31],
            [ 8, 1, "read",  2, 0xf0],
            [11, 1, "read",  3, 0xdf],
            [14, 4, "fetch", 4, 0x3e],
            [18, 4, "read",  5, 0x5a],
            [21, 6, "fetch", 6, 0x32],
            [25, 6, "read",  7, 0x00],
            [28, 6, "read",  8, 0xc1],
            [31, 6, "write", 0xc100, 0x5a],
            [34, 9, "fetch", 9, 0x76]
        ]);
    }
});

test("rejecting a replacement preserves the cartridge, CPU, trace, clock and RAM", () => {
    const trace = [];
    const sms = new MasterSystem({ trace: event => trace.push(event) });
    const original = sms.loadRom(firstProgram());
    for (let i = 0; i < 4; i++) sms.step();
    const before = sms.getState();
    const count = trace.length;
    for (const [invalid, message] of [
        [new Uint8Array(32768), /Missing/],
        [firstProgram().subarray(0, -1), /Truncated/],
        [testRom([], 32768, 0x6c), /Game Gear/],
        [prefixed(testRom([], 65536, 0x4f)), /truncated/]
    ]) {
        assert.throws(() => sms.loadRom(invalid), message);
        assert.equal(sms.cartridge, original);
        assert.deepEqual(sms.getState(), before);
        assert.equal(sms.peek(0xe100), 0x5a);
        assert.equal(trace.length, count);
    }
    assert.equal(sms.step(), 4);
    assert.equal(sms.getState().halted, true);
});

test("power-on and successful cartridge replacement start with clean CPU, clock and RAM", () => {
    const sms = new MasterSystem();
    assert.equal(sms.cartridge, null);
    assert.throws(() => sms.step(), /No cartridge/);
    assert.throws(() => sms.powerOn(), /No cartridge/);
    const info = sms.loadRom(firstProgram());
    const start = sms.getState();
    for (let i = 0; i < 5; i++) sms.step();
    sms.powerOn();
    assert.equal(sms.cartridge, info);
    assert.deepEqual(sms.getState(), start);
    assert.equal(sms.peek(0xc100), 0);

    for (let i = 0; i < 4; i++) sms.step();
    const other = new Uint8Array(32768);
    other[0] = 0x76;
    sms.loadRom(other.buffer, { allowHeaderless: true });
    assert.notEqual(sms.cartridge.id, info.id);
    assert.deepEqual(sms.getState(), start);
    assert.equal(sms.peek(0xe100), 0);
    assert.equal(sms.step(), 4);
    assert.equal(sms.getState().halted, true);
});

test("work RAM aliases in both directions, including the first and last bytes", () => {
    const sms = new MasterSystem();
    sms.loadRom(testRom([
        0x3e, 0x12, 0x32, 0x00, 0xc0, // $C000
        0x3e, 0x34, 0x32, 0xff, 0xff, // $FFFF
        0x3e, 0x56, 0x32, 0xff, 0xbf  // ignored ROM write
    ]));
    for (let i = 0; i < 6; i++) sms.step();
    assert.equal(sms.peek(0xc000), 0x12);
    assert.equal(sms.peek(0xe000), 0x12);
    assert.equal(sms.peek(0xdfff), 0x34);
    assert.equal(sms.peek(0xffff), 0x34);
    assert.equal(sms.peek(0xbfff), 0);
    assert.equal(sms.getState().tStates, 60);
});

test("flat images repeat across the cartridge window without shadowing work RAM", () => {
    const sms = new MasterSystem();
    for (const [size, code] of [[8192, 0x4a], [16384, 0x4b], [32768, 0x4c], [49152, 0x4d]]) {
        const rom = testRom([0x76], size, code);
        if (size === 49152) rom[0x8000] = 0x55;
        sms.loadRom(rom);
        for (const address of [0, 0x2000, 0x4000, 0x7fff, 0x8000, 0xbfff]) {
            assert.equal(sms.peek(address), rom[address % size]);
        }
        assert.equal(sms.peek(0xc000), 0);
        assert.equal(sms.getState().tStates, 0);
    }
});

test("unassigned ED opcodes act as two-byte NOPs with two M1 fetches", () => {
    const sms = new MasterSystem();
    sms.loadRom(testRom([0x3e, 0x12, 0xed, 0, 0x76]));
    sms.step();
    assert.equal(sms.step(), 8);
    const state = sms.getState();
    assert.equal(state.pc, 4);
    assert.equal(state.r, 3);
    assert.equal(state.a, 0x12);
    assert.equal(state.tStates, 15);
});

test("DI clears both interrupt flip-flops and instruction reads wrap at 16 bits", () => {
    const memory = new Uint8Array(0x10000);
    memory[0xfffe] = 0xf3;
    memory[0xffff] = 0x31;
    memory.set([0x56, 0x34]);
    const cpu = new Z80({ read: address => memory[address], write: assert.fail });
    cpu.state.pc = 0xfffe;
    cpu.state.iff1 = cpu.state.iff2 = true;
    cpu.step();
    assert.equal(cpu.state.iff1, false);
    assert.equal(cpu.state.iff2, false);
    cpu.step();
    assert.equal(cpu.state.sp, 0x3456);
    assert.equal(cpu.state.pc, 2);
});
