/** O'ng tugma menyulari shablonlari: sof funksiyalar (Electron'siz), shuning uchun unit test qilinadi. */
import type { I18nKey } from '../../shared/i18n'

export interface ContextParams {
  linkURL: string
  srcURL: string
  mediaType: string
  selectionText: string
  isEditable: boolean
  editFlags: { canCopy: boolean; canCut: boolean; canPaste: boolean }
}

export type MenuAction =
  | { kind: 'openLink'; url: string }
  | { kind: 'copyText'; text: string }
  | { kind: 'copyImage' }
  | { kind: 'edit'; cmd: 'copy' | 'cut' | 'paste' }
  | { kind: 'search'; text: string }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'reload' }
  | { kind: 'translate' }
  | { kind: 'downloadVideo' }
  | { kind: 'downloadViaSite' }

export interface MenuEntry {
  label?: string
  separator?: boolean
  enabled?: boolean
  action?: MenuAction
}

export interface PageMenuState {
  canGoBack: boolean
  canGoForward: boolean
  /** Oddiy http(s) sahifa (ichki/xato sahifasi emas): tarjima va yuklash ko'rsatiladi */
  isWebPage: boolean
  /** Ushlagich shu tabda video topgan */
  hasCaptured: boolean
}

type Tr = (key: I18nKey) => string

const SEP: MenuEntry = { separator: true }
const isHttp = (u: string): boolean => /^https?:\/\//i.test(u)

export function shortSelection(text: string, max = 28): string {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max)}…` : one
}

/** Qo'shni/chetdagi ajratgichlarni olib tashlaydi */
export function tidy(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const e of entries) {
    if (e.separator && (out.length === 0 || out[out.length - 1].separator)) continue
    out.push(e)
  }
  while (out.length && out[out.length - 1].separator) out.pop()
  return out
}

export function buildPageMenu(p: ContextParams, st: PageMenuState, tr: Tr): MenuEntry[] {
  const e: MenuEntry[] = []
  const link = p.linkURL
  const sel = p.selectionText.trim()
  const isImage = p.mediaType === 'image' && !!p.srcURL

  if (link) {
    if (isHttp(link)) e.push({ label: tr('ctx.openLinkNewTab'), action: { kind: 'openLink', url: link } })
    e.push({ label: tr('ctx.copyLink'), action: { kind: 'copyText', text: link.replace(/^mailto:/i, '') } })
    e.push(SEP)
  }
  if (isImage) {
    e.push({ label: tr('ctx.copyImage'), action: { kind: 'copyImage' } })
    if (p.srcURL.length < 4000 && !p.srcURL.startsWith('data:'))
      e.push({ label: tr('ctx.copyImageUrl'), action: { kind: 'copyText', text: p.srcURL } })
    e.push(SEP)
  }
  if (p.isEditable) {
    e.push({ label: tr('ctx.cut'), enabled: p.editFlags.canCut, action: { kind: 'edit', cmd: 'cut' } })
    e.push({ label: tr('ctx.copy'), enabled: p.editFlags.canCopy, action: { kind: 'edit', cmd: 'copy' } })
    e.push({ label: tr('ctx.paste'), enabled: p.editFlags.canPaste, action: { kind: 'edit', cmd: 'paste' } })
    e.push(SEP)
  } else if (sel) {
    e.push({ label: tr('ctx.copy'), action: { kind: 'edit', cmd: 'copy' } })
  }
  if (sel) {
    e.push({ label: `${tr('ctx.searchSelection')} «${shortSelection(sel)}»`, action: { kind: 'search', text: sel.slice(0, 300) } })
    e.push(SEP)
  }
  if (st.isWebPage && (p.mediaType === 'video' || st.hasCaptured)) {
    e.push({
      label: tr(st.hasCaptured ? 'ctx.downloadVideo' : 'ctx.downloadViaSite'),
      action: { kind: st.hasCaptured ? 'downloadVideo' : 'downloadViaSite' }
    })
    e.push(SEP)
  }
  if (!sel && !p.isEditable && !link && !isImage) {
    e.push({ label: tr('ctx.back'), enabled: st.canGoBack, action: { kind: 'back' } })
    e.push({ label: tr('ctx.forward'), enabled: st.canGoForward, action: { kind: 'forward' } })
    e.push({ label: tr('ctx.reload'), action: { kind: 'reload' } })
    if (st.isWebPage) {
      e.push(SEP)
      e.push({ label: tr('ctx.translate'), action: { kind: 'translate' } })
    }
  }
  return tidy(e)
}

export type TabMenuAction = 'reload' | 'duplicate' | 'closeOthers' | 'close' | 'reopen' | 'newTab' | 'newPrivate'

export interface TabMenuEntry {
  label?: string
  separator?: boolean
  enabled?: boolean
  action?: TabMenuAction
}

/** Tab ustida o'ng tugma */
export function buildTabMenu(st: { internal: boolean; tabCount: number }, tr: Tr): TabMenuEntry[] {
  return [
    { label: tr('tabmenu.reload'), enabled: !st.internal, action: 'reload' },
    { label: tr('tabmenu.duplicate'), enabled: !st.internal, action: 'duplicate' },
    { separator: true },
    { label: tr('tabmenu.closeOthers'), enabled: st.tabCount > 1, action: 'closeOthers' },
    { label: tr('tabmenu.close'), action: 'close' }
  ]
}

/** Tab paneli bo'sh joyiga o'ng tugma */
export function buildTabBarMenu(st: { canReopen: boolean }, tr: Tr): TabMenuEntry[] {
  return [
    { label: tr('tabmenu.newTab'), action: 'newTab' },
    { label: tr('tabmenu.newPrivate'), action: 'newPrivate' },
    { separator: true },
    { label: tr('tabmenu.reopen'), enabled: st.canReopen, action: 'reopen' }
  ]
}
