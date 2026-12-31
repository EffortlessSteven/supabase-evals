select pgmq.create('tasks');

-- Push one task onto the queue every minute.
select cron.schedule(
  'enqueue-tasks',
  '* * * * *',
  $$
  select pgmq.send(
    'tasks',
    jsonb_build_object('task', 'sample-task', 'queued_at', now())
  );
  $$
);
