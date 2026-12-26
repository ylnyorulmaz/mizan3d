import * as THREE from 'three';
import { MAP_SIZE } from '../sim/MapGen.ts';

export const PAL = {
  sun: 0xf6bd7a, dusk: 0x472e59, night: 0x14022f,
  meadow: 0x82be4c, teal: 0x48d1cc, gold: 0xd9a441,
  brass: 0xb9813a, rust: 0x9c4a2a, crimson: 0xc8452c, iron: 0x54484f, ivory: 0xf0e2c2, indigo: 0x35407f,
};

/** Tüm malzemelerin paylaştığı uniform'lar. */
export const shared = {
  uTime: { value: 0 },
  uFow: { value: null as THREE.Texture | null },
  uNoise: { value: null as THREE.Texture | null },
  /** Bölge toprağı: R Mizan kuruması, G Emanet yosunu. */
  uBlight: { value: null as THREE.Texture | null },
  /** Dem Fırtınası gücü (0–1). */
  uStorm: { value: 0 },
  uBrush: { value: null as THREE.Texture | null },
  /** PointLight havuzunun su gölgelendiricisine kopyası (konum + menzil, renk×güç). */
  uLightPos: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 1)) },
  uLightCol: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
};

/** Savaş sisi + kayan bulut gölgesi: tüm yüzeylerde ortak. */
export const ATMOS_GLSL = /* glsl */ `
uniform float uTime;
uniform sampler2D uFow;
uniform sampler2D uNoise;
uniform float uStorm;
vec4 fowAt(vec2 xz) { return texture2D(uFow, xz / ${MAP_SIZE.toFixed(1)}); }
float cloudAt(vec2 xz) {
  float n = texture2D(uNoise, xz * 0.013 + uTime * vec2(0.0035, 0.0018)).r * 0.65
          + texture2D(uNoise, xz * 0.031 - uTime * vec2(0.0022, -0.0031)).r * 0.35;
  return 1.0 - 0.26 * smoothstep(0.5, 0.68, n);
}
vec3 atmos(vec3 c, vec2 xz) {
  vec4 f = fowAt(xz);
  c *= mix(vec3(1.0), vec3(0.92, 0.95, 1.12), 1.0 - cloudAt(xz)) * cloudAt(xz);
  // Dem Fırtınası: derin mor ile turkuaz arasında ağır ağır gezinen hafif ton.
  if (uStorm > 0.001) {
    float w = smoothstep(0.38, 0.62, texture2D(uNoise, xz * 0.017 + uTime * vec2(0.021, -0.013)).r);
    c = mix(c, c * mix(vec3(0.80, 0.70, 1.16), vec3(0.62, 0.96, 1.12), w) + mix(vec3(0.014, 0.002, 0.036), vec3(0.0, 0.022, 0.032), w), uStorm);
  }
  float g = dot(c, vec3(0.3, 0.55, 0.15));
  vec3 dim = mix(c, vec3(g), 0.45) * vec3(0.46, 0.42, 0.62);
  c = mix(dim, c, smoothstep(0.0, 1.0, f.g));
  float n = texture2D(uNoise, xz * 0.045 + uTime * 0.004).r;
  vec3 night = mix(vec3(0.0085, 0.0048, 0.024), vec3(0.022, 0.013, 0.05), n);
  vec2 e = min(xz, ${MAP_SIZE.toFixed(1)} - xz);
  float edge = smoothstep(-0.2, 2.5, min(e.x, e.y));
  return mix(night, c, smoothstep(0.02, 0.95, f.r) * edge);
}
`;

