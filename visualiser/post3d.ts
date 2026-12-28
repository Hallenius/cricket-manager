// The finishing passes over the 3D picture: the scene is drawn in high dynamic
// range, a subtle bloom is added round anything brighter than white (lamps, lit
// stumps, glints off a helmet), and then it's tone mapped for the screen.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { LITE } from './proctex.ts';

/** Sunlit whites stay under the threshold (the lights are set with that in mind; exposure comes after), so only lamps and glints glow. */
export const BLOOM = { threshold: 0.85, strength: 0.3, radius: 0.45 };

/** Draws the scene through bloom and tone mapping, and keeps the picture the shape of its canvas. */
export class Post {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private w = 0;
  private h = 0;
  private dpr = 0;
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer = renderer;
    // The composer draws to its own buffers, so it does the anti-aliasing too.
    this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold);
    // Bloom is soft anyway: work it out at a lower resolution, lower still on phones.
    const size = this.bloom.setSize.bind(this.bloom), k = LITE ? 0.4 : 0.6;
    this.bloom.setSize = (w, h) => size(Math.max(32, Math.round(w * k)), Math.max(32, Math.round(h * k)));
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }
  /** Match a canvas `w` by `h` CSS pixels; does nothing if it already does. */
  resize(w: number, h: number, dpr: number) {
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
  }
  set bloomOn(on: boolean) { this.bloom.enabled = on; }
  render() { this.composer.render(0); }
  dispose() { for (const p of this.composer.passes) p.dispose(); this.composer.dispose(); }
}
