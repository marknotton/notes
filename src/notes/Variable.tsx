import { createPortal } from "react-dom"
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { Node } from "@tiptap/core"
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react"
import type { Editor } from "@tiptap/react"
import type { RichNode } from "../../shared/model"
import {
  BLANK_VARIABLE, NAME_RE, RESERVED, VARIABLE_NODE, collectDefs, depsOf, findLoop, isNetwork, nameKey, refsIn, toDef, type Computed, type VariableDef, type VariableKind
} from "../../shared/variables"
import { Modal } from "../components/Dialogs"
import { IconRefresh, IconTrash } from "../icons"
import { evaluateNote, liveFor, refreshNote, useLiveVersion } from "../lib/variables/engine"
import { GLOBAL_ID, getGlobalDefs, globalDoc, setGlobal } from "../lib/variables/library"
import { secretNames, subscribeSecrets, secretsVersion } from "../lib/variables/secrets"
import { isTrusted, subscribeTrust, trust, trustVersion } from "../lib/variables/trust"

// ── Variables in the text ─────────────────────────────────────────────────────
// A chip that reads as plain text but holds a value that is worked out: a fixed
// value, a formula over other variables, a web request or a script. Its
// definition lives in the chip itself (so it syncs, backs up and encrypts with the
// note). See shared/variables.ts for the rules, src/lib/variables for the rest.

/** The note the editor belongs to. Without it (the description box), chips can be read but not made */
export interface VariableHostInfo { noteId: string, persist: boolean }
export const VariableHost = createContext<VariableHostInfo | null>(null)

/** Worked-out variables for read-only text (cards, included notes) */
export const VarScope = createContext<Map<string, Computed> | null>(null)

const KINDS: { id: Exclude<VariableKind, "ref">, label: string, hint: string }[] = [
  { id: "value", label: "Text", hint: "A fixed value. It can use other variables, like Hello {name}." },
  { id: "formula", label: "Formula", hint: "Maths on other variables, like {price} * {qty} * 1.2. Variable names go in { }." },
  { id: "http", label: "Web request", hint: "Asks a web address for an answer, like Home Assistant, your own app or any API." },
  { id: "script", label: "Script", hint: "A little JavaScript that returns a value. It runs in a sandbox and can only use fetch and other variables." }
]

