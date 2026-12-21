// ── Turning a card on screen into a picture ───────────────────────────────────
// The browser can draw HTML into an SVG <foreignObject>, and an SVG can be drawn
// onto a canvas. So: copy the card's element with every style written out on it
// (the copy has no stylesheet, so it has to carry its own), swap its pictures
// for inline data, wrap it in an SVG, draw that, and encode the result. No
// library, and nothing leaves the device.

/** Longest side, and total pixels, a canvas is allowed to have (iPhones give up at about 16.7 million) */
const MAX_PIXELS = 12_000_000
const MAX_SIDE = 16_000

/** How sharp to draw it: twice the size where it fits, less for a very tall card, never blurry */
export function pickScale(width: number, height: number, ratio = 2): number {
  const want = Math.min(2, Math.max(1, ratio))
  const fit = Math.sqrt(MAX_PIXELS / Math.max(1, width * height))
  const side = MAX_SIDE / Math.max(width, height, 1)
  return Math.max(0.5, Math.min(want, fit, side))
}

/** A file name from a note's title: lower case, dashes, no odd characters, never empty */
export function imageName(title: string, ext: "png" | "jpg" = "png"): string {
  const slug = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48)
  return `${slug || "note"}.${ext}`
}

export interface CardImage { blob: Blob, mime: "image/png" | "image/jpeg", ext: "png" | "jpg", width: number, height: number }

const blobToDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(b)
})

const toDataUrl = async (src: string): Promise<string | null> => {
  if (src.startsWith("data:")) return src
  try {
    const res = await fetch(src, { referrerPolicy: "no-referrer", credentials: "omit" })
    if (!res.ok) return null
    return await blobToDataUrl(await res.blob())
  } catch { return null }
}

// Styles that only matter while the page is live
const SKIP = /^(transition|animation|cursor|caret|pointer-events|user-select|-webkit-user-select|will-change|view-transition)/

/** Copies `el` with every computed style written onto it, and its pictures turned into data */
async function frozenCopy(el: HTMLElement): Promise<HTMLElement> {
  const copy = el.cloneNode(true) as HTMLElement
  const from = [el, ...el.querySelectorAll<HTMLElement>("*")]
  const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")]
  const jobs: Promise<void>[] = []
  from.forEach((src, i) => {
    const dst = to[i]
    if (!dst) return
    const tag = src.tagName.toLowerCase()
    if (tag === "script" || tag === "style") { dst.remove(); return }
    const cs = getComputedStyle(src)
    let css = ""
    for (let k = 0; k < cs.length; k++) {
      const p = cs[k]
      if (SKIP.test(p)) continue
      css += `${p}:${cs.getPropertyValue(p)};`
    }
    dst.setAttribute("style", css)
    dst.removeAttribute("class")
    dst.removeAttribute("loading")
    dst.removeAttribute("srcset")
    if (dst instanceof HTMLImageElement && src instanceof HTMLImageElement) {
      jobs.push(toDataUrl(src.currentSrc || src.src).then((d) => { if (d) dst.src = d; else dst.remove() }))
    }
    // Backgrounds that point at a picture on this device (a note's own background, say)
    const bg = cs.backgroundImage
    if (bg && /url\(/.test(bg)) {
      jobs.push((async () => {
        let out = bg
        for (const m of bg.matchAll(/url\((["']?)(.*?)\1\)/g)) {
          if (m[2].startsWith("data:")) continue
          const d = await toDataUrl(m[2])
          out = d ? out.replace(m[0], `url("${d}")`) : out.replace(m[0], "none")
        }
        dst.style.setProperty("background-image", out)
      })())
    }
  })
  await Promise.all(jobs)
  return copy
}

const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image()
  img.onload = () => resolve(img)
  img.onerror = () => reject(new Error("The browser couldn't draw this note as a picture"))
  img.src = url
})

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q))

/**
 * Draws `el` (all of it, however tall) and encodes it. "auto" makes a PNG and a
 * high-quality JPEG and keeps the smaller one: flat text compresses best as a
 * PNG, notes with photos as a JPEG. "png" is for the clipboard, which wants PNG.
 */
export async function renderCard(el: HTMLElement, opts: { format?: "auto" | "png", background?: string } = {}): Promise<CardImage> {
  const box = el.getBoundingClientRect()
  const width = Math.ceil(box.width), height = Math.ceil(el.scrollHeight || box.height)
  const copy = await frozenCopy(el)
  // It sits off screen while it's measured; in the picture it sits at the corner
  // (computed styles come with their logical twins, so clear those too or they win)
  for (const p of ["left", "top", "right", "bottom", "inset", "inset-inline", "inset-block", "inset-inline-start", "inset-inline-end", "inset-block-start", "inset-block-end", "inline-size", "block-size"]) copy.style.removeProperty(p)
  copy.style.setProperty("position", "relative")
  copy.style.setProperty("width", `${width}px`)
  copy.style.setProperty("height", `${height}px`)
  copy.style.setProperty("margin", "0")
  copy.style.setProperty("transform", "none")
  const xhtml = new XMLSerializer().serializeToString(copy)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject x="0" y="0" width="${width}" height="${height}">${xhtml}</foreignObject></svg>`
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)
  // WebKit draws a foreignObject blank the first time; once more and it's there
  const scale = pickScale(width, height, window.devicePixelRatio || 1)
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("This browser can't make pictures from notes")
  ctx.fillStyle = opts.background ?? "#ffffff"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

  const png = await toBlob(canvas, "image/png")
  if (!png) throw new Error("Couldn't make the picture (it may be too tall for this device)")
  if (opts.format === "png") return { blob: png, mime: "image/png", ext: "png", width: canvas.width, height: canvas.height }
  const jpg = await toBlob(canvas, "image/jpeg", 0.9)
  if (jpg && jpg.size < png.size) return { blob: jpg, mime: "image/jpeg", ext: "jpg", width: canvas.width, height: canvas.height }
  return { blob: png, mime: "image/png", ext: "png", width: canvas.width, height: canvas.height }
}

/** Resolves once the card's pictures have loaded (or given up), so none are caught half-drawn */
export async function pictureReady(el: HTMLElement, timeout = 8000): Promise<void> {
  const start = Date.now()
  for (;;) {
    const pending = [...el.querySelectorAll("img")].some((i) => !i.complete) || !!el.querySelector('[title="Loading…"]')
    if (!pending || Date.now() - start > timeout) break
    await new Promise((r) => setTimeout(r, 80))
  }
  await Promise.all([...el.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)))
  await document.fonts?.ready
}
