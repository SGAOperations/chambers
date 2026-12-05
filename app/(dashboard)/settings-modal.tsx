'use client'

import { useEffect, useState } from 'react'
import { getJson } from '@/lib/fetch-json'
import { Skeleton } from '@/app/_components/skeleton'
import { getPrefsForRole, EMAIL_PREF_LABELS, EmailPrefKey } from '@/lib/email-preferences'
import { SENATE_TYPES } from '@/lib/senate-types'
import type { SgaEmailOption, SpacesEmailDestination } from '@/lib/spaces-email'

interface Membership {
  id: string
  role: string
  bodies: { id: string; name: string; division: string } | null
}

export interface Settings {
  full_name: string
  email_preferences: Record<string, boolean>
  senate_type_preferences: Record<string, boolean>
  admin_role: string | null
  iems_role: string | null
  personal_email: string
  spaces_email_destination: SpacesEmailDestination
  spaces_sga_email: string | null
  sga_email_options: SgaEmailOption[]
  /** From the user's SGA positions; they cannot be joined or left here (#151). */
  memberships: Membership[]
}

export { SENATE_TYPES } from '@/lib/senate-types'

interface SettingsModalProps {
  onClose: () => void
  cachedSettings?: Settings | null
  onSettingsLoaded?: (settings: Settings) => void
}

const inputCls =
  'w-full bg-surface border border-line rounded-lg px-3 py-2.5 text-sm text-fg placeholder:text-fg-3 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition'

