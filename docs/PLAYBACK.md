# Milestone 4 playback checks

[README](../README.md) · [Implementation plan](PLAN.md) · [Sound and input](TECHNICAL.md#io-and-controls)

The test profile is an export Master System I with direct cartridge startup, 192-line Mode 4, NTSC timing, a Sega mapper for banked images and mono output. No BIOS or saved state was loaded.

## Local cartridge runs

Both games reached their title and first playable area. Right moved the character. The two action buttons produced distinct actions, including a jump in each game. The browser read each local image through the picker. At all 12 checkpoints, the SHA-256 of the unfiltered Chrome canvas matched Node. The table gives frame numbers and the first 12 hex digits of each hash.

| Input through checkpoint | Shinobi · raw · ID `014a96fe` | Alex Kidd in Miracle World · 512-byte prefix · ID `44ff7405` |
| --- | --- | --- |
| No input, title | 300 · `ccb8f45f1b92` | 300 · `ac79f6895bb0` |
| Hold 1 to start | 308 · `4f65b4ab3d7b` | 308 · `4f65b4ab3d7b` |
| Release through opening sequence | 778 · `0044fcdc33d0` | 613 · `044dee267561` |
| Right | 806 · `ec833339d771` | 625 · `6be826e678f7` |
| Button 1 | 816 · `47e8a848b63c` | 631 · `1d2e373e8303` |
| Button 2 | 826 · `826816d98f49` | 641 · `fd2f16835175` |

Each row replaces the previous input on the next frame. Frame 308 is a black transition in both games. The later frames confirm play. These checks cover the opening sequences only. They do not establish full game compatibility or hardware accuracy.

The separate [smoke test](../scripts/smoke.mjs) compared the first 300 frames twice on each of 14 local images. All pairs matched, including bus events, CPU, mapper, PSG and VDP snapshots, visible work RAM, pixels and generated samples. No cartridge files are tracked.

## SMS Test Suite

Use the diagnostic cartridge from [sverx’s v0.38 release](https://github.com/sverx/SMSTestSuite/releases/tag/v0.38). The optional [runner](../tests/suite.mjs) verifies its SHA-256 against the release digest, then navigates its menus using the emulated controls.

```sh
mkdir -p .cache
curl -fL https://github.com/sverx/SMSTestSuite/releases/download/v0.38/SMSTestSuite.sms -o .cache/SMSTestSuite.sms
npm run test:suite
```

Set `SMS_TEST_SUITE` to use a different local path to that release.

- The menu identified a 60 Hz Master System after correcting the [SMS1 horizontal zoom behavior](TECHNICAL.md#sms1-timing-and-rendering).
- Color bars matched all 16 sampled red, green, blue and gray levels.
- The pad display lit Up, Right and 1 together on port A and Up, Left and 2 together on port B. It returned to neutral on release. Console Reset and Pause lit their own indicators.
- The audio screen selected each PSG channel separately. The results below cover that screen. Other suite modes and physical peripherals were outside this run.

## Audio trace

Starting at the main menu, the runner selects Audio Tests and holds Up, Right, Down and Left for 30 frames each. Each interval selected only the expected channel and generated 24,031 samples. RMS is relative to full scale. The hashes cover mono 48 kHz PCM before browser gain and filtering, rounded to signed 16-bit little-endian samples.

| Channel | Ending CPU T-state | RMS | SHA-256 |
| --- | ---: | ---: | --- |
| Tone 0 | 12,962,719 | 0.08150 | `99c50e06aa907c88cc3ebdc2d912829f2380980767d828ad51b04619af6e8c35` |
| Tone 1 | 14,754,803 | 0.08300 | `05387c1c06973706743d844e52554e34a3b8ac408381f39adea21674513f648b` |
| Tone 2 | 16,546,879 | 0.08300 | `6ebeee65cf14a60126b276c8479f9c118dc186ee06fbf9e8e8ab8db636a2d6d8` |
| Noise | 18,338,960 | 0.12145 | `7fe62f064c41b739765edacafa315b4e9787aa87f7431a6e38ade4dc817aa8c1` |

## Browser lifecycle

Use the [browser setup](VDP-TEST.md#browser-comparison) and `npm run test:browser`. The [input cartridge](../tests/fixtures.mjs) converts pad and switch values into colors and generates a sustained tone. The [Chrome checks](../tests/playback.mjs) observe canvas pixels and scheduled Web Audio sources.

- Mouse, keyboard, two simultaneous touch contacts, cancellation, focus loss and simulated gamepad input reached the expected colors. Releasing one input source preserved buttons held by another.
- Console Pause triggered the cartridge’s NMI once while held. Console Reset stayed active during the press. Panel Reset restarted the probe. Panel Pause froze the frame number, stopped all queued sources and scheduled no more until resume. Mute and eject also cleared queued audio.
- Bad images left the prior game running or paused. A late file read could not displace a newer drop or undo eject.
- The standalone layout pass covered 19 viewport sizes in both themes. The automated browser suite retains a smaller desktop, laptop and phone matrix.

These were software checks. A physical gamepad and acoustic output at the speakers were not tested.
