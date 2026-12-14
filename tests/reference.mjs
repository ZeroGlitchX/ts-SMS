// RGB24 SHA-256 captures from Gearsystem 21141fc, after RGB565 expansion.
// Reproduction details in docs/SAVES.md. No cartridge or pixel data included.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { MasterSystem } from "../dist/masterSystem.js";

const captures = new Map([
    ["dac4f1dcb41193cb42a96950444a87c5f2952ea66474c59a38c07b10ac411e47", [
        [300, 16, "35fd2b151a59670f9e1106055a37dfe588b49ca3c3b32f9fd7f1ff977c401caf"],
        [308, 0, "8123c216413f82bbaa0339c27a43d9822c2a043e20662b27c97874429b996e9a"],
        [778, 8, "744b9e6e5a21d3921bcbbfaa5cbb0146d0e950d43ccbf48098177f00252065d7"],
        [806, 16, "2ef9a0c7dccd261edec2b163d67a3ca8894244703d407dc1d65cedbd715bdff6"],
        [816, 32, "505cd4da57309909bc769d274292f9f539cf90dfb37c0e273759928a0e1b2205"],
        [826, 0, "16737db32a76d876ae88604fc558b2744c91db274572e5e40f89334673112fb5"],
    ]],
    ["a92d16391347d5e9ce841eae8881799848813b63407a04c4f78e7ca229cc980f", [
        [300, 16, "47e76191b79c6ebbba0a6568bca5523e23b1a9837af873ad0c406699c82697d4"],
        [308, 0, "8123c216413f82bbaa0339c27a43d9822c2a043e20662b27c97874429b996e9a"],
        [613, 8, "25fb1bb15f8f92dfff7a80e7c34e4df15523cf97253b523f278c4694c9066a83"],
        [625, 16, "c807c58dc75311d6dbf0af9efe2058128676479db6290ab47bac5d34101e82f7"],
        [631, 32, "3a677f8036739d9cf576b8d789673fe542bb5809741ad8a8497995351945f97c"],
        [641, 0, "f7bacaa18c13b3d125512e2ca1b8a070ce76cce9b90b81adb2c054e8e30ee0e1"],
    ]],
]);

const paths = process.argv.slice(2);
if (!paths.length) throw new Error("Pass the local cartridge paths listed in docs/SAVES.md");
for (const path of paths) {
    const sms = new MasterSystem();
    const { id } = sms.loadRom(readFileSync(path));
    const checks = captures.get(sms.saveKey.slice(-64));
    assert.ok(checks, "No reference capture for " + id);
    for (const [number, nextButtons, expected] of checks) {
        while (sms.getFrame().number < number - 1) sms.runFrame();
        // Gearsystem returns after the last visible scanline. Change the pad
        // there so the game sees the same input in its vertical blank handler.
        const vblank = sms.getFrame().ticks / 6 + 192 * 228;
        let cycles = sms.getState().tStates;
        while (cycles < vblank) cycles += sms.step();
        sms.setPad1(nextButtons);
        const frame = sms.runFrame();
        const rgb = frame.pixels.filter((_, i) => i % 4 !== 3);
        const actual = createHash("sha256").update(rgb).digest("hex");
        assert.equal(actual, expected, id + " at frame " + number);
    }
    console.log(id, checks.length, "frames match Gearsystem");
}
