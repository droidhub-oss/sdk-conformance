// Conformance adapter for @droidhub/sdk: runs one action and prints its outcome as one JSON line.
//   SDK_JS_DIR=<sdk-js checkout, built> node adapters/js.mjs '<action json>'
// Action: { op, key, baseUrl, room?, identity?, name?, timeoutMs? }
//   op: construct | rooms.list | rooms.create | grant | connect | events.iterate
// Outcome: { ok: true, value } or { ok: false, code, status, retryAfter, requestId }
import { pathToFileURL } from "node:url";

const dir = process.env.SDK_JS_DIR;
if (!dir) throw new Error("Set SDK_JS_DIR to a built sdk-js checkout.");
const { DroidHub, DroidHubError } = await import(pathToFileURL(`${dir}/packages/sdk/dist/index.js`).href);

const action = JSON.parse(process.argv[2]);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

try {
  const dh = new DroidHub({ key: action.key, baseUrl: action.baseUrl, ...(action.timeoutMs !== undefined ? { timeoutMs: action.timeoutMs } : {}) });
  let value = null;
  switch (action.op) {
    case "construct":
      break;
    case "rooms.list":
      value = await dh.room.list();
      break;
    case "rooms.create":
      value = await dh.room.create({ name: action.name ?? "conformance" });
      break;
    case "grant":
      value = await dh.room(action.room).grant(action.identity ? { identity: action.identity } : {});
      break;
    case "connect":
      value = (await dh.room(action.room).connect(action.identity ? { identity: action.identity } : {})).identity;
      break;
    case "events.iterate": {
      const events = [];
      for await (const e of dh.events.iterate({ pageSize: 1 })) events.push(e.id);
      value = events;
      break;
    }
    default:
      throw new Error(`unknown op ${action.op}`);
  }
  out({ ok: true, value });
} catch (err) {
  if (err instanceof DroidHubError) {
    out({ ok: false, code: err.code, status: err.status, retryAfter: err.retryAfter ?? null, requestId: err.requestId ?? null });
  } else {
    out({ ok: false, code: "adapter_crash", message: String(err?.message ?? err) });
  }
}
