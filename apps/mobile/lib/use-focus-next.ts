// Where focus goes after a tap that swaps or removes the control that was pressed (DMS8 QA minor 3),
// as the web's director screens do (apps/events/components/director.tsx focusNext, checkin.tsx's
// count): a screen names its targets, says which one takes focus after the next render, and this
// moves it there once that target is on screen. On the web that is the element's own focus; on a
// phone it is the screen reader's focus (nothing moves when none is running).
import { useCallback, useEffect, useRef } from "react";
import { AccessibilityInfo, findNodeHandle, Platform } from "react-native";

/** Moves focus to a drawn control or text. Does nothing for a target that isn't drawn. */
export function moveFocus(node: unknown): void {
  if (!node) return;
  if (Platform.OS === "web") {
    (node as { focus?: () => void }).focus?.();
    return;
  }
  // Deprecated pair (findNodeHandle + setAccessibilityFocus); the replacement is AccessibilityInfo.sendAccessibilityEvent(node, "focus").
  const tag = findNodeHandle(node as Parameters<typeof findNodeHandle>[0]);
  if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
}

/**
 * `target(name)` is a ref for the control or text that can take focus; `focusNext(name)` says it
 * takes focus after the next render (or as soon as it is drawn). `first` takes focus on the first
 * render it is drawn in, for a view opened straight into a question or a list.
 */
export function useFocusNext<K extends string>(first: K | null = null) {
  const next = useRef<K | null>(first);
  const nodes = useRef(new Map<K, unknown>());
  useEffect(() => {
    const name = next.current;
    if (!name) return;
    const node = nodes.current.get(name);
    if (!node) return;
    next.current = null;
    moveFocus(node);
  });
  const focusNext = useCallback((name: K | null) => {
    next.current = name;
  }, []);
  const target = useCallback(
    (name: K) => (node: unknown) => {
      if (node) nodes.current.set(name, node);
      else nodes.current.delete(name);
    },
    [],
  );
  return { focusNext, target };
}
