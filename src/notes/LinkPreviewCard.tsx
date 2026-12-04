import type { LinkPreview } from "../../shared/model"
import { IconExternal, IconX } from "../icons"
import { openExternal } from "../lib/platform"

// ── A link with its page title, description and image ────────────────────────

export function LinkPreviewCard({ link, compact, onRemove }: { link: LinkPreview, compact?: boolean, onRemove?: () => void }) {
  let host = link.url
  try { host = new URL(link.url).hostname.replace(/^www\./, "") } catch { /* keep raw */ }
  return (
    <div className={`linkcard${compact ? " linkcard--compact" : ""}`}>
      <button type="button" className="linkcard__main" onClick={(e) => { e.stopPropagation(); void openExternal(link.url) }} title={link.url}>
        {link.image && <img className="linkcard__img" src={link.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none" }} />}
        <span className="linkcard__text">
          <span className="linkcard__title">{link.title || host}</span>
          {!compact && link.description && <span className="linkcard__desc">{link.description}</span>}
          <span className="linkcard__host"><IconExternal width={11} height={11} /> {link.siteName || host}</span>
        </span>
      </button>
      {onRemove && <button type="button" className="btn btn--icon btn--sm linkcard__remove" aria-label="Remove link preview" onClick={onRemove}><IconX /></button>}
    </div>
  )
}
