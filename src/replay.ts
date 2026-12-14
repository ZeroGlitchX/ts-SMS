import type { MasterSystem } from "./masterSystem.js";
import { digestHex } from "./state.js";

/** One sample per native frame. Capture after applying the host controls. */
export interface Recording {
    version: 1;
    profile: string;
    start: string;
    inputs: number[];
}

export function startRecording(machine: MasterSystem): Recording {
    return { version: 1, profile: machine.saveKey, start: digestHex(machine.saveState()), inputs: [] };
}

export function recordFrame(machine: MasterSystem, recording: Recording) {
    if (recording.profile !== machine.saveKey) throw new Error("Recording belongs to another cartridge");
    const { pad1, pad2, pausePressed, resetPressed } = machine.getState();
    const input = pad1 | (pad2 << 6) | (pausePressed ? 4096 : 0) | (resetPressed ? 8192 : 0);
    const frame = machine.runFrame();
    recording.inputs.push(input);
    return frame;
}

/** Begin at the exact recorded state, with the same audio drain schedule. */
export function* replay(machine: MasterSystem, recording: Recording) {
    if (recording.version !== 1 || recording.profile !== machine.saveKey
        || recording.start !== digestHex(machine.saveState())) {
        throw new Error("Recording requires its original starting state");
    }
    if (!Array.isArray(recording.inputs)) throw new Error("Invalid recording");
    const inputs = [...recording.inputs];
    for (const input of inputs) {
        if (!Number.isInteger(input) || input < 0 || input > 0x3fff) throw new Error("Invalid input sample");
    }
    for (const input of inputs) {
        machine.setPad1(input);
        machine.setPad2(input >> 6);
        machine.setPauseButton(Boolean(input & 4096));
        machine.setResetButton(Boolean(input & 8192));
        yield machine.runFrame();
    }
}
