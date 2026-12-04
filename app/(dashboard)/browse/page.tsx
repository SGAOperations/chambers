import { notFound } from 'next/navigation'
import { isRegistrarSpacesEnabled } from '@/lib/25live/client'
import SpacesPage from './spaces-page'

/**
 * Browse Rooms. A server shell so the Registrar flag is read where the
 * environment is -- flipping REGISTRAR_SPACES_ENABLED needs no rebuild. The
 * Registrar's rooms are the only ones Browse has, so with the flag off there
 * is no page, and the sidebar does not link to one.
 */
export default function BrowsePage() {
  if (!isRegistrarSpacesEnabled()) notFound()
  return <SpacesPage />
}
