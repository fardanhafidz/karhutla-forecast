interface Props {
  values: number[]
  color?: string
  width?: number
  height?: number
  label?: string
}

/** Sparkline SVG murni: garis + area tipis + titik terakhir. */
export default function Sparkline({ values, color = '#334155', width = 96, height = 28, label }: Props) {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  const pad = 3
  const x = (i: number) => pad + (i * (width - pad * 2)) / (values.length - 1)
  const y = (v: number) => height - pad - ((v - min) / span) * (height - pad * 2)
  const pts = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`)
  const area = `M${x(0)},${height - pad} L${pts.join(' L')} L${x(values.length - 1)},${height - pad} Z`
  const last = values[values.length - 1]
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label ?? `Tren ${values.join(', ')}`}
      className="shrink-0"
    >
      <path d={area} fill={color} opacity={0.1} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(values.length - 1)} cy={y(last)} r={2.6} fill={color} />
    </svg>
  )
}
