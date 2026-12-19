using System.Numerics;
using System.Runtime.InteropServices.JavaScript;
using PaperDoll;
using PaperDoll.WebGL;

public static class Viewer
{
    private static PuppetInstance? _instance;
    private static PuppetRenderer? _renderer;
    private static PuppetBounds _bounds;

    [JSExport("load")]
    public static string Load(byte[] data)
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
        return puppet.Meta.Name ?? "Untitled";
    }

    [JSExport("frame")]
    public static void Frame(float seconds, int width, int height, float zoom, float panX, float panY)
    {
        if (_instance is not { } instance)
            return;
        instance.Update(seconds);
        float scale = PuppetRenderer.Fit(_bounds, width, height) * zoom;
        var offset = new Vector2(width * .5f + panX, height * .5f + panY) - _bounds.Center * scale;
        _renderer!.Draw(instance, width, height, scale, offset);
    }

    [JSExport("dispose")]
    public static void Dispose()
    {
        _renderer?.Dispose();
        _renderer = null;
        _instance = null;
    }
}
