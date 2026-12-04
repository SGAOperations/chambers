'use client'

import {
  joinStatus,
  splitStatus,
  MEETING_STATUSES,
  OPS_STATUSES,
  statusPillClasses,
  type MeetingStatus,
  type OpsStatus,
  type SplitColumns,
} from '@/lib/booking-status'

/**
 * The two statuses a reservation has, and whether it meets online (epic #279,
 * issue #282), as the admin forms edit them: what the body is doing with the
 * meeting, and what Operational Affairs has done with the room.
 *
 * With `inherited` (one week of a weekly series), each control also offers the
 * series' value, stored as null so the week keeps following the series.
 *
 * The pill underneath is the single status the rest of Chambers still shows
 * (lib/booking-status.ts joinStatus), so an admin can see what members will.
 */

export const DEFAULT_SPLIT: SplitColumns = { meeting_status: 'Scheduled', is_virtual: false, ops_status: 'Reserved' }

/** A week that overrides none of the three. */
export const NO_OVERRIDE: SplitColumns = { meeting_status: null, is_virtual: null, ops_status: null }

/** A row's split as read back from the API, defaulting what an older cache omits. */
export function splitOf(row: Partial<SplitColumns> | null | undefined, fallback: SplitColumns = DEFAULT_SPLIT): SplitColumns {
  return {
    meeting_status: row?.meeting_status !== undefined ? row.meeting_status : fallback.meeting_status,
    is_virtual: row?.is_virtual !== undefined ? row.is_virtual : fallback.is_virtual,
    ops_status: row?.ops_status !== undefined ? row.ops_status : fallback.ops_status,
  }
}

/** A split from the one status, for a row read before the API sent the columns. */
export function splitFromStatus(status: string | null | undefined): SplitColumns {
  if (!status) return DEFAULT_SPLIT
  const v = splitStatus(status)
  return { meeting_status: v.meetingStatus, is_virtual: v.isVirtual ?? false, ops_status: v.opsStatus }
}

const INHERIT = '__inherit__'
const NONE = '__none__'

interface Props {
  value: SplitColumns
  onChange: (next: SplitColumns) => void
  /** The series' values, for a week whose nulls mean "as the series". */
  inherited?: SplitColumns
  labelCls: string
  inputCls: string
  idPrefix: string
}

export default function StatusSplitFields({ value, onChange, inherited, labelCls, inputCls, idPrefix }: Props) {
  const resolved: SplitColumns = inherited
    ? {
        meeting_status: value.meeting_status ?? inherited.meeting_status,
        is_virtual: value.is_virtual ?? inherited.is_virtual,
        ops_status: value.ops_status ?? inherited.ops_status,
      }
    : value
  const shown = joinStatus({
    meetingStatus: resolved.meeting_status,
    isVirtual: resolved.is_virtual,
    opsStatus: resolved.ops_status,
  })

  const set = (patch: Partial<SplitColumns>) => onChange({ ...value, ...patch })
  const seriesLabel = (v: string | boolean | null) =>
    `As the series (${v === null ? 'not recorded' : v === true ? 'yes' : v === false ? 'no' : v})`

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelCls} htmlFor={`${idPrefix}-meeting`}>Meeting</label>
          <select
            id={`${idPrefix}-meeting`}
            className={inputCls}
            value={inherited && value.meeting_status === null ? INHERIT : value.meeting_status ?? NONE}
            onChange={e => {
              const v = e.target.value
              set({ meeting_status: v === INHERIT ? null : v === NONE ? null : (v as MeetingStatus) })
            }}
          >
            {inherited && <option value={INHERIT}>{seriesLabel(inherited.meeting_status)}</option>}
            {/* Unavailable, Missed and Repurposed rows never recorded a meeting. */}
            {!inherited && value.meeting_status === null && <option value={NONE}>Not recorded</option>}
            {MEETING_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor={`${idPrefix}-virtual`}>Online</label>
          <select
            id={`${idPrefix}-virtual`}
            className={inputCls}
            value={value.is_virtual === null ? INHERIT : value.is_virtual ? 'yes' : 'no'}
            onChange={e => {
              const v = e.target.value
              set({ is_virtual: v === INHERIT ? null : v === 'yes' })
            }}
          >
            {inherited && <option value={INHERIT}>{seriesLabel(inherited.is_virtual)}</option>}
            <option value="no">In person</option>
            <option value="yes">Virtual</option>
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor={`${idPrefix}-room`}>Room</label>
          <select
            id={`${idPrefix}-room`}
            className={inputCls}
            value={value.ops_status ?? INHERIT}
            onChange={e => {
              const v = e.target.value
              set({ ops_status: v === INHERIT ? null : (v as OpsStatus) })
            }}
          >
            {inherited && <option value={INHERIT}>{seriesLabel(inherited.ops_status)}</option>}
            {OPS_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>
      {shown && (
        <p className="text-xs text-[#93b8d8]">
          Shows as{' '}
          <span className={`font-semibold px-2 py-0.5 rounded-full ${statusPillClasses[shown] ?? 'bg-[#0f2a4a] text-[#93b8d8]'}`}>
            {shown}
          </span>
        </p>
      )}
    </div>
  )
}
