# WebGL proof of concept

See [browser face tracking](camera.md) for the optional local MediaPipe assets, camera controls and synthetic Chrome checks.

## Build and run

Use .NET SDK 10.0.303 or later in the 10.0 line, PowerShell 7 and Node 22. The browser requires WebGL 2 with a stencil buffer and a secure context (HTTPS or loopback HTTP). The SDK version is pinned in global.json. The WebGL projects are entry points outside PaperDoll.slnx so that building or packing the desktop projects needs no NetWasm host tools.

Run the following from the checkout root.

```powershell
./scripts/webgl.ps1                  # Release publish to artifacts/webgl
./scripts/webgl.ps1 -Serve           # publish and serve at http://127.0.0.1:5080/
./scripts/webgl.ps1 -Test            # publish, Core tests, fixture checks, browser tests
./scripts/webgl.ps1 -CompareFna      # as above, plus live desktop references on Windows x64
./scripts/webgl.ps1 -Official        # as above, plus local Aka and Midori comparisons
```

The script uses a local .libraries/dotnet/dotnet.exe when present on Windows and restores from nuget.org unless RestoreSources is set. It restores the original environment on exit. The test options need npm and installed Chrome. Set CHROME_CHANNEL to `msedge` to select an installed Edge instead. A trusted enterprise root may require `$env:NODE_OPTIONS='--use-system-ca'` for npm. Only the test code depends on playwright-core. FNA comparison needs a graphics device and the vendored Windows x64 libraries.

For direct builds with the SDK on PATH, use these commands. Publish includes the build. The last command only serves the files.

```sh
dotnet build src/PaperDoll.WebGL -c Release
dotnet publish samples/PaperDoll.Demo.WebGL -c Release -o artifacts/webgl
node tests/PaperDoll.WebGL.Tests/serve.mjs --serve
```

