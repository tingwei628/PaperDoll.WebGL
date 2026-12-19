# WebGL proof of concept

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

