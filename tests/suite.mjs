// Optional external test. Navigate the stock v0.38 cartridge using only the
// two pads and console switches. Compare the actual pixels and audio output.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { MasterSystem } from "../dist/masterSystem.js";

const rom = readFileSync(process.env.SMS_TEST_SUITE || ".cache/SMSTestSuite.sms");
assert.equal(createHash("sha256").update(rom).digest("hex"),
    "edbe62071e94cbd10faa51f9035159f36b1b2fae8e3e4bec2a0f20848d877ebb");
let sms = new MasterSystem();
sms.loadRom(rom);
function run(pad, frames, pad2 = 0) {
    sms.setPad1(pad);
    sms.setPad2(pad2);
    for (let i = 0; i < frames; i++) sms.runFrame();
    return sms.drainAudio();
}
function menu(index) {
    sms.powerOn();
    run(0,120);
    for (let i = 0; i < index; i++) {
        run(2,4);
        run(0,6);
    }
    run(16,5);
    run(0,52);
}
function pixel(x, y) {
    const offset = (256 * y + x) * 4;
    return [...sms.getFrame().pixels.subarray(offset, offset+3)];
}
menu(0);
run(2,5);
run(0,5);
run(16,5);
run(0,50);
for (const [row,y] of [40,72,104,136].entries()) {
    for (const [level,x] of [56,106,152,211].entries()) {
        const expected = [0,1,2].map(channel => channel === row || row === 3 ? level * 85 : 0);
        assert.deepEqual(pixel(x,y), expected);
    }
}
console.log("Color bars: all 16 samples matched");

menu(2);
function lit(...expected) {
    const points = [[83,28],[98,44],[70,44],[164,51],[196,51],[12,97],[232,98]];
    points.forEach(([x,y],i) => {
        assert.deepEqual(pixel(x,y),expected.includes(i) ? [255,255,170] : [0,0,0]);
    });
}
lit();
run(25,10); lit(0,1,3);  // Up + Right + 1
run(0,6); lit();
run(0,5,37); lit(0,2,4); // Player 2 Up + Left + 2
run(0,5); lit();
sms.setResetButton(true);
run(0,5); lit(5);
sms.setResetButton(false);
run(0,5); lit();
sms.setPauseButton(true);
run(0,4); lit(6);
console.log("Pad screen: both ports, simultaneous presses, release, Reset and Pause matched");

menu(1);
const trace = [];
for (const [index, button] of [1,8,2,4].entries()) {
    const samples = run(button,30);
    const { psg } = sms.getState();
    const active = psg.attenuation.map((n,i) => n < 15 ? i : -1).filter(i => i >= 0);
    assert.deepEqual(active, [index]);
    const hash = createHash("sha256");
    const pcm = Buffer.alloc(samples.length * 2);
    let sum = 0;
    samples.forEach((s,i) => {
        sum += s*s;
        pcm.writeInt16LE(Math.round(32767 * s), 2*i);
    });
    assert.ok(sum > 0 && samples.length >= 24000);
    trace.push({ channel: index, tState: psg.tStates, samples: samples.length,
        rms: Math.sqrt(sum / samples.length).toFixed(5), sha256: hash.update(pcm).digest("hex") });
}
console.table(trace);

// The stock diagnostic only offers the next menu when it detects FM control.
sms = new MasterSystem({fm:true});
sms.loadRom(rom);
for (const choice of [1,2]) {
    menu(1);
    for (let i = 0; i < choice; i++) {
        run(2,4);
        run(0,6);
    }
    run(16,5);
    run(0,52);
    const {fm, attenuation} = sms.getState().psg;
    assert.equal(fm.control,3);
    assert.ok(fm.registers.slice(32,41).some(value => value & 16));
    assert.equal(attenuation.some(n => n < 15), choice === 2);
    const saved = sms.saveState();
    const frames = Array.from({length:120}, () => run(0,1));
    const end = sms.saveState();
    const count = frames.reduce((n,audio) => n + audio.length,0);
    const sum = frames.reduce((n,audio) => audio.reduce((s,x) => s + x*x,n),0);
    const rms = Math.sqrt(sum / count);
    assert.ok(count >= 96000 && rms > 0.001 && rms < 1);
    sms.loadState(saved);
    for (const samples of frames) assert.deepEqual(run(0,1),samples);
    assert.deepEqual(sms.saveState(),end);
    console.log(choice === 1 ? "FM" : "FM + PSG", count, "samples, RMS", rms.toFixed(5), "replay passed");
}
