import { useEffect, useRef } from 'react';

const MAX_TILT_DEG = 20;
const LERP_FACTOR = 0.08;

/**
 * The flat "origami" bird - a gold/white low-poly paper-fold illustration,
 * authored as an SVG - presented as a 2D card that tilts toward the cursor
 * via a CSS 3D transform. Not a WebGL mesh: a flat plane with perspective
 * tilt, smoothed (lerped) each frame the same way the prior Three.js
 * version smoothed its rotation, just driving a CSS transform string
 * instead of a THREE.Group's rotation.
 */
export const OrigamiBird = () => {
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (wrap === null) {
      return undefined;
    }

    const target = { x: 0, y: 0 };
    const current = { x: 0, y: 0 };

    const handleMouseMove = (event: MouseEvent): void => {
      const rect = wrap.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const halfSpan = Math.max(window.innerWidth, window.innerHeight) / 2;
      const nx = (event.clientX - centerX) / halfSpan;
      const ny = (event.clientY - centerY) / halfSpan;
      target.x = Math.max(-1, Math.min(1, nx));
      target.y = Math.max(-1, Math.min(1, ny));
    };
    window.addEventListener('mousemove', handleMouseMove);

    let frameId = 0;
    const animate = (): void => {
      current.x += (target.x - current.x) * LERP_FACTOR;
      current.y += (target.y - current.y) * LERP_FACTOR;

      const rotateY = current.x * MAX_TILT_DEG;
      const rotateX = -current.y * MAX_TILT_DEG;
      // Must re-include the base translate(-50%, -50%) from styles.css -
      // this script owns the element's transform entirely once mounted.
      wrap.style.transform = `translate(-50%, -50%) perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg)`;

      frameId = requestAnimationFrame(animate);
    };
    frameId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener('mousemove', handleMouseMove);
    };
  }, []);

  return (
    <div ref={wrapRef} className="origami-bird-canvas" aria-hidden="true">
      <svg viewBox="120 210 740 610" role="img" aria-label="Folded paper bird in gold and white">
        <g stroke="rgba(90,62,0,.28)" strokeWidth={1.6} strokeLinejoin="round">
          {/* rear wing layer peeking above the front wing */}
          <polygon points="452,301 818,236 827,259 461,314" fill="#C4901C" />
          {/* back / shoulder */}
          <polygon points="341,359 453,307 589,578 474,490" fill="#D9A424" />
          {/* upper wing */}
          <polygon points="453,307 818,247 589,578" fill="#E4AF2A" />
          {/* lower wing */}
          <polygon points="589,578 792,729 521,776 516,677" fill="#F2C64B" />
          {/* white belly */}
          <polygon points="219,529 474,490 516,677 370,648" fill="#FFFFFF" />
          <polygon points="219,529 370,648 262,556" fill="#F1EEE6" />
          {/* small white wedge under the tail side */}
          <polygon points="516,677 521,776 486,712" fill="#F1EEE6" />
          {/* breast */}
          <polygon points="341,359 474,490 219,529" fill="#E4AF2A" />
          {/* head */}
          <polygon points="206,344 341,359 219,529" fill="#F2C64B" />
          {/* beak */}
          <polygon points="167,445 206,344 218,414" fill="#FFDA1F" />
        </g>
        {/* creases */}
        <g stroke="rgba(90,62,0,.16)" strokeWidth={1.4} fill="none" strokeLinecap="round">
          <line x1={341} y1={359} x2={219} y2={529} />
          <line x1={474} y1={490} x2={516} y2={677} />
          <line x1={589} y1={578} x2={516} y2={677} />
        </g>
      </svg>
    </div>
  );
};
