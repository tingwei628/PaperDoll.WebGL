using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;

const string cache = "artifacts/camera";
const string output = cache + "/vendor";
if (!File.Exists("PaperDoll.slnx")) throw new InvalidOperationException("Run at the PaperDoll checkout root.");
Directory.CreateDirectory(output + "/wasm");
using var http = new HttpClient();
async Task<string> Fetch(string file, string url, string sha)
{
    var path = Path.Combine(cache, file);
    var bytes = File.Exists(path) ? await File.ReadAllBytesAsync(path) : await http.GetByteArrayAsync(url);
    if (Convert.ToHexString(SHA256.HashData(bytes)) != sha)
        throw new InvalidDataException($"Checksum mismatch for {file}");
    if (!File.Exists(path)) await File.WriteAllBytesAsync(path, bytes);
    return path;
}

var archive = await Fetch("vision.tgz",
    "https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-0.10.21.tgz",
    "343736570F433C0100FFC360DBE70F09CC502A5FC573F5CD95954692EDC9CFDE");
var model = await Fetch("face_landmarker.task",
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    "64184E229B263107BC2B804C6625DB1341FF2BB731874B0BCC2FE6544E0BC9FF");
var licence = await Fetch("LICENSE.txt", "https://www.apache.org/licenses/LICENSE-2.0.txt",
    "CFC7749B96F63BD31C3C42B5C471BF756814053E847C10F3EB003417BC523D30");

HashSet<string> allowed = [
    "package/vision_bundle.mjs", "package/wasm/vision_wasm_internal.js",
    "package/wasm/vision_wasm_internal.wasm", "package/wasm/vision_wasm_nosimd_internal.js",
    "package/wasm/vision_wasm_nosimd_internal.wasm"
];
using var gzip = new GZipStream(File.OpenRead(archive), CompressionMode.Decompress);
using var tar = new TarReader(gzip);
while (tar.GetNextEntry() is { } entry)
{
    if (!allowed.Remove(entry.Name)) continue;
    using var stream = File.Create(Path.Combine(output, entry.Name["package/".Length..]));
    entry.DataStream!.CopyTo(stream);
}
if (allowed.Count > 0) throw new InvalidDataException("Incomplete vision package");
File.Copy(model, output + "/face_landmarker.task", true);
File.Copy(licence, output + "/LICENSE.txt", true);
File.WriteAllText(output + "/NOTICE.txt",
    "MediaPipe Tasks Vision 0.10.21 and Face Landmarker float16/1. Copyright The MediaPipe Authors. Apache-2.0. See LICENSE.txt and docs/camera.md.");
Console.WriteLine($"Verified camera assets staged at {output}");
