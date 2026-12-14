import assert from "node:assert/strict";
import test from "node:test";
import { MasterSystem } from "../dist/masterSystem.js";
import { testRom } from "./fixtures.mjs";

test("both controllers use active-low aliases and Reset is a level independent of Pause", () => {
    const sms = new MasterSystem();
    sms.loadRom(testRom([0xdb,0xdc,0xdb,0xdd,0xdb,0xc0,0xdb,0xff,0xdb,0xdc,0xdb,0xdd]));
    function read() {
        assert.equal(sms.step(), 11);
        return sms.getState().a;
    }
    assert.equal(read(), 0xff);
    assert.equal(read(), 0xff);
    sms.setPad1(0x39); // Up, Right, 1 and 2
    sms.setPad2(0x26); // Down, Left and 2
    sms.setResetButton(true);
    assert.equal(read(), 0x46);
    assert.equal(read(), 0xe6);
    sms.setPad1(0);
    sms.setPad2(0);
    sms.setResetButton(false);
    assert.equal(read(), 255);
    assert.equal(read(), 255);
    sms.setPauseButton(true);
    assert.equal(sms.step(), 11);
    assert.equal(sms.getState().pc, 0x66);
    sms.setResetButton(true);
    sms.powerOn();
    assert.equal(sms.getState().resetPressed, false);
    assert.equal(sms.getState().pausePressed, false);
});

test("export TR and TH outputs override pad levels and memory control can gate controller reads", () => {
    const sms = new MasterSystem();
    const output = (p, v) => [0x3e,v,0xd3,p];
    const read = [0xdb,0xdc,0xdb,0xdd];
    sms.loadRom(testRom([...output(0x3f,0), ...read, ...output(1,0xf0), ...read,
        ...output(0x3e,0xac), ...read]));
    function check(a,b) {
        sms.step(); sms.step();
        sms.step(); assert.equal(sms.getState().a, a);
        sms.step(); assert.equal(sms.getState().a, b);
    }
    check(0xdf, 0x37);
    sms.setPad1(0x21);
    sms.setPad2(0x30);
    check(0xfe, 0xfb);
    check(0xff, 0xff);
});
