# Working on PaperDoll

- Use the .NET 10 SDK selected by global.json. Keep dependency versions in Directory.Packages.props and warnings as errors. Follow the existing C# conventions and public API documentation.
- Keep parsing, animation, parameter merging, deformation, physics and ordering in PaperDoll.Core. Treat DrawItem spans as borrowed until the next instance update. Textures contain premultiplied RGBA.
- The desktop renderers share PaperDoll.FNA sources and PaperDoll.fx. Test both backends after changes to shared code. Keep browser APIs and NetWasm interop outside Core.
- Build with `dotnet build PaperDoll.slnx -c Release`, then run `dotnet test --solution PaperDoll.slnx -c Release --no-build`. Check skip reasons. Follow docs/webgl-poc.md for actual browser tests on changes affecting WebGL.
- Keep private puppets in .samples/ or PAPERDOLL_SAMPLES. Only distribute licensed fixtures with attribution. Preserve LICENSE.md and docs/attribution.md. Keep generated builds, screenshots and local SDKs out of commits.
