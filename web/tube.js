// The picture tube. Bends the picture and its opening with one projection, so both follow the same glass.

import { isCalm } from "./dom.js";

const VERTEX = `
attribute vec2 at;
varying vec2 p;
void main() { p = vec2(at.x, -at.y); gl_Position = vec4(at, 0., 1.); }`;

const FRAGMENT = `
precision highp float;
varying vec2 p;
uniform sampler2D before, now;
uniform vec2 size;
uniform vec2 fitBefore, fitNow; // The part of the glass that a picture covers
uniform float time, tune, power, raster, band, scale, snow;

const float LIP = 1.075; // The canvas is this much larger than the glass, for the recess around it.

// Undoes x = u(1 - .05v²), y = v(1 - .065u²), which bows every line outward in the middle.
vec2 flatten(vec2 q) {
  vec2 s = q;
  for (int i = 0; i < 6; i++) s = q / (1. - vec2(.05 * s.y * s.y, .065 * s.x * s.x));
  return s;
}
float random(float n) { return fract(sin(n * 91.345) * 47453.5453); }

float grain(vec2 at, float n) { return fract(sin(dot(at, vec2(12.9898, 78.233)) + n * 3.71) * 43758.5453); }
vec3 look(sampler2D from, vec2 uv, vec2 fit) {
  vec2 at = (uv - .5) / fit + .5;
  return texture2D(from, at).rgb * step(0., at.x) * step(at.x, 1.) * step(0., at.y) * step(at.y, 1.);
}

void main() {
  vec2 s = flatten(p * LIP);
  vec2 half_ = size / LIP * .5;
  float corner = min(half_.x, half_.y) * .24;
  vec2 away = abs(s * half_) - half_ + corner;
  float d = length(max(away, 0.)) + min(max(away.x, away.y), 0.) - corner; // Pixels outside the glass.

  float left = 1. - tune;
  vec2 uv = s * .5 + .5;
  uv.y = (uv.y - .5) / max(power, .004) + .5;
  float lit = step(0., uv.y) * step(uv.y, 1.);
  float tear = (random(floor(uv.y * 26.) + floor(time * 50.)) - .5) * .16 * left * left;
  // Without a signal: snow, and a band of bad tracking that rolls down and drags the lines with it
  float roll = fract(uv.y - time * .55);
  float bad = smoothstep(0., .05, roll) * smoothstep(.24, .1, roll) * snow;
  tear += (random(floor(uv.y * 120.) + floor(time * 24.) * 7.) - .5) * (.03 * snow + .22 * bad);
  vec2 slip = vec2(uv.x + tear, fract(clamp(uv.y, 0., .9999) + left * left * left * .35));
  vec3 color = mix(look(before, slip, fitBefore), look(now, slip, fitNow), smoothstep(.12, .5, tune));
  float flake = grain(floor(vec2(slip.x * 210., uv.y * 240.)), floor(time * 24.));
  color = mix(color, vec3(.94, 1., .97) * (.07 + .46 * flake * flake + .12 * bad), snow * (.93 + .07 * bad));
  color = mix(color, vec3(.95, 1., .9), (1. - power) * .7) * lit * step(.01, power);
  color += vec3(.032, .045, .04); // The glass itself, visible with the power off.

  float line = step(mod(gl_FragCoord.y / scale, 4.), 1.);
  color *= 1. - line * .09 * raster;
  // The three phosphors. Only on fine screens: elsewhere they would show as a grid.
  float stripe = mod(floor(gl_FragCoord.x), 3.);
  color *= 1. + (vec3(step(stripe, .5), step(abs(stripe - 1.), .5), step(1.5, stripe)) - .333) * .1 * raster * step(1.5, scale);
  float y = (s.y * .5 + .5) - (fract(time / 5.6) * 1.5 - .25);
  float breath = .88 + .12 * sin(time * 2.17);
  float light = smoothstep(-.02, .05, y) * smoothstep(.16, .05, y);
  float shade = smoothstep(-.18, -.05, y) * smoothstep(.02, -.05, y);
  color += (light * .085 - shade * .05) * band * breath * power;

  color *= mix(.42, 1., smoothstep(0., -min(half_.x, half_.y) * .4, d));
  float edge = smoothstep(3., 7., -d / scale) * smoothstep(14., 8., -d / scale);
  color += edge * smoothstep(.1, -.9, s.y + s.x * .35) * .2;
  // A window across the shop, bent by the glass
  vec2 w = vec2(s.x + s.y * .12 + .6, s.y + .56);
  float pane_ = smoothstep(.27, .22, abs(w.x)) * smoothstep(.29, .22, abs(w.y)) * (1. - smoothstep(.03, .012, abs(w.x)) * .8) * (1. - smoothstep(.03, .012, abs(w.y)) * .8);
  color += pane_ * vec3(.05, .058, .062) * (1.1 - w.y);
  color += smoothstep(.16, 0., abs(s.x * .9 + s.y * .55 - 1.02)) * .02;

  float glass = smoothstep(.75, -.75, d);
  float rim = size.x * (1. - 1. / LIP) * .5;
  float recess = smoothstep(rim, rim - 1.5, d);
  vec3 lip = mix(vec3(.03), vec3(.13, .145, .16), smoothstep(0., rim, d)) + smoothstep(rim * .55, rim, d) * smoothstep(0., 1., s.y) * .14;
  vec3 result = mix(lip, color, glass);
  gl_FragColor = vec4(result, 1.) * recess;
}`;

