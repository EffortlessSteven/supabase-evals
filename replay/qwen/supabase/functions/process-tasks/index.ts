import 'jsr:@supabase/functions-js/edge-runtime.d.ts'

import { createClient } from 'npm:@supabase/supabase-js@2'

const supabaseUrl = Deno.env.get('SUPABASE_URL')!
const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const supabase = createClient(supabaseUrl, supabaseKey)
const queueName = 'tasks'

// Messages read per batch, and the maximum number of batches drained per run.
const batchSize = 10
const maxBatches = 10

interface QueueMessage {
  msg_id: bigint
  read_ct: number
  vt: string
  enqueued_at: string
  message: any
}

async function processMessage(message: QueueMessage) {
  // Do whatever logic you need with the message content
  console.log(`Processing message ${message.msg_id}:`, message.message)

  // Delete the message from the queue
  const { error: deleteError } = await supabase.schema('pgmq_public').rpc('delete', {
    queue_name: queueName,
    msg_id: message.msg_id,
  })

  if (deleteError) {
    console.error(`Failed to delete message ${message.msg_id}:`, deleteError)
  } else {
    console.log(`Message ${message.msg_id} deleted from queue`)
  }
}

Deno.serve(async (_req) => {
  let processed = 0

  // Drain the backlog in batches so a large backlog is worked down quickly,
  // but a single run is still bounded.
  for (let batch = 0; batch < maxBatches; batch++) {
    const { data: messages, error } = await supabase.schema('pgmq_public').rpc('read', {
      queue_name: queueName,
      sleep_seconds: 30, // visibility timeout; don't wait if the queue is empty
      n: batchSize,
    })

    if (error) {
      console.error(`Error reading from ${queueName} queue:`, error)
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (!messages || messages.length === 0) {
      break
    }

    console.log(`Found ${messages.length} messages to process`)

    for (const message of messages) {
      try {
        await processMessage(message as QueueMessage)
        processed++
      } catch (error) {
        // Leave the message on the queue so the next run reads it again
        console.error(`Error processing message ${message.msg_id}:`, error)
      }
    }

    if (messages.length < batchSize) {
      break
    }
  }

  return new Response(
    JSON.stringify({
      message: `Processed ${processed} messages`,
      count: processed,
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  )
})