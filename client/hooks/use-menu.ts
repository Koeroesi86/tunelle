import { useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/** The item that a key of a menu moves to, from the one at `from` of `count` */
const moves: Record<string, ((from: number, count: number) => number) | undefined> = {
  ArrowDown: (from, count) => (from + 1) % count,
  ArrowUp: (from, count) => (from - 1 + count) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
};

/**
 * The keys and the focus of a button with a menu, for the element that holds both (`rootProps`).
 * `open` is whether anything is shown, `listed` whether that is the menu itself. See docs/development/accessibility.md
 */
export const useMenu = (open: boolean, close: () => void, listed = open) => {
  const root = useRef<HTMLDivElement>(null);
  const items = () => Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="menu"] button:not(:disabled)') ?? []);

  /** Closes, and gives the focus back to the button of the menu, the first one in the root */
  const dismiss = () => {
    root.current?.querySelector('button')?.focus();
    close();
  };

  useEffect(() => {
    if (!listed) return;

    const found = items();
    (found.find((item) => item.getAttribute('aria-checked') === 'true') ?? found[0])?.focus();
  }, [listed]);

  // a press outside, and Escape when the focus is nowhere in the root
  useEffect(() => {
    if (!open) return undefined;

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;

      event.preventDefault();
      dismiss();
    };
    const onPointer = (event: PointerEvent) => event.target instanceof Node && !root.current?.contains(event.target) && close();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (!open) return;

    // Escape closes the menu only: a page that also listens leaves it alone
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }

    const found = items();
    const from = found.findIndex((item) => item === event.target);
    if (from < 0) return;
    // the browser goes on from the button of the menu to what is next to it
    if (event.key === 'Tab') return dismiss();

    const to = moves[event.key]?.(from, found.length);
    if (to === undefined) return;

    event.preventDefault();
    found[to].focus();
  };

  return { dismiss, rootProps: { ref: root, onKeyDown } };
};
