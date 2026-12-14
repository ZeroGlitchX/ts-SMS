import assert from "node:assert/strict";
import test from "node:test";
import { PSG, CPU_HZ, SAMPLE_RATE } from "../dist/psg.js";
import { MasterSystem } from "../dist/masterSystem.js";
import { testRom } from "./fixtures.mjs";

test("tone latches take effect immediately, continuation bytes target the last selected register", () => {
    const chip = new PSG();
    chip.write(0xab, 0);
    assert.equal(chip.getState().periods[1], 11);
    chip.write(0x32, 1);
    chip.write(0xa1, 2);
    chip.write(0xb2, 3);
    chip.write(0x05, 4);
    chip.write(0xe0, 5);
    chip.write(0x07, 6);
    assert.deepEqual(chip.getState().periods, [0, 0x321, 0]);
    assert.deepEqual(chip.getState().attenuation, [15, 5, 15, 15]);
    assert.equal(chip.getState().noise, 7);
});

test("the internal divider gives 440 Hz for period 254 and exactly 48,000 samples per second", () => {
    const psg = new PSG();
    psg.write(0x8e, 0);
    psg.write(0x0f, 0);
    psg.write(0x90, 0);
    psg.advanceTo(CPU_HZ);
    const audio = psg.drain();
    assert.equal(audio.length, SAMPLE_RATE);
    assert.equal(psg.drain().length, 0);
    let rising = 0;
    audio.forEach((x, i) => { if (x > 0 && audio[i-1] <= 0) rising++; });
    assert.equal(rising, 440);
    assert.equal(Math.max(...audio), 0.25);
    assert.equal(Math.min(...audio), -0.25);
    psg.write(0x9f, CPU_HZ);
    psg.advanceTo(CPU_HZ * 3);
    const tail = psg.drain();
    assert.equal(tail.length, SAMPLE_RATE);
    assert.ok(tail.every(sample => sample === 0));
});

test("sample integration preserves sub-sample volume changes and silent power-on", () => {
    const psg = new PSG();
    psg.write(0x90, 30);
    psg.write(0x9f, 48);
    psg.advanceTo(150);
    assert.deepEqual([...psg.drain()], [Math.fround(18 * 48000 * 0.25 / CPU_HZ), 0]);
    psg.write(0x81, 150);
    psg.write(0x9a, 150);
    psg.advanceTo(300);
    assert.ok(Math.abs(psg.drain()[1] - 0.025) < 0.00001);
});

test("periodic and white noise use 16 bits, the three fixed rates, reset and tone 2 edges", () => {
    for (let mode = 0; mode < 3; mode++) {
        const chip = new PSG();
        const period = 512 << mode;
        chip.write(0xe0 | mode, 0);
        chip.advanceTo(period - 1);
        assert.equal(chip.getState().shift, 0x8000);
        chip.advanceTo(period);
        assert.equal(chip.getState().shift, 0x4000);
        chip.advanceTo(16 * period);
        assert.equal(chip.getState().shift, 0x8000);
        assert.equal(chip.getState().noiseOutput, 1);
    }
    const white = new PSG();
    white.write(0xe4, 0);
    white.advanceTo(512 * 13);
    assert.equal(white.getState().shift, 0x8004);
    white.write(0xe4, 512 * 13);
    assert.equal(white.getState().shift, 0x8000);
    const linked = new PSG();
    linked.write(0xc5, 0);
    linked.write(0xe3, 0);
    linked.advanceTo(16);
    assert.equal(linked.getState().shift, 0x4000);
    linked.advanceTo(16 * 10);
    assert.equal(linked.getState().shift, 0x4000);
    linked.advanceTo(16 * 11);
    assert.equal(linked.getState().shift, 0x2000);
});

test("PCM is identical across host block sizes and drain boundaries", () => {
    function render(block) {
        const psg = new PSG();
        const samples = [];
        let now = 0;
        for (const [t, b] of [[0,0x8e],[10,0x0f],[81,0x95],[123,0xe5],[221,0xf2],
            [986,0xc9],[3551,0x12],[8000,0xd1],[11218,0xe3],[23413,0x9f],[29931,0xdf],[38421,0xff]]) {
            while (now + block < t) {
                psg.advanceTo(now += block);
                samples.push(...psg.drain());
            }
            psg.write(b,t);
            now = t;
        }
        psg.advanceTo(59736);
        return [...samples,...psg.drain()];
    }
    const result = render(100000);
    assert.equal(result.length, 801);
    for (const block of [7, 95, 228, 717]) assert.deepEqual(render(block), result);
});

test("CPU writes through all PSG aliases take effect at the strobe and reset clears audio", () => {
    const events = [];
    const sms = new MasterSystem({ trace: e => { if (e.kind === "out") events.push(e); } });
    const command = (port,b) => [0x3e,b,0xd3,port];
    sms.loadRom(testRom([...command(0x40,0x90), ...command(0x41,0x9f),
        ...command(0x7e,0x81), ...command(0x7f,0x01), 0x76]));
    sms.runFrame();
    assert.deepEqual(events.map(e => e.tState), [14,32,50,68]);
    const samples = sms.drainAudio();
    assert.equal(samples[0], Math.fround(18 * 48000 * 0.25 / CPU_HZ));
    assert.ok(samples.subarray(1).every(x => x === 0));
    assert.equal(sms.getState().psg.periods[0], 17);
    sms.runFrame();
    sms.powerOn();
    assert.equal(sms.drainAudio().length, 0);
    assert.deepEqual(sms.getState().psg.attenuation, [15,15,15,15]);
});
