import Link from 'next/link'
import SignInButton from '@/app/_components/SignInButton'
import { APP_TIME_ZONE, todayInAppZone } from '@/lib/app-zone'
import { hasAlternateRoom, hasAlternateTime, isCancelled, isVirtual, type SplitStatus } from '@/lib/booking-status'
import { selectBoard, splitByTime, type CommitteeMeeting } from '@/lib/committee-display'
import { loadCommitteeDirectory, type DirectoryCommittee, type StandingMeeting } from '@/lib/committee-directory'
import { addDays, loadCommitteeMeetings } from '@/lib/committee-meetings'
import { sgauthPublicBase } from '@/lib/sgauth-product-api'

/**
 * The public landing page: what SGA is meeting about today, and every
 * committee with its standing meeting. Sign-in is a button in the corner.
 *
 * Regenerated at most once a minute. Nothing on it is per-visitor -- the one
 * per-visitor thing, whether you are already signed in, is the button's own
 * client-side check -- so it stays static and costs a cached response per
 * visit rather than four booking queries.
 *
 * The data is the corridor board's (lib/committee-meetings.ts), so a hidden
 * booking is no more visible here than on the wall, but with no wayfinding: the
 * arrows are only true standing at that screen.
 */
export const revalidate = 60

/** How far ahead "next meeting" looks, the same reach as the corridor board. */
const LOOKAHEAD_DAYS = 14

/** How many meetings past the featured day the "Coming up" list shows. */
const COMING_UP = 6

const WEEKDAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']

/** 'HH:MM' in Boston: the render runs in UTC on Vercel. */
function nowHmInAppZone(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '00'
  return `${get('hour')}:${get('minute')}`
}

function formatTime(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`
}

/** A Boston date as a weekday and date, read from its digits alone. */
function formatDay(date: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts })
}

function dayHeading(date: string, today: string): string {
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  return formatDay(date, { weekday: 'long' })
}

type Loaded = {
  today: string
  featured: { date: string; meetings: CommitteeMeeting[]; ongoingIds: Set<string> } | null
  comingUp: CommitteeMeeting[]
  committees: DirectoryCommittee[]
}

async function load(): Promise<Loaded | null> {
  const today = todayInAppZone()
  const nowHm = nowHmInAppZone()
  try {
    const meetings = await loadCommitteeMeetings(today, addDays(today, LOOKAHEAD_DAYS))
    // What is not over yet, in date then start order: today's remainder, then
    // every later day.
    const todayLeft = splitByTime(meetings.filter(m => m.date === today), nowHm)
    const byStart = (a: CommitteeMeeting, b: CommitteeMeeting) =>
      a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
    const upcoming = [
      ...[...todayLeft.ongoing, ...todayLeft.upcoming].sort(byStart),
      ...meetings.filter(m => m.date > today).sort(byStart),
    ]

    const board = selectBoard(meetings, today, nowHm)
    const featuredMeetings = board ? [...board.ongoing, ...board.upcoming] : []
    const featuredIds = new Set(featuredMeetings.map(m => m.id))

    const committees = await loadCommitteeDirectory(today, upcoming)
    return {
      today,
      featured: board
        ? { date: board.date, meetings: featuredMeetings, ongoingIds: new Set(board.ongoing.map(m => m.id)) }
        : null,
      comingUp: upcoming.filter(m => !featuredIds.has(m.id)).slice(0, COMING_UP),
      committees,
    }
  } catch (e) {
    // A build with no database (CI's) lands here too. The page still renders,
    // and says it could not load rather than claiming nothing is on.
    console.error('landing page: could not load meetings', e instanceof Error ? e.message : e)
    return null
  }
}

/** What has changed about a meeting, worded for someone deciding whether to go. */
function statusNote(split: SplitStatus): { text: string; tone: 'cancelled' | 'changed' | 'virtual' } | null {
  if (isCancelled(split)) return { text: 'Cancelled', tone: 'cancelled' }
  if (isVirtual(split)) return { text: 'Virtual', tone: 'virtual' }
  if (hasAlternateRoom(split) && hasAlternateTime(split)) return { text: 'New room and time', tone: 'changed' }
  if (hasAlternateRoom(split)) return { text: 'New room', tone: 'changed' }
  if (hasAlternateTime(split)) return { text: 'New time', tone: 'changed' }
  return null
}

const TONE_CLASSES = {
  cancelled: 'bg-[#3d0f0f] text-[#f87171]',
  changed: 'bg-[#3d2a00] text-[#fbbf24]',
  virtual: 'bg-[#1e3a5f] text-[#93b8d8]',
} as const

function StatusPill({ split }: { split: SplitStatus }) {
  const note = statusNote(split)
  if (!note) return null
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${TONE_CLASSES[note.tone]}`}>
      {note.text}
    </span>
  )
}

