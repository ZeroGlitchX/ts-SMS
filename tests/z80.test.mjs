import assert from "node:assert/strict";
import test from "node:test";
import { MasterSystem } from "../dist/masterSystem.js";
import { Z80 } from "../dist/z80.js";
import { testRom } from "./fixtures.mjs";

function machine(program, vector = 0xff) {
    const memory = new Uint8Array(65536);
    memory.set(program);
    const ports = [];
    const cpu = new Z80({
        read: address => memory[address],
        write(address, value) { memory[address] = value; },
        input(port) { ports.push(["in", port]); return 0x5a; },
        output(port, value) { ports.push(["out", port, value]); },
        acknowledge: () => vector
    });
    return { cpu, s: cpu.state, memory, ports };
}

test("HALT refresh, IM 1 acknowledge, stack writes and RETI have exact bus timing", () => {
    const events = [];
    const sms = new MasterSystem({ trace: event => events.push(event) });
    const rom = testRom([0x31, 0xf0, 0xdf, 0xed, 0x56, 0xfb, 0x76, 0x3c]);
    rom.set([0xed, 0x4d], 0x38);
    sms.loadRom(rom);
    assert.deepEqual(Array.from({ length: 5 }, () => sms.step()), [10, 8, 4, 4, 4]);
    assert.equal(sms.getState().pc, 7);
    assert.equal(sms.getState().r, 6);
    assert.ok(sms.getState().halted);
    sms.setIRQ(true);
    assert.equal(sms.step(), 13);
    assert.deepEqual(events.slice(-5).map(e => [e.tState, e.pc, e.kind, e.address, e.value]), [
        [22, 6, "fetch", 6, 0x76], [26, 7, "fetch", 7, 0x3c],
        [30, 7, "irq", 7, 0xff], [37, 7, "write", 0xdfef, 0], [40, 7, "write", 0xdfee, 7]
    ]);
    const s = sms.getState();
    assert.equal(s.tStates, 43);
    assert.equal(s.pc, 0x38);
    assert.equal(s.r, 7);
    assert.equal(s.sp, 0xdfee);
    assert.equal(s.a, 0);
    assert.equal(s.halted, false);
    assert.equal(s.iff1, false);
    assert.equal(s.iff2, false);
    sms.setIRQ(false);
    assert.equal(sms.step(), 14);
    assert.equal(sms.getState().pc, 7);
    assert.equal(sms.getState().sp, 0xdff0);
    sms.step();
    assert.equal(sms.getState().a, 1);
});

test("a held Pause edge wakes HALT once, takes precedence over IRQ and RETN restores IFF1", () => {
    const sms = new MasterSystem();
    const rom = testRom([0x31, 0, 0xd0, 0xfb, 0x76, 0x00]);
    rom.set([0xed, 0x45], 0x66);
    sms.loadRom(rom);
    sms.setIRQ(true);
    sms.step();
    sms.step();
    assert.ok(sms.getState().eiDelay);
    assert.equal(sms.step(), 4); // EI inhibits the asserted IRQ through HALT.
    assert.ok(sms.getState().halted);
    sms.setPauseButton(true);
    assert.equal(sms.step(), 11);
    assert.equal(sms.getState().pc, 0x66);
    assert.equal(sms.getState().iff1, false);
    assert.equal(sms.getState().iff2, true);
    sms.setPauseButton(true);
    assert.equal(sms.step(), 14);
    assert.equal(sms.getState().pc, 5);
    assert.ok(sms.getState().iff1);
    assert.equal(sms.step(), 13); // IM 0, default $FF on the bus
    assert.equal(sms.getState().pc, 0x38);
    sms.setPauseButton(false);
    sms.setPauseButton(true);
    sms.setPauseButton(false);
    assert.equal(sms.step(), 11); // Short press latched even with IFF1 clear.
    assert.equal(sms.getState().pc, 0x66);
    sms.step();
    assert.equal(sms.getState().iff1, false);
});

test("IM 0 executes the supplied opcode and IM 2 wraps the vector lookup at $FFFF", () => {
    const { cpu, s, memory } = machine([], 0xd7); // RST $10
    Object.assign(s, { pc: 0x1234, sp: 1, iff1: true, iff2: true });
    cpu.setIRQ(true);
    assert.equal(cpu.step(), 13);
    assert.equal(s.pc, 0x10);
    assert.equal(memory[0], 0x12);
    assert.equal(memory[0xffff], 0x34);
    const im2 = machine([0xab]);
    im2.memory[0xffff] = 0xcd;
    Object.assign(im2.s, { i: 0xff, pc: 0x7654, sp: 0x4000, im: 2, iff1: true });
    im2.cpu.setIRQ(true);
    assert.equal(im2.cpu.step(), 19);
    assert.equal(im2.s.pc, 0xabcd);
    assert.deepEqual([...im2.memory.slice(0x3ffe, 0x4000)], [0x54, 0x76]);
});

