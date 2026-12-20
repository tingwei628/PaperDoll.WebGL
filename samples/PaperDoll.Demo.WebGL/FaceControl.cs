using System.Numerics;
using PaperDoll;

// A single camera owns the named 1D host parameters until End. Core still owns physics.
internal sealed class FaceControl
{
    private static readonly string[] Names =
    [
        "HeadAngleX", "HeadAngleY", "HeadAngleZ", "EyeOpenLeft", "EyeOpenRight",
        "MouthOpen", "MouthSmile", "BrowLeft", "BrowRight", "EyeLookX", "EyeLookY", "Breath"
    ];

    private readonly PuppetInstance _instance;
    private readonly Parameter?[] _parameters = new Parameter?[Names.Length];
    private readonly Vector2[] _saved = new Vector2[Names.Length];
    private readonly float[] _target = new float[Names.Length];
    private readonly float[] _neutral = new float[Names.Length];
    private readonly float[] _current = new float[Names.Length];
    private Lid _left, _right;
    private History _gazeX, _gazeY;
    private Vector2 _gaze;
    private int _samples;
    private const int Required = 15;
    private const float Timeout = .32f;
    private float _age = 10;
    private float _seconds;

    public FaceControl(PuppetInstance instance)
    {
        _instance = instance;
        for (var i = 0; i < Names.Length; i++)
        {
            var p = instance.Puppet.FindParameter(Names[i]);
            if (p == null || p.IsVec2 || p.PhysicsDriver != null)
                continue;
            _parameters[i] = p;
            _saved[i] = instance.GetParameterValue(p);
            _current[i] = _target[i] = p.Defaults.X;
            if (i != 11) Supported = true;
        }
    }

    public bool Supported { get; }

    public void Calibrate()
    {
        _samples = 0;
        _age = 10;
        ResetEyes();
        Array.Clear(_neutral);
    }

    public void End()
    {
        for (var i = 0; i < Names.Length; i++)
            if (_parameters[i] is { } p)
                _instance.SetParameterValue(p, _saved[i]);
    }

    private static float Scale(float x, float gain, float deadZone)
    {
        var amount = MathF.Max(0, MathF.Abs(x) - deadZone) * gain;
        return Math.Clamp(x < 0 ? -amount : amount, -1f, 1f);
    }

    // One sample per camera frame, independent of the render rate.
    private struct History
    {
        private float _older, _last;

        public float Median(float value)
        {
            float median = Math.Clamp(value, MathF.Min(_older, _last), MathF.Max(_older, _last));
            _older = _last;
            _last = value;
            return median;
        }
    }

    private struct Lid
    {
        private History _history;
        private bool _closing;

        public float Openness(float closure, bool blink)
        {
            // A clear bilateral blink can last just one camera frame.
            float median = _history.Median(closure);
            float level = blink ? closure : median;
            _closing = level > (_closing ? .17f : .32f);
            if (!_closing) return 1;
            float t = Math.Clamp((level - .17f) / .76f, 0, 1);
            return 1 - t * t * (3 - 2 * t);
        }
    }

    private void ResetEyes()
    {
        _left = _right = default;
        _gazeX = _gazeY = default;
        _gaze = default;
    }

    private void ObserveEyes()
    {
        float Closure(int i) => Math.Clamp((_target[i] - _neutral[i]) / MathF.Max(.38f, .68f - _neutral[i]), 0, 1);
        float left = Closure(3), right = Closure(4);
        bool blink = MathF.Min(left, right) >= .78f;
        _target[3] = _left.Openness(left, blink);
        _target[4] = _right.Openness(right, blink);
        // A lid crossing the iris can register as a large change of gaze.
        if (MathF.Max(left, right) < .5f && MathF.Min(_target[3], _target[4]) > .5f)
            _gaze = new Vector2(_gazeX.Median(Scale(_target[9] - _neutral[9], 1.8f, .075f)),
                _gazeY.Median(Scale(_target[10] - _neutral[10], 1.8f, .075f)));
        _target[9] = _gaze.X;
        _target[10] = _gaze.Y;
    }

    // Column-major MediaPipe face transform followed by named blendshapes from the worker.
    // Mirror horizontal movement for a selfie view. Left and Right are screen sides.
    public int Observe(float[] v)
    {
        if (v.Length != 34 || v.Any(x => !float.IsFinite(x)))
        {
            if (_samples < Required) Calibrate();
            return -1;
        }
        if (_age >= Timeout) ResetEyes();
        _age = 0;
        _target[0] = -MathF.Atan2(v[8], v[10]);
        _target[1] = -MathF.Asin(Math.Clamp(v[9], -1f, 1f));
        _target[2] = MathF.Atan2(v[1], v[0]);
        _target[3] = v[16];
        _target[4] = v[17];
        _target[5] = v[18];
        _target[6] = (v[19] + v[20]) * .5f;
        _target[7] = v[21] + v[23] * .5f - v[24];
        _target[8] = v[22] + v[23] * .5f - v[25];
        _target[9] = (v[26] + v[27] - v[28] - v[29]) * .5f;
        _target[10] = (v[30] + v[31] - v[32] - v[33]) * .5f;
        if (_samples < Required)
        {
            if (v[16] > .45f || v[17] > .45f || v[18] > .28f)
            {
                Calibrate();
                return 0;
            }
            _samples++;
            for (var i = 0; i < 11; i++)
                _neutral[i] += (_target[i] - _neutral[i]) / _samples;
        }
        if (_samples < Required) return _samples * 100 / Required;
        ObserveEyes();
        for (var i = 0; i < 9; i++)
        {
            if (i is 3 or 4) continue;
            var delta = _target[i] - _neutral[i];
            _target[i] = i switch
            {
                0 => Scale(delta, 1.95f, .016f),
                1 => Scale(delta, 2.5f, .02f),
                2 => Scale(delta, 2.8f, .02f),
                5 => MathF.Max(0, Scale(delta, 1.85f, .018f)),
                6 => Scale(delta, 1.45f, .035f),
                _ => Scale(delta, 1.8f, .05f)
            };
        }
        return 100;
    }

    public void Update(float dt)
    {
        _seconds += dt;
        _age += dt;
        var live = _samples == Required && _age < Timeout;
        for (var i = 0; i < Names.Length; i++)
        {
            if (_parameters[i] is not { } p) continue;
            float goal = live ? _target[i] : p.Defaults.X;
            if (i == 11) goal = .5f - .5f * MathF.Cos(_seconds * 1.8f);
            float rate = !live ? 6 : i switch
            {
                3 or 4 => goal < .2f ? 40 : 24,
                5 => 30,
                9 or 10 => 12,
                _ => 14
            };
            _current[i] += (goal - _current[i]) * (1 - MathF.Exp(-rate * dt));
            _instance.SetParameterValue(p, new Vector2(Math.Clamp(_current[i], p.Min.X, p.Max.X), 0));
        }
    }

    public float Value(int index) => _instance.GetParameterValue(_instance.Puppet.Parameters[index]).X;
}
