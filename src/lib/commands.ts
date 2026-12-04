import { useEffect, useRef } from "react"
import { isTauri, listenFor } from "./platform"

// ── Commands: shortcuts that work the same in the browser and the desktop app ─
// On macOS the app menu takes ⌘-shortcuts before the page sees them, so the
// desktop app sends them here as menu commands. In the browser the same
// commands come from key presses. Either way the topmost handler (the open
// editor, say) gets first go, and text fields keep their usual behaviour.

export type Command =
  | "undo" | "redo" | "selectAll"
  | "newNote" | "newList" | "save" | "refresh" | "closeNote" | "search"
  | "pin" | "archive" | "delete"
  | "toggleSidebar" | "cycleLayout" | "toggleTheme"
  | "settings"

type Handler = (cmd: Command) => boolean

const stack: Handler[] = []

/** Adds a handler while the component is mounted. Return true when handled */
export function useCommands(handler: Handler, active = true) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    const h: Handler = (c) => ref.current(c)
    stack.push(h)
    return () => { const i = stack.indexOf(h); if (i >= 0) stack.splice(i, 1) }
  }, [active])
}

/** Whether a text field has focus, which keeps undo and select all for itself */
export function textFocus() {
  const el = document.activeElement as HTMLElement | null
  return !!el && el.matches("input, textarea, [contenteditable=true], [contenteditable='']")
}

function nativeEdit(cmd: Command) {
  const el = document.activeElement as HTMLInputElement | null
  if (cmd === "selectAll" && el && "select" in el) { el.select(); return true }
  if (cmd === "undo" || cmd === "redo" || cmd === "selectAll") return document.execCommand(cmd)
  return false
}

export function dispatch(cmd: Command) {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i](cmd)) return true
  if (textFocus()) return nativeEdit(cmd)
  return false
}

/** The browser's keys for each command */
export function commandFor(e: KeyboardEvent): Command | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null
  const k = e.key.toLowerCase()
  if (k === "z") return e.shiftKey ? "redo" : "undo"
  if (k === "y" && !e.shiftKey) return "redo"
  if (k === "a" && !e.shiftKey) return "selectAll"
  if (k === "s" && !e.shiftKey) return "save"
  if (k === "f" && !e.shiftKey) return "search"
  if (k === "e" && !e.shiftKey) return "archive"
  if (k === "p" && e.shiftKey) return "pin"
  if (k === "l" && e.shiftKey) return "newList"
  if (k === "g" && e.shiftKey) return "cycleLayout"
  if (k === "d" && e.shiftKey) return "toggleTheme"
  if (k === "\\") return "toggleSidebar"
  if (k === ",") return "settings"
  // ⌘N, ⌘R and ⌘W belong to the browser itself, so the web app uses Alt-free
  // alternatives shown in the UI; the desktop menu sends the real ones
  return null
}

/**
 * Starts listening, once, for the app. Desktop: the menu's commands. Browser:
 * the keys, which go to text fields as normal unless a handler takes them.
 */
export function listenForCommands() {
  const offMenu = isTauri ? listenFor<Command>("menu:command", (c) => { dispatch(c) }) : () => {}
  const key = (e: KeyboardEvent) => {
    const cmd = commandFor(e)
    if (!cmd) return
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i](cmd)) { e.preventDefault(); e.stopPropagation(); return }
    }
  }
  window.addEventListener("keydown", key, true)
  return () => { offMenu(); window.removeEventListener("keydown", key, true) }
}
