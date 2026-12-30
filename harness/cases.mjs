// Conformance cases, phase 1: keys, auth, errors, retries, timeouts, paging and versions (SPEC.md sections 1–3, 10).
// Each case names the rules it checks. `rest` runs against SDKs with a REST client (JavaScript, Python, C++) through
// their adapter; `device` runs against the microcontroller core with a simulated clock. A case may have both.
import { apiError, grant } from "./mock.mjs";

const API = "dh_api_conformance";
const SK = "dh_sk_conformance";
const near = (a, b, tol) => Math.abs(a - b) <= tol;

export const cases = [
  {
    id: "C01",
    rules: ["AUTH-1"],
    title: "A key that isn't a DroidHub key fails locally with invalid_key, before any request",
    rest: { action: { op: "construct", key: "foo" }, script: [], check: (r, reqs) => r.code === "invalid_key" && r.status === 0 && reqs.length === 0 },
    device: {
      key: "foo",
      async run(d) {
        await d.started();
        return d.seen().some((l) => /connect refused (invalid_key|invalid_request)/.test(l)) && d.requests.length === 0;
      },
      // The microcontroller SDK returns its own Result, not the code: it passes only if the code is invalid_key.
      check: (d) => d.seen().some((l) => l === "connect refused invalid_key"),
    },
  },
  {
    id: "C02",
    rules: ["AUTH-1", "AUTH-2"],
    title: "Whitespace around a key is trimmed; Bearer auth; no Content-Type without a body",
    rest: {
      action: { op: "rooms.list", key: ` ${SK}\n` },
      script: [{ status: 200, body: { rooms: [] } }],
      check: (r, reqs) => r.ok && reqs[0]?.headers.authorization === `Bearer ${SK}` && reqs[0]?.headers["content-type"] === undefined,
    },
    device: {
      key: ` ${API}\n`,
      identity: "rover-1",
      async run(d) {
        await d.started();
        return d.requests[0]?.authorization === `Bearer ${API}`;
      },
    },
  },
  {
    id: "C03",
    rules: ["AUTH-4"],
    title: "An API key with no identity gives invalid_request (a device refuses before any request)",
    rest: { action: { op: "grant", key: API, room: "room_1" }, script: [{ status: 400, body: apiError("invalid_request") }], check: (r, reqs) => r.code === "invalid_request" && reqs.length <= 1 },
    device: {
      key: API,
      async run(d) {
        await d.started();
        return d.seen().some((l) => l.startsWith("connect refused")) && d.requests.length === 0;
      },
    },
  },
  {
    id: "C04",
    rules: ["ERR-1", "ERR-5"],
    title: "401 passes its code, status and requestId through; a device waits 60 s before trying again",
    rest: {
      action: { op: "grant", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 401, body: apiError("unauthorized", "Revoked.", { requestId: "req_1" }) }],
      check: (r, reqs) => r.code === "unauthorized" && r.status === 401 && r.requestId === "req_1" && reqs.length === 1,
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(401, apiError("unauthorized", "Revoked.", { requestId: "req_1" }));
        const told = d.seen().some((l) => l === "error unauthorized 60");
        await d.advance(59_000);
        const early = d.requests.length;
        await d.advance(1_000);
        return told && early === 1 && d.requests.length === 2;
      },
    },
  },
  {
    id: "C05",
    rules: ["ERR-1"],
    title: "A body that isn't a DroidHub error gives http_error with the status and the X-Request-Id header",
    rest: {
      action: { op: "rooms.list", key: API },
      script: [{ status: 500, body: "oops", headers: { "x-request-id": "req_2" } }],
      check: (r) => r.code === "http_error" && r.status === 500 && r.requestId === "req_2",
    },
  },
  {
    id: "C06",
    rules: ["ERR-3"],
    title: "429 with Retry-After 1 is retried after a second, then succeeds",
    rest: {
      action: { op: "rooms.create", key: API },
      script: [{ status: 429, body: apiError("rate_limited"), headers: { "retry-after": "1" } }, { status: 201, body: { room: { id: "room_1" } } }],
      check: (r, reqs) => r.ok && reqs.length === 2 && reqs[1].at - reqs[0].at >= 950,
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(429, apiError("rate_limited"), 1);
        await d.advance(999);
        const early = d.requests.length;
        await d.advance(1);
        return early === 1 && d.requests.length === 2;
      },
    },
  },
  {
    id: "C07",
    rules: ["ERR-3"],
    title: "A Retry-After over 30 s is returned at once, not slept through",
    rest: {
      action: { op: "rooms.list", key: API },
      script: [{ status: 429, body: apiError("rate_limited"), headers: { "retry-after": "120" } }],
      check: (r, reqs) => r.code === "rate_limited" && r.retryAfter === 120 && reqs.length === 1,
    },
  },
  {
    id: "C08",
    rules: ["ERR-3"],
    title: "429 three times: two retries, then rate_limited",
    rest: {
      action: { op: "rooms.list", key: API },
      script: [1, 2, 3].map(() => ({ status: 429, body: apiError("rate_limited"), headers: { "retry-after": "1" } })),
      check: (r, reqs) => r.code === "rate_limited" && reqs.length === 3,
    },
  },
  {
    id: "C09",
    rules: ["ERR-4"],
    title: "A read that gets 503 is retried",
    rest: { action: { op: "rooms.list", key: API }, script: [{ status: 503, body: apiError("unavailable") }, { status: 200, body: { rooms: [] } }], check: (r, reqs) => r.ok && reqs.length === 2 },
  },
  {
    id: "C10",
    rules: ["ERR-4"],
    title: "A write that gets 503 isn't retried",
    rest: { action: { op: "rooms.create", key: API }, script: [{ status: 503, body: apiError("unavailable") }, { status: 201, body: { room: { id: "x" } } }], check: (r, reqs) => !r.ok && reqs.length === 1 },
  },
  {
    id: "C11",
    rules: ["ERR-1", "ERR-5"],
    title: "402 usage_limit_reached passes through; a device waits at least 15 minutes",
    rest: {
      action: { op: "grant", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 402, body: apiError("usage_limit_reached") }],
      check: (r, reqs) => r.code === "usage_limit_reached" && r.status === 402 && reqs.length === 1,
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(402, apiError("usage_limit_reached"));
        await d.advance(14 * 60_000);
        return d.requests.length === 1;
      },
    },
  },
  {
    id: "C12",
    rules: ["REST-2"],
    title: "Iterating sends each page's next as before, and stops at null",
    rest: {
      action: { op: "events.iterate", key: API },
      script: [
        { status: 200, body: { events: [{ id: "e1" }], next: "c1" } },
        { status: 200, body: { events: [{ id: "e2" }], next: "c2" } },
        { status: 200, body: { events: [{ id: "e3" }], next: null } },
      ],
      check: (r, reqs) => r.ok && r.value.join() === "e1,e2,e3" && reqs.map((q) => q.query.before ?? "").join() === ",c1,c2",
    },
  },
  {
    id: "C13",
    rules: ["AUTH-6"],
    title: "A grant whose data travels some way the SDK doesn't support fails with unsupported_transport, without joining",
    rest: {
      action: { op: "connect", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 200, body: grant({ data: { kind: "quic", url: "https://relay.example", token: "t" } }) }],
      check: (r) => r.code === "unsupported_transport",
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(200, grant({ data: { kind: "quic", url: "https://relay.example", token: "t" } }));
        return d.seen().some((l) => l.startsWith("error unsupported_transport")) && !d.lines.some((l) => l.startsWith("W "));
      },
    },
  },
  {
    id: "C14",
    rules: ["ERR-2"],
    title: "A code the SDK doesn't know passes through unchanged",
    rest: {
      action: { op: "grant", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 409, body: apiError("brand_new_code") }],
      check: (r) => r.code === "brand_new_code" && r.status === 409,
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(409, apiError("brand_new_code"));
        return d.seen().some((l) => l.startsWith("error brand_new_code"));
      },
    },
  },
  {
    id: "C15",
    rules: ["VER-2"],
    title: "Requests name the SDK and its version in a DroidHub-SDK header",
    rest: {
      action: { op: "rooms.create", key: API },
      script: [{ status: 201, body: { room: { id: "room_1" } } }],
      check: (r, reqs, sdk) => r.ok && new RegExp(`^${sdk}/\\d+\\.\\d+\\.\\d+$`).test(reqs[0]?.headers["droidhub-sdk"] ?? ""),
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        return /^arduino\/\d+\.\d+\.\d+$/.test(d.requests[0]?.sdk ?? "");
      },
    },
  },
  {
    id: "C16",
    rules: ["ERR-6", "ERR-4"],
    title: "A write with no answer times out as network_error, status 0, and isn't retried",
    rest: {
      action: { op: "rooms.create", key: API, timeoutMs: 300 },
      script: [{ hang: true }, { status: 201, body: { room: { id: "room_1" } } }],
      check: (r, reqs) => r.code === "network_error" && r.status === 0 && reqs.length === 1,
    },
    // The device's platform makes the request and gives up; the core asks for 60 s, then backs off and tries again.
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        const asked = d.requests[0]?.timeoutMs === 60_000;
        await d.answer(0);
        const told = d.seen().some((l) => l.startsWith("error network_error"));
        await d.advance(2_000);
        return asked && told && d.requests.length === 2;
      },
    },
  },
  {
    id: "C17",
    rules: ["ERR-6", "ERR-4"],
    title: "A read with no answer times out and is retried",
    rest: {
      action: { op: "rooms.list", key: API, timeoutMs: 300 },
      script: [{ hang: true }, { status: 200, body: { rooms: [] } }],
      check: (r, reqs) => r.ok && reqs.length === 2 && reqs[1].at - reqs[0].at >= 250,
    },
  },
  {
    id: "C18",
    rules: ["AUTH-6"],
    title: "A grant whose video and audio travel some way the SDK doesn't support fails with unsupported_transport",
    rest: {
      action: { op: "connect", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 200, body: grant({ can: ["video.receive", "data.publish"], transport: { kind: "quic", url: "https://media.example", token: "t" } }) }],
      check: (r) => r.code === "unsupported_transport",
    },
  },
  {
    id: "C19",
    rules: ["AUTH-6"],
    title: "A grant with nowhere for data to go fails with unsupported_transport",
    rest: {
      action: { op: "connect", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 200, body: grant({ data: null }) }],
      check: (r) => r.code === "unsupported_transport",
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(200, grant({ data: null }));
        return d.seen().some((l) => l.startsWith("error unsupported_transport"));
      },
    },
  },
  {
    id: "C20",
    rules: ["VER-5", "ERR-5"],
    title: "426 sdk_outdated passes through; a device waits at least 60 s",
    rest: {
      action: { op: "connect", key: API, room: "room_1", identity: "rover-1" },
      script: [{ status: 426, body: apiError("sdk_outdated", "Update it.") }],
      check: (r, reqs) => r.code === "sdk_outdated" && r.status === 426 && reqs.length === 1,
    },
    device: {
      key: API,
      identity: "rover-1",
      async run(d) {
        await d.started();
        await d.answer(426, apiError("sdk_outdated", "Update it."));
        const told = d.seen().some((l) => l.startsWith("error sdk_outdated"));
        await d.advance(59_000);
        return told && d.requests.length === 1;
      },
    },
  },
];

export { near };
