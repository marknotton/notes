import type { ReactNode } from "react"
import { IconArchive, IconCard, IconBell, IconText, IconTrash, IconUsers, IconPencil, IconFolder, IconPlus } from "../icons"
import { LabelIcon } from "../lib/labelIcons"
import { inkOf, type LabelStyles } from "../lib/labelStyles"
import type { View } from "./view"

// ── Navigation ────────────────────────────────────────────────────────────────

export interface GroupNav { id: string, name: string, members?: number }

interface Props {
  view: View
  setView: (v: View) => void
  labels: string[]
  styles: LabelStyles
  /** Opens the label editor, or the menu for it (right click or long press) */
  onEditLabel: (label: string) => void
  onLabelMenu: (label: string, anchor: HTMLElement) => void
  groups: GroupNav[]
  counts: { notes: number, reminders: number, cards: number, archive: number, trash: number }
  collapsed: boolean
  mobileOpen: boolean
  onCloseMobile: () => void
  onEditLabels: () => void
  onManageGroups?: () => void
  footer?: ReactNode
}

const eq = (a: View, b: View) => JSON.stringify(a) === JSON.stringify(b)

export function Sidebar({ view, setView, labels, styles, onEditLabel, onLabelMenu, groups, counts, collapsed, mobileOpen, onCloseMobile, onEditLabels, onManageGroups, footer }: Props) {
  const go = (v: View) => { setView(v); onCloseMobile() }
  const item = (v: View, icon: ReactNode, label: string, count?: number) => (
    <button key={label} className={`nav${eq(view, v) ? " is-active" : ""}`} onClick={() => go(v)} title={label} aria-current={eq(view, v) ? "page" : undefined}>
      {icon}<span className="nav__label">{label}</span>{!!count && <span className="nav__count">{count}</span>}
    </button>
  )
  return (
    <>
      {mobileOpen && <div className="scrim" onClick={onCloseMobile} />}
      <nav className={`sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-open" : ""}`} aria-label="Notes">
        {item({ kind: "notes" }, <IconText />, "Notes")}
        {item({ kind: "reminders" }, <IconBell />, "Reminders", counts.reminders)}
        {counts.cards > 0 && item({ kind: "cards" }, <IconCard />, "Cards", counts.cards)}

        {(groups.length > 0 || onManageGroups) && (
          <div className="sidebar__heading">
            <span className="panel__label">Groups</span>
            {onManageGroups && <button className="btn btn--icon btn--sm" aria-label="Manage groups" title="Manage groups" onClick={onManageGroups}><IconPencil /></button>}
          </div>
        )}
        {groups.map((g) => item({ kind: "group", groupId: g.id }, <IconUsers />, g.name, g.members))}
        {groups.length === 0 && onManageGroups && (
          <button className="nav" onClick={() => { onManageGroups(); onCloseMobile() }} title="Groups are for sharing notes with other people">
            <IconPlus /><span className="nav__label">Share with a group</span>
          </button>
        )}
        {groups.length > 0 && item({ kind: "shared" }, <IconFolder />, "All shared")}

        <div className="sidebar__heading">
          <span className="panel__label">Labels</span>
          <button className="btn btn--icon btn--sm" aria-label="Edit labels" title="Edit labels" onClick={onEditLabels}><IconPencil /></button>
        </div>
        {labels.map((l) => {
          const v: View = { kind: "label", label: l }
          const st = styles[l]
          const active = eq(view, v)
          return (
            <div key={l} className={`nav-row${active ? " is-active" : ""}`} onContextMenu={(e) => { e.preventDefault(); onLabelMenu(l, e.currentTarget) }}>
              <button className={`nav${active ? " is-active" : ""}${st?.colour ? " nav--tinted" : ""}`} onClick={() => go(v)} title={l} aria-current={active ? "page" : undefined}
                style={st?.colour ? { "--label-ink": inkOf(st.colour) } as React.CSSProperties : undefined}>
                <LabelIcon name={st?.icon} className="nav__icon" /><span className="nav__label">{l}</span>
              </button>
              <button className="btn btn--icon btn--sm nav-row__edit" aria-label={`Edit ${l}`} title="Edit this label's look" onClick={() => onEditLabel(l)}><IconPencil /></button>
            </div>
          )
        })}

        <div style={{ height: 10 }} />
        {item({ kind: "archive" }, <IconArchive />, "Archive")}
        {item({ kind: "trash" }, <IconTrash />, "Bin", counts.trash)}
        {footer && <div className="sidebar__more">{footer}</div>}
      </nav>
    </>
  )
}
