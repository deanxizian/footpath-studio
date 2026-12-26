import { useId, useLayoutEffect, useRef, useState } from "react";

// Anchor to the trigger, including the visible area above the phone keyboard.
function place(menu, trigger) {
  const rect = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  const bottom =
    (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
  if (rect.bottom < 0 || rect.top > window.innerHeight) return false;
  const below = bottom - rect.bottom - 18;
  const above = rect.top - (viewport?.offsetTop ?? 0) - 18;
  const up = below < Math.min(320, menu.scrollHeight) && above > below;
  const x = rect.left + rect.width / 2 - menu.offsetWidth / 2;
  menu.style.left =
    Math.max(
      10,
      Math.min(x, document.documentElement.clientWidth - menu.offsetWidth - 10),
    ) + "px";
  menu.style.maxHeight = Math.max(85, up ? above : below) + "px";
  menu.style.top =
    (up ? rect.top - 8 - menu.offsetHeight : rect.bottom + 8) + "px";
  menu.style.transformOrigin = up ? "bottom" : "top";
  return true;
}

export function useAnchoredPanel() {
  const trigger = useRef(null);
  const panel = useRef(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    trigger.current.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const menu = panel.current;
    const anchor = trigger.current;
    const update = () => {
      if (!place(menu, anchor)) setOpen(false);
    };
    const dismiss = (event) => {
      if (!menu.contains(event.target) && !anchor.contains(event.target))
        setOpen(false);
    };
    update();
    const resize = new ResizeObserver(update);
    resize.observe(menu);
    resize.observe(anchor);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      resize.disconnect();
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, [open]);

  return { trigger, panel, id, open, setOpen, close };
}
