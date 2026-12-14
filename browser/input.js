import { setupGamepads } from "./padSetup.ts";

const codes = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyZ", "KeyX", "Enter"];
const controls = ["up", "down", "left", "right", "one", "two", "pause", "reset"];

export function createInput(playback) {
    const buttons = controls.map(name => document.querySelector('[data-pad="' + name + '"]'));
    const labels = codes.map(code => document.querySelector('[data-key="' + code + '"]'));
    const dialog = document.querySelector("#pad-dialog");
    const sources = new Map();
    let held = 0;
    let taps = 0;
    let second = 0;

    function update(source, bits, cancel = false) {
        const previous = sources.get(source) ?? 0;
        if (previous === bits) return;
        if (bits) sources.set(source, bits);
        else sources.delete(source);
        let next = 0;
        for (const value of sources.values()) next |= value;
        if (cancel) taps &= ~previous;
        // Preserve a short tap that begins and ends between two host frames.
        taps |= next & ~held;
        const changed = held ^ next;
        held = next;
        for (let i = 0; i < buttons.length; i++) {
            if (!(changed & (1 << i))) continue;
            const on = Boolean(held & (1 << i));
            buttons[i].classList.toggle("held", on);
            labels[i]?.classList.toggle("held", on);
        }
    }

    function release() {
        for (const key of sources.keys()) update(key, 0);
        taps = second = 0;
    }

    window.addEventListener("keydown", event => {
        if (dialog.open || event.altKey || event.ctrlKey || event.metaKey || event.target.matches?.("input, select, textarea")) return;
        if (event.code === "Enter" && event.target.closest?.("button")) return;
        const index = codes.indexOf(event.code);
        if (index < 0) return;
        event.preventDefault();
        if (!event.repeat) update(event.code, 1 << index);
    });
    window.addEventListener("keyup", event => update(event.code, 0));
    window.addEventListener("blur", release);

    for (const [i, button] of buttons.entries()) {
        button.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            update(event.pointerId, 1 << i);
        });
        button.addEventListener("pointermove", event => {
            if (i >= 4 || !button.hasPointerCapture(event.pointerId)) return;
            const target = document.elementFromPoint(event.clientX, event.clientY);
            const direction = buttons.indexOf(target);
            if (direction >= 0 && direction < 4) update(event.pointerId, 1 << direction);
        });
        button.addEventListener("pointerup", event => update(event.pointerId, 0));
        button.addEventListener("pointercancel", event => update(event.pointerId, 0, true));
        button.addEventListener("lostpointercapture", event => update(event.pointerId, 0, true));
        button.addEventListener("contextmenu", event => event.preventDefault());
        // Native keyboard activation and assistive technology generate a click without a pointer.
        button.addEventListener("click", event => { if (event.detail === 0) taps |= 1 << i; });
    }

    setupGamepads({
        ...playback,
        output(player, mask) {
            if (document.body.dataset.state === "paused") mask = 0;
            if (player === 0) update("pad", mask);
            else second = mask;
        }
    });

    function apply(machine) {
        const first = held | taps;
        taps = 0;
        machine.setPad1(first);
        machine.setPad2(second);
        machine.setPauseButton(Boolean(first & 64));
        machine.setResetButton(Boolean(first & 128));
    }
    return { apply, release };
}
