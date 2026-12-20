# Browser face tracking

This optional demo uses an ordinary static site. Chrome owns the camera, MediaPipe runs locally in a dedicated Web Worker, the NetWasm C# demo maps measurements, and PaperDoll.Core evaluates the pose. No changes to the renderer or Core. No capture daemon, microphone, backend inference, API key or image uploads. Use desktop Chrome over HTTPS or loopback HTTP.

## Build from this checkout

Use the .NET 10 setup in [webgl-poc.md](webgl-poc.md). The first command stages the pinned dependencies, verifying SHA-256 before extracting only the browser bundle, WASM files, notices and model. The cache can be used offline on subsequent builds. Keep the output private if it includes any licensed or private model.

```powershell
dotnet run --project tools/PrepareCamera -c Release
dotnet publish samples/PaperDoll.Demo.WebGL -c Release -o artifacts/webgl
$env:PAPERDOLL_PORT = 5094
node tests/PaperDoll.WebGL.Tests/serve.mjs --serve
```

The last command is a development static server. Any static server that supports .mjs and .wasm can serve the same directory. Keep vendor/ and the browser/ files together. The bundled Mochi sample has no matching facial channels, so its camera panel is hidden. Use Open model for a local INP1, or put a copy in the private build directory after publish and open http://127.0.0.1:5094/?model=Oriha.inp. Only local alphanumeric filenames with hyphen or underscore and an inp/inx suffix are accepted. Never publish a private build. The original Kestrel/Blazor viewer on 5093 is a separate Phase 2 demo.

## Use

1. Click Start camera. Grant Chrome permission for the selected camera. Default request is a user-facing 640 × 480 stream at 30 fps, subject to the device. Cancel also handles a late permission grant.
2. A mirrored preview appears beside the puppet as soon as the camera starts. Use Show mirrored preview to hide it without interrupting tracking. This choice lasts for the page session. Look straight ahead with eyes open, mouth closed and a relaxed expression. The first 15 valid samples establish the center. Calibrate repeats this whenever a face is visible.
3. Move your head, wink, look around, raise your brows or smile. Camera FPS is measured on completed inference callbacks. The footer reports render timing separately. Moving out of frame causes a short hold and a smooth return to neutral. Reenter to resume.
4. Stop camera releases the stream, terminates the worker, restores the saved host controls and restarts the selected animation if it was playing. A paused animation stays stopped. Hiding the page, losing WebGL, switching puppets or leaving the page also ends capture. The page never starts the camera automatically.

### Data flow and limits

The worker accepts one transferable bitmap at a time, closes it after inference, and emits only a 4×4 transform and 18 named blendshape scores. The MediaPipe SDK and browser handles are connected by JavaScript glue. C# FaceControl computes relative head orientation, normalizes expression and gaze, applies dead zones, clamps to the puppet and smooths with frame-time dependent coefficients. An invalid sample never sets a pose. After 320 ms without a face, parameters ease toward their defaults. No tracking data is saved. The optional preview stays in Chrome.

Supported scalar names are HeadAngleX/Y/Z, EyeOpenLeft/Right, EyeLookX/Y, MouthOpen, MouthSmile and BrowLeft/Right. Sign and scaling assume screen-relative slider conventions and a mirrored preview. Angles are normalized model inputs. This is single-face tracking. Gaze uses expression scores rather than a calibrated screen point. There is no hand, body or identity tracking. Nonstandard rigs need their own mapping. During tracking, animation transport and sliders are locked to avoid collisions with Forced animation lanes. The demo drives Breath procedurally when available and leaves physics-driven parameters such as Sway to Core.

Each lid uses its own calibrated open score. A three-sample median and separate thresholds for closing and reopening suppress isolated spikes and chatter. Clear bilateral blinks bypass the median so a short blink can still register at 15 fps. A deliberate wink needs two samples. Gaze has a small central dead zone and holds its last target during a blink. Calibration and timeout clear the eye history.

## Verification

The C# checks replay synthetic eye scores at 15, 30 and 60 samples per second. They cover open-eye noise, a single bad sample, gaze stability during a blink, a short blink, sustained winks, partial closure, recalibration and recovery. The browser checks verify automatic mirrored preview, hiding and showing it, narrow screen visibility, camera restart and cleanup.

Run the existing browser checks as described in webgl-poc.md. For the additional C# test, prepare private test inputs outside version control at artifacts/camera/neutral.png and laugh.png. Use a neutral front-facing adult portrait and an open-mouth smile with clockwise head tilt, same framing. Run the local server above with Oriha.inp available. Then run `dotnet run --project tests/CameraSmoke -c Release` in another terminal from the repository root.

The smoke test uses Chrome's file-backed camera with a 480 × 360 synthetic Y4M stream at 15 fps. It uses two generated fictional adult images and blank frames, never a physical device. It tests C# calibration and mapping separately, permission denial and grant, worker inference, recalibration, the rendered face area, a lost face, stopping, restarting and switching models. Page requests are checked for local GETs including same-origin blob URLs. Only the test writes images and a fixture stream under artifacts/camera. The observed test rate is not a benchmark for live video. Real camera accuracy, lighting, glasses, device selection, mobile browsers and end-to-end latency still require user testing.

## Sources and notices

- [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.21) 0.10.21, Copyright The MediaPipe Authors, Apache-2.0. The local bundle uses the [Web API](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js). No runtime CDN dependency.
- [Face Landmarker float16/1](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task), original model bundle, SHA-256 64184E229B263107BC2B804C6625DB1341FF2BB731874B0BCC2FE6544E0BC9FF. [Google AI Edge response about underlying models](https://github.com/google-ai-edge/mediapipe-samples/issues/407) identifies Apache-2.0. Keep vendor/LICENSE.txt and vendor/NOTICE.txt with assets. No distribution of weights or private artwork in Git.
- Test dependencies only. Microsoft.Playwright 1.55.0 (MIT, Darío Kondratiuk) with bundled Playwright driver (Apache-2.0) and SkiaSharp 3.119.1 (MIT, Xamarin and Microsoft, with native third-party notices). Chrome is installed separately. Retain the licenses from their packages.
