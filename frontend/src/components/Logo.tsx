export function Logo() {
  return (
    <div className="flex items-center gap-2.5 font-semibold tracking-wide text-slate-100">
      <img
        src="./zolguard-mark.png"
        alt="ZolGuard"
        className="h-8 w-8 rounded-lg border border-emerald-500/35 bg-[#181A1D] object-contain p-0.5 shadow-sm"
      />
      <span>
        Zol<span className="text-lime">Guard</span>
      </span>
    </div>
  )
}
