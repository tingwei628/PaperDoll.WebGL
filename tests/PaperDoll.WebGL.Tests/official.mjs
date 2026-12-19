import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { serve } from './serve.mjs';

const server = serve('artifacts/webgl').listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || 'chrome', headless: true});
const errors = [];
const results = [];
const output = 'artifacts/official/';

// Executed in Chrome. The FNA run provides the exact inputs, including the close-up framing.
async function exercise({ model, width, height, parameters, commands, motion, warmup, dt }) {
    const { open } = await import('./browser/PaperDoll.Demo.WebGL.mjs');
    const { createWebGL } = await import('./webgl.mjs');
    const canvas = document.querySelector('canvas');
    canvas.width = width;
    canvas.height = height;
    const gpu = createWebGL(canvas);
    const gl = canvas.getContext('webgl2');
    const debug = gl.getExtension('WEBGL_debug_renderer_info');
    const device = gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    const ids = new Map(), clips = [], issues = [];
    let masks = 0, layers = 0;
    const { mask, layer } = gpu.imports;
    gpu.imports.mask = (...args) => { masks++; mask(...args); };
    gpu.imports.layer = begin => { if (begin) layers++; layer(begin); };
    const app = await open({ modules: { 'paperdoll.gl': gpu.imports, viewer: {
        parameter(id, name) { ids.set(name, id); },
        animation(name) { clips.push(name); },
        issue(message) { issues.push(message); }
    } } });
    async function load(path, probe) {
        const bytes = new Uint8Array(await (await fetch(path)).arrayBuffer());
        const start = performance.now();
        ids.clear();
        clips.length = 0;
        if (app.load(bytes) === null || ids.size !== parameters ||
            clips.length !== Number(probe) || (probe && clips[0] !== 'Probe'))
            throw Error('Unexpected model or missing clip ' + path + ' ' + issues);
        return performance.now() - start;
    }
    const loadMs = await load(model + '.inx', false);
    const captures = {};
    function capture(label) {
        const raw = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
        gpu.check();
        let binary = '';
        for (let y = height - 1; y >= 0; y--)
            binary += String.fromCharCode(...raw.subarray(y * width * 4, (y + 1) * width * 4));
        captures[label] = { raw: btoa(binary), png: canvas.toDataURL().split(',')[1],
            masks, layers, draws: gpu.stats.draws, copiedPixels: gpu.stats.copiedPixels };
    }

    const stats = times => {
        times.sort((a, b) => a - b);
        return { mean: times.reduce((a, b) => a + b, 0) / times.length, p95: times[Math.ceil(times.length * .95) - 1] };
    };
    async function benchmark() {
        const pixel = new Uint8Array(4);
        const sync = [], intervals = [];
        for (let i = 0; i < motion.length; ++i) {
            const start = performance.now();
            app.frame(dt, width, height, 1, motion[i], 0);
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
            if (i >= warmup) sync.push(performance.now() - start);
        }
        gpu.check();
        const before = gpu.stats.bytes, gc = app.collections();
        const tick = () => new Promise(requestAnimationFrame);
        let last = await tick();
        for (let i = 0; i < motion.length; ++i) {
            app.frame(dt, width, height, 1, motion[i], 0);
            const now = await tick();
            if (i >= warmup) intervals.push(now - last);
            last = now;
        }
        gpu.check();
        return { sync: stats(sync), raf: stats(intervals), ...gpu.stats,
            growth: gpu.stats.bytes - before, collections: app.collections() - gc };
    }
    let perf;
    for (const step of commands) {
        if ('physics' in step) {
            app.physics(step.physics);
            app.reset();
        } else if (step.parameter) {
            if (!ids.has(step.parameter)) throw Error('Missing ' + step.parameter);
            app.parameter(ids.get(step.parameter), step.x, step.y);
        } else if (step.action === 'probe') {
            perf = await benchmark();
            await load(model + '-probe.inx', true);
            app.physics(false);
            app.play('Probe', true);
        } else if (step.action === 'pause') app.pause();
        else if (step.action === 'resume') app.play('Probe', true);
        else {
            masks = layers = 0;
            const clock = app.frame(step.dt, width, height, step.zoom, step.panX, step.panY);
            gpu.check();
            if (!(Math.abs(clock - step.seconds) <= .0001)) throw Error('Clock diverged at ' + step.label);
            if (step.label) capture(step.label);
        }
    }
    app.dispose();
    gpu.check();
    if (gpu.stats.resources !== 0) throw Error('Live WebGL resources after dispose');
    await app.close();
    return { captures, perf, issues: [...new Set(issues)], device, loadMs };
}

