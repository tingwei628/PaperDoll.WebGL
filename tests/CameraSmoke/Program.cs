using Microsoft.Playwright;
using PaperDoll;
using SkiaSharp;

const string output = "artifacts/camera/";
const string url = "http://127.0.0.1:5094/?model=Oriha.inp";
const int width = 480, height = 360;

static void Check(bool valid, string message)
{
    if (!valid) throw new InvalidDataException(message);
}

// Chromium file capture consumes YUV4MPEG2. Never open a physical device here.
static byte[] Frame(string? path)
{
    var data = new byte[width * height * 3 / 2];
    using var image = new SKBitmap(width, height);
    image.Erase(SKColors.Gray);
    if (path != null)
    {
        using var input = SKBitmap.Decode(path) ?? throw new FileNotFoundException(path);
        using var canvas = new SKCanvas(image);
        canvas.DrawBitmap(input, new SKRect(0, 0, width, height));
    }
    var pixels = image.Pixels;
    for (int i = 0; i < pixels.Length; i++)
    {
        int x = i % width, y = i / width;
        var p = pixels[i];
        int r = p.Red, g = p.Green, b = p.Blue;
        data[i] = (byte)(16 + ((66 * r + 129 * g + 25 * b + 128) >> 8));
        if ((x | y) % 2 != 0) continue;
        int uv = pixels.Length + y / 2 * (width / 2) + x / 2;
        data[uv] = (byte)(128 + ((-38 * r - 74 * g + 112 * b + 128) >> 8));
        data[uv + pixels.Length / 4] = (byte)(128 + ((112 * r - 94 * g - 18 * b + 128) >> 8));
    }
    return data;
}

var puppet = Puppet.Load("artifacts/webgl/Oriha.inp");
foreach (int fps in new[] { 15, 30, 60 }) CheckEyes(fps);

void CheckEyes(int fps)
{
    var model = puppet.CreateInstance();
    var control = new FaceControl(model);
    float Value(string name) => model.GetParameterValue(puppet.FindParameter(name)!).X;
    float[] sample = new float[34];
    sample[0] = sample[5] = sample[10] = sample[15] = 1;
    void Send(float left, float right, float gaze = 0, int count = 1)
    {
        sample[16] = left;
        sample[17] = right;
        sample[26] = sample[27] = Math.Max(0, gaze);
        sample[28] = sample[29] = Math.Max(0, -gaze);
        sample[30] = sample[31] = Math.Abs(gaze);
        for (int i = 0; i < count; i++)
        {
            control.Observe(sample);
            for (int j = 0; j < 60 / fps; j++) control.Update(1f / 60);
        }
    }
    Send(.05f, .09f, count: 15);
    float minOpen = 1, maxDrift = 0;
    for (int i = 0; i < 45; i++)
    {
        // Small variations around two distinct open-eye baselines and one bad score.
        Send(i == 19 ? .71f : i % 2 == 0 ? .15f : .03f, i % 2 == 0 ? .07f : .20f,
            i % 2 == 0 ? .067f : -.067f);
        minOpen = Math.Min(minOpen, Math.Min(Value("EyeOpenLeft"), Value("EyeOpenRight")));
        maxDrift = Math.Max(maxDrift, Math.Max(Math.Abs(Value("EyeLookX")), Math.Abs(Value("EyeLookY"))));
    }
    Console.WriteLine($"Eyes at {fps} Hz. Min openness {minOpen:F3}, max gaze drift {maxDrift:F3}");
    Check(minOpen > .995f && maxDrift < .005f, "Open eye jitter or gaze drift");
    Send(.05f, .09f, .4f, fps);
    float x = Value("EyeLookX"), y = Value("EyeLookY");
    Check(x > .5f && y > .5f, "Intentional gaze movement suppressed");
    Send(.05f, .09f, -.9f);
    Check(Math.Abs(Value("EyeLookX") - x) < .01f && Math.Abs(Value("EyeLookY") - y) < .01f,
        "Single bad gaze sample moved the pupils");
    Send(.05f, .09f, .4f, 2);
    Send(.86f, .89f, -.9f, Math.Max(1, fps / 15));
    Check(Value("EyeOpenLeft") < .1f && Value("EyeOpenRight") < .1f, "Missed short bilateral blink");
    Check(Math.Abs(Value("EyeLookX") - x) < .01f && Math.Abs(Value("EyeLookY") - y) < .01f,
        "Blink moved the pupils");
    Send(.05f, .09f, count: fps / 2);
    Check(Value("EyeOpenLeft") > .99f && Value("EyeOpenRight") > .99f, "Lids did not reopen");
    Send(.05f, .86f, count: fps / 3);
    Check(Value("EyeOpenLeft") > .99f && Value("EyeOpenRight") < .01f, "Right wink");
    Send(.05f, .09f, count: fps / 3);
    Send(.40f, .40f, count: fps / 3);
    Check(Value("EyeOpenLeft") is > .2f and < .8f && Value("EyeOpenRight") is > .2f and < .8f,
        "Sustained partial closure should remain expressive");
    control.Calibrate();
    Send(.09f, .09f, count: 15 + fps / 3);
    Check(Value("EyeOpenLeft") > .99f && Value("EyeOpenRight") > .99f, "Stale blink after calibration");
    Send(.85f, .09f, count: fps / 3);
    control.Observe([]);
    for (int i = 0; i < 90; i++) control.Update(1f / 60);
    Send(.09f, .09f);
    Check(Value("EyeOpenLeft") > .99f, "Old wink replayed on face recovery");
    control.End();
}

