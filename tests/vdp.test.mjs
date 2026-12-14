import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { beaconRom } from "../dist/beacon.js";
import { FRAME_TICKS, LINE_TICKS, VDP } from "../dist/vdp.js";
import { MasterSystem } from "../dist/masterSystem.js";
import { testRom } from "./fixtures.mjs";

function command(vdp, address, code) {
    vdp.writeControl(address & 255);
    vdp.writeControl((address >> 8) | (code << 6));
}
function register(vdp, index, byte) {
    command(vdp, (index << 8) | byte, 2);
}
function write(vdp, address, data, code = 1) {
    command(vdp, address, code);
    for (const value of data) vdp.writeData(value);
}

const red = [255, 0, 0, 255], green = [0, 255, 0, 255], blue = [0, 0, 255, 255], black = [0, 0, 0, 255];
function pixel(frame, x, y = 0) {
    const at = (y * 256 + x) * 4;
    return [...frame.pixels.subarray(at, at + 4)];
}
function video(revision = "sms1") {
    const v = new VDP("ntsc", revision);
    [4, 0x40, 0x0f, 0xff, 7, 0x7f, 3, 0, 0, 0, 0xff].forEach((b, i) => register(v, i, b));
    write(v, 0x3f00, [0xd0]);
    write(v, 0x3800, [1, 0]);
    write(v, 0x20, [0x80, 0, 0, 0]);
    write(v, 1, [3], 3);
    write(v, 17, [0x0c, 0x30], 3);
    return v;
}
function finish(v) {
    v.advanceTo(v.frameTicks + FRAME_TICKS);
    return v.getFrame();
}
function sprites(v, xs, y = 0xff) {
    write(v, 0x3f00, [...xs.map(() => y), 0xd0]);
    write(v, 0x3f80, xs.flatMap(x => [x, 1]));
}

test("shared address wraps, reads prefetch and partial commands cancel on data or status", () => {
    const v = new VDP();
    write(v, 0x3fff, [0xa5, 0x5a]);
    command(v, 0x3fff, 0);
    assert.equal(v.getState().address, 0);
    assert.equal(v.readData(), 0xa5);
    assert.equal(v.readData(), 0x5a);
    v.writeControl(0x20);
    v.readStatus();
    command(v, 0, 0);
    assert.equal(v.readData(), 0x5a);
    write(v, 0x22, [0xcc], 3);
    v.writeControl(0x42);
    assert.equal(v.readData(), 0xcc);
    assert.equal(v.getState().address, 0x43);
    assert.equal(v.getState().commandPending, false);
    v.writeControl(0x64);
    v.writeData(0x77);
    assert.equal(v.getState().commandPending, false);
    assert.equal(v.getState().address, 0x65);
    register(v, 0x30, 0x44); // Bits 12 and 13 are ignored.
    register(v, 15, 0xff);
    assert.equal(v.getState().registers[0], 0x44);
    assert.equal(v.getState().registers.length, 11);
});

test("planar tile, both flips, palette selection, CRAM wrap and mid-line port writes", () => {
    const v = video();
    const first = finish(v);
    assert.deepEqual(pixel(first, 0), red);
    assert.deepEqual(pixel(first, 1), black);
    write(v, 0x3801, [2]);
    assert.deepEqual(pixel(finish(v), 7), red);
    write(v, 0x3801, [4 | 8]);
    assert.deepEqual(pixel(finish(v), 0, 7), green);
    write(v, 0x3801, [0]);
    write(v, 32, [255]);
    v.advanceTo(v.frameTicks + (47 + 3) * 4);
    write(v, 33, [0xf0], 3);
    const changed = finish(v);
    assert.deepEqual(pixel(changed, 3), red);
    assert.deepEqual(pixel(changed, 4), blue);
});

test("scroll locks, fine displacement, left mask and a frame-latched Y offset", () => {
    const v = video();
    register(v, 8, 3);
    write(v, 0x3880, [1, 0]);
    const shifted = finish(v);
    assert.deepEqual(pixel(shifted, 0), black);
    assert.deepEqual(pixel(shifted, 3), red);
    register(v, 0, 0x44);
    const locked = finish(v);
    assert.deepEqual(pixel(locked, 0), red);
    assert.deepEqual(pixel(locked, 3, 16), red);
    register(v, 0, 0x84);
    register(v, 8, 0);
    register(v, 9, 8);
    write(v, 0x3830, [1, 0]);
    v.advanceTo(v.frameTicks + LINE_TICKS);
    register(v, 9, 0);
    const vertical = finish(v);
    assert.deepEqual(pixel(vertical, 0), black);
    assert.deepEqual(pixel(vertical, 192), red);
    assert.deepEqual(pixel(vertical, 0, 8), red);
    assert.deepEqual(pixel(finish(v), 0), red);
    register(v, 0, 0x24);
    register(v, 7, 2);
    sprites(v, [0]);
    assert.deepEqual(pixel(finish(v), 0), blue);
});

