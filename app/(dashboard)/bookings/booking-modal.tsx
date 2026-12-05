'use client'

import { createPortal } from 'react-dom'
import { useEffect, useState } from 'react'

interface BookingModalProps {
  title: string
  /** Shown beside the title. */
  badge?: React.ReactNode
  /** 'md' for a detail panel; 'lg' (the default) for the booking forms. */
  size?: 'md' | 'lg'
  onClose: () => void
  children: React.ReactNode
}

export default function BookingModal({ title, badge, size = 'lg', onClose, children }: BookingModalProps) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [onClose])
  if (!mounted) return null

  return createPortal(
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 px-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`bg-card rounded-2xl shadow-2xl w-full max-h-[90vh] overflow-y-auto space-y-5 ${size === 'md' ? 'max-w-lg p-5 sm:p-7' : 'max-w-5xl p-8'}`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 flex-wrap min-w-0">
            <h2 className="text-xl font-bold text-fg">{title}</h2>
            {badge}
          </div>
          <button onClick={onClose} aria-label="Close" className="text-fg-3 hover:text-fg text-lg leading-none transition-colors">✕</button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  )
}