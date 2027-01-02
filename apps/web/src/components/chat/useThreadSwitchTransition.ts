import { useLayoutEffect, useRef } from "react";

const DISTANCE_PX = 28;
const DURATION_MS = 240;
const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Threads lower in the sidebar arrive from below. Document order avoids a layout read mid-switch. */
function entersFromAbove(ownerDocument: Document, previousKey: string, nextKey: string): boolean {
  const row = (key: string) =>
    ownerDocument.querySelector(`li[data-thread-item="${CSS.escape(key)}"]`);
  const previous = row(previousKey);
  const next = row(nextKey);
  return (
    previous !== null &&
    next !== null &&
    (previous.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_PRECEDING) !== 0
  );
}

/** Slides a conversation in when its thread changes, and again once an uncached one has loaded. */
export function useThreadSwitchTransition(threadKey: string, loading: boolean) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const shownRef = useRef({ threadKey, loading, fromAbove: false });
  const animationRef = useRef<Animation | null>(null);
  const switchedAtRef = useRef(Number.NEGATIVE_INFINITY);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a Web Animation on the committed conversation before it paints
  useLayoutEffect(() => {
    const shown = shownRef.current;
    const switched = shown.threadKey !== threadKey;
    const loaded = !switched && shown.loading && !loading;
    const element = elementRef.current;
    const ownerDocument = element?.ownerDocument;
    const fromAbove =
      switched && ownerDocument
        ? entersFromAbove(ownerDocument, shown.threadKey, threadKey)
        : shown.fromAbove;
    shownRef.current = { threadKey, loading, fromAbove };
    if (!element || (!switched && !loaded)) return;

    // Flicking through threads shows each one at once; a quick load joins the slide under way.
    const now = performance.now();
    const settled = now - switchedAtRef.current > DURATION_MS;
    if (switched) {
      switchedAtRef.current = now;
      animationRef.current?.cancel();
    }
    if (
      !settled ||
      ownerDocument?.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    animationRef.current = element.animate(
      [
        { opacity: 0, transform: `translateY(${fromAbove ? -DISTANCE_PX : DISTANCE_PX}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: DURATION_MS, easing: EASING },
    );
  }, [loading, threadKey]);

  return elementRef;
}