var instance = puppet.CreateInstance();
var face = new FaceControl(instance);
float Read(string name) => instance.GetParameterValue(puppet.FindParameter(name)!).X;
Check(face.Supported, "No face parameters");
float[] signal = new float[34];
signal[0] = signal[5] = signal[10] = signal[15] = 1;
void HoldPose(int frames)
{
    for (int i = 0; i < frames; i++)
    {
        Check(face.Observe(signal) == 100, "Calibration did not complete");
        face.Update(1f / 60);
        face.Update(1f / 60);
    }
}
for (int i = 0; i < 15; i++) face.Observe(signal);
signal[26] = .8f;
HoldPose(10);
signal[16] = signal[18] = .8f;
signal[26] = 0;
signal[1] = -.3f;
HoldPose(5);
Check(Read("EyeOpenLeft") < .01f && Read("EyeOpenRight") == 1 && Read("EyeLookX") > .5f &&
    Read("MouthOpen") > .9f && Read("HeadAngleZ") < -.6f, "Tracking mapping");
face.Observe([]);
for (int i = 0; i < 90; i++) face.Update(1f / 60);
Check(Read("MouthOpen") < .01f && Read("EyeOpenLeft") > .99f, "Tracking dropout");
face.End();
Check(Read("MouthOpen") == 0, "Host restore");

