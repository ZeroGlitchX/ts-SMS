# ts-SMS implementation plan

[README](../README.md) · [Technical design](TECHNICAL.md) · [Reference material](TECHNICAL.md#hardware-references)

**Milestone 5 exit check passed.** [Save and replay results](SAVES.md) cover 39 local files, browser storage, four video profiles and an independent Gearsystem comparison. The default profile remains the export Master System I with NTSC timing.

## First playable target

Start with the export Master System I, NTSC timing, direct cartridge startup, the Sega mapper, 192-line Mode 4 video, two-button pads and mono PSG sound. This combination matches the console controls in the mockup and exercises all of the main devices. Use strict TypeScript with a browser-independent machine, following the organization of ts-GBC and ts-NES.

The first playable build should boot a local cartridge, reach its title screen, respond to input in gameplay, play synchronized sound and return to the same state after a repeatable power cycle and input sequence. Report results per title and ROM identity. A first frame alone is weak evidence of compatibility.

## Milestones

### 0. Preserve the preview

- [x] Capture the approved shell, artwork and controls in Git. Exclude ROMs, firmware, saves and generated output.
- [x] Verify both themes across desktop and phone layouts, including the 512 × 384 desktop screen and stacked mobile controls.
- [x] Distinguish the preview from the proposed machine in the README and technical guide.

### 1. Run one program end to end

- [x] Introduce a locked TypeScript build, strict type checks and Node tests. Build the machine without the DOM library. Keep `index.html` usable directly during this work.
- [x] Implement a byte-oriented cartridge loader, flat 32 KiB test cartridge, mirrored work RAM, bus trace and instruction stepper. Start with the five opcodes in the [first CPU test](TECHNICAL.md#first-cpu-test). Report the address and opcode for instructions missing from the initial decoder.
- [x] Test raw and prefixed images with the same payload. Test truncated input, misleading sizes, missing headers and a rejected cartridge replacement.

**Exit check** — Run `npm ci`, `npm run typecheck`, `npm test` and `npm run demo` from a fresh checkout without private files. The raw and prefixed versions of the [test cartridge](../tests/fixtures.mjs) produce the same 11 bus accesses. One write at T-state 31 leaves `$5A` at both `$C100` and `$E100`. The CPU enters HALT after 38 T-states.

### 2. Complete the processor and cartridge bus

- [x] Implement Z80 base, CB, ED, DD, FD and indexed CB instructions. Cover conditional timing, alternate registers, flags, refresh, HALT, interrupt modes, EI delay, NMI and return behavior.
- [x] Add the Sega bank registers, fixed first KiB, cartridge RAM mapping and memory control. Keep mapper writes and the system RAM mirror observable independently.
- [x] Compare instruction results and bus events with [SingleStepTests/z80](https://github.com/SingleStepTests/z80). Pin an input revision, list known exclusions and keep a small original regression for each fixed mismatch.

**Exit check** — All 1,604,000 [reference cases](TECHNICAL.md#z80-reference-tests) passed across seven groups with no skips. The [multi-bank program](../tests/mapper.test.mjs) switches the executing window, preserves the first KiB, selects both RAM banks and restores ROM. The [interrupt trace](../tests/z80.test.mjs) checks HALT refresh, acknowledgement and both stack writes.

### 3. Render the first native frame

- [x] Implement port aliases, VDP commands, buffered reads, VRAM, CRAM and register writes. Synchronize port accesses with the emulated beam.
- [x] Render Mode 4 backgrounds, tile flips, palettes, fine scroll, scroll locks, the left mask, sprites and priority. Test the SMS1 address masks.
- [x] Drive frame and line interrupt requests, status acknowledgement, sprite overflow and collision. Include vertical counter discontinuities and horizontal latching.
- [x] Run an original cartridge that writes a tile and palette through the CPU ports. Once the native frame passes, use a canvas in the existing screen opening. Keep the standby art until the first complete frame.

**Exit check** — The [local video probes](../tests/vdp.test.mjs) passed. After 1,000 frames the boundary fell at exactly 358,416,000 ticks. [Node and Chrome](VDP-TEST.md#browser-comparison) produced the same hashes for frames 7 and 16. All 55 automated checks on FluBBa’s three SMS result pages passed. See the [individual results](VDP-TEST.md).

### 4. Make a cartridge playable

- [x] Route keyboard, touch and gamepad input through the same held-button state. Test simultaneous directions and actions, pointer cancellation and focus loss. Wire the console switches and host controls separately.
- [x] Replace the preview tones with timestamped PSG output. Add browser buffering, audio unlock on user interaction, volume, mute and pause/resume handling.
- [x] Replace metadata-only selection with transactional cartridge loading. Keep the prior game running if the candidate fails. Eject must stop all callbacks and release held buttons.
- [x] Preserve the desktop, compact laptop and phone layouts, both themes, focus handling and display filters. Repeat the browser checks in the [README](../README.md#check-a-change) before replacing the mock.

**Exit check** — [SMS Test Suite v0.38 and two local cartridges](PLAYBACK.md) exercised video, both controllers, console Pause and Reset, and PSG audio. The raw and prefixed images each reached gameplay. Six Chrome frames per game matched Node through start, movement and both actions. Browser checks covered host pause, power cycle, audio cleanup, input cancellation and failed replacement.

### 5. Protect progress and broaden coverage

- [x] Persist cartridge RAM separately from versioned save states. Test same-game reloads, slot changes, a wrong cartridge, a corrupt state and a late save operation during ejection.
- [x] Add repeatable input recordings and local compatibility reports. Compare selected scenes with hardware or reference emulators using the procedure below.
- [x] Add opt-in PAL timing and SMS2 video in 192-line Mode 4. Check both counter sequences and SMS2 sprite zoom and address handling.
- [x] Exercise Codemasters banking, optional scratch RAM and an 8 KiB user BIOS startup path with generated programs. Test firmware identity on restore.
- [x] Exercise the Japanese FM mixer, YM2413 and PSG separately and together. Keep FM experimental pending sound comparisons with hardware.

**Exit check** — All 39 files reproduced 120 input frames after a restore. CPU and device snapshots, RAM, pixels and audio matched. Browser probes preserved the running session and battery data after invalid restores. [Gearsystem](SAVES.md#independent-video-comparison) matched all 12 sampled images when both cores received input at the same scanline.

**Further coverage** — Prioritize reproducible differences from longer play sessions. Open checks include physical hardware, real firmware and Codemasters boards, taller video modes and FM waveform accuracy.

## How to investigate a difference

1. Record the normalized ROM hash, mapper, region, VDP revision, boot path, emulator version and input sequence. Start at power-on with the same save data.
2. Compare the first differing event. For a blank screen, check the CPU entry point, bank writes, VDP display enable, palette upload and interrupt acknowledgement in order.
3. Use [Gearsystem](https://github.com/drhelius/Gearsystem) for breakpoint and memory inspection. Use [Kega Fusion](https://emulation.gametechwiki.com/index.php/Kega_Fusion) for an independent visual or audible comparison with matching settings. Record any configuration differences.
4. If results disagree, isolate a small test, compare against the [hardware references](TECHNICAL.md#hardware-references) and seek a console measurement. Keep uncertain outcomes open. Add a focused automated regression once the expected behavior is established.

Keep external suites optional and versioned in reports. The default test run should need only locally generated fixtures. The [local cartridge checks](TECHNICAL.md#cartridge-loading-and-memory) cover repeatable CPU, video and audio execution. See [the independent comparison](SAVES.md#independent-video-comparison) for the measured limits of the current reference runs.
