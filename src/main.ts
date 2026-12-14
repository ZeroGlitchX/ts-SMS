import { beaconRom } from "./beacon.js";
import type { CartridgeOptions, MachineOptions } from "./masterSystem.js";
import { AudioOutput } from "./audio.js";
import { errorMessage, find } from "./dom.js";
import { createInput } from "./input.js";
import { createSaves } from "./saves.js";
import { createBrowserHost } from "./browser.js";

const theme = find("#theme-toggle");
const volume = find<HTMLInputElement>("#volume");
const screenButton = find("#open-screen");
const picker = find<HTMLInputElement>("#rom-file");
const pause = find<HTMLButtonElement>("#pause-btn");
const reset = find<HTMLButtonElement>("#reset-btn");
const eject = find("#eject");
const error = find("#error");

function setTheme(dark: boolean) {
    const mode = dark ? "dark" : "light";
    document.documentElement.dataset.theme = mode;
    find<HTMLMetaElement>('meta[name="theme-color"]').content = dark ? "#18191f" : "#e7e8eb";
    theme.setAttribute("aria-pressed", String(dark));
    theme.title = dark ? "Switch to light mode" : "Switch to dark mode";
    return mode;
}

try {
    setTheme(localStorage.getItem("sms_theme") === "dark");
    volume.value = localStorage.getItem("sms_volume") ?? "50";
} catch { /* Local preferences are optional. */ }

theme.addEventListener("click", () => {
    const mode = setTheme(document.documentElement.dataset.theme !== "dark");
    try { localStorage.setItem("sms_theme", mode); } catch {}
});

const modes = document.querySelectorAll<HTMLButtonElement>("[data-mode]");
function setDisplay(mode: string) {
    find(".screen").dataset.display = mode;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
}
try {
    const saved = localStorage.getItem("sms_display");
    if (saved && Array.from(modes).some(button => button.dataset.mode === saved)) setDisplay(saved);
} catch { /* Keep the default when storage is blocked. */ }
for (const button of modes) {
    button.addEventListener("click", () => {
        const mode = button.dataset.mode;
        if (!mode) return;
        setDisplay(mode);
        try { localStorage.setItem("sms_display", mode); } catch { /* Session only. */ }
    });
}

const mute = find("#mute");
const demo = find("#video-demo");
const audio = new AudioOutput();
const params = new URLSearchParams(location.search);
const profile: MachineOptions = {
    fm: params.has("fm"),
    timing: params.get("timing") === "pal" ? "pal" : "ntsc",
    vdp: params.get("vdp") === "sms2" ? "sms2" : "sms1"
};
const cartridge: CartridgeOptions = params.get("mapper") === "codemasters" ? {
    mapper: "codemasters", allowHeaderless: true, ramBytes: params.get("ram") === "8" ? 8192 : 0
} : {};
const needsBios = () => params.has("bios") && !cartridge.bios;
const system = (profile.vdp === "sms2" ? "SMS2" : "SMS") + (profile.timing === "pal" ? " PAL" : "") + (profile.fm ? " FM" : "");
const input = createInput({
    running: () => document.body.dataset.state === "video",
    suspend,
    resume: () => { if (document.body.dataset.state === "paused") pause.click(); }
});
const host = createBrowserHost(find<HTMLCanvasElement>("#video"), audio, input, createSaves(showError), profile, failure => {
    showScreen("paused");
    showError("Playback stopped. " + errorMessage(failure));
});
let muted = false;
let selection = 0;

for (const event of ["pointerdown", "keydown", "drop"]) {
    window.addEventListener(event, () => audio.unlock(), { capture: true });
}
function showVolume() {
    const percent = volume.value + "%";
    volume.style.setProperty("--level", percent);
    find<HTMLOutputElement>("#volume-level").value = muted ? "Off" : percent;
    mute.setAttribute("aria-pressed", String(muted));
    mute.title = muted ? "Unmute audio" : "Mute audio";
    audio.setVolume(volume.valueAsNumber / 100, muted);
}
showVolume();
mute.addEventListener("click", () => {
    muted = !muted;
    showVolume();
});
volume.addEventListener("input", () => {
    muted = false;
    showVolume();
});
volume.addEventListener("change", () => {
    try { localStorage.setItem("sms_volume", volume.value); } catch {}
});

