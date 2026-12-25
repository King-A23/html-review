// A single full-screen triangle. The same renderer supplies the live canvas and
// the stills in the portable file, down to the optical depth of each ring.
const vertex = `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0., 1.);
}`;

function ringSpectrum() {
  const count = 2048;
  const pixels = new Uint8Array(count * 4);
  let seed = 443;
  function noise() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  // Sum frequency bands before generating mip levels. Thin gaps should resolve
  // into translucent ice at grazing angles instead of flickering horizontal lines.
  const waves = Array.from({length:64}, (_, i) => {
    const octave = i % 8;
    return {rate: 48 * (1 + noise()) * 2 ** octave, offset: noise() * 6.283, amplitude: .042 + octave * .002};
  });
  const bands = [
    [1.12,1.255,.09], [1.272,1.322,.36], [1.336,1.365,.58], [1.375,1.505,.75],
    [1.515,1.626,.92], [1.635,1.65,.96], [1.695,1.773,.52], [1.78,1.837,.74],
    [1.859,1.88,.46], [1.895,1.903,.73], [1.95,1.96,.24], [2.02,2.025,.43]
  ];
  for (let i=0; i<count; i++) {
    const r = 1 + (i+.5) / count * 1.1;
    const band = bands.find(([min,max]) => r>=min && r<=max);
    const texture = waves.reduce((v,w) => v + Math.sin(w.rate * r + w.offset) * w.amplitude, 0);
    const depth = band ? band[2] : .018;
    const lip = band && Math.min(r-band[0], band[1]-r) < .003;
    const brightness = .66 + .48 * texture + (lip ? .42 : 0);
    const clamp = n => Math.round(Math.min(Math.max(n, 0), 1)*255);
    pixels.set([clamp(depth*(1.04+.56*texture)),clamp(brightness),clamp(.5+texture),255],i*4);
  }
  return {pixels,count};
}

export async function createRenderer(canvas, fragment, weather, signal) {
  const gl = canvas.getContext('webgl2', {
    alpha:true, premultipliedAlpha:false, antialias:false, depth:false, stencil:false,
    powerPreference:'low-power', preserveDrawingBuffer:false
  });
  if (!gl) throw new Error('WebGL 2 unavailable');
  const program = gl.createProgram();
  const resources = [];
  function dispose() {
    for (const texture of resources) gl.deleteTexture(texture);
    gl.useProgram(null);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  const shader = (kind, source) => {
    const handle = gl.createShader(kind);
    gl.shaderSource(handle,source);
    gl.compileShader(handle);
    gl.attachShader(program,handle);
    gl.deleteShader(handle);
    return handle;
  };
  try {
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    const vs = shader(gl.VERTEX_SHADER,vertex);
    const fs = shader(gl.FRAGMENT_SHADER,fragment);
    gl.linkProgram(program);
    while (parallel && !gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)) {
      if (signal?.aborted || gl.isContextLost()) throw new Error('Interrupted');
      await new Promise(resolve => setTimeout(resolve,16));
    }
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
      throw new Error([gl.getShaderInfoLog(vs),gl.getShaderInfoLog(fs),gl.getProgramInfoLog(program)].join(' '));
    }
    gl.useProgram(program);
    const size = gl.getUniformLocation(program,'uViewport');
    const view = gl.getUniformLocation(program,'uView');
    function texture(unit, name, repeatX, source) {
      gl.activeTexture(gl.TEXTURE0+unit);
      const tex = gl.createTexture();
      resources.push(tex);
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,...source);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,repeatX ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(gl.getUniformLocation(program,name),unit);
    }
    if (weather) {
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
      texture(0,'uWeather',true,[gl.RGBA,gl.UNSIGNED_BYTE,weather]);
      const {pixels,count} = ringSpectrum();
      texture(1,'uRings',false,[count,1,0,gl.RGBA,gl.UNSIGNED_BYTE,pixels]);
    }
    return {
      draw(w,h,x=0,y=0) {
        if (w !== canvas.width || h !== canvas.height) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0,0,w,h);
        }
        gl.uniform2f(size,w,h);
        gl.uniform2f(view,x,y);
        gl.drawArrays(gl.TRIANGLES,0,3);
      },
      dispose
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
