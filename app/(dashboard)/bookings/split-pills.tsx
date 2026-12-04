import { statusPillClasses, type SplitStatus } from '@/lib/booking-status'

/**
 * A reservation's two statuses side by side, for the admin tabs (issue #284):
 * what the body is doing with the meeting, whether it is online, and what
 * Operational Affairs has done with the room. Admins act on the room, so it
 * is never folded into the meeting the way members see it.
 */

const FALLBACK = 'bg-[#184073] text-[#93b8d8]'

/** A meeting status has the colour of the room status it reads like. */
function meetingPill(meeting: string): string {
  return statusPillClasses[meeting === 'Scheduled' ? 'Reserved' : meeting] ?? FALLBACK
}

export default function SplitPills({
  split,
  size = 'sm',
  className = '',
}: {
  split: SplitStatus
  size?: 'sm' | 'xs'
  className?: string
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1' : 'px-2 py-0.5'
  const pill = `text-xs font-semibold rounded-full whitespace-nowrap ${pad}`
  return (
    <span className={`inline-flex items-center gap-1 flex-wrap ${className}`}>
      {split.meetingStatus && (
        <span className={`${pill} ${meetingPill(split.meetingStatus)}`} title="Meeting">
          {split.meetingStatus}
        </span>
      )}
      {split.isVirtual && (
        <span className={`${pill} ${statusPillClasses['Virtual']}`} title="Online">
          Online
        </span>
      )}
      {split.opsStatus && (
        <span className={`${pill} ${statusPillClasses[split.opsStatus] ?? FALLBACK} ring-1 ring-inset ring-white/10`} title="Room">
          Room: {split.opsStatus}
        </span>
      )}
    </span>
  )
}
