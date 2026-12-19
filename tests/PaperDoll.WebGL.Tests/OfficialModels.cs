using System.Buffers.Binary;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using PaperDoll;
using PaperDoll.Fna;
using PaperDoll.Tests;
using Vec = System.Numerics.Vector2;

// Optional local comparison against the default FNA atlas. Keep the originals out of the site.
internal static class OfficialModels
{
    private const int Width = 640, Height = 800;
    private const string Output = "artifacts/official/";
    private const string Head = "Head:: Yaw-Pitch", Blink = "Eye:: Right:: Blink";
    private const float Dt = 1f / 60;

    internal static void Run(GraphicsDevice device)
    {
        Directory.CreateDirectory(Output);
        Compare(device, "Aka", "DBF82FFB86D1C761BCA883AD37EC1C47487A447F8104290B459CE60AAEE81E0F");
        Compare(device, "Midori", "BFA33997DAD3B7B94BCA3A0DC61241FD5F2464ED9E3D28381BAFC8AD5FCC870A");
    }

    private static void Compare(GraphicsDevice device, string model, string sha256)
    {
        string path = Path.Combine(Environment.GetEnvironmentVariable("PAPERDOLL_SAMPLES") ?? ".samples",
            "inochi3d-samples", model + ".inx");
        byte[] original = File.ReadAllBytes(path);
        if (Convert.ToHexString(SHA256.HashData(original)) != sha256)
            throw new InvalidDataException($"Unexpected {model}.inx. Check the LFS file against docs/webgl-poc.md.");
        string prefix = Output + model + "-";
        var puppet = Puppet.Load(original);
        var instance = puppet.CreateInstance();
        instance.Update(0);
        var bounds = instance.Bounds;
        float fit = .78f * Math.Min(Width / bounds.Size.X, Height / bounds.Size.Y);
        using var target = new RenderTarget2D(device, Width, Height, false, SurfaceFormat.Color,
            DepthFormat.None, 0, RenderTargetUsage.PreserveContents);
        using var renderer = new PuppetRenderer(device);
        using var textures = new PuppetTextures(device, puppet);
        var activeTextures = textures;
        var commands = new List<object>();
        var pixels = new byte[Width * Height * 4];

        void Draw(PuppetTextures source, float dt, float zoom, float panX, float panY)
        {
            float scale = fit * zoom;
            instance.ScenePosition = new Vec(panX, panY) / scale;
            instance.Update(dt);
            var offset = new Vec(Width * .5f + panX, Height * .5f + panY) - bounds.Center * scale;
            device.SetRenderTarget(target);
            device.Clear(Color.Transparent);
            renderer.Draw(instance, source, Matrix.CreateScale(scale, scale, 1) *
                Matrix.CreateTranslation(offset.X, offset.Y, 0));
            device.SetRenderTarget(null);
        }

        AnimationPlayback? playback = null;
        void Frame(string? label, float dt = 0, float zoom = 1, float panX = 0, float panY = 0)
        {
            Draw(activeTextures, dt, zoom, panX, panY);
            commands.Add(new { dt, zoom, panX, panY, label, seconds = playback?.Seconds ?? -1 });
            if (label is null) return;
            target.GetData(pixels);
            File.WriteAllBytes(prefix + label + ".rgba", pixels);
            // PNG viewers expect straight alpha. Keep the raw comparison above premultiplied.
            for (int i = 0; i < pixels.Length; i += 4)
            {
                int a = pixels[i + 3];
                if (a is 0 or 255) continue;
                for (int c = i; c < i + 3; c++)
                    pixels[c] = (byte)Math.Min(255, (pixels[c] * 255 + a / 2) / a);
            }
            File.WriteAllBytes(prefix + label + "-fna.png", TestData.Png(Width, Height, pixels));
        }

        void Set(string name, float x, float y = 0)
        {
            var parameter = puppet.FindParameter(name)!;
            instance.SetParameterValue(parameter, new(x, y));
            commands.Add(new { parameter = name, x, y });
        }

        Frame("rest");
        // Same camera and time series with and without the pendulum solvers.
        foreach (bool physics in new[] { false, true })
        {
            instance.PhysicsEnabled = physics;
            instance.ResetParameters();
            instance.ResetPhysics();
            commands.Add(new { physics });
            Frame(null);
            for (int n = 1; n <= 18; ++n)
                Frame(n == 18 ? (physics ? "swing" : "still") : null, Dt,
                    panX: n < 12 ? 60 * MathF.Sin(n * MathF.PI / 12) : 0);
        }
        instance.PhysicsEnabled = false;
        instance.ResetParameters();
        instance.ResetPhysics();
        commands.Add(new { physics = false });
        Set(Head, .55f, -.35f);
        Set("Body:: Yaw-Pitch", -.25f, .15f);
        Set("Mouth:: Shape", .8f, .6f);
        Frame("turn");
        var eyes = instance.DrawList.Where(i => i.Node.Name.TrimEnd('\0').EndsWith(":: White", StringComparison.Ordinal))
            .SelectMany(i => i.Positions.ToArray()).ToArray();
        var center = (eyes.Aggregate(Vec.Min) + eyes.Aggregate(Vec.Max)) / 2;
        const float zoom = 4;
        var pan = (bounds.Center - center) * (fit * zoom);
        Frame("eyes", 0, zoom, pan.X, pan.Y);
        Set(Blink, 1);
        Frame("wink", 0, zoom, pan.X, pan.Y);

        // Measure update, draw and synchronous one-pixel readback on the same moving original rig.
        instance.PhysicsEnabled = true;
        instance.ResetParameters();
        instance.ResetPhysics();
        commands.Add(new { physics = true });
        Frame(null);
        const int warmup = 30, samples = 120;
        float[] motion = [.. Enumerable.Range(0, warmup + samples).Select(i => 35 * MathF.Sin(i * .1f))];
        var elapsed = new double[samples];
        var pixel = new Color[1];
        for (int n = 0; n < motion.Length; n++)
        {
            long start = Stopwatch.GetTimestamp();
            Draw(textures, Dt, 1, motion[n], 0);
            target.GetData(0, new Rectangle(0, 0, 1, 1), pixel, 0, 1);
            if (n >= warmup) elapsed[n - warmup] = Stopwatch.GetElapsedTime(start).TotalMilliseconds;
        }
        Array.Sort(elapsed);
        var fna = new { mean = elapsed.Average(), p95 = elapsed[samples * 95 / 100 - 1] };
        Console.WriteLine($"{model} FNA sync {fna.mean:F2} ms, p95 {fna.p95:F2} ms");

        // Neither original contains clips. Add lanes to a separate local probe only.
        byte[] probe = WithClip(original, puppet);
        File.WriteAllBytes(prefix + "probe.inx", probe);
        var animated = Puppet.Load(probe);
        instance = animated.CreateInstance();
        instance.Update(0);
        using var clipTextures = new PuppetTextures(device, animated);
        activeTextures = clipTextures;
        commands.Add(new { action = "probe" });
        instance.PhysicsEnabled = false;
        playback = instance.PlayAnimation("Probe", loop: true);
        for (int i = 1; i <= 15; i++) Frame(i == 15 ? "play" : null, Dt);
        commands.Add(new { action = "pause" });
        playback.Pause();
        Frame("paused", Dt);
        commands.Add(new { action = "resume" });
        playback = instance.PlayAnimation("Probe", loop: true);
        for (int i = 1; i <= 53; i++) Frame(i == 53 ? "loop" : null, Dt);
        if (playback.LoopCount != 1) throw new Exception("Probe did not loop once.");
        File.WriteAllText(prefix + "steps.json", JsonSerializer.Serialize(new
        {
            model, sha256, width = Width, height = Height, parameters = puppet.Parameters.Count,
            commands, fna, motion, warmup, dt = Dt
        }));
    }

