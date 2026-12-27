"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const STORAGE_KEY = "wiki:sidebar-width";
const MIN_WIDTH = 184;
const DEFAULT_WIDTH = 244;
const MAX_WIDTH = 400;

export function ResizableSidebar({
  children,
  collapsed = false,
}: {
  children: ReactNode;
  collapsed?: boolean;
}) {
  const [preferredWidth, setPreferredWidth] = useState(DEFAULT_WIDTH);
  const [maxWidth, setMaxWidth] = useState(MAX_WIDTH);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(STORAGE_KEY));
      if (saved >= MIN_WIDTH && saved <= MAX_WIDTH) setPreferredWidth(saved);
    } catch {
      // The sidebar remains resizable when browser storage is disabled.
    }
    const updateLimit = () => {
      setMaxWidth(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(window.innerWidth * 0.4))));
    };
    updateLimit();
    window.addEventListener("resize", updateLimit);
    return () => window.removeEventListener("resize", updateLimit);
  }, []);

  const clamp = (value: number) => Math.max(MIN_WIDTH, Math.min(maxWidth, Math.round(value)));
  const width = clamp(dragWidth ?? preferredWidth);

  function saveWidth(value: number) {
    setPreferredWidth(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      // Keep the in-memory preference for this session.
    }
  }

  return (
    <aside
      id="workspace-sidebar"
      style={{ width: collapsed ? 68 : width }}
      className="@container relative shrink-0 h-screen bg-[#06192b] bg-[radial-gradient(ellipse_at_top_left,rgba(20,184,166,0.11),transparent_40%),linear-gradient(165deg,transparent_45%,rgba(2,8,23,0.52))] text-slate-100 flex flex-col border-r border-sky-200/15 select-none z-20"
    >
      {children}
      {!collapsed && <div
        role="separator"
        tabIndex={0}
        aria-label="调整侧栏宽度"
        aria-controls="workspace-sidebar"
        aria-orientation="vertical"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={maxWidth}
        aria-valuenow={width}
        aria-valuetext={`${width} 像素`}
        title="拖动调整侧栏宽度，双击恢复默认"
        className={`group absolute inset-y-0 -right-1.5 w-3 flex items-center justify-center cursor-col-resize touch-none outline-none hover:bg-emerald-400/10 focus-visible:bg-emerald-400/20 ${
          dragWidth !== null ? "bg-emerald-400/15" : ""
        }`}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { pointerId: event.pointerId, offset: event.clientX - width };
          setDragWidth(width);
        }}
        onPointerMove={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          setDragWidth(clamp(event.clientX - drag.current.offset));
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          saveWidth(clamp(event.clientX - drag.current.offset));
          drag.current = null;
          setDragWidth(null);
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.pointerId !== event.pointerId) return;
          drag.current = null;
          setDragWidth(null);
        }}
        onDoubleClick={() => saveWidth(DEFAULT_WIDTH)}
        onKeyDown={(event) => {
          const steps: Record<string, number> = {
            ArrowLeft: width - 8,
            ArrowRight: width + 8,
            Home: MIN_WIDTH,
            End: maxWidth,
          };
          const next = steps[event.key];
          if (next === undefined) return;
          event.preventDefault();
          saveWidth(clamp(next));
        }}
      >
        <span
          className={`w-[3px] h-10 rounded-full transition-colors group-hover:bg-emerald-300 group-focus-visible:bg-emerald-300 ${
            dragWidth !== null ? "bg-emerald-300" : "bg-sky-200/35"
          }`}
        />
      </div>}
    </aside>
  );
}
