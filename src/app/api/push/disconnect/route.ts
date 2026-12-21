import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUserId } from '@/lib/api-auth'
import { supabaseAdmin } from '@/lib/supabase-admin'

const MAX_BODY_BYTES = 8192
const MAX_ENDPOINT_CHARS = 4096
const headers = { 'Cache-Control': 'no-store' }

async function readEndpoint(req: NextRequest): Promise<string | null> {
  const reader = req.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
    const endpoint = (JSON.parse(text + decoder.decode()) as { endpoint?: unknown } | null)?.endpoint
    if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT_CHARS) return null
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null
    return endpoint
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export async function POST(req: NextRequest) {
  const userId = await getAuthenticatedUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  const endpoint = await readEndpoint(req)
  if (!endpoint) return NextResponse.json({ error: 'Invalid request' }, { status: 400, headers })

  // Neither the incoming request URL nor the downstream DB query contains the
  // endpoint. Resolve among the caller's own rows and delete by opaque row ID.
  const { data, error } = await supabaseAdmin
    .from('push_subscriptions').select('id, endpoint').eq('user_id', userId)
    .order('last_used_at', { ascending: false, nullsFirst: false }).limit(100)
  if (error) return NextResponse.json({ error: 'Device cleanup unavailable' }, { status: 500, headers })
  const sub = data?.find((item) => item.endpoint === endpoint)
  if (sub) {
    const { error: deleteError } = await supabaseAdmin
      .from('push_subscriptions').delete().eq('id', sub.id).eq('user_id', userId)
    if (deleteError) return NextResponse.json({ error: 'Device cleanup unavailable' }, { status: 500, headers })
  }
  return new NextResponse(null, { status: 204, headers })
}
