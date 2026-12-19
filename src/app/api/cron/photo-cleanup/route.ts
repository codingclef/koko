import type { NextRequest } from 'next/server'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { cleanupPhotos } from '@/lib/photo-storage'

export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' }
  if (!isAuthorizedCronRequest(req)) return new Response(null, { headers, status: 401 })
  try {
    return Response.json({ removed: await cleanupPhotos() }, { headers })
  } catch {
    return new Response(null, { headers, status: 503 })
  }
}

