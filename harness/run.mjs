// Runs every conformance case against every SDK that has an adapter configured, and prints a table.
//   SDK_JS_DIR=… SDK_PYTHON=… SDK_CPP_ADAPTER=… CLIENT_HOST=… node harness/run.mjs [--json report.json]
// An SDK whose adapter isn't configured is skipped. Exit status 1 when any case fails.
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { promisify } from "node:util";
import { startDevice } from "../adapters/arduino.mjs";
import { cases } from "./cases.mjs";
import { startMock } from "./mock.mjs";

const run = promisify(execFile);
const here = new URL("..", import.meta.url).pathname;
const restSdks = [
  process.env.SDK_JS_DIR && { name: "js", cmd: process.execPath, args: (a) => [`${here}adapters/js.mjs`, a] },
  process.env.SDK_PYTHON && { name: "python", cmd: process.env.SDK_PYTHON, args: (a) => [`${here}adapters/py.py`, a] },
  process.env.SDK_CPP_ADAPTER && { name: "cpp", cmd: process.env.SDK_CPP_ADAPTER, args: (a) => [a] },
].filter(Boolean);
const device = process.env.CLIENT_HOST ? { name: "arduino" } : null;

const mock = await startMock();
const results = [];

for (const c of cases) {
  for (const sdk of restSdks) {
    if (!c.rest) continue;
    mock.script(c.rest.script);
    let outcome;
    try {
      const { stdout } = await run(sdk.cmd, sdk.args(JSON.stringify({ ...c.rest.action, baseUrl: mock.url })), { timeout: 20_000 });
      outcome = JSON.parse(stdout.trim().split("\n").pop());
    } catch (err) {
      outcome = { ok: false, code: "adapter_failed", message: String(err.message).slice(0, 200) };
    }
    // An SDK without this operation (the C++ SDK has no event log) doesn't take the case.
    if (outcome.code === "unsupported_op") continue;
    const pass = Boolean(c.rest.check(outcome, mock.requests(), sdk.name));
    results.push({ case: c.id, sdk: sdk.name, pass, outcome, requests: mock.requests().length });
  }
  if (device && c.device) {
    const d = startDevice({ key: c.device.key, identity: c.device.identity ?? "" });
    let pass = false;
    try {
      pass = Boolean(await c.device.run(d));
      if (pass && c.device.check) pass = Boolean(c.device.check(d));
    } catch (err) {
      pass = false;
    } finally {
      d.stop();
    }
    results.push({ case: c.id, sdk: "arduino", pass, seen: d.seen().slice(-4), requests: d.requests.length });
  }
}
await mock.close();

// The table: one row per case, a column per SDK.
const sdks = [...restSdks.map((s) => s.name), ...(device ? ["arduino"] : [])];
const cell = (id, sdk) => {
  const r = results.find((x) => x.case === id && x.sdk === sdk);
  if (!r) return "–";
  if (r.pass) return "pass";
  return cases.find((c) => c.id === id).proposed ? "todo" : "FAIL";
};
console.log(["Case", "Rules", ...sdks].join("\t"));
for (const c of cases) console.log([c.id, c.rules.join(","), ...sdks.map((s) => cell(c.id, s))].join("\t") + "\t" + c.title);
const proposed = new Set(cases.filter((c) => c.proposed).map((c) => c.id));
const failed = results.filter((r) => !r.pass && !proposed.has(r.case));
const todo = results.filter((r) => !r.pass && proposed.has(r.case)).length;
console.log(`\n${results.length - failed.length - todo} of ${results.length} passed${todo ? `, ${todo} todo (proposed rules)` : ""}`);
for (const f of failed) console.log(`  ${f.case} ${f.sdk}: ${JSON.stringify(f.outcome ?? f.seen)}`);

const at = process.argv.indexOf("--json");
if (at > 0) writeFileSync(process.argv[at + 1], JSON.stringify(results, null, 2));
process.exitCode = failed.length ? 1 : 0;
