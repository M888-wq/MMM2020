import { useEffect, useRef, useState } from "react";

/**
 * Shows a number that counts up to its value when it first appears or changes, like the totals in Apple's
 * Fitness and Stocks apps. Purely visual: the final text is always the exact formatted value, screen readers get
 * the exact value from hidden text, and with reduced motion the value shows at once.
 */
export function CountUp({ value, format, duration = 700 }: { value: number; format: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || typeof requestAnimationFrame !== "function") {
      setShown(value);
      from.current = value;
      return;
    }
    const start = from.current;
    const t0 = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      setShown(p === 1 ? value : Math.round(start + (value - start) * eased));
      if (p < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return (
    <span className="count-up">
      <span className="visually-hidden">{format(value)}</span>
      <span aria-hidden>{format(shown)}</span>
    </span>
  );
}
