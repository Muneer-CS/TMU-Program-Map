import { useLayoutEffect, type RefObject } from "react";

const tabTargets = 'a[href], button, input, select, textarea, [tabindex]';

export function useMobileCourseSheet(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  openerRef?: RefObject<HTMLElement | null>,
  backdropRef?: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    const viewport = window.matchMedia("(max-width: 820px)");
    const opener = openerRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    let unlock: (() => void) | undefined;

    const sync = () => {
      if (!viewport.matches) {
        unlock?.();
        unlock = undefined;
        return;
      }
      if (unlock) return;
      const inactive: HTMLElement[] = [];
      for (let child: HTMLElement = panel; child.parentElement && child.parentElement !== document.body; child = child.parentElement) {
        for (const sibling of child.parentElement.children) {
          if (sibling !== child && sibling !== backdropRef?.current && sibling instanceof HTMLElement && !sibling.inert) {
            sibling.inert = true;
            inactive.push(sibling);
          }
        }
      }
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-modal", "true");
      const focusable = () => [...panel.querySelectorAll<HTMLElement>(tabTargets)].filter((element) =>
        element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0);
      focusable()[0]?.focus({ preventScroll: true });
      const trapTab = (event: KeyboardEvent) => {
        if (event.key !== "Tab" || event.defaultPrevented) return;
        const items = focusable();
        const first = items[0];
        const last = items.at(-1);
        const current = document.activeElement;
        if (!panel.contains(current) || (event.shiftKey ? current === first : current === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus({ preventScroll: true });
        }
      };
      panel.addEventListener("keydown", trapTab);
      unlock = () => {
        panel.removeEventListener("keydown", trapTab);
        panel.removeAttribute("role");
        panel.removeAttribute("aria-modal");
        for (const sibling of inactive) sibling.inert = false;
      };
    };

    sync();
    viewport.addEventListener("change", sync);
    return () => {
      viewport.removeEventListener("change", sync);
      if (unlock) {
        unlock();
        if (opener?.isConnected && opener.getClientRects().length) opener.focus({ preventScroll: true });
      }
    };
  }, [open, openerRef, panelRef, backdropRef]);
}
