// Beacon Point. Generate a self-contained 32 KiB cartridge with original
// Mode 4 tile data. Only the Z80 program below can access the display.
const palette = [
    0x10, 0x25, 0x26, 0x27, 0x17, 0x1b, 0x2b, 0x2f,
    0x3f, 0x24, 0x28, 0x29, 0x3e, 0x11, 0x12, 0x00
];

function landscape() {
    const image = new Uint8Array(256 * 192);
    function span(y: number, start: number, end: number, color: number) {
        if (y < 0 || y >= 192) return;
        const x = Math.max(0, Math.ceil(start)), right = Math.min(256, Math.floor(end) + 1);
        if (right > x) image.fill(color, y * 256 + x, y * 256 + right);
    }
    function box(x: number, y: number, w: number, h: number, c: number) {
        for (let i = 0; i < h; i++) span(y + i, x, x + w - 1, c);
    }
    let seed = 123;
    const random = (max: number) => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return Math.floor(seed / 0x100000000 * max);
    };

    // Sky, sun and long bands of backlit cloud.
    for (const [y, color] of [[0,1],[24,2],[48,3],[64,4],[80,5],[96,6]]) {
        box(0, y, 256, 112 - y, color);
    }
    for (let y = -27; y <= 27; y++) {
        const radius = Math.sqrt(27 * 27 - y * y);
        span(78 + y, 84 - radius, 84 + radius, y < 5 ? 7 : 6);
    }
    for (const [x,y,w] of [[4,36,58],[126,25,47],[213,50,50],[21,78,51],[104,66,40]]) {
        for (let i = 0; i < 6; i++) {
            const left = x + random(w - 13);
            const h = 2 + random(6);
            box(left, y - h, 10 + random(12), h, 6);
        }
        box(x, y - 2, w, 2, 6);
        box(x - 5, y, w + 15, 1, 5);
        box(x + 6, y + 3, w - 12, 1, 6);
    }
    for (let i = 0; i < 26; i++) box(random(256), random(22), 1, 1, 6);
    for (let y = 85; y < 104; y += 4) box(54 + random(9), y, 45 + random(16), 1, 5);

    // Folded mountain ridges behind the water.
    function ridge(points: number[][], base: number, shade: number, light: number) {
        for (let i = 1; i < points.length; i++) {
            const [x0,y0] = points[i-1], [x1,y1] = points[i];
            for (let x = x0; x < x1; x++) {
                const top = Math.round(y0 + (x-x0) * (y1-y0) / (x1-x0)) + random(2);
                box(x, top, 1, base - top, shade);
                if (y0 > y1) box(x, top, 1, Math.min(base-top, 1 + random(4)), light);
            }
        }
    }
    ridge([[0,83],[19,94],[29,90],[50,99],[76,110],[115,104],[143,84],[167,96],
        [198,75],[221,92],[244,70],[256,80]], 112, 2, 3);
    ridge([[0,91],[14,93],[35,102],[49,103],[63,112],[93,112],[119,106],
        [131,102],[143,103],[160,94],[180,96],[201,86],[222,100],[256,81]], 112, 1, 2);

    // Repeating ripples keep the picture within the physical pattern table.
    for (let y = 112; y < 192; y++) {
        span(y, 0, 255, y < 128 ? 11 : y < 144 ? 10 : 9);
        for (let x = 0; x < 256; x += 32) {
            const start = x + ((y * 31 + (y >> 1) * 7) % 27);
            span(y, start, start + 3 + (y % 9), y < 144 ? 12 : 10);
        }
        if (y % 3 !== 2 && y < 168) {
            const center = 84 + random(18) - 9, w = 3 + random(12) + (170-y)/6;
            span(y, center-w, center+w, y % 4 ? 7 : 5);
            span(y, center-3, center+4, 8);
        }
    }

    ridge([[0,108],[13,111],[27,118],[44,122],[49,124]], 124, 0, 1);
    ridge([[119,150],[133,143],[141,131],[161,120],[168,107],[188,101],[229,97],[256,80]], 151, 0, 1);
    ridge([[131,150],[148,139],[163,136],[170,121],[198,111],[211,123],[236,111],[256,90]], 152, 13, 14);

    function pine(x: number, y: number, h: number, c: number) {
        box(x, y-h, 1, h, c);
        for (let i = 2; i < h; i++) {
            const w = Math.floor(i * (4 + i % 5) / 34);
            span(y-h+i, x-w, x+w, c);
        }
    }
    for (let x = 215; x < 258; x += 4) pine(x, 105 - ((x-215)>>1), 10 + random(24), 0);
    for (let x = 0; x < 32; x += 4) pine(x, 111 + (x>>2), 4 + random(12), 0);

    // Keeper's cottage and striped tower.
    box(195, 91, 25, 13, 6);
    box(212, 91, 8, 13, 2);
    for (let i = 0; i < 8; i++) span(85+i, 201-i, 216+i, i < 6 ? 14 : 13);
    for (const x of [201, 207, 214]) box(x, 95, 3, 4, 7);
    box(210, 81, 3, 6, 13);
    for (let y = 46; y < 108; y++) {
        const w = 7 + ((y-46)>>3);
        const stripe = ((y - 46) % 28) < 13;
        span(y, 186-w, 186+w, 0);
        span(y, 187-w, 185+w, stripe ? 14 : 1);
        span(y, 187-w, 189, stripe ? 4 : 6);
        span(y, 187-w, 190-w, stripe ? 5 : 7);
    }
    for (const y of [61, 87]) {
        box(185, y, 3, 6, 0);
        box(185, y, 1, 4, 7);
    }
    box(181, 98, 6, 10, 13);
    box(175, 43, 23, 4, 0);
    box(178, 31, 17, 12, 0);
    box(180, 32, 13, 9, 5);
    box(182, 32, 8, 9, 7);
    box(184, 33, 4, 6, 8);
    for (const x of [175,178,181,191,194,197]) box(x, 39, 1, 5, 0);
    box(175, 39, 23, 1, 0);
    for (let i = 0; i < 8; i++) {
        span(23+i, 185-i, 187+i, 13);
        span(23+i, 185-i, 185, 4);
    }
    box(175, 30, 23, 2, 0);
    box(186, 17, 1, 7, 0);
    box(186, 16, 2, 2, 7);
    ridge([[104,191],[136,174],[153,159],[166,160],[187,143],[210,134],[256,128]], 192, 0, 9);
    for (let x = 203; x < 256; x += 6) pine(x, 151, 23 + random(34), 0);
    ridge([[0,137],[24,153],[47,158],[61,170],[89,181],[97,192]], 192, 0, 9);
    for (let x = 0; x < 35; x += 7) pine(x, 165, 13 + random(29), 0);
    for (let x = 0; x < 256; x += 6) pine(x, 192, 1 + random(7) + Math.max(0, (Math.abs(x - 117) - 62) >> 1), 15);
    return image;
}

// Pack and deduplicate 8x8 tiles. Reserve two wing positions for the gulls.
export function beaconRom(): Uint8Array {
    const scene = landscape();
    const patterns = new Array<number>(64).fill(0);
    for (const [i, bits] of [0x81, 0x66, 0x18].entries()) patterns[i * 4] = bits;
    for (const [i, bits] of [0x18, 0x66, 0x81].entries()) patterns[36 + i * 4] = bits;
    const names: number[] = [];
    const indices = new Map<string, number>();
    for (let y = 0; y < 192; y += 8) {
        for (let x = 0; x < 256; x += 8) {
            const tile = new Uint8Array(32);
            for (let j = 0; j < 8; j++) {
                for (let i = 0; i < 8; i++) {
                    const pixel = scene[(y+j) * 256 + x+i];
                    for (let p = 0; p < 4; p++) tile[j*4+p] |= ((pixel >> p) & 1) << (7-i);
                }
            }
            const key = tile.join(",");
            let index = indices.get(key);
            if (index === undefined) {
                index = patterns.length / 32;
                indices.set(key, index);
                patterns.push(...tile);
            }
            names.push(index & 255, index >> 8);
        }
    }
    if (patterns.length > 0x3800) throw new Error("Scene exceeds the Mode 4 pattern table, tiles used = " + patterns.length / 32);

    const rom = new Uint8Array(32768);
    const code = [0xf3, 0x31, 0xf0, 0xdf]; // DI, LD SP,$DFF0
    const out = (value: number, port = 0xbf) => code.push(0x3e, value, 0xd3, port);
    const address = (word: number) => { out(word & 255); out(word >> 8); };
    let source = 0x400;
    function upload(destination: number, data: number[]) {
        address(destination);
        rom.set(data, source);
        code.push(0x21, source & 255, source >> 8, 0x0e, 0xbe); // HL=source, C=data port
        for (let left = data.length; left > 0; left -= 256) {
            code.push(0x06, Math.min(256, left) & 255, 0xed, 0xb3); // LD B,n / OTIR
        }
        source += data.length;
    }
    [4, 0, 15, 255, 7, 0x7f, 3, 0, 0, 0, 255].forEach((b,i) => address(0x8000 | (i<<8) | b));
    upload(0xc000, [...palette, 0, 0x10]);
    upload(0x4000, patterns);
    upload(0x7800, names);
    upload(0x7f00, [34, 43, 38, 0xd0]);
    upload(0x7f80, [16, 0, 29, 0, 41, 0]);

    // Wait for a fresh vertical blank before enabling the display, then
    // advance three sprites. D is the animation counter and E is the flock's X.
    code.push(0xdb, 0xbf, 0x11, 16, 0);
    const loop = code.length;
    code.push(0xdb, 0xbf, 0xe6, 128, 0x28, 0xfa);
    address(0x8140);
    code.push(0x14, 0x7a, 0xe6, 3, 0x20, 1, 0x1c); // INC E every fourth blank
    address(0x7f80);
    for (const offset of [0, 13, 25]) {
        code.push(0x7b, 0xc6, offset, 0xd3, 0xbe);
        code.push(0x7a, 0xc6, offset, 0x0f, 0x0f, 0x0f, 0xe6, 1, 0xd3, 0xbe);
    }
    code.push(0xc3, loop & 255, loop >> 8);
    if (code.length > 0x400) throw new Error("Program overlaps tile data");
    rom.set(code);
    rom.set([84,77,82,32,83,69,71,65], 0x7ff0); // TMR SEGA
    const sum = rom.subarray(0, 0x7ff0).reduce((total, b) => total + b, 0);
    rom.set([sum & 255, (sum >> 8) & 255], 0x7ffa);
    rom[0x7fff] = 0x4c;
    return rom;
}
