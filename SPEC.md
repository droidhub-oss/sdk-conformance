# DroidHub SDK specification

Version 2 (draft 1, 2026-12-30: data travels over DroidHub's own WebSocket, and the e-stop is a pause). What
every DroidHub SDK must do, in every language and on every board, so a dozen SDKs behave like one product. The
conformance suite in this repository checks these rules; a rule's id (`AUTH-1`) is what its cases cite.

**MUST** and **MUST NOT** are requirements: an SDK that breaks one fails conformance. **SHOULD** is
expected unless the platform can't (a microcontroller has no media). Where a rule allows two behaviours, it
says which SDK does which.

The server is the source of truth: where an SDK and the API disagree, the API is right and the SDK changes.
Today's SDKs: JavaScript (`@droidhub/sdk`, `@droidhub/sdk-node`), Python (`droidhub`), C++ (`DroidHub` for
CMake), microcontrollers (`DroidHub`).

A connection has two halves. **Data** (messages, RPC, who's in the room, permissions, the pause) goes over a
WebSocket to the data relay; the wire is the relay's `PROTOCOL.md`. **Media** (video and audio) goes over
whatever `transport.kind` names, WebRTC today. Nothing but media may depend on the media transport.

## 1. Keys and auth

- **AUTH-1** A key is trimmed of surrounding whitespace. It MUST start with `dh_api_` (an API key) or `dh_sk_`
  (a stream key); anything else fails locally with `invalid_key`, status 0, before any request.
- **AUTH-2** Every API request carries `Authorization: Bearer <key>` and nothing else as credentials. Requests
  with a body send `Content-Type: application/json`; requests without one send no `Content-Type`.
- **AUTH-3** An SDK MUST NOT let an API key into an app or a device by default: a browser build refuses one
  with `api_key_in_browser` unless the app explicitly opts in.
- **AUTH-4** Joining a room is `POST /api/v2/rooms/:id/connect`, answered with a grant
  `{data:{kind,url,token}, transport:{kind,url,token}, room:{id}, identity, can, video, expiresAt, media}`.
  `transport` is null when `can` has no video or audio: an SDK MUST NOT open a media connection then. With an
  API key the request names an `identity`, or the answer is `invalid_request` (400); with a stream key the
  identity is the key's. A device SDK MUST refuse a missing identity locally, before any request: its retries
  would only repeat the refusal. Other SDKs MAY.
- **AUTH-5** A grant is for one join, before `expiresAt`: its data token works once. A new join MUST ask for a
  new grant. Coming back after a drop uses the relay's ticket instead (LINK-5).
- **AUTH-6** A grant whose `data.kind` or `transport.kind` the SDK doesn't support fails with
  `unsupported_transport`, without trying to join: the server wants a newer SDK. So does a grant with no
  `data`, which comes from a server without a data relay.

## 2. Errors and retries

- **ERR-1** An API refusal surfaces the server's `error.code` unchanged, with the HTTP status, the server's
  `requestId` (from the body, else the `X-Request-Id` header) and, when sent, `Retry-After` in seconds. A body
  that isn't a DroidHub error gives `http_error` with the status. No answer gives `network_error`, status 0.
- **ERR-2** Codes the SDK doesn't list still pass through unchanged. The documented list MUST include every
  code the API sends (`docs/sdk/errors`).
- **ERR-3** `429 rate_limited`: retry after `Retry-After` seconds, at most twice; a `Retry-After` over 30 seconds
  is returned to the app at once rather than slept through.
- **ERR-4** Only requests that are safe to repeat are retried on a 5xx or no answer: `GET`, and
  `POST /rooms/:id/connect` on a device. Other writes (`POST /rooms`, `/keys`, `/data`) are never retried
  automatically. Backoff: `min(250 · 2ⁿ, 4000)` ms with jitter, at most two retries.
- **ERR-5** A refusal that needs a person, not time, is not retried on a short timer:
  - `401`, `403`, `404`, `400`: the key, the room or the options are wrong. A device waits at least 60 seconds.
  - `402 usage_limit_reached`, `402 spend_cap_reached`: a billing state. A device waits at least 15 minutes.
  - `409 room_full` and the `too_many_*` limits: a device waits `Retry-After`, else 30 seconds.
- **ERR-6** Every HTTP request times out after 60 seconds by default, answer included; each client can set its
  own limit, and 0 turns it off. A timeout is `network_error`, status 0, and is retried only as ERR-4 allows
  (reads, and a device's connect). The option follows the SDK's naming: `timeoutMs` (JavaScript), `timeout` in
  seconds (Python), `timeoutSeconds` (C++), `setHttpTimeout(ms)` (microcontrollers). A platform whose HTTP
  client can't do this exactly documents how it differs: the ESP32's counts from the last data received and
  waits 65.5 seconds at most, which is what 0 means there.

## 3. REST

- **REST-1** The API's routes are wrapped one-to-one, with the API's names; an SDK that wraps one route wraps its
  whole resource. (The microcontroller SDK wraps only connect and key lookup.)
- **REST-2** Lists that page take `before` (the previous page's `next`) and `limit`, and return `next`. An
  iterator stops when `next` is null, or equals the `before` it sent.

## 4. Capabilities

- **CAP-1** A connection's capabilities are what the relay's `ready` says, then what each `can` says.
- **CAP-2** A video or audio capability counts only while the media server's permission agrees too; one it
  hasn't granted yet MUST NOT be reported. `data.publish` is the relay's alone: it never waits for the media
  server.
- **CAP-3** Doing something without the capability fails locally with `insufficient_capability`, status 403,
  without sending anything. Publishing on a connection that joined without media fails with `media_fixed`,
  status 409.

## 5. Data

- **DATA-1** A message has a topic and a payload of bytes; text is sent as UTF-8. `reliable` defaults to true.
  `to` (identities) is optional; without it the message reaches everyone else in the room. Data MUST NOT travel
  over the media transport.
- **DATA-2** Topics starting with `dh.` are the platform's own. An app MUST NOT be able to send on one
  (`invalid_request`). A `dh.` message reaches only a handler for that exact topic: never `"*"`, never a
  failsafe.
- **DATA-3** A topic is 1–128 characters; a payload is at most 15 KiB (15,360 bytes) before any encoding.
  Larger fails locally with `payload_too_large` (413). An SDK MUST carry 15 KiB of any bytes or text: text whose
  JSON string is longer than its base64 goes as base64.
- **DATA-4** A message's sender is the relay's `from`: always an identity, or null for a message a server sent. An
  SDK MUST NOT take the sender from the message's contents.
- **DATA-5** Sending on a `dh.` topic fails first (DATA-2). Then it refuses, in order: `not_connected` when the
  connection has ended or its data link is down, `insufficient_capability`, `room_paused` (409) while the room
  is paused, then the topic and size checks. An SDK MUST NOT keep messages for when the link is back: an old
  command must not arrive late. A connection whose media alone is down still sends.
- **DATA-6** While its own link is behind, an SDK keeps only the newest `reliable: false` message per topic and
  recipients, and sends it when there's room. A reliable message goes out after the ones held before it. The
  microcontroller SDK, which writes straight to its socket, doesn't hold any.
- **DATA-7** A `refused` frame reaches the app as a `refused` event with the topic and an error (`rate_limited`, or
  what sending would have said).
- **DATA-8** Where handlers are attached after connect returns (JavaScript, Python, C++), messages and room events
  that arrive first are held until the app has had a chance to attach them, then delivered in the order they
  arrived. At most 1,000 messages are held.

## 6. RPC

- **RPC-1** Calls travel on `dh.rpc`, reliable, to the callee only. Request
  `{rpc:1, kind:"req", id, method, from, payload}`; answer `{rpc:1, kind:"res", id, ok:true, payload}` or
  `{rpc:1, kind:"res", id, ok:false, error:{code, message}}`. (For a board the relay does this, and speaks to it
  in `call`, `request` and `result` frames.)
- **RPC-2** A call times out after its `timeoutMs` (default 10,000) with `rpc_timeout`. An unhandled method is
  answered `rpc_unknown_method`. A handler's DroidHub error code passes through; any other failure is
  `rpc_error`, including a result that can't be encoded. A result over 15 KiB fails the call with
  `payload_too_large`, or `rpc_error` from a board.
- **RPC-3** Only the callee's answer resolves a call. An answer from anyone else is ignored.
- **RPC-4** A call refuses as sending does (DATA-5). A pending call fails with `not_connected` when the connection
  ends.

## 7. The pause

A paused room carries no data. It isn't an emergency stop, and an SDK MUST NOT call it one: it needs the network,
and stopping a machine in an emergency belongs on the machine.

- **PAUSE-1** The state is read from the relay's `ready` and `paused` frames. It is current from the moment of
  joining.
- **PAUSE-2** While paused, sending data and making RPC calls fail locally with `room_paused` (409). Video and
  audio carry on.
- **PAUSE-3** A change emits a `paused` event with `{at, reason}`, or null when resumed. At join, it depends on when
  the app can listen. Where handlers are attached after connect returns (JavaScript, Python, C++), there's no
  event for the state at join: it's readable from the connection at once (PAUSE-1). Where handlers are
  registered before joining (the microcontroller SDK), joining a paused room emits one.
- **PAUSE-4** A `paused` the SDK can't read (neither null nor an object) counts as paused.

## 8. Failsafe

The failsafe is what a device does when commands stop. Every SDK has one with the same behaviour.

- **FS-1** Options: `topics` (default every topic; `"*"` means every topic) and `timeoutMs` (default 500; 0
  turns the timer off). States: `idle`, `active`, `stopped`. Events: `stop(reason)` and `resume`.
- **FS-2** Input is a data message on a watched topic, counted only while the link is up and the room isn't
  paused. RPC and every `dh.` topic are never input (DATA-2).
- **FS-3** It starts `idle`. The first input makes it `active`. Silence for `timeoutMs` while active stops it
  with `timeout`. The sender of the latest input leaving stops it with `sender_left` (only while active, and
  only when the sender is known).
- **FS-4** The room being paused stops it with `paused`; the link going down stops it with `reconnecting`; the
  connection ending stops it with `disconnected`. These apply whatever its state, and a failsafe made in a
  paused room or before the link is up announces its stop once, asynchronously.
- **FS-5** Once stopped it resumes only on the next valid input, never on its own: not when the room is
  resumed, not when the link comes back.
- **FS-6** The timer's resolution SHOULD be 10 ms or better; a device that polls (the microcontroller SDK's
  `loop()`) documents that its resolution is the loop period.

## 9. The link

- **LINK-1** A connection's states are `connecting`, `connected`, `reconnecting`, `disconnected`, with events for
  each change. It is `connected` while both halves are, and `reconnecting` while either is down.
- **LINK-2** After LINK-5 gives up, an SDK MAY rejoin with a new grant. If it does, it MUST back off from 1 s
  doubling to 60 s with ±20 % jitter, reset after a successful join, and keep its failsafe stopped until input
  after the rejoin (FS-5). Today the microcontroller SDK rejoins; JavaScript, Python and C++ end with `network`.
- **LINK-3** An SDK MUST NOT rejoin after `superseded` (another connection took this identity), `removed`
  (the API removed it, or its key was revoked) or `room_closed` (the room was deleted): two devices with one
  identity would evict each other forever.
- **LINK-4** The reason a connection ended is one of: `superseded`, `removed`, `room_closed`, `server_shutdown`,
  `network`, `client` (the app ended it), never a transport's raw value. The relay's `revoked` is `removed`.
- **LINK-5** A dropped data link comes back by itself, with the last `ready`'s ticket and no new grant, for up to 60
  seconds: at once or within 250 ms, then doubling to 5 s with jitter. The errors `shutting_down`, `unavailable` and
  `too_slow` come back the same way.
- **LINK-6** An SDK that hears nothing from the relay for 8 seconds treats the link as dropped. A relay's
  `link: reconnecting` counts as dropped until `link: connected`, without closing the socket.
- **LINK-7** Ending a connection says `leave` before closing the socket, so the room hears it at once and the ticket
  stops working.

## 10. Versions

- **VER-1** Every SDK follows semantic versioning and keeps a changelog; see the support policy
  (`docs/sdk/support`).
- **VER-2** Every API request sends `DroidHub-SDK: <sdk>/<version>`, where `<sdk>` is `js`, `python`, `cpp` or
  `arduino` and the version is that SDK's own version constant: `DroidHub-SDK: js/0.8.0`. Browsers send it
  too (a browser can't set `User-Agent`; the API's CORS allows this header). The relay hello carries the same
  value in `sdk`.
- **VER-3** The relay protocol is versioned in its hello (`v`). A relay that doesn't speak a client's version
  answers `unsupported_version`, not a generic error, so a device in the field can say so.
  `unsupported_version` is a reserved code: SDKs pass it through unchanged (ERR-2). Version 1 is for boards,
  version 2 for every other SDK.
- **VER-5** `426 sdk_outdated` answers a connect from an SDK too old to send data. It is a refusal that needs a
  person (ERR-5).
- **VER-4** This specification is versioned. A change that alters a MUST is a new version; SDKs say which
  version they conform to in their changelogs. The relay protocol has its own version (VER-3).

## Changes

- **Version 2, draft 1** (2026-12-30): data over the relay's WebSocket instead of the media server (AUTH-4 to
  AUTH-6, CAP-1, CAP-2, DATA-1, DATA-3 to DATA-8, LINK-5 to LINK-7), no sending while reconnecting (DATA-5),
  the e-stop replaced by a pause (section 7, was ESTOP-1 to ESTOP-4), `room_closed` ends a connection for good
  (LINK-3), `estopped` no longer a reason (LINK-4), `sdk_outdated` (VER-5).
- **Version 1, draft 2** (2026-12-29): decided ERR-6 (60 s timeouts), DATA-5 (sending while reconnecting),
  ESTOP-3 (the event at join), ESTOP-4 (the room-state version, fail safe), LINK-2 (automatic rejoin),
  VER-2 (the `DroidHub-SDK` header) and VER-3 (`unsupported_version`).
