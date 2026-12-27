import { createContext, useCallback, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'

export const ROUTES = [
  { path: '/', label: 'Peta Prediksi' },
  { path: '/wilayah', label: 'Ringkasan Wilayah' },
  { path: '/verifikasi', label: 'Verifikasi Model' },
  { path: '/pipeline', label: 'Status Pipeline' },
  { path: '/tentang', label: 'Tentang Model' },
] as const

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

function normalize(pathname: string): string {
  let p = pathname
  if (BASE && p.startsWith(BASE)) p = p.slice(BASE.length)
  if (p.length > 1) p = p.replace(/\/$/, '')
  return ROUTES.some((r) => r.path === p) ? p : '/'
}

interface RouterCtx {
  path: string
  navigate: (to: string) => void
}
const Ctx = createContext<RouterCtx>({ path: '/', navigate: () => {} })

export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(() => normalize(window.location.pathname))

  useEffect(() => {
    const onPop = () => setPath(normalize(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((to: string) => {
    const next = normalize(to)
    window.history.pushState({}, '', BASE + next)
    setPath(next)
    window.scrollTo({ top: 0 })
  }, [])

  const value = useMemo(() => ({ path, navigate }), [path, navigate])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const useRouter = () => useContext(Ctx)

export function Link({
  to, children, className, onClick, ...rest
}: { to: string; children: ReactNode; className?: string; onClick?: () => void } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>) {
  const { navigate } = useRouter()
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    onClick?.()
    navigate(to)
  }
  return (
    <a href={BASE + to} onClick={handle} className={className} {...rest}>
      {children}
    </a>
  )
}
