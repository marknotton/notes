import type { ReactNode } from "react"
import { IconArchive, IconBell, IconCamera, IconCard, IconCopy, IconEyeOff, IconGear, IconImage, IconInclude, IconLabel, IconLink, IconList, IconPalette, IconPin, IconShare, IconUsers } from "../icons"

// The icon each footer button shows on the settings page. (In the editor itself a few
// swap with the note's state, like Archive and Restore: those are in NoteEditor.)
// Keep in step with FOOTER_ITEMS in src/lib/footer.ts.
export const FOOTER_ICONS: Record<string, ReactNode> = {
  reminder: <IconBell />,
  colour: <IconPalette />,
  labels: <IconLabel />,
  labelOnly: <IconEyeOff />,
  picture: <IconImage />,
  share: <IconUsers />,
  card: <IconCard />,
  link: <IconLink />,
  type: <IconList />,
  archive: <IconArchive />,
  image: <IconCamera />,
  settings: <IconGear />,
  pin: <IconPin />,
  include: <IconInclude />,
  copyLink: <IconShare />,
  copyText: <IconCopy />
}
