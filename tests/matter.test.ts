import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import {
  sampleMatter, seededRandom, DEFAULT_FRAGMENTS, createMatterUniforms, createMatterMaterial,
  createMatterLiquidMaterials, matterFormWeights, matterQuality, FluidPass, MATTER_VERTEX, MatterCursor,
  viewUnprojection, pixelsPerUnit, MatterFlow,
} from '../src/matter/index.js';
import { QualityManager } from '../src/core/QualityManager.js';

const sphere = () => new THREE.SphereGeometry(1, 48, 32);
const attr = (g: THREE.BufferGeometry, name: string) => g.getAttribute(name).array as Float32Array;

describe('sampleMatter', () => {
  it('is deterministic for a geometry and seed, and differs across seeds', () => {
    const a = sampleMatter(sphere(), 2000, { seed: 7 });
    const b = sampleMatter(sphere(), 2000, { seed: 7 });
    const c = sampleMatter(sphere(), 2000, { seed: 8 });
    for (const name of ['position', 'aNormal', 'aSeed', 'aChunkC', 'aChunkR']) {
      expect(Array.from(attr(a, name))).toEqual(Array.from(attr(b, name)));
    }
    expect(Array.from(attr(a, 'position'))).not.toEqual(Array.from(attr(c, 'position')));
  });

  it('produces the requested count with finite values in every attribute', () => {
    const g = sampleMatter(sphere(), 3000, { seed: 1 });
    expect(g.getAttribute('position').count).toBe(3000);
    for (const name of ['position', 'aNormal', 'aSeed', 'aChunkC', 'aChunkR']) {
      expect(attr(g, name).every(Number.isFinite)).toBe(true);
    }
  });

  it('keeps every particle on or inside a unit sphere, with about a third inside', () => {
    const pos = attr(sampleMatter(sphere(), 4000, { seed: 2 }), 'position');
    let inside = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const r = Math.hypot(pos[i]!, pos[i + 1]!, pos[i + 2]!);
      expect(r).toBeLessThan(1.001);
      if (r < 0.98) inside++;
    }
    // volumeShare 0.33, but some pushed-in points land within 2% of the surface.
    expect(inside / 4000).toBeGreaterThan(0.2);
    expect(inside / 4000).toBeLessThan(0.36);
  });

  it('breaks the form into mixed-size fragments plus loose specks', () => {
    const g = sampleMatter(sphere(), 6000, { seed: 3 });
    const r = attr(g, 'aChunkR');
    const c = attr(g, 'aChunkC');
    let specks = 0;
    const sizes = new Map<string, number>();
    for (let i = 0; i < 6000; i++) {
      if (r[i * 4 + 3] === 1) { specks++; continue; }
      const key = `${c[i * 3]},${c[i * 3 + 1]},${c[i * 3 + 2]}`;
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
      expect(r[i * 4 + 3]).toBeGreaterThan(0);
      expect(r[i * 4 + 3]).toBeLessThanOrEqual(0.95);
    }
    expect(specks / 6000).toBeGreaterThan(0.09);
    expect(specks / 6000).toBeLessThan(0.15);
    const seedCount = DEFAULT_FRAGMENTS.reduce((n, t) => n + t.count, 0);
    expect(sizes.size).toBeLessThanOrEqual(seedCount);
    const counts = [...sizes.values()].sort((x, y) => y - x);
    // Mixed sizes: the biggest fragment is many times the median one.
    expect(counts[0]! / counts[Math.floor(counts.length / 2)]!).toBeGreaterThan(4);
  });

  it('bounds the geometry generously so dispersed matter is not culled', () => {
    const g = sampleMatter(sphere(), 500, { seed: 4 });
    expect(g.boundingSphere!.radius).toBeGreaterThanOrEqual(6);
  });
});

