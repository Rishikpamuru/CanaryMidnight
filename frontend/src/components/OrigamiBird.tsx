import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * A hand-authored low-poly "origami" canary, folded from flat angular
 * triangle panels rather than a smooth/organic model. Each panel is a
 * distinct flat-shaded facet (own material, own normal) so directional
 * light rakes across the folds the way it would across real creased paper.
 *
 * Design: a near-planar side-profile silhouette, built almost entirely in
 * the camera's view plane (the XY plane) with only slight per-panel Z
 * offsets (roughly 0.05-0.3 units) to suggest folded facets - not panels
 * scattered through deep 3D space. The bird faces left: a thin beak points
 * left, a small angular head sits above it, a neck of elongated panels
 * arches up and back into a rounded-angular body mass, a wing sits layered
 * forward of the body, an open tail fan reaches up and to the right, and a
 * lighter cream belly strip runs along the bottom edge of the neck/body to
 * give the classic origami light-top/dark-bottom split. Palette is canary
 * yellow/gold with a pale cream belly/underside, in keeping with the
 * bird's namesake color rather than the green/tan of a reference origami
 * crane.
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

  // All coordinates live close to the XY (camera-facing) plane - Z only
  // varies by small amounts (~0.05-0.3) per panel to suggest folded paper
  // facets, not depth. Bird faces left (-X).

  // ---- beak: one thin elongated wedge, front-left, tip pointing left and -
  // slightly down --------------------------------------------------------
  const beakTip = new THREE.Vector3(-1.55, -0.04, 0.0);
  const beakTop = new THREE.Vector3(-1.05, 0.17, 0.03);
  const beakBottom = new THREE.Vector3(-1.05, -0.18, -0.03);
  addPanel(bird, beakTop, beakBottom, beakTip, BEAK, 0.6);

  // ---- head: a small angular wedge directly behind/above the beak -------
  const headTop = new THREE.Vector3(-0.9, 0.47, 0.06);
  const headBack = new THREE.Vector3(-0.65, 0.32, 0.08);
  const headBottom = new THREE.Vector3(-0.8, -0.06, 0.0);
  addPanel(bird, beakTop, headTop, headBack, GOLD_3);
  addPanel(bird, beakTop, headBack, headBottom, GOLD_2);
  addPanel(bird, headBottom, beakBottom, beakTop, GOLD_2);

  // ---- neck: three elongated panels arching up from the head and back --
  // down into the body, the instantly-readable swan-like S-curve ---------
  const neckPeak = new THREE.Vector3(-0.4, 0.95, 0.12);
  const neckLowFront = new THREE.Vector3(-0.28, -0.03, 0.05);
  const neckLow = new THREE.Vector3(-0.12, 0.0, 0.03);
  const backStart = new THREE.Vector3(-0.05, 0.72, 0.08);
  addPanel(bird, headBack, neckPeak, neckLowFront, GOLD_1);
  addPanel(bird, neckPeak, neckLow, neckLowFront, GOLD_3);
  addPanel(bird, neckPeak, backStart, neckLow, GOLD_2);

  // ---- body: the largest cluster of panels, a rounded-angular mass in --
  // the center-right of the silhouette, fanned around a central point and
  // tapering toward the back ----------------------------------------------
  const bodyCenter = new THREE.Vector3(0.25, 0.22, 0.0);
  const shoulder = new THREE.Vector3(0.25, 0.8, 0.1);
  const tailBase = new THREE.Vector3(0.6, 0.66, 0.06);
  const tailBaseBottom = new THREE.Vector3(0.65, 0.08, -0.02);
  const backBottom = new THREE.Vector3(0.4, -0.3, -0.04);
  addPanel(bird, bodyCenter, neckLow, backStart, GOLD_2);
  addPanel(bird, bodyCenter, backStart, shoulder, GOLD_1);
  addPanel(bird, bodyCenter, shoulder, tailBase, GOLD_3);
  addPanel(bird, bodyCenter, tailBase, tailBaseBottom, GOLD_1);
  addPanel(bird, bodyCenter, tailBaseBottom, backBottom, GOLD_2);
  addPanel(bird, bodyCenter, backBottom, neckLow, GOLD_3);

  // ---- belly: a lighter cream strip along the bottom edge of the -------
  // neck/body, giving the light-top/dark-bottom origami split -------------
  const neckBottom = new THREE.Vector3(-0.4, -0.15, -0.02);
  const bodyBottom = new THREE.Vector3(0.05, -0.45, -0.05);
  addPanel(bird, headBottom, neckLow, neckBottom, CREAM);
  addPanel(bird, neckLow, bodyBottom, neckBottom, CREAM_SHADE);
  addPanel(bird, neckLow, backBottom, bodyBottom, CREAM);

  // ---- tail: four panels fanning out from the back of the body toward --
  // the upper-right, a clear open-fan shape --------------------------------
  const tailTip1 = new THREE.Vector3(1.15, 1.0, 0.04);
  const tailTip2 = new THREE.Vector3(1.3, 0.7, 0.08);
  const tailTip3 = new THREE.Vector3(1.25, 0.35, 0.05);
  const tailTip4 = new THREE.Vector3(1.05, 0.05, 0.0);
  addPanel(bird, tailBase, tailTip1, tailTip2, GOLD_3);
  addPanel(bird, tailBase, tailTip2, tailTip3, GOLD_1);
  addPanel(bird, tailBase, tailTip3, tailTip4, GOLD_2);
  addPanel(bird, tailBase, tailTip4, tailBaseBottom, GOLD_3);

  // ---- wing: two layered panels on the body's upper surface, offset ----
  // forward in Z to read as a folded wing crease sitting on top -----------
  const wingRoot = new THREE.Vector3(0.0, 0.6, 0.2);
  const wingMid = new THREE.Vector3(0.22, 0.4, 0.22);
  const wingTip = new THREE.Vector3(0.4, 0.28, 0.24);
  const wingBack = new THREE.Vector3(0.52, 0.62, 0.22);
  addPanel(bird, wingRoot, wingMid, wingBack, GOLD_1);
  addPanel(bird, wingMid, wingTip, wingBack, GOLD_3);

  // ---- feet: two tiny wedges hanging below the body -----------------------
  const footRoot1 = new THREE.Vector3(0.1, -0.4, 0.0);
  const footTip1 = new THREE.Vector3(0.03, -0.62, 0.0);
  const footTip2 = new THREE.Vector3(0.2, -0.62, 0.0);
  addPanel(bird, footRoot1, footTip1, footTip2, BEAK, 0.6);

  const footRoot2 = new THREE.Vector3(0.3, -0.4, -0.05);
  const footTip3 = new THREE.Vector3(0.24, -0.6, -0.05);
  const footTip4 = new THREE.Vector3(0.4, -0.6, -0.05);
  addPanel(bird, footRoot2, footTip3, footTip4, BEAK, 0.6);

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
