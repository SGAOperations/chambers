import { createSgaProxy } from '@nusgaops/sgauth/proxy'

/**
 * Sends signed-out visitors to SGAuth sign-in (issue #149).
 *
 * It only checks that SGAuth's cookie is present -- it never calls SGAuth -- so
 * it is a redirect for people, not a lock. Every page and route still checks
 * the session itself (lib/auth.ts), and that is what refuses a bad cookie.
 *
 * Public paths, and why each one has to reach Chambers without a session:
 *
 *   /                      the landing page: today's meetings and the
 *                          committee directory, with sign-in in the corner
 *   /faq, /legal           public pages
 *   /display, /api/display the kiosk screens, gated on DISPLAY_KEY instead
 *   /api/cron              GitHub Actions and Vercel cron, gated on CRON_SECRET
 *   /api/slack/command,
 *   /api/slack/interaction Slack's servers, verified by signing secret
 *   /api                   every other API route answers 401 JSON itself; a
 *                          307 to an HTML sign-in page would only confuse the
 *                          fetch() that asked
 *   /data-api-jwks*.json   fetched by Neon's Data API to verify Chambers' own
 *                          server tokens -- redirect these and every query fails
 *   /sw.js, /workbox-*,
 *   /manifest.json, /icons the PWA's own files
 *   /opsemaillogo.png      loaded by mail clients from sent email
 */
export const proxy = createSgaProxy({
  publicPaths: [
    '/',
    '/faq',
    '/legal',
    '/display',
    '/api',
    '/manifest.json',
    '/icons',
    '/sw.js',
    '/opsemaillogo.png',
    /^\/workbox-[^/]+\.js$/,
    /^\/data-api-jwks[^/]*\.json$/,
  ],
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
