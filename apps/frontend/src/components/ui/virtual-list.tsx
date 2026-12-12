"use client";

import { useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";

type VirtualListProps<T> = {
  items: T[];
  itemHeight: number;
  maxHeight: number;
  overscan?: number;
  revealIndex?: number;
  className?: string;
  emptyState?: ReactNode;
  itemKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
};

export function VirtualList<T>({
  items,
  itemHeight,
  maxHeight,
  overscan = 4,
  revealIndex,
  className,
  emptyState,
  itemKey,
  renderItem,
}: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);

  const viewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || revealIndex == null || revealIndex < 0 || revealIndex >= items.length) return;
    const top = revealIndex * itemHeight;
    if (top < view.scrollTop) view.scrollTop = top;
    else if (top + itemHeight > view.scrollTop + view.clientHeight) view.scrollTop = top + itemHeight - view.clientHeight;
    setScrollTop(view.scrollTop);
  }, [revealIndex, itemHeight, items.length]);

  if (items.length === 0) {
    return emptyState ? <div className={className}>{emptyState}</div> : null;
  }

  const viewportHeight = Math.min(maxHeight, items.length * itemHeight);
  const totalHeight = items.length * itemHeight;
  const startIndex = Math.max(0, Math.floor(Math.min(scrollTop, totalHeight - viewportHeight) / itemHeight) - overscan);
  const visibleCount = Math.ceil(viewportHeight / itemHeight) + overscan * 2;
  const endIndex = Math.min(items.length, startIndex + visibleCount);
  const offsetTop = startIndex * itemHeight;
  const visibleItems = items.slice(startIndex, endIndex);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  };

  return (
    <div className={className}>
      <div ref={viewport} className="virtual-list__viewport" style={{ maxHeight: `${maxHeight}px`, height: `${viewportHeight}px` }} onScroll={handleScroll}>
        <div className="virtual-list__spacer" style={{ height: `${totalHeight}px` }}>
          <div className="virtual-list__content" style={{ transform: `translateY(${offsetTop}px)` }}>
            {visibleItems.map((item, index) => (
              <div key={itemKey(item, startIndex + index)} className="virtual-list__row" style={{ minHeight: `${itemHeight}px` }}>
                {renderItem(item, startIndex + index)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
