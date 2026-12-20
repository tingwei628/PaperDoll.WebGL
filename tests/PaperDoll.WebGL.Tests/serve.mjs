import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

export function serve(root) {
    const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
        '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm' };
    const server = createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://localhost');
            const file = resolve(root, '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)));
            if (!file.startsWith(resolve(root) + sep)) throw Error();
            const body = await readFile(file);
            res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
            res.end(body);
        } catch {
            res.writeHead(404).end();
        }
    });
    return server;
}

if (process.argv.includes('--serve')) {
    const port = Number(process.env.PAPERDOLL_PORT || 5080);
    serve('artifacts/webgl').listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port + '/'));
}
