// Compare deterministic demo frames before exercising interactive playback.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { server } from "../scripts/preview.mjs";
import { MasterSystem } from "../dist/masterSystem.js";
import { beaconRom } from "../dist/beacon.js";
import { checkPlayback } from "./playback.mjs";
import { checkSaves } from "./saves.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const sms = new MasterSystem();
sms.loadRom(beaconRom());
const hashes = new Map();
for (let i = 1; i <= 16; i++) {
    const f = sms.runFrame();
    if (f.visible) hashes.set(i, createHash("sha256").update(f.pixels).digest("hex"));
}

const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}/`;
    for (const path of ["roms/example.sms", ".git/HEAD", "package.json", ".cache/z80/README.md"]) {
        assert.equal((await fetch(url + path)).status, 404);
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const epoch = new Date("2026-01-01T00:00:00Z");
    await page.clock.install({ time: epoch });
    await page.clock.pauseAt(new Date(epoch.getTime() + 1000));
    await page.goto(url);
    const video = page.locator("#video");
    const click = selector => page.locator(selector).dispatchEvent("click");
    await click("#video-demo");
    await page.waitForSelector("body[data-state=video]", { state: "attached" });
    const advance = ms => page.clock.runFor(ms);
    const frame = () => video.getAttribute("data-frame");
    await advance(70);
    assert.ok(await page.locator(".screen img").isVisible());
    assert.ok(await video.isHidden());
    for (let i = 0; i < 19; i++) {
        await advance(16);
        const n = Number(await frame());
        if ((n !== 7 && n !== 16) || !hashes.has(n)) continue;
        const hash = await video.evaluate(async canvas => {
            const pixels = canvas.getContext("2d").getImageData(0, 0, 256, 192).data;
            const digest = await crypto.subtle.digest("SHA-256", pixels);
            return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
        });
        assert.equal(hash, hashes.get(n));
        console.log("Node and canvas agree at frame", n, hash);
        hashes.delete(n);
        if (n === 16) break;
    }
    assert.ok(!hashes.has(7) && !hashes.has(16));
    assert.equal((await video.boundingBox()).width, 512);
    await click("#pause-btn");
    await advance(100);
    assert.equal(await frame(), "16");
    await click("#pause-btn");
    await advance(100);
    assert.ok(Number(await frame()) > 16);
    await click("#reset-btn");
    assert.ok(await video.isHidden());
    await advance(160);
    assert.ok(Number(await frame()) >= 7 && Number(await frame()) <= 10);
    await click("[data-mode=smooth]");
    assert.equal(await video.evaluate(el => getComputedStyle(el).imageRendering), "auto");
    await click("[data-mode=crt]");
    assert.match(await video.evaluate(el => getComputedStyle(el).filter), /saturate/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
    await click("#eject");
    await advance(150);
    assert.ok(await video.isHidden());
    assert.equal(await frame(), null);
    assert.ok(await page.locator("#video-demo").isVisible());
    assert.deepEqual(errors, []);
    console.log("Standby, demo controls, filters, mobile width and public paths OK");
    await page.close();
    await checkPlayback(browser, url);
    await checkSaves(browser, url);

    // Exercise the download in a folder with no other app files.
    const dir = await mkdtemp(join(tmpdir(), "ts-sms-"));
    try {
        const file = join(dir, "ts-SMS.html");
        await copyFile(new URL("../dist/app/index.html", import.meta.url), file);
        const offline = pathToFileURL(file).href;
        await checkPlayback(browser, offline);
        await checkSaves(browser, offline);
        console.log("Standalone ts-SMS.html passed offline");
    } finally {
        await rm(dir, {recursive: true, force: true});
    }
} finally {
    server.close();
    await browser.close();
}
