import test from "node:test";
import assert from "node:assert/strict";
import { PSG, CPU_HZ } from "../dist/psg.js";
import { MasterSystem } from "../dist/masterSystem.js";
import { testRom } from "./fixtures.mjs";

function tone(chip) {
    const set = (reg, value) => {
        chip.writeFM(0xf0,reg,0);
        chip.writeFM(0xf1,value,0);
    };
    // Silent modulator, sustained carrier, F-number 290 in octave 4.
    [32,33,63,0,0,240,0,15].forEach((v,i) => set(i,v));
    set(0x10,34);
    set(0x20,25);
}

test("YM2413 programmable voice produces A4 and key off releases the carrier", () => {
    const chip = new PSG("ntsc",true);
    tone(chip);
    chip.writeFM(0xf2,1,0);
    chip.advanceTo(CPU_HZ);
    const samples = chip.drain();
    const rises = samples.reduce((n,x,i) => n + Number(x > 0 && samples[i-1] <= 0),0);
    assert.equal(samples.length,48000);
    assert.ok(Math.abs(rises-440) <= 1, String(rises));
    assert.ok(Math.max(...samples) > 0.05);
    chip.writeFM(0xf0,32,CPU_HZ);
    chip.writeFM(0xf1,9,CPU_HZ);
    chip.advanceTo(2*CPU_HZ);
    assert.ok(chip.drain().slice(-2400).every(x => x === 0));
});

test("audio control selects PSG, FM, silence or both without stopping either clock", () => {
    const render = mode => {
        const chip = new PSG("ntsc",true);
        chip.write(0x90,0);
        tone(chip);
        chip.writeFM(0xf2,mode,0);
        chip.advanceTo(72000);
        assert.equal(chip.getState().fm.ticks,1000);
        return chip.drain();
    };
    const psg = render(0), fm = render(1), silent = render(2), mixed = render(3);
    assert.ok(psg.every(x => x === 0.25));
    assert.ok(fm.some(x => x < 0));
    assert.ok(silent.every(x => x === 0));
    assert.ok(mixed.every((x,i) => Math.abs(x - psg[i] - fm[i]) < 0.000001));
});

test("FM control reads, rhythm voices and partial audio survive a slot round trip", () => {
    const out = (port, value) => [0x3e,value,0xd3,port];
    const write = (reg, value) => [...out(0xf0,reg),...out(0xf1,value)];
    const rom = testRom([...out(0x3e,0xac), ...out(0xf2,0xfd), 0xdb,0xf2, 0x32,0,0xc1,
        ...write(0x16,0x45), ...write(0x26,6), ...write(0x17,0x22),
        ...write(0x27,9), ...write(0x18,0x88), ...write(0x28,7), ...write(14,63),0x76]);
    const sms = new MasterSystem({fm:true});
    sms.loadRom(rom);
    sms.runFrame();
    assert.equal(sms.peek(0xc100), 1);
    const saved = sms.saveState();
    sms.runFrame();
    const audible = sms.drainAudio();
    assert.ok(audible.some(x => Math.abs(x) > 0.01));
    sms.loadState(saved);
    sms.runFrame();
    assert.deepEqual(sms.drainAudio(),audible);
    const plain = new MasterSystem();
    plain.loadRom(rom);
    plain.runFrame();
    assert.equal(plain.peek(0xc100), 255);
    assert.throws(() => plain.loadState(saved), /profile/);
});