describe('seededRandom', () => {
  it('returns values in [0, 1) and repeats for the same seed', () => {
    const a = seededRandom(42), b = seededRandom(42);
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('matter materials', () => {
  it('share one uniforms object across sprite, depth and thickness passes', () => {
    const u = createMatterUniforms();
    const sprite = createMatterMaterial(u);
    const liquid = createMatterLiquidMaterials(u);
    expect(sprite.uniforms.uDisperse).toBe(u.uDisperse);
    expect(liquid.depth.uniforms.uDisperse).toBe(u.uDisperse);
    expect(liquid.thickness.uniforms.uTime).toBe(u.uTime);
    expect(liquid.depth.defines).toHaveProperty('DEPTH_PASS');
    expect(sprite.defines).not.toHaveProperty('DEPTH_PASS');
  });

  it('opts into strand motion across the three passes together', () => {
    const u = createMatterUniforms();
    const sprite = createMatterMaterial(u);
    const { depth, thickness } = createMatterLiquidMaterials(u);
    expect(u.uStrandWeight.value).toBe(0);
    u.uStrandWeight.value = 0.7;
    for (const pass of [sprite, depth, thickness]) {
      expect(pass.uniforms.uStrandWeight).toBe(u.uStrandWeight);
      expect(pass.uniforms.uStrandWeight!.value).toBe(0.7);
      pass.dispose();
    }
  });

  it('keeps an older caller’s shared uniforms and defaults to the original fall', () => {
    const { uStrandWeight: _, ...legacy } = createMatterUniforms();
    const sprite = createMatterMaterial(legacy);
    const { depth, thickness } = createMatterLiquidMaterials(legacy);
    expect(legacy).not.toHaveProperty('uStrandWeight');
    for (const pass of [sprite, depth, thickness]) {
      expect(pass.uniforms.uStrandWeight!.value).toBe(0);
      expect(pass.uniforms.uDisperse).toBe(legacy.uDisperse);
      pass.dispose();
    }
  });

  it('declares every uniform the vertex program reads', () => {
    const u = createMatterUniforms();
    const declared = [...MATTER_VERTEX.matchAll(/uniform\s+\w+\s+([^;]+);/g)]
      .flatMap((m) => m[1]!.split(',').map((s) => s.trim().replace(/\[.*\]$/, '')))
      .filter((n) => !['uRadius', 'uDepthScale'].includes(n));
    for (const name of declared) expect(u, name).toHaveProperty(name);
  });

  it('defaults the cursor to Push with a 0.22 reach', () => {
    const u = createMatterUniforms();
    expect(u.uMode.value).toBe(MatterCursor.push);
    expect(u.uReachK.value).toBeCloseTo(1 / 0.22 ** 2);
  });
});

describe('matterFormWeights', () => {
  it('splits Solid, Liquid and Gas and crossfades between neighbours', () => {
    expect(matterFormWeights(0)).toEqual({ solid: 1, liquid: 0, gas: 0 });
    expect(matterFormWeights(1)).toEqual({ solid: 0, liquid: 1, gas: 0 });
    expect(matterFormWeights(2)).toEqual({ solid: 0, liquid: 0, gas: 1 });
    const mid = matterFormWeights(1.5);
    expect(mid.liquid).toBeCloseTo(0.5);
    expect(mid.gas).toBeCloseTo(0.5);
  });
});

describe('uForm', () => {
  it('defaults to off, so uState alone still sets the Form', () => {
    expect(createMatterUniforms().uForm.value.toArray()).toEqual([0, 0, 0, 0]);
  });

  it('takes over the Form weights in the vertex program when its w is set', () => {
    expect(MATTER_VERTEX).toContain('uniform vec4 uForm;');
    expect(MATTER_VERTEX).toMatch(/if\(uForm\.w>0\.\)\{wS=uForm\.x;wG=uForm\.z;\} float wL=1\.-wS-wG;/);
  });

  it('is shared with the liquid passes', () => {
    const u = createMatterUniforms();
    expect(createMatterLiquidMaterials(u).uniforms.uForm).toBe(u.uForm);
  });
});

describe('matterQuality', () => {
  it('follows the QualityManager tier', () => {
    const qm = new QualityManager({ capabilityProbe: () => true });
    expect(matterQuality(qm.profile)).toMatchObject({ particleScale: 1, fluid: true, fluidResolution: 1 });
    qm.forceTier('REDUCED');
    expect(matterQuality(qm.profile)).toMatchObject({ particleScale: 0.5, fluid: true, fluidResolution: 0.5 });
    qm.forceTier('FALLBACK');
    expect(matterQuality(qm.profile)).toMatchObject({ particleScale: 0, fluid: false });
  });
});

describe('FluidPass', () => {
  it('keeps the ripple origin in the pool when a parented camera moves', () => {
    const camera = new THREE.PerspectiveCamera();
    const rig = new THREE.Group();
    rig.add(camera);
    const particle = createMatterUniforms();
    const pass = new FluidPass(camera, particle);
    const u = (pass as unknown as { compositeMaterial: THREE.ShaderMaterial }).compositeMaterial.uniforms;
    const renderer = {
      getClearColor: () => new THREE.Color(), getClearAlpha: () => 1,
      setClearColor: vi.fn(), setRenderTarget: vi.fn(), clear: vi.fn(), render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;
    const read = new THREE.WebGLRenderTarget(12, 8);
    const write = read.clone();
    pass.setSize(12, 8);
    const sample = new THREE.Vector3(0.4, -0.9, 0.15);
    const check = (amount: number) => {
      rig.updateMatrixWorld(true);
      particle.uDisperse.value = amount;
      pass.render(renderer, write, read);
      const p = sample.clone().applyMatrix4(camera.matrixWorldInverse);
      p.applyMatrix3(u.uViewToWorld!.value).add(u.uOrigin!.value);
      expect(p.distanceTo(sample)).toBeLessThan(1e-6);
      // The same pour drives particle placement and the maximum optical depth.
      expect(u.uDisperse!.value).toBe(amount);
    };
    camera.position.set(0, 1, 4);
    check(0.2);
    rig.rotation.set(-0.2, 0.85, 0);
    rig.position.x = 0.45;
    camera.position.z = 5;
    check(0.85);
    pass.dispose();
    read.dispose();
    write.dispose();
  });

  it('sizes its targets from resolution and keeps depth scale in step with the camera', () => {
    const camera = new THREE.PerspectiveCamera(35, 2, 0.1, 100);
    const pass = new FluidPass(camera, createMatterUniforms());
    pass.setSize(1000, 500);
    const full = pass.liquidUniforms.uDepthScale.value;
    expect(full).toBeCloseTo(500 / (2 * Math.tan(THREE.MathUtils.degToRad(17.5))));
    pass.setQuality({ resolution: 0.5 });
    expect(pass.liquidUniforms.uDepthScale.value).toBeCloseTo(full / 2);
    pass.dispose();
  });

  it('takes its finish from a look, clamped, and keeps what a partial look leaves out', () => {
    const pass = new FluidPass(new THREE.PerspectiveCamera(), createMatterUniforms());
    const u = (pass as unknown as { compositeMaterial: THREE.ShaderMaterial }).compositeMaterial.uniforms;
    pass.setLook({ tint: 0xffd24a, metal: 3, opacity: -2, roughness: 0.3 });
    expect(u.uMetal!.value).toBe(1);
    expect(u.uOpaque!.value).toBe(0);
    expect(u.uRough!.value).toBeCloseTo(0.3);
    expect((u.uTint!.value as THREE.Color).getHex()).toBe(0xffd24a);
    pass.setLook({ metal: 0.5 });
    expect(u.uMetal!.value).toBe(0.5);
    expect(u.uRough!.value).toBeCloseTo(0.3); // untouched
    pass.dispose();
  });

  it('reflects an environment cube while one is set, and the gradient again when it is cleared', () => {
    const pass = new FluidPass(new THREE.PerspectiveCamera(), createMatterUniforms());
    const u = (pass as unknown as { compositeMaterial: THREE.ShaderMaterial }).compositeMaterial.uniforms;
    expect(u.uEnv!.value).toBe(0);
    const cube = new THREE.CubeTexture(Array.from({ length: 6 }, () => ({ width: 64, height: 64 })) as unknown as HTMLImageElement[]);
    pass.setEnvironment(cube, 1.4, 0.5);
    expect(u.uEnv!.value).toBe(1);
    expect(u.uEnvGain!.value).toBeCloseTo(1.4);
    expect(u.uEnvRot!.value).toBeCloseTo(0.5);
    expect(u.uEnvLod!.value).toBe(6); // log2(64): the blurriest mip stands in for ambient light
    pass.setEnvironment(null);
    expect(u.uEnv!.value).toBe(0);
    expect(u.tEnv!.value).toBeNull();
    pass.dispose();
  });

  it('disposes every target and material it owns, but not the shared particle geometry', () => {
    const pass = new FluidPass(new THREE.PerspectiveCamera(), createMatterUniforms());
    const geometry = sampleMatter(sphere(), 200, { seed: 5 });
    pass.setGeometry(geometry);
    const disposeGeometry = vi.spyOn(geometry, 'dispose');
    const disposeTarget = vi.spyOn(THREE.WebGLRenderTarget.prototype, 'dispose');
    const disposeMaterial = vi.spyOn(THREE.ShaderMaterial.prototype, 'dispose');
    pass.dispose();
    expect(disposeTarget).toHaveBeenCalledTimes(4);
    expect(disposeMaterial).toHaveBeenCalledTimes(4); // depth, thickness, blur, composite
    expect(disposeGeometry).not.toHaveBeenCalled();
    disposeTarget.mockRestore();
    disposeMaterial.mockRestore();
  });
});

describe('viewUnprojection / pixelsPerUnit', () => {
  const W = 1400, H = 900;
  const cameras: Record<string, () => THREE.PerspectiveCamera> = {
    centred: () => new THREE.PerspectiveCamera(50, W / H, 0.1, 100),
    zoomed: () => { const c = new THREE.PerspectiveCamera(35, W / H, 0.1, 100); c.zoom = 1.7; return c; },
    // Framed clear of a 360 px panel and a 60 px top bar, as Forma's editor does.
    'off-centre': () => { const c = new THREE.PerspectiveCamera(50, W / H, 0.1, 100); c.setViewOffset(W, H, 180, -30, W, H); return c; },
    'off-centre and zoomed': () => { const c = new THREE.PerspectiveCamera(50, W / H, 0.1, 100); c.zoom = 0.8; c.setViewOffset(W, H, -220, 90, W, H); return c; },
  };
  const points = [new THREE.Vector3(0, 0, -6), new THREE.Vector3(1.1, -0.7, -4.2), new THREE.Vector3(-2.3, 1.6, -9)];
  /** What the composite shader's vpos() computes. */
  const reconstruct = (ndc: THREE.Vector3, depth: number, u: THREE.Vector4) =>
    new THREE.Vector3((ndc.x + u.z) * u.x, (ndc.y + u.w) * u.y, -1).multiplyScalar(depth);

  for (const [name, make] of Object.entries(cameras)) {
    it(`recovers view positions from NDC and depth with a ${name} lens`, () => {
      const camera = make();
      camera.updateProjectionMatrix();
      const u = viewUnprojection(camera.projectionMatrix, new THREE.Vector4());
      for (const p of points) {
        const ndc = p.clone().applyMatrix4(camera.projectionMatrix);
        expect(reconstruct(ndc, -p.z, u).distanceTo(p)).toBeLessThan(1e-9);
      }
    });

    it(`sizes a world unit in pixels with a ${name} lens`, () => {
      const camera = make();
      camera.updateProjectionMatrix();
      const a = new THREE.Vector3(0, 0, -5).applyMatrix4(camera.projectionMatrix);
      const b = new THREE.Vector3(0, 1, -5).applyMatrix4(camera.projectionMatrix);
      expect(pixelsPerUnit(camera.projectionMatrix, H) / 5).toBeCloseTo(((b.y - a.y) / 2) * H, 6);
    });
  }

  it('differs from the centred-lens shortcut exactly when the lens is off-centre or zoomed', () => {
    const shortcut = (c: THREE.PerspectiveCamera) => { const t = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)); return new THREE.Vector4(t * c.aspect, t, 0, 0); };
    for (const [name, make] of Object.entries(cameras)) {
      const camera = make();
      camera.updateProjectionMatrix();
      const u = viewUnprojection(camera.projectionMatrix, new THREE.Vector4());
      const same = u.clone().sub(shortcut(camera)).length() < 1e-9;
      expect(same, name).toBe(name === 'centred');
    }
  });

  it('FluidPass reads its unprojection from the camera each frame', () => {
    const camera = cameras['off-centre']!();
    camera.updateProjectionMatrix();
    const pass = new FluidPass(camera, createMatterUniforms());
    pass.setSize(W, H);
    const composite = (pass as unknown as { compositeMaterial: THREE.ShaderMaterial }).compositeMaterial;
    const u = composite.uniforms.uUnproj!.value as THREE.Vector4;
    expect(u.z).toBeCloseTo(camera.projectionMatrix.elements[8]!, 12);
    expect(u.z).not.toBe(0);
    expect(pass.liquidUniforms.uDepthScale.value).toBeCloseTo(pixelsPerUnit(camera.projectionMatrix, H), 9);
    pass.dispose();
  });
});

describe('MatterFlow', () => {
  it('is off by default: still water and zero gain', () => {
    const u = createMatterUniforms();
    expect(u.uFlowGain.value).toBe(0);
    expect(u.uFlow.value).toBeInstanceOf(THREE.DataTexture);
    expect(Array.from((u.uFlow.value as THREE.DataTexture).image.data as Uint8Array).slice(0, 2)).toEqual([128, 128]);
    expect(createMatterUniforms().uFlow.value).toBe(u.uFlow.value);
    expect(MATTER_VERTEX).toContain('uniform sampler2D uFlow');
  });

  it('stores a direction per cell, clamped, with zero exact and bad values stilled', () => {
    const flow = new MatterFlow(4, 3);
    expect(flow.at(2, 1)).toEqual([0, 0]);
    const seen: [number, number][] = [];
    flow.fill((u, v, out) => {
      seen.push([u, v]);
      if (u < 0.25) { out[0] = 5; out[1] = -5; }
      else if (u < 0.5) { out[0] = Number.NaN; out[1] = Infinity; }
      else if (u < 0.75) { out[0] = 0.5; out[1] = -0.25; }
    });
    expect(seen).toHaveLength(12);
    expect(seen[0]).toEqual([0.125, 1 / 6]);
    expect(flow.at(0, 0)).toEqual([1, -1]);
    expect(flow.at(1, 2)).toEqual([0, 0]);
    expect(flow.at(2, 1)[0]).toBeCloseTo(0.5, 2);
    expect(flow.at(2, 1)[1]).toBeCloseTo(-0.25, 2);
    expect(flow.at(3, 0)).toEqual([0, 0]);
    flow.clear();
    expect(flow.at(0, 0)).toEqual([0, 0]);
    flow.dispose();
  });

  it('shares its uniforms with the liquid passes', () => {
    const u = createMatterUniforms();
    const liquid = createMatterLiquidMaterials(u);
    const flow = new MatterFlow();
    u.uFlow.value = flow.texture;
    expect(liquid.uniforms.uFlowGain).toBe(u.uFlowGain);
    expect(liquid.uniforms.uFlow.value).toBe(flow.texture);
    flow.dispose();
  });
});
