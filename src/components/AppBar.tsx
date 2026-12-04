import type { MouseEvent } from "react"
import { isDesktop, startWindowDrag } from "../lib/platform"

// ── Title strip (desktop only) ────────────────────────────────────────────────
// The Mac window draws its traffic lights over the top of the page (Overlay
// title bar), so the desktop app keeps a slim strip for them and for dragging
// the window. The top bar below is also a drag region between its controls.

export function AppBar() {
  if (!isDesktop) return <div aria-hidden="true" />
  const drag = (e: MouseEvent) => {
    if (e.button === 0 && e.target === e.currentTarget) void startWindowDrag()
  }
  return <header className="appbar" data-tauri-drag-region onMouseDown={drag} />
}
