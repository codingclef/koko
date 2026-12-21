import type { NextRequest } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { cleanupRetiredPhotos } from '@/lib/photo-cleanup'

export const runtime = 'nodejs'

async function handlePhotoCleanup(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!isAuthorizedCronRequest(req)) {
    return new Response(null, { status: 401, headers })
  }
  try {
    const result = await cleanupRetiredPhotos(req.signal)
    return Response.json(result, { status: 200, headers })
  } catch {
    return Response.json({ error: 'Photo cleanup unavailable' }, { status: 503, headers })
  }
}

export { handlePhotoCleanup as GET, handlePhotoCleanup as POST }
