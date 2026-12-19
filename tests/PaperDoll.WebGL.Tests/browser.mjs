import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const server = serve('artifacts/webgl');
server.listen(0, '127.0.0.1');
const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || 'chrome', headless: true});
const url = 'http://127.0.0.1:' + server.address().port;
const checks = 'artifacts/checks/';
const errors = [];

try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.route('**/test.html', route => route.fulfill({contentType: 'text/html',
        body: '<link rel="icon" href="data:,"><canvas width="512" height="512"></canvas>'}));
    await page.goto(url + '/test.html');
    console.log('Chrome', browser.version());

    const input = await readFile(checks + 'pixels.inx');
    const spring = await readFile(checks + 'spring.inp');
    const reversed = await readFile(checks + 'reversed.inp');
    const point = await readFile(checks + 'point.inp');
    const result = await page.evaluate(async ([bytes, spring, reversed, point]) => {
        const { open } = await import('./browser/PaperDoll.Demo.WebGL.mjs');
        const { createWebGL } = await import('./webgl.mjs');
        const canvas = document.querySelector('canvas');
        const gpu = createWebGL(canvas);
        const gl = canvas.getContext('webgl2');
        // Observe real WebGL objects to catch missing deletion on reload or shutdown.
        const live = [];
        for (const kind of ['Buffer', 'Texture', 'VertexArray', 'Shader', 'Program', 'Framebuffer', 'Renderbuffer']) {
            const create = gl['create' + kind].bind(gl);
            gl['create' + kind] = (...args) => {
                const object = create(...args);
                live.push(() => gl['is' + kind](object));
                return object;
            };
        }
        const app = await open({ modules: { 'paperdoll.gl': gpu.imports, viewer: {
            parameter() {}, animation() {}, issue() {}
        } } });
        function frame(dt = 0, pan = 0) {
            app.frame(dt, canvas.width, canvas.height, 1, pan, 0);
            gpu.check();
            const data = new Uint8Array(512 * 512 * 4);
            gl.readPixels(0, 0, 512, 512, gl.RGBA, gl.UNSIGNED_BYTE, data);
            gpu.check();
            return data;
        }
        function capture() {
            const data = frame();
            let binary = '';
            for (let y = 511; y >= 0; y--)
                binary += String.fromCharCode(...data.subarray(y * 2048, (y + 1) * 2048));
            return { raw: btoa(binary), png: canvas.toDataURL().split(',')[1] };
        }

        function load(bytes) {
            if (app.load(new Uint8Array(bytes)) === null) throw Error('Fixture load failed');
        }
        load(bytes);
        const pixels = capture();
        // Exercise Composite and backdrop storage changes without reloading the model.
        canvas.width = 719;
        app.frame(0, 719, 512, 1, 0, 0);
        gpu.check();
        canvas.width = 512;
        if (capture().raw !== pixels.raw) throw Error('Changed pixels after resizing framebuffers');
        // A dodge must still exclude pixels when it precedes the inclusion in the list.
        load(reversed);
        if (capture().raw !== pixels.raw) throw Error('Mask result depended on source order');

        load(point);
        const pointImage = capture();
        const boundary = frame().subarray((256 * 512 + 255) * 4, (256 * 512 + 257) * 4);
        if (boundary.join() !== '255,0,0,255,0,0,255,255') throw Error('preservePixels boundary ' + boundary);

        load(spring);
        frame();
        const swinging = frame(.016, 55);
        load(spring);
        app.physics(false);
        frame();
        const stationary = frame(.016, 55);
        if (!swinging.some((v, i) => v !== stationary[i])) throw Error('Spring did not respond to pan');
        load(await (await fetch('mochi.inp')).arrayBuffer());
        const mochi = capture();
        const rest = frame();
        const changed = () => frame().some((value, i) => value !== rest[i]);
        app.parameter(0, 1, 0);
        if (!changed()) throw Error('Sway made no pixel changes');
        const deformed = capture().png;
        app.reset();
        if (changed()) throw Error('Reset did not reproduce the neutral mesh');

        app.play('Float', true);
        const render = dt => {
            const seconds = app.frame(dt, 512, 512, 1, 0, 0);
            gpu.check();
            return seconds;
        };
        const position = render(.8);
        if (Math.abs(position - .8) > .001 || !changed()) throw Error('Animation did not advance');
        app.pause();
        if (render(.1) !== position) throw Error('Paused animation advanced');
        app.play('Float', true);
        if (Math.abs(render(2.6) - .2) > .001) throw Error('Loop did not wrap');
        app.loop(false);
        if (render(3.2) !== -1) throw Error('Non-looping animation did not finish');

        app.play('Float', true);
        const tick = () => new Promise(requestAnimationFrame);
        for (let n = 0; n < 30; n++) { await tick(); render(1 / 60); }
        const initialGC = app.collections(), initialBytes = gpu.stats.bytes;
        const intervals = [];
        let last = await tick();
        for (let n = 0; n < 180; n++) {
            const now = await tick();
            intervals.push(now - last);
            render((now - last) / 1000);
            last = now;
        }
        const mean = intervals.reduce((a, b) => a + b) / intervals.length;
        const metrics = { frames: intervals.length, fps: 1000 / mean, meanMs: mean,
            p95Ms: intervals.sort((a,b) => a-b)[170], initialGC, finalGC: app.collections(),
            initialBytes, ...gpu.stats };
        app.dispose();
        gpu.check();
        await app.close();
        return { pixels, mochi, point: pointImage, deformed, metrics, live: live.filter(check => check()).length };
    }, [[...input], [...spring], [...reversed], [...point]]);
    assert.equal(result.live, 0, 'WebGL objects still live after dispose');
    assert.equal(result.metrics.draws, 7);
    assert.equal(result.metrics.imports, 8);
    console.log(result.metrics);
    await writeFile(checks + 'metrics.json', JSON.stringify(result.metrics, null, 2));
    await writeFile(checks + 'sway.png', Buffer.from(result.deformed, 'base64'));
    for (const name of ['pixels', 'mochi', 'point']) {
        const actual = Buffer.from(result[name].raw, 'base64');
        await writeFile(checks + name + '-webgl.png', Buffer.from(result[name].png, 'base64'));
        const reference = process.argv.includes('--fna') ? await readFile(checks + name + '.rgba') : null;
        const at = (data, x, y) => [...data.subarray((y * 512 + x) * 4, (y * 512 + x) * 4 + 4)];
        if (name === 'pixels') {
            // FNA reference center pixels in BlendMode order. Last cell is tint + screen tint + opacity.
            const expected = [
                [124,86,76,208], [64,66,73,208], [125,105,127,208], [75,80,109,208], [66,85,76,208],
                [124,86,124,208], [134,109,133,208], [125,105,127,208], [136,119,135,208], [56,52,65,208],
                [117,80,81,208], [80,82,113,208], [112,54,114,208], [115,91,119,208], [0,25,109,208],
                [113,73,68,127], [12,33,59,80], [82,66,69,160], [12,32,59,80], [54,76,96,184]
            ];
            function pixel(x, y, target) {
                const value = at(actual, x, y);
                assert.ok(value.every((v, i) => Math.abs(v - target[i]) <= 2),
                    `(${x},${y}) expected ${target}, got ${value}`);
            }
            expected.forEach((color, i) => pixel(96 + 80 * (i % 5), 96 + 80 * Math.floor(i / 5), color));
            pixel(5, 5, [0,0,0,0]);
            pixel(75, 415, [24,65,118,160]);  // outside textured Mask
            pixel(160, 415, [139,33,59,207]); // inside half-opacity Composite
            pixel(255, 415, [24,65,118,160]); // shape DodgeMask
            pixel(350, 415, [139,33,59,207]);
        }
        if (!reference) continue;
        assert.equal(reference.length, actual.length);
        let sum = 0;
        for (let i = 0; i < actual.length; i++) sum += Math.abs(reference[i] - actual[i]);
        console.log(name, 'mean absolute RGBA error vs FNA', sum / actual.length);
        assert.ok(sum / actual.length < 2, 'FNA image mismatch');
    }
    await page.goto(url);
    page.setDefaultTimeout(10000);
    await page.waitForFunction(() => document.querySelector('#metrics').textContent.includes('7 draws'));
    await page.screenshot({ path: checks + 'viewer.png' });
    await page.click('#play');
    assert.equal(await page.innerText('#play'), 'Play');
    const elapsed = await page.innerText('#elapsed');
    await page.waitForTimeout(150);
    assert.equal(await page.innerText('#elapsed'), elapsed);
    await page.selectOption('#animation', 'Peek');
    await page.click('#play');
    await page.waitForFunction(() => document.querySelector('progress').value > .05);
    await page.getByRole('slider', {name:'Sway'}).press('End');
    assert.equal(await page.innerText('#play'), 'Play');
    await page.click('#reset');
    assert.equal(await page.getByRole('slider', {name:'Sway'}).inputValue(), '0');
    await page.click('#physics');
    assert.equal(await page.isChecked('#physics'), false);
    await page.click('#in');
    assert.equal(await page.innerText('#scale'), '120%');
    await page.click('#fit');
    await page.setInputFiles('#file', {name: 'bad.inp', mimeType:'application/octet-stream', buffer: Buffer.from('oops')});
    await page.waitForSelector('#notice:visible');
    assert.match(await page.innerText('#notice'), /INP/);
    await page.setInputFiles('#file', checks + 'pixels.inx');
    await page.waitForFunction(() => document.querySelector('#name').textContent === 'Test');
    await page.setViewportSize({width: 390, height: 820});
    await page.waitForFunction(() => document.querySelector('#metrics').textContent.includes('26 draws'));
    await page.click('#sample');
    await page.waitForFunction(() => document.querySelector('#name').textContent === 'Mochi');
    await page.waitForFunction(() => document.querySelector('#metrics').textContent.includes('7 draws'));
    await page.evaluate(() => window.scrollTo(0,0));
    await page.screenshot({ path: checks + 'mobile.png', fullPage: true });
    await page.evaluate(() => {
        const extension = document.querySelector('canvas').getContext('webgl2').getExtension('WEBGL_lose_context');
        extension.loseContext();
        setTimeout(() => extension.restoreContext(), 200);
    });
    await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('WebGL restored'));
    await page.click('#sample');
    await page.waitForFunction(() => document.querySelector('progress').value > .1 && document.querySelector('#notice').hidden);
    await page.setInputFiles('#file', checks + 'spring.inp');
    const x = page.getByRole('slider', {name:'Swing X'});
    const y = page.getByRole('slider', {name:'Swing Y'});
    await x.press('End');
    await y.press('Home');
    await page.click('#reset');
    assert.equal(await x.inputValue(), '0');
    assert.equal(await y.inputValue(), '0');
    assert.deepEqual(errors, []);
    console.log('Browser checks passed');
} finally {
    await browser.close();
    server.close();
}
