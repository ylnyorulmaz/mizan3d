import * as THREE from 'three';
import { HEIGHT_N, HEIGHT_RES, MAP_SIZE, WATER_Y, type GameMap } from '../sim/MapGen.ts';
import type { Faction } from '../config/balance.ts';
import { Blight } from '../sim/Blight.ts';
import type { SimWorld, Team } from '../sim/SimWorld.ts';
import { ATMOS_GLSL, lcg, shared, toonMaterial } from './Materials.ts';
import { PROP_PARTS } from './ProceduralMeshes.ts';

const S = MAP_SIZE;
const ss = THREE.MathUtils.smoothstep;

/** Tek yükseklik mesh'i + splat karışımı, su yüzeyi ve bitki örtüsü. */
export class TerrainRenderer {
  readonly group = new THREE.Group();
  /** Bina yerleştirme halkası: xy = imleç hücre merkezi, z = görünürlük; topraklama kaplaması. */
  private uDisc = { value: 7 };
  readonly blight = new Blight();
  private soil = new Uint8Array(S * S * 2);
  private soilTex = new THREE.DataTexture(this.soil, S, S, THREE.RGFormat);
  readonly uGrid = { value: new THREE.Vector4(0, 0, 0, 0) };

  constructor(map: GameMap, factions: [Faction, Faction]) {
    this.uDisc.value = map.disc;
    this.soilTex.magFilter = this.soilTex.minFilter = THREE.LinearFilter;
    this.soilTex.unpackAlignment = 1;
    shared.uBlight.value = this.soilTex;
    this.group.add(this.ground(map, factions), this.water(map));
    this.foliage(map);
  }

  /** Zemin rengi: saniyede en çok iki kez, yalnızca değiştiyse 8 KB'lık doku yüklenir. */
  updateSoil(sim: SimWorld, team: Team): void {
    if (!this.blight.update(sim, team)) return;
    for (let i = 0; i < this.soil.length; i++) this.soil[i] = this.blight.level[i]! * 255;
    this.soilTex.needsUpdate = true;
  }

