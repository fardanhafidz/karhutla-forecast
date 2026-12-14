import { AlertCircle, Loader2 } from 'lucide-react'

export function LoadingBlock({ text = 'Memuat data…' }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white p-10 text-sm text-slate-600">
      <Loader2 className="h-4 w-4 animate-spin text-[#16A34A]" aria-hidden />
      {text}
    </div>
  )
}

export function ErrorBlock({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-[#FEF2F2] p-4 text-sm text-[#DC2626]">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">Data tidak dapat dimuat</p>
        <p className="text-red-800">{message}</p>
        <p className="mt-1 text-xs text-red-700">
          Pastikan folder <code className="rounded bg-red-100 px-1">public/data/</code> terisi (jalankan <code className="rounded bg-red-100 px-1">npm run generate-data</code>).
        </p>
      </div>
    </div>
  )
}
