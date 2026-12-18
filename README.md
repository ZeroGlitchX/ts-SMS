# ts-SMS · Sega Master System

ts-SMS is a TypeScript emulator that runs in a browser. The default configuration emulates an export Master System I with NTSC timing, a Z80, the Sega mapper, 256 × 192 Mode 4 video, two controller ports and mono PSG audio. The [playback report](docs/PLAYBACK.md) covers two games and the SMS Test Suite. Each cartridge has **three save slots** and games that write Sega cartridge RAM can keep their progress between sessions. See the [save and compatibility checks](docs/SAVES.md).

[Implementation plan](docs/PLAN.md) · [Technical design](docs/TECHNICAL.md) · [Hardware references](docs/TECHNICAL.md#hardware-references)

![ts-SMS in standby with a red sports car at sunset and the two-button Master System controls](docs/console.png)

## Play a cartridge

[**Download ts-SMS.html**](https://github.com/ZeroGlitchX/ts-SMS/releases/latest/download/ts-SMS.html) and open it in your browser. Choose **Load ROM** or drop your own `.sms` file on the screen. Use the arrow keys, **Z** for 1 / Start, **X** for 2 and **Enter** for console Pause. Choose **Run video demo** to try Beacon Point without a cartridge.

The single HTML file includes the emulator, controls, audio, artwork and font. It works offline without installation or a server. Games, BIOS files and personal saves stay on your device.

### Build from source

Use Node.js 22 and npm. From the root of a fresh clone of `main`, run

```sh
npm ci
npm run typecheck
npm run build
```

Open **`dist/ts-SMS.html`** directly in a browser or copy it to another computer. The [packager](scripts/build-app.mjs) embeds the code, styles, font, artwork and license notices. The same offline page is available at `dist/app/index.html`.

For development, open [index.html](index.html). Run `npm run build:preview` to refresh just the preview after editing [src/](src/). Run `npm run build` to refresh the preview and both standalone files.

The optional preview server, diagnostic scripts and test suite are local development tools.

Use the speaker button to mute or unmute. Sound starts after a user gesture. **Pixel**, **Smooth** and **CRT** apply to the picture immediately.

- The file stays on your computer. The browser only reads the file you choose. With the local tools installed, `npm run preview` serves the interface and its bundle on [localhost](http://127.0.0.1:4173/). It never serves your ROM directory. Set a different port with `PORT=4180 npm run preview` or stop it with Ctrl+C.
- The loader accepts standard raw and 512-byte-prefixed cartridges with a Sega header. A failed selection leaves the current session intact. The browser saves changed Sega cartridge RAM locally.
- Gamepad support depends on the browser.

### Standby artwork

Edit the 256 × 192 [PNG master](assets/standby.png) and export [standby.webp](assets/standby.webp) at the same dimensions. You can choose your own compression in an image editor. For a lossless export, `npm run build:art` uses ImageMagick 7 with WebP support. It checks the dimensions and pixels before replacing the WebP.

Reload `index.html` to see an edited WebP. The preview reads it directly and the standalone packager embeds its bytes unchanged. Normal builds leave both assets untouched.

### Save and resume

Choose **Slot 1**, **Slot 2** or **Slot 3**, then **Save**. A dot marks an occupied slot. Saving again replaces that slot. To resume after a reload, open the same cartridge, select the marked slot and press **Load**. A paused game stays paused. The slot is tied to the cartridge contents and machine profile, so renaming the file or removing a 512-byte prefix is fine.

In-game saves work separately. If the game writes cartridge RAM, ts-SMS saves changes about once a second and when you pause, reset, eject, switch games or leave the page. Restoring an older slot changes the RAM in play. It leaves the battery record alone until the game changes RAM again.

**Keep the same browser profile and file location or web address.** Moving the HTML file or switching between a download and the preview server can change which saves the browser can access. Private browsing, clearing site data or browser storage limits can remove or block saves. There is no cloud copy.

### Optional hardware profiles

These links use the local preview server. With a downloaded copy, append the same query to the file URL in the address bar, for example `ts-SMS.html?timing=pal`. You can combine options with `&`.

- [PAL timing](http://127.0.0.1:4173/?timing=pal) and [SMS2 video](http://127.0.0.1:4173/?vdp=sms2) use the same 256 × 192 screen. Taller modes are unsupported.
- [Codemasters](http://127.0.0.1:4173/?mapper=codemasters) selects its bank registers and accepts aligned headerless images. [Add 8 KiB of scratch RAM](http://127.0.0.1:4173/?mapper=codemasters&ram=8) only for boards that have it.
- [Firmware startup](http://127.0.0.1:4173/?bios) asks for your own 8 KiB BIOS `.bin` before a cartridge. It stays in memory for the page session.
- [Experimental FM](http://127.0.0.1:4173/?fm) enables the YM2413 and Japanese-style mixer. Export controller wiring stays in place.

### Run Beacon Point

Choose **Run video demo** on the idle console or open [Beacon Point](http://127.0.0.1:4173/?demo). The original cartridge draws a sunset and animates three gulls. It is a silent video demo and needs no external game file.

## Run the core

The default tests and CPU demo generate their cartridges in memory. `npm run typecheck` checks the full TypeScript app, then checks the core without DOM types. `npm run build:modules` compiles all TypeScript modules into `dist/`. Both builds use those modules.

```sh
npm ci
npm run typecheck
npm run build:modules
```

With the local tools installed, `npm run demo` prints each bus operation in the [ten-byte program](docs/TECHNICAL.md#first-cpu-test). The last two lines should read

```text
HALT after 38 T-states   SP=$DFF0   A=$5A
RAM $C100=$5A   mirror $E100=$5A
```

The program writes once. Both addresses refer to the same RAM byte. See the [core API](docs/TECHNICAL.md#running-the-core) to step through the program or inspect a cartridge. Images up to 48 KiB default to flat mapping. Larger images through 1 MiB use the Sega mapper. Node hosts can use the [state and battery APIs](docs/TECHNICAL.md#persistence-and-replay) to keep their own records.

### Optional checks with local tools

- Run `npm run test:z80` after [fetching the pinned reference data](docs/TECHNICAL.md#z80-reference-tests). The regular tests work without that download.
- Run `npm run test:vdp` with the [assembled SMS diagnostic](docs/VDP-TEST.md). All 55 checks on its three SMS result pages passed.
- Run `npm run test:suite` with [SMS Test Suite v0.38](docs/PLAYBACK.md#sms-test-suite) for video, input and PSG checks.
- Run `npm run test:browser` with [Playwright and Chromium](docs/VDP-TEST.md#browser-comparison) to compare native frame bytes against Node and test cartridge replacement, controls, audio and saves on the preview and offline download.
- Run `npm run smoke -- roms/*.sms` with your own cartridges. The local check compares two 300-frame runs per image, including CPU, mapper and VDP state, bus traffic, frame bytes, PCM audio and visible work RAM. `firstPicture` gives the first enabled frame containing multiple colors. A game can reach this point without reaching its title screen.
- Run `npm run compat -- roms/*.sms` for a local JSON report of 120-frame save and replay comparisons. See [reproduction commands](docs/SAVES.md#local-compatibility-report) for clean JSON output and the optional Gearsystem checks.

## Controls

| Console control | Keyboard | Standard gamepad |
| --- | --- | --- |
| Directional pad | Arrow keys | D-pad or left stick |
| 1 / Start | Z | Bottom face button |
| 2 | X | Right face button |
| Console Pause | Enter | Start |
| Console Reset | Hold the on-screen switch | Select / Back |

The on-screen buttons support mouse and multi-touch. Keyboard, touch and the first gamepad share player 1. A second gamepad controls player 2. When a button has keyboard focus, Enter activates that button. The volume slider and slot selector keep their own keyboard controls.

- **Handheld Pause and Reset** send console inputs to the cartridge. The program decides how to respond. Hold Reset long enough for the program to poll it.
- **Panel Pause / Resume** freezes or continues emulation. Switching to a hidden tab pauses playback. **Panel Reset** power cycles the machine with the same cartridge and preserves its RAM.
- **Eject** stops video and sound and returns to standby. The browser remembers the theme, display filter and volume when local storage is available.

### Gamepad setup

Press a button on each controller, then open **Gamepad → Set up**. Setup pauses a running game. Select **Player 1** or **Player 2** and choose a controller. **Automatic** assigns the first available pad to each open port. A pinned port waits for its controller to reconnect.

The monitor shows the button or axis the browser reports. Choose a slot and press a control to remap it. An occupied input trades places with the old assignment. **Test buttons** walks through the controls one at a time. Release each one before the next, use **Back** to retry or **Skip** for a missing shoulder, then **Apply** to accept the draft. You can assign a shoulder manually to any console button.

**Done** returns to the game. The browser remembers assignments by controller profile when storage is available. **Restore defaults** resets the current profile.

The first pad can operate the console’s Pause and Reset switches. Player 2 has directions and buttons 1 and 2 only.

## Inside ts-SMS

![The Z80 uses memory and I/O ports to reach cartridge banks, Mode 4 video, controllers and sound. The browser keeps three slots per profile.](assets/sms-architecture.svg)

The Z80 reaches the video and sound chips through I/O ports. The console’s Pause button requests a non-maskable interrupt. The [technical design](docs/TECHNICAL.md) shows how the machine schedules those events.

## Project layout

| Path | Contents |
| --- | --- |
| [index.html](index.html) | Console, file picker, settings and keyboard guide |
| [scripts/build-app.mjs](scripts/build-app.mjs) | Package the preview bundle as a portable HTML file |
| [styles.css](styles.css) | Responsive shell, light and dark themes, display filters |
| [assets/](assets/) | Original 256 × 192 standby art and local pixel font |
| [src/](src/) | Cartridge parser, mappers, bus, Z80, VDP, PSG, FM, save formats, replay and demo |
| [src/main.ts](src/main.ts) | Web app entry point, file selection, settings and UI events |
| [src/browser.ts](src/browser.ts) | Browser host for frame pacing, video, input, audio and saves |
| `tests/` (local) | Generated cartridges, CPU, mapper and video checks, optional reference runners |
| [docs/PLAN.md](docs/PLAN.md) | Development milestones and how to verify each one |
| [docs/TECHNICAL.md](docs/TECHNICAL.md) | Implemented behavior, hardware targets and reference material |

## Check a change

Run `npm run typecheck` and `npm run build`. With the local test suite installed, also run `npm test`. For a browser check, use 1280 × 720 and 390 × 844. Verify the 512 × 384 desktop screen, stacked mobile controls, both themes and all display modes. Start Beacon Point, try an invalid replacement and confirm the demo continues. Test a cartridge with sound before checking pause, mute, reset and eject. Save two different frames in separate slots and reload each after reopening the cartridge.

## Local files and credits

Keep local cartridges in `roms/` and any local firmware in `bios/`. Keep these directories, save data and generated output out of version control. Keep tests reproducible with generated fixtures or separately obtained public test programs.

Press Start 2P is distributed with its [SIL Open Font License](assets/press-start-2p-LICENSE.txt).

The optional FM implementation uses instrument data and synthesis adapted from [emu2413](https://github.com/digital-sound-antiques/emu2413/tree/cfcf0386c8bc1eba283cd032c5e27e75ee10d94d) by Mitsutaka Okazaki under the [MIT license](assets/emu2413-LICENSE.txt). The browser bundle includes the notice.