    private static byte[] WithClip(byte[] input, Puppet puppet)
    {
        object Lane(string name, int target, float peak) => new
        {
            uuid = puppet.FindParameter(name)!.Uuid, target, interpolation = "Linear", merge_mode = "Forced",
            keyframes = new[] { new { frame = 0, value = 0f }, new { frame = 15, value = peak },
                new { frame = 45, value = 0f } }
        };
        int length = BinaryPrimitives.ReadInt32BigEndian(input.AsSpan(8));
        var root = JsonNode.Parse(input.AsSpan(12, length))!;
        root["animations"] = JsonSerializer.SerializeToNode(new
        {
            Probe = new { timestep = Dt, length = 60, animationWeight = 1,
                lanes = new[] { Lane(Head, 0, -.8f), Lane(Head, 1, .4f), Lane(Blink, 0, 1) } }
        });
        byte[] json = JsonSerializer.SerializeToUtf8Bytes(root);
        byte[] result = new byte[input.Length - length + json.Length];
        input.AsSpan(0, 8).CopyTo(result);
        BinaryPrimitives.WriteInt32BigEndian(result.AsSpan(8), json.Length);
        json.CopyTo(result, 12);
        input.AsSpan(12 + length).CopyTo(result.AsSpan(12 + json.Length));
        return result;
    }
}
