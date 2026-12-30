// A scripted stand-in for the DroidHub API: each request takes the next scripted answer, and every
// request is recorded (method, path, query, headers, body, when) for the case to check. An answer of
// { hang: true } never comes: the request waits until the client gives up.
import http from "node:http";

export async function startMock() {
  let script = [];
  let requests = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const url = new URL(req.url, "http://mock");
      requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body, at: Date.now() });
      const answer = script.shift() ?? { status: 599, body: { error: { code: "unscripted", message: "No answer scripted for this request." } } };
      if (answer.hang) return;
      const text = typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body ?? {});
      res.writeHead(answer.status, { "content-type": typeof answer.body === "string" ? "text/plain" : "application/json", ...(answer.headers ?? {}) });
      res.end(text);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    /** Answers for the next requests, in order. */
    script(answers) {
      script = [...answers];
      requests = [];
    },
    requests: () => requests,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections(); // the requests left hanging
      }),
  };
}

/** A DroidHub error body. */
export const apiError = (code, message = code, extra = {}) => ({ error: { code, message, ...extra } });

/** A connect grant for data alone, or with whatever `extra` changes. */
export const grant = (extra = {}) => ({
  data: { kind: "websocket", url: "ws://127.0.0.1:1/v1/connect?room=room_1", token: "t" },
  transport: null,
  room: { id: "room_1" },
  identity: "rover-1",
  can: ["data.publish"],
  video: null,
  expiresAt: new Date(Date.now() + 900_000).toISOString(),
  media: null,
  ...extra,
});
