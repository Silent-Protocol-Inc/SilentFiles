// How long a workflow run took, where the time went, and whether it became slower. Usage: node .github/times.mjs <run id>
// Needs GH_REPO and gh. Writes to the summary of the run in which it is started.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const SLOWER = 1.3; // This much above the middle of the last runs is worth a warning.
const get = (path) => JSON.parse(execFileSync("gh", ["api", `repos/${process.env.GH_REPO}/${path}`], { encoding: "utf8", maxBuffer: 1e8 }));
const at = (time) => Date.parse(time) / 1000;
const minutes = (seconds) => (seconds / 60).toFixed(1);
const middle = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function measure(id) {
  const jobs = get(`actions/runs/${id}/attempts/1/jobs?per_page=100`).jobs.filter((job) => job.steps.length && job.completed_at);
  const list = jobs.map((job) => ({ name: job.name, wait: at(job.started_at) - at(job.created_at), took: at(job.completed_at) - at(job.started_at), start: at(job.created_at), end: at(job.completed_at) }));
  // Backwards from the job that ended last: each was made when the one before it ended.
  const path = [];
  for (let job = list.toSorted((a, b) => b.end - a.end)[0]; job; ) {
    path.unshift(job);
    const begin = job.start;
    job = list.filter((other) => other.end <= begin + 5 && !path.includes(other)).sort((a, b) => b.end - a.end)[0];
  }
  const sum = (of, what) => of.reduce((total, job) => total + job[what], 0);
  return { list, path, wall: Math.max(...list.map((job) => job.end)) - Math.min(...list.map((job) => job.start)), work: sum(path, "took"), waited: sum(path, "wait"), machines: sum(list, "took") };
}

const run = get(`actions/runs/${process.argv[2]}`);
const now = measure(run.id);
const earlier = get(`actions/workflows/${run.workflow_id}/runs?status=success&event=${run.event}&per_page=11`).workflow_runs.filter((other) => other.id !== run.id && other.run_attempt === 1).slice(0, 7).map((other) => measure(other.id));
const usual = earlier.length >= 3 && { work: middle(earlier.map((one) => one.work)), machines: middle(earlier.map((one) => one.machines)) };
const text = [
  `## ${run.name}: ${minutes(now.wall)} minutes`,
  "",
  "| | This run | Usual |",
  "|---|---:|---:|",
  `| Longest way through the jobs, without waiting for machines | ${minutes(now.work)} min | ${usual ? `${minutes(usual.work)} min` : "not known yet"} |`,
  `| Waiting for machines on that way | ${minutes(now.waited)} min | |`,
  `| All machines together | ${minutes(now.machines)} min | ${usual ? `${minutes(usual.machines)} min` : "not known yet"} |`,
  "",
  `The longest way: ${now.path.map((job) => `${job.name} (${minutes(job.took)})`).join(", then ")}.`,
  "",
  ...["| Job | Waited | Took |", "|---|---:|---:|", ...now.list.sort((a, b) => b.took - a.took).map((job) => `| ${job.name} | ${Math.round(job.wait)} s | ${Math.round(job.took)} s |`)],
].join("\n");
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
for (const [what, name] of [["work", "The longest way"], ["machines", "All machines together"]])
  if (usual && now[what] > usual[what] * SLOWER) console.log(`::warning title=${run.name} became slower::${name}: ${minutes(now[what])} minutes instead of ${minutes(usual[what])}`);
