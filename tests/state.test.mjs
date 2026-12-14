import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { MasterSystem } from "../dist/masterSystem.js";
import { startRecording, recordFrame, replay } from "../dist/replay.js";
import { batteryProgram, inputProgram, prefixed, testRom } from "./fixtures.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest();
function machine(rom = batteryProgram(), options) {
    const sms = new MasterSystem();
    sms.loadRom(rom, options);
    return sms;
}

test("independent versioned RAM and state records share a normalized cartridge identity", () => {
    const sms = machine();
    const other = machine(prefixed(batteryProgram()));
    assert.equal(sms.saveKey, other.saveKey);
    assert.ok(sms.saveKey.endsWith(digest(batteryProgram()).toString("hex")));
    assert.equal(sms.batteryDirty, false);
    sms.setPad1(8);
    sms.runFrame();
    const a = sms.saveBattery();
    const state = sms.saveState();
    assert.ok(sms.batteryDirty);
    sms.markBatterySaved();
    sms.setPad1(16);
    sms.runFrame();
    assert.equal(sms.peek(0x8000), 16);
    assert.ok(sms.batteryDirty);
    const b = sms.saveBattery();
    sms.loadState(state);
    assert.equal(sms.peek(0x8000), 8);
    assert.equal(sms.batteryDirty, false);
    other.loadBattery(b);
    other.runFrame();
    assert.equal(other.peek(0x8000), 16);
    other.powerOn();
    other.runFrame();
    assert.equal(other.peek(0x8000), 16);
    other.loadState(state);
    assert.deepEqual(other.saveBattery(), a);
    a.fill(0);
    state.fill(0);
    assert.equal(other.peek(0x8000), 8);
});

test("restore rejects wrong images, profiles, versions, lengths and damage before committing", () => {
    const sms = machine();
    sms.setPad1(24);
    sms.runFrame();
    const good = sms.saveState();
    const ram = sms.saveBattery();
    const rom = batteryProgram();
    rom[0x9000] ^= 1;
    let commits = 0;
    function signed(body) { return Buffer.concat([body, digest(body)]); }
    const old = good.slice(0, -32);
    old["ts-sms/state".length] = 9;
    const damaged = good.slice();
    damaged[2000] ^= 1;
    for (const bad of [machine(rom).saveState(), machine(batteryProgram(), {ramBytes:8192}).saveState(),
        signed(old), signed(good.subarray(0, -33)), signed(good.subarray(0,-31)),
        damaged, good.subarray(1), ram, new Uint8Array(), null]) {
        assert.throws(() => sms.loadState(bad, () => commits++));
        assert.equal(commits, 0);
        assert.deepEqual(sms.saveState(), good);
    }
    assert.throws(() => sms.loadState(good, () => { throw new Error("quota"); }), /quota/);
    for (const bad of [machine(rom).saveBattery(), ram.subarray(1), good, signed(ram.subarray(0,-33))]) {
        assert.throws(() => sms.loadBattery(bad));
        assert.deepEqual(sms.saveBattery(), ram);
    }
    assert.ok(sms.batteryDirty);
    assert.deepEqual(sms.saveState(), good);
    const flat = machine(inputProgram());
    const banked = machine(inputProgram(), { mapper:"sega", ramBytes:0 });
    assert.throws(() => flat.loadState(banked.saveState()), /profile/);
    assert.throws(() => flat.saveBattery(), /No cartridge RAM/);
    assert.throws(() => new MasterSystem().saveState(), /No cartridge/);
});

test("a mid-line state preserves partial commands, pending NMI, IRQ, queued sound and the beam", () => {
    const sms = machine();
    sms.setPad1(8);
    for (let n = 0; n < 65; n++) sms.runFrame(); // wrap the PCM ring
    sms.setPad1(32);
    for (let i = 0; i < 4000; i++) sms.step();
    while (!sms.getState().vdp.commandPending) sms.step();
    const { line } = sms.getState().vdp;
    assert.ok(line > 10 && line < 180);
    sms.setIRQ(true);
    sms.setPauseButton(true);
    const snapshot = sms.saveState();
    const steps = () => {
        assert.equal(sms.step(), 11);
        sms.setIRQ(false);
        sms.setPauseButton(false);
        const audio = sms.drainAudio();
        assert.equal(audio.length, 48000);
        const pixels = sms.runFrame().pixels.slice();
        return { pixels, audio, state: sms.saveState() };
    };
    const first = steps();
    const view = Buffer.concat([Buffer.alloc(7), snapshot, Buffer.alloc(1)]).subarray(7,-1);
    sms.loadState(view);
    assert.deepEqual(sms.saveState(), snapshot);
    assert.deepEqual(steps(), first);
});