Open the [viewer](http://127.0.0.1:5080/). Float autoplays on Mochi. Select Peek, pause and resume, stop or toggle looping. A paused Forced lane still drives a parameter, so moving a slider stops playback before setting the host value. Sliders display host inputs. Reset returns to the default pose. Drag to move the puppet, use the wheel or zoom buttons and fit to recenter. Panning also moves the physics anchor. Mochi has no physics driver. The generated `artifacts/checks/spring.inp` exercises the Physics toggle. Open model uses the browser file picker and reads INP1 bytes locally. Load sample returns to Mochi.

## Rendering and interop

The demo is a page-hosted JsModule. JavaScript opens the generated module with two providers. The viewer provider builds DOM controls from C# metadata. The paperdoll.gl provider owns the WebGL context. requestAnimationFrame calls the frame export with elapsed time (capped at 100 ms after a stall), drawing-buffer size, pan and zoom. The C# viewer advances PuppetInstance. PaperDoll.WebGL.PuppetRenderer maps the initial bounds to a stationary camera, traverses the evaluated list and submits draws. All animation, deformation and physics are Core code.

The module hosts one renderer and one model at a time. Dispose before replacement. UVs and ushort indices upload once per drawable to a vertex array object. A synchronous import streams the current Vector2 positions as a float view of Wasm memory. Texture decode is synchronous at load time. The shader source is embedded in webgl.mjs. Reuse that file with the renderer project reference, declare the host-supplied module as in the demo project and pass `createWebGL(canvas).imports` under `paperdoll.gl` to open. Supply pixel placement to Draw after updating the instance. The host owns the whole canvas.

| Feature | Current scope |
| --- | --- |
| Parts | Indexed triangles, mipmapped PNG/TGA sampling, point filtering for preservePixels, premultiplied source-over, opacity, tint and screen tint. Invalid triangle or UV data raises an error. |
| Mask and DodgeMask | Two stencil bits represent inclusion and exclusion. A textured source must exceed its threshold. A Mask node uses the mesh. Hidden sources still contribute. The same ordered mask sources and modes reuse the stencil until a different mask, layer transition or frame boundary. |
| Composite | Nested full-canvas RGBA8 + stencil framebuffers reused by depth. Apply layer color, blending and masks on exit. DestinationIn on a Composite is explicitly rejected because it would erase pixels outside a bounded layer. |
| Fixed-function blending | Normal, LinearDodge, AddGlow, Subtract, Inverse, DestinationIn on Parts, ClipToLower and SliceFromLower. |
| Shader blending | Multiply, Screen, Overlay, Darken, Lighten, ColorDodge, ColorBurn, HardLight, SoftLight, Difference and Exclusion. Parts copy a bounded region into a reusable backdrop texture. Composites copy the full drawing buffer. |
| Missing or limited | No atlas, cropping, batching across parts, selectable texture downscaling, emission or lighting. Extra texture maps produce a viewer warning. No INP2 or BC7. Unsupported or corrupt nonempty textures fail load. A model needs visible initial bounds. |

The FNA implementation can overwrite a DodgeMask hole when an overlapping Mask is listed later. This was visible in the reversed test scene. The browser follows DrawItem's inclusion-minus-exclusion contract in either order. The FNA comparison uses Mask first.

Large files can block the page during parsing or decoding and exhaust Wasm or GPU memory. Full-screen layer allocation and backdrop copies can dominate larger scenes. Browser context loss suspends drawing. Reopen the model after restoration. Verification used desktop Chrome, including a narrow viewport. Other engines and physical mobile devices remain unverified.

## Static hosting

Serve the entire contents of `artifacts/webgl/` without rewriting names. Keep the browser manifest, generated modules, Wasm, HTML, CSS, JS, model and notices together. Use JavaScript MIME types for .mjs and application/wasm for .wasm. Opening index.html via file URLs will fail. An existing [Cloudflare Workers Static Assets configuration](https://developers.cloudflare.com/workers/static-assets/) can point `assets.directory` at `./artifacts/webgl` relative to a root configuration file. No server API or Worker handler is needed. The local test server binds only to loopback. No cloud deployment was made.

## Desktop baseline

The starting point is `b6f126a` on the fork. The solution targets .NET 10 and uses Microsoft.Testing.Platform with xUnit v3 4.0.1. Versions come from Directory.Packages.props. PaperDoll.Core enables AOT and trimming analysis and depends on StbImageSharp 2.30.15. Tools and Snapshots consume Core for inspection and pose regression. The desktop demos include ImGui and Windows native dependencies.

## Reuse boundary

- `InpContainer` checks the INP1 magic and big-endian lengths. `PuppetReader` uses JsonDocument, resolves links and records recoverable issues. `Puppet.Load(ReadOnlyMemory<byte>)` retains slices of the input for textures and extensions. A browser file can go straight to this overload. The stream overload copies into a MemoryStream and the path overload uses File.ReadAllBytes.
- The immutable Puppet shares nodes, mesh topology, animation definitions and a lazy MeshGroup plan. Each PuppetInstance owns parameter values, animation playbacks, physics drivers and the mutable DrawList. Update advances playback and calls PuppetEvaluator when needed. BindingEvaluator resolves keyforms and offsets, physics drives parameters in tree order and MeshGroups transform vertices. Host values and evaluated values can differ.
- The renderer consumes the instance's stable back-to-front order. Larger effective z comes first. Positions are in pixels with Y down. UVs and ushort triangle indices belong to the mesh. Mask sources have their own evaluated positions even when hidden. BeginComposite and EndComposite bracket an isolated pass with its own order. Apply layer state only on the way out.
- PuppetTexture.Decode returns top-down, premultiplied RGBA from PNG or TGA. The desktop renderer crops and packs regions in TextureAtlas and batches adjacent compatible draws. PaperDoll.fx maps coordinates, zeros samples outside the region, applies screen tint before tint and opacity, discards mask samples at or below threshold and uses backdrop copies for advanced blending. Normal uses One and InverseSourceAlpha.
- FNA 26.10 is vendored. MonoGame 3.8.6 links the FNA C# files with MONOGAME defined. The same effect source produces FXB and platform-specific MGFXO binaries. WebGL needs GLSL ES, browser GPU resources and a canvas transform. The desktop graphics devices, compiled effects, window and ImGui loop stay in their existing projects.
- Core tests build INP1 containers and PNG/TGA textures in memory. Optional sample and snapshot tests use external assets. The FNA and MonoGame suites share pixel, mask, blend, atlas and allocation checks. The fork ships no sample puppet.

## Before changes on Windows x64

The system had SDK 11 only. A repository-local .NET SDK 10.0.405 under .libraries/dotnet satisfied global.json. Setting the process environment variable `RestoreSources=https://api.nuget.org/v3/index.json` avoided NU1507 from two user-level feeds without changing machine settings. Release solution build succeeded with zero warnings. The combined test run terminated in Microsoft.Testing.Platform with “A new handshake ... doesn't match the previous handshake” for net10.0 x64. Running each Release test DLL separately with dotnet gave these results.

| Assembly | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| Core | 211 | 0 | 80 |
| FNA | 88 | 0 | 20 |
| MonoGame DesktopGL | 87 | 1 | 20 |
| MonoGame WindowsDX | 88 | 0 | 20 |

DesktopGL RenderTests.FilterLeavesItemsOut read transparent black where it expected opaque red. The combined run reported the same pixel failure. The skipped tests depend on external samples or snapshots absent here. Keep these failures visible when comparing subsequent runs.

## NetWasm compatibility

Use the [NetWasm SDK quickstart](https://github.com/zion-sati/NetWasm/blob/6bb456bed8b27139718147b1a163290faddedbbb/docs/sdk-quickstart.md) and [interop contract](https://github.com/zion-sati/NetWasm/blob/6bb456bed8b27139718147b1a163290faddedbbb/docs/javascript-interop.md) for version 0.17.1. The SDK's Sdk.targets selects raw Wasm for JsModule. Hosting's browser-raw-export-session.mjs binds the declared host modules. managed-interop-memory-codec.mjs constructs checked, aligned typed views into linear memory for synchronous imports. Consume those views before returning, without re-entering Wasm. JSExport numeric array arguments are copied.

At the compatibility checkpoint, an HTTP-served Release JsModule in headless Chrome called C# with the original Mochi fixture. Memory, MemoryStream and File.ReadAllBytes through a NetWasm-mounted Blob all loaded the same node count. PuppetInstance.Update produced seven draw items and seven textures. StbImageSharp decoded the first PNG and a synchronous span import uploaded its pixels into a WebGL 2 texture with no GL error. GC.CollectionCount(0) reported 3 after the three loads. This exercised binary parsing, JsonDocument, collections, spans, System.Numerics and the actual NetWasm AOT reachability pass with a plain net10.0 Core project reference. No Core or trimming workarounds were required. The final viewer uses memory directly to avoid the extra copies and mount.

`mochi.inp` is an original BSD-2-Clause INP1 test fixture for this fork. Seven premultiplied PNG cutouts make up a jellyfish, bubbles and stars. Sway and Pulse bind vertex offsets, Look and Lift translate parts, and Float and Peek are keyed animation lanes. It uses no third-party model or artwork.

## Validation on Windows x64

Release build and desktop regression checks repeated after the changes produced the exact counts in the baseline table. The same DesktopGL FilterLeavesItemsOut assertion failed at RenderTests.cs line 187. Core, FNA, WindowsDX, the upstream test sources, the solution and the original licence are unchanged. The four DLL runs avoid the combined runner's handshake failure. To reproduce after a Release solution build, run each assembly separately.

```powershell
dotnet build PaperDoll.slnx -c Release
dotnet tests/PaperDoll.Core.Tests/bin/Release/net10.0/PaperDoll.Core.Tests.dll
dotnet tests/PaperDoll.FNA.Tests/bin/Release/net10.0/PaperDoll.FNA.Tests.dll
dotnet tests/PaperDoll.MonoGame.Tests/bin/Release/net10.0/PaperDoll.MonoGame.Tests.dll
dotnet tests/PaperDoll.MonoGame.Tests/bin/Release/net10.0-windows/PaperDoll.MonoGame.Tests.dll
```

The WebGL test directory contains a .NET fixture and reference executable plus a Playwright Core harness. Run the script above because the browser suite is separate from dotnet test. Results go to `artifacts/checks/`.

- Core verified the Sway keyform moves the last ribbon vertex by 54 puppet pixels in X. Browser readback changed for Sway and Float, returned to the neutral image on reset, held on pause, wrapped on loop and ended after disabling loop. The spring fixture produced a different image after panning with physics enabled and disabled.
- The pixel scene covers PNG and RLE TGA, z-order, all 19 Part blend modes, opacity and both tints, textured and shape mask sources, reversed mask order and nested framebuffers. Against the live FNA Vulkan reference the mean absolute difference across all 512 × 512 RGBA channel values on a 0–255 scale was 0.073 for the pixel scene and 0.092 for Mochi. The test checks key pixels within two levels and requires mean image error below two when comparing with FNA. A two-texel preservePixels scene matched exactly after switching magnified point samples to integer texel fetches. A resize and return to the initial dimensions must reproduce the same image.
- Headless Chrome 159.0.8154.110 rendered the published site over loopback HTTP. Checks included the .inx file input, invalid file reporting, slider reset, animation selection, zoom, resizing, context loss and restoration. Explicit WebGL error checks passed. Tracked WebGL resources were no longer live after disposal. See `viewer.png`, `mobile.png`, `sway.png`, `mochi-webgl.png`, `mochi-fna.png` and the pixel scene pair.
- The 512 × 512 Float run measured 180 animation frame intervals after 30 warm-up frames. One run yielded 144 FPS, 6.94 ms mean and 7.1 ms p95. These are requestAnimationFrame intervals including display pacing. Steady frames used one JS-to-C# frame export and eight C#-to-GL imports (one frame setup and seven draws). The viewer separately samples GC roughly twice per second. Linear memory capacity stayed at 5,242,880 bytes and GC.CollectionCount(0) stayed at 4 during sampling. This is a short single-machine observation. It does not measure live heap size, GPU time or long-run stability. See `metrics.json`.
- The original proof of concept was published twice from separate build trees. The Wasm matched but NetWasm build IDs in deployment.json and the entry module's matching fingerprint and manifest digest differed. Deploy complete outputs together.

## Aka and Midori

The optional `./scripts/webgl.ps1 -Official` run needs the original Git LFS objects from the [Inochi2D examples](https://github.com/Inochi2D/example-models). Place them in `.samples/inochi3d-samples/` or the same subfolder under `PAPERDOLL_SAMPLES`. The runner checks SHA-256 before loading. See [attribution](attribution.md#webgl-sample) for the credit to seagetch and CC BY 4.0 terms.

| File | INP1 version | SHA-256 |
| --- | --- | --- |
| [Aka.inx](https://media.githubusercontent.com/media/Inochi2D/example-models/main/Aka.inx) | v0.7.1-39-g59837f6 | `dbf82ffb86d1c761bca883ad37ec1c47487a447f8104290b459ce60aaee81e0f` |
| [Midori.inx](https://media.githubusercontent.com/media/Inochi2D/example-models/main/Midori.inx) | v0.7.2-120-g7989a2c | `bfa33997dad3b7b94bca3a0dc61241fd5f2464ed9e3d28381bafc8ad5fcc870a` |

| Rig | Parts | Parameters | SimplePhysics | MeshGroups | Mask references | Composites | Clips |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Aka | 76 | 34 | 19 | 0 | 22 | 3 | 0 |
| Midori | 81 | 35 | 20 | 8 | 24 | 3 | 0 |

The real file picker, disabled animation controls, head slider, reset, physics switch and resize are checked in Chrome. The viewer now uses the local filename when metadata is missing or blank. Both files have editor-only `psdLayerPath` keys, which Core reports and ignores. Both exercise textured masks, eye Composites and Multiply hair shadows. Midori also exercises LinearDodge and MeshGroup deformation. Neither uses DodgeMask, which has separate analytical coverage.

For numerical comparison FNA uses its default atlas. The harness replays the same 640 × 800 camera, parameters and time steps in the published NetWasm module. Chrome reads RGBA before presentation and reverses the row order. Open `artifacts/official/comparison.html` to switch poses or inspect a full-resolution PNG. The frame plans, raw FNA references, PNGs, measurements in `report.json` and probe files are generated outside the website. Only Playwright's local test page intercepts the two sample and probe requests.

- Six captures per original cover rest, an identical 18-step pan with Physics off and on, turning the head and body with a mouth change, then a 4× view with the right eye open and closed. The pan ends at zero so the difference reflects the simulation. Each moving step advances 1/60 s.
- Three more captures per model use a test-only copy with a one-second clip driving both head axes and the right blink. The copy retains the original texture and extension sections. The harness compares the playback clocks at every step, checks the paused image byte for byte and verifies a loop crossing. No original is overwritten.
- Mean absolute error (MAE) uses the four premultiplied RGBA channels on a 0–255 scale over the union of pixels with nonzero alpha. An outlier has any channel differing by more than 32. Each capture must have MAE below 1.5 and fewer than 0.5% outliers. Both tests guard against missing rendering. The test also checks that the pose and Physics changes visibly affect the output.

### Results on Windows x64

The first full-body render showed aliasing along hair, eyes and clothing. Enabling mipmaps alone reduced neutral MAE to 3.725 and 3.583. Matching FNA's −0.25 pixel geometry offset, 16-texel transparent padding and mip alignment brought both below 0.8. UVs are mapped once on mesh upload. Textures too large for padding at the device limit use unpadded storage. WebGL generates mipmaps on the GPU while desktop uses a CPU box filter. Pixel-exact agreement across devices is not assumed.

| Rig | Neutral MAE before → after | Neutral outliers before → after | 4× open eye MAE | Highest MAE of 9 | Mask draws | Total draws | GL imports |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Aka | 6.085 → 0.734 | 9.995% → 0.0023% | 0.373 | 0.744 | 22 → 15 | 101 → 94 | 152 → 131 |
| Midori | 5.751 → 0.753 | 9.250% → 0% | 0.440 | 0.768 | 24 → 17 | 108 → 101 | 161 → 140 |

The original renderer at `f241692` and the updated renderer were measured on the same computer. Headless Chrome 159.0.8154.110 used ANGLE D3D11 on Intel UHD Graphics. FNA Vulkan used the NVIDIA GTX 1650 Max-Q. The devices and drivers differ. The timing comparison includes Core update, draw and a blocking one-pixel readback in each backend. Each run warms up for 30 frames and measures 120 frames of the same motion. A separate Chrome run measures requestAnimationFrame intervals with display pacing and no per-frame readback. These are short local observations, unsuitable for inferring a backend speed ratio.

| Rig | FNA sync mean / p95 (ms) | Chrome sync mean / p95 (ms) | Chrome rAF mean / p95 (ms) | Wasm capacity (MiB) | Browser model load (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Aka | 2.30 / 3.17 | 6.77 / 8.30 | 6.95 / 7.00 | 85.25 | 535 |
| Midori | 2.05 / 3.07 | 4.51 / 8.80 | 6.94 / 7.10 | 110.19 | 623 |

Neither browser sample grew Wasm linear memory or recorded a generation-zero collection during the paced run. Model load times cover synchronous `app.load` with the bytes already in memory. GPU allocations and the first rendered frame are outside the Wasm memory measurement.

The neutral backdrop copy area fell from 3,584,000 to 534,638 pixels for Aka and from 4,096,000 to 539,752 for Midori. Only the Multiply Composite needs a full-canvas copy on these rigs. A Part copies its projected rectangle plus a one-pixel margin. Tracking copy area gives a repeatable measure of work. Blocking readback times varied between runs. The initial Chrome measurements were 5.44 and 5.92 ms, respectively. Two runs of the final renderer measured 5.46–6.77 ms on Aka and 3.95–4.51 ms on Midori. Both sustained about 144 paced frames per second here. There is no consistent speedup claim for Aka.

The Release solution built with zero warnings and zero errors. With these samples installed, separate DLL runs matched the pre-fix baseline. Core passed 222 and skipped 69, FNA and WindowsDX each passed 91 and skipped 17, and DesktopGL passed 90, skipped 17 and failed the pre-existing `FilterLeavesItemsOut` assertion at RenderTests.cs line 187. Missing optional puppets accounted for the skips apart from one missing Core snapshot set. The combined solution test command still encountered the Microsoft.Testing.Platform handshake exception described above.
