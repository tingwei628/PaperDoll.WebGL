import { cameraPanel } from './camera.mjs';
import { open } from './browser/PaperDoll.Demo.WebGL.mjs';
import { createWebGL } from './webgl.mjs';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const selector = $('animation');
let gpu, app, playing = false, ready = false, last, frames, elapsed, zoom, panX, panY;
let pending, resets, generation = 0, stopCamera, resumeAnimation;
const sliders = [];
const requested = new URLSearchParams(location.search).get('model');
const sample = /^[a-zA-Z0-9_-]+\.(inp|inx)$/i.test(requested) ? requested : 'mochi.inp';
if (sample !== 'mochi.inp') $('sample').textContent = 'Reload ' + sample;

function lockCameraControls(locked) {
    if (locked) {
        resumeAnimation = playing;
        transport(false);
    }
    for (const element of [selector, $('play'), $('stop'), $('loop')])
        element.disabled = locked || !app.loaded() || !selector.value || selector.value === 'No animations';
    $('reset').disabled = locked;
    for (const input of $('parameters').querySelectorAll('input')) input.disabled = locked;
    $('gaze').hidden = locked || !document.querySelector('input[aria-label="EyeLookX"]');
    $('tip').textContent = locked ? 'Camera controls the pose.' : 'Moving a slider stops playback.';
    if (!locked && resumeAnimation) play();
}

function notice(message) {
    $('notice').textContent = message;
    $('notice').hidden = !message;
}

function fit() {
    panX = panY = 0;
    setZoom(1);
}

function setZoom(value) {
    zoom = Math.min(8, Math.max(0.1, value));
    $('scale').value = Math.round(zoom * 100) + '%';
}

$('fit').onclick = fit;
$('in').onclick = () => setZoom(zoom * 1.2);
$('out').onclick = () => setZoom(zoom / 1.2);
canvas.onwheel = e => {
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY / 800));
};
canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId);
canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    panX += e.movementX;
    panY += e.movementY;
};

function transport(active, time = 0) {
    playing = active;
    $('play').textContent = active ? 'Pause' : 'Play';
    $('play').classList.toggle('active', active);
    $('progress').value = time;
    $('elapsed').textContent = time.toFixed(2) + ' s';
}

function play() {
    app.play(selector.value, $('loop').checked);
    transport(true, $('progress').value);
}

$('play').onclick = () => {
    if (playing) {
        app.pause();
        transport(false, $('progress').value);
    } else play();
};
$('stop').onclick = () => { app.stop(); transport(false); };
$('loop').onchange = () => app.loop($('loop').checked);
$('physics').onchange = () => app.physics($('physics').checked);
$('reset').onclick = () => {
    app.reset();
    transport(false);
    for (const reset of resets) reset();
};

function selectAnimation() {
    const length = +(selector.selectedOptions[0]?.dataset.duration ?? 0);
    $('progress').max = length || 1;
    $('duration').textContent = length.toFixed(2) + ' s';
    transport(false);
}
selector.onchange = () => {
    const resume = playing;
    app.stop();
    selectAnimation();
    if (resume) play();
};

function parameter(id, name, vec2, minX, maxX, x, minY, maxY, y) {
    const values = [x, y];
    function slider(axis, min, max) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        const value = document.createElement('output');
        const caption = name + (vec2 ? (axis ? ' Y' : ' X') : '');
        label.textContent = caption;
        input.type = 'range';
        input.setAttribute('aria-label', caption);
        input.min = min;
        input.max = max;
        input.step = 'any';
        input.defaultValue = input.value = values[axis];
        value.value = values[axis].toFixed(2);
        pending.resets.push(() => {
            input.value = input.defaultValue;
            values[axis] = +input.value;
            value.value = values[axis].toFixed(2);
        });
        input.oninput = () => {
            values[axis] = +input.value;
            value.value = values[axis].toFixed(2);
            app.parameter(id, ...values);
            transport(false);
        };
        if (!vec2) {
            const show = x => { input.value = x; value.value = x.toFixed(2); };
            pending.sliders.push({ id, show, restore() { show(values[axis]); } });
        }
        label.append(value, input);
        pending.parameters.append(label);
    }
    slider(0, minX, maxX);
    if (vec2) slider(1, minY, maxY);
}

// Model text is data, including file names and diagnostics.
const viewer = {
    parameter,
    animation(name, duration) {
        const option = new Option(name, name);
        option.dataset.duration = duration;
        pending.animations.push(option);
    },
    issue(message) { pending.issues.push(message); }
};

