// Build analytical scenes with the same INP1 helpers as Core. Optionally render a desktop reference.
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using PaperDoll;
using PaperDoll.Fna;
using PaperDoll.Tests;

const int size = 512;
var output = Path.GetFullPath("artifacts/checks");
Directory.CreateDirectory(output);
var mochi = Puppet.Load("samples/PaperDoll.Demo.WebGL/wwwroot/mochi.inp");
var pose = mochi.CreateInstance();
var ribbon = pose.DrawList.Single(i => i.Node.Name == "Ribbons");
var rest = ribbon.Positions[^1];
pose.SetParameterValue(mochi.FindParameter("Sway")!, new(1, 0));
pose.Update(0);
if (ribbon.Positions[^1].X != rest.X + 54)
    throw new Exception("Unexpected Sway keyform.");
pose.ResetParameters();
pose.PlayAnimation("Float", loop: true);
pose.Update(.8f);
if (ribbon.Positions[^1] == rest)
    throw new Exception("Float did not move the ribbon.");

var cases = new List<string>();
foreach (var mode in Enum.GetValues<BlendMode>())
{
    int i = (int)mode, x = i % 5 * 100, y = i / 5 * 100;
    cases.Add(Quad(i + 10, 1, x, y, 100, 100, $", \"blend_mode\": \"{mode}\""));
}
cases.Add(Quad(40, 1, 400, 300, 100, 100,
    """, "tint":[0.5,1,1], "screenTint":[0.5,0,0], "opacity":0.5"""));
// Inclusion is textured, the hole is a mesh. The nested layer is half opaque.
cases.Add(Quad(41, 1, 50, 400, 400, 100, """, "enabled":false, "mask_threshold":0.25"""));
cases.Add(Quad(42, null, 200, 400, 100, 100));
const string include = """{"source":41,"mode":"Mask"}""";
const string exclude = """{"source":42,"mode":"DodgeMask"}""";
cases.Add($$"""
    { "type":"Composite","uuid":43,"opacity":0.5,"masks":[{{include}},{{exclude}}],
      "children":[{"type":"Composite","uuid":44,"children":[
          {{Quad(45, 2, 0, 400, 500, 100)}}
      ]}] }
    """);
// Written last, but sorted behind everything by Core.
cases.Add(Quad(2, 0, 0, 0, 500, 500, """, "zsort":10"""));
var scene = TestData.Puppet(string.Join(",", cases));
(byte, byte[])[] textures =
    [(0, TestData.Png(32, 32, Solid(24, 65, 118, 160))),
     (1, TestData.Tga(32, 32, Solid(112, 54, 17, 128), rle: true)),
     (0, TestData.Png(32, 32, Solid(255, 0, 0, 255)))];
var bytes = TestData.Inp(scene, textures);
File.WriteAllBytes(Path.Combine(output, "pixels.inx"), bytes);
var reversed = scene.Replace($"{include},{exclude}", $"{exclude},{include}");
File.WriteAllBytes(Path.Combine(output, "reversed.inp"), TestData.Inp(reversed, textures));
var pixels = Puppet.Load(bytes);
if (pixels.Issues.Count != 0)
    throw new Exception(string.Join("\n", pixels.Issues));

var point = TestData.Puppet(Quad(2, 0, 0, 0, 100, 100))
    .Replace("\"version\":", "\"preservePixels\": true, \"version\":");
File.WriteAllBytes(Path.Combine(output, "point.inp"),
    TestData.Inp(point, [(0, TestData.Png(2, 1, [255, 0, 0, 255, 0, 0, 255, 255]))]));

// A spring drives a two-axis parameter. Panning moves its anchor in scene space.
var spring = TestData.Puppet(Quad(2, 0, 0, 0, 100, 100) + """
    ,{"uuid":3,"type":"SimplePhysics","name":"Bob","param":100,"model_type":"spring_pendulum",
      "map_mode":"xy","length":100,"frequency":1,"angle_damping":0.5,"length_damping":0.5}
    """, """
    {"uuid":100,"name":"Swing","is_vec2":true,"min":[-1,-1],"max":[1,1],"defaults":[0,0],
     "axis_points":[[0,1],[0,1]],"bindings":[
        {"node":2,"param_name":"transform.t.x","values":[[-50,-50],[50,50]],"isSet":[[true,true],[true,true]]},
        {"node":2,"param_name":"transform.t.y","values":[[-50,50],[-50,50]],"isSet":[[true,true],[true,true]]}]}
    """);
File.WriteAllBytes(Path.Combine(output, "spring.inp"),
    TestData.Inp(spring, [(0, TestData.Png(32, 32, Solid(255, 255, 255, 255)))]));

if (args.Contains("--fna"))
{
    using var game = new Game();
    var manager = new GraphicsDeviceManager(game) { GraphicsProfile = GraphicsProfile.HiDef };
    ((IGraphicsDeviceManager)manager).CreateDevice();
    Render(game.GraphicsDevice, pixels, "pixels");
    Render(game.GraphicsDevice, mochi, "mochi");
    Render(game.GraphicsDevice, Puppet.Load(Path.Combine(output, "point.inp")), "point");
    if (args.Contains("--official"))
        OfficialModels.Run(game.GraphicsDevice);
}

static byte[] Solid(params byte[] color) => [.. Enumerable.Range(0, 32 * 32).SelectMany(_ => color)];

static string Quad(int id, int? slot, int x, int y, int w, int h, string extras = "") => $$"""
    { "uuid":{{id}},"type":"{{(slot.HasValue ? "Part" : "Mask")}}","name":"Q{{id}}",
      {{(slot.HasValue ? $"\"textures\":[{slot}]," : "")}}
      "mesh":{"verts":[{{x}},{{y}},{{x+w}},{{y}},{{x+w}},{{y+h}},{{x}},{{y+h}}],
              "uvs":[0,0,1,0,1,1,0,1],"indices":[0,1,2,0,2,3]}{{extras}} }
    """;

void Render(GraphicsDevice device, Puppet puppet, string name)
{
    using var target = new RenderTarget2D(device, size, size, false, SurfaceFormat.Color,
        DepthFormat.None, 0, RenderTargetUsage.PreserveContents);
    using var textures = new PuppetTextures(device, puppet, useAtlas: false);
    using var renderer = new PuppetRenderer(device);
    var instance = puppet.CreateInstance();
    var bounds = instance.Bounds;
    float scale = size * .78f / Math.Max(bounds.Size.X, bounds.Size.Y);
    var offset = new System.Numerics.Vector2(size / 2) - bounds.Center * scale;
    device.SetRenderTarget(target);
    device.Clear(Color.Transparent);
    renderer.Draw(instance, textures, Matrix.CreateScale(scale, scale, 1) * Matrix.CreateTranslation(offset.X, offset.Y, 0));
    device.SetRenderTarget(null);
    var data = new byte[size * size * 4];
    target.GetData(data);
    File.WriteAllBytes(Path.Combine(output, name + ".rgba"), data);
    using var stream = File.Create(Path.Combine(output, name + "-fna.png"));
    target.SaveAsPng(stream, size, size);
}
