import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * A hand-authored low-poly "origami" canary, folded from flat angular
 * triangle panels rather than a smooth/organic model. Each panel is a
 * distinct flat-shaded facet (own material, own normal) so directional
 * light rakes across the folds the way it would across real creased paper.
 *
 * Design: a perched bird facing forward-left, body tapering to a raised
 * tail fan, a single angular wing folded along its side, a short pointed
 * beak, and a small crest fold on the head - a different pose/silhouette
 * from a generic "flying bird with two symmetric wings" reference. Palette
 * is canary yellow/gold with a pale cream belly/underside panel, in keeping
 * with the bird's namesake color rather than the green/tan of a reference
 * origami crane.
 */

// Flat-shaded triangle panel: three explicit vertices, a computed face
// normal (so lighting reads as one flat facet, not smoothed across
// neighbours), and its own material so adjoining folds can be tinted
// slightly differently the way light catches adjacent paper creases.
const addPanel = (
  group: THREE.Group,
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  color: number,
  roughness = 0.75,
): void => {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z]);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: 0.05,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  group.add(mesh);
};

const GOLD_1 = 0xf4c430; // primary canary yellow
const GOLD_2 = 0xe0a915; // deeper gold fold, shadow side
const GOLD_3 = 0xffd766; // lighter gold, sun-facing fold
const CREAM = 0xf7ecd0; // belly/underside
const CREAM_SHADE = 0xe8d9ac; // belly fold in shadow
const BEAK = 0xd97b3c; // small warm-orange beak

const buildBird = (): THREE.Group => {
  const bird = new THREE.Group();

  // ---- body: two angular side panels meeting along a dorsal ridge, plus
  // a cream belly panel underneath -----------------------------------
  const nose = new THREE.Vector3(0.95, 0.15, 0);
  const ridgeFront = new THREE.Vector3(0.15, 0.55, 0);
  const ridgeBack = new THREE.Vector3(-0.75, 0.35, 0);
  const tailTop = new THREE.Vector3(-1.15, 0.05, 0);
  const bellyFront = new THREE.Vector3(0.55, -0.35, 0);
  const bellyBack = new THREE.Vector3(-0.85, -0.3, 0);

  const rightFlank = new THREE.Vector3(0.05, 0.05, 0.5);
  const leftFlank = new THREE.Vector3(0.05, 0.05, -0.5);

  // right side (sun-facing) panels
  addPanel(bird, nose, ridgeFront, rightFlank, GOLD_3);
  addPanel(bird, ridgeFront, ridgeBack, rightFlank, GOLD_1);
  addPanel(bird, ridgeBack, tailTop, rightFlank, GOLD_2);
  addPanel(bird, rightFlank, bellyFront, nose, CREAM);
  addPanel(bird, rightFlank, bellyBack, bellyFront, CREAM_SHADE);
  addPanel(bird, rightFlank, tailTop, bellyBack, CREAM_SHADE);

  // left side (shadow-facing) panels, slightly darker per facet
  addPanel(bird, nose, leftFlank, ridgeFront, GOLD_2);
  addPanel(bird, ridgeFront, leftFlank, ridgeBack, GOLD_2);
  addPanel(bird, ridgeBack, leftFlank, tailTop, GOLD_2);
  addPanel(bird, leftFlank, nose, bellyFront, CREAM_SHADE);
  addPanel(bird, leftFlank, bellyFront, bellyBack, CREAM_SHADE);
  addPanel(bird, leftFlank, bellyBack, tailTop, CREAM_SHADE);

  // ---- head: small angular block forward of the nose, with a crest fold -
  const headTop = new THREE.Vector3(1.05, 0.65, 0);
  const headFront = new THREE.Vector3(1.35, 0.3, 0);
  const headR = new THREE.Vector3(0.95, 0.35, 0.22);
  const headL = new THREE.Vector3(0.95, 0.35, -0.22);
  addPanel(bird, nose, headR, headTop, GOLD_3);
  addPanel(bird, nose, headTop, headL, GOLD_2);
  addPanel(bird, headTop, headR, headFront, GOLD_1);
  addPanel(bird, headTop, headFront, headL, GOLD_2);
  addPanel(bird, headR, headFront, headL, CREAM);

  // crest: a small raised triangular fold on top of the head
  const crestTip = new THREE.Vector3(1.15, 0.95, 0);
  addPanel(bird, headTop, headR, crestTip, GOLD_3);
  addPanel(bird, headTop, crestTip, headL, GOLD_2);

  // beak: a short pointed wedge off the front of the head
  const beakTip = new THREE.Vector3(1.65, 0.18, 0);
  const beakBaseTop = new THREE.Vector3(1.35, 0.32, 0.1);
  const beakBaseBottom = new THREE.Vector3(1.35, 0.05, 0);
  addPanel(bird, beakBaseTop, headFront, beakTip, BEAK);
  addPanel(bird, headFront, beakBaseBottom, beakTip, BEAK, 0.6);
  addPanel(bird, beakBaseBottom, beakBaseTop, beakTip, BEAK, 0.6);

  // ---- wing: a single folded angular wing along the right flank, made of -
  // three creased sub-panels stepping down and back ----------------------
  const wingRoot = new THREE.Vector3(0.15, 0.35, 0.42);
  const wingFold1 = new THREE.Vector3(-0.25, 0.15, 0.75);
  const wingFold2 = new THREE.Vector3(-0.65, -0.05, 0.6);
  const wingTip = new THREE.Vector3(-1.05, -0.25, 0.35);
  const wingBaseLow = new THREE.Vector3(-0.35, -0.1, 0.32);

  addPanel(bird, wingRoot, wingFold1, wingBaseLow, GOLD_1);
  addPanel(bird, wingFold1, wingFold2, wingBaseLow, GOLD_2);
  addPanel(bird, wingFold2, wingTip, wingBaseLow, GOLD_3);

  // ---- tail: an angular fan of three narrow panels behind the body ------
  const tailBaseTop = new THREE.Vector3(-0.95, 0.2, 0.12);
  const tailBaseBottom = new THREE.Vector3(-0.95, -0.15, -0.12);
  const tailTip1 = new THREE.Vector3(-1.75, 0.35, 0.35);
  const tailTip2 = new THREE.Vector3(-1.9, 0.02, 0);
  const tailTip3 = new THREE.Vector3(-1.7, -0.32, -0.35);

  addPanel(bird, tailBaseTop, tailTip1, tailTip2, GOLD_3);
  addPanel(bird, tailBaseTop, tailTip2, tailBaseBottom, GOLD_1);
  addPanel(bird, tailBaseBottom, tailTip2, tailTip3, GOLD_2);

  // ---- feet: two tiny angular wedges under the belly, grounding the pose -
  const footFrontTop = new THREE.Vector3(0.3, -0.35, 0.1);
  const footFrontTip = new THREE.Vector3(0.42, -0.62, 0.16);
  const footFrontTip2 = new THREE.Vector3(0.18, -0.62, 0.1);
  addPanel(bird, footFrontTop, footFrontTip, footFrontTip2, BEAK, 0.6);

  const footBackTop = new THREE.Vector3(-0.45, -0.32, -0.08);
  const footBackTip = new THREE.Vector3(-0.32, -0.6, -0.14);
  const footBackTip2 = new THREE.Vector3(-0.58, -0.6, -0.08);
  addPanel(bird, footBackTop, footBackTip, footBackTip2, BEAK, 0.6);

  bird.scale.setScalar(1.35);
  return bird;
};

