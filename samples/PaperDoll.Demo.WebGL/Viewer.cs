using System.Runtime.InteropServices.JavaScript;
using PaperDoll;

public static class Viewer
{
    [JSImport("upload", "viewer")]
    private static extern void Upload(ReadOnlySpan<byte> pixels, int width, int height);

    [JSExport("load")]
    public static string Load(byte[] data)
    {
        try
        {
            var puppet = Puppet.Load(data);
            using var stream = new MemoryStream(data);
            if (Puppet.Load(stream).Nodes.Count != puppet.Nodes.Count ||
                Puppet.Load("/mochi.inp").Nodes.Count != puppet.Nodes.Count)
                return "Load overload mismatch";
            var instance = puppet.CreateInstance();
            instance.Update(0.01f);
            var image = puppet.Textures[0].Decode();
            Upload(image.Rgba, image.Width, image.Height);
            return $"{puppet.Meta.Name} / {instance.DrawList.Count} draw items / {puppet.Textures.Count} textures / {GC.CollectionCount(0)} collections";
        }
        catch (Exception ex)
        {
            return ex.Message;
        }
    }
}
