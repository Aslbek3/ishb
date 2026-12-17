import { useEffect, useState } from 'react'
import type { SuggestItem } from '@shared/types'
import { t, type I18nKey } from '@shared/i18n'
import { Icon, type IconName } from '../icons'

const ICONS: Record<SuggestItem['kind'], IconName> = { url: 'globe', search: 'search', bookmark: 'star', history: 'history' }

/** Manzil satri tavsiyalari ro'yxati (alohida shaffof ko'rinish; chrome renderer boshqaradi). */
export default function SuggestPage(): React.JSX.Element {
  const [data, setData] = useState<{ items: SuggestItem[]; selected: number } | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => window.oqim.onSuggestData((d) => (setData(d), setHover(null))), [])
  if (!data) return <></>
  const cur = hover ?? data.selected
  return (
    <div className="suggest" role="listbox">
      {data.items.map((it, i) => (
        <div
          key={i + it.url}
          role="option"
          aria-selected={i === cur}
          className={'suggest-row' + (i === cur ? ' sel' : '')}
          onMouseEnter={() => setHover(i)}
          onMouseLeave={() => setHover(null)}
          // mousedown: fokus chrome'dan ketishi (blur) ro'yxatni yopib qo'yishidan oldin tanlash
          onMouseDown={(e) => {
            e.preventDefault()
            window.oqim.suggestPick(it.url)
          }}
        >
          <Icon name={ICONS[it.kind]} size={16} className={'suggest-ico ' + it.kind} />
          <span className="suggest-title">{it.title}</span>
          {it.hint && <span className="suggest-hint">{it.hint}</span>}
          {it.kind === 'bookmark' && <span className="suggest-tag">{t('uz', 'suggest.bookmark' as I18nKey)}</span>}
        </div>
      ))}
    </div>
  )
}
