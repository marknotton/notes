import { useEffect, useState, type SVGProps } from "react"
import { IconLabel } from "../../icons"

// ── Label icons ───────────────────────────────────────────────────────────────
// 1,200+ line icons from Lucide (ISC licence), generated into the app by
// scripts/gen-label-icons.mjs, so there is nothing to fetch and they work offline.
// They load as their own chunk, only once a label has an icon or the picker is
// opened, so the main bundle doesn't grow. Drawn at 16px with a 1.5 stroke like
// the rest of the app's icons (Lucide's grid is 24px, so the stroke is 2.25 there).

type Icons = Record<string, string>
let icons: Icons | null = null
let loading: Promise<Icons> | null = null

export function loadIcons(): Promise<Icons> {
  return (loading ??= import("./icons.generated").then((m) => { icons = m.ICONS; return icons }))
}

export function loadIconTags() {
  return import("./tags.generated").then((m) => m.ICON_TAGS)
}

export const iconTitle = (name: string) => name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())

/** The icon set, once it has loaded (null until then) */
export function useIcons(wanted = true): Icons | null {
  const [, bump] = useState(0)
  useEffect(() => {
    if (!wanted || icons) return
    let live = true
    void loadIcons().then(() => { if (live) bump((n) => n + 1) })
    return () => { live = false }
  }, [wanted])
  return icons
}

type P = Omit<SVGProps<SVGSVGElement>, "name"> & { name?: string, size?: number }

/** A label's icon, or the plain label tag when it has none (or while the icon set loads) */
export function LabelIcon({ name, size = 16, ...p }: P) {
  const set = useIcons(!!name)
  const body = name ? set?.[name] : undefined
  if (name && !set) return <svg width={size} height={size} aria-hidden="true" {...p} />
  if (!body) return <IconLabel {...p} />
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p} dangerouslySetInnerHTML={{ __html: body }} />
  )
}
