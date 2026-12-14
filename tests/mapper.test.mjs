import assert from "node:assert/strict";
import test from "node:test";
import { MasterSystem } from "../dist/masterSystem.js";
import { bootProgram, firstProgram, prefixed, testRom } from "./fixtures.mjs";

const store = (address, value) => [0x3e, value, 0x32, address & 255, address >>> 8];
const out = (port, value) => [0x3e, value, 0xd3, port];
function pair(sms) {
    assert.equal(sms.step(), 7); // LD A,n
    return sms.step();
}

test("execution switches banks, preserves vectors and restores ROM after using both RAM banks", () => {
    const events = [];
    const sms = new MasterSystem({ trace: event => events.push(event) });
    const rom = testRom([0xc3, 0, 0x40], 0x40000, 0x4f); // JP $4000, header understates size
    rom[0x03ff] = 0x66;
    rom[0x0400] = 0x21;
    rom.set(store(0xfffe, 3), 0x4000);
    rom[0x4005] = 0x76; // Fails immediately if the next fetch still sees bank 1.
    rom.set([
        ...store(0xdffe, 9), ...store(0xfffd, 4), ...store(0xffff, 15),
        ...store(0xfffc, 8), ...store(0x8000, 0x5a),
        ...store(0xfffc, 12), ...store(0x8000, 0xa5),
        ...store(0xfffc, 8), 0x3a, 0, 0x80, // LD A,($8000)
        ...store(0xfffc, 0), 0x3a, 0, 0x80, 0x76
    ], 3 * 0x4000 + 5);
    rom[4 * 0x4000 + 0x400] = 0x42;
    rom[15 * 0x4000] = 0x97;
    sms.loadRom(prefixed(rom));
    const reset = sms.getState();
    assert.deepEqual(reset.mapper.banks, [0, 1, 2]);
    assert.equal(sms.step(), 10);
    assert.equal(pair(sms), 13);
    assert.equal(sms.peek(0xdffe), 3);
    assert.equal(pair(sms), 13);
    assert.deepEqual(events.find(event => event.address === 0x4005),
        { kind: "fetch", pc: 0x4005, address: 0x4005, tState: 30, value: 0x3e, bank: 3 });
    assert.equal(sms.peek(0xfffe), 9); // Mirror changed, mapper did not.
    assert.equal(sms.getState().mapper.banks[1], 3);
    pair(sms);
    assert.equal(sms.peek(0x03ff), 0x66);
    assert.equal(sms.peek(0x0400), 0x42);
    pair(sms);
    assert.equal(sms.peek(0x8000), 0x97);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0x8000), 0x5a);
    pair(sms);
    assert.equal(sms.peek(0x8000), 0);
    pair(sms);
    assert.equal(sms.peek(0x8000), 0xa5);
    pair(sms);
    assert.equal(sms.step(), 13);
    assert.equal(sms.getState().a, 0x5a);
    assert.equal(events.at(-1).bank, null);
    pair(sms);
    assert.equal(sms.step(), 13);
    assert.equal(sms.getState().a, 0x97);
    assert.equal(events.at(-1).bank, 15);
    sms.step();
    assert.ok(sms.getState().halted);
    sms.powerOn();
    assert.deepEqual(sms.getState(), reset);
    assert.equal(sms.peek(0xdffe), 0);
    for (let i = 0; i < 11; i++) sms.step();
    assert.equal(sms.peek(0x8000), 0x5a); // RAM survives a power cycle.
});

test("optional cartridge RAM mirrors by chip size, survives a rejected load and clears on replacement", () => {
    const sms = new MasterSystem();
    const rom = testRom([...store(0xfffc, 8), ...store(0x8001, 0xbc), ...store(0xfffc, 12)]);
    for (const ramBytes of [0, 8192, 16384, 32768]) {
        sms.loadRom(rom, { mapper: "sega", ramBytes });
        pair(sms);
        assert.equal(sms.peek(0x8001), ramBytes ? 0 : 0xff);
        pair(sms);
        assert.equal(sms.peek(0xa001), ramBytes === 8192 ? 0xbc : ramBytes ? 0 : 0xff);
        const before = sms.getState();
        for (const options of [{ mapper: "unknown" }, { ramBytes: 512 }, { mapper: "flat", ramBytes: 8192 }]) {
            assert.throws(() => sms.loadRom(rom, options), /mapper|RAM/);
            assert.deepEqual(sms.getState(), before);
            assert.equal(sms.peek(0x8001), ramBytes ? 0xbc : 0xff);
        }
        pair(sms);
        assert.equal(sms.peek(0x8001), ramBytes === 32768 ? 0 : ramBytes ? 0xbc : 0xff);
    }
    assert.throws(() => sms.loadRom(testRom([], 65536, 0x4e), { mapper: "flat" }), /48 KiB/);
});