test("SMS1 R2, R3 and R4 mask name rows and independent pattern plane pairs", () => {
    const v = video();
    register(v, 2, 0x0e);
    assert.deepEqual(pixel(finish(v), 0, 128), red);
    write(v, 0x3800, [67, 0]);
    write(v, 4, [0x30, 0x0c], 3);
    write(v, 3 * 32 + 2, [0x80]);
    register(v, 3, 0);
    register(v, 4, 0);
    assert.deepEqual(pixel(finish(v), 0), green); // Low planes from tile 1, high from tile 3.
    register(v, 3, 0xff);
    assert.deepEqual(pixel(finish(v), 0), blue);
    register(v, 4, 7);
    assert.deepEqual(pixel(finish(v), 0), black);
});

test("SMS1 sprite masks, bank select, tall sprites, zoom, shift and background priority", () => {
    const v = video();
    sprites(v, [0]);
    write(v, 0x3f81, [193]);
    register(v, 6, 0);
    assert.deepEqual(pixel(finish(v), 0), green);
    register(v, 5, 0x7e);
    assert.deepEqual(pixel(finish(v), 0), red);
    register(v, 5, 0x7f);
    register(v, 6, 7);
    register(v, 0, 12);
    register(v, 1, 0x43);
    write(v, 0x3f80, [8, 3]);
    write(v, 0x2040, [0x80]);
    write(v, 0x2060, [0, 0x80]);
    write(v, 0x3801, [16]);
    const single = finish(v);
    assert.deepEqual(pixel(single, 0, 1), green);
    assert.deepEqual(pixel(single, 1, 1), black);
    // With five active sprites, only the first doubles horizontally on SMS1.
    sprites(v, [8, 32, 64, 96, 128]);
    write(v, 0x3f80, [8, 3, 32, 3]);
    const f = finish(v);
    assert.deepEqual(pixel(f, 0), red);
    assert.deepEqual(pixel(f, 1, 1), green);
    assert.deepEqual(pixel(f, 0, 16), blue);
    assert.deepEqual(pixel(f, 2, 16), black);
    assert.deepEqual(pixel(f, 24, 16), blue);
    assert.deepEqual(pixel(f, 25, 16), black);
});

test("overflow, collision and visibility are independent and each flag clears on status read", () => {
    const v = video();
    sprites(v, [0, 8, 16, 24, 32, 40, 48, 56, 0]);
    v.advanceTo(24 * 4 - 1);
    assert.equal(v.readStatus() & 0x60, 0);
    v.advanceTo(24 * 4);
    assert.equal(v.readStatus() & 0x60, 0x40);
    v.advanceTo(LINE_TICKS);
    assert.equal(v.readStatus() & 0x60, 0);
    sprites(v, [128, 128], 0);
    const collision = LINE_TICKS + (59 + 128) * 4;
    v.advanceTo(collision - 1);
    assert.equal(v.readStatus() & 0x60, 0);
    v.advanceTo(collision);
    assert.equal(v.readStatus() & 0x60, 0x20);
    assert.equal(v.readStatus() & 0x60, 0);
    register(v, 1, 0);
    sprites(v, [8, 8], 1);
    v.advanceTo(3 * LINE_TICKS);
    assert.equal(v.readStatus() & 0x60, 0);
});

test("the NTSC vertical counter changes at dot 23 and jumps from DA back to D5", () => {
    const v = new VDP();
    for (let y = 0; y < 262; y++) {
        const change = y * LINE_TICKS + 23 * 4;
        const old = v.vCounter;
        v.advanceTo(change - 1);
        assert.equal(v.vCounter, old);
        v.advanceTo(change);
        assert.equal(v.vCounter, y <= 218 ? y : y - 6);
    }
    assert.equal(v.vCounter, 255);
});

test("port aliases and TH rising edges latch and hold H at the I/O strobe", () => {
    const sms = new MasterSystem();
    const out = (port, value) => [0x3e, value, 0xd3, port];
    sms.loadRom(testRom([
        ...out(0x01, 0x55), ...out(0x3f, 0xff), 0xdb, 0x41, 0xdb, 0x7f,
        ...out(0x81, 0xff), ...out(0xbf, 0x7f), ...out(0x8a, 0xa5),
        ...out(0x91, 0xff), ...out(0x83, 0x3f), 0xdb, 0xbe
    ]));
    for (let i = 0; i < 5; i++) sms.step();
    assert.equal(sms.getState().a, 2); // T34, dot 51
    sms.step();
    assert.equal(sms.getState().a, 2);
    for (let i = 0; i < 11; i++) sms.step();
    assert.equal(sms.getState().a, 0xa5);
});

