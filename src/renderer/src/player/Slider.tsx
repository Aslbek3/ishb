import { useRef, useState } from 'react'

interface Props {
  /** 0..1 */
  value: number
  /** Buferlangan qism, 0..1 */
  buffered?: number
  className?: string
  label: string
  onChange: (frac: number) => void
  onHover?: (frac: number | null) => void
  testId?: string
}

/** Sichqoncha/sensor bilan siljitiladigan chiziq (brauzer <input type=range> o'rniga: klaviatura fokusini olmaydi). */
export default function Slider({ value, buffered, className, label, onChange, onHover, testId }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState(false)
  const frac = (clientX: number): number => {
    const r = ref.current?.getBoundingClientRect()
    return r && r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0
  }
  return (
    <div
      ref={ref}
      className={'pl-slider' + (drag ? ' drag' : '') + (className ? ` ${className}` : '')}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      data-testid={testId}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        setDrag(true)
        onChange(frac(e.clientX))
      }}
      onPointerMove={(e) => {
        if (drag) onChange(frac(e.clientX))
        onHover?.(frac(e.clientX))
      }}
      onPointerUp={(e) => {
        if (!drag) return
        setDrag(false)
        e.currentTarget.releasePointerCapture(e.pointerId)
        onChange(frac(e.clientX))
      }}
      onPointerLeave={() => onHover?.(null)}
    >
      <div className="pl-track">
        {buffered !== undefined && <div className="pl-buf" style={{ width: `${Math.min(1, buffered) * 100}%` }} />}
        <div className="pl-fill" style={{ width: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
        <div className="pl-knob" style={{ left: `${Math.min(1, Math.max(0, value)) * 100}%` }} />
      </div>
    </div>
  )
}
