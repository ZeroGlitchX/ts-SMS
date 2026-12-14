# ts-SMS technical design

[README](../README.md) · [Implementation plan](PLAN.md) · [Hardware references](#hardware-references)

**Milestone 5** — Node and the browser share the TypeScript machine. See [playback results](PLAYBACK.md) for the default NTSC profile and [save and compatibility checks](SAVES.md) for persistence, replay and optional hardware.

## What exists today

[The page](../index.html) displays the 256 × 192 standby image until a completed frame has active video. [CSS](../styles.css) scales it to 512 × 384 when space permits. [The web app](../src/main.ts) reads a selected file into memory. It checks a selection token after the asynchronous read, so a late result cannot override a newer choice or eject. [The browser host](../src/browser.ts) validates a separate machine before stopping the current one. Local storage holds theme, volume and battery records. [The save manager](../src/saves.ts) stores manual slots in IndexedDB.

TypeScript compiles the app and core together using [tsconfig.json](../tsconfig.json). The local build script `scripts/build-app.mjs` starts at `dist/main.js` and bundles the compiled modules and the CommonJS dependency `fast-sha256` into `dist/app.js` for the preview. It minifies that same code and embeds it with the CSS, local font, standby image and license notices in `dist/app/index.html`. This single file is published as `ts-SMS.html`. The root `index.html` is the development template.

### Running the core

[MasterSystem](../src/masterSystem.ts) coordinates the [cartridge parser](../src/cartridge.ts), [Z80 stepper](../src/z80.ts), memory accesses and instruction timing. The core targets ES2022 without DOM types and uses the locked `fast-sha256` package for fingerprints and integrity checks. After `npm ci` and `npm run build:modules`, run this from the repository root.

```sh
node --input-type=module <<'JS'
import { MasterSystem } from "./dist/masterSystem.js";
const rom = new Uint8Array(0x8000);
rom.set([0xf3, 0x31, 0xf0, 0xdf, 0x3e, 0x5a, 0x32, 0x00, 0xc1, 0x76]);

const sms = new MasterSystem({ trace: event => console.log(event) });
sms.loadRom(rom, { allowHeaderless: true });
for (let i = 0; i < 5; i++) sms.step();
console.log(sms.getState(), sms.peek(0xe100).toString(16));
JS
```

- `loadRom(bytes, options)` takes an `ArrayBuffer` or `Uint8Array`, including a Node Buffer view. It returns cartridge metadata. Invalid input, Game Gear region codes and incompatible mapper options throw before the running cartridge or machine changes.
- `powerOn()` retains the installed cartridge and its RAM. It clears work RAM, resets the mapper, clock and CPU, and starts at PC zero with interrupts disabled. Replacing a cartridge creates fresh cartridge RAM.
- `step()` returns the elapsed T-states for one instruction, block iteration, interrupt entry or halted fetch. Check `getState().halted` to stop at HALT entry. A halted processor keeps refreshing and can wake on an interrupt.
- `runFrame()` runs through the next frame boundary. It returns `{ number, ticks, visible, pixels }`. The 256 × 192 RGBA view is valid until the next frame completes. Call `pixels.slice()` to retain a copy. `getFrame()` reads the last completed frame without advancing time. `visible` means the display was enabled for at least part of the picture.
- `setIRQ(asserted)` drives an external interrupt combined with the VDP interrupt. `setPauseButton(pressed)` latches an NMI on the press edge. Release it before another press.
- `setPad1(mask)` and `setPad2(mask)` set active-high Up, Down, Left, Right, 1 and 2 in bits 0–5. `setResetButton(held)` drives the console Reset input.
- `drainAudio()` returns new 48 kHz mono samples as a `Float32Array`. Drain once per frame. The buffer keeps the latest second when a host falls behind.
- `getState()` returns a snapshot of the CPU, elapsed T-states, memory control, mapper registers, controllers, PSG and VDP state. `peek(address)` reads the mapped byte without advancing time or tracing.
- The optional trace reports the start of each machine cycle, instruction PC, kind, 16-bit address, value and resolved ROM bank. Non-ROM events have `bank: null`. Interrupt entries use the interrupted PC as the trace address.

## Hardware references

Start with Sega’s developer documentation. The archived [Software Reference Manual for the SEGA Mark III Console, Rev 1](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=2) also has a [searchable transcription at SMS Power!](https://www.smspower.org/Development/SMSOfficialDocs). The links below use the PDF page index. The printed page numbers are one lower.

| Printed pages | Where to start | Engineering use |
| --- | --- | --- |
| 4–5 | [Processor and interrupts](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=5) | Distinguish the Pause input, Reset switch and VDP interrupts |
| 6–18 | [Display processor](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=7) | Video memory, graphics formats, commands, scrolling, registers and line counter |
| 19–22, 39–40 | [Memory and startup](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=20) and [developer notes](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=40) | Cartridge header, mapping, banking and fixed vectors |
| 23–24, 27–31 | [Input ports](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=24) and [sound generator](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=28) | Controller bits, PSG commands and quick reference tables |

Use these sources alongside the programming manual.

- [Sega’s Master System product history](https://www.sega.jp/history/hard/mastersystem/) distinguishes the Japanese MK-2000 and overseas Power Base. The export model has Reset and lacks the Japanese model’s built-in FM. Record the hardware variant for every comparison.
- [Sega Master System Service Manual](https://www.backoldgaming.com/data/medias/files/documents/Sega_Master_System_Service_Manual.pdf#page=2), printed pp. 13–18, provides schematics and parts information. This copy covers PAL hardware. Check the board revision before applying electrical details to NTSC.
- [Zilog Z80 CPU User Manual, UM008011-0816](https://www.zilog.com/docs/z80/UM0080.pdf) defines the instruction encodings, flags, bus cycles and interrupt behavior. Use the instruction descriptions and timing tables for the CPU.
- [Charles MacDonald’s VDP documentation](https://github.com/franckverrot/EmulationResources/blob/master/consoles/sms-gg/Sega%20Master%20System%20VDP%20documentation.txt) and the SMS Power! technical pages linked below describe observed behavior and revision differences. They are community research.

Use the manuals for documented behavior, then reconcile gaps with a repeatable test on the target hardware. Reference emulators can help locate the first difference. See the [comparison procedure](PLAN.md#how-to-investigate-a-difference).

## Machine boundaries

The default profile is an **export Master System I, NTSC, 315-5124 VDP**, with a standard Sega cartridge, no FM and direct cartridge startup. Keep television timing, export/Japanese I/O behavior, VDP revision, mapper and startup policy separate. A cartridge’s region nibble alone cannot distinguish PAL from NTSC.

```text
index.html and styles.css
        │
        ▼
main.ts ──────── file selection, settings, UI events
        │
        ▼
browser.ts ───── canvas, Web Audio, input devices, storage
        │
        ▼
MasterSystem ◄── Node test runner and trace recorder
        │
        ├── Z80 ─── memory bus ─── cartridge mapper, ROM, SRAM, work RAM
        │       └── I/O bus ────── VDP, PSG, optional FM, pads, memory control
        └── clock ──────────────── beam position, interrupts, sample timing
```

| Module | Responsibility |
| --- | --- |
| `src/masterSystem.ts` | Own devices and clock, dispatch bus operations, latch input, step an instruction or run to a frame boundary |
| `src/z80.ts`, `src/z80Flags.ts` | CPU registers, decoding, interrupt acceptance and timed bus transactions |
| `src/cartridge.ts`, `src/mappers/` | Validate image layout, identify payload, select ROM banks and expose cartridge RAM |
| `src/vdp.ts` | Video ports, beam, IRQ line and completed native frame |
| `src/psg.ts`, `src/ym2413.ts` | Timed sound commands, oscillators, noise, optional FM and mono samples |
| `src/timing.ts` | CPU clocks, lines per frame and counter wrap points |
| `src/state.ts`, `src/replay.ts` | Versioned binary records and frame input recordings |
| `src/masterSystem.ts` bus callbacks | Memory enables, controller pins, Reset level and Pause edge |
| `src/main.ts`, `src/dom.ts` | File selection, settings and UI events |
| `src/browser.ts`, `src/audio.ts`, `src/saves.ts` | Frame pacing, presentation, audio queue and local saves |
| `src/input.ts`, `src/padSetup.ts`, `src/padBindings.ts` | Keyboard, touch, pointer and gamepad input and controller mappings |

The machine takes bytes, hardware options and input events. Browser APIs and wall-clock time stay in the host. Headless execution and the page use the same machine. Its optional trace reports time, PC, access kind, address, value and ROM bank. Debug reads must have no device side effects.

## Cartridge loading and memory

`parseCartridge(bytes, options)` returns `{ rom, info }` independently of the machine. It accepts payload sizes of 8, 16, 32, 48, 64, 128, 256, 512 or 1,024 KiB. It checks for a complete 16-byte [Sega header](https://www.smspower.org/Development/ROMHeader) at payload offsets `$7FF0`, `$3FF0` or `$1FF0`. The signature is `TMR SEGA`.

The parser removes a 512-byte prefix only when both the length and a shifted header support it. Multiple candidate headers and conflicting origins fail. Use `{ allowHeaderless: true }` for an aligned, unprefixed test program without a header. The returned ROM is an independent copy. `info` includes `sizeBytes`, `prefixBytes`, the normalized payload’s FNV-1a fingerprint (`id`) and `header`. Header metadata includes the relative offset, stored checksum, region and size codes, and declared byte count. The loader does not verify the checksum.

A known size code larger than the available payload raises a possible truncation error. A smaller declaration leaves every payload byte intact. Unknown size codes yield `declaredBytes: null`.

The milestone 5 sample of 39 local files included these layouts. Recreate the shapes with generated data in tests.

| File bytes | Signature offset | Count | Expected payload |
| ---: | ---: | ---: | --- |
| 131,072 | `$7FF0` | 12 | 128 KiB |
| 262,144 | `$7FF0` | 15 | 256 KiB |
| 262,656 | `$81F0` | 8 | 256 KiB after the 512-byte prefix |
| 524,288 | `$7FF0` | 4 | 512 KiB |

Seven of the eight prefixed images declare 128 KiB despite carrying 256 KiB. The [loader tests](../tests/cartridge.test.mjs) cover that case. Matching uses SHA-256 of the normalized payload plus mapper and RAM configuration.

The [optional local check](../scripts/smoke.mjs) ran all 39 files twice for 300 NTSC frames. Each pair matched in CPU, mapper, VDP and PSG snapshots, bus activity, frame and sample bytes and visible bytes at `$C000–$DFFF`. The first multicolor frame with display enabled appeared between frames 12 and 169 depending on the image. These results measure repeatability. See [the playback report](PLAYBACK.md) for separate gameplay and sound checks.

### Choosing a cartridge profile

Without options, the core repeats 8, 16 and 32 KiB images across `$0000–$BFFF`, maps 48 KiB directly and uses the [Sega mapper](../src/mappers/sega.ts) for larger payloads. Set `mapper: "sega"` to bank a small cartridge or `mapper: "flat"` to require an unbanked cartridge. A positive `ramBytes` also selects Sega mapping by default. A flat cartridge cannot include RAM or exceed 48 KiB.

The header does not identify the board or RAM chip. The Sega profile assumes 32 KiB of cartridge RAM. The browser persists it after changes. Set `ramBytes` to `0`, `8192`, `16384` or `32768` to match the actual cartridge. Smaller chips mirror, and a selected but absent chip reads as `$FF`. ROM writes leave the image unchanged. The optional [Codemasters mapper](../src/mappers/codemasters.ts) starts at banks 0, 1, 0. Writes in each 16 KiB window select that bank, including the vectors in slot 0. With `{ mapper: "codemasters", ramBytes: 8192 }`, bit 7 of slot 1 enables volatile RAM at `$A000–$BFFF`. The default for that mapper is zero RAM. See the [board reference](https://www.smspower.org/Development/Mappers) and [bank tests](../tests/mapper.test.mjs).

### Direct startup

Direct startup begins at `PC=$0000` with cartridge, RAM and controller I/O visible. Use a documented, repeatable initialization for CPU, memory, video and sound. Have test programs set their own stack, interrupt mode and VDP registers. For [firmware startup](https://www.smspower.org/Development/BIOSes), pass `{ bios: bytes }` to `loadRom`. This model supports an 8 KiB boot ROM mirrored below `$C000`, starts at memory control `$E0` and gives enabled firmware priority. A program running in work RAM can switch to the cartridge with `OUT ($3E),$A8`. A power cycle boots from firmware again. Larger banked BIOS images and bus contention are outside this model.

### CPU address space

The [SMS memory map](https://www.smspower.org/Development/MemoryMap) and [Sega mapper notes](https://www.smspower.org/Development/Mappers) describe the mapping implemented here with system RAM enabled.

| Address | Source or effect |
| --- | --- |
| `$0000–$03FF` | First 1 KiB of ROM remains fixed with the standard Sega mapper |
| `$0400–$3FFF` | Remainder of slot 0, selected by writes to `$FFFD` |
| `$4000–$7FFF` | Slot 1, selected by `$FFFE` |
| `$8000–$BFFF` | Slot 2, selected by `$FFFF`, or enabled cartridge RAM |
| `$C000–$DFFF` | 8 KiB system RAM |
| `$E000–$FFFF` | Mirror of system RAM. Writes to `$FFFC–$FFFF` also reach the mapper |

The mapper uses 16 KiB banks and resets the four latches to `00 00 01 02` for a 315-5235-style startup. Bank numbers wrap by actual payload size. The control byte at `$FFFC` selects these behaviors.

- Bit 3 replaces slot 2 with cartridge RAM. Bit 2 chooses its 16 KiB half. Clearing bit 3 restores the ROM bank selected by `$FFFF`.
- Bit 4 enables RAM bank zero at `$C000–$FFFF`. Disable system RAM via `$3E` to read it. If both respond, the core reads work RAM and writes to both. Electrical contention is outside the model.
- For 512 KiB images only, bits 1–0 select a shared bank offset of `$00`, `$18`, `$10` or `$08`. It takes effect on the next bank register write. The fixed first KiB always comes from bank zero.

The [mapper regression](../tests/mapper.test.mjs) writes `$03` to `$FFFE` while executing in slot 1. The next fetch at `$4005` comes from bank 3. A write of `$09` to `$DFFE` changes the mirrored byte at `$FFFE` while the slot stays on bank 3. The program also verifies the fixed first KiB, both RAM banks and restoration of ROM.

## Processor and time

The [Z80 decoder](../src/z80.ts) covers base, CB, ED, DD, FD and indexed CB instructions. Fetches take four T-states, data reads and writes three, and port cycles four. Internal cycles advance the same counter before the next access. The last DD or FD prefix wins, ED cancels indexing, and the final byte of an indexed CB instruction is a data read. Unassigned ED opcodes take two fetches. A prefix stream spanning the entire address space raises an error to bound a single step.

The CPU models both register sets, IX/IY, I/R, WZ, Q and the interrupt-sensitive P/V result after `LD A,I` or `LD A,R`. See the [flag calculations](../src/z80Flags.ts) and [undocumented flag research](https://github-wiki-see.page/m/hoglet67/Z80Decoder/wiki/Undocumented-Flags). Each M1 increments the low seven bits of R. A halted fetch costs four T-states and leaves PC pointing past HALT.

NMI has priority and enters `$0066` in 11 T-states. EI defers maskable interrupts through the next instruction. IM 0 executes an opcode supplied by the bus (the SMS supplies `$FF`, or `RST $38`). IM 1 enters `$0038` in 13 T-states. IM 2 reads a little-endian destination using I and the supplied byte in 19 T-states. RETN and RETI restore IFF1 from IFF2. Repeating block instructions can accept interrupts between iterations.

The [HALT regression](../tests/z80.test.mjs) enters HALT at T26 and performs a halted fetch at PC `$0007`. The IM 1 interrupt starts at T30. It writes `$00` to `$DFEF` at T37 and `$07` to `$DFEE` at T40. Execution reaches `$0038` at T43. RETI then returns to `$0007`.

### Z80 reference tests

The optional [runner](../tests/vectors.mjs) uses [SingleStepTests/z80 at ebe1875](https://github.com/SingleStepTests/z80/tree/ebe1875d48f374bcfd4b505d8eb8ee751568b5f7). Fetch the data once from the project root, outside the default test run.

```sh
git init .cache/z80
git -C .cache/z80 fetch --depth=1 https://github.com/SingleStepTests/z80.git ebe1875d48f374bcfd4b505d8eb8ee751568b5f7
git -C .cache/z80 checkout --detach FETCH_HEAD
npm run test:z80
```

For an existing copy, set `Z80_TESTS` to the folder containing `v1/`. The runner checks a SHA-256 digest of the sorted JSON filenames and contents before reporting results. It runs 1,000 cases per file. Each case starts with the supplied registers, flags and memory. It checks final state, specified RAM, total T-states and the time, direction, address and byte of active memory and port transactions.

| Group | Run | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Base | 252,000 | 252,000 | 0 | 0 |
| CB | 256,000 | 256,000 | 0 | 0 |
| ED | 80,000 | 80,000 | 0 | 0 |
| DD | 252,000 | 252,000 | 0 | 0 |
| FD | 252,000 | 252,000 | 0 | 0 |
| DD CB | 256,000 | 256,000 | 0 | 0 |
| FD CB | 256,000 | 256,000 | 0 | 0 |
| **Total** | **1,604,000** | **1,604,000** | **0** | **0** |

No supplied cases were excluded. Single instructions do not establish interrupt sequencing, repeated prefix behavior, halted refresh or mapper behavior. Local programs cover those separately. Idle and refresh pin waveforms, wait states, external arbitration and physical hardware comparisons remain outside this check.

### First CPU test

Place these ten bytes at offset zero in a generated 32 KiB image. Start with no interrupt pending. Stop on entry to HALT, before any subsequent refresh cycles.

| Address | Bytes | Operation | T-states |
| --- | --- | --- | ---: |
| `$0000` | `F3` | `DI` | 4 |
| `$0001` | `31 F0 DF` | `LD SP,$DFF0` | 10 |
| `$0004` | `3E 5A` | `LD A,$5A` | 7 |
| `$0006` | `32 00 C1` | `LD ($C100),A` | 13 |
| `$0009` | `76` | `HALT` | 4 |

The [machine tests](../tests/machine.test.mjs) assert 38 T-states, `PC=$000A`, `SP=$DFF0`, `A=$5A` and a single memory write to `$C100`. Reading `$E100` returns the same byte. Both cartridge layouts produce an identical trace.

### Device scheduling

The scheduler uses **six ticks per Z80 T-state and four ticks per VDP dot**. This project convention represents the 3:2 dot-to-CPU ratio exactly. The [clock reference](https://www.smspower.org/Development/ClockRate), [shared VDP timing documentation](https://www.smspower.org/Development/GGOfficialDocs) and [SMS counter sequences](https://www.smspower.org/Development/ScanlineCounter) give the following NTSC target.

| Quantity | Value |
| --- | --- |
| Nominal CPU frequency chosen for pacing | 3,579,545 Hz |
| One full line | 342 dots = 228 T-states = 1,368 ticks |
| One frame | 262 lines = 59,736 T-states = 358,416 ticks |
| Active image | 256 × 192 pixels |
| Nominal frame rate | About 59.923 Hz |

For PAL, `new MasterSystem({ timing: "pal" })` selects 3,546,893 Hz and 313 lines, or 71,364 T-states and 428,184 ticks per frame. The browser uses `frameMilliseconds` for pacing at about 49.701 Hz. The vertical counter progresses through `$00–$F2` then `$BA–$FF`. Sound integration uses the selected CPU frequency.

Each port read or write first advances the VDP to the I/O strobe, two T-states into the traced bus cycle. The machine catches up to the instruction end before sampling the combined interrupt line. `runFrame()` preserves any instruction overshoot. Frame timestamps refer to the boundary itself. The 1,000-frame regression ends at exactly 358,416,000 ticks, even with a CPU loop whose duration does not divide the frame.

The [VDP](../src/vdp.ts) splits scanlines at register events and draws only the pixels reached by the current timestamp. The browser uses the native frame period to pace presentation. Long host stalls drop the catch-up backlog without changing the emulated clocks. The core never uses wall time.

## I/O and controls

Keep the full CPU port address in traces. For the standard export profile decode the low byte with `port & $C1` to identify aliases. The [I/O map](https://www.smspower.org/Development/IOPortMap) and [peripheral port reference](https://www.smspower.org/Development/PeripheralPorts) distinguish memory and I/O, reads and writes, and console revisions.

| Common port | Read | Write |
| --- | --- | --- |
| `$3E` | Open bus on SMS1 | Memory and I/O enables |
| `$3F` | Open bus on SMS1 | Controller TR/TH direction and levels |
| `$7E` | Vertical counter | PSG data |
| `$7F` | Latched horizontal counter | PSG data |
| `$BE` | Buffered VDP data | VDP data |
| `$BF` | VDP status and acknowledgement | VDP command |
| `$DC` | Pad 1 and pad 2 up/down | No base device |
| `$DD` | Remaining pad 2 inputs, Reset and TH pins | No base device |

At `$3E` the disable bits are active high. Bits 7 down to 2 govern expansion, cartridge, card, system RAM, BIOS and controller I/O respectively. The core starts with `$A8` and handles writes to all even ports from `$00` through `$3E`. Cartridge, work RAM and controller input enables affect the bus. Unimplemented reads return `$FF`. All writes in the range `$40–$7F` reach the PSG at the I/O strobe.

The core handles the counter and video port aliases above. A low-to-high transition on either TH line latches the H counter. The export console model decodes TH direction and output at `$3F` with pulled-up inputs. The [diagnostic runner](../tests/sms-vdp.mjs) uses `setPad1(buttons)` with an active-high six-bit mask. Both pads expose button 2 on TR when configured as input. Output mode overrides it with the corresponding `$3F` level. Reset drives bit 4 of `$DD` low independently of the pads.

For ordinary pads, pressed inputs read low. Bits 0–5 of `$DC` are player 1 Up, Down, Left, Right, 1 and 2. Bits 6–7 are player 2 Up and Down. Bits 0–3 of `$DD` are player 2 Left, Right, 1 and 2. With both pads released and pins configured as inputs, pressing only player 1’s button 1 changes `$DC` from `$FF` to `$EF`.

### Console switches versus host controls

The [Sega CPU chapter](https://segaretro.org/images/d/d6/SoftwareReferenceManualForSegaMarkIIIEU.pdf#page=5) distinguishes cartridge signals from the host controls below.

| UI action | Effect |
| --- | --- |
| Handheld Pause or Enter | Send one NMI on the press edge, vector `$0066`. The program decides how to respond. Holding Pause produces no repeats. |
| Handheld Reset | Hold `$DD` bit 4 low while pressed. The program polls this input. |
| Panel Pause / Resume | Suspend or resume the host, freeze emulated time and clear queued sound on pause. |
| Panel Reset | Power-cycle the machine with the same cartridge. Preserve battery-backed RAM. |
| 1 / Start | One physical input. A game may use button 1 to start. |

[The input adapter](../src/input.ts) merges keyboard keys, captured pointers and [gamepad mappings](../src/padSetup.ts). It keeps short taps until the next frame, releases canceled pointers independently and clears held state on blur. The first pad shares player 1 with the keyboard and handheld. The second feeds player 2. Host pause cancels frame pacing and clears scheduled sound. Eject also invalidates pending file reads.

## Video

Follow the [VDP command and status reference](https://www.smspower.org/Development/ControlPort), [register descriptions](https://www.smspower.org/Development/VDPRegisters) and [MacDonald’s VDP notes](https://github.com/franckverrot/EmulationResources/blob/master/consoles/sms-gg/Sega%20Master%20System%20VDP%20documentation.txt).

- **Ports.** Allocate 16 KiB VRAM and 32 bytes of color RAM. Two writes to `$BF` set the low byte, then the high six address bits and two-bit code. Codes 0–3 select VRAM read, VRAM write, register write and color RAM write respectively. A status read or data access resets the two-byte command latch.
- **Reads.** A read command prefetches the addressed byte and increments the 14-bit address. A data read returns the buffer and refills it. A data write also updates the buffer. Wrap the address after `$3FFF`. Color writes use the low five address bits.
- **Background.** Decode 8 × 8 tiles from four bitplanes, 32 bytes per tile. In 192-line Mode 4, the name table spans 32 × 28 entries. Each two-byte entry gives the tile index, flips, palette and priority. Apply the SMS1 address masks, scroll locks and column blanking.
- **Sprites.** Evaluate up to 64 entries in order, with eight per line. In 192-line mode `$D0` terminates the Y list. Handle transparent sprite index zero, ordering, size, zoom and collision. Priority background pixels cover sprites only when their color index is nonzero.
- **Color.** The two 16-entry palettes use `--BBGGRR`. Expand each two-bit component by multiplying by 85. Sprites use the second palette. Compare raw RGBA bytes before CSS filters or scaling.
- **Interrupts.** Keep line and frame pending state separate from the enable bits. Register 10 supplies the reload value for the line counter. Status bits 7, 6 and 5 report frame pending, sprite overflow and collision. A status read acknowledges both interrupt sources and clears those flags. CPU interrupt acceptance alone does not acknowledge the VDP.

### SMS1 timing and rendering

The implementation uses the [315-5124 timing reference in MAME](https://github.com/mamedev/mame/blob/master/src/devices/video/315_5124.cpp) and the [SMS VDP Test observations](https://github.com/FluBBaOfWard/SmsVdpTest/tree/490c00b38c83012dee5a7a582097f080c210a3e7). The following positions are measured in dots from the start of this core’s scanline.

- At dot 21 the VDP samples horizontal scroll. Line 0 also samples vertical scroll. The top 16 lines and rightmost eight tile columns have separate scroll locks.
- The vertical counter advances at dot 23. It reads `$00–$DA`, then `$D5–$FF`. The horizontal latch counts pairs of dots relative to dot 47 and wraps from `$93` to `$E9`.
- The frame flag rises at dot 24 on line 193. Sprite selection and overflow also occur at dot 24. The line counter clocks at dot 26 for lines 0–192 and reloads during blanking. The effective CPU sampling delay of ten ticks is calibrated to the diagnostic. A status read cancels pending requests even inside that interval.
- Visible pixels start at dot 47. Overlapping opaque sprites raise a collision at dot 59 plus their X position, independently of background priority. Disabled display suppresses collisions. SMS1 overflow can still occur with the display off.
- Registers 2, 3 and 4 mask name rows and the two background plane pairs. Registers 5 and 6 mask sprite attributes and sprite pattern indices. [Local probes](../tests/vdp.test.mjs) cover the SMS1 masks.
- The [SMS1 zoom quirk](https://www.smspower.org/forums/19069-ZoomedSpritesOnSMS1) depends on the number of selected sprites per line. All zoomed sprites double vertically. The final four selected sprites keep their normal width. The two-sprite detection pattern in [SMS Test Suite](PLAYBACK.md#sms-test-suite) now reports Master System on the NTSC profile.

[Beacon Point](../src/beacon.ts) packs the scene into unique four-plane tiles and emits an original 32 KiB Z80 cartridge. Its program sends the palette, patterns, name table and sprite attributes through `$BF` and `$BE`. It waits for vertical blank before enabling the display and updates sprite positions and wing patterns on later blanks. The browser presents completed frames with `putImageData`. CSS applies scaling and filters after the pixel comparison.

These timings pass the [recorded diagnostic checks](VDP-TEST.md). The model does not simulate individual VRAM fetch slots, bus contention or every mid-scanline register effect. Legacy video modes, tall displays and physical-console comparisons remain open.

With `{ vdp: "sms2" }`, the [later VDP](https://www.smspower.org/Development/SMS1SMS2VDPs) ignores the legacy address masks in [registers 2–6](https://www.smspower.org/Development/VDPRegisters) and horizontally zooms every selected sprite when zoom is enabled. This profile still renders 192 lines. The [tests](../tests/vdp.test.mjs) check both revisions and the PAL discontinuity.

### Video tests

1. Write `$A5` and `$5A` at VRAM `$3FFF` and `$0000`. Send `FF 3F` to `$BF`. The next two `$BE` reads must return `A5 5A`. Interrupt a separate two-byte command with a status read and verify that the next control write starts a new pair.
2. Begin with zeroed VRAM and CRAM, Mode 4, zero scroll, the left column visible, the name table at `$3800` and sprite list at `$3F00`. Set SMS1 table mask bits, terminate sprites with `$D0`, write `01 00` at `$3800`, `80 00 00 00` at `$0020` and `$03` at CRAM index 1. With display enabled, expect a red top-left pixel and a black neighbor. Flipping tile 1 horizontally should move the red pixel to x = 7.
3. Put nine sprites on one line without overlapping opaque pixels. Expect `status & $60` to equal `$40`. With the flags cleared, put just two sprites on a fresh line so their opaque pixels overlap. Expect `$20` under the same mask. A second status read before the next event should give `$00` under that mask.
4. In NTSC 192-line mode verify the vertical sequence `$00–$DA` followed by `$D5–$FF`. Test horizontal counter latching on a controller TH transition. Measure interrupt timing at line boundaries with [SMS VDP Test](https://www.smspower.org/Homebrew/SMSVDPTest-SMS) before claiming raster accuracy.

Test 3 isolates a documentation conflict. The [sprite article](https://www.smspower.org/Development/Sprites) assigns bit 6 to both conditions in its prose. The [status register table](https://www.smspower.org/Development/ControlPort) assigns bit 6 to overflow and bit 5 to collision. Use the table for the initial implementation and retain the two independent tests for hardware comparison.

## Sound and persistence

[The PSG](../src/psg.ts) follows the [SMS SN76489 notes](https://www.smspower.org/Development/SN76489). An I/O write advances sound to the bus strobe first. A latch byte selects a register and updates its low bits. A continuation supplies the high six tone bits or updates the selected attenuation or noise control. Three 10-bit counters advance every 16 CPU cycles. Tone periods 0 and 1 use constant positive output. Attenuation steps are 2 dB with code 15 silent.

Fixed noise clocks shift once per 512, 1,024 or 2,048 CPU cycles. Linked mode uses rising edges of tone 2. Noise writes restart the 16-bit shift register at `$8000`. Periodic feedback copies bit 0. White noise combines bits 0 and 3 by XOR. The initial divider phase and ideal attenuation curve are modeling choices.

The core integrates the four channels over exact sample boundaries. A CPU cycle spans 48,000 integer units and a sample spans 3,579,545 units on NTSC or 3,546,893 on PAL. Only complete samples convert to floating point. [Tests](../tests/psg.test.mjs) check identical PCM across block sizes, fractional writes, tone frequency, noise feedback, attenuation and reset.

[Web Audio](../src/audio.ts) starts on a user gesture. It schedules mono chunks with 45 ms of initial lead, clears excessive backlog over 120 ms, filters DC and applies host gain. Muting, pausing, replacing, resetting and ejecting stop and disconnect queued sources. See [the recorded audio trace](PLAYBACK.md#audio-trace).

### Optional FM

`new MasterSystem({ fm: true })` adds [YM2413 synthesis](../src/ym2413.ts) to the export machine. Ports `$F0` and `$F1` latch the register and data. The low two bits of [audio control port $F2](https://www.smspower.org/Development/AudioControlPort) read back the mixer setting. Values 0 through 3 select PSG, FM, silence and both respectively. This is the Japanese mixer behavior. The sync counter bits and domestic controller wiring are outside this option.

The [YM2413 manual](https://www.smspower.org/maxim/Documents/YM2413ApplicationManual) describes the instrument registers, keying and pitch. This implementation adapts the instrument data and synthesis from [emu2413 cfcf038](https://github.com/digital-sound-antiques/emu2413/tree/cfcf0386c8bc1eba283cd032c5e27e75ee10d94d) under its [MIT license](../assets/emu2413-LICENSE.txt). Nine two-operator voices run at one tick per 72 CPU clocks. Rhythm mode repurposes the last three channels for percussion. Both devices run through mute changes. The integrator combines their outputs before conversion to 48 kHz PCM. Wave shape, percussion, envelope timing, analog filtering and mix levels are approximations. See [FM tests](../tests/fm.test.mjs) and [diagnostic results](SAVES.md).

### Persistence and replay

- `saveBattery()` and `loadBattery(bytes)` transfer a versioned cartridge RAM record for a Sega board with RAM. `hasBattery`, `batteryDirty` and `markBatterySaved()` support a synchronous storage adapter. Only mark a successful write. A failed read protects the old browser record from replacement.
- `saveState()` returns a detached `Uint8Array` at an instruction boundary. `loadState(bytes, beforeCommit?)` decodes into fresh CPU, mapper, RAM, VDP and sound devices and checks the IRQ line before swapping them in. The optional synchronous hook lets the host persist prior dirty battery data after validation. An exception aborts the swap.
- [Record version 1](../src/state.ts) begins with an ASCII kind tag, version byte and null-terminated profile. Little-endian fields and fixed-size memory blocks follow. SHA-256 of all preceding bytes closes the record. This detects accidental damage. The hash is not an authentication mechanism.
- The battery key includes mapper, physical RAM size and SHA-256 of the entire normalized ROM. The slot key adds VDP, timing, FM option, startup path and firmware digest if present. Neither format embeds the ROM or BIOS image.
- State includes both CPU register sets and pending interrupts, RAM, mapper latches, controller pins, VDP memory, buffered reads, partial commands, both raster buffers, line events and pending IRQ timing. The CPU timestamp recovers the exact beam phase. Sound records include pending samples in playback order, the partial sample integral, noise and tone phases and any FM operators. The browser drains samples every frame and clears scheduled Web Audio and held inputs after a successful restore.
- [Recordings](../src/replay.ts) store a version, profile, starting state hash and one integer per native frame. Bits 0–5 and 6–11 hold the pads. Bits 12 and 13 hold Pause and Reset. Start before applying the first input, call `recordFrame` after each control update, restore the starting state and iterate `replay` with the same audio drain schedule. The [report runner](../scripts/compat.mjs) and [120-frame regression](../tests/state.test.mjs) show this sequence.

See [browser storage behavior and measured results](SAVES.md) for persistence boundaries and reproduction steps.
