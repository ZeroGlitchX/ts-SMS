import { MasterSystem } from "../dist/masterSystem.js";
import { HEIGHT, WIDTH } from "../dist/vdp.js";

export function createPlayer(canvas, audio, input, saves, profile, onError) {
    const context = canvas.getContext("2d", { alpha: false });
    const standby = canvas.previousElementSibling;
    let machine = null;
    let request = null;
    let next = 0;
    let frameMs = 0;

    function present(time) {
        try {
            // Drop host backlog after a long stall, never fast-forward game time.
            if (time - next > 4 * frameMs) next = time;
            let frame;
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

    function draw(frame) {
        context.putImageData(new ImageData(frame.pixels, WIDTH, HEIGHT), 0, 0);
        canvas.dataset.frame = String(frame.number);
        standby.hidden = true;
        canvas.hidden = false;
    }
    function restore(data, flush) {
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
        cancelAnimationFrame(request);
        request = null;
        input.release();
        audio.clear();
    }
    function play() {
        if (!machine || request !== null) return;
        next = performance.now();
        request = requestAnimationFrame(present);
    }
    function standbyScreen() {
        canvas.hidden = true;
        delete canvas.dataset.frame;
        standby.hidden = false;
    }
    function stop() {
        pause();
        standbyScreen();
        saves.disconnect();
        machine = null;
    }
    function reset() {
        pause();
        standbyScreen();
        saves.invalidate();
        machine.powerOn();
        play();
    }
    function load(bytes, options) {
        const candidate = new MasterSystem(profile);
        const info = candidate.loadRom(bytes, options);
        // Parse and initialize in isolation before touching the current session.
        stop();
        machine = candidate;
        frameMs = machine.frameMilliseconds;
        play();
        return info;
    }
    return { play, pause, reset, stop, load, connectSaves: () => saves.connect(machine, restore) };
}
