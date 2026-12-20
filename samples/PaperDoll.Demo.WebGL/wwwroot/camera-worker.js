// Browser/MediaPipe adapter. No camera frames leave this worker after inference.
// Order is the wire contract with FaceControl.Observe. Do not rely on model category indices.
const keys = [
    'eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight',
    'browOuterUpLeft', 'browOuterUpRight', 'browInnerUp', 'browDownLeft', 'browDownRight',
    'eyeLookInLeft', 'eyeLookOutRight', 'eyeLookOutLeft', 'eyeLookInRight',
    'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookUpLeft', 'eyeLookUpRight'
];

let detector;
async function prepare() {
    const { FilesetResolver, FaceLandmarker } = await import('./vendor/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', location.href).href);
    detector = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: new URL('./vendor/face_landmarker.task', location.href).href, delegate: 'CPU' },
        runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true
    });
    postMessage({ ready: true });
}

onmessage = ({ data: { bitmap, timestamp } }) => {
    try {
        const result = detector.detectForVideo(bitmap, timestamp);
        const matrix = result.facialTransformationMatrixes[0]?.data;
        const scores = result.faceBlendshapes[0]?.categories;
        if (!matrix || !scores) return postMessage({ values: [] });
        const byName = new Map(scores.map(c => [c.categoryName, c.score]));
        if (keys.some(k => !byName.has(k))) throw Error('Incompatible blendshape model');
        postMessage({ values: [...matrix, ...keys.map(k => byName.get(k))] });
    } catch (error) {
        postMessage({ error: error.message });
    } finally {
        bitmap.close();
    }
};

prepare().catch(error => postMessage({ error: error.message }));