string source = Path.GetFullPath(output + "capture.y4m");
using (var file = File.Create(source))
{
    file.Write("YUV4MPEG2 W480 H360 F15:1 Ip A1:1 C420jpeg\n"u8);
    foreach (var path in new[] { output + "neutral.png", output + "laugh.png", null })
    {
        var frame = Frame(path);
        for (int i = 0; i < 60; i++)
        {
            file.Write("FRAME\n"u8);
            file.Write(frame);
        }
    }
}
using var pw = await Playwright.CreateAsync();
await using var browser = await pw.Chromium.LaunchAsync(new()
{
    Channel = "chrome",
    Args = ["--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + source, "--enable-unsafe-swiftshader"]
});
var context = await browser.NewContextAsync(new() { ViewportSize = new() { Width = 1280, Height = 1000 } });
var page = await context.NewPageAsync();
var errors = new List<string>();
page.Console += (_, msg) => { if (msg.Type != "debug") Console.WriteLine(msg.Text); };
page.PageError += (_, error) => errors.Add(error);
page.Response += (_, r) => { if (r.Status >= 400) errors.Add(r.Url); };
page.Request += (_, r) =>
{
    const string origin = "http://127.0.0.1:5094/";
    bool local = r.Url.StartsWith(origin, StringComparison.Ordinal) ||
        r.Url.StartsWith("blob:" + origin, StringComparison.Ordinal);
    if (r.Method != "GET" || !local) errors.Add(r.Method + " " + r.Url);
};
var status = page.Locator("#tracking-status");
var camera = page.Locator("#camera");
var preview = page.Locator("#preview");
var show = page.Locator("#show-preview");
var mouth = page.GetByLabel("MouthOpen", new() { Exact = true });
var roll = page.GetByLabel("HeadAngleZ", new() { Exact = true });
await page.GotoAsync(url);
await camera.WaitForAsync(new() { Timeout = 15000 });
await Assertions.Expect(page.Locator("#metrics")).ToContainTextAsync("FPS");
await page.ScreenshotAsync(new() { Path = output + "ready.png" });
Check(await page.Locator("#play").InnerTextAsync() == "Pause", "Idle not active");
await context.GrantPermissionsAsync([], new() { Origin = "http://127.0.0.1:5094" });
await camera.ClickAsync();
await Assertions.Expect(status).ToContainTextAsync("denied");
await Assertions.Expect(preview).ToBeHiddenAsync();
Console.WriteLine("Denied permission handled");
await context.GrantPermissionsAsync(["camera"], new() { Origin = "http://127.0.0.1:5094" });
await camera.ClickAsync();
await Assertions.Expect(preview).ToBeVisibleAsync();
await Assertions.Expect(show).ToBeCheckedAsync();
await Assertions.Expect(preview).ToHaveCSSAsync("transform", "matrix(-1, 0, 0, 1, 0, 0)");
bool calibrated = false, laugh = false, lost = false;
string previous = "";
try
{
    var clock = System.Diagnostics.Stopwatch.StartNew();
    while (clock.Elapsed.TotalSeconds < 28)
    {
        string message = await status.InnerTextAsync();
        if (message != previous) Console.WriteLine(message);
        previous = message;
        if (await camera.InnerTextAsync() == "Start camera") throw new Exception(message);
        if (message.StartsWith("Tracking"))
        {
            if (!calibrated)
            {
                calibrated = true;
                await page.ScreenshotAsync(new() { Path = output + "centered.png" });
                await show.UncheckAsync();
                await Assertions.Expect(preview).ToBeHiddenAsync();
                await Assertions.Expect(status).ToContainTextAsync("Tracking");
                await show.CheckAsync();
                await Assertions.Expect(preview).ToBeVisibleAsync();
                await page.Locator("#center").ClickAsync();
            }
            else if (!laugh && float.Parse(await mouth.InputValueAsync(), System.Globalization.CultureInfo.InvariantCulture) > .5f
                    && float.Parse(await roll.InputValueAsync(), System.Globalization.CultureInfo.InvariantCulture) < -.21f)
            {
                laugh = true;
                await page.WaitForTimeoutAsync(280);
                Console.WriteLine($"Laugh detected. Mouth {await mouth.InputValueAsync()} roll {await roll.InputValueAsync()}");
                await page.ScreenshotAsync(new() { Path = output + "tracking.png" });
            }
        }
        if (laugh && message.StartsWith("No face") && float.Parse(await mouth.InputValueAsync(), System.Globalization.CultureInfo.InvariantCulture) < .04f)
        {
            lost = true;
            await page.ScreenshotAsync(new() { Path = output + "lost.png" });
            break;
        }
        await page.WaitForTimeoutAsync(100);
    }
    Check(calibrated && laugh && lost, $"Tracking incomplete. Centered {calibrated}, laugh {laugh}, lost {lost}");
    using var centered = SKBitmap.Decode(output + "centered.png");
    using var moving = SKBitmap.Decode(output + "tracking.png");
    int changed = 0;
    for (int y = 350; y < 520; y++)
    for (int x = 380; x < 580; x++)
        if (Math.Abs(centered.GetPixel(x, y).Green - moving.GetPixel(x, y).Green) > 32)
            changed++;
    Check(changed > 2000, "Face did not visibly move on WebGL canvas");
    Console.WriteLine($"Changed {changed} rendered face pixels.");
    await camera.ClickAsync();
    Check(await preview.IsHiddenAsync() && await page.Locator("#play").InnerTextAsync() == "Pause",
        "Preview or animation state not restored");
    await camera.ClickAsync();
    await Assertions.Expect(camera).ToHaveTextAsync("Stop camera");
    await Assertions.Expect(preview).ToBeVisibleAsync();
    await page.SetViewportSizeAsync(390, 844);
    await Assertions.Expect(preview).ToBeInViewportAsync(new() { Ratio = 1 });
    await Assertions.Expect(page.Locator("canvas")).ToBeInViewportAsync(new() { Ratio = 1 });
    await page.ScreenshotAsync(new() { Path = output + "mobile-preview.png" });
    await page.Locator("#sample").ClickAsync();
    await Assertions.Expect(camera).ToHaveTextAsync("Start camera");
    await Assertions.Expect(preview).ToBeHiddenAsync();
    Check(errors.Count == 0, string.Join("\n", errors));
    Console.WriteLine("Camera smoke passed");
}
catch
{
    Console.WriteLine(string.Join("\n", errors));
    await page.ScreenshotAsync(new() { Path = output + "failure.png" });
    throw;
}
