// Conformance adapter for the microcontroller SDK: drives its core as a process (sdk-arduino's
// test/host/client_host), answering its HTTP requests from the case's script on a simulated clock.
//   CLIENT_HOST=<path to client_host> (built from sdk-arduino)
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * Runs the core with `key` against a scripted API. `answer(request)` returns the next scripted answer, or null
 * to leave the request unanswered. Returns a session to drive: advance the clock, read what the app saw.
 */
export function startDevice({ key, room = "room_1", identity = "" }) {
  const bin = process.env.CLIENT_HOST;
  if (!bin) throw new Error("Set CLIENT_HOST to a built sdk-arduino client_host.");
  const args = [key, "https://mock.droidhub.test", "wss://relay.droidhub.test/v1/connect", room];
  if (identity) args.push(identity);
  const child = spawn(bin, args, { stdio: ["pipe", "pipe", "inherit"] });
  const lines = [];
  const requests = [];
  let waiters = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(line);
    if (line.startsWith("H ")) requests.push(JSON.parse(line.slice(2)));
    for (const w of waiters) w();
  });
  let now = 0;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
  return {
    requests,
    /** What the app saw ("L …" lines), without the prefix. */
    seen: () => lines.filter((l) => l.startsWith("L ")).map((l) => l.slice(2)),
    lines,
    /** Answers the latest HTTP request. */
    async answer(status, body = "", retryAfter = 0) {
      const text = typeof body === "string" ? body : JSON.stringify(body);
      child.stdin.write(`R ${status} ${retryAfter} ${text}\n`);
      await settle();
    },
    /** Moves the simulated clock forward. */
    async advance(ms) {
      now += ms;
      child.stdin.write(`T ${now}\n`);
      await settle();
    },
    /** Resolves once the core has said something (or after 2 s, if it never does). */
    started: () =>
      new Promise((resolve) => {
        if (lines.length) return resolve();
        waiters.push(resolve);
        setTimeout(resolve, 2000);
      }).then(settle),
    stop() {
      child.stdin.end("E\n");
      child.kill();
      waiters = [];
    },
  };
}