  private ground(map: GameMap, factions: [Faction, Faction]): THREE.Mesh {
    const n = HEIGHT_N, pos = new Float32Array(n * n * 3), splat = new Float32Array(n * n * 4), wear = new Float32Array(n * n);
    const mz = map.starts[factions.indexOf('mizan') as 0 | 1], em = map.starts[factions.indexOf('emanet') as 0 | 1];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = i / HEIGHT_RES, z = j / HEIGHT_RES, h = map.height[k]!;
      pos.set([x, h, z], k * 3);
      let node = 0;
      for (const q of map.nodes) node = Math.max(node, 1 - ss(Math.hypot(q.x - x, q.z - z), 1, 3.4));
      splat.set([
        1 - ss(Math.hypot(x - mz.x, z - mz.z), 4.5, 10.5),
        1 - ss(Math.hypot(x - em.x, z - em.z), 4.5, 10.5),
        map.sandAt(x, z), node,
      ], k * 4);
      wear[k] = map.trailAt(x, z);
    }
    const idx = new Uint32Array((n - 1) * (n - 1) * 6);
    let w = 0;
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      // Dama düzeninde köşegen: sırtlar testere dişi görünmesin.
      idx.set((i + j) % 2 ? [a, c, b, b, c, d] : [a, c, d, a, d, b], w); w += 6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
    g.setAttribute('aWear', new THREE.BufferAttribute(wear, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();

    const mat = new THREE.MeshLambertMaterial();
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shared, { uGrid: this.uGrid, uDisc: this.uDisc });
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aSplat; attribute float aWear; varying vec4 vS; varying float vWear; varying vec3 vW; varying vec3 vN;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvS = aSplat; vWear = aWear; vW = (modelMatrix * vec4(transformed, 1.0)).xyz; vN = normal;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
varying vec4 vS; varying float vWear; varying vec3 vW; varying vec3 vN;
uniform sampler2D uBrush; uniform sampler2D uBlight; uniform vec4 uGrid; uniform float uDisc;
${ATMOS_GLSL}
vec3 hex(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }`)
        .replace('#include <color_fragment>', `
vec2 p = vW.xz;
float b1 = texture2D(uBrush, p * 0.105).r, b2 = texture2D(uBrush, p.yx * 0.31 + 0.37).r;
float n1 = texture2D(uNoise, p * 0.035).r, n2 = texture2D(uNoise, p * 0.13 + 0.2).r;
float brush = (b1 - 0.5) * 0.9 + (b2 - 0.5) * 0.6;
float ragged = brush * 0.55 + (n2 - 0.5) * 0.7;           // fırçalı, organik geçiş kenarı
// Guaj çayır: üç ton
vec3 grass = mix(hex(96., 158., 66.), hex(130., 190., 76.), smoothstep(0.3, 0.6, n1 + brush * 0.35));
grass = mix(grass, hex(176., 208., 98.), smoothstep(0.55, 0.78, n2 + brush * 0.5) * 0.65);
grass = mix(grass, hex(70., 128., 74.), smoothstep(0.5, 0.3, n1 + brush * 0.25) * 0.5);
// Paslı sanayi toprağı
vec3 rust = mix(hex(142., 84., 58.), hex(178., 112., 70.), smoothstep(0.35, 0.65, n2 + brush * 0.6));
rust = mix(rust, hex(94., 62., 60.), smoothstep(0.62, 0.8, n1 * 0.6 + b2 * 0.55));
// Emanet: soluk lavanta taş + turkuaz damar
vec3 holy = mix(hex(150., 138., 160.), hex(206., 190., 168.), smoothstep(0.35, 0.65, n2 + brush * 0.6));
float vein = smoothstep(0.035, 0.0, abs(n1 - 0.5 + (b2 - 0.5) * 0.05));
vec3 sand = mix(hex(214., 170., 112.), hex(240., 206., 146.), smoothstep(0.35, 0.65, b1 * 0.6 + n2 * 0.4 + 0.02));
vec3 rock = mix(hex(112., 88., 108.), hex(168., 134., 124.), smoothstep(0.3, 0.7, b2 * 0.6 + n2 * 0.4));
vec3 c = grass;
c = mix(c, hex(178., 146., 92.), smoothstep(0.35, 0.65, vWear + ragged * 0.8) * 0.75);
// Bölge toprağı: hat ve Mizan binaları çimeni kurutur, Emanet rezonansı yosunlandırır
vec2 soil = texture2D(uBlight, p / ${S.toFixed(1)}).rg;
float dry = smoothstep(0.2, 0.7, soil.r + ragged * 0.5), moss = smoothstep(0.25, 0.8, soil.g + ragged * 0.55);
vec3 dust = mix(hex(150., 116., 78.), hex(176., 134., 88.), smoothstep(0.35, 0.65, n2 + brush * 0.6));
dust = mix(dust, hex(116., 82., 66.), smoothstep(0.55, 0.75, n1 * 0.6 + b2 * 0.5));
vec3 mossy = mix(hex(66., 128., 122.), hex(84., 104., 158.), smoothstep(0.4, 0.62, n1 + brush * 0.4));
mossy = mix(mossy, hex(104., 184., 150.), smoothstep(0.55, 0.75, n2 + brush * 0.5) * 0.6);
c = mix(c, dust, dry * 0.8);
c = mix(c, mossy, moss * 0.62);
c = mix(c, rust, smoothstep(0.38, 0.62, vS.x + ragged));
float hw = smoothstep(0.38, 0.62, vS.y + ragged);
c = mix(c, holy, hw);
c = mix(c, mix(mix(sand, dust, dry * 0.35), mossy, moss * 0.35), smoothstep(0.4, 0.6, vS.z + ragged * 0.6));
c = mix(c, hex(74., 88., 108.), smoothstep(0.4, 0.75, vS.w + ragged * 0.6) * 0.8);
float steep = 1.0 - normalize(vN).y;
c = mix(c, rock, smoothstep(0.09, 0.2, steep + ragged * 0.07));
c = mix(c, hex(214., 226., 132.), smoothstep(0.02, 0.05, steep) * smoothstep(0.1, 0.05, steep) * smoothstep(1.5, 1.8, vW.y) * 0.55);
// Meydan taşları: siyah ızgara değil, eşmerkezli yumuşak ton halkaları
vec2 q = p - ${(S / 2).toFixed(1)}; float rr = length(q);
if (rr < uDisc + 0.6) {
  float ring = floor(rr / 1.05), seg = floor((atan(q.y, q.x) + ring * 0.7) / 6.2832 * (6.0 + ring * 6.0));
  float tone = fract(sin(ring * 41.3 + seg * 17.7) * 437.5);
  c *= mix(1.0, 0.9 + 0.2 * tone, smoothstep(uDisc + 0.4, uDisc - 0.6, rr));
  c = mix(c, hex(200., 120., 74.), smoothstep(0.16, 0.08, abs(rr - 3.7) + brush * 0.12) * 0.55);
}
c *= 0.9 + 0.26 * brush + 0.1 * b1;
diffuseColor.rgb = c;
vec3 glowAdd = hex(72., 209., 204.) * (vein * hw * 0.5 + smoothstep(0.3, 1.0, vS.w) * 0.16 + moss * smoothstep(0.62, 0.8, n2 + (b2 - 0.5) * 0.5) * 0.12);
`)
        .replace('#include <opaque_fragment>', `
outgoingLight += glowAdd;
vec4 F = fowAt(p);
// Dem Rezonans Alanı: iç dolgu + ince nabızlı kontur
float dm = F.b;
float contour = smoothstep(0.035, 0.065, dm) * smoothstep(0.125, 0.075, dm);
float swirl = texture2D(uNoise, p * 0.09 + vec2(uTime * 0.02, -uTime * 0.013)).r;
outgoingLight += vec3(0.06, 0.62, 0.6) * (contour * (0.24 + 0.08 * sin(uTime * 2.0)) + smoothstep(0.08, 0.6, dm) * 0.08 * smoothstep(0.4, 0.65, swirl));
// Mizan basınç alanı: ince sıcak-amber kontur, içeride zeminde sürünen is/buhar
float pr = F.a;
float pc = smoothstep(0.05, 0.10, pr) * smoothstep(0.22, 0.13, pr);
float haze = texture2D(uNoise, p * 0.12 + vec2(-uTime * 0.016, uTime * 0.012)).r;
outgoingLight += vec3(0.85, 0.36, 0.05) * (pc * (0.2 + 0.05 * sin(uTime * 3.0 + p.x)) + smoothstep(0.1, 0.6, pr) * 0.055 * smoothstep(0.42, 0.66, haze));
if (uGrid.z > 0.0) {
  // Yalnız yerleştirme modunda: imleç çevresi 5x5 radyal sönümlü ızgara
  vec2 gq = abs(fract(p + 0.5) - 0.5), dd = abs(p - uGrid.xy);
  float line = smoothstep(0.045, 0.015, min(gq.x, gq.y));
  float fade = smoothstep(3.1, 1.2, length(p - uGrid.xy)) * step(max(dd.x, dd.y), 2.52);
  outgoingLight = mix(outgoingLight, vec3(1.0, 0.92, 0.72), line * fade * 0.4 * uGrid.z);
  // Yerleştirirken basınç alanı belirginleşir
  outgoingLight += vec3(0.75, 0.4, 0.08) * uGrid.w * (pc * 0.4 + smoothstep(0.05, 0.4, pr) * 0.07);
}
outgoingLight = atmos(outgoingLight, p);
#include <opaque_fragment>`);
    };
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    // Yamaçlar kendi gölgesini çevredeki çayıra düşürür.
    m.castShadow = true;
    return m;
  }

  private water(map: GameMap): THREE.Mesh {
    const n = HEIGHT_N, depth = new Float32Array(n * n), pos = new Float32Array(n * n * 3), idx: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      depth[k] = WATER_Y - map.height[k]!;
      pos.set([i / HEIGHT_RES, WATER_Y, j / HEIGHT_RES], k * 3);
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      if (Math.max(depth[a]!, depth[b]!, depth[c]!, depth[d]!) > -0.05) idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared },
      vertexShader: 'attribute float aDepth; varying float vD; varying vec3 vW; void main(){ vD = aDepth; vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `${ATMOS_GLSL}
