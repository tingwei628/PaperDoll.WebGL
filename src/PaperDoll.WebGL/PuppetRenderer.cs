using System.Numerics;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.JavaScript;

namespace PaperDoll.WebGL;

/// <summary>Draws one puppet at a time on a dedicated WebGL 2 canvas. Dispose before reusing the host.</summary>
public sealed class PuppetRenderer : IDisposable
{
    private readonly Puppet _puppet;
    private readonly Dictionary<Drawable, int> _meshes = [];
    private bool _disposed;

    public PuppetRenderer(Puppet puppet)
    {
        _puppet = puppet;
        Gl.Initialize();
        try
        {
            foreach (var texture in puppet.Textures)
            {
                if (texture.IsEmpty)
                    continue;
                var image = texture.Decode();
                Gl.Texture(texture.Index, image.Rgba, image.Width, image.Height, puppet.Meta.PreservePixels);
            }
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    /// <summary>Fit the initial bounds, keeping the camera stationary as the pose changes.</summary>
    public static float Fit(PuppetBounds bounds, int width, int height) =>
        bounds.IsEmpty ? 1 : 0.78f * Math.Min(width / bounds.Size.X, height / bounds.Size.Y);

    /// <summary>Map puppet pixels to the drawing buffer, then consume Core's back-to-front passes.</summary>
    public void Draw(PuppetInstance instance, int width, int height, float scale, Vector2 offset)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (instance.Puppet != _puppet)
            throw new ArgumentException("Instance belongs to another puppet.", nameof(instance));
        if (width <= 0 || height <= 0 || !float.IsFinite(scale) || scale <= 0)
            throw new ArgumentOutOfRangeException(nameof(scale), "Invalid viewport or zoom.");

        // Match FNA's PixelShift on puppet geometry, including masks. Layer blits stay pixel-aligned.
        offset -= new Vector2(.25f);
        Gl.Frame(width, height, 2 * scale / width, -2 * scale / height,
            2 * offset.X / width - 1, 1 - 2 * offset.Y / height);

        var items = instance.DrawList;
        IReadOnlyList<DrawMask>? stencil = null;
        for (int i = 0; i < items.Count; ++i)
        {
            var item = items[i];
            if (item.Kind == DrawItemKind.BeginComposite)
            {
                stencil = null;
                Gl.Layer(true);
                continue;
            }

            int mesh = -1;
            if (item.Kind == DrawItemKind.EndComposite)
            {
                stencil = null;
                Gl.Layer(false);
                if (item.BlendMode == BlendMode.DestinationIn)
                    throw new NotSupportedException("DestinationIn on a Composite requires bounded layers.");
            }
            else
            {
                if (item.Texture is not int slot || _puppet.Textures[slot].IsEmpty ||
                    item.Opacity <= 0 || item.Indices.IsEmpty)
                    continue;
                mesh = Mesh(item.Part!, slot, item.Uvs, item.Indices);
            }

            bool masked = item.Masks.Count != 0;
            if (masked && !SameMasks(stencil, item.Masks))
            {
                ApplyMasks(item.Masks);
                stencil = item.Masks;
            }

            var tint = item.Tint * item.Opacity;
            var screen = item.ScreenTint;
            Gl.Draw(mesh, item.Texture ?? -1, Floats(item.Positions), (int)item.BlendMode,
                tint.X, tint.Y, tint.Z, item.Opacity, screen.X, screen.Y, screen.Z, masked);
        }
    }

    // A source is immutable until the next instance update. Only mask passes write stencil.
    private static bool SameMasks(IReadOnlyList<DrawMask>? previous, IReadOnlyList<DrawMask> current)
    {
        if (previous is null || previous.Count != current.Count) return false;
        for (int i = 0; i < current.Count; i++)
            if (previous[i] != current[i]) return false;
        return true;
    }

    private void ApplyMasks(IReadOnlyList<DrawMask> masks)
    {
        bool include = false;
        for (int i = 0; i < masks.Count; ++i)
            include |= masks[i].Mode == MaskingMode.Mask;

        // Clear to included for dodge-only lists. Stencil bit 0 is inclusion, bit 1 exclusion.
        Gl.BeginMask(include);
        for (int i = 0; i < masks.Count; ++i)
        {
            var mask = masks[i];
            var source = mask.Source;
            if (source.Indices.IsEmpty || (!source.IsShape &&
                (source.Texture is not int slot || _puppet.Textures[slot].IsEmpty)))
                continue;
            int mesh = Mesh(source.Node, source.Texture ?? -1, source.Uvs, source.Indices);
            Gl.Mask(mesh, source.Texture ?? -1, Floats(source.Positions), source.Threshold,
                mask.Mode == MaskingMode.Mask ? 1 : 2);
        }
        Gl.EndMask();
    }

    // A mask and a visible Part can share topology, but positions belong to the current instance.
    private int Mesh(Drawable node, int slot, ReadOnlySpan<Vector2> uvs, ReadOnlySpan<ushort> indices)
    {
        if (_meshes.TryGetValue(node, out int id))
            return id;

        int count = node.Mesh.Vertices.Length;
        if ((node is Part && uvs.Length != count) || indices.Length % 3 != 0)
            throw new PuppetFormatException($"Invalid UV or triangle count on {node.Name}.");
        foreach (ushort index in indices)
            if (index >= count)
                throw new PuppetFormatException($"Invalid vertex index on {node.Name}.");

        id = _meshes.Count;
        Gl.Mesh(id, slot, Floats(uvs), indices);
        _meshes.Add(node, id);
        return id;
    }

    private static ReadOnlySpan<float> Floats(ReadOnlySpan<Vector2> values) =>
        MemoryMarshal.Cast<Vector2, float>(values);

    public void Dispose()
    {
        if (_disposed)
            return;
        _disposed = true;
        Gl.Dispose();
    }
}

internal static class Gl
{
    private const string Module = "paperdoll.gl";

    [JSImport("initialize", Module)]
    internal static extern void Initialize();

    [JSImport("texture", Module)]
    internal static extern void Texture(int slot, ReadOnlySpan<byte> pixels, int width, int height, bool point);

    [JSImport("mesh", Module)]
    internal static extern void Mesh(int id, int slot, ReadOnlySpan<float> uv, ReadOnlySpan<ushort> indices);

    [JSImport("frame", Module)]
    internal static extern void Frame(int width, int height, float sx, float sy, float tx, float ty);

    [JSImport("layer", Module)]
    internal static extern void Layer(bool begin);

    [JSImport("beginMask", Module)]
    internal static extern void BeginMask(bool include);

    [JSImport("mask", Module)]
    internal static extern void Mask(int mesh, int texture, ReadOnlySpan<float> xy, float threshold, int bit);

    [JSImport("endMask", Module)]
    internal static extern void EndMask();

    [JSImport("draw", Module)]
    internal static extern void Draw(int mesh, int texture, ReadOnlySpan<float> xy, int blend,
        float r, float g, float b, float a, float sr, float sg, float sb, bool masked);

    [JSImport("dispose", Module)]
    internal static extern void Dispose();
}
