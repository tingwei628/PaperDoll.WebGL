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
uniform sampler2D backdrop;
uniform int blendMode;
uniform float threshold;
uniform bool shape;
uniform bool point;
uniform bool layer;

// Values match PaperDoll.BlendMode and PaperDoll.fx. Work on straight colors for f(s,d).
float hardLight(float s, float d) {
    return s <= .5 ? 2.*s*d : 1. - 2.*(1.-s)*(1.-d);
}
float blend(float s, float d) {
    switch (blendMode) {
        case 1: return s*d;
        case 2: return s + d - s*d;
        case 3: return hardLight(d, s);
        case 4: return min(s, d);
        case 5: return max(s, d);
        case 6: return d <= 0. ? 0. : s >= 1. ? 1. : min(1., d/(1.-s));
        case 9: return d >= 1. ? 1. : s <= 0. ? 0. : 1.-min(1., (1.-d)/s);
        case 10: return hardLight(s, d);
        case 11: {
            float curve = d <= .25 ? ((16.*d-12.)*d+4.)*d : sqrt(d);
            return s <= .5 ? d-(1.-2.*s)*d*(1.-d) : d+(2.*s-1.)*(curve-d);
        }
        case 12: return abs(d-s);
        default: return s+d-2.*s*d;
    }
}
void main() {
    vec4 t = texture(albedo, vUv);
    // A nearest sampler may round to the adjacent texel at extreme magnification.
    // Fetch the exact integer texel there and retain hardware mip selection for minification.
    if (point && !layer) {
        vec2 texel = vUv * vec2(textureSize(albedo, 0));
        vec2 dx = dFdx(texel), dy = dFdy(texel);
        if (max(dot(dx, dx), dot(dy, dy)) <= 1.)
            t = texelFetch(albedo, ivec2(floor(texel)), 0);
    }
    if (any(lessThan(vUv, vec2(0))) || any(greaterThan(vUv, vec2(1)))) t = vec4(0);
    if (threshold >= 0.) {
        if (!shape && t.a <= threshold) discard;
        color = vec4(1);
        return;
    }
    color = vec4(1. - (1. - t.rgb) * (1. - screenTint * t.a), t.a) * tint;
    if (blendMode != 0) {
        vec4 bg = texelFetch(backdrop, ivec2(gl_FragCoord.xy), 0);
        vec3 s = clamp(color.rgb / max(color.a, 1e-6), 0., 1.);
        vec3 d = clamp(bg.rgb / max(bg.a, 1e-6), 0., 1.);
        vec3 f = vec3(blend(s.r,d.r), blend(s.g,d.g), blend(s.b,d.b));
        color = vec4(f*color.a*bg.a + color.rgb*(1.-bg.a) + bg.rgb*(1.-color.a),
                     color.a + bg.a*(1.-color.a));
    }
}`;

export function createWebGL(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, stencil: true, antialias: false });
    if (!gl || !gl.getContextAttributes().stencil) throw Error('WebGL 2 with stencil is required.');
    const stats = { draws: 0, imports: 0, bytes: 0, resources: 0, copiedPixels: 0 };
    const meshes = [], textures = [], regions = [], cleanup = [];
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const layers = [];
    const quad = new Float32Array([-1,-1, 1,-1, 1,1, -1,1]);
    let program, u, depth, copy, white;
    let scaleX, scaleY, originX, originY;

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
            gl.uniform1i(u.backdrop, 1);
            white = image(1, 1, new Uint8Array([255, 255, 255, 255]));
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, white);
            gl.activeTexture(gl.TEXTURE0);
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

    function texture(slot, pixels, width, height, point) {
        // The sampling policy is shared by every slot of this puppet.
        gl.uniform1i(u.point, point);
        // Match TextureAtlas.Padding and align the first four 2x2 mip reductions with desktop.
        // WebGL zero-initializes the unused border. Keep legal edge-sized images loadable.
        const pad = 16;
        const size = n => Math.ceil(n / pad) * pad + 2 * pad;
        const w = size(width), h = size(height);
        if (w <= maxTextureSize && h <= maxTextureSize) {
            textures[slot] = image(w, h, null);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, pad, pad, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            regions[slot] = { sx: width / w, sy: height / h, tx: pad / w, ty: pad / h };
        } else {
            textures[slot] = image(width, height, pixels);
        }
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, point ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_LINEAR);
        if (point) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        stats.bytes = pixels.buffer.byteLength;
        check();
    }

    function mesh(id, slot, uv, indices) {
        const vao = own(gl.createVertexArray(), gl.deleteVertexArray);
        gl.bindVertexArray(vao);
        const positions = own(gl.createBuffer(), gl.deleteBuffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, positions);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        if (uv.length) {
            const region = regions[slot];
            if (region) {
                // Never modify a borrowed view into Core's mesh. Remap once, before the static upload.
                const mapped = new Float32Array(uv.length);
                for (let i = 0; i < uv.length; i += 2) {
                    mapped[i] = uv[i] * region.sx + region.tx;
                    mapped[i + 1] = uv[i + 1] * region.sy + region.ty;
                }
                uv = mapped;
            }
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
        stats.copiedPixels = 0;
        stats.imports = 1;
        // Map the same clip-space camera to bottom-left framebuffer coordinates for backdrop copies.
        scaleX = sx * width * .5;
        scaleY = sy * height * .5;
        originX = (tx + 1) * width * .5;
        originY = (ty + 1) * height * .5;
        depth = 0;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
        if (id >= 0) stats.bytes = xy.buffer.byteLength;
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
        stats.draws++;
    }

    function draw(id, slot, xy, mode, r, g, b, a, sr, sg, sb, masked) {
        if (masked) gl.enable(gl.STENCIL_TEST);
        else gl.disable(gl.STENCIL_TEST);
        gl.uniform1f(u.threshold, -1);
        gl.uniform1i(u.layer, id < 0);
        blend(mode, id < 0 ? null : xy);
        gl.uniform4f(u.tint, r, g, b, a);
        gl.uniform3f(u.screenTint, sr, sg, sb);
        if (id < 0) triangles(-1, layers[depth].color, quad);
        else triangles(id, textures[slot], xy);
    }

    // Clear both bits for inclusion masks, or start inside for dodge-only masks.
    function beginMask(include) {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(3);
        gl.clearStencil(include ? 0 : 1);
        gl.clear(gl.STENCIL_BUFFER_BIT);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        gl.colorMask(false, false, false, false);
        gl.uniform1i(u.layer, 0);
    }

    function mask(id, slot, xy, threshold, bit) {
        gl.stencilMask(bit);
        gl.stencilFunc(gl.ALWAYS, bit, bit);
        gl.uniform1f(u.threshold, threshold);
        gl.uniform1i(u.shape, slot < 0);
        triangles(id, slot < 0 ? white : textures[slot], xy);
    }

    function endMask() {
        gl.colorMask(true, true, true, true);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        gl.stencilFunc(gl.EQUAL, 1, 3);
    }

    // Reuse one full-resolution RGBA8 + stencil framebuffer per active nesting depth.
    function layer(begin) {
        if (!begin) {
            --depth;
            gl.bindFramebuffer(gl.FRAMEBUFFER, depth ? layers[depth - 1].fbo : null);
            return;
        }
        if (!meshes[-1]) mesh(-1, -1, new Float32Array([0,0, 1,0, 1,1, 0,1]), new Uint16Array([0,1,2, 0,2,3]));
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const target = layers[depth++] ??= {
            fbo: own(gl.createFramebuffer(), gl.deleteFramebuffer),
            stencil: own(gl.createRenderbuffer(), gl.deleteRenderbuffer),
            color: image(w, h, null)
        };
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
        if (target.w !== w || target.h !== h) {
            if (target.w !== undefined) {
                gl.bindTexture(gl.TEXTURE_2D, target.color);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            }
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.color, 0);
            gl.bindRenderbuffer(gl.RENDERBUFFER, target.stencil);
            gl.renderbufferStorage(gl.RENDERBUFFER, gl.STENCIL_INDEX8, w, h);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.STENCIL_ATTACHMENT, gl.RENDERBUFFER, target.stencil);
            if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                throw Error('Incomplete Composite framebuffer.');
            target.w = w;
            target.h = h;
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function blend(mode, xy) {
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.uniform1i(u.blendMode, 0);
        switch (mode) {
            case 0: return gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            case 7: return gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            case 8: return gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            case 14:
                gl.blendEquationSeparate(gl.FUNC_REVERSE_SUBTRACT, gl.FUNC_ADD);
                return gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
            case 15: return gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
            case 16: return gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
            case 17: return gl.blendFunc(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
            case 18: return gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        }
        if (mode < 1 || mode > 13) throw Error('Unknown blend mode ' + mode);
        gl.disable(gl.BLEND);
        gl.uniform1i(u.blendMode, mode);
        gl.activeTexture(gl.TEXTURE1);
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        copy ??= { texture: image(w, h, null), w, h };
        gl.bindTexture(gl.TEXTURE_2D, copy.texture);
        if (copy.w !== w || copy.h !== h) {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
            copy.w = w;
            copy.h = h;
        }
        // texelFetch reads only the destination pixel under the fragment. Parts therefore need
        // just their clipped draw rectangle, with a one-pixel guard for rasterization rounding.
        // A Composite is a full-screen quad.
        let x = 0, y = 0, right = w, top = h;
        if (xy) {
            let x0 = w, y0 = h, x1 = 0, y1 = 0;
            for (let i = 0; i < xy.length; i += 2) {
                const px = xy[i] * scaleX + originX, py = xy[i + 1] * scaleY + originY;
                x0 = Math.min(x0, px);
                y0 = Math.min(y0, py);
                x1 = Math.max(x1, px);
                y1 = Math.max(y1, py);
            }
            x = Math.max(0, Math.floor(x0) - 1);
            y = Math.max(0, Math.floor(y0) - 1);
            right = Math.min(w, Math.ceil(x1) + 1);
            top = Math.min(h, Math.ceil(y1) + 1);
        }
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x, y, x, y, right - x, top - y);
        stats.copiedPixels += (right - x) * (top - y);
        gl.activeTexture(gl.TEXTURE0);
    }

    function dispose() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.STENCIL_TEST);
        gl.colorMask(true, true, true, true);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindVertexArray(null);
        gl.useProgram(null);
        while (cleanup.length) cleanup.pop()();
        meshes.length = textures.length = regions.length = stats.resources = 0;
        delete meshes[-1];
        layers.length = 0;
        program = u = copy = white = null;
    }

    const imports = { initialize, frame, texture, mesh, draw, dispose, layer, beginMask, mask, endMask };
    for (const [name, call] of Object.entries(imports)) {
        imports[name] = (...args) => { stats.imports++; return call(...args); };
    }
    return { imports, stats, check };
}
