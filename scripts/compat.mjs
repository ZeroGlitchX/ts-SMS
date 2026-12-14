// Local JSON report. Never include file paths, ROMs, saves, pixels or recorded audio.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { MasterSystem } from "../dist/masterSystem.js";
import { recordFrame, replay, startRecording } from "../dist/replay.js";

const paths = process.argv.slice(2);
if (!paths.length) throw new Error("Pass one or more local cartridge paths");
const sha = () => createHash("sha256");
const code = sha();
for (const file of ["masterSystem", "cartridge", "mappers/sega", "mappers/codemasters", "psg", "ym2413", "timing", "state", "replay", "vdp", "z80", "z80Flags"]) {
    code.update(readFileSync(new URL("../dist/" + file + ".js", import.meta.url)));
}

function measure(sms, frames) {
    const pixels = sha(), audio = sha(), devices = sha();
    let count = 0;
    for (const frame of frames) {
        pixels.update(frame.pixels);
        audio.update(sms.drainAudio());
        devices.update(JSON.stringify(sms.getState()));
        count++;
    }
    return {
        count, pixels: pixels.digest("hex"), audio: audio.digest("hex"), devices: devices.digest("hex"),
        // Includes physical RAM hidden behind mapper windows and partial VDP and PSG state.
        finalState: sha().update(sms.saveState()).digest("hex")
    };
}

function check(path) {
    const sms = new MasterSystem();
    const { id, prefixBytes } = sms.loadRom(readFileSync(path));
    let firstPicture = null;
    for (let n = 1; n <= 300; n++) {
        const frame = sms.runFrame();
        sms.drainAudio();
        if (firstPicture === null && frame.visible) {
            const colors = new Uint32Array(frame.pixels.buffer);
            if (colors.some(pixel => pixel !== colors[0])) firstPicture = n;
        }
    }
    const saved = sms.saveState();
    const recording = startRecording(sms);
    function* capture() {
        for (const [duration, buttons] of [[8,16], [48,0], [24,8], [12,24], [12,32], [16,0]]) {
            sms.setPad1(buttons);
            for (let n = 0; n < duration; n++) yield recordFrame(sms, recording);
        }
    }
    const expected = measure(sms, capture());
    sms.loadState(saved);
    const actual = measure(sms, replay(sms, recording));
    const differences = Object.keys(expected).filter(key => expected[key] !== actual[key]);
    if (differences.length || firstPicture === null) process.exitCode = 1;
    return { id, prefixBytes, firstPicture, recording, expected, differences };
}

const results = paths.map((path, index) => {
    try { return check(path); }
    catch (error) {
        process.exitCode = 1;
        return { index, error: error.path ? "Cannot read file" : error.message };
    }
});
console.log(JSON.stringify({ coreSHA256: code.digest("hex"), warmupFrames: 300, results }, null, 2));
