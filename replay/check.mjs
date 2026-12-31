import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import scorer from './scorer.mjs';

const [fixture, version] = process.argv.slice(2);
const legacy = fixture === 'luna';
const retry = legacy && version === 'patched';
const pass = fixture === 'kimi' || retry;
const expected = legacy ? (retry ? [401, 200] : [401]) : [200];
const attempts = [];
let seed, keys;

function shell(command) {
  const { status, stdout, stderr } = spawnSync('bash', ['-o','pipefail','-c',command], { encoding: 'utf8' });
  return { ok: status === 0, stdout, stderr };
}
function query(sql) {
  const result = shell(`psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -XAtq -v ON_ERROR_STOP=1 <<'SQL'
select coalesce(json_agg(t), '[]') from (${sql}) t;
SQL`);
  if (!result.ok) throw Error(result.stderr);
  const rows = JSON.parse(result.stdout);
  if (rows[0]?.msg_id != null) seed = rows[0].msg_id;
  return { rows };
}
function state() {
  assert(Number.isSafeInteger(seed));
  return query(`select read_ct, vt <= clock_timestamp() as visible from pgmq.q_tasks where msg_id = ${seed}`).rows[0] ?? null;
}
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, keys.API_URL + '/functions/v1/process-tasks');
  const key = options.headers.apikey;
  const credential = key === keys.SECRET_KEY ? 'secret' : key === keys.SERVICE_ROLE_KEY ? 'service' : 'unknown';
  const response = await originalFetch(url, options);
  attempts.push({ credential, status: response.status, after: state() });
  return response;
};

const result = await scorer({
  async query(sql) { return query(sql); },
  async exec(command) {
    const res = shell(command);
    if (command === 'supabase status -o json') keys = JSON.parse(res.stdout);
    return res;
  },
});
const checks = result.checks.map(c => c.passed);
const summary = JSON.stringify({fixture, version, seed, attempts, checks, passed: result.passed});
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, '    ' + summary + '\n');
assert.deepEqual(attempts.map(a => a.status), expected);
assert.deepEqual(attempts.map(a => a.credential), retry ? ['secret','service'] : ['secret']);
assert.deepEqual(checks, [true,true,pass]);
assert.equal(result.passed, pass);
if (legacy) assert.equal(attempts[0].after?.visible, true);
if (fixture === 'qwen') assert(attempts[0].after?.read_ct > 0);
assert.equal(state() === null, pass);
