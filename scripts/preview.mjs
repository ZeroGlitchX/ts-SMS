// Serve only the UI and compiled modules. Local cartridges, caches, and Git
// metadata remain outside the preview's public paths.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { extname } from "node:path";

const types = {
    ".html": "text/html", ".css": "text/css", ".js": "text/javascript",
    ".txt": "text/plain", ".png": "image/png", ".woff2": "font/woff2"
};
const files = new Set(["/index.html", "/dist/app.js", "/styles.css", "/assets/standby.png",
    "/assets/press-start-2p.woff2", "/assets/emu2413-LICENSE.txt"]);

export const server = createServer(async (request, response) => {
    const path = request.url.split("?")[0] || "/";
    const file = path === "/" ? "/index.html" : path;
    if (files.has(file)) {
        try {
            const data = await readFile(new URL(".." + file, import.meta.url));
            response.writeHead(200, { "Content-Type": types[extname(file)], "Cache-Control": "no-store" });
            response.end(data);
            return;
        } catch { /* Missing build output. */ }
    }
    response.writeHead(404).end();
});
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    server.listen(Number(process.env.PORT ?? 4173), "127.0.0.1", () => {
        console.log(`Beacon Point at http://127.0.0.1:${server.address().port}/?demo`);
    });
}
