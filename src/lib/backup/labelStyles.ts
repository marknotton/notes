import { mergeStyles, sanitiseStyles, type LabelStyles } from "../labelStyles"
import { LabelStyleStore } from "../labelStyleStore"
import type { NoteStore } from "../store/noteStore"
import { errorMessage } from "../platform"
import { registerBackupExtension } from "./extensions"

// ── Label styles in a backup ──────────────────────────────────────────────────
// Each label's icon, colour, background (built in, or your own picture) and its
// cards and pictures settings. They live in the device's meta store
// (labelStyles, labelimg:<id>) and sync through your account, so a restore
// merges them with what's there, newest edit winning, like everything else.

const META = "labelStyles"
const isImageData = (v: unknown): v is string => typeof v === "string" && /^data:image\//.test(v) && v.length < 1_500_000

export interface LabelStylesBackup { version: 1, styles: LabelStyles, images: Record<string, string> }

export async function collectLabelStyles(store: NoteStore): Promise<{ data: LabelStylesBackup, problems: string[] }> {
  const live = LabelStyleStore.forStore(store)
  const styles = live ? live.getSnapshot() : sanitiseStyles(await store.getMeta(META))
  const images: Record<string, string> = {}
  const problems: string[] = []
  for (const [label, s] of Object.entries(styles)) {
    if (!s.image || images[s.image]) continue
    try {
      const data = live ? await live.getImage(s.image) : await store.getMeta<string>(`labelimg:${s.image}`)
      if (isImageData(data)) images[s.image] = data
      else problems.push(`The background picture for the label "${label}" couldn't be found`)
    } catch (e) { problems.push(`The background picture for the label "${label}" couldn't be read (${errorMessage(e)})`) }
  }
  return { data: { version: 1, styles, images }, problems }
}

export async function restoreLabelStyles(store: NoteStore, raw: unknown) {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<LabelStylesBackup>
  const theirs = sanitiseStyles(r.styles)
  const live = LabelStyleStore.forStore(store)
  for (const [id, data] of Object.entries(r.images ?? {})) {
    if (!isImageData(data) || !/^[\w-]{1,64}$/.test(id)) continue
    if (live) await live.importImage(id, data)
    else await store.setMeta(`labelimg:${id}`, data)
  }
  await store.setMeta(META, mergeStyles(sanitiseStyles(await store.getMeta(META)), theirs))
  await live?.reloadFromDevice()
}

registerBackupExtension({ key: "labelStyles", collect: collectLabelStyles, restore: restoreLabelStyles })
