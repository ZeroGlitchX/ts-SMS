// FluBBa's SMS test pages, built from 490c00b38c83012dee5a7a582097f080c210a3e7.
// See docs/TECHNICAL.md for build commands. No patches or writes to guest RAM.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { MasterSystem } from "../dist/masterSystem.js";

const rom = readFileSync(process.env.SMS_VDP_TEST || ".cache/SmsVdpTest/vdp.sms");
// WLA-DX stamps the build date and checksum in the two final headers.
const digest = createHash("sha256").update(rom.subarray(0, 0x7fe0)).digest("hex");
assert.equal(rom.length, 32768);
assert.equal(digest, "442a276eb38e6a5d681eee587c248b2dc49b35e8356d6c80c47ca2741fb743a3");

const results = new Map();
const timing = process.argv.includes("--pal") ? "pal" : "ntsc";
const vdp = process.argv.includes("--sms2") ? "sms2" : "sms1";
const sms = new MasterSystem({
    timing, vdp,
    trace({ kind, address, value }) {
        if (kind === "write" && address >= 0xc900 && address < 0xc93c) {
            results.set(address - 0xc900 + 1, value);
        }
    }
});
sms.loadRom(rom);
const pages = [[1, 19], [21, 36], [41, 60]];
let page = -1;
let passed = 0;
for (let frame = 0; frame < 1200 && page < pages.length; frame++) {
    sms.runFrame();
    sms.setPad1(0);
    const { pc, halted } = sms.getState();
    if (!halted) continue;
    // Only advance the SMS menu and the two completed result pages.
    if (page < 0) {
        if (pc !== 0x22cd) continue;
    } else {
        if (pc !== 0x2f89 || !results.has(pages[page][1])) continue;
        const [first, last] = pages[page];
        for (let id = first; id <= last; id++) {
            const value = results.get(id);
            const ok = value === (id === 21 ? (timing === "pal" ? 1 : 2) : 0); // 2 identifies the NTSC sequence.
            if (ok) passed++;
            console.log(id, ok ? "PASS" : "FAIL", value ?? "missing");
        }
    }
    if (++page < pages.length) sms.setPad1(16);
}
console.log(`${passed}/55 SMS checks passed (${vdp} ${timing})`);
assert.equal(page, 3, "Timed out before the last result page");
assert.equal(passed, 55);