test("pending line and frame IRQs survive masking and clear together on status read", () => {
    const v = video();
    register(v, 10, 2);
    finish(v);
    v.readStatus();
    register(v, 0, 0x14);
    const lineSignal = FRAME_TICKS + 2 * LINE_TICKS + 26 * 4 + 10;
    v.advanceTo(lineSignal - 1);
    assert.equal(v.irq, false);
    v.advanceTo(lineSignal);
    assert.ok(v.irq);
    register(v, 0, 4);
    assert.equal(v.irq, false);
    const frameFlag = FRAME_TICKS + 193 * LINE_TICKS + 24 * 4;
    v.advanceTo(frameFlag - 1);
    assert.equal(v.getState().status & 128, 0);
    v.advanceTo(frameFlag);
    assert.equal(v.getState().status & 128, 128);
    register(v, 1, 0x60);
    assert.equal(v.irq, false);
    v.advanceTo(frameFlag + 10);
    assert.ok(v.irq);
    assert.ok(v.getState().linePending);
    assert.equal(v.readStatus() & 128, 128);
    assert.equal(v.irq, false);
    assert.equal(v.getState().linePending, false);
});

test("frame IRQ wakes HALT and remains asserted through IM 1 entry until IN ($BF)", () => {
    const rom = testRom([0x31, 0, 0xd0, 0xed, 0x56, 0x3e, 0x20, 0xd3, 0xbf,
        0x3e, 0x81, 0xd3, 0xbf, 0xfb, 0x76]);
    rom.set([0xdb, 0xbf, 0xed, 0x4d], 0x38);
    const sms = new MasterSystem();
    sms.loadRom(rom);
    for (let i = 0; i < 9; i++) sms.step();
    assert.ok(sms.getState().halted);
    for (let i = 0; i < 12000 && sms.step() === 4; i++) { /* halted M1 */ }
    assert.equal(sms.getState().pc, 0x38);
    assert.equal(sms.getState().irq, true);
    sms.step();
    assert.equal(sms.getState().a & 128, 128);
    assert.equal(sms.getState().irq, false);
});

test("1,000 NTSC frame timestamps stay exact across instruction overshoot", () => {
    const sms = new MasterSystem();
    sms.loadRom(testRom([0xc3, 0, 0]));
    for (let n = 1; n <= 1000; n++) {
        const f = sms.runFrame();
        assert.equal(f.ticks, n * 358416);
        assert.equal(f.number, n);
        const { tStates, vdp } = sms.getState();
        assert.equal(vdp.ticks, tStates * 6);
        assert.ok(vdp.ticks >= f.ticks && vdp.ticks < f.ticks + 60);
    }
});

test("Beacon Point draws through the CPU ports, animates and restarts deterministically", () => {
    const outputs = new Set();
    const sms = new MasterSystem({ trace(event) {
        if (event.kind === "out") outputs.add(event.address & 255);
    } });
    sms.loadRom(beaconRom());
    const hash = f => createHash("sha256").update(f.pixels).digest("hex");
    for (let run = 0; run < 2; run++) {
        sms.powerOn();
        for (let i = 0; i < 6; i++) assert.equal(sms.runFrame().visible, false);
        const first = sms.runFrame();
        assert.equal(first.visible, true);
        assert.equal(hash(first), "d3756d6acbd7289db2a1846cefadf3d37b43860b436cfb47a6d42995ae8860ef");
        for (let i = 8; i < 16; i++) sms.runFrame();
        assert.equal(hash(sms.runFrame()), "737859206ddfd4359202da355609b12ef021bd162f31fa7768f1f8a153b45bac");
    }
    assert.deepEqual([...outputs], [0xbf, 0xbe]);
});

test("SMS2 ignores legacy address masks and doubles the last zoomed sprite horizontally", () => {
    const v = video("sms2");
    register(v, 2, 0x0e);
    assert.deepEqual(pixel(finish(v), 0, 128), black);
    write(v, 0x3800, [67,0]);
    register(v, 3, 0);
    register(v, 4, 0);
    write(v, 3 * 32 + 2, [0x80]);
    write(v, 4, [0x30,0x0c], 3);
    assert.deepEqual(pixel(finish(v), 0), black);
    sprites(v, [16]);
    register(v, 5, 0x7e);
    register(v, 6, 0);
    register(v, 1, 0x41);
    write(v, 0x3f81, [193]);
    assert.deepEqual(pixel(finish(v), 16), black);
    write(v, 193 * 32, [0x80]);
    const frame = finish(v);
    assert.deepEqual(pixel(frame, 16), green);
    assert.deepEqual(pixel(frame, 17), green);
    assert.deepEqual(pixel(frame, 18), black);
});

test("PAL 192-line counter runs 00–F2, BA–FF over 313 scanlines", () => {
    const v = new VDP("pal");
    for (let line = 0; line < 313; line++) {
        v.advanceTo(line * LINE_TICKS + 23 * 4);
        assert.equal(v.vCounter, line <= 0xf2 ? line : line - 57);
    }
    v.advanceTo(313 * LINE_TICKS);
    assert.equal(v.frameNumber, 1);
    assert.equal(v.frameTicks, 428184);
});