async function load(file) {
    stopCamera?.();
    const token = ++generation;
    try {
        notice('');
        if (!file) {
            const response = await fetch('./' + sample);
            if (!response.ok) throw Error('Sample fetch failed (' + response.status + ')');
            file = await response.blob();
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (token !== generation) return;
        pending = { sliders: [], parameters: document.createDocumentFragment(), animations: [], issues: [], resets: [] };
        const name = app.load(bytes);
        if (name === null) {
            if (!app.loaded()) {
                ready = false;
                $('controls').disabled = true;
                $('name').textContent = 'No model';
                $('metrics').textContent = 'No frame';
                $('memory').textContent = '';
            }
            throw Error(pending.issues.at(-1));
        }
        $('name').textContent = name.trim() || file.name?.replace(/\.(inp|inx)$/i, '') || 'Untitled';
        $('format').textContent = 'INP1';
        $('metrics').textContent = 'Waiting for first frame';
        $('memory').textContent = '';
        resets = pending.resets;
        sliders.splice(0, sliders.length, ...pending.sliders);
        $('parameters').replaceChildren(pending.parameters);
        $('tip').textContent = $('parameters').childElementCount ? 'Moving a slider stops playback.' : 'No parameters';
        $('issues').textContent = pending.issues.join('\n');
        $('issues').parentElement.hidden = !pending.issues.length;
        selector.replaceChildren(...pending.animations);
        for (const element of [selector, $('play'), $('stop'), $('loop')])
            element.disabled = !selector.length;
        if (!selector.length) selector.add(new Option('No animations'));
        $('controls').disabled = false;
        app.physics($('physics').checked);
        fit();
        selectAnimation();
        $('tracking').hidden = !app.supportsFace();
        $('gaze').hidden = !document.querySelector('input[aria-label="EyeLookX"]');
        if (pending.animations.length) play();
        frames = elapsed = 0;
        last = undefined;
        ready = true;
    } catch (error) {
        if (token === generation) notice(error.message);
    }
}

function render(now) {
    if (ready) {
        try {
            const factor = window.devicePixelRatio || 1;
            const width = Math.max(1, Math.round(canvas.clientWidth * factor));
            const height = Math.max(1, Math.round(canvas.clientHeight * factor));
            if (canvas.width !== width) canvas.width = width;
            if (canvas.height !== height) canvas.height = height;
            const dt = now - (last ?? now);
            last = now;
            const time = app.frame(Math.min(dt, 100) / 1000, width, height, zoom, panX * factor, panY * factor);
            gpu.check();
            if (playing) {
                if (time < 0) transport(false);
                else {
                    $('progress').value = time;
                    $('elapsed').textContent = time.toFixed(2) + ' s';
                }
            }
            frames++;
            elapsed += dt;
            if (elapsed >= 500) {
                const { draws, imports, bytes } = gpu.stats;
                $('metrics').textContent = Math.round(frames * 1000 / elapsed) + ' FPS · ' +
                    (elapsed / frames).toFixed(1) + ' ms · ' + draws + ' draws';
                $('memory').textContent = imports + ' GL imports · ' + (bytes / 1048576).toFixed(1) +
                    ' MiB Wasm · ' + app.collections() + ' GC';
                frames = elapsed = 0;
            }
        } catch (error) {
            ready = false;
            stopCamera?.();
            $('controls').disabled = true;
            notice(error.message);
        }
    }
    requestAnimationFrame(render);
}

$('open').onclick = () => $('file').click();
$('file').onchange = () => {
    if ($('file').files.length) load($('file').files[0]);
    $('file').value = '';
};
$('sample').onclick = () => load();
canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    stopCamera?.();
    $('tracking').hidden = true;
    ready = false;
    generation++;
    app?.dispose();
    $('controls').disabled = $('sample').disabled = $('open').disabled = true;
    notice('WebGL context lost. Waiting for the browser to restore it.');
});
canvas.addEventListener('webglcontextrestored', () => {
    $('sample').disabled = $('open').disabled = false;
    notice('WebGL restored. Reopen your model or load the sample.');
});
window.addEventListener('pagehide', e => {
    stopCamera?.();
    if (e.persisted || !app) return;
    ready = false;
    app.dispose();
    app.close();
});

try {
    fit();
    gpu = createWebGL(canvas);
    app = await open({ modules: { 'paperdoll.gl': gpu.imports, viewer } });
    stopCamera = cameraPanel(app, () => lockCameraControls(true), () => lockCameraControls(false), sliders);
    app.failure.then(error => { if (error) { stopCamera(); notice(String(error)); } });
    $('open').disabled = $('sample').disabled = false;
    requestAnimationFrame(render);
    await load();
} catch (error) {
    notice(error.message);
}
