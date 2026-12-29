// The two diffuse shells and three flowing ribbons share one additive pass.
const shellPoints = 44000;
const strands = 12;
const samples = 512;
const pointCount = 2 * shellPoints + 3 * strands * samples;

const vertex = `#version 300 es
precision highp float;
uniform float time;
uniform vec4 sound;
out vec3 glow;

float hash(uint x) {
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return float(x) * 2.3283064e-10;
}

const float tau = 6.283185;
const uint shellPoints = ${shellPoints}u;
const uint strands = ${strands}u;
const uint samples = ${samples}u;

vec3 cloud(uint n, out float intensity) {
  float h = (float(n % shellPoints) + 0.5) / float(shellPoints);
  float v = float(n * 2654435769u) * 2.3283064e-10;
  float lat = h * 2.0 - 1.0;
  float longitude = tau * v;
  float r = sqrt(1.0 - lat * lat);
  vec3 p = vec3(cos(longitude) * r, lat, sin(longitude) * r);

  float lo = sound.y;
  float mid = sound.z;
  float high = sound.w;
  float t = time * 0.86;
  float dust = 2.0 * hash(n + 51u) - 1.0;
  float shell = sign(dust) * pow(abs(dust), 9.0);
  float expansion = 0.985 + 0.03 * lo + 0.025 * sin(t*1.3);
  float grain = shell * (0.14 + high * 0.14) + 0.005 * dust;
  float band = float(n / shellPoints) * 0.81;
  float swirl = t + band + grain;

  vec3 f = vec3(
    sin(dot(p,vec3(3.2, 5.5, 2.3)) + 1.4 * cos(p.z*3.2 + t) - swirl),
    sin(dot(p,vec3(-4.3, 2.0, 5.0)) + 1.9 * sin(p.x*3.6 - t) + swirl),
    sin(dot(p,vec3(5.2, 3.2, -2.0)) - 1.8 * cos(p.y*4.3 - t) - swirl)
  );
  float fold = sin(p.z * 7.0 - 2.8 * f.y + swirl + p.x);
  float ripple = sin(9.0 * p.y + f.z * 2.5 - t);
  // Keep the strongest currents tangential so the silhouette stays round.
  vec3 drift = f - 0.66 * p * dot(f,p);
  p *= expansion + grain + (0.065 + 0.039 * mid) * fold + 0.038 * ripple;
  p += (0.15 + 0.04 * mid) * drift;
  float turn = 0.52 * sin(0.84 * t) + 0.19 * mid;
  p.xy = mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*p.xy;

  bool soft = hash(n+75943u) > 0.92;
  gl_PointSize = soft ? 10.0 : 4.8 + high * 0.35;
  intensity = (0.094 + 0.049 * sound.x) * (1.0 - 0.42*abs(shell)) * (soft ? 0.12 : 1.0);
  return p;
}

vec3 ribbon(uint n, out float intensity) {
  float group = float(n / (samples * strands));
  float lane = (float(n / samples % strands) + 0.5) / float(strands) - 0.5;
  float a = tau * float(n % samples) / float(samples);
  float phase = time * 1.18 + group * 2.0944;
  float azimuth = group * 2.0944 + 0.56 * sin(0.79 * time) + 0.23 * sin(phase);
  float tilt = 0.27 + 0.32 * cos(phase * 0.8);
  float width = 0.38 + 0.2 * sin(3.0 * a - phase);
  float b = lane * width + 0.31 * sin(phase)
    + (0.46 + 0.18 * sound.z) * cos(2.0 * a + phase + 0.4 * lane)
    + 0.19 * sin(3.0 * a - time + group);

  vec3 p = vec3(cos(a) * cos(b), sin(b), sin(a) * cos(b));
  p.yz = mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*p.yz;
  p.xy = mat2(cos(azimuth),sin(azimuth),-sin(azimuth),cos(azimuth))*p.xy;
  p *= 1.03 + 0.04 * sound.y + (0.07 + 0.05 * sound.z) * sin(3.0 * a + phase + lane)
    + 0.038 * cos(5.0 * a - time + group);

  // A crest of light runs along each bundle and fades behind the core.
  float crest = pow(0.5 + 0.5 * cos(a - phase * 1.9 + lane), 6.0);
  float spark = step(0.97, hash(n)) * crest;
  gl_PointSize = 5.3 + 6.0 * spark + 1.8 * sound.w * crest;
  intensity = (0.13 + 0.17 * crest + 0.07 * sound.x + 0.38 * spark)
    * (1.0 - 1.35 * abs(lane)) * smoothstep(-1.15,0.25,p.z);
  return p;
}

void main() {
  uint n = uint(gl_VertexID);
  float intensity;
  vec3 p;
  if (n < 2u * shellPoints) p = cloud(n, intensity);
  else p = ribbon(n - 2u * shellPoints, intensity);
  p.xy /= 1.0 - p.z*0.095;

  gl_Position = vec4(p.xy * 0.61,0,1.0);
  float c = clamp(0.52 + dot(p.xy,vec2(0.25,-0.41)) + p.z*0.08,0.0,1.0);
  vec3 color = mix(vec3(0.065,0.95,0.98),vec3(0.10,0.27,1.0),smoothstep(0.0,0.63,c));
  color = mix(color,vec3(0.85,0.17,1.0),smoothstep(0.48,1.0,c));
  color += vec3(0.17,0.39,0.15) * smoothstep(0.55,0.93,p.z);
  glow = color * intensity * (1.0 + 0.39*p.z);
}`;

const fragment = `#version 300 es
precision mediump float;
in vec3 glow;
out vec4 result;
void main(){
  vec2 p = gl_PointCoord-0.5;
  float alpha = max(0.0,1.0-4.0*dot(p,p));
  result = vec4(glow*alpha*alpha,1.0);
}`;

export function particleField(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return;

  const program = gl.createProgram();
  if (!program) return;

  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }

  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }

  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  const t = gl.getUniformLocation(program, "time");
  const sound = gl.getUniformLocation(program, "sound");

  return {
    draw(time: number, volume: number, bass: number, middle: number, treble: number) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(t, time);
      gl.uniform4f(sound, volume, bass, middle, treble);
      gl.drawArrays(gl.POINTS, 0, pointCount);
    },
    clear() {
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
    dispose() {
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}
