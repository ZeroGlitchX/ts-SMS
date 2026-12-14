import assert from "node:assert/strict";
import { MasterSystem } from "../dist/masterSystem.js";
import { createHash } from "node:crypto";
import { batteryProgram, bootProgram, inputProgram, prefixed } from "./fixtures.mjs";

export async function checkSaves(browser, url) {
    const page = await browser.newPage({offline: url.startsWith("file:"), viewport: {width: 1280, height: 720}});
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(url);
    const original = batteryProgram();
    const other = batteryProgram();
    other[0x9000]++;
    const click = selector => page.click(selector);
    const save = page.locator("#save-state");
    const load = page.locator("#load-state");
    const frame = () => page.getAttribute("#video", "data-frame");
    const color = bits => page.waitForFunction(bits => {
        const video = document.querySelector("#video");
        const [r,g,b] = video.getContext("2d").getImageData(100,100,1,1).data;
        return !video.hidden && r + g*4 + b*16 === bits * 85;
    }, bits);
    const upload = async (name, data) => {
        await page.setInputFiles("#rom-file", {name:name+".sms",mimeType:"application/octet-stream",buffer:Buffer.from(data)});
        await page.waitForFunction(name => document.querySelector("#info-title").textContent === name &&
            !document.querySelector("#save-state").disabled, name);
    };
    const notice = text => page.waitForFunction(text => document.querySelector("#metadata").textContent === text, text);
    const slot = n => page.selectOption("#save-slot", String(n));
    const sms = new MasterSystem();
    sms.loadRom(original);
    const battery = async () => {
        const stored = await page.evaluate(key => localStorage.getItem(key), "ts-sms/ram/" + sms.batteryKey);
        return stored === null ? null : createHash("sha256").update(stored).digest("hex");
    };
    assert.ok(await save.isDisabled() && await load.isDisabled());
    await upload("Battery", original);
    await color(0);
    assert.equal(await battery(), null);
    await page.keyboard.down("ArrowRight");
    await color(8);
    await page.keyboard.up("ArrowRight");
    await click("#pause-btn");
    const f1 = await frame();
    assert.ok(await battery());
    assert.ok(await load.isDisabled());
    await save.click();
    await notice("Saved · Slot 1");
    await slot(2);
    assert.ok(await load.isDisabled());
    await click("#pause-btn");
    await page.keyboard.down("z");
    await color(16);
    await page.keyboard.up("z");
    await click("#pause-btn");
    const f2 = await frame();
    assert.notEqual(f1, f2);
    await save.click();
    await notice("Saved · Slot 2");
    const latest = await battery();
    await slot(1);
    await load.click();
    await notice("Loaded · Slot 1");
    await color(8);
    assert.equal(await frame(), f1);
    assert.equal(await page.textContent("#info-status"), "Paused");
    assert.equal(await battery(), latest);
    await click("#eject");
    assert.ok(await save.isDisabled() && await load.isDisabled());
    await page.reload();
    await upload("Renamed", prefixed(original));
    await color(16);
    await slot(1);
    await load.click();
    await notice("Loaded · Slot 1");
    await color(8);
    assert.equal(await page.textContent("#info-status"), "Running");
    await click("#pause-btn");
    assert.equal(await battery(), latest);
    await slot(2);
    await load.click();
    await color(16);
    assert.equal(await frame(), f2);

    // Substitute a valid record from a different game, then damage one byte.
    const substitute = damaged => page.evaluate(async damaged => {
        const db = await new Promise(resolve => {
            const request = indexedDB.open("ts-sms");
            request.onsuccess = () => resolve(request.result);
        });
        const tx = db.transaction("slots", "readwrite");
        const store = tx.objectStore("slots");
        const keys = store.getAllKeys();
        keys.onsuccess = () => {
            const from = keys.result.find(key => key.endsWith("/1"));
            const to = keys.result.find(key => key.endsWith("/3"));
            const get = store.get(from);
            get.onsuccess = () => {
                if (damaged) get.result[300] ^= 1;
                store.put(get.result, to);
            };
        };
        await new Promise((resolve,reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
        db.close();
    }, damaged);
    await upload("Different", other);
    await color(0);
    assert.ok(await load.isDisabled());
    await slot(3);
    await click("#pause-btn");
    const before = await frame();
    await save.click();
    await notice("Saved · Slot 3");
    for (const damaged of [false, true]) {
        await substitute(damaged);
        await load.click();
        await page.waitForFunction(text => {
            const error = document.querySelector("#error");
            return !error.hidden && error.textContent.includes(text);
        }, damaged ? "checksum" : "another cartridge");
        await color(0);
        assert.equal(await frame(), before);
        assert.equal(await battery(), latest);
    }
    // Trigger eject in the same task as the operation, before IDB can complete.
    const ejectDuring = action => page.evaluate(action => {
        document.querySelector(action).click();
        document.querySelector("#eject").click();
    }, action);
    await ejectDuring("#save-state");
    await upload("First", original);
    await color(16);
    await slot(3);
    assert.ok(await load.isDisabled());
    await slot(1);
    await ejectDuring("#load-state");
    await upload("Second", other);
    await color(0);
    await slot(3);
    await load.click();
    await notice("Loaded · Slot 3");
    await color(0);
    assert.equal(await page.textContent("#info-title"),"Second");
    // Page exit and immediate replacement must persist even before the next periodic flush.
    await page.keyboard.down("x");
    await color(32);
    await page.keyboard.up("x");
    await page.reload();
    await upload("Second", other);
    await color(32);
    await page.keyboard.down("z");
    await color(16);
    await page.keyboard.up("z");
    await upload("Same", prefixed(other));
    await color(16);
    await click("#eject");
    await page.evaluate(() => {
        const getOriginal = Storage.prototype.getItem;
        Storage.prototype.getItem = function(key) {
            if (key.startsWith("ts-sms/ram/")) return "bad!";
            return getOriginal.call(this, key);
        };
    });
    await upload("Damaged", original);
    await color(0);
    assert.match(await page.textContent("#error"), /Cartridge RAM unavailable/);
    await page.keyboard.down("x");
    await color(32);
    await page.keyboard.up("x");
    await click("#eject");
    await page.reload();
    assert.equal(await battery(),latest);
    await page.goto(url + "?timing=pal&vdp=sms2&fm");
    await upload("Same cartridge", original);
    await color(16);
    assert.equal(await page.textContent("#metadata"), "SMS2 PAL FM · 64 KiB");
    await slot(1);
    assert.ok(await load.isDisabled());
    await save.click();
    await notice("Saved · Slot 1");
    await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
            if (key.startsWith("ts-sms/ram/")) throw new DOMException("Storage full","QuotaExceededError");
            return set.call(this,key,value);
        };
    });
    await page.keyboard.down("x");
    await color(32);
    await page.keyboard.up("x");
    await click("#pause-btn");
    assert.match(await page.textContent("#error"), /storage is full/);
    const pending = await frame();
    await load.click();
    await page.waitForFunction(() => document.querySelector("#error").textContent.includes("Could not restore"));
    assert.equal(await frame(),pending);
    await color(32);
    assert.equal(await battery(),latest);
    await page.goto(url + "?bios");
    assert.equal(await page.getAttribute("#rom-file", "accept"), ".bin");
    await page.setInputFiles("#rom-file", { name:"boot.bin",mimeType:"application/octet-stream",buffer:Buffer.from(bootProgram()) });
    await page.waitForSelector('#rom-file[accept=".sms"]', {state:"attached"});
    await upload("Booted", inputProgram());
    await color(4);
    await page.goto(url + "?mapper=codemasters");
    const headerless = inputProgram();
    headerless.fill(0,0x7ff0);
    await upload("Other mapper",headerless);
    await color(0);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log("Three slots, battery reload, wrong and corrupt states, pause, replacement and late eject passed");
}