const MAX_TILT_RAD = (24 * Math.PI) / 180;
const LERP_FACTOR = 0.08;

/**
 * Mounts a small Three.js scene containing the low-poly origami canary and
 * makes it tilt toward the cursor. Purely decorative - overlays the hero
 * wordmark on the home page - so it renders with a transparent background
 * and never intercepts pointer events itself.
 */
export const OrigamiBird = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) {
      return undefined;
    }

    const scene = new THREE.Scene();

    const getSize = (): { width: number; height: number } => {
      const rect = canvas.getBoundingClientRect();
      const width = rect.width > 0 ? rect.width : 440;
      const height = rect.height > 0 ? rect.height : 440;
      return { width, height };
    };

    const { width, height } = getSize();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0.3, 6.2);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);

    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    const key = new THREE.DirectionalLight(0xfff2d0, 1.3);
    key.position.set(3, 4, 4);
    const rim = new THREE.PointLight(0xffe9b0, 0.6, 20);
    rim.position.set(-4, -1, 3);
    scene.add(ambient, key, rim);

    const bird = buildBird();
    scene.add(bird);

    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };

    const handleMouseMove = (event: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const halfSpan = Math.max(window.innerWidth, window.innerHeight) / 2;
      const nx = (event.clientX - centerX) / halfSpan;
      const ny = (event.clientY - centerY) / halfSpan;
      target.x = Math.max(-1, Math.min(1, nx));
      target.y = Math.max(-1, Math.min(1, ny));
    };
    window.addEventListener('mousemove', handleMouseMove);

    const handleResize = (): void => {
      const size = getSize();
      camera.aspect = size.width / size.height;
      camera.updateProjectionMatrix();
      renderer.setSize(size.width, size.height, false);
    };
    window.addEventListener('resize', handleResize);

    let frameId = 0;
    const animate = (): void => {
      current.x += (target.x - current.x) * LERP_FACTOR;
      current.y += (target.y - current.y) * LERP_FACTOR;

      bird.rotation.y = current.x * MAX_TILT_RAD;
      bird.rotation.x = -current.y * MAX_TILT_RAD;

      renderer.render(scene, camera);
      frameId = requestAnimationFrame(animate);
    };
    frameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('resize', handleResize);

      bird.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) {
            child.material.forEach((material) => material.dispose());
          } else {
            child.material.dispose();
          }
        }
      });
      renderer.dispose();
    };
  }, []);

  return <canvas ref={canvasRef} className="origami-bird-canvas" aria-hidden="true" />;
};