test("DI cancels deferred IRQ and an IRQ immediately after LD A,I clears P/V", () => {
    const { cpu, s } = machine([0xfb, 0xf3, 0xfb, 0xed, 0x57]);
    cpu.setIRQ(true);
    assert.deepEqual(Array.from({ length: 4 }, () => cpu.step()), [4, 4, 4, 9]);
    assert.equal(s.pc, 5);
    assert.ok(s.f & 4);
    assert.equal(cpu.step(), 13);
    assert.equal(s.f & 4, 0);
});

test("LDIR can be interrupted between transfers and resumes at the ED prefix", () => {
    const { cpu, memory, s } = machine([0xed, 0xb0]);
    Object.assign(s, { h: 1, d: 2, c: 2, sp: 0x4000 });
    memory.set([0x39, 0x7f], 0x100);
    memory.set([0xed, 0x45], 0x66);
    assert.equal(cpu.step(), 21);
    assert.equal(s.pc, 0);
    assert.equal(s.c, 1);
    assert.deepEqual([...memory.slice(0x200, 0x202)], [0x39, 0]);
    cpu.requestNMI();
    assert.equal(cpu.step(), 11);
    assert.equal(cpu.step(), 14);
    assert.equal(s.pc, 0);
    assert.equal(cpu.step(), 16);
    assert.equal(s.pc, 2);
    assert.equal(s.c, 0);
    assert.equal(s.f & 4, 0);
    assert.equal(memory[0x201], 0x7f);
});

test("repeated index prefixes, indexed CB copies and ED cancellation preserve R bit 7", () => {
    const { cpu, memory, s } = machine([
        0xdd, 0xfd, 0x21, 0, 0x20, // LD IY,$2000
        0xfd, 0x66, 0xff,         // LD H,(IY-1)
        0xfd, 0xcb, 0xff, 0,      // RLC (IY-1),B
        0xfd, 0xed, 0x63, 0, 0x40 // LD ($4000),HL
    ]);
    s.r = 0xfe;
    memory[0x1fff] = 0x81;
    assert.equal(cpu.step(), 18);
    assert.equal(s.r, 0x81);
    assert.equal(cpu.step(), 19);
    assert.equal(s.iy, 0x2000);
    assert.equal(s.h, 0x81);
    assert.equal(cpu.step(), 23);
    assert.equal(s.r, 0x85);
    assert.equal(s.b, 3);
    assert.equal(memory[0x1fff], 3);
    assert.equal(s.f, 5);
    assert.equal(cpu.step(), 24);
    assert.equal(s.r, 0x88);
    assert.equal(memory[0x4001], 0x81);
});

test("alternate register sets, decimal carry and both conditional JR paths", () => {
    const { cpu, s } = machine([0x08, 0xd9, 0xc6, 1, 0x27, 0x20, 2, 0x28, 2, 0, 0, 0x08, 0xd9]);
    Object.assign(s, { a: 0x12, f: 1, afAlt: 0x9900, bcAlt: 0x1234, deAlt: 0x5678, hlAlt: 0x9abc });
    for (let i = 0; i < 4; i++) cpu.step();
    assert.equal(s.a, 0);
    assert.equal(s.f, 0x55);
    assert.deepEqual([s.b, s.c, s.d, s.e, s.h, s.l], [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc]);
    assert.equal(cpu.step(), 7);
    assert.equal(cpu.step(), 12);
    assert.equal(s.pc, 11);
    cpu.step();
    cpu.step();
    assert.deepEqual([s.a, s.f, s.afAlt, s.bcAlt, s.deAlt, s.hlAlt], [0x12, 1, 0x55, 0x1234, 0x5678, 0x9abc]);
});

test("block I/O uses all 16 port bits and decrements B on opposite sides of the transfer", () => {
    const { cpu, memory, s, ports } = machine([0xed, 0xb2, 0x06, 2, 0xed, 0xbb]); // INIR, LD B,2, OTDR
    Object.assign(s, { b: 2, c: 0xbe, h: 0x20 });
    memory[0x2002] = 0xa5;
    assert.deepEqual(Array.from({ length: 5 }, () => cpu.step()), [21, 16, 7, 21, 16]);
    assert.equal(memory[0x2000], 0x5a);
    assert.deepEqual(ports, [
        ["in", 0x02be], ["in", 0x01be], ["out", 0x01be, 0xa5], ["out", 0x00be, 0x5a]
    ]);
});
