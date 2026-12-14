import { MasterSystem } from "../dist/masterSystem.js";
import { firstProgram } from "../tests/fixtures.mjs";

const hex = (n, width = 4) => "$" + n.toString(16).toUpperCase().padStart(width, "0");
const sms = new MasterSystem({
    trace({ tState, pc, kind, address, value }) {
        console.log(String(tState).padStart(3), hex(pc), kind.padEnd(5), hex(address), hex(value, 2));
    }
});

sms.loadRom(firstProgram());
console.log("  T   PC   Cycle Addr   Byte");
for (let i = 0; i < 5; i++) sms.step();
const { halted, tStates, sp, a } = sms.getState();
if (!halted) throw new Error("Expected HALT after five instructions");
console.log(`HALT after ${tStates} T-states   SP=${hex(sp)}   A=${hex(a, 2)}`);
console.log(`RAM $C100=${hex(sms.peek(0xc100), 2)}   mirror $E100=${hex(sms.peek(0xe100), 2)}`);