const COARSE = 0.5;

/** Draws into `canvas`. Without WebGL the picture is shown flat. `tooSlow` is called when a film comes too fast for the computer. */
export function createTube(canvas, tooSlow = () => {}) {
  const blank = Object.assign(document.createElement("canvas"), { width: 4, height: 3 });
  let picture = blank;
  let previous = blank;
  let signal = "full";
  let tunedAt = -1e9;
  let powerFrom = 0;
  let powerTo = 1;
  let poweredAt = performance.now();
  let snowFrom = 0;
  let snowTo = 0;
  let snowedAt = -1e9;
  let resting = false;
  let shownAt = -1; // The time of the film that is on the glass
  let counted = -1; // Which of its frames that is
  let late = 0;
  let detail = 1; // The share of the pixels that are drawn, along each side
  let most = 1; // What this computer can keep up with
  let finedAt = -1e9;
  let gl, places, waiting, frame, drawnAt = 0;
  let current = 1; // The texture with the picture; the other one holds the picture before it.

  const moving = () => signal === "full" && !isCalm();
  const part = (since, length) => (isCalm() ? 1 : Math.min(1, Math.max(0, (performance.now() - since) / length)));

  const isFilm = (source) => source instanceof HTMLVideoElement;
  const isEmpty = (source) => isFilm(source) && (source.readyState < 2 || !source.videoWidth);
  const snowNow = () => snowFrom + (snowTo - snowFrom) * part(snowedAt, 320);
  /** A film keeps its shape on the glass, which is 4 by 3. Drawn pictures fill it. */
  function fitOf(source) {
    if (!isFilm(source) || isEmpty(source)) return [1, 1];
    const wide = source.videoWidth / source.videoHeight / (4 / 3);
    return [Math.min(1, wide), Math.min(1, 1 / wide)];
  }

  function setUp() {
    gl = canvas.getContext("webgl", { alpha: true, antialias: false, powerPreference: "low-power" });
    if (!gl) return;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    // Asking for the result makes the page wait for it. Where the browser can tell that it is ready, the page goes on until then.
    const ready = gl.getExtension("KHR_parallel_shader_compile")?.COMPLETION_STATUS_KHR;
    clearTimeout(waiting);
    const look = () => {
      waiting = undefined;
      if (ready && !gl.isContextLost() && !gl.getProgramParameter(program, ready)) return void (waiting = setTimeout(look, 20));
      finish(program);
      poweredAt = tunedAt = performance.now(); // The set warms up when there is something to see.
      again();
    };
    ready ? (waiting = setTimeout(look, 20)) : finish(program);
  }
  function finish(program) {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error(gl.getProgramInfoLog(program));
      return;
    }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(gl.getAttribLocation(program, "at"));
    gl.vertexAttribPointer(gl.getAttribLocation(program, "at"), 2, gl.FLOAT, false, 0, 0);
    places = Object.fromEntries(
      ["before", "now", "fitBefore", "fitNow", "snow", "size", "time", "tune", "power", "raster", "band", "scale"].map((name) => [name, gl.getUniformLocation(program, name)]),
    );
    for (const [unit, name] of [[0, "before"], [1, "now"]]) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.uniform1i(places[name], unit);
    }
    upload(1 - current, previous);
    upload(current, picture);
  }

  function upload(unit, source) {
    if (!gl || !places) return;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, isEmpty(source) ? blank : source);
    gl.uniform1i(places.before, 1 - current);
    gl.uniform1i(places.now, current);
    gl.uniform2f(places.fitBefore, ...fitOf(previous));
    gl.uniform2f(places.fitNow, ...fitOf(picture));
  }

  function draw(now) {
    frame = undefined;
    const tune = part(tunedAt, 260);
    const power = part(poweredAt, 320);
    const snow = snowNow();
    const runs = isFilm(picture) && !picture.paused && !picture.ended;
    const busy = tune < 1 || power < 1 || snow > 0 || snowTo > 0 || runs;
    // A computer that can't keep up shows the film itself instead of its picture on the glass.
    if (runs) late = now - drawnAt > 55 ? late + 1 : Math.max(0, late - 1);
    if (late > 20) {
      late = 0;
      if (most > COARSE) (most = COARSE), size();
      else tooSlow();
    }
    // A film needs no more drawings than it has pictures.
    const count = runs ? picture.getVideoPlaybackQuality?.().totalVideoFrames : undefined;
    if (count !== undefined && count === counted && tune === 1 && power === 1 && !snow && now - drawnAt < 30) return again();
    counted = count;
    // The slow band needs no more than 30 frames a second.
    if (!busy && now - drawnAt < 30 && moving()) return again();
    drawnAt = now;
    if (!canvas.clientWidth || waiting) return; // Starts again when it is seen, and when it is ready.
    if (canvas.width) {
      if (isFilm(picture) && !isEmpty(picture) && picture.currentTime !== shownAt) {
        shownAt = picture.currentTime;
        upload(current, picture);
      }
      if (gl && places) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(places.size, canvas.width, canvas.height);
        gl.uniform1f(places.scale, canvas.width / canvas.clientWidth);
        gl.uniform1f(places.time, moving() || busy ? (now / 1000) % 5600 : 0);
        gl.uniform1f(places.tune, tune);
        gl.uniform1f(places.snow, snow);
        gl.uniform1f(places.power, powerFrom + (powerTo - powerFrom) * (1 - (1 - power) ** 3));
        gl.uniform1f(places.raster, signal === "off" || fine() < 1 ? 0 : part(finedAt, 320));
        gl.uniform1f(places.band, moving() ? 1 : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } else {
        canvas.classList.add("flat");
        canvas.getContext("2d")?.drawImage(powerTo ? picture : blank, 0, 0, canvas.width, canvas.height);
      }
    }
    if (busy || moving()) again();
  }
  const again = () => resting || (frame ??= requestAnimationFrame(draw));

  const fine = () => Math.min(detail, most);
  function size() {
    const scale = Math.min(devicePixelRatio, 2) * fine();
    canvas.width = Math.round(canvas.clientWidth * scale);
    canvas.height = Math.round(canvas.clientHeight * scale);
    again();
  }
  new ResizeObserver(size).observe(canvas);
  canvas.addEventListener("webglcontextlost", (event) => event.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => ((places = undefined), setUp(), again()));
  setUp();
  again();

  return {
    works: () => Boolean(gl && (places || waiting)),
    /** Tunes to a new picture: something drawn, or a film. A newer call takes over at once. */
    show(next) {
      shownAt = -1;
      previous = picture;
      picture = next;
      tunedAt = performance.now();
      current = 1 - current;
      upload(current, picture);
      again();
    },
    /** Changes the picture on the same channel, without tuning. */
    update(next) {
      picture = next;
      upload(current, picture);
      again();
    },
    /** Snow instead of the picture, until it is found again. */
    snow(on) {
      [snowFrom, snowTo, snowedAt] = [snowNow(), on ? 1 : 0, performance.now()];
      again();
    },
    /** Draws once more, for example after a film was wound while it stood still. */
    wake: again,
    /** Draws coarsely while the glass itself moves, or finely again. Its lines come back with the fine picture. */
    coarse(on) {
      if (detail === (on ? COARSE : 1)) return;
      detail = on ? COARSE : 1;
      finedAt = performance.now();
      size();
      if (resting || !canvas.clientWidth) return;
      cancelAnimationFrame(frame); // A new size empties the glass, so it is drawn at once.
      drawnAt = -1e9;
      late = 0;
      draw(finedAt);
    },
    /** Stands still while nobody sees it, and finds its picture again afterwards. */
    rest(on) {
      resting = on;
      if (on) return;
      tunedAt = performance.now();
      again();
    },
    /** full: moving signal; static: still lines; off: clean picture; standby: dark glass. At once: without the change being seen. */
    setSignal(next, atOnce = false) {
      const on = next === "standby" ? 0 : 1;
      if (on !== powerTo) [powerFrom, powerTo, poweredAt] = [powerTo, on, performance.now()];
      if (atOnce) powerFrom = powerTo;
      signal = next;
      again();
    },
  };
}
