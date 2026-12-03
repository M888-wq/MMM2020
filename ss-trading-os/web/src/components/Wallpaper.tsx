import { useEffect, useRef } from "react";

const DUNES = [
  "M0 560 C220 520 380 600 560 560 S900 480 1100 540 S1420 600 1600 540 V1000 H0Z",
  "M0 650 C180 610 360 700 600 650 S960 590 1180 640 S1460 700 1600 660 V1000 H0Z",
  "M0 760 C260 700 420 800 700 750 S1080 690 1320 760 S1520 790 1600 770 V1000 H0Z",
  "M0 870 C300 820 520 900 820 860 S1240 820 1600 880 V1000 H0Z",
];

/**
 * Decorative 3D scene behind the app: Apple colored light in the sky and four dune layers at different depths.
 * With a fine pointer (mouse, trackpad) the scene tilts a few degrees towards it, so the layers move at
 * different speeds (parallax). Static on touch screens and when the device asks for reduced motion.
 */
export function Wallpaper() {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const fine = window.matchMedia("(pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || reduce.matches) return;
    let frame = 0;
    let x = 0;
    let y = 0;
    const onMove = (e: PointerEvent) => {
      x = e.clientX / window.innerWidth - 0.5;
      y = e.clientY / window.innerHeight - 0.5;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        el.style.setProperty("--tilt-x", `${(-y * 3).toFixed(2)}deg`);
        el.style.setProperty("--tilt-y", `${(x * 5).toFixed(2)}deg`);
      });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div className="wall" aria-hidden>
      <div className="wall-stage" ref={stage}>
        <div className="wall-sky" />
        <div className="wall-glow wall-glow-1" />
        <div className="wall-glow wall-glow-2" />
        <div className="wall-glow wall-glow-3" />
        {DUNES.map((d, i) => (
          <svg key={i} className={`wall-dune wall-dune-${i + 1}`} viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice">
            <path d={d} />
          </svg>
        ))}
      </div>
    </div>
  );
}
