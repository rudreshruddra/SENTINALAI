import { useMutation } from '@tanstack/react-query'
import { Bot, Send, ShieldCheck, Trash2, User } from 'lucide-react'
import { useState } from 'react'
import type React from 'react'
import { api, apiError } from '../lib/api'

type Turn = { role: 'user' | 'assistant'; content: string }

const QUICK_PROMPTS = [
  'I got a suspicious login email — what should I do?',
  'How do I harden my Android phone privacy settings?',
  'Someone tried to unlock my phone without permission',
  'Walk me through setting up 2FA and safe backups',
]

export function Assistant() {
  const [message, setMessage] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [error, setError] = useState('')

  const mutation = useMutation({
    mutationFn: async (prompt: string) => {
      const history = turns.slice(-10)
      const { data } = await api.post<{ answer: string; score: number }>('/ai/ask', { message: prompt, history })
      return { prompt, answer: data.answer }
    },
    onSuccess: ({ answer }) => {
      setError('')
      setTurns((prev) => [...prev, { role: 'assistant', content: answer }])
    },
    onError: (err) => setError(apiError(err, 'Could not reach the assistant right now.')),
  })

  const sendPrompt = (text: string) => {
    const clean = text.trim()
    if (!clean || mutation.isPending) return
    setError('')
    setTurns((prev) => [...prev, { role: 'user', content: clean }])
    setMessage('')
    mutation.mutate(clean)
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    sendPrompt(message)
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-cyan">SENTINEL INTELLIGENCE</p>
          <h1 className="mt-1 text-3xl font-semibold">On-device security assistant</h1>
          <p className="mt-2 text-sm text-slate-400">
            Session-only conversation. Never asks for passwords, PINs, or recovery codes.
          </p>
        </div>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={() => setTurns([])}
            className="flex items-center gap-1.5 rounded-md border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
          >
            <Trash2 size={14} /> Clear session
          </button>
        )}
      </div>

      <div className="glass mt-6 space-y-5 rounded-xl p-5">
        {/* Intro card matching the lightweight on-device security assistant scope */}
        <div className="flex gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-cyan text-ink">
            <Bot size={19} />
          </span>
          <div className="space-y-3 text-sm leading-6 text-slate-200">
            <p className="font-medium text-white">I’m a lightweight, on-device security assistant. Here’s the gist:</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-md bg-white/[.04] p-3 text-xs leading-5 text-slate-300">
                <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-lime">
                  <ShieldCheck size={14} /> What I do
                </p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>Answer questions about device hardening, privacy, malware removal, phishing, backups &amp; encryption.</li>
                  <li>Walk you through step-by-step mitigations (firewall, 2FA, app permissions, Device Guard).</li>
                  <li>Explain security concepts in plain language.</li>
                </ul>
              </div>
              <div className="rounded-md bg-white/[.04] p-3 text-xs leading-5 text-slate-300">
                <p className="mb-1.5 font-semibold text-cyan">What I don’t do</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>Access your filesystem, logs, or network traffic unless you paste it in.</li>
                  <li>Store anything you share — our chat stays in this session only.</li>
                  <li>Request passwords, recovery codes, API keys, or change settings for you.</li>
                </ul>
              </div>
            </div>
            <p className="text-xs text-slate-400">
              Describe your symptom, alert, or goal — I’ll ask clarifying questions if needed, then give a concise, actionable plan. What would you like to tackle next?
            </p>
          </div>
        </div>

        {turns.length === 0 && (
          <div className="flex flex-wrap gap-2 pl-12">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => sendPrompt(q)}
                className="rounded-full border border-cyan/30 bg-cyan/5 px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-cyan/15"
              >
                {q}
              </button>
            ))}
          </div>
        )}

        {turns.map((turn, idx) => (
          <div key={idx} className={`flex gap-3 ${turn.role === 'user' ? 'justify-end' : ''}`}>
            {turn.role === 'assistant' && (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-cyan/20 text-cyan">
                <Bot size={16} />
              </span>
            )}
            <div
              className={`max-w-[85%] whitespace-pre-wrap rounded-lg p-3.5 text-sm leading-6 ${
                turn.role === 'user' ? 'bg-cyan text-ink font-medium' : 'bg-white/[.05] text-slate-200'
              }`}
            >
              {turn.content}
            </div>
            {turn.role === 'user' && (
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-white/10 text-slate-200">
                <User size={16} />
              </span>
            )}
          </div>
        ))}

        {mutation.isPending && <p className="pl-12 animate-pulse text-sm text-cyan">Sentinel is preparing a step-by-step plan...</p>}
        {error && <p className="pl-12 text-sm text-coral">{error}</p>}
      </div>

      <form onSubmit={submit} className="mt-4 flex gap-3">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Describe a symptom, alert, or goal (e.g. 'I got a suspicious login email')..."
        />
        <button
          disabled={mutation.isPending || !message.trim()}
          aria-label="Send question"
          className="grid h-11 w-12 shrink-0 place-items-center rounded-md bg-cyan text-ink disabled:opacity-50"
        >
          <Send size={18} />
        </button>
      </form>
    </div>
  )
}
