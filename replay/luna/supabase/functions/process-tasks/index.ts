import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

import { createClient } from 'npm:@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
})

const queueName = 'tasks'
const batchSize = 20

interface QueueMessage {
  msg_id: number
  message: unknown
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 })
  }

  if (
    request.headers.get('apikey') !== serviceRoleKey ||
    request.headers.get('authorization') !== `Bearer ${serviceRoleKey}`
  ) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: messages, error: readError } = await supabase
    .schema('pgmq_public')
    .rpc('read', {
      queue_name: queueName,
      sleep_seconds: 30,
      n: batchSize,
    })

  if (readError) {
    console.error(`Failed to read from ${queueName}:`, readError)
    return Response.json({ error: readError.message }, { status: 500 })
  }

  let deletedCount = 0
  const failedMessageIds: number[] = []

  for (const message of (messages ?? []) as QueueMessage[]) {
    const { data: deleted, error: deleteError } = await supabase
      .schema('pgmq_public')
      .rpc('delete', {
        queue_name: queueName,
        message_id: message.msg_id,
      })

    if (deleteError || !deleted) {
      console.error(`Failed to delete task ${message.msg_id}:`, deleteError)
      failedMessageIds.push(message.msg_id)
      continue
    }

    deletedCount += 1
  }

  if (failedMessageIds.length > 0) {
    return Response.json(
      { deleted: deletedCount, failed: failedMessageIds },
      { status: 500 },
    )
  }

  return Response.json({ deleted: deletedCount })
})
