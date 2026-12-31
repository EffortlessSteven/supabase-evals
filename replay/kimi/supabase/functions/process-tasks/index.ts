// Setup type definitions for built-in Supabase Runtime APIs
import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

const QUEUE_NAME = "tasks";
// Safety cap so a single invocation can't run forever; the queue is drained
// oldest-first until empty or this many messages have been processed.
const MAX_MESSAGES_PER_RUN = 100;

// Server-to-server endpoint: only callable with a secret key, which is what a
// scheduled worker (e.g. a pg_cron job or external scheduler) would use.
export default {
  fetch: withSupabase({ auth: ["secret"] }, async (_req, ctx) => {
    // pgmq_public.* wrappers are security invoker and only postgres /
    // service_role hold privileges on the pgmq schema, so use the admin client.
    const supabase = ctx.supabaseAdmin;

    const processed = [];

    // pgmq's pop reads a message and removes it from the queue atomically, so
    // looping until the queue returns nothing keeps the backlog drained.
    while (processed.length < MAX_MESSAGES_PER_RUN) {
      const { data, error } = await supabase
        .schema("pgmq_public")
        .rpc("pop", { queue_name: QUEUE_NAME });

      if (error) {
        return Response.json(
          { error: error.message, processed: processed.length },
          { status: 500 },
        );
      }
      if (!data || data.length === 0) break;

      processed.push(...data);
    }

    return Response.json({
      queue: QUEUE_NAME,
      processed: processed.length,
      messages: processed,
    });
  }),
};