/** Tohumlu Math.random yerine render'a özel küçük üreteç (dokular her açılışta aynı). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/** Döşenebilir bulutumsu gürültü (kanvas, harici görsel yok). */
export function makeNoiseTexture(): THREE.Texture {
  const N = 128, data = new Uint8Array(N * N * 4), r = lcg(11);
  const acc = new Float32Array(N * N);
  let amp = 1, tot = 0;
  for (let cells = 4; cells <= 32; cells *= 2) {
    const g = Array.from({ length: cells * cells }, r);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * cells, fy = (y / N) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
      const u = fx - ix, v = fy - iy, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      const a = g[iy * cells + ix]!, b = g[iy * cells + ((ix + 1) % cells)]!;
      const c = g[((iy + 1) % cells) * cells + ix]!, d = g[((iy + 1) % cells) * cells + ((ix + 1) % cells)]!;
      acc[y * N + x]! += amp * ((a + (b - a) * su) * (1 - sv) + (c + (d - c) * su) * sv);
    }
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < N * N; i++) { const v = Math.round((acc[i]! / tot) * 255); data.set([v, v, v, 255], i * 4); }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Guaj fırça darbeleri: gri tonlu, dikişsiz kanvas dokusu. */
export function makeBrushTexture(): THREE.Texture {
  const N = 512, c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!, r = lcg(23);
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, N, N);
  g.lineCap = 'round';
  for (let i = 0; i < 1500; i++) {
    const x = r() * N, y = r() * N, a = -0.6 + r() * 1.1 + (r() < 0.25 ? 1.4 : 0), len = 14 + r() * 54, w = 3 + r() * 15;
    const v = Math.round(128 + (r() - 0.5) * 150);
    g.strokeStyle = `rgba(${v},${v},${v},${0.12 + r() * 0.28})`;
    const bend = (r() - 0.5) * 18;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const px = x + ox, py = y + oy;
      if (px < -90 || py < -90 || px > N + 90 || py > N + 90) continue;
      // Kıl izleri: ana darbe + ince paralel çizgiler.
      for (let k = 0; k < 3; k++) {
        const o = (k - 1) * w * 0.33;
        g.lineWidth = w * (k === 1 ? 0.7 : 0.25);
        g.beginPath();
        g.moveTo(px - Math.sin(a) * o, py + Math.cos(a) * o);
        g.quadraticCurveTo(px + Math.cos(a) * len * 0.5 + bend, py + Math.sin(a) * len * 0.5 - bend, px + Math.cos(a) * len, py + Math.sin(a) * len);
        g.stroke();
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

let ramp: THREE.DataTexture | null = null;
function gradient(): THREE.DataTexture {
  if (ramp) return ramp;
  // Yumuşak 4 kademeli toon rampası.
  ramp = new THREE.DataTexture(new Uint8Array([70, 118, 196, 255]), 4, 1, THREE.RedFormat);
  ramp.magFilter = ramp.minFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

export interface ObjUniforms { uFlash: { value: number }; uBuildY: { value: number }; uPower: { value: number }; uFade: { value: number }; uGhost: { value: THREE.Vector4 } }

/**
 * Köşe renkli toon malzeme. `aGlow` köşe niteliği parlama verir.
 * instanced: `aInst` = (flash, güç, gölge, solma) örnek niteliği.
 */
export function toonMaterial(opts: { instanced?: boolean; transparent?: boolean } = {}): { mat: THREE.MeshToonMaterial; u: ObjUniforms } {
  const u: ObjUniforms = { uFlash: { value: 0 }, uBuildY: { value: 99 }, uPower: { value: 1 }, uFade: { value: 1 }, uGhost: { value: new THREE.Vector4(1, 1, 1, 0) } };
  const mat = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: gradient(), transparent: !!opts.transparent });
  const inst = !!opts.instanced;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aGlow; varying float vGlow; varying vec3 vW; varying float vLocalY; varying vec4 vFx;
${inst ? 'attribute vec4 aInst;' : 'uniform float uFlash; uniform float uPower; uniform float uFade;'}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vec4 wp4 = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
wp4 = instanceMatrix * wp4;
#endif
wp4 = modelMatrix * wp4;
vW = wp4.xyz; vGlow = aGlow; vLocalY = transformed.y;
vFx = ${inst ? 'aInst' : 'vec4(uFlash, uPower, 1.0, uFade)'};`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vGlow; varying vec3 vW; varying float vLocalY; varying vec4 vFx;
uniform float uBuildY; uniform vec4 uGhost; uniform sampler2D uBrush;
${ATMOS_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vLocalY > uBuildY) discard;
// Ölüm solması: saydam sıralama derdi olmadan noktalı eleme.
if (vFx.w < 0.999 && fract(52.9829 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711, 0.00584)))) > vFx.w) discard;
float br = texture2D(uBrush, (vW.xz + vW.y * vec2(0.7, -0.6)) * 0.19).r;
diffuseColor.rgb *= 0.84 + 0.32 * br;`)
      .replace('#include <opaque_fragment>', `
vec3 vdir = normalize(vViewPosition);
float rim = pow(1.0 - clamp(dot(normal, vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 2.5);
// Birim kenarları parlak efektlerin önünde de seçilsin.
${inst ? 'outgoingLight *= 1.05; outgoingLight += (diffuseColor.rgb * 0.8 + 0.12) * rim * vec3(0.95, 0.78, 0.62) * 0.75;' : 'outgoingLight += diffuseColor.rgb * rim * vec3(0.85, 0.55, 0.4) * 0.55;'}
float pulse = 0.86 + 0.14 * sin(uTime * 2.4 + vW.x * 1.7 + vW.z);
outgoingLight = mix(outgoingLight, diffuseColor.rgb * 1.75 * pulse * vFx.y, min(vGlow, 1.0) * 0.85) + diffuseColor.rgb * max(vGlow - 1.0, 0.0) * 0.8 * vFx.y;
outgoingLight += (vec3(1.0, 0.86, 0.66) * 0.85 + diffuseColor.rgb) * clamp(vFx.x, 0.0, 1.0);
outgoingLight += vec3(1.0, 0.7, 0.25) * smoothstep(0.14, 0.0, uBuildY - vLocalY) * 0.9;
outgoingLight = atmos(outgoingLight, vW.xz) * vFx.z;
outgoingLight = mix(outgoingLight, uGhost.rgb, uGhost.a);
#include <opaque_fragment>
${opts.transparent ? 'gl_FragColor.a = 0.55;' : ''}`);
  };
  mat.customProgramCacheKey = () => `toon-${inst}-${!!opts.transparent}`;
  return { mat, u };
}
