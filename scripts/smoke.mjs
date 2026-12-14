// Optional local check. Run twice from fresh power-on with the same bytes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { MasterSystem } from "../dist/masterSystem.js";

const frames = 300;
const kinds = ["fetch", "read", "write", "in", "out", "irq", "nmi"];
function run(bytes) {
    const hash = createHash("sha256");
    const entry = Buffer.alloc(15);
    let vdpWrites = 0;
    const sms = new MasterSystem({
        trace({ kind, pc, tState, bank, address, value }) {
            entry.writeDoubleLE(tState);
            entry.writeUInt16LE(pc, 8);
            entry.writeUInt16LE(address, 10);
            entry[12] = value;
            entry[13] = kinds.indexOf(kind);
            entry[14] = bank ?? 0xff;
            hash.update(entry);
            if (kind === "out" && (address & 0xc0) === 0x80) vdpWrites++;
        }
    });
    const { id, prefixBytes } = sms.loadRom(bytes);
    let firstPicture = null;
    for (let i = 0; i < frames; i++) {
        const frame = sms.runFrame();
        hash.update(frame.pixels);
        hash.update(sms.drainAudio());
        if (frame.visible && firstPicture === null) {
            const colors = new Uint32Array(frame.pixels.buffer);
            if (colors.some(pixel => pixel !== colors[0])) firstPicture = frame.number;
        }
    }
    hash.update(Uint8Array.from({ length: 8192 }, (_, offset) => sms.peek(0xc000 + offset)));
    return { id, prefixBytes, vdpWrites, firstPicture, state: sms.getState(), digest: hash.digest("hex") };
}

const paths = process.argv.slice(2);
if (!paths.length) throw new Error("Pass one or more local cartridge paths to npm run smoke --");
const rows = [];
for (const path of paths) {
    const bytes = readFileSync(path);
    const first = run(bytes);
    assert.deepEqual(run(bytes), first, `Inconsistent results for ${first.id}`);
    const { id, prefixBytes, state, vdpWrites, firstPicture } = first;
    rows.push({ id, prefixBytes, tStates: state.tStates, vdpWrites, firstPicture });
}
console.table(rows);
console.log(`${rows.length} repeatable cartridge runs of ${frames} native frames each.`);