const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 45) return "just now"
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86_400)} days ago`
}

/** What a chip says, and how it looks */
function describe(d: VariableDef, c: Computed | undefined, trusted: boolean) {
  const missing = !c
  const text = missing ? d.value : c.value === undefined ? "" : c.text
  const lost = missing && d.kind === "ref"
  // With a last known value saved in the chip, a failure is only a hint, never an error
  const failed = ((!!c?.error && c.value === undefined) || lost) && !d.value
  const fallback = ((!!c?.error && c.value === undefined) || lost) && !!d.value
  const state = failed ? "error" : c?.error || fallback ? "warn" : isNetwork(d.kind) && !trusted ? "idle" : "ok"
  const title = fallback && !lost ? `${d.name} looks offline or broken: ${c?.error}. Showing the last known value (${d.value})` : lost ? `There's no variable called “${d.name}”. Add it in the note, or under Settings → Variables` : failed ? `${d.name}: ${c?.error}` : c?.error ? `${d.name} looks offline or broken: ${c.error}. Showing the last known value${c.text ? ` (${c.text})` : ""}` : isNetwork(d.kind) && !trusted ? `${d.name}: not refreshed, this device hasn't been told to run it` : `${d.name}`
  return { text: lost || fallback ? d.value || d.name : failed ? d.name : text, state, title }
}

// ── The chip in the editor ──

function useEditorTick(editor: Editor) {
  const [n, setN] = useState(0)
  useEffect(() => { const f = () => setN((x) => x + 1); editor.on("update", f); return () => { editor.off("update", f) } }, [editor])
  return n
}

function VariableView({ node, editor, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const host = useContext(VariableHost)
  const tick = useEditorTick(editor)
  const lv = useLiveVersion()
  useSyncExternalStore(subscribeTrust, trustVersion)
  const [open, setOpen] = useState(false)
  const d = toDef(node.attrs)
  const scope = useMemo(() => {
    const defs = collectDefs(editor.getJSON() as RichNode)
    return { defs, computed: evaluateNote(defs, host?.noteId ?? "") }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, tick, lv, host?.noteId])
  const own = scope.defs.get(nameKey(d.name))
  const shown = describe(own ?? d, scope.computed.get(nameKey(d.name)), host ? isTrusted(host.noteId, scope.defs) : false)
  const text = shown.text || (d.value && !scope.computed.get(nameKey(d.name)) ? d.value : "") || d.name || "variable"

  return (
    <NodeViewWrapper as="span" className={`var-chip var-chip--${shown.state}${selected ? " is-selected" : ""}`} title={shown.title} role="button" tabIndex={0} data-var={d.name}
      onClick={() => { if (editor.isEditable && host) setOpen(true) }}
      onKeyDown={(e: React.KeyboardEvent) => { if ((e.key === "Enter" || e.key === " ") && host) { e.preventDefault(); setOpen(true) } }}>
      {text}
      {open && host && createPortal(
        // React events bubble out of a portal into the chip, so keep them from being taken for clicks on the chip
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <VariableDialog editor={editor} host={host} existing={d} onClose={() => setOpen(false)}
            onSave={(next, rename) => { updateAttributes({ ...next }); if (rename) renameRefs(editor, rename.from, rename.to, node.attrs.name as string) }}
            onMakeGlobal={(g) => updateAttributes({ ...BLANK_VARIABLE, kind: "ref", name: g.name, value: g.value })}
            onRemove={() => { setOpen(false); deleteNode() }} />
        </div>, document.body)}
    </NodeViewWrapper>
  )
}

export const Variable = Node.create({
  name: VARIABLE_NODE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return Object.fromEntries(Object.entries(BLANK_VARIABLE).map(([k, v]) => [k, { default: v, rendered: false }]))
  },
  // Pasted or dragged inside the app keeps the whole definition; anywhere else it is just its text
  parseHTML() {
    return [{ tag: "span[data-variable]", getAttrs: (el) => { try { return toDef(JSON.parse((el as HTMLElement).dataset.variable ?? "{}") as Record<string, unknown>) } catch { return false } } }]
  },
  renderHTML({ node }) {
    return ["span", { "data-variable": JSON.stringify(toDef(node.attrs)) }, toDef(node.attrs).value]
  },
  renderText({ node }) { return toDef(node.attrs).value },
  // The chip and its dialog look after their own clicks and keys
  addNodeView() { return ReactNodeViewRenderer(VariableView, { as: "span", stopEvent: () => true }) }
})

// ── Keeping the saved values in step ──

/** Walks every chip in the editor. `fn` returns new attrs to change one */
function eachChip(editor: Editor, fn: (attrs: Record<string, unknown>) => Record<string, unknown> | null) {
  const { tr } = editor.state
  let changed = false
  editor.state.doc.descendants((n, pos) => {
    if (n.type.name !== VARIABLE_NODE) return
    const next = fn(n.attrs)
    if (next) { tr.setNodeMarkup(pos, undefined, { ...n.attrs, ...next }); changed = true }
  })
  if (changed) { tr.setMeta("addToHistory", false); editor.view.dispatch(tr) }
}

/** Writes each chip's current value into it, so exports, search and the API read what the screen shows */
export function syncSnapshots(editor: Editor, noteId: string) {
  const defs = collectDefs(editor.getJSON() as RichNode)
  const computed = evaluateNote(defs, noteId)
  eachChip(editor, (a) => {
    const d = toDef(a)
    const c = computed.get(nameKey(d.name))
    if (!c || c.value === undefined || c.text === d.value) return null
    return { value: c.text, at: Date.now() }
  })
}

/** Renames {from} to {to} wherever other chips use it */
function renameRefs(editor: Editor, from: string, to: string, self: string) {
  const swap = (t: string) => t.replace(/\{([A-Za-z_]\w*)\}/g, (w, n: string) => (nameKey(n) === nameKey(from) ? `{${to}}` : w))
  eachChip(editor, (a) => {
    const d = toDef(a)
    if (d.kind === "ref") return nameKey(d.name) === nameKey(from) ? { name: to } : null
    if (nameKey(d.name) === nameKey(self) && nameKey(self) === nameKey(from)) return null
    const next: Record<string, string> = {}
    for (const k of ["expr", "url", "headers", "body"] as const) { const v = swap(d[k]); if (v !== d[k]) next[k] = v }
    if (d.kind === "script") {
      const e = d.expr.replace(/\bvars\.(\w+)/g, (w, n: string) => (nameKey(n) === nameKey(from) ? `vars.${to}` : w))
      if (e !== d.expr) next.expr = e
    }
    return Object.keys(next).length ? next : null
  })
}

/** Starts refreshing web and script variables while a note is open, and keeps saved values in step as the note is edited */
export function useVariableUpkeep(editor: Editor | null, host: VariableHostInfo | undefined) {
  const noteId = host?.noteId, persist = host?.persist
  useEffect(() => {
    if (!editor || !noteId) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = () => { if (document.visibilityState !== "hidden") void refreshNote({ noteId, doc: editor.getJSON() as RichNode, persist: !!persist }) }
    const onUpdate = () => { clearTimeout(timer); timer = setTimeout(() => { syncSnapshots(editor, noteId); run() }, 700) }
    run()
    const every = setInterval(run, 30_000)
    editor.on("update", onUpdate)
    return () => { clearTimeout(timer); clearInterval(every); editor.off("update", onUpdate) }
  }, [editor, noteId, persist])
}

// ── The dialog ──

const FIELD_LABELS = { name: "Name", kind: "Kind" } as const

export function VariableDialog({ editor, host, existing, onClose, onSave, onRemove, onInsert, onMakeGlobal }: {
  /** Missing when editing the global library in Settings (host.noteId is GLOBAL_ID) */
  editor?: Editor
  host: VariableHostInfo
  /** The chip being edited. Missing: making a new one */
  existing?: VariableDef
  onClose: () => void
  onSave?: (next: VariableDef, rename?: { from: string, to: string }) => void
  onRemove?: () => void
  /** Called once a note's variable has been copied into the global library, so the chip can point at it */
  onMakeGlobal?: (global: VariableDef) => void
  onInsert?: (next: VariableDef) => void
}) {
  const isGlobal = host.noteId === GLOBAL_ID
  const doc = isGlobal ? globalDoc() : editor!.getJSON() as RichNode
  const defs = useMemo(() => collectDefs(doc), [doc])
  useSyncExternalStore(subscribeSecrets, secretsVersion)
  useSyncExternalStore(subscribeTrust, trustVersion)
  const lv = useLiveVersion()
  const others = [...defs.values()].filter((o) => !existing || nameKey(o.name) !== nameKey(existing.name))
  // Global variables the note could use again (its own variables of the same name win)
  const globals = isGlobal ? [] : [...getGlobalDefs().values()].filter((g) => !defs.has(nameKey(g.name)))
  const globalList = getGlobalDefs()
  const [reuse, setReuse] = useState<string>("")
  const [d, setD] = useState<VariableDef>(() => existing && existing.kind !== "ref" ? existing : { ...BLANK_VARIABLE, name: existing?.name ?? "" })
  const [testing, setTesting] = useState(false)
  const set = (p: Partial<VariableDef>) => setD((x) => ({ ...x, ...p }))

  const editingRef = existing?.kind === "ref"
  const nameBad = !NAME_RE.test(d.name) ? "Use letters, numbers and underscores, starting with a letter" : RESERVED.has(nameKey(d.name)) ? "That name is kept for something else" : others.some((o) => nameKey(o.name) === nameKey(d.name)) ? "Another variable already has that name" : ""
  const draftDefs = useMemo(() => {
    const m = new Map(defs)
    if (existing) m.delete(nameKey(existing.name))
    if (NAME_RE.test(d.name)) m.set(nameKey(d.name), d)
    return m
  }, [defs, d, existing])
  const loop = findLoop(draftDefs)
  const computed = useMemo(() => evaluateNote(draftDefs, host.noteId), [draftDefs, host.noteId, lv])
  const result = NAME_RE.test(d.name) ? computed.get(nameKey(d.name)) : undefined
  const network = isNetwork(d.kind)
  const mine = existing && existing.kind !== "ref" ? defs.get(nameKey(existing.name)) : undefined
  const needsTrust = !!existing && !editingRef && !!mine && isNetwork(mine.kind) && !isTrusted(host.noteId, defs)
  const unknownRefs = [...new Set([...(d.kind === "formula" || d.kind === "value" ? refsIn(d.expr) : []), ...refsIn(d.url), ...refsIn(d.headers), ...refsIn(d.body)])].filter((r) => !draftDefs.has(r) && (isGlobal || !globalList.has(r)))
  const canSave = editingRef ? true : !nameBad && !loop && !(d.kind === "formula" && !d.expr.trim()) && !(d.kind === "http" && !d.url.trim()) && !(d.kind === "script" && !d.expr.trim())

  /** The draft in a document of its own, so a test uses what is on screen and not what was saved */
  const draftDoc = (): RichNode => ({ type: "doc", content: [{ type: "paragraph", content: [...draftDefs.values()].map((x) => ({ type: VARIABLE_NODE, attrs: { ...x } })) }] })

  const test = async () => {
    setTesting(true)
    try { await refreshNote({ noteId: host.noteId, doc: draftDoc(), persist: host.persist, force: true, only: d.name, trusted: true }) } finally { setTesting(false) }
  }

  // Move to the library: only when everything it reads is global too, since globals never see a note's own variables
  const noteOnlyDeps = depsOf(d).filter((k) => k !== nameKey(d.name) && defs.has(k) && !globalList.has(k))
  const globalClash = globalList.has(nameKey(d.name))
  const canMakeGlobal = !!existing && !editingRef && !isGlobal && !!onMakeGlobal && canSave && !loop
  const makeGlobal = () => {
    const text = result && result.value !== undefined ? result.text : liveFor(host.noteId)[nameKey(d.name)]?.value ?? d.value
    const next: VariableDef = { ...d, value: text, at: Date.now() }
    const libBefore = isTrusted(GLOBAL_ID, globalList)
    const libOtherNet = [...globalList.values()].some((g) => isNetwork(g.kind))
    setGlobal(next)
    if (isNetwork(next.kind) && (libBefore || !libOtherNet)) trust(GLOBAL_ID, getGlobalDefs())
    onMakeGlobal?.(next)
    onClose()
    if (isNetwork(next.kind)) void refreshNote({ noteId: GLOBAL_ID, doc: globalDoc(), persist: true, force: true, only: next.name, trusted: libBefore || !libOtherNet })
  }

  const save = () => {
    if (editingRef) { onClose(); return }
    const live = liveFor(host.noteId)[nameKey(d.name)]
    const text = result && result.value !== undefined ? result.text : live?.value ?? d.value
    const next: VariableDef = { ...d, value: text, at: Date.now() }
    // Whoever writes or changes a variable here has looked at it, so this note may run it on this device. Not when
    // it was already untrusted and has other web or script variables that haven't been looked at
    const before = isTrusted(host.noteId, defs)
    const otherNet = others.some((o) => isNetwork(o.kind))
    const after = new Map(draftDefs)
    if (isNetwork(next.kind) || (existing && isNetwork(existing.kind))) { if (before || !otherNet) trust(host.noteId, after) }
    if (onInsert) onInsert(next)
    else onSave?.(next, existing && nameKey(existing.name) !== nameKey(next.name) ? { from: existing.name, to: next.name } : undefined)
    onClose()
    if (isNetwork(next.kind)) void refreshNote({ noteId: host.noteId, doc: draftDoc(), persist: host.persist, force: true, only: next.name, trusted: before || !otherNet })
  }

  const insertReuse = () => { const r = defs.get(reuse) ?? globalList.get(reuse); if (r && onInsert) { onInsert({ ...BLANK_VARIABLE, kind: "ref", name: r.name, value: computed.get(reuse)?.text ?? r.value }); onClose() } }

  const kind = KINDS.find((k) => k.id === d.kind)

  return (
    <Modal onCancel={onClose} wide className="vardlg">
      <form onSubmit={(e) => { e.preventDefault(); if (canSave) save() }}>
        <h2 className="modal__title">{existing ? (editingRef ? `${existing.name}` : isGlobal ? "Edit global variable" : "Edit variable") : isGlobal ? "Add a global variable" : "Add a variable"}</h2>

        {!existing && (others.length > 0 || globals.length > 0) && (
          <div className="field vardlg__reuse">
            <label className="text-3">Or use one that's already in this note, or in your global variables</label>
            <div className="row">
              <select className="select" value={reuse} onChange={(e) => setReuse(e.target.value)} aria-label="Use an existing variable">
                <option value="">Choose a variable…</option>
                {others.map((o) => <option key={o.name} value={nameKey(o.name)}>{o.name}</option>)}
                {globals.map((o) => <option key={`g-${o.name}`} value={nameKey(o.name)}>{o.name} (global)</option>)}
              </select>
              <button type="button" className="btn btn--secondary" disabled={!reuse} onClick={insertReuse}>Use it here</button>
            </div>
          </div>
        )}

        {editingRef
          ? <p className="modal__body">This is the variable <strong>{existing.name}</strong> shown again. {globalList.has(nameKey(existing.name)) && !defs.has(nameKey(existing.name)) ? "It's a global variable: edit it in Settings → Variables." : "Edit it where it was first added."} Right now it reads <strong>{computed.get(nameKey(existing.name))?.text || existing.value || "nothing"}</strong>.</p>
          : <>
            <div className="field">
              <label htmlFor="var-name">{FIELD_LABELS.name}</label>
              <input id="var-name" className="input" value={d.name} autoFocus={!existing} readOnly={isGlobal && !!existing} maxLength={40} spellCheck={false} placeholder="living_room_temp" onChange={(e) => set({ name: e.target.value.replace(/\s+/g, "_") })} />
              {d.name && nameBad ? <span className="vardlg__err">{nameBad}</span> : <span className="text-3">Use it elsewhere as {"{"}{d.name || "name"}{"}"}.{isGlobal ? " Any note can use it. A note's own variable with the same name wins." : ""}</span>}
            </div>

            <div className="field">
              <label>{FIELD_LABELS.kind}</label>
              <div className="vardlg__kinds" role="radiogroup" aria-label="Kind of variable">
                {KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={d.kind === k.id} className={`btn btn--sm ${d.kind === k.id ? "btn--primary" : "btn--secondary"}`} onClick={() => set({ kind: k.id })}>{k.label}</button>)}
              </div>
              <span className="text-3">{kind?.hint}</span>
            </div>

            {d.kind === "value" && <div className="field"><label htmlFor="var-expr">Value</label><input id="var-expr" className="input" value={d.expr} onChange={(e) => set({ expr: e.target.value })} placeholder="Anything. {other} is replaced by that variable" /></div>}
            {d.kind === "formula" && <div className="field"><label htmlFor="var-expr">Formula</label><input id="var-expr" className="input" value={d.expr} spellCheck={false} onChange={(e) => set({ expr: e.target.value })} placeholder="{price} * {qty} * 1.2" />
              <span className="text-3">Use + - * / % ^, brackets, and round, min, max, sum, avg, abs, floor, ceil, if, len, upper, lower, concat, today.</span></div>}

            {d.kind === "http" && <>
              <div className="field"><label htmlFor="var-url">Address</label>
                <div className="row"><select className="select vardlg__method" value={d.method} aria-label="Method" onChange={(e) => set({ method: e.target.value === "POST" ? "POST" : "GET" })}><option>GET</option><option>POST</option></select>
                  <input id="var-url" className="input" style={{ flex: 1 }} value={d.url} spellCheck={false} onChange={(e) => set({ url: e.target.value })} placeholder="https://ha.example.com/api/states/sensor.living_room" /></div></div>
              <div className="field"><label htmlFor="var-headers">Headers (one per line)</label>
                <textarea id="var-headers" className="textarea" rows={2} spellCheck={false} value={d.headers} onChange={(e) => set({ headers: e.target.value })} placeholder={"Authorization: Bearer {secret.ha_token}"} />
                <span className="text-3">Keep tokens out of the note: add them in Settings → Variables, then write {"{secret.name}"}.{secretNames().length ? ` You have: ${secretNames().join(", ")}.` : " None added yet."}</span></div>
              {d.method === "POST" && <div className="field"><label htmlFor="var-body">Body</label><textarea id="var-body" className="textarea" rows={2} spellCheck={false} value={d.body} onChange={(e) => set({ body: e.target.value })} /></div>}
              <div className="vardlg__two">
                <div className="field"><label htmlFor="var-path">Pick from the reply</label><input id="var-path" className="input" value={d.path} spellCheck={false} onChange={(e) => set({ path: e.target.value })} placeholder="state" /></div>
                <div className="field"><label htmlFor="var-format">Show it as</label><input id="var-format" className="input" value={d.format} spellCheck={false} onChange={(e) => set({ format: e.target.value })} placeholder="{v}°C" /></div>
              </div>
              <label className="vardlg__check"><input type="checkbox" className="checkbox" checked={d.proxy} onChange={(e) => set({ proxy: e.target.checked })} /> <span>Ask our server to make the request<span className="text-3"> for public sites that block browsers. It can't reach your home network, and it sees the request, headers and any secrets in them.</span></span></label>
            </>}

            {d.kind === "script" && <>
              <div className="field"><label htmlFor="var-code">Script</label>
                <textarea id="var-code" className="textarea vardlg__code" rows={6} spellCheck={false} value={d.expr} onChange={(e) => set({ expr: e.target.value })}
                  placeholder={"const r = await fetch('https://api.example.com/x')\nreturn r.json.count * vars.price"} />
                <span className="text-3">Return the value. <code>vars.name</code> reads another variable, <code>await fetch(url)</code> gives <code>.json</code>, <code>.text</code> and <code>.status</code>. It can't touch the page or your notes.</span></div>
              <div className="field"><label htmlFor="var-format2">Show it as</label><input id="var-format2" className="input" value={d.format} spellCheck={false} onChange={(e) => set({ format: e.target.value })} placeholder="{v} items" /></div>
            </>}

            {network && (
              <div className="field"><label htmlFor="var-ttl">Refresh</label>
                <select id="var-ttl" className="select" value={d.ttl} onChange={(e) => set({ ttl: Number(e.target.value) })}>
                  <option value={0}>Only when I ask</option><option value={1}>Every minute</option><option value={5}>Every 5 minutes</option><option value={15}>Every 15 minutes</option><option value={60}>Every hour</option><option value={1440}>Once a day</option>
                </select>
                <span className="text-3">Only while the note is open on this device. Cards show the last answer.</span></div>
            )}
          </>}

        <div className="vardlg__result" aria-live="polite">
          <span className="text-3">Right now</span>
          {loop ? <strong className="vardlg__err">Loops back to itself: {loop.join(" → ")}</strong>
            : result?.error && result.value === undefined ? <strong className="vardlg__err">{result.error}</strong>
              : <strong>{result && result.value !== undefined && result.text !== "" ? result.text : <span className="text-3">Nothing yet</span>}</strong>}
          {!loop && result?.error && result.value !== undefined && <span className="vardlg__err"> {result.error}</span>}
          {!loop && network && !result?.error && (() => { const l = liveFor(host.noteId)[nameKey(d.name)]; return l ? <span className="text-3"> · {ago(l.at)}</span> : result?.saved ? <span className="text-3"> · saved value, not asked yet</span> : null })()}
        </div>
        {canMakeGlobal && (globalClash || noteOnlyDeps.length > 0) && <p className="text-3">{globalClash ? "Can't make this global: there is one with this name already." : `Can't make this global yet: it uses ${noteOnlyDeps.map((k) => `{${k}}`).join(", ")}, which only exist in this note. Make those global first.`}</p>}
        {unknownRefs.length > 0 && !loop && <p className="text-3">Nothing called {unknownRefs.map((r) => `{${r}}`).join(", ")} {isGlobal ? "in your global variables" : "in this note or your global variables"} yet.</p>}

        {needsTrust && (
          <p className="vardlg__trust">{isGlobal
            ? <>These web and script variables haven't been run on this device (they came from your account or a backup). Look over them above, then press <strong>Run</strong>.</>
            : <>This note's web and script variables haven't been run on this device. Look over them above, then press <strong>Run</strong>. Variables someone else changed in a shared note ask again.</>}</p>
        )}

        <div className="modal__actions">
          {existing && <button type="button" className="btn btn--ghost" onClick={onRemove}><IconTrash /> Remove</button>}
          {canMakeGlobal && <button type="button" className="btn btn--secondary" disabled={globalClash || noteOnlyDeps.length > 0}
            title={globalClash ? "A global variable with this name already exists" : noteOnlyDeps.length ? `It uses ${noteOnlyDeps.map((k) => `{${k}}`).join(", ")}, which only exist in this note. Make those global first` : "Copy it to Settings → Variables so any note can use it, even if this chip is deleted"}
            onClick={makeGlobal}>Make global</button>}
          <span className="spacer" style={{ flex: 1 }} />
          {network && !editingRef && <button type="button" className="btn btn--secondary" disabled={testing || !!loop || !!nameBad} onClick={() => void test()}><IconRefresh /> {testing ? "Asking…" : "Test"}</button>}
          {needsTrust && <button type="button" className="btn btn--secondary" onClick={() => { trust(host.noteId, defs); void refreshNote({ noteId: host.noteId, doc, persist: host.persist, force: true, trusted: true }) }}>Run</button>}
          <button type="button" className="btn btn--secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={!canSave}>{existing ? "Save" : "Add"}</button>
        </div>
      </form>
    </Modal>
  )
}

/** The text of a variable in read-only places: cards, included notes, the image export */
export function VarText({ node }: { node: RichNode }) {
  const scope = useContext(VarScope)
  const d = toDef(node.attrs)
  const c = scope?.get(nameKey(d.name))
  const text = c && c.value !== undefined && c.text !== "" ? c.text : d.value
  const lost = !c && d.kind === "ref"
  // Never an error on a card when there is a last known value to show: just a faint hint
  const shown = text !== "" && text !== d.name
  const failed = ((!!c?.error && c.value === undefined) || lost) && !shown
  return <span className={`var-chip var-chip--read${failed ? " var-chip--error" : c?.error || lost ? " var-chip--warn" : ""}`} title={lost ? `There's no variable called “${d.name}”. Showing the last known value` : failed ? `${d.name}: ${c?.error}` : c?.error ? `${d.name} looks offline or broken: ${c.error}. Showing the last known value` : d.name}>{text || d.name}</span>
}
