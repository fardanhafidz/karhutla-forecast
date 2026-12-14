import type { WarningLevel } from '../types/forecast'
import { LEVELS } from '../lib/format'

interface Props {
  level: WarningLevel
  variant?: 'dot' | 'pill'
  className?: string
}

export default function LevelBadge({ level, variant = 'dot', className = '' }: Props) {
  const m = LEVELS[level]
  if (variant === 'pill') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${m.stripClass} ${className}`}
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: m.color }} aria-hidden />
        <span>{m.label}</span>
      </span>
    )
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${m.textClass} ${className}`}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: m.color }} aria-hidden />
      <span>{m.label}</span>
    </span>
  )
}