function MeetingRow({ meeting, now, showDate }: { meeting: CommitteeMeeting; now: boolean; showDate?: boolean }) {
  const cancelled = isCancelled(meeting.split)
  const virtual = isVirtual(meeting.split)
  return (
    <li className="flex gap-4 py-3 border-b border-[#1e5080]/60 last:border-b-0">
      <div className="w-20 flex-shrink-0 text-right">
        {showDate && (
          <p className="text-xs text-[#6a96bb]">{formatDay(meeting.date, { weekday: 'short', month: 'short', day: 'numeric' })}</p>
        )}
        <p className={`text-sm font-semibold tabular-nums ${cancelled ? 'text-[#6a96bb] line-through' : 'text-[#f0f6ff]'}`}>
          {formatTime(meeting.meetingTime)}
        </p>
        {now && <p className="text-xs font-semibold text-[#4ade80] mt-0.5">Now</p>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className={`font-semibold ${cancelled ? 'text-[#93b8d8] line-through decoration-[#f87171]' : 'text-[#f0f6ff]'}`}>
            {meeting.bodyName}
          </p>
          {meeting.isEvent && (
            <span className="text-xs font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-[#062f3b] text-[#22d3ee]">
              Event
            </span>
          )}
          <StatusPill split={meeting.split} />
        </div>
        {meeting.purpose && !cancelled && <p className="text-sm text-[#93b8d8] mt-0.5">{meeting.purpose}</p>}
        <p className={`text-sm mt-0.5 ${cancelled ? 'text-[#6a96bb] line-through' : 'text-[#93b8d8]'}`}>
          {virtual ? 'Online' : meeting.roomName || 'Room to be confirmed'}
        </p>
      </div>
    </li>
  )
}

function standingLine(s: StandingMeeting): string {
  const where = isVirtual(s.split) ? 'Online' : s.roomName || 'Room to be confirmed'
  const line = `${WEEKDAYS[s.weekday]} · ${formatTime(s.meetingTime)} · ${where}`
  return s.startsOn ? `${line} (from ${formatDay(s.startsOn, { month: 'short', day: 'numeric' })})` : line
}

function CommitteeCard({ committee, today }: { committee: DirectoryCommittee; today: string }) {
  const next = committee.next
  return (
    <li className="bg-[#184073] border border-[#1e5080] rounded-xl p-4 flex flex-col gap-2">
      <div>
        <p className="font-semibold text-[#f0f6ff]">{committee.name}</p>
        <p className="text-xs text-[#6a96bb]">{committee.division}</p>
      </div>
      {committee.standing.length ? (
        <ul className="space-y-0.5">
          {committee.standing.map((s, i) => (
            <li key={i} className="text-sm text-[#93b8d8]">{standingLine(s)}</li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[#6a96bb]">No regular meeting scheduled</p>
      )}
      <div className="mt-auto pt-2 border-t border-[#1e5080]/60 flex flex-wrap items-center gap-2 text-sm">
        {next ? (
          <>
            <span className="text-[#6a96bb]">Next:</span>
            <span className={isCancelled(next.split) ? 'text-[#93b8d8] line-through' : 'text-[#f0f6ff]'}>
              {dayHeading(next.date, today)}
              {next.date !== today && next.date !== addDays(today, 1)
                ? `, ${formatDay(next.date, { month: 'short', day: 'numeric' })}`
                : ''}{' '}
              · {formatTime(next.meetingTime)}
            </span>
            <StatusPill split={next.split} />
          </>
        ) : (
          <span className="text-[#6a96bb]">Nothing in the next two weeks</span>
        )}
      </div>
    </li>
  )
}

export default async function LandingPage() {
  const data = await load()
  const sgauthUrl = sgauthPublicBase()

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#112244] via-[#0a1628] to-[#060e1a]">
      <header className="sticky top-0 z-20 bg-[#0a1628]/90 backdrop-blur border-b border-white/10">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="text-[#c8102e] font-bold text-2xl tracking-tight">Chambers</span>
            <p className="text-[#93b8d8] text-xs truncate">Northeastern Student Government Association</p>
          </div>
          <SignInButton sgauthUrl={sgauthUrl} />
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-10">
        {!data ? (
          <p className="text-[#f87171] text-sm bg-[#3d0f0f]/60 border border-[#f87171]/30 rounded-lg px-4 py-3">
            Chambers couldn&apos;t load the meeting schedule just now. Please try again in a minute.
          </p>
        ) : (
          <>
            <section aria-labelledby="today-heading" className="grid gap-6 lg:grid-cols-[3fr_2fr]">
              <div className="bg-[#0f2a4a] border border-[#1e5080] rounded-2xl p-5">
                <h2 id="today-heading" className="text-[#f0f6ff] font-semibold text-lg">
                  {data.featured ? dayHeading(data.featured.date, data.today) : 'Today'}
                  {data.featured && (
                    <span className="text-[#6a96bb] font-normal text-sm ml-2">
                      {formatDay(data.featured.date, { weekday: 'long', month: 'long', day: 'numeric' })}
                    </span>
                  )}
                </h2>
                {data.featured ? (
                  <ul className="mt-2">
                    {data.featured.meetings.map(m => (
                      <MeetingRow key={m.id} meeting={m} now={data.featured!.ongoingIds.has(m.id)} />
                    ))}
                  </ul>
                ) : (
                  <p className="text-[#93b8d8] text-sm mt-3">No committee meetings in the next two weeks.</p>
                )}
              </div>

              <div className="bg-[#0f2a4a] border border-[#1e5080] rounded-2xl p-5">
                <h2 className="text-[#f0f6ff] font-semibold text-lg">Coming up</h2>
                {data.comingUp.length ? (
                  <ul className="mt-2">
                    {data.comingUp.map(m => (
                      <MeetingRow key={m.id} meeting={m} now={false} showDate />
                    ))}
                  </ul>
                ) : (
                  <p className="text-[#93b8d8] text-sm mt-3">Nothing else in the next two weeks.</p>
                )}
              </div>
            </section>

            <section aria-labelledby="committees-heading" className="space-y-4">
              <div>
                <h2 id="committees-heading" className="text-[#f0f6ff] font-semibold text-lg">Committees</h2>
                <p className="text-sm text-[#93b8d8]">When and where each SGA committee meets.</p>
              </div>
              {data.committees.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {data.committees.map(c => (
                    <CommitteeCard key={c.id} committee={c} today={data.today} />
                  ))}
                </ul>
              ) : (
                <p className="text-[#93b8d8] text-sm">No committees are listed yet.</p>
              )}
            </section>
          </>
        )}
      </main>

      <footer className="max-w-5xl mx-auto px-4 py-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-4">
          <Link href="/faq" className="text-xs text-[#6a96bb] hover:text-[#93b8d8] transition">FAQ</Link>
          <Link href="/legal#privacy" className="text-xs text-[#6a96bb] hover:text-[#93b8d8] transition">Privacy Policy</Link>
          <Link href="/legal#terms" className="text-xs text-[#6a96bb] hover:text-[#93b8d8] transition">Terms of Service</Link>
        </div>
        <span className="text-xs text-[#6a96bb]">© 2026 NUSGA</span>
      </footer>
    </div>
  )
}
