// All typed views passed by NetWasm are borrowed only for the duration of an import.
const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec2 uv;
uniform vec4 camera;
uniform bool layer;
out vec2 vUv;
void main() {
    gl_Position = vec4(layer ? position : position * camera.xy + camera.zw, 0., 1.);
    vUv = uv;
}`;

const fragment = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 color;
uniform sampler2D albedo;
uniform vec4 tint;
uniform vec3 screenTint;
void main() {
    vec4 t = texture(albedo, vUv);
    if (any(lessThan(vUv, vec2(0))) || any(greaterThan(vUv, vec2(1)))) t = vec4(0);
    color = vec4(1. - (1. - t.rgb) * (1. - screenTint * t.a), t.a) * tint;
}`;

export function createWebGL(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, stencil: true, antialias: false });
    if (!gl || !gl.getContextAttributes().stencil) throw Error('WebGL 2 with stencil is required.');
    const stats = { draws: 0, imports: 0, bytes: 0, resources: 0 };
    const meshes = [], textures = [], cleanup = [];
    let program, u;

    function check() {
        const error = gl.getError();
        if (error !== gl.NO_ERROR || gl.isContextLost()) throw Error('WebGL error 0x' + error.toString(16));
    }

    function own(object, release) {
        if (!object) throw Error('WebGL allocation failed.');
        cleanup.push(() => release.call(gl, object));
        stats.resources++;
        return object;
    }

    function initialize() {
        if (program) throw Error('Dispose the previous renderer first.');
        try {
            program = own(gl.createProgram(), gl.deleteProgram);
            for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
                const shader = own(gl.createShader(type), gl.deleteShader);
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
                gl.attachShader(program, shader);
            }
            gl.linkProgram(program);
            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
            gl.useProgram(program);
            u = {};
            for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
                const { name } = gl.getActiveUniform(program, i);
                u[name] = gl.getUniformLocation(program, name);
            }
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.disable(gl.DITHER);
            check();
        } catch (error) {
            dispose();
            throw error;
        }
    }

    function image(width, height, pixels) {
        const texture = own(gl.createTexture(), gl.deleteTexture);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return texture;
    }

    function texture(slot, pixels, width, height) {
        textures[slot] = image(width, height, pixels);
        stats.bytes = pixels.buffer.byteLength;
        check();
    }

    function mesh(id, uv, indices) {
        const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
        gl.bindVertexArray(vao);
        const positions = own(gl.createBuffer(), gl.deleteBuffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, positions);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        if (uv.length) {
            gl.bindBuffer(gl.ARRAY_BUFFER, own(gl.createBuffer(), gl.deleteBuffer));
            gl.bufferData(gl.ARRAY_BUFFER, uv, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(1);
            gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, own(gl.createBuffer(), gl.deleteBuffer));
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        meshes[id] = { vao, positions, count: indices.length };
    }

    function frame(width, height, sx, sy, tx, ty) {
        stats.draws = 0;
        stats.imports = 1;
        gl.viewport(0, 0, width, height);
        gl.uniform4f(u.camera, sx, sy, tx, ty);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function triangles(id, texture, xy) {
        const m = meshes[id];
        gl.bindVertexArray(m.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, m.positions);
        gl.bufferData(gl.ARRAY_BUFFER, xy, gl.STREAM_DRAW);
        stats.bytes = xy.buffer.byteLength;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
        stats.draws++;
    }

    function draw(id, slot, xy, mode, r, g, b, a, sr, sg, sb) {
        if (mode !== 0) throw Error('Unsupported blend mode ' + mode);
        gl.uniform4f(u.tint, r, g, b, a);
        gl.uniform3f(u.screenTint, sr, sg, sb);
        triangles(id, textures[slot], xy);
    }

    function dispose() {
        gl.bindVertexArray(null);
        gl.useProgram(null);
        while (cleanup.length) cleanup.pop()();
        meshes.length = textures.length = stats.resources = 0;
        program = null;
    }

    function unsupported() { throw Error('Masks and layers are unavailable'); }
    const imports = { initialize, frame, texture, mesh, draw, dispose,
        layer: unsupported, beginMask: unsupported, mask: unsupported, endMask: unsupported };
    for (const [name, call] of Object.entries(imports)) {
        imports[name] = (...args) => { stats.imports++; return call(...args); };
    }
    return { imports, stats, check };
}
