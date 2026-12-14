// Slots are large, independent IndexedDB records. Keep the small battery image
// synchronous so a pagehide, eject or immediate same-game reload can flush it.
let opening;
function database() {
    if (!opening) {
        opening = new Promise((resolve, reject) => {
            const request = indexedDB.open("ts-sms", 1);
            request.onupgradeneeded = () => request.result.createObjectStore("slots");
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("Another tab blocked save storage"));
            request.onsuccess = () => {
                const db = request.result;
                db.onversionchange = () => { db.close(); opening = null; };
                resolve(db);
            };
        }).catch(error => { opening = null; throw error; });
    }
    return opening;
}

function transact(db, mode, operation) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction("slots", mode);
        const request = operation(tx.objectStore("slots"));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error ?? new Error("Storage transaction aborted"));
    });
}

function describe(error) {
    if (error.name === "QuotaExceededError") return "Browser storage is full.";
    if (error.name === "SecurityError") return "Browser storage is blocked.";
    return error.message;
}

export function createSaves(showError) {
    const select = document.querySelector("#save-slot");
    const save = document.querySelector("#save-state");
    const load = document.querySelector("#load-state");
    const metadata = document.querySelector("#metadata");
    let current = null;
    let timer;

    function refresh() {
        const disabled = !current?.db || current.busy;
        select.disabled = save.disabled = disabled;
        for (const option of select.options) {
            const used = current?.slots.has(option.value);
            option.textContent = "Slot " + option.value + (used ? " •" : "");
        }
        load.disabled = disabled || !current?.slots.has(select.value);
        load.title = load.disabled ? "Choose an occupied slot" : "Restore slot " + select.value;
    }

    function message(text) {
        clearTimeout(timer);
        metadata.textContent = text;
        timer = setTimeout(() => { metadata.textContent = current.description; }, 2400);
    }

    function flush() {
        const session = current;
        if (!session?.machine.batteryDirty) return;
        if (session.locked) throw new Error("Existing cartridge RAM is protected. Storage could not be read.");
        const data = session.machine.saveBattery();
        localStorage.setItem(session.battery, btoa(String.fromCharCode(...data)));
        session.machine.markBatterySaved();
    }

    function persist() {
        try { flush(); }
        catch (error) { showError("Cartridge RAM was not saved. " + describe(error)); }
    }

    function disconnect() {
        clearTimeout(timer);
        current = null;
        refresh();
    }

    async function connect(machine, restore) {
        const prefix = machine.saveKey + "/";
        const session = current = {
            machine, restore, prefix, battery: "ts-sms/ram/" + machine.batteryKey,
            slots: new Set(), description: metadata.textContent, generation: 0
        };
        refresh();
        if (machine.hasBattery) {
            try {
                const data = localStorage.getItem(session.battery);
                if (data !== null) machine.loadBattery(Uint8Array.from(atob(data), c => c.charCodeAt(0)));
            } catch (error) {
                session.locked = true;
                showError("Cartridge RAM unavailable. " + describe(error));
            }
        }
        try {
            const db = await database();
            const keys = await transact(db, "readonly", store =>
                store.getAllKeys(IDBKeyRange.bound(prefix + "1", prefix + "3")));
            if (session !== current) return;
            session.db = db;
            session.slots = new Set(keys.map(key => key.slice(prefix.length)));
            refresh();
        } catch (error) {
            if (session === current) showError("Save slots unavailable. " + describe(error));
        }
    }

    async function useSlot(writing) {
        const session = current;
        if (!session?.db || session.busy) return;
        const { db, generation } = session;
        const slot = select.value;
        const key = session.prefix + slot;
        session.busy = true;
        refresh();
        document.querySelector("#error").hidden = true;
        try {
            if (writing) {
                // Capture the frame and start the transaction before yielding to eject.
                const data = session.machine.saveState();
                await transact(db, "readwrite", store => store.put(data, key));
                session.slots.add(slot);
            } else {
                const data = await transact(db, "readonly", store => store.get(key));
                if (current !== session || session.generation !== generation) return;
                if (data === undefined) {
                    session.slots.delete(slot);
                    throw new Error("Slot is empty.");
                }
                session.restore(data, flush);
            }
            if (session === current && session.generation === generation) {
                message((writing ? "Saved" : "Loaded") + " · Slot " + slot);
                document.querySelector(".screen").focus({preventScroll: true});
            }
        } catch (error) {
            if (session === current && session.generation === generation) {
                showError((writing ? "Could not save. " : "Could not restore. ") + describe(error));
            }
        } finally {
            session.busy = false;
            if (session === current) refresh();
        }
    }

    select.addEventListener("change", refresh);
    save.addEventListener("click", () => useSlot(true));
    load.addEventListener("click", () => useSlot(false));
    window.addEventListener("pagehide", persist);
    refresh();
    return { connect, disconnect, persist, invalidate() { if (current) current.generation++; } };
}
