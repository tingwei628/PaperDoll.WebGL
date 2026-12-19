# PaperDoll.WebGL

<img src="assets/paperdoll-logo.png" alt="PaperDoll logo" width="96" align="right">

**Run Inochi2D puppets in the browser with C#, WebAssembly and WebGL 2.** Open a local `.inp` or `.inx` file, adjust its pose, play animations and see how the rig responds to movement. The viewer runs entirely in the browser and keeps your model on your device.

This fork of [Rathinosk’s PaperDoll](https://github.com/rathinosk/PaperDoll) adds an experimental WebGL renderer and a static viewer. [NetWasm](https://github.com/zion-sati/NetWasm) compiles the same C# library that powers the FNA and MonoGame demos to WebAssembly.

[Run the viewer](#run-the-viewer) · [WebGL support](#webgl-support) · [Compare with FNA](#compare-with-fna) · [Desktop demos](#desktop-demos-and-tools) · [Documentation](#documentation)

## Run the viewer

Use PowerShell 7, Node.js 22 and .NET SDK 10.0.303 or a later 10.0 release. The viewer requires WebGL 2 with a stencil buffer and has been tested in desktop Chrome.

```powershell
git clone https://github.com/tingwei628/PaperDoll.WebGL.git
cd PaperDoll.WebGL
./scripts/webgl.ps1 -Serve
```

The script starts a local server. Keep the terminal running and open **[http://127.0.0.1:5080/](http://127.0.0.1:5080/)** in your browser. The viewer requires HTTP or HTTPS, so opening `index.html` directly from disk will fail.

The included [Mochi](samples/PaperDoll.Demo.WebGL/wwwroot/mochi.inp) puppet starts playing **Float**. Try these controls first.

| To try | What to do |
| --- | --- |
| Animation | Switch to **Peek**, pause, resume or toggle **Loop**. |
| Mesh deformation | Move **Sway** to stop playback and bend the ribbons. **Reset** restores the default pose. |
| Camera | Drag to pan, scroll to zoom and use **Fit model** to recenter. |
| Your own puppet | Choose **Open model** and select an INP1 file. **Load sample** returns to Mochi. |
| Physics | Load a rig with physics, such as Aka or Midori. Drag and release it, then repeat with **Physics** off. Mochi has no physics drivers. |

### Publish a static site

Run `./scripts/webgl.ps1` without arguments to publish to `artifacts/webgl/`. Serve the entire directory over HTTPS with `application/wasm` for `.wasm` and a JavaScript MIME type for `.mjs`. Node.js is only needed for local serving and browser tests. See [static hosting](docs/webgl-poc.md#static-hosting) for deployment details.

## WebGL support

[PaperDoll.Core](src/PaperDoll.Core) reads the model and evaluates animation, parameters, physics, MeshGroup deformation and draw order. The [C# renderer](src/PaperDoll.WebGL/PuppetRenderer.cs) submits the resulting meshes and layers to the [WebGL host and shaders](src/PaperDoll.WebGL/webgl.mjs). The [viewer](samples/PaperDoll.Demo.WebGL) provides the controls and frame loop.

| Area | Browser support |
| --- | --- |
| Models | INP1 `.inp` and `.inx` files with PNG or TGA textures, one puppet at a time |
| Rendering | Indexed meshes, mipmaps, `preservePixels`, opacity, tint and screen tint |
| Masks and layers | Textured and mesh masks, `Mask`, `DodgeMask` and nested `Composite` layers |
| Blending | All 19 Part blend modes, including Multiply, Screen and ClipToLower |

**Current limits.** The viewer does not support INP2, BC7, emission or lighting maps, or `DestinationIn` on Composites. Large files can pause the page during decoding. Other browser engines and physical mobile devices remain unverified. See the [renderer notes](docs/webgl-poc.md#rendering-and-interop) for details.

## Compare with FNA

Run the following commands from the repository root. Browser tests require npm and an installed Chrome browser. FNA comparisons also require Windows x64 and a graphics device.

| Command | What it checks |
| --- | --- |
| `./scripts/webgl.ps1 -Test` | Core tests and headless Chrome checks for rendering, animation, physics, controls and WebGL resource cleanup |
| `./scripts/webgl.ps1 -CompareFna` | All of the above plus pixel comparisons against live FNA renders |
| `./scripts/webgl.ps1 -Official` | All of the above plus the official Aka and Midori rigs |

For `-Official`, download the original [Inochi2D example models](https://github.com/Inochi2D/example-models) and place `Aka.inx` and `Midori.inx` in `.samples/inochi3d-samples/`. The [model guide](docs/webgl-poc.md#aka-and-midori) includes direct downloads and SHA-256 hashes. After the run, open `artifacts/official/comparison.html` to inspect the renders side by side.

**Why is Play disabled for Aka and Midori?** Neither original contains animation clips. The tests capture six poses per original, including a wink at 4× zoom and a pan with physics on and off. Three more captures use a separate copy with a test clip to check playback, pause and looping.

All 18 comparisons passed at 640 × 800 on desktop Chrome. For each capture, the test averages the absolute RGBA channel differences over pixels visible in either image. The table reports the highest of those averages on a 0–255 scale. Lower values indicate closer agreement with FNA.

| Model | Captures passed | Highest mean error | WebGL draws per neutral frame |
| --- | ---: | ---: | ---: |
| Aka | 9 / 9 | 0.744 | 94 |
| Midori | 9 / 9 | 0.768 | 101 |

See the [measurements and test environment](docs/webgl-poc.md#results-on-windows-x64) for frame timings, memory use, hardware and test limits.

## Desktop demos and tools

The original Windows x64 demos can display up to five puppets at once. Their ImGui controls include parameter sliders, animation playback, physics, a texture browser and a blend-mode test scene.

```sh
dotnet run --project samples/PaperDoll.Demo -- character.inx
dotnet run --project samples/PaperDoll.Demo -- character.inx --play Blink --set "Head:: Yaw-Pitch=0.5,0"
dotnet run --project samples/PaperDoll.Demo -- --test-scene
dotnet run --project samples/PaperDoll.Demo -c Release -- character.inx --bench
dotnet run --project samples/PaperDoll.Demo.MonoGame -- character.inx
dotnet run --project samples/PaperDoll.Demo.MonoGame -p:MonoGameBackend=WindowsDX -- character.inx
```

Replace `character.inx` with your own file and use animation and parameter names from its rig. The demos also accept `--screenshot <png>` with `--frames <n>`, `--no-physics`, `--no-atlas` and `--texture-scale <1|0.5|0.25|0.125>`.

The [command-line tool](src/PaperDoll.Tools) inspects models, reports unsupported data and replays regression snapshots.

```sh
dotnet run --project src/PaperDoll.Tools -- inspect character.inx --section params
dotnet run --project src/PaperDoll.Tools -- validate puppets/
```

### NuGet packages

The WebGL proof of concept builds from source. The existing packages cover the shared runtime and desktop renderers.

| Package | Contents |
| --- | --- |
| [`PaperDoll.Core`](https://www.nuget.org/packages/PaperDoll.Core) | Managed INP1 parser, parameter evaluation, mesh deformation, physics, animation and draw lists |
| [`PaperDoll.FNA`](https://www.nuget.org/packages/PaperDoll.FNA) | Renderer for [FNA](https://fna-xna.github.io/) 26.10 with texture atlases and batching |
| [`PaperDoll.MonoGame`](https://www.nuget.org/packages/PaperDoll.MonoGame) | Renderer for [MonoGame](https://monogame.net/) 3.8.6 with the HiDef profile on DesktopGL or WindowsDX |

### Quick look

In a desktop game, load the puppet once and create an instance for each copy on screen. See the [complete game example](docs/getting-started.md#a-puppet-on-screen) for graphics setup, placement and resource disposal.

```csharp
// Load once from the repository root.
var puppet = Puppet.Load("samples/PaperDoll.Demo.WebGL/wwwroot/mochi.inp");
var textures = new PuppetTextures(GraphicsDevice, puppet);
var renderer = new PuppetRenderer(GraphicsDevice);
var instance = puppet.CreateInstance();
instance.PlayAnimation("Float", loop: true);

// Run each frame with the elapsed time in seconds.
instance.Update(deltaSeconds);
renderer.Draw(instance, textures, placement);
```

### Building from source

The solution builds the shared runtime, desktop projects and tools. Use [the WebGL script](scripts/webgl.ps1) separately for the browser projects.

```sh
dotnet build PaperDoll.slnx -c Release
dotnet test --solution PaperDoll.slnx -c Release --no-build
dotnet pack src/PaperDoll.Core -c Release
```

The repository includes FNA source, Windows x64 native libraries, ImGui.NET and compiled desktop shaders. Rebuilding `PaperDoll.fx` requires fxc and mgfxc. Tests that need external puppets look in `.samples/` or the directory specified by `PAPERDOLL_SAMPLES`. See [desktop test notes](docs/webgl-poc.md#validation-on-windows-x64) for running test assemblies separately if the combined runner fails.

## Documentation

- [WebGL guide](docs/webgl-poc.md) covers NetWasm integration, rendering, deployment and validation.
- [Getting started](docs/getting-started.md) walks through loading and drawing a puppet in a desktop game.
- [API reference](docs/api.md) explains public types, lifetimes, threading and update order.
- [Features](docs/features.md) and [FAQ](docs/faq.md) describe the file format, runtime behaviour and common issues.
- [Design notes](docs/design/README.md) explain the implementation choices.

## Licence and credits

[PaperDoll](https://github.com/rathinosk/PaperDoll) was created by [Rathinosk](https://rathinosk.com). It reimplements the behaviour of [Inochi2D](https://github.com/Inochi2D/inochi2d) and [nijilive](https://github.com/nijigenerate/nijilive) in C#, with [nicxlive](https://github.com/nijigenerate/nicxlive) as a secondary reference.

PaperDoll and the included Mochi sample use the [BSD 2-Clause licence](LICENSE.md). See [attribution and third-party licences](docs/attribution.md) for upstream notices and NetWasm terms. The optional Aka and Midori models were designed and rigged by seagetch and are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
