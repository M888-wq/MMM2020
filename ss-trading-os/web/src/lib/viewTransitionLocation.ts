import { flushSync } from "react-dom";
import { useBrowserLocation, navigate as browserNavigate } from "wouter/use-browser-location";

type Nav = typeof browserNavigate;

/**
 * wouter location hook whose navigate() runs inside the View Transitions API, so pages cross fade and settle
 * with a small spring. Progressive enhancement: browsers without startViewTransition, or people who ask for
 * reduced motion, get the plain instant navigation. Focus moves to the new page's main region (App.tsx).
 */
export function useViewTransitionLocation(opts?: Parameters<typeof useBrowserLocation>[0]): [string, Nav] {
  const [location] = useBrowserLocation(opts);
  const navigate: Nav = (to, options) => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    // The DOM update in a view transition lands a frame later. Redirects (replace) and the sign in steps
    // (no app shell yet) must switch at once, so nobody types into a page that is about to be replaced.
    const inApp = Boolean(document.querySelector(".shell"));
    if (!doc.startViewTransition || reduce || options?.replace || !inApp) return browserNavigate(to, options);
    doc.startViewTransition(() => flushSync(() => browserNavigate(to, options)));
  };
  return [location, navigate];
}