test("memory control gates work RAM and cartridge independently, including mapper writes", () => {
    const sms = new MasterSystem();
    const routine = [...out(0x3e, 0xe8), ...store(0xfffe, 2), ...out(0x3e, 0xa8)];
    const rom = testRom([
        ...routine.flatMap((byte, i) => store(0xc100 + i, byte)),
        ...store(0xc000, 0x41), ...out(0x3e, 0xb8), ...store(0xfffe, 3),
        ...store(0xfffc, 0x18), ...store(0xc000, 0x42), ...store(0xfffc, 0),
        ...out(0x00, 0xa8), ...out(0x3f, 0xe8),
        0xc3, 0x00, 0xc1 // Execute from work RAM while cartridge is disabled.
    ], 65536, 0x4e);
    sms.loadRom(rom);
    for (const _ of routine) pair(sms);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0xc000), 0xff);
    pair(sms);
    assert.equal(sms.getState().mapper.banks[1], 3);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0x8000), 0x42);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0xc000), 0x41);
    assert.equal(sms.peek(0xfffe), 0);
    pair(sms);
    assert.equal(sms.getState().memoryControl, 0xa8);
    sms.step();
    assert.equal(sms.getState().pc, 0xc100);
    pair(sms);
    assert.equal(sms.peek(0), 0xff);
    assert.equal(sms.peek(0xc000), 0x41);
    pair(sms);
    assert.equal(sms.peek(0xdffe), 2);
    assert.equal(sms.getState().mapper.banks[1], 3);
    pair(sms);
    assert.equal(sms.peek(0), 0x3e);
});

test("512 KiB shift is latched on the next page write and excludes the first KiB", () => {
    const sms = new MasterSystem();
    const rom = testRom([...store(0xfffc, 1), ...store(0xffff, 0x24),
        ...store(0xfffc, 0), ...store(0xfffd, 0)], 524288, 0x41);
    for (let i = 0; i < 32; i++) rom[i * 0x4000 + 0x400] = i;
    sms.loadRom(rom);
    pair(sms);
    assert.equal(sms.peek(0x4400), 1);
    pair(sms);
    assert.equal(sms.peek(0), 0x3e);
    assert.equal(sms.peek(0x0400), 24);
    assert.equal(sms.peek(0x4400), 25);
    assert.equal(sms.peek(0x8400), 28);
    pair(sms);
    assert.equal(sms.peek(0x4400), 25);
    pair(sms);
    assert.equal(sms.peek(0x8400), 4);
});

test("8 KiB firmware boots from zero, switches from RAM and binds snapshots to that firmware", () => {
    const bios = bootProgram();
    const events = [];
    const sms = new MasterSystem({ trace: e => events.push(e) });
    const rom = firstProgram();
    sms.loadRom(rom, { bios });
    bios.fill(0);
    assert.equal(sms.peek(1), 0x3e);
    assert.equal(sms.peek(0x2001), 0x3e);
    sms.step();
    assert.equal(events[0].bank, null);
    const start = sms.saveState();
    const run = () => {
        for (let i = 0; i < 40 && !sms.getState().halted; i++) sms.step();
        assert.ok(sms.getState().halted);
        assert.equal(sms.getState().memoryControl, 0xa8);
        assert.equal(sms.peek(0xc000), 4);
        assert.equal(sms.peek(0xc100), 0x5a);
        assert.equal(events.at(-1).bank, 0);
        return sms.saveState();
    };
    const end = run();
    sms.powerOn();
    assert.equal(sms.peek(1), 0x3e);
    sms.loadState(start);
    assert.deepEqual(run(), end);
    assert.throws(() => sms.loadRom(rom, {bios:bios.slice(1)}), /8 KiB/);
    assert.deepEqual(sms.saveState(), end);
    sms.loadRom(rom, {bios});
    assert.throws(() => sms.loadState(end), /profile/);
    sms.loadRom(rom);
    assert.throws(() => sms.loadState(end), /profile/);
});

test("Codemasters changes the vector bank, pages all three slots and maps optional volatile RAM", () => {
    const rom = testRom([...store(0x4000,2), ...store(0x8200,3),
        ...store(0x4000,0x82), ...store(0xa002,0x87), ...store(0x0123,1)], 65536,0x4e);
    for (let n = 0; n < 4; n++) rom[0x4000*n + 0x200] = n;
    rom[0x4000] = 0x42;
    rom[0x4000+25] = 0x76;
    const sms = new MasterSystem();
    const options = {mapper:"codemasters", ramBytes:8192};
    sms.loadRom(rom, options);
    assert.deepEqual(sms.getState().mapper.banks, [0,1,0]);
    assert.equal(sms.peek(0x8200), 0);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0x4200), 2);
    assert.equal(sms.peek(0x8200), 3);
    pair(sms);
    pair(sms);
    assert.equal(sms.peek(0x8200), 3);
    assert.equal(sms.peek(0xa002), 0x87);
    assert.equal(sms.hasBattery, false);
    assert.equal(sms.batteryDirty, false);
    const state = sms.saveState();
    sms.powerOn();
    sms.loadState(state);
    assert.equal(sms.peek(0xa002), 0x87);
    pair(sms);
    assert.equal(sms.peek(0), 0x42);
    sms.step();
    assert.ok(sms.getState().halted);
    sms.loadRom(rom);
    assert.throws(() => sms.loadState(state), /profile/);
    assert.throws(() => sms.loadRom(rom, {mapper:"codemasters", ramBytes:16384}), /RAM/);
    assert.throws(() => sms.loadRom(testRom([],49152,0x4d),options), /power of two/);
});
