// Own the browser media stream and the worker together. Only one frame may be in flight.
export function cameraPanel(app, onStart, onStop, sliders) {
    const $ = id => document.getElementById(id);
    const video = $('preview'), button = $('camera'), status = $('tracking-status');
    let active;
    const info = 'Processed locally in Chrome. No audio or recording.';

    function stop(message = info) {
        const session = active;
        active = null;
        session?.worker?.terminate();
        session?.stream?.getTracks().forEach(track => track.stop());
        if (session?.frame) video.cancelVideoFrameCallback(session.frame);
        clearTimeout(session?.timer);
        video.srcObject = null;
        video.hidden = $('camera-live').hidden = $('center').disabled = true;
        $('show-preview').checked = false;
        $('rate').textContent = '';
        button.classList.remove('running');
        button.textContent = 'Start camera';
        status.textContent = message;
        if (session?.started) {
            app.endFace();
            sliders.forEach(s => s.restore());
            onStop();
        }
    }

    async function start() {
        if (!navigator.mediaDevices?.getUserMedia || !video.requestVideoFrameCallback)
            return stop('Open this page over HTTPS or localhost in Chrome.');
        const session = active = {};
        status.textContent = 'Allow camera access in Chrome.';
        button.textContent = 'Cancel';
        button.classList.add('running');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }
            });
            if (active !== session) return stream.getTracks().forEach(t => t.stop());
            session.stream = stream;
            const fail = reason => { if (active === session) stop(reason); };
            stream.getVideoTracks()[0].onended = () => fail('Camera disconnected.');
            status.textContent = 'Starting local face model…';
            video.srcObject = stream;
            session.timer = setTimeout(() => fail('Camera or model timed out.'), 20000);
            await video.play();
            if (active !== session) return;
            const worker = session.worker = new Worker('./camera-worker.js');
            worker.onerror = () => fail('Could not start the face worker. Check local assets.');
            let frames = 0, since = performance.now();
            async function next(timestamp) {
                if (active !== session) return;
                try {
                    const bitmap = await createImageBitmap(video);
                    if (active !== session) return bitmap.close();
                    worker.postMessage({ bitmap, timestamp }, [bitmap]);
                } catch (error) { fail(error.message); }
            }
            worker.onmessage = ({ data }) => {
                if (active !== session) return;
                clearTimeout(session.timer);
                if (data.error) return fail('Face model error: ' + data.error);
                try {
                    if (data.ready) {
                        session.started = true;
                        onStart();
                        app.beginFace();
                        button.textContent = 'Stop camera';
                        $('camera-live').hidden = false;
                        status.textContent = 'Look straight ahead with your eyes open.';
                    } else {
                        const progress = app.observeFace(new Float32Array(data.values));
                        $('center').disabled = progress < 0;
                        status.textContent = progress < 0 ? 'No face detected. Look toward the camera.'
                            : progress < 100 ? 'Look straight ahead, relax your face · ' + progress + '%'
                            : 'Tracking · Video stays on this device.';
                        const now = performance.now();
                        frames++;
                        if (now - since > 750) {
                            $('rate').textContent = Math.round(frames * 1000 / (now - since)) + ' FPS';
                            frames = 0;
                            since = now;
                        }
                        sliders.forEach(s => s.show(app.faceValue(s.id)));
                    }
                    session.timer = setTimeout(() => fail('Camera frames stopped. Start again.'), 7000);
                    session.frame = video.requestVideoFrameCallback(next);
                } catch (error) { fail(error.message); }
            };
        } catch (error) {
            if (active === session) stop(error.name === 'NotAllowedError' ?
                'Camera permission denied. Allow camera access in Chrome and try again.' :
                'Camera unavailable. ' + error.message);
        }
    }
    const gaze = $('gaze');
    function aim(e) {
        const box = gaze.getBoundingClientRect();
        for (const [name, value] of [['EyeLookX', (e.clientX-box.left)/box.width], ['EyeLookY', (e.clientY-box.top)/box.height]]) {
            const slider = document.querySelector('input[aria-label="' + name + '"]');
            if (!slider || slider.disabled) continue;
            slider.value = value * 2 - 1;
            slider.oninput();
        }
    }
    gaze.onpointerdown = e => { gaze.setPointerCapture(e.pointerId); aim(e); };
    gaze.onpointermove = e => { if (gaze.hasPointerCapture(e.pointerId)) aim(e); };
    button.onclick = () => active ? stop() : start();
    $('center').onclick = () => app.centerFace();
    $('show-preview').onchange = e => { video.hidden = !e.target.checked; };
    document.addEventListener('visibilitychange', () => { if (document.hidden && active) stop('Camera stopped while hidden.'); });
    window.addEventListener('pagehide', () => stop());
    return stop;
}