export default function SettingsModal({ onClose, cachedSettings, onSettingsLoaded }: SettingsModalProps) {
  const [settings, setSettings] = useState<Settings | null>(cachedSettings ?? null)
  const [loading, setLoading] = useState(cachedSettings == null)
  const [nameValue, setNameValue] = useState(cachedSettings?.full_name ?? '')
  const [nameSaving, setNameSaving] = useState(false)
  const [nameStatus, setNameStatus] = useState<'idle' | 'saved' | 'error'>('idle')
  const [spacesEmailError, setSpacesEmailError] = useState(false)

  const loadSettings = () => {
    setLoading(true)
    // null rather than a blank Settings object on failure. Every consumer below
    // is already guarded on `settings &&`, so null renders as empty sections,
    // whereas an error body cast to Settings would put undefined into the name
    // field and the preference toggles and invite the user to save it back.
    getJson<Settings | null>('/api/me/settings', null)
      .then(data => {
        setLoading(false)
        if (!data) return
        setSettings(data)
        setNameValue(data.full_name ?? '')
        onSettingsLoaded?.(data)
      })
  }

  useEffect(() => { if (cachedSettings == null) loadSettings() }, [])

  const saveName = async () => {
    if (!nameValue.trim()) return
    setNameSaving(true)
    setNameStatus('idle')
    const res = await fetch('/api/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_name: nameValue.trim() }),
    })
    setNameSaving(false)
    setNameStatus(res.ok ? 'saved' : 'error')
  }

  const toggleEmailPref = async (key: EmailPrefKey, value: boolean) => {
    if (!settings) return
    const updated = { ...settings.email_preferences, [key]: value }
    setSettings(prev => prev ? { ...prev, email_preferences: updated } : prev)
    await fetch('/api/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email_preferences: updated }),
    })
  }

  const toggleSenateType = async (type: string, value: boolean) => {
    if (!settings) return
    const updated = { ...settings.senate_type_preferences, [type]: value }
    setSettings(prev => prev ? { ...prev, senate_type_preferences: updated } : prev)
    await fetch('/api/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senate_type_preferences: updated }),
    })
    // My Rooms only re-reads this preference when it (re)fetches its bookings, so
    // nudge it to refresh if it's open underneath this modal.
    window.dispatchEvent(new Event('chambers:senate-prefs-updated'))
  }

  // Where booking emails go -- SGA Spaces and rooms alike (issues #109, #190).
  // The column names still say `spaces_`; renaming them would be a migration for
  // no behavior. Saved on change like the toggles
  // below, but rolled back on failure: the server refuses an inbox the user no
  // longer leads a body for, and a choice that looks saved and is not would send
  // the next invite somewhere the user is not expecting.
  const saveSpacesEmail = async (destination: SpacesEmailDestination, sgaEmail: string | null) => {
    if (!settings) return
    const previous = {
      spaces_email_destination: settings.spaces_email_destination,
      spaces_sga_email: settings.spaces_sga_email,
    }
    setSettings(prev => prev ? { ...prev, spaces_email_destination: destination, spaces_sga_email: sgaEmail } : prev)
    setSpacesEmailError(false)
    const res = await fetch('/api/me/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ spaces_email_destination: destination, spaces_sga_email: sgaEmail }),
    })
    if (!res.ok) {
      setSettings(prev => prev ? { ...prev, ...previous } : prev)
      setSpacesEmailError(true)
    }
  }

  const eligibleKeys = settings ? getPrefsForRole(settings.admin_role, settings.iems_role) : []
  const isLeadership = settings?.memberships.some(m => m.role === 'Leadership') ?? false
  const sgaOptions = settings?.sga_email_options ?? []
  // The stored inbox only counts while it is still on offer. Otherwise the send
  // path falls back to personal, so the modal says so rather than showing a
  // choice that is no longer honored.
  const chosenSgaOption = sgaOptions.find(
    o => o.email.toLowerCase() === settings?.spaces_sga_email?.toLowerCase()
  )
  const spacesChoiceLapsed = !!settings && settings.spaces_email_destination !== 'personal' && !chosenSgaOption
  const spacesDestination: SpacesEmailDestination = spacesChoiceLapsed
    ? 'personal'
    : settings?.spaces_email_destination ?? 'personal'
  const isSenateMember = settings?.memberships.some(m => m.bodies?.name === 'Senate') ?? false

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-8 space-y-6">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-fg">Settings</h2>
          <button onClick={onClose} className="text-fg-3 hover:text-fg text-lg leading-none transition-colors">✕</button>
        </div>

        {/* Display Name */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-fg-2">Display Name</p>
          {loading ? (
            <Skeleton className="h-9 w-full animate-pulse" />
          ) : (
            <div className="flex items-center gap-3">
              <input
                type="text"
                value={nameValue}
                onChange={e => { setNameValue(e.target.value); setNameStatus('idle') }}
                className={inputCls}
                placeholder="Your name"
              />
              <button
                onClick={saveName}
                disabled={nameSaving || !nameValue.trim()}
                className="flex-shrink-0 bg-brand hover:bg-brand-hover text-white px-4 py-2.5 rounded-lg text-sm font-medium transition-all disabled:opacity-50"
              >
                {nameSaving ? 'Saving…' : 'Save'}
              </button>
              {nameStatus === 'saved' && <span className="text-success text-xs flex-shrink-0">Saved</span>}
              {nameStatus === 'error' && <span className="text-danger text-xs flex-shrink-0">Failed</span>}
            </div>
          )}
        </div>

        {/* Bodies */}
        <div className="space-y-3">
          <p className="text-xs font-medium text-fg-2">Your Bodies</p>
          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-9 w-full animate-pulse" />
              <Skeleton className="h-9 w-3/4 animate-pulse" />
            </div>
          ) : (
            <>
              {settings && settings.memberships.length > 0 ? (
                <div className="space-y-2">
                  {[...settings.memberships]
                    .sort((a, b) => {
                      if (a.role !== b.role) return a.role === 'Leadership' ? -1 : 1
                      return (a.bodies?.name ?? '').localeCompare(b.bodies?.name ?? '')
                    })
                    .map(m => (
                      <div key={m.id} className="flex items-center justify-between px-3 py-2 bg-surface border border-line rounded-lg">
                        <div className="flex items-center gap-2">
                          <span className="text-sm text-fg">{m.bodies?.name ?? '—'}</span>
                          <span className={`text-xs font-medium ${m.role === 'Leadership' ? 'text-warning' : 'text-fg-2'}`}>
                            {m.role}
                          </span>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <p className="text-fg-3 text-sm">No body memberships found.</p>
              )}

              <p className="text-xs text-fg-3">
                Your bodies come from your positions in your SGA account. If one is missing or wrong, ask an SGA account admin to update your positions.
              </p>

            </>
          )}
        </div>

        {/* Senate Session Types */}
        {!loading && isSenateMember && (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-medium text-fg-2">Senate Session Types You Follow</p>
              <p className="text-xs text-fg-3 mt-1">
                Deselected types are hidden from My Rooms, and Chambers stops emailing and alerting you about them.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SENATE_TYPES.map(type => (
                <label key={type} className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-brand w-4 h-4 flex-shrink-0"
                    checked={settings?.senate_type_preferences?.[type] ?? true}
                    onChange={e => toggleSenateType(type, e.target.checked)}
                  />
                  <span className="text-sm text-fg">{type}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Booking email destination (issues #109, #190). Governs SGA Spaces and
            room bookings alike, so the label no longer names one of them.

            Still Leadership only, and deliberately: the choice is between a
            personal address and a shared SGA inbox, and an inbox is only ever
            offered off a Leadership membership in a body that has one
            (loadSgaEmailOptions). Showing this to an ordinary member would be a
            control whose only two interesting options are permanently disabled.
            Room booking emails do reach every member, but for all of them the
            destination is their personal address exactly as before. */}
        {!loading && isLeadership && settings && (
          <div className="space-y-3">
            <div>
              <p className="text-xs font-medium text-fg-2">Send Booking Confirmations To</p>
              <p className="text-xs text-fg-3 mt-1">
                Applies to room and SGA Spaces confirmation, update and cancellation emails,
                including their calendar invites.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                aria-label="Booking email destination"
                value={spacesDestination}
                onChange={e => {
                  const destination = e.target.value as SpacesEmailDestination
                  const inbox = destination === 'personal'
                    ? null
                    : (chosenSgaOption ?? sgaOptions[0])?.email ?? null
                  saveSpacesEmail(destination, inbox)
                }}
                className={inputCls}
              >
                <option value="personal">My personal email</option>
                <option value="sga" disabled={sgaOptions.length === 0}>My SGA email</option>
                <option value="both" disabled={sgaOptions.length === 0}>Both</option>
              </select>
              {spacesDestination !== 'personal' && sgaOptions.length > 0 && (
                <select
                  aria-label="SGA email"
                  value={chosenSgaOption?.email ?? ''}
                  onChange={e => saveSpacesEmail(spacesDestination, e.target.value)}
                  className={inputCls}
                >
                  {sgaOptions.map(o => (
                    <option key={o.email} value={o.email}>{o.email}</option>
                  ))}
                </select>
              )}
            </div>
            {sgaOptions.length === 0 ? (
              <p className="text-xs text-fg-3">
                None of the bodies you lead has an SGA email, so booking emails go to {settings.personal_email}.
              </p>
            ) : spacesChoiceLapsed ? (
              <p className="text-xs text-warning">
                The SGA email you chose is no longer available to you, so booking emails go to {settings.personal_email}.
              </p>
            ) : spacesDestination === 'personal' ? (
              <p className="text-xs text-fg-3">Sent to {settings.personal_email}.</p>
            ) : (
              <p className="text-xs text-fg-3">
                {spacesDestination === 'both' ? `Sent to ${settings.personal_email} and ` : 'Sent to '}
                {chosenSgaOption?.email} ({chosenSgaOption?.bodies.join(', ')}).
              </p>
            )}
            {spacesEmailError && (
              <p className="text-xs text-danger">Could not save that choice.</p>
            )}
          </div>
        )}

        {/* Email Notifications */}
        {!loading && eligibleKeys.length > 0 && (
          <div className="space-y-3">
            <p className="text-xs font-medium text-fg-2">Email Notifications</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {eligibleKeys.map(key => (
                <label key={key} className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-brand w-4 h-4 flex-shrink-0"
                    checked={settings?.email_preferences?.[key] ?? true}
                    onChange={e => toggleEmailPref(key, e.target.checked)}
                  />
                  <span className="text-sm text-fg">{EMAIL_PREF_LABELS[key]}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {loading && (
          <div className="space-y-2">
            <Skeleton className="h-4 w-40 animate-pulse" />
            <Skeleton className="h-5 w-full animate-pulse" />
            <Skeleton className="h-5 w-full animate-pulse" />
          </div>
        )}
      </div>
    </div>
  )
}
