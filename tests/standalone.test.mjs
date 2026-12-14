import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => readFileSync(new URL("../" + path, import.meta.url));

test("the portable page embeds the app, styles, artwork, font and notices", () => {
    const html = read("dist/app/index.html").toString();
    assert.match(html, /<script type="module">/);
    assert.match(html, /<style>/);
    assert.doesNotMatch(html, /(?:src|href)="(?!data:|#)|@import\s|url\((?!["']?(?:data:|#|%23))/i);
    for (const file of ["standby.png", "press-start-2p.woff2"]) {
        assert.ok(html.includes(read("assets/" + file).toString("base64")), file);
    }
    for (const file of ["press-start-2p-LICENSE.txt", "emu2413-LICENSE.txt"]) {
        assert.ok(html.includes(read("assets/" + file).toString().trim()), file);
    }
});
