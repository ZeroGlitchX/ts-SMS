# SMS1 video checks

[README](../README.md) · [Timing model](TECHNICAL.md#sms1-timing-and-rendering) · [Implementation plan](PLAN.md)

## Diagnostic cartridge

All 55 automated checks on the three SMS result pages passed with the NTSC 192-line profile. The [runner](../tests/sms-vdp.mjs) uses an unmodified build of [FluBBa’s SMS VDP Test](https://github.com/FluBBaOfWard/SmsVdpTest/tree/490c00b38c83012dee5a7a582097f080c210a3e7). It presses button 1 in the menu and at page boundaries, then checks the results the cartridge wrote to work RAM. Test 21 returns 2 for NTSC. The other successful cases return zero. The runner requires a write for each result, so untouched RAM cannot count as a pass.

The IDs below follow the cartridge source. Its SMS pages omit 20 and 37–40. The separate Mega Drive mode, register dumps and visual timing screens are outside this count. These results apply to this diagnostic and have no physical-console baseline.

| Port checks | Counter and interrupt checks | Sprite checks |
| --- | --- | --- |
| 01 Pass · VRAM round trip | 21 Pass · NTSC sequence | 41 Pass · Separate sprites |
| 02 Pass · Read after code 1 | 22 Pass · Stable H latch | 42 Pass · Display off suppresses collision |
| 03 Pass · Read after code 2 | 23 Pass · TH rising edge | 43 Pass · Ninth sprite excluded from collision |
| 04 Pass · Read after code 3 | 24 Pass · H sequence | 44 Pass · Transparent overlap |
| 05 Pass · Write after prefetch | 25 Pass · V transition timing | 45 Pass · Right border clipping |
| 06 Pass · Write after register command | 26 Pass · Register aliases | 46 Pass · Vertical border collision |
| 07 Pass · Palette write | 27 Pass · Data aliases | 47 Pass · Opaque overlap |
| 08 Pass · Interleaved reads and writes | 28 Pass · Control aliases | 48 Pass · Collision persists in blanking |
| 09 Pass · VRAM updates buffer | 29 Pass · V aliases | 49 Pass · Collision under priority tiles |
| 10 Pass · CRAM updates buffer | 30 Pass · H aliases | 50 Pass · Collision scanline |
| 11 Pass · First byte affects read address | 31 Pass · Frame IRQ line | 51 Pass · Collision on successive lines |
| 12 Pass · First byte affects write address | 32 Pass · Frame IRQ phase | 52 Pass · Collision phase |
| 13 Pass · Partial command preserves mode | 33 Pass · Line IRQ positions | 53 Pass · Below sprite limit |
| 14 Pass · Address rollover | 34 Pass · Line IRQ phase | 54 Pass · Overflow with display off |
| 15 Pass · Shared RAM pointer | 35 Pass · Frame flag phase | 55 Pass · No overflow outside picture |
| 16 Pass · Status resets latch | 36 Pass · Frame flag persists | 56 Pass · Ninth sprite overflow |
| 17 Pass · Data read resets latch | | 57 Pass · Overflow persists in blanking |
| 18 Pass · Data write resets latch | | 58 Pass · Overflow scanline |
| 19 Pass · Unused registers | | 59 Pass · Overflow on successive lines |
| | | 60 Pass · Overflow phase |

### Reproduce the diagnostic

Use [WLA-DX v10.6](https://github.com/vhelin/wla-dx/tree/v10.6) with `wla-z80` and `wlalink` on PATH. From the project root, run

```sh
git init .cache/SmsVdpTest
git -C .cache/SmsVdpTest fetch --depth=1 https://github.com/FluBBaOfWard/SmsVdpTest.git 490c00b38c83012dee5a7a582097f080c210a3e7
git -C .cache/SmsVdpTest checkout --detach FETCH_HEAD
(
    cd .cache/SmsVdpTest
    wla-z80 -o vdp.o testmain.asm
    printf '[objects]\nvdp.o\n' > linkfile
    wlalink -d -r -S linkfile vdp.sms
)
npm run test:vdp
```

Alternatively set `SMS_VDP_TEST` to the path of that build. The runner verifies a SHA-256 digest of the ROM up to the dated SDSC and Sega headers. Different assembler layouts can change code addresses, so a mismatched image stops the check. The default tests require no external cartridges.

## Browser comparison

[Beacon Point](../src/beacon.ts) runs from power-on with no controller input. The [browser check](../tests/browser.mjs) uses a controlled clock to compare the canvas with Node, then checks pause, resume, reset, display filters, mobile width and eject. Both environments produced these SHA-256 hashes for the 196,608 unscaled RGBA bytes.

| Frame | SHA-256 |
| --- | --- |
| 7, first displayed frame | `d3756d6acbd7289db2a1846cefadf3d37b43860b436cfb47a6d42995ae8860ef` |
| 16, sprites advanced | `737859206ddfd4359202da355609b12ef021bd162f31fa7768f1f8a153b45bac` |

The check used Node 22, Playwright 1.65.0 and local Chrome. To keep optional tools separate from the project dependencies, use an existing Chrome executable and adjust its path as needed.

```sh
npm install --prefix .cache/browser --no-save --no-package-lock playwright@1.65.0
NODE_PATH="$PWD/.cache/browser/node_modules" CHROME=/usr/bin/google-chrome npm run test:browser
```

The browser check starts its own temporary loopback server. It then copies only the portable HTML into an empty folder and repeats the input, audio and save tests offline. It checks that the embedded image decodes, the font loads and opening the page makes no other requests. The default test suite checks the embedded assets and license notices, both frame hashes and a power cycle entirely in Node.

## Milestone 5 profile checks

The same 55 cases passed independently in all four 192-line configurations. Use `npm run test:vdp` for NTSC SMS1, then repeat with `-- --pal`, `-- --sms2` and `-- --pal --sms2`. Test 21 must report 1 on PAL and 2 on NTSC. The local [VDP tests](../tests/vdp.test.mjs) distinguish SMS1 and SMS2 address masks and sprite zoom independently of these diagnostic pages.
