import assert from "node:assert/strict";
import test from "node:test";
import { bind, bindings, ButtonTest, maskFor, profileId, readInputs, assignPorts } from "../dist/padBindings.js";

function pad() {
    return { id: "Test pad", index: 2, mapping: "", axes: [0, 0, -1, 0, 0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
}

test("D-pad, analog, raw hat and action inputs reach the correct hardware bits", () => {
    const device = pad();
    const map = bindings(device);
    for (const [i, code] of [12, 13, 14, 15, 0, 1, 9, 8].entries()) {
        assert.equal(maskFor(map, ["B" + code]), [1, 2, 4, 8, 16, 32, 64, 128][i]);
    }
    device.axes[0] = -0.9;
    device.axes[7] = 1;
    device.buttons[0].pressed = true;
    assert.equal(maskFor(map, readInputs(device)), 4 | 2 | 16);
    assert.equal(maskFor(map, ["A2-"]), 0);
});

test("remapping swaps occupied slots and round-trips independently of the browser index", () => {
    const device = pad();
    const map = bindings(device);
    bind(map, "one", "B1");
    assert.equal(maskFor(map, ["B1"]), 16);
    assert.equal(maskFor(map, ["B0"]), 32);
    bind(map, "two", "B6");
    const other = { ...device, index: 0 };
    assert.equal(profileId(device), profileId(other));
    assert.notEqual(profileId(device), profileId({ ...device, mapping: "standard" }));
    assert.deepEqual(bindings(other, JSON.stringify(map)), map);
    assert.deepEqual(bindings(device, "{"), bindings(device));
    map.two = ["B50"];
    assert.deepEqual(bindings(device, JSON.stringify(map)), bindings(device));
});

test("guided test rejects held, duplicate and simultaneous presses and stages a separate mapping", () => {
    const original = bindings(pad());
    const draft = new ButtonTest(["A2-", "B3"]);
    draft.sample(["B3"]);
    assert.equal(draft.current, "up");
    draft.sample([]);
    draft.sample(["A0+", "A1-"]);
    assert.ok(draft.conflict);
    draft.sample(["A1-"]);
    assert.equal(draft.current, "up");
    for (let i = 0; i < 2; i++) {
        draft.sample([]);
        draft.sample(["A1-"]);
    }
    assert.equal(draft.current, "down");
    assert.ok(draft.conflict);
    draft.back();
    for (const code of ["A1-", "A1+", "A0-", "A0+", "B4", "B5", "B8", "B9"]) {
        draft.sample(["A2-"]);
        draft.sample(["A2-", code]);
        draft.sample([code]);
    }
    draft.skip();
    draft.skip();
    assert.equal(draft.mapping(original), undefined);
    draft.sample([]);
    const map = draft.mapping(original);
    assert.ok(map);
    assert.equal(maskFor(map, ["B4"]), 16);
    assert.equal(maskFor(original, ["B4"]), 0);
    assert.equal(maskFor(map, ["B5"]), 32);
    const missing = new ButtonTest([]);
    for (const _ of missing.order) missing.skip();
    missing.sample([]);
    assert.equal(missing.mapping(original), undefined);
});

test("pinned players keep their ports through disconnects without sharing a pad", () => {
    assert.deepEqual(assignPorts(["a", "b", "c"], ["", ""], []), ["a", "b"]);
    assert.deepEqual(assignPorts(["a", "b"], ["b", ""], ["a", "b"]), ["b", "a"]);
    assert.deepEqual(assignPorts(["a"], ["b", ""], ["b", "a"]), ["", "a"]);
    assert.deepEqual(assignPorts(["b"], ["", "b"], []), ["", "b"]);
    assert.deepEqual(assignPorts(["a", "b"], ["", ""], ["", "a"]), ["b", "a"]);
});

test("player two can test six inputs without assigning console switches", () => {
    const draft = new ButtonTest([], ["up", "down", "left", "right", "one", "two"]);
    assert.deepEqual(draft.order.slice(-3), ["two", "l", "r"]);
    for (const code of ["A1-", "A1+", "A0-", "A0+", "B0", "B1", "B6", "B7"]) {
        draft.sample([]);
        draft.sample([code]);
    }
    draft.sample([]);
    const original = bindings(pad());
    assert.deepEqual(draft.mapping(original), original);
});
