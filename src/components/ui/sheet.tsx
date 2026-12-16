"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Snap = "half" | "full";
const HEIGHT: Record<Snap, string> = { half: "58dvh", full: "92dvh" };

/**
 * Mobile bottom sheet (Apple Maps / Google Maps style), on every screen size.
 * Opens at half height; drag the handle up for full height, down to shrink or close.
 * `snap="auto"` opens at a height that fits short content instead.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
  initialSnap = "half",
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  initialSnap?: Snap | "auto";
}) {
  const [snap, setSnap] = useState<Snap | "auto">(initialSnap);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<number | null>(null);

  // reset to the opening height each time the sheet opens
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setSnap(initialSnap);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const onDown = (e: React.PointerEvent) => {
    start.current = e.clientY;
    setDragging(true);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (dragging && start.current !== null) setDragY(e.clientY - start.current);
  };
  const onUp = () => {
    if (start.current === null) return;
    const dy = dragY;
    start.current = null;
    setDragging(false);
    setDragY(0);
    if (Math.abs(dy) < 6) return setSnap((s) => (s === "full" ? "half" : "full")); // tap toggles
    if (dy < -60) setSnap("full");
    else if (dy > 60) {
      if (snap === "full") setSnap("half");
      else onClose();
    }
  };

  return (
    <div className={cn("fixed inset-0 z-50", !open && "pointer-events-none")} aria-hidden={!open}>
      <div
        className={cn("absolute inset-0 bg-ink-950/40 transition-opacity", open ? "opacity-100" : "opacity-0")}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "absolute inset-x-0 bottom-0 mx-auto flex w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl",
          !dragging && "transition-[transform,height] duration-200 ease-out",
          open ? "" : "translate-y-full",
        )}
        style={{
          height: snap === "auto" ? undefined : HEIGHT[snap],
          maxHeight: "92dvh",
          transform: open && dragY ? `translateY(${Math.max(dragY, -40)}px)` : undefined,
        }}
      >
        <div
          className="flex cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          aria-label={snap === "full" ? "Drag down to shrink" : "Drag up to expand"}
        >
          <span className="h-1.5 w-10 rounded-full bg-ink-200" />
        </div>
        <div className="flex items-center justify-between px-5 pb-2">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-full p-1.5 text-ink-500 hover:bg-ink-100" aria-label="Close">
            <X className="size-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
        {footer && <div className="border-t border-ink-100 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}
