import { useEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';

/** How far Alt and the arrow keys move an item */
const arrowSteps: Record<string, number | undefined> = { ArrowUp: -1, ArrowDown: 1 };

/**
 * Reordering a list by dragging its items, or with Alt and the arrow keys on the item that has the focus.
 * `items` is the list as shown, a new one once something moved. `overIndex` is where a dragged item would land.
 */
export const useReorder = (items: readonly unknown[] | undefined, onMove: (id: number, toIndex: number) => void) => {
  const dragged = useRef<number | undefined>(undefined);
  const [overIndex, setOverIndex] = useState<number | undefined>(undefined);
  // the place of the item that the keyboard moved: an item that moves in the page loses the focus
  const movedTo = useRef<{ list: ParentNode; index: number } | undefined>(undefined);

  useEffect(() => {
    if (!movedTo.current) return;

    movedTo.current.list.querySelector<HTMLElement>(`:scope > [data-reorder-index="${movedTo.current.index}"]`)?.focus();
    movedTo.current = undefined;
  }, [items]);

  const reset = () => {
    dragged.current = undefined;
    setOverIndex(undefined);
  };

  const itemProps = (id: number, index: number) => ({
    draggable: true,
    'data-reorder-index': index,
    'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
    // the keys move the item that has the focus, not a button inside it
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const step = event.altKey && event.target === event.currentTarget ? arrowSteps[event.key] : undefined;
      if (!step) return;

      event.preventDefault();
      // the first item has no place above and the last none below
      const list = event.currentTarget.parentElement;
      if (!list || index + step < 0 || index + step >= (items?.length ?? 0)) return;

      movedTo.current = { list, index: index + step };
      onMove(id, index + step);
    },
    onDragStart: (event: DragEvent) => {
      dragged.current = id;
      event.dataTransfer.effectAllowed = 'move';
      // Firefox-like engines need data to start a drag
      event.dataTransfer.setData('text/plain', String(id));
    },
    onDragOver: (event: DragEvent) => {
      // a drag from outside the list (a file, a text) is not ours to take
      if (dragged.current === undefined) return;

      event.preventDefault();
      setOverIndex(index);
    },
    onDrop: (event: DragEvent) => {
      if (dragged.current === undefined) return;

      event.preventDefault();
      onMove(dragged.current, index);
      reset();
    },
    onDragEnd: reset,
  });

  return { itemProps, overIndex };
};
