import type { SVGProps } from "react"
import logoUrl from "../assets/icon.svg"

// ── Inline icons ──────────────────────────────────────────────────────────────
// 16px stroke icons that inherit currentColor. Draw on a 16 × 16 grid with a
// 1.5 stroke and round caps; keep paths simple so they read at small sizes.

type P = SVGProps<SVGSVGElement>

const Icon = ({ children, ...props }: P) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
)

export const Logo = ({ size = 24, ...p }: { size?: number } & React.ImgHTMLAttributes<HTMLImageElement>) =>
  <img src={logoUrl} width={size} height={size} alt="" aria-hidden="true" {...p} />

export const IconPlus = (p: P) => <Icon {...p}><path d="M8 3v10M3 8h10" /></Icon>
export const IconX = (p: P) => <Icon {...p}><path d="M4 4l8 8M12 4l-8 8" /></Icon>
export const IconSearch = (p: P) => <Icon {...p}><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3.25 3.25" /></Icon>
export const IconMenu = (p: P) => <Icon {...p}><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></Icon>
export const IconMore = (p: P) => <Icon {...p}><circle cx="3.5" cy="8" r=".75" fill="currentColor" /><circle cx="8" cy="8" r=".75" fill="currentColor" /><circle cx="12.5" cy="8" r=".75" fill="currentColor" /></Icon>
export const IconChevronDown = (p: P) => <Icon {...p}><path d="m4 6 4 4 4-4" /></Icon>
export const IconChevronRight = (p: P) => <Icon {...p}><path d="m6 4 4 4-4 4" /></Icon>
export const IconBack = (p: P) => <Icon {...p}><path d="M10 3 5 8l5 5" /></Icon>
export const IconGear = (p: P) => <Icon {...p}><circle cx="8" cy="8" r="2.25" /><path d="M6.9 1.75h2.2l.35 1.6c.37.12.72.27 1.04.47l1.4-.88 1.55 1.55-.88 1.4c.2.32.35.67.47 1.04l1.6.35v2.2l-1.6.35c-.12.37-.27.72-.47 1.04l.88 1.4-1.55 1.55-1.4-.88c-.32.2-.67.35-1.04.47l-.35 1.6H6.9l-.35-1.6a4.6 4.6 0 0 1-1.04-.47l-1.4.88-1.55-1.55.88-1.4a4.6 4.6 0 0 1-.47-1.04l-1.6-.35V6.9l1.6-.35c.12-.37.27-.72.47-1.04l-.88-1.4 1.55-1.55 1.4.88c.32-.2.67-.35 1.04-.47l.35-1.6Z" /></Icon>
export const IconRefresh = (p: P) => <Icon {...p}><path d="M13.25 8a5.25 5.25 0 1 1-1.54-3.71M13.25 2.5v3h-3" /></Icon>
export const IconSave = (p: P) => <Icon {...p}><path d="M3 2.5h8l2.5 2.5v8.5h-10.5z" /><path d="M5.5 2.5v3h4.5v-3M5 13.5v-4h6v4" /></Icon>
export const IconPin = ({ filled, ...p }: P & { filled?: boolean }) => <Icon {...p}><path fill={filled ? "currentColor" : "none"} d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6 6 2Z" /><path d="M8 8.5v5.5" /></Icon>
export const IconArchive = (p: P) => <Icon {...p}><rect x="2" y="2.5" width="12" height="3" rx=".75" /><path d="M3 5.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-7M6.5 8.5h3" /></Icon>
export const IconUnarchive = (p: P) => <Icon {...p}><rect x="2" y="2.5" width="12" height="3" rx=".75" /><path d="M3 5.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-7M8 12V8M6 10l2-2 2 2" /></Icon>
export const IconTrash = (p: P) => <Icon {...p}><path d="M2.5 4h11M6 4V2.75h4V4M4 4l.6 9.25h6.8L12 4" /></Icon>
export const IconRestore = (p: P) => <Icon {...p}><path d="M2.75 8a5.25 5.25 0 1 0 1.54-3.71M2.75 2.5v3h3" /></Icon>
export const IconPalette = (p: P) => <Icon {...p}><path d="M8 1.75a6.25 6.25 0 0 0 0 12.5c.9 0 1.25-.6 1.25-1.2 0-.75-.6-1-.6-1.8 0-.7.55-1.25 1.25-1.25h1.6a2.75 2.75 0 0 0 2.75-2.75C14.25 4.2 11.45 1.75 8 1.75Z" /><circle cx="5" cy="7" r=".8" fill="currentColor" /><circle cx="7.5" cy="4.5" r=".8" fill="currentColor" /><circle cx="10.75" cy="5.75" r=".8" fill="currentColor" /></Icon>
export const IconImage = (p: P) => <Icon {...p}><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><circle cx="6" cy="6.25" r="1.25" /><path d="m2.5 12 3.75-3.75 2.5 2.5 1.75-1.75L14 12.5" /></Icon>
export const IconCamera = (p: P) => <Icon {...p}><path d="M2.5 5h2l1-1.75h5L11.5 5h2a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" /><circle cx="8" cy="8.75" r="2.25" /></Icon>
export const IconLabel = (p: P) => <Icon {...p}><path d="M2 3.25v4.1c0 .27.1.52.3.7l5.65 5.66a1 1 0 0 0 1.4 0l4.1-4.1a1 1 0 0 0 0-1.4L7.8 2.55a1 1 0 0 0-.7-.3H3a1 1 0 0 0-1 1Z" /><circle cx="5" cy="5.25" r=".9" fill="currentColor" /></Icon>
export const IconCheck = (p: P) => <Icon {...p}><path d="m3 8.5 3 3 7-7" /></Icon>
export const IconCheckbox = ({ checked, ...p }: P & { checked?: boolean }) => <Icon {...p}><rect x="2.5" y="2.5" width="11" height="11" rx="2.5" fill={checked ? "currentColor" : "none"} />{checked && <path d="m5 8.25 2 2 4-4.25" stroke="var(--on-accent, #fff)" />}</Icon>
export const IconList = (p: P) => <Icon {...p}><path d="M6.5 4h7M6.5 8h7M6.5 12h7" /><path d="m2.25 4 .9.9 1.6-1.65M2.25 8l.9.9 1.6-1.65" /><circle cx="3.25" cy="12" r=".9" /></Icon>
export const IconText = (p: P) => <Icon {...p}><path d="M3 3.5h10M3 6.5h10M3 9.5h10M3 12.5h6" /></Icon>
export const IconBell = (p: P) => <Icon {...p}><path d="M4 11.5V7a4 4 0 1 1 8 0v4.5l1 1H3l1-1ZM6.5 13.75a1.6 1.6 0 0 0 3 0" /></Icon>
export const IconCard = (p: P) => <Icon {...p}><rect x="1.75" y="3.5" width="12.5" height="9" rx="1.75" /><path d="M1.75 6.75h12.5M4 10h2.5" /></Icon>
export const IconLock = (p: P) => <Icon {...p}><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.25 7V5a2.75 2.75 0 0 1 5.5 0v2" /></Icon>
export const IconUnlock = (p: P) => <Icon {...p}><rect x="3" y="7" width="10" height="7" rx="1.5" /><path d="M5.25 7V5a2.75 2.75 0 0 1 5.3-1" /></Icon>
export const IconShield = (p: P) => <Icon {...p}><path d="M8 1.75 13 3.5v4c0 3.1-2.15 5.5-5 6.75C5.15 13 3 10.6 3 7.5v-4L8 1.75Z" /><path d="m5.75 8 1.5 1.5 3-3" /></Icon>
export const IconUsers = (p: P) => <Icon {...p}><circle cx="6" cy="5.5" r="2.25" /><path d="M1.75 13.25c.4-2.2 2.1-3.5 4.25-3.5s3.85 1.3 4.25 3.5" /><path d="M10.5 3.4a2.25 2.25 0 0 1 0 4.2M11.75 9.9c1.3.4 2.2 1.6 2.5 3.35" /></Icon>
export const IconUser = (p: P) => <Icon {...p}><circle cx="8" cy="5.5" r="2.75" /><path d="M2.75 14c.5-2.75 2.6-4.25 5.25-4.25s4.75 1.5 5.25 4.25" /></Icon>
export const IconShare = (p: P) => <Icon {...p}><circle cx="11.75" cy="3.75" r="1.75" /><circle cx="4.25" cy="8" r="1.75" /><circle cx="11.75" cy="12.25" r="1.75" /><path d="m5.75 7.15 4.5-2.55M5.75 8.85l4.5 2.55" /></Icon>
export const IconLink = (p: P) => <Icon {...p}><path d="M6.75 9.25a2.75 2.75 0 0 0 3.9 0l2.1-2.1a2.75 2.75 0 0 0-3.9-3.9l-.6.6" /><path d="M9.25 6.75a2.75 2.75 0 0 0-3.9 0l-2.1 2.1a2.75 2.75 0 0 0 3.9 3.9l.6-.6" /></Icon>
export const IconExternal = (p: P) => <Icon {...p}><path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" /></Icon>
export const IconCopy = (p: P) => <Icon {...p}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5V3.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" /></Icon>
export const IconPaperclip = (p: P) => <Icon {...p}><path d="m13.25 7.5-5.4 5.4a3.25 3.25 0 0 1-4.6-4.6l5.6-5.6a2.1 2.1 0 0 1 3 3l-5.55 5.55a.95.95 0 0 1-1.35-1.35L9.9 4.95" /></Icon>
export const IconEye = (p: P) => <Icon {...p}><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" /><circle cx="8" cy="8" r="2" /></Icon>
export const IconEyeOff = (p: P) => <Icon {...p}><path d="M2 2l12 12M6.6 3.7A6.6 6.6 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.5M10.1 10.6A3 3 0 0 1 8 12.5C4 12.5 1.5 8 1.5 8a11.3 11.3 0 0 1 2.7-3.2" /></Icon>
export const IconFilter = (p: P) => <Icon {...p}><path d="M2 3h12l-4.5 5.25v4.25L6.5 14V8.25L2 3Z" /></Icon>
export const IconMasonry = (p: P) => <Icon {...p}><rect x="2" y="2" width="5" height="7" rx="1" /><rect x="9" y="2" width="5" height="4" rx="1" /><rect x="2" y="11" width="5" height="3" rx="1" /><rect x="9" y="8" width="5" height="6" rx="1" /></Icon>
export const IconGrid = (p: P) => <Icon {...p}><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></Icon>
export const IconRows = (p: P) => <Icon {...p}><rect x="2" y="2.5" width="12" height="4.5" rx="1" /><rect x="2" y="9" width="12" height="4.5" rx="1" /></Icon>
export const IconSun = (p: P) => <Icon {...p}><circle cx="8" cy="8" r="2.75" /><path d="M8 1.5v1.25M8 13.25v1.25M1.5 8h1.25M13.25 8h1.25M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" /></Icon>
export const IconMoon = (p: P) => <Icon {...p}><path d="M13.5 9.5A5.75 5.75 0 0 1 6.5 2.5a5.75 5.75 0 1 0 7 7Z" /></Icon>
export const IconDownload = (p: P) => <Icon {...p}><path d="M8 2v8.5M4.5 7 8 10.5 11.5 7M2.5 13.5h11" /></Icon>
export const IconUpload = (p: P) => <Icon {...p}><path d="M8 10.5V2M4.5 5.5 8 2l3.5 3.5M2.5 13.5h11" /></Icon>
export const IconCloud = (p: P) => <Icon {...p}><path d="M4.5 12.5a3 3 0 0 1-.4-5.97A4 4 0 0 1 11.8 5.6a3.45 3.45 0 0 1-.3 6.9Z" /></Icon>
export const IconCloudCheck = (p: P) => <Icon {...p}><path d="M4.5 12.5a3 3 0 0 1-.4-5.97A4 4 0 0 1 11.8 5.6a3.45 3.45 0 0 1-.3 6.9Z" /><path d="m6.25 9 1.25 1.25 2.5-2.5" /></Icon>
export const IconCloudOff = (p: P) => <Icon {...p}><path d="M2 2l12 12M6.2 4.2A4 4 0 0 1 11.8 5.6a3.45 3.45 0 0 1 1.6 6.15M10.5 12.5h-6a3 3 0 0 1-.4-5.97" /></Icon>
export const IconDevice = (p: P) => <Icon {...p}><rect x="4" y="1.75" width="8" height="12.5" rx="1.5" /><path d="M7 12h2" /></Icon>
export const IconAlert = (p: P) => <Icon {...p}><path d="M8 2 14.5 13.5h-13L8 2Z" /><path d="M8 6.5v3M8 11.5v.01" /></Icon>
export const IconInfo = (p: P) => <Icon {...p}><circle cx="8" cy="8" r="6" /><path d="M8 7.25v4M8 5v.01" /></Icon>
export const IconKey = (p: P) => <Icon {...p}><circle cx="5.5" cy="10.5" r="3" /><path d="m7.6 8.4 5.65-5.65M11 5l1.75 1.75M9.5 6.5l1.25 1.25" /></Icon>
export const IconWebhook = (p: P) => <Icon {...p}><path d="M6.5 5.5a2.25 2.25 0 1 1 3.4 1.95L11.5 10.5" /><path d="M4.25 9.75a2.25 2.25 0 1 0 3.6 1.75h4.4" /><circle cx="12.75" cy="11.5" r="1.25" /><path d="M8.6 3.6 5.4 9.5" /></Icon>
export const IconLogout = (p: P) => <Icon {...p}><path d="M6 13.5H3.5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1H6M10.5 11l3-3-3-3M13.5 8h-7" /></Icon>
export const IconDrag = (p: P) => <Icon {...p}><circle cx="6" cy="4" r=".9" fill="currentColor" stroke="none" /><circle cx="10" cy="4" r=".9" fill="currentColor" stroke="none" /><circle cx="6" cy="8" r=".9" fill="currentColor" stroke="none" /><circle cx="10" cy="8" r=".9" fill="currentColor" stroke="none" /><circle cx="6" cy="12" r=".9" fill="currentColor" stroke="none" /><circle cx="10" cy="12" r=".9" fill="currentColor" stroke="none" /></Icon>
export const IconUndo = (p: P) => <Icon {...p}><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H7" /></Icon>
export const IconRedo = (p: P) => <Icon {...p}><path d="m10.5 3 3 3-3 3" /><path d="M13.5 6h-7a4 4 0 0 0 0 8H9" /></Icon>
export const IconHeading = (p: P) => <Icon {...p}><path d="M3.5 3v10M12.5 3v10M3.5 8h9" /></Icon>
export const IconBold = (p: P) => <Icon {...p}><path d="M4.5 2.75h4.25a2.6 2.6 0 0 1 0 5.25H4.5zM4.5 8h5a2.6 2.6 0 0 1 0 5.25h-5z" /></Icon>
export const IconItalic = (p: P) => <Icon {...p}><path d="M10 2.75 6 13.25M6.5 2.75h5M4.5 13.25h5" /></Icon>
export const IconUnderline = (p: P) => <Icon {...p}><path d="M4.5 2.5v5a3.5 3.5 0 0 0 7 0v-5M3.5 13.75h9" /></Icon>
export const IconStrike = (p: P) => <Icon {...p}><path d="M2.5 8h11M11 4.5c-.5-1.2-1.7-2-3.2-2-2 0-3.3 1-3.3 2.4 0 .9.5 1.6 1.5 2.1M5 11.5c.5 1.25 1.8 2 3.3 2 2 0 3.4-1 3.4-2.5 0-.6-.2-1.1-.6-1.5" /></Icon>
export const IconH1 = (p: P) => <Icon {...p}><path d="M2.5 3v10M8 3v10M2.5 8H8M11 6l2-1.5V13" /></Icon>
export const IconH2 = (p: P) => <Icon {...p}><path d="M2.5 3v10M8 3v10M2.5 8H8M10.5 7a1.75 1.75 0 1 1 3 1.25L10.5 13h3.25" /></Icon>
export const IconBullets = (p: P) => <Icon {...p}><path d="M6 4h7.5M6 8h7.5M6 12h7.5" /><circle cx="2.75" cy="4" r=".8" fill="currentColor" /><circle cx="2.75" cy="8" r=".8" fill="currentColor" /><circle cx="2.75" cy="12" r=".8" fill="currentColor" /></Icon>
export const IconNumbers = (p: P) => <Icon {...p}><path d="M6.5 4h7M6.5 8h7M6.5 12h7M2.25 2.75h1v3M2 10.5a.9.9 0 0 1 1.6.55c0 .45-1.6 1.7-1.6 1.7h1.75" /></Icon>
export const IconQuote = (p: P) => <Icon {...p}><path d="M3 4h4M3 8h10M3 12h10M10 4h3" /></Icon>
export const IconCode = (p: P) => <Icon {...p}><path d="m5.5 4.5-3.5 3.5 3.5 3.5M10.5 4.5 14 8l-3.5 3.5" /></Icon>
export const IconDivider = (p: P) => <Icon {...p}><path d="M2 8h12M5 4.5h6M5 11.5h6" opacity=".9" /></Icon>
export const IconIndent = (p: P) => <Icon {...p}><path d="M7 4h6.5M7 8h6.5M7 12h6.5M2.5 5.5 5 8l-2.5 2.5" /></Icon>
export const IconOutdent = (p: P) => <Icon {...p}><path d="M7 4h6.5M7 8h6.5M7 12h6.5M5 5.5 2.5 8 5 10.5" /></Icon>
export const IconSparkle = (p: P) => <Icon {...p}><path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.75 1.75M10.25 10.25 12 12M4 12l1.75-1.75M10.25 5.75 12 4" /></Icon>
export const IconFolder = (p: P) => <Icon {...p}><path d="M1.75 4.25a1 1 0 0 1 1-1h3.5l1.5 1.5h5.5a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-8Z" /></Icon>
export const IconMail = (p: P) => <Icon {...p}><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="m2.5 4.5 5.5 4.25L13.5 4.5" /></Icon>
export const IconGoogle = (p: P) => (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true" {...p}>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
)
export const IconPencil = (p: P) => <Icon {...p}><path d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5v-3l8-8Z" /></Icon>
export const IconInclude = (p: P) => <Icon {...p}><path d="M5.5 4.5V3.25a.75.75 0 0 1 .75-.75h6.5a.75.75 0 0 1 .75.75v6.5a.75.75 0 0 1-.75.75H11.5" /><rect x="2.5" y="5.5" width="8" height="8" rx="1.25" /><path d="M5 8.5h3M5 10.75h3" /></Icon>
export const IconArrowUp = (p: P) => <Icon {...p}><path d="M8 13V3M4 7l4-4 4 4" /></Icon>
export const IconArrowDown = (p: P) => <Icon {...p}><path d="M8 3v10M4 9l4 4 4-4" /></Icon>
export const IconH3 = (p: P) => <Icon {...p}><path d="M2.5 3v10M8 3v10M2.5 8H8M10.5 5.5h2.25l-1.5 2.25a1.75 1.75 0 1 1-1.25 3" /></Icon>
export const IconGrip = (p: P) => <Icon {...p}><circle cx="6" cy="4" r=".8" fill="currentColor" /><circle cx="10" cy="4" r=".8" fill="currentColor" /><circle cx="6" cy="8" r=".8" fill="currentColor" /><circle cx="10" cy="8" r=".8" fill="currentColor" /><circle cx="6" cy="12" r=".8" fill="currentColor" /><circle cx="10" cy="12" r=".8" fill="currentColor" /></Icon>
export const IconBox = (p: P) => <Icon {...p}><rect x="2.5" y="3.5" width="11" height="9" rx="2.5" /><path d="M5.5 7h5M5.5 9.5h3" /></Icon>
export const IconVariable = (p: P) => <Icon {...p}><path d="M5.75 2.5c-1.25 0-1.75.6-1.75 1.75v1.5c0 .9-.5 1.9-1.5 2.25 1 .35 1.5 1.35 1.5 2.25v1.5c0 1.15.5 1.75 1.75 1.75M10.25 2.5c1.25 0 1.75.6 1.75 1.75v1.5c0 .9.5 1.9 1.5 2.25-1 .35-1.5 1.35-1.5 2.25v1.5c0 1.15-.5 1.75-1.75 1.75" /></Icon>

export const IconHistory = (p: P) => <Icon {...p}><path d="M2.5 8a5.5 5.5 0 1 0 1.7-3.97M2.5 2.75v2.5h2.5" /><path d="M8 5v3.25l2 1.25" /></Icon>
