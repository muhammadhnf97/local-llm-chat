import { updateSettingsSettingsPatch } from '../client'
import type { SettingsOut } from '../client'

export default function OptimizationTab({
  prefs,
  setPrefs,
}: {
  prefs: SettingsOut | null
  setPrefs: (p: SettingsOut) => void
}) {
  async function toggleAutoTitle(v: boolean) {
    if (prefs) setPrefs({ ...prefs, auto_title: v })
    await updateSettingsSettingsPatch({ body: { auto_title: v } })
  }

  return (
    <>
      <p className="mb-3 text-[11px] text-zinc-400">
        Token and compute trade-offs — features that cost a little extra
        inference in exchange for a nicer experience.
      </p>
      <div className="flex flex-col gap-2">
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-zinc-200 px-3 py-2.5">
          <input
            type="checkbox"
            checked={prefs?.auto_title ?? true}
            onChange={(e) => toggleAutoTitle(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 accent-teal-soft"
          />
          <span>
            <span className="block text-xs font-medium text-zinc-800">
              Auto-title new chats
            </span>
            <span className="mt-0.5 block text-[11px] leading-snug text-zinc-500">
              After the first exchange, one small background call names the
              conversation by topic — a few extra tokens, once per chat.
            </span>
          </span>
        </label>
      </div>
    </>
  )
}
