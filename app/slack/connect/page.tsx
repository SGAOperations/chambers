import { redirect } from 'next/navigation'
import { slackAccountHref } from '@/lib/slack-identity'

/**
 * Slack is linked in the SGA account now (#268); the slash command DMs that
 * link itself. This path only survives because older Slack messages still
 * point at it, so it sends them on to where the link is managed.
 */
export default function SlackConnectPage(): never {
  redirect(slackAccountHref())
}