function showError(message: string) {
    error.textContent = message;
    error.hidden = false;
}
function showScreen(state: "idle" | "paused" | "video") {
    const idle = state === "idle";
    const paused = state === "paused";
    document.body.dataset.state = state;
    find("#info-status").textContent = idle ? "Idle" : paused ? "Paused" : "Running";
    find("#prompt").textContent = idle ? "Insert cartridge" : paused ? "Paused" : "Starting";
    find("#hint").textContent = idle ? "Click or drop a .sms file" : paused ? "Press Resume to continue" : "Waiting for video";
    if (idle && needsBios()) {
        find("#prompt").textContent = "Load BIOS";
        find("#hint").textContent = "Choose an 8 KiB .bin file";
    }
    picker.accept = needsBios() ? ".bin" : ".sms";
    demo.hidden = !idle || needsBios();
    find("#metadata").hidden = idle;
    find("#pause-btn span").textContent = paused ? "Resume" : "Pause";
    pause.title = paused ? "Resume emulation" : "Pause emulation";
    pause.disabled = reset.disabled = eject.hidden = idle;
}
function start(bytes: ArrayBuffer | Uint8Array, name?: string) {
    error.hidden = true;
    const info = host.load(bytes, name ? cartridge : undefined);
    const title = find("#info-title");
    title.textContent = name ? name.slice(0, -4) || name : "Beacon Point";
    title.title = name || "Beacon Point";
    find("#metadata").textContent = system + " · " + (name ? info.sizeBytes / 1024 + " KiB" : "Video demo");
    showScreen("video");
    host.connectSaves();
    // A neutral focus target lets Enter reach the hardware Pause switch.
    find(".screen").focus({ preventScroll: true });
}
function runDemo() {
    selection++;
    start(beaconRom());
}
async function selectROM(file?: File) {
    const token = ++selection;
    if (needsBios()) {
        if (file?.size !== 8192 || !/\.bin$/i.test(file.name)) return showError("Choose an 8 KiB BIOS .bin file.");
        try {
            const bytes = await file.arrayBuffer();
            if (token !== selection) return;
            cartridge.bios = bytes;
            error.hidden = true;
            showScreen("idle");
            find("#hint").textContent = "BIOS ready · Choose a .sms file";
        } catch (failure) {
            if (token === selection) showError("Could not read BIOS. " + errorMessage(failure));
        }
        return;
    }
    if (!file?.size || !/\.sms$/i.test(file.name)) return showError("Choose a non-empty .sms file.");
    if (file.size > 1048576 + 512) return showError("Choose a Master System cartridge up to 1 MiB.");
    audio.unlock();
    try {
        const bytes = await file.arrayBuffer();
        if (token === selection) start(bytes, file.name);
    } catch (failure) {
        if (token === selection) showError("Could not load cartridge. " + errorMessage(failure));
    }
}

demo.addEventListener("click", runDemo);
screenButton.addEventListener("click", () => picker.click());
find("#load-rom").addEventListener("click", () => picker.click());
picker.addEventListener("change", () => {
    if (picker.files?.length) selectROM(picker.files[0]);
    picker.value = "";
});
window.addEventListener("dragover", event => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    document.body.classList.add("dragging");
});
window.addEventListener("dragleave", event => {
    if (!event.relatedTarget) document.body.classList.remove("dragging");
});
window.addEventListener("drop", event => {
    event.preventDefault();
    document.body.classList.remove("dragging");
    selectROM(event.dataTransfer?.files[0]);
});
eject.addEventListener("click", () => {
    selection++;
    error.hidden = true;
    host.stop();
    find("#info-title").textContent = "No ROM loaded";
    find("#info-title").removeAttribute("title");
    find("#metadata").textContent = "";
    showScreen("idle");
    find("#load-rom").focus();
});
function suspend() {
    error.hidden = true;
    host.pause();
    showScreen("paused");
}
pause.addEventListener("click", () => {
    if (document.body.dataset.state === "paused") {
        host.play();
        showScreen("video");
        find(".screen").focus({ preventScroll: true });
    } else suspend();
});
reset.addEventListener("click", () => {
    error.hidden = true;
    host.reset();
    showScreen("video");
    find(".screen").focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => {
    if (document.hidden && document.body.dataset.state === "video") suspend();
});
showScreen("idle");
if (params.has("demo") && !needsBios()) runDemo();
