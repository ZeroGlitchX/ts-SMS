# Milestone 5 save and compatibility checks

[Play and save](../README.md#save-and-resume) · [Machine APIs](TECHNICAL.md#persistence-and-replay) · [Plan](PLAN.md#5-protect-progress-and-broaden-coverage)

## Save behavior

| Record | When it changes | How to recover it |
| --- | --- | --- |
| Cartridge RAM | The game writes different bytes into Sega cartridge RAM. The browser flushes every 60 frames and on pause, page hide, reset, eject or replacement. | Load the same cartridge with the same mapper and RAM size. Use the game’s own continue or load menu. |
| Slots 1, 2 and 3 | Save captures the current emulated instruction boundary, including the current cartridge RAM. Reusing a slot replaces it. | Choose the original machine settings, open the same game, select a marked slot and press Load. |
| Input recording | The headless runner captures both pads and console switches once per frame. | Restore the exact starting state, then play the recording with the same audio drain schedule. |

The browser keeps battery records in local storage and slots in IndexedDB. It never needs the filename to find a save. A raw file and its 512-byte-prefixed copy share one identity. Changing the TV standard, VDP, FM setting or boot firmware selects different slots. The battery key is independent of these options. Use the same browser profile, hostname and port. Clearing site data can remove both kinds of save. Avoid playing the same game in multiple tabs, which could overwrite each other’s saves.

Loading a state validates it first, then flushes any unsaved current battery changes. Restored cartridge RAM becomes the live copy. Only a subsequent game write makes that copy eligible for persistence. If a stored battery record is unreadable, the session protects the old record and reports the problem. A failed slot restore preserves the current machine, battery record and displayed frame.

## Local compatibility report

Run from the repository root after installing dependencies. Keep the generated report local.

```sh
npm run build
mkdir -p .cache
node scripts/compat.mjs roms/*.sms > .cache/compat.json
```

The [runner](../scripts/compat.mjs) powers on each image with default settings and empty RAM. After 300 frames, it saves the machine, records 120 frames and repeats from the snapshot. The sequence holds 1 for 8 frames, releases for 48, moves right for 24, holds right and 1 for 12, presses 2 for 12 and releases for 16. It compares device snapshots and every frame’s pixel and PCM bytes. A final state hash also covers hidden RAM, mapper pages, pending commands and the partial audio sample. The JSON includes the compiled core digest, normalized cartridge identity, input recording, expected hashes and any differing fields. Entries follow argument order. A load failure, absent multicolor picture or replay mismatch sets a nonzero exit status.

The milestone run covered **39 files with 37 distinct normalized payloads**, including eight prefixed files. All 39 displayed multiple colors between frames 12 and 169. All 39 reproduced the 120 frames exactly. A separate [smoke check](../scripts/smoke.mjs) repeated the first 300 frames from power-on with bus tracing enabled. All pairs matched. These automated checks establish repeatability within the tested windows. They cannot establish that every title reaches gameplay or can be completed.

## Independent video comparison

The [optional regression](../tests/reference.mjs) checks RGB24 frame hashes captured locally from the [Gearsystem libretro core at 21141fc](https://github.com/drhelius/Gearsystem/tree/21141fc4090efe932a2dcd51c53f473c0bcb6e64). Supply your own matching images. Either container layout works. The script checks the complete normalized SHA-256 before comparing frames.

```sh
node tests/reference.mjs roms/Shinobi.sms "roms/Alex Kidd.sms"
```

| Local cartridge ID | Title | Transition | Opening | Right | Button 1 | Button 2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Shinobi · `014a96fe` | 300 | 308 | 778 | 806 | 816 | 826 |
| Alex Kidd in Miracle World · `44ff7405` | 300 | 308 | 613 | 625 | 631 | 641 |

Start each run with the ROM payload, an export Master System, NTSC, Sega mapping, no BIOS or saved progress, FM and overscan disabled, and the left bar retained. Apply the [playback inputs](PLAYBACK.md#local-cartridge-runs) in order. Convert Gearsystem’s 256 × 192 RGB565 output to the nearest SMS channel level (0, 85, 170 or 255). Strip the alpha byte from ts-SMS. Compare every pixel, including the edges.

With input changes at each host’s frame boundary, both titles matched through the opening scene. The six action images differed by 29–295 pixels. Gearsystem’s [video loop](https://github.com/drhelius/Gearsystem/blob/21141fc4090efe932a2dcd51c53f473c0bcb6e64/src/Video.cpp#L614-L621) returns after line 191. The ts-SMS frame ends after line 261. Moving each test input change to the first instruction boundary at or after the start of line 192 aligned the vertical blank handlers. All 12 images then matched exactly. The browser retains its normal full-frame input schedule. This comparison covers video at the specified inputs and timestamps only.

## Browser and hardware checks

- The [storage tests](../tests/saves.mjs) run in Chrome with generated cartridges. They cover all three slots, same-game reload, renaming and prefix changes, paused and running loads, a wrong cartridge, damaged records, a full quota, and pending reads or writes at eject. An old operation cannot restore into the next session. The occupied slot row fit 19 viewport sizes in both themes. In separate Chrome runs, Shinobi on the loopback preview and Alex Kidd on the standalone page both restored the exact frame number and pixel hash of frame 302 after a page reload.
- The [state tests](../tests/state.test.mjs) cover partial commands on a visible line, pending interrupts, both cartridge RAM banks, a full audio queue, rejected versions, malformed lengths and a failed pre-commit hook. The 120-frame test compares CPU state, work RAM, image hashes and samples on every frame.
- All [55 diagnostic video checks](VDP-TEST.md#milestone-5-profile-checks) passed on SMS1 and SMS2 with both NTSC and PAL timing in 192-line mode. The [board tests](../tests/mapper.test.mjs) use generated programs for the Codemasters mapper and 8 KiB BIOS handoff. Commercial Codemasters cartridges and actual console firmware were outside the test set.
- [SMS Test Suite v0.38](PLAYBACK.md#sms-test-suite) detected the optional FM controls. The [runner](../tests/suite.mjs) played the FM and combined FM/PSG tunes. It restored each snapshot and reproduced all 96,124 mono samples across 120 frames. RMS amplitudes were 0.04925 and 0.15126 respectively. The [synthesis tests](../tests/fm.test.mjs) also check A4, key release, mute combinations, percussion and register reads. FM timbre and mix levels have no physical-console baseline.