test("120 recorded frames replay both ports, switches, CPU, RAM, all pixels and PCM exactly", () => {
    const sms = machine();
    sms.runFrame();
    sms.drainAudio();
    const saved = sms.saveState();
    const recording = startRecording(sms);
    const measure = frame => ({
        state: sms.getState(), pixelHash: digest(frame.pixels), samples: sms.drainAudio(),
        ram: Uint8Array.from({length:8192}, (_, i) => sms.peek(0xc000 + i))
    });
    const expected = [];
    for (let i = 0; i < 120; i++) {
        sms.setPad1(i < 24 ? 8 : i < 90 ? 24 : 32);
        sms.setPad2((i * 7) & 63);
        sms.setPauseButton(i === 50 || i === 51);
        sms.setResetButton(i >= 90);
        expected.push(measure(recordFrame(sms, recording)));
    }
    assert.equal(sms.peek(0xc101), 1);
    assert.equal(sms.peek(0x8000), 32);
    const end = sms.saveState();
    const copy = JSON.parse(JSON.stringify(recording));
    assert.throws(() => [...replay(sms, copy)], /starting state/);
    sms.loadState(saved);
    assert.throws(() => [...replay(sms, { ...copy, inputs: [0,0,65536] })], /input/);
    assert.deepEqual(sms.saveState(), saved);
    let i = 0;
    for (const frame of replay(sms, copy)) assert.deepEqual(measure(frame), expected[i++]);
    assert.equal(i, 120);
    assert.deepEqual(sms.saveState(), end);
});

test("both battery banks and a latched shift survive restoration into a fresh machine", () => {
    const store = (addr, value) => [0x3e,value,0x32,addr & 255,addr >> 8];
    const rom = testRom([...store(0xfffc,9), ...store(0xfffe,4), ...store(0x8001,55),
        ...store(0xfffc,12), ...store(0x8001,77), ...store(0xfffc,8), 0x76], 524288, 0x41);
    const sms = machine(rom);
    for (let i = 0; i < 10; i++) sms.step();
    const other = machine(rom);
    other.loadState(sms.saveState());
    assert.equal(other.getState().mapper.shift, 24);
    assert.equal(other.peek(0x8001), 77);
    other.step();
    other.step();
    assert.equal(other.peek(0x8001), 55);
});

test("battery images cross TV standards and VDP revisions, save states cannot", () => {
    const ntsc = machine();
    ntsc.setPad1(32);
    ntsc.runFrame();
    const state = ntsc.saveState();
    for (const profile of [{timing:"pal"}, {vdp:"sms2"}, {timing:"pal", vdp:"sms2"}]) {
        const sms = new MasterSystem(profile);
        sms.loadRom(batteryProgram());
        sms.loadBattery(ntsc.saveBattery());
        assert.throws(() => sms.loadState(state), /profile/);
        const pal = profile.timing === "pal";
        const cpuHz = pal ? 3546893 : 3579545;
        const ticks = pal ? 428184 : 358416;
        assert.equal(sms.frameMilliseconds, 1000 * ticks / (cpuHz * 6));
        sms.runFrame();
        assert.equal(sms.peek(0x8000), 32);
        const first = sms.saveState();
        const run = () => {
            const frame = sms.runFrame();
            assert.equal(frame.ticks, ticks * 2);
            const audio = sms.drainAudio();
            assert.equal(audio.length, Math.floor(sms.getState().tStates * 48000 / cpuHz));
            return { audio, state: sms.saveState() };
        };
        const next = run();
        sms.loadState(first);
        assert.deepEqual(run(), next);
    }
    assert.throws(() => new MasterSystem({timing:"other"}), /Unsupported/);
    assert.throws(() => new MasterSystem({vdp:"other"}), /Unsupported/);
});