function diff(a, b) {
    assert.equal(a.length, b.length);
    let sum = 0, visible = 0, outliers = 0;
    for (let i = 0; i < a.length; i += 4) {
        if (!a[i + 3] && !b[i + 3]) continue;
        visible++;
        let max = 0;
        for (let j = i; j < i + 4; ++j) {
            const d = Math.abs(a[j] - b[j]);
            sum += d;
            max = Math.max(max, d);
        }
        if (max > 32) outliers++;
    }
    assert.ok(visible > 10000, 'Empty capture');
    return { visible, mae: sum / (4 * visible), outliers: outliers / visible, countOver32: outliers };
}

async function verifyViewer(page, model, path, prefix) {
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#name').textContent === 'Mochi');
    await page.setInputFiles('#file', path);
    await page.waitForFunction(name => document.querySelector('#name').textContent === name &&
        document.querySelector('#metrics').textContent.includes('draws'), model);
    assert.equal(await page.isDisabled('#play'), true);
    assert.equal(await page.innerText('#animation'), 'No animations');
    await page.screenshot({path: prefix + 'viewer.png'});
    const yaw = page.getByRole('slider', {name: 'Head:: Yaw-Pitch X', exact: true});
    await yaw.press('End');
    assert.equal(await yaw.inputValue(), '1');
    await page.click('#reset');
    assert.equal(await yaw.inputValue(), '0');
    await page.uncheck('#physics');
    await page.check('#physics');
    await page.setViewportSize({width: 896, height: 706});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(await page.isHidden('#notice'));
}

try {
    for (const model of ['Aka', 'Midori']) {
        const prefix = output + model + '-';
        const original = join(process.env.PAPERDOLL_SAMPLES || '.samples', 'inochi3d-samples', model + '.inx');
        const plan = JSON.parse(await readFile(prefix + 'steps.json', 'utf8'));
        const page = await browser.newPage({viewport: {width: 1280, height: 920}});
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        await page.route('**/test.html', r => r.fulfill({contentType: 'text/html',
            body: '<link rel="icon" href="data:,"><canvas></canvas>'}));
        await page.route('**/' + model + '.inx', r => r.fulfill({path: original}));
        await page.route('**/' + model + '-probe.inx', r => r.fulfill({path: prefix + 'probe.inx'}));
        await page.goto(url + '/test.html');
        const { captures, ...web } = await page.evaluate(exercise, plan);
        const frames = {}, images = {};
        for (const [label, {raw, png, ...calls}] of Object.entries(captures)) {
            const reference = await readFile(prefix + label + '.rgba');
            const pixels = images[label] = Buffer.from(raw, 'base64');
            await writeFile(prefix + label + '-webgl.png', Buffer.from(png, 'base64'));
            frames[label] = { ...diff(pixels, reference), ...calls };
        }
        console.log(model, web);
        console.table(frames);
        results.push({ model, sha256: plan.sha256, fna: plan.fna, web, frames });
        for (const issue of web.issues) assert.match(issue, /^\[IgnoredKey\].*psdLayerPath/);
        assert.equal(Object.keys(frames).length, 9);
        // One full-size shadow Composite plus the much smaller Multiply parts.
        const area = plan.width * plan.height;
        assert.ok(frames.rest.copiedPixels > area && frames.rest.copiedPixels < 2 * area,
            'Unexpected backdrop copy area');
        for (const [label, frame] of Object.entries(frames)) {
            assert.equal(frame.layers, 3);
            assert.equal(frame.masks, model === 'Aka' ? 15 : 17);
            assert.ok(frame.mae < 1.5 && frame.outliers < .005, model + ' FNA mismatch at ' + label);
        }
        assert.ok(images.play.equals(images.paused), 'Paused image moved');
        for (const [a, b] of [['still', 'swing'], ['rest', 'turn'], ['eyes', 'wink'], ['still', 'play'], ['play', 'loop']])
            assert.ok(diff(images[a], images[b]).outliers > .001, model + ' no visible change ' + a + '/' + b);
        await verifyViewer(page, model, original, prefix);
        assert.deepEqual(errors, []);
        await page.close();
    }
    await writeFile(output + 'report.json', JSON.stringify({chrome: browser.version(), results}, null, 2));
    await copyFile(new URL('./comparison.html', import.meta.url), output + 'comparison.html');
    const preview = await browser.newPage({viewport: {width: 1344, height: 640}});
    await preview.goto(pathToFileURL(resolve(output + 'comparison.html')).href);
    for (const pose of ['rest', 'wink']) {
        await preview.selectOption('select', pose);
        await preview.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
        await preview.screenshot({path: output + pose + '-comparison.png', fullPage: true});
    }
} finally {
    await browser.close();
    server.close();
}
