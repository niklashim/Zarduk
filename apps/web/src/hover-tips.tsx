import { useEffect, useRef, useState } from "react";

/**
 * App-wide hover descriptions. Any element with `data-tip` (or a `title`)
 * shows its text after hovering, or keyboard-focusing, for `delay` ms. The
 * native `title` tooltip is suppressed while hovering so only one appears.
 */
export function HoverTips({ delay = 2000 }: { delay?: number }) {
  const [tip, setTip] = useState<{
    text: string;
    left: number;
    top: number;
    above: boolean;
  } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: HTMLElement | null = null;
    let savedTitle: string | null = null;
    const restore = () => {
      if (current && savedTitle !== null)
        current.setAttribute("title", savedTitle);
      savedTitle = null;
    };
    const hide = () => {
      clearTimeout(timer);
      setTip(null);
      restore();
      current = null;
    };
    const arm = (target: EventTarget | null) => {
      const el =
        target instanceof Element
          ? target.closest<HTMLElement>("[data-tip], [title]")
          : null;
      if (el === current) return;
      hide();
      if (!el) return;
      const text = el.dataset.tip || el.getAttribute("title");
      if (!text?.trim()) return;
      current = el;
      if (el.hasAttribute("title")) {
        savedTitle = el.getAttribute("title");
        el.removeAttribute("title");
      }
      timer = setTimeout(() => {
        if (!current?.isConnected) return;
        const r = current.getBoundingClientRect();
        const above = r.bottom + 90 > window.innerHeight;
        setTip({
          text,
          left: Math.min(
            Math.max(8, r.left + r.width / 2 - 160),
            window.innerWidth - 328,
          ),
          top: above ? r.top - 8 : r.bottom + 8,
          above,
        });
      }, delay);
    };
    const pointer = (e: PointerEvent) => {
      if (e.pointerType !== "touch") arm(e.target);
    };
    const focus = (e: FocusEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.matches?.(":focus-visible")) arm(el);
    };
    const leave = (e: PointerEvent) => {
      if (current && !current.contains(e.relatedTarget as Node | null)) hide();
    };
    document.addEventListener("pointerover", pointer);
    document.addEventListener("pointerout", leave);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", pointer);
      document.removeEventListener("pointerout", leave);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      window.removeEventListener("scroll", hide, true);
    };
  }, [delay]);
  if (!tip) return null;
  return (
    <div
      ref={box}
      role="tooltip"
      className={tip.above ? "hover-tip above" : "hover-tip"}
      style={{ left: tip.left, top: tip.top }}
    >
      {tip.text}
    </div>
  );
}
