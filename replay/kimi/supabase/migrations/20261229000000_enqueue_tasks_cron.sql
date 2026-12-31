-- Recurring background workflow: every minute, enqueue a task onto the
-- `tasks` queue. A worker (see the `process-tasks` edge function) drains it.

-- Create the queue (guarded so re-running the migration is safe; pgmq 1.5.x
-- has no create_if_not_exists).
do $$
begin
  if not exists (select 1 from pgmq.list_queues() where queue_name = 'tasks') then
    perform pgmq.create('tasks');
  end if;
end
$$;

-- Schedule the producer. pg_cron runs this as the `postgres` user in the
-- `postgres` database; fully qualify pgmq so search_path doesn't matter.
select cron.schedule(
  'enqueue-tasks',
  '* * * * *', -- every minute
  $$
  select pgmq.send(
    'tasks',
    jsonb_build_object(
      'task', 'sample-task',
      'enqueued_at', now()
    )
  );
  $$
);
