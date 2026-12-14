import assert from "node:assert/strict";
import { inputProgram, prefixed } from "./fixtures.mjs";

export async function checkPlayback(browser, url) {
    const offline = url.startsWith("file:");
    const page = await browser.newPage({ offline, viewport: {width: 1280, height: 720}, hasTouch: true });
    const errors = [];
    const traffic = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", r => traffic.push(r.url()));
    await page.addInitScript(() => {
        const scheduled = new Set();
        window.sound = { count: 0, peak: 0, active: () => scheduled.size };
        const start = AudioBufferSourceNode.prototype.start;
        const stop = AudioBufferSourceNode.prototype.stop;
        AudioBufferSourceNode.prototype.start = function(...args) {
            scheduled.add(this);
            this.addEventListener("ended", () => scheduled.delete(this));
            window.sound.peak = Math.max(window.sound.peak, ...this.buffer.getChannelData(0));
            window.sound.count++;
            return start.apply(this, args);
        };
        AudioBufferSourceNode.prototype.stop = function(...args) {
            scheduled.delete(this);
            return stop.apply(this, args);
        };
        window.pads = [];
        navigator.getGamepads = () => window.pads;
    });
    await page.goto(url);
    page.setDefaultTimeout(5000);
    if (offline) {
        await page.locator(".screen img").evaluate(image => image.decode());
        assert.equal(await page.evaluate(async () => {
            const faces = await document.fonts.load('12px "Press Start 2P"');
            return faces.length === 1 && faces[0].status === "loaded";
        }), true);
    }
    for (const theme of ["light", "dark"]) {
        assert.equal(await page.locator("html").getAttribute("data-theme"), theme);
        for (const [width, height] of [[1280,720], [1024,768], [870,660], [390,844], [320,640]]) {
            await page.setViewportSize({ width, height });
            const layout = await page.evaluate(() => {
                const shell = document.querySelector(".handheld").getBoundingClientRect();
                const panel = document.querySelector(".panel").getBoundingClientRect();
                return {
                    overlap: shell.right > panel.left && shell.bottom > panel.top,
                    overflow: document.body.scrollWidth > innerWidth,
                    stacked: shell.bottom <= panel.top
                };
            });
            assert.deepEqual(layout, { overlap:false, overflow:false, stacked:width < 870 });
        }
        await page.click("#theme-toggle");
    }
    await page.setViewportSize({width:1280, height:720});
    const rom = inputProgram();
    const upload = (name, data) => page.setInputFiles("#rom-file", { name,
        mimeType: "application/octet-stream", buffer: Buffer.from(data) });
    const canvas = page.locator("#video");
    const frame = async () => Number(await canvas.getAttribute("data-frame"));
    const until = n => page.waitForFunction(n => Number(document.querySelector("#video").dataset.frame) >= n, n);
    const expectColor = bits => page.waitForFunction(bits => {
        const [r, g, b] = document.querySelector("#video").getContext("2d").getImageData(80, 120, 1, 1).data;
        return r + g * 4 + b * 16 === bits * 85;
    }, bits);
    const status = async text => assert.equal(await page.textContent("#info-status"), text);
    await page.click("#load-rom");
    await upload("Probe.sms", rom);
    await until(5);
    await status("Running");
    await page.waitForFunction(() => window.sound.count > 0 && window.sound.peak > 0);
    assert.equal(await page.textContent("#metadata"),"SMS · 32 KiB");
    await expectColor(0);
    await page.setViewportSize({width:390, height:844});
    const touch = await page.context().newCDPSession(page);
    const points = [];
    for (const name of ["right","two"]) {
        const box = await page.locator('[data-pad="' + name + '"]').boundingBox();
        points.push({x:box.x + box.width/2, y:box.y + box.height/2, id:points.length + 1});
        await touch.send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:points});
    }
    await expectColor(40);
    await touch.send("Input.dispatchTouchEvent", {type:"touchCancel", touchPoints:[]});
    await expectColor(0);
    await touch.detach();
    await page.setViewportSize({width:1280, height:720});
    await page.keyboard.down("ArrowRight");
    await page.keyboard.down("z");
    await expectColor(24);
    const one = page.locator('[data-pad="one"]');
    const bounds = await one.boundingBox();
    await page.mouse.move(bounds.x + 12, bounds.y + 12);
    await page.mouse.down();
    await page.keyboard.up("z");
    await until(await frame() + 3);
    await expectColor(24);
    await one.dispatchEvent("pointercancel", {pointerId: 1});
    await expectColor(8);
    await page.mouse.up();
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await expectColor(0);
    assert.equal(await page.locator(".held").count(), 0);
    await page.keyboard.up("ArrowRight");
    await page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
        window.pads = [{ connected: true, axes: [-1, 0], buttons: [{pressed:false},{pressed:true}] }];
        window.dispatchEvent(new Event("gamepadconnected"));
    });
    await expectColor(36);
    await page.keyboard.down("x");
    await page.evaluate(() => { window.pads = []; window.dispatchEvent(new Event("gamepaddisconnected")); });
    await expectColor(32);
    await page.keyboard.up("x");
    await expectColor(0);
    await page.keyboard.down("Enter");
    await expectColor(4);
    await until(await frame() + 3);
    await expectColor(4);
    await page.keyboard.up("Enter");
    await status("Running");
    const reset = await page.locator('[data-pad="reset"]').boundingBox();
    await page.mouse.move(reset.x + 10, reset.y + 10);
    await page.mouse.down();
    await expectColor(20);
    await page.mouse.up();
    await expectColor(4);
    await page.click("#reset-btn");
    await until(3);
    await expectColor(0);

    const now = await frame();
    await upload("Bad.sms", new Uint8Array(32768));
    await page.waitForSelector("#error:not([hidden])");
    await until(now + 3);
    assert.equal(await page.textContent("#info-title"), "Probe");
    await page.click("#pause-btn");
    const stopped = await frame();
    await status("Paused");
    const sound = () => page.evaluate(() => [window.sound.count, window.sound.active()]);
    const before = await sound();
    assert.equal(before[1],0);
    await page.waitForTimeout(90);
    assert.deepEqual(await sound(), before);
    assert.equal(await frame(), stopped);
    await upload("Empty.sms", new Uint8Array());
    await status("Paused");
    await page.click("#pause-btn");
    await until(stopped + 2);
    await page.click("#mute");
    assert.equal((await sound())[1],0);
    assert.equal(await page.textContent("#volume-level"), "Off");
    await page.click("#mute");
    await page.waitForFunction(() => window.sound.active() > 0);
    await page.focus("#volume");
    await page.keyboard.press("ArrowRight");
    await expectColor(0);
    assert.equal(await page.textContent("#volume-level"), "51%");
    // A pending read must never undo a later drop or resurrect an ejected machine.
    await page.evaluate(() => {
        const read = File.prototype.arrayBuffer;
        File.prototype.arrayBuffer = function() {
            if (this.name !== "Late.sms") return read.call(this);
            return new Promise(resolve => { window.completeRead = () => resolve(read.call(this)); });
        };
    });
    await upload("Late.sms", rom);
    const drop = await page.evaluateHandle(bytes => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], "Prefixed.SMS"));
        return dt;
    }, [...prefixed(rom)]);
    await canvas.dispatchEvent("drop",{dataTransfer:drop});
    await page.waitForFunction(() => document.querySelector("#info-title").textContent === "Prefixed");
    await page.evaluate(() => window.completeRead());
    await until(4);
    assert.equal(await page.textContent("#info-title"), "Prefixed");
    assert.equal(await page.textContent("#metadata"),"SMS · 32 KiB");
    await upload("Late.sms", rom);
    await page.click("#eject");
    await page.evaluate(() => window.completeRead());
    await page.waitForTimeout(100);
    await status("Idle");
    assert.equal(await frame(),0);
    assert.equal((await sound())[1],0);
    assert.equal(await page.locator(".held").count(),0);
    assert.ok(traffic.every(path => !path.includes(".sms")));
    if (offline) assert.deepEqual(traffic, [url]);
    assert.deepEqual(errors,[]);
    console.log("ROM replacement, held inputs, console switches, focus, pause, volume and audio flush passed");
    await page.close();
}
