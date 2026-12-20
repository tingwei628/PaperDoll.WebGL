using System.Numerics;
using System.Runtime.InteropServices.JavaScript;
using PaperDoll;
using PaperDoll.WebGL;

public static class Viewer
{
    private static PuppetInstance? _instance;
    private static PuppetRenderer? _renderer;
    private static PuppetBounds _bounds;
    private static AnimationPlayback? _playing;
    private static FaceControl? _face;

    [JSExport("supportsFace")]
    public static bool SupportsFace() => _instance is { } instance && new FaceControl(instance).Supported;

    [JSExport("beginFace")]
    public static void BeginFace()
    {
        EndFace();
        Stop();
        _face = new FaceControl(_instance!);
    }

    [JSExport("observeFace")]
    public static int ObserveFace(float[] values) => _face?.Observe(values) ?? -1;

    [JSExport("centerFace")]
    public static void CenterFace() => _face?.Calibrate();

    [JSExport("faceValue")]
    public static float FaceValue(int parameter) => _face?.Value(parameter) ?? 0;

    [JSExport("endFace")]
    public static void EndFace()
    {
        _face?.End();
        _face = null;
    }

    [JSImport("parameter", "viewer")]
    private static extern void Parameter(int id, string name, bool vec2,
        float minX, float maxX, float defaultX, float minY, float maxY, float defaultY);

    [JSImport("animation", "viewer")]
    private static extern void Animation(string name, float duration);

    [JSImport("issue", "viewer")]
    private static extern void Issue(string message);

    [JSExport("load")]
    public static string? Load(byte[] data)
    {
        try
        {
            return Open(data);
        }
        catch (Exception ex)
        {
            Issue(ex.Message);
            return null;
        }
    }

    private static string Open(byte[] data)
    {
        var puppet = Puppet.Load(data);
        var instance = puppet.CreateInstance();
        instance.Update(0);
        if (instance.Bounds.IsEmpty)
            throw new PuppetFormatException("No visible mesh in the initial pose.");

        Dispose();
        _renderer = new PuppetRenderer(puppet);
        _instance = instance;
        _bounds = instance.Bounds;
        foreach (var p in puppet.Parameters)
            Parameter(p.Index, p.Name, p.IsVec2, p.Min.X, p.Max.X, p.Defaults.X, p.Min.Y, p.Max.Y, p.Defaults.Y);
        foreach (var playback in instance.Animations)
            Animation(playback.Name, playback.Animation.Length * playback.Animation.Timestep);
        foreach (var issue in puppet.Issues)
            Issue(issue.ToString());
        foreach (var node in puppet.Nodes)
        {
            if (node is Part part && part.TextureSlots.Count(slot => slot.HasValue) > 1)
            {
                Issue("Only the first non-empty texture slot is rendered. Emission and lighting maps are unsupported.");
                break;
            }
        }
        return puppet.Meta.Name ?? string.Empty;
    }

    [JSExport("parameter")]
    public static void SetParameter(int id, float x, float y)
    {
        var instance = _instance!;
        // Paused Forced lanes still own their parameters. Hand control back to the sliders.
        Stop();
        instance.SetParameterValue(instance.Puppet.Parameters[id], new(x, y));
    }

    [JSExport("reset")]
    public static void Reset()
    {
        Stop();
        _instance!.ResetParameters();
        _instance.ResetPhysics();
    }

    [JSExport("physics")]
    public static void Physics(bool enabled) => _instance!.PhysicsEnabled = enabled;

    [JSExport("play")]
    public static void Play(string name, bool loop)
    {
        if (_playing?.Name != name)
            Stop();
        _playing = _instance!.PlayAnimation(name, loop);
    }

    [JSExport("pause")]
    public static void Pause() => _playing?.Pause();

    [JSExport("loop")]
    public static void Loop(bool enabled)
    {
        if (_playing is not null)
            _playing.IsLooping = enabled;
    }

    [JSExport("stop")]
    public static void Stop()
    {
        _playing?.Stop(immediate: true);
        _playing = null;
    }

    [JSExport("loaded")]
    public static bool Loaded() => _instance is not null;

    [JSExport("collections")]
    public static int Collections() => GC.CollectionCount(0);

    [JSExport("frame")]
    public static float Frame(float seconds, int width, int height, float zoom, float panX, float panY)
    {
        if (_instance is not { } instance)
            return -1;
        float scale = PuppetRenderer.Fit(_bounds, width, height) * zoom;
        instance.ScenePosition = new Vector2(panX, panY) / scale;
        _face?.Update(seconds);
        instance.Update(seconds);
        var offset = new Vector2(width * .5f + panX, height * .5f + panY) - _bounds.Center * scale;
        _renderer!.Draw(instance, width, height, scale, offset);
        return _playing is { IsRunning: true } ? _playing.Seconds : -1;
    }

    [JSExport("dispose")]
    public static void Dispose()
    {
        EndFace();
        _playing = null;
        _renderer?.Dispose();
        _renderer = null;
        _instance = null;
    }
}
