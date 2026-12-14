import { MasterSystem, type CartridgeOptions, type MachineOptions } from "./masterSystem.js";
import { HEIGHT, WIDTH } from "./vdp.js";
import type { AudioOutput } from "./audio.js";
import type { createInput } from "./input.js";
import type { createSaves } from "./saves.js";

type Frame = ReturnType<MasterSystem["getFrame"]>;

export function createBrowserHost(
    canvas: HTMLCanvasElement, audio: AudioOutput, input: ReturnType<typeof createInput>,
    saves: ReturnType<typeof createSaves>, profile: MachineOptions, onError: (error: unknown) => void
) {
    const context = canvas.getContext("2d", { alpha: false });
    const standby = canvas.previousElementSibling;
    if (!context || !(standby instanceof HTMLImageElement)) throw new Error("Video display unavailable");
    let machine: MasterSystem | null = null;
    let request: number | null = null;
    let next = 0;
    let frameMs = 0;

    function present(time: number) {
        if (!machine) return;
        try {
            // Drop host backlog after a long stall, never fast-forward game time.
            if (time - next > 4 * frameMs) next = time;
            let frame: Frame | undefined;
            while (time >= next) {
                input.apply(machine);
                frame = machine.runFrame();
                audio.enqueue(machine.drainAudio());
                if (frame.number % 60 === 0) saves.persist();
                next += frameMs;
            }
            if (frame && (frame.visible || !canvas.hidden)) draw(frame);
            request = requestAnimationFrame(present);
        } catch (error) {
            pause();
            onError(error);
        }
    }

    const draw = (frame: Frame) => {
        context.putImageData(new ImageData(frame.pixels, WIDTH, HEIGHT), 0, 0);
        canvas.dataset.frame = String(frame.number);
        standby.hidden = true;
        canvas.hidden = false;
    };
    function restore(data: Uint8Array, flush: () => void) {
        if (!machine) throw new Error("No cartridge loaded");
        machine.loadState(data, flush);
        input.release();
        audio.clear();
        const frame = machine.getFrame();
        if (frame.number) draw(frame);
        else standbyScreen();
        // Keep the host's pause state. Start a fresh timing budget on resume.
        next = performance.now() + frameMs;
    }
    function pause() {
        saves.persist();
        if (request !== null) cancelAnimationFrame(request);
        request = null;
        input.release();
        audio.clear();
    }
    function play() {
        if (!machine || request !== null) return;
        next = performance.now();
        request = requestAnimationFrame(present);
    }
    const standbyScreen = () => {
        canvas.hidden = true;
        delete canvas.dataset.frame;
        standby.hidden = false;
    };
    function stop() {
        pause();
        standbyScreen();
        saves.disconnect();
        machine = null;
    }
    function reset() {
        if (!machine) return;
        pause();
        standbyScreen();
        saves.invalidate();
        machine.powerOn();
        play();
    }
    function load(bytes: ArrayBuffer | Uint8Array, options?: CartridgeOptions) {
        const candidate = new MasterSystem(profile);
        const info = candidate.loadRom(bytes, options);
        // Parse and initialize in isolation before touching the current session.
        stop();
        machine = candidate;
        frameMs = machine.frameMilliseconds;
        play();
        return info;
    }
    function connectSaves() {
        if (machine) void saves.connect(machine, restore);
    }
    return { play, pause, reset, stop, load, connectSaves };
}