varying float vD; varying vec3 vW; uniform sampler2D uBrush;
uniform vec4 uLightPos[8]; uniform vec3 uLightCol[8];
void main() {
  if (vD < 0.0) discard;
  vec2 p = vW.xz, flow = vec2(0.02, 0.02) * uTime;
  float n = texture2D(uNoise, p * 0.09 + flow).r, m = texture2D(uNoise, p * 0.17 - flow * 1.3).r;
  float b = texture2D(uBrush, p * 0.12 + flow * 0.5).r;
  float d = vD + (b - 0.5) * 0.3;
  vec3 c = mix(vec3(0.10, 0.60, 0.58), vec3(0.035, 0.24, 0.42), smoothstep(0.15, 0.7, d));
  c = mix(c, vec3(0.022, 0.05, 0.22), smoothstep(0.6, 1.45, d));
  float glint = smoothstep(0.045, 0.0, abs(n - m)) * smoothstep(0.52, 0.72, b * 0.5 + n * 0.5);
  c += vec3(1.0, 0.68, 0.4) * glint * 0.55;
  float foam = smoothstep(0.13, 0.03, vD + (m - 0.5) * 0.12 + 0.03 * sin(uTime * 1.4 + p.x * 2.0));
  c = mix(c, vec3(0.86, 0.9, 0.78), foam * 0.75);
  // Havuzdaki ışıkların su üstündeki yansıması
  vec3 lit = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float q = distance(uLightPos[i].xz + (vec2(n, m) - 0.5) * 1.2, p) / max(uLightPos[i].w, 0.01);
    lit += uLightCol[i] * pow(max(0.0, 1.0 - q), 2.0) * (0.6 + 1.6 * smoothstep(0.45, 0.65, m));
  }
  c += lit;
  gl_FragColor = vec4(atmos(c, p), clamp(0.55 + vD * 0.6 + foam * 0.3, 0.0, 0.96));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    const m = new THREE.Mesh(g, mat);
    m.renderOrder = 1;
    return m;
  }

  private foliage(map: GameMap): void {
    const { mat } = toonMaterial({ instanced: true });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
    type Item = { x: number; z: number; s: number; r: number; c: [number, number, number] };
    // 16×16'lık öbekler: ekran ve gölge kamerası dışındakiler hiç çizilmez.
    const put = (base: THREE.BufferGeometry, all: Item[], shadow: boolean): void => {
      const chunks = new Map<number, Item[]>();
      for (const q of all) { const k = Math.floor(q.x / 16) * 8 + Math.floor(q.z / 16); let c = chunks.get(k); if (!c) chunks.set(k, (c = [])); c.push(q); }
      for (const list of chunks.values()) chunk(base, list, shadow);
    };
    const chunk = (base: THREE.BufferGeometry, list: Item[], shadow: boolean): void => {
      // Köşe tamponları ortak, örnek niteliği öbeğe özel.
      const geo = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(base.attributes)) geo.setAttribute(k, a);
      geo.boundingSphere = base.boundingSphere;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      const fx = new Float32Array(list.length * 4);
      list.forEach((q, i) => {
        M.compose(new THREE.Vector3(q.x, map.heightAt(q.x, q.z) - 0.03, q.z), Q.setFromAxisAngle(UP, q.r), new THREE.Vector3(q.s, q.s, q.s));
        im.setMatrixAt(i, M);
        im.setColorAt(i, C.setRGB(...q.c));
        fx.set([0, 1, 1, 1], i * 4);
      });
      geo.setAttribute('aInst', new THREE.InstancedBufferAttribute(fx, 4));
      im.castShadow = shadow; im.receiveShadow = true;
      im.computeBoundingSphere();
      this.group.add(im);
    };
    for (const type of ['tree', 'rock'] as const)
      put(PROP_PARTS[type](), map.props.filter((p) => p.type === type).map((p) => ({
        x: p.x, z: p.z, s: p.scale * 1.05, r: p.rot,
        // Yer yer sonbahar turuncusu ağaçlar.
        c: type === 'rock' ? [1, 1, 1] : p.tint > 0.86 ? [2.1, 0.92, 0.55] : [0.85 + p.tint * 0.4, 0.92 + p.tint * 0.16, 0.9],
      })), true);
    const r = lcg(map.seed + 5), tufts: Item[] = [], flowers: Item[] = [];
    for (let i = 0; i < 5200 && tufts.length < 1100; i++) {
      const x = 1 + r() * (S - 2), z = 1 + r() * (S - 2), s = 0.7 + r() * 0.8, a = r() * 6.28, f = r();
      if (map.heightAt(x, z) < 0.02 || map.sandAt(x, z) > 0.15 || map.trailAt(x, z) > 0.3) continue;
      if (map.starts.some((q) => Math.hypot(q.x - x, q.z - z) < 8.5) || map.nodes.some((q) => Math.hypot(q.x - x, q.z - z) < 2.4)) continue;
      if (Math.abs(map.heightAt(x + 0.3, z) - map.heightAt(x - 0.3, z)) + Math.abs(map.heightAt(x, z + 0.3) - map.heightAt(x, z - 0.3)) > 0.2) continue;
      (f < 0.12 ? flowers : tufts).push({ x, z, s, r: a, c: [1, 1, 1] });
    }
    put(PROP_PARTS.tuft(), tufts, false);
    put(PROP_PARTS.flower(), flowers, false);
    put(PROP_PARTS.node(), map.nodes.map((q) => ({ x: q.x, z: q.z, s: 1, r: q.id, c: [1, 1, 1] })), false);
  }
}
