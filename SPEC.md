# DroidHub SDK specification

Version 1 (draft 2, 2026-12-29: the open questions of draft 1 are decided). What every DroidHub SDK must
do, in every language and on every board, so a dozen SDKs behave like one product. The conformance suite in
this repository checks these rules; a rule's id (`AUTH-1`) is what its cases cite.

**MUST** and **MUST NOT** are requirements: an SDK that breaks one fails conformance. **SHOULD** is
expected unless the platform can't (a microcontroller has no media). Where a rule allows two behaviours, it
says which SDK does which.

The server is the source of truth: where an SDK and the API disagree, the API is right and the SDK changes.
Today's SDKs: JavaScript (`@droidhub/sdk`, `@droidhub/sdk-node`), Python (`droidhub`), C++ (`DroidHub` for
CMake), microcontrollers (`DroidHub`, through the data relay).

## 1. Keys and auth

- **AUTH-1** A key is trimmed of surrounding whitespace. It MUST start with `dh_api_` (an API key) or `dh_sk_`
  (a stream key); anything else fails locally with `invalid_key`, status 0, before any request.
- **AUTH-2** Every API request carries `Authorization: Bearer <key>` and nothing else as credentials. Requests
  with a body send `Content-Type: application/json`; requests without one send no `Content-Type`.
- **AUTH-3** An SDK MUST NOT let an API key into an app or a device by default: a browser build refuses one
  with `api_key_in_browser` unless the app explicitly opts in.
- **AUTH-4** Joining a room is `POST /api/v2/rooms/:id/connect`, answered with a grant
  `{transport:{kind,url,token}, room:{id}, identity, can, video, expiresAt, media}`. With an API key the
  request names an `identity`, or the answer is `invalid_request` (400); with a stream key the identity is the
  key's. A device SDK MUST refuse a missing identity locally, before any request: its retries would only repeat
  the refusal. Other SDKs MAY.
- **AUTH-5** A grant is for one join, before `expiresAt`. A new join (a reconnect included) MUST ask for a new
  grant. An SDK MUST NOT reuse a grant.
- **AUTH-6** A grant whose `transport.kind` the SDK doesn't support fails with `unsupported_transport`, without
  trying to join: the server wants a newer SDK.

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

- **CAP-1** A connection's capabilities start as the grant's `can` and follow its own metadata afterwards.
- **CAP-2** A capability is announced to the app only once both the metadata and the media server's
  permission agree; a capability the server hasn't granted yet MUST NOT be reported.
- **CAP-3** Doing something without the capability fails locally with `insufficient_capability`, status 403,
  without sending anything.

## 5. Data

- **DATA-1** A message has a topic and a payload of bytes; text is sent as UTF-8. `reliable` defaults to true.
  `to` (identities) is optional; without it the message reaches everyone else in the room.
- **DATA-2** Topics starting with `dh.` are the platform's own. An app MUST NOT be able to send on one
  (`invalid_request`). A `dh.` message reaches only a handler for that exact topic: never `"*"`, never a
  failsafe.
- **DATA-3** A topic is 1–128 characters; a payload is at most 15 KiB (15,360 bytes) before any encoding.
  Larger fails locally with `payload_too_large`. An SDK that encodes for its transport (the relay's base64)
  MUST still carry 15 KiB.
- **DATA-4** A message's sender is the media server's identity for it, or null when unknown (a server-sent
  message, a newcomer's first moments). An SDK MUST NOT take the sender from the message's contents.
- **DATA-5** Sending refuses, in order: `not_connected` when the connection has ended, `insufficient_capability`,
  `estopped` (409) while the room is e-stopped, then the topic and size checks. While reconnecting, an SDK
  whose transport queues messages sends (WebRTC: JavaScript, Python, C++), and one whose transport can't
  refuses with `not_connected` (the microcontroller SDK, through the relay). Both conform.

## 6. RPC

- **RPC-1** Calls travel on `dh.rpc`, reliable, to the callee only. Request
  `{rpc:1, kind:"req", id, method, from, payload}`; answer `{rpc:1, kind:"res", id, ok:true, payload}` or
  `{rpc:1, kind:"res", id, ok:false, error:{code, message}}`. (The relay carries the same as `call`, `request`
  and `result` frames.)
- **RPC-2** A call times out after its `timeoutMs` (default 10,000) with `rpc_timeout`. An unhandled method is
  answered `rpc_unknown_method`. A handler's DroidHub error code passes through; any other failure is
  `rpc_error`, including a result that can't be encoded.
- **RPC-3** Only the callee's answer resolves a call. An answer from anyone else, or whose sender is unknown,
  is ignored.
- **RPC-4** A call made while the room is e-stopped fails locally with `estopped`. A pending call fails with
  `not_connected` when the link ends.

## 7. E-stop

- **ESTOP-1** The e-stop state is read from the room's metadata (`droidhub.estop`), or the relay's `ready` and
  `estop` frames. It is current from the moment of joining.
- **ESTOP-2** While e-stopped, sending data and making RPC calls fail locally with `estopped` (409).
- **ESTOP-3** A change emits an event with `{at, reason}`, or null when cleared. At join, it depends on when the
  app can listen. Where handlers are attached after connect returns (JavaScript, Python, C++), there's no event
  for the state at join: it's readable from the connection at once (ESTOP-1). Where handlers are registered
  before joining (the microcontroller SDK), joining a room that's already e-stopped emits one.
- **ESTOP-4** Room metadata is `{"droidhub":{"v":1,"estop":…,…}}`. An SDK MUST check `droidhub.v`. A version
  it doesn't know (anything but the integer 1) means the e-stop state can't be read: the SDK treats the room
  as e-stopped (fail safe), not as clear, with a reason saying the SDK needs updating. A missing `v` (an
  older server) reads as usual. The relay applies this rule for the devices it carries; a device treats an
  `estop` it can't read (neither null nor an object) the same way.

## 8. Failsafe

The failsafe is what a device does when commands stop. Every SDK has one with the same behaviour.

- **FS-1** Options: `topics` (default every topic; `"*"` means every topic) and `timeoutMs` (default 500; 0
  turns the timer off). States: `idle`, `active`, `stopped`. Events: `stop(reason)` and `resume`.
- **FS-2** Input is a data message on a watched topic, counted only while the link is up and the room isn't
  e-stopped. RPC and every `dh.` topic are never input (DATA-2).
- **FS-3** It starts `idle`. The first input makes it `active`. Silence for `timeoutMs` while active stops it
  with `timeout`. The sender of the latest input leaving stops it with `sender_left` (only while active, and
  only when the sender is known).
- **FS-4** The e-stop latching stops it with `estop`; the link going down stops it with `reconnecting`; the
  connection ending stops it with `disconnected`. These apply whatever its state, and a failsafe made in an
  e-stopped room or before the link is up announces its stop once, asynchronously.
- **FS-5** Once stopped it resumes only on the next valid input, never on its own: not when the e-stop clears,
  not when the link comes back.
- **FS-6** The timer's resolution SHOULD be 10 ms or better; a device that polls (the microcontroller SDK's
  `loop()`) documents that its resolution is the loop period.

## 9. The link

- **LINK-1** A connection's states are `connecting`, `connected`, `reconnecting`, `disconnected`, with events for
  each change.
- **LINK-2** An SDK MAY rejoin automatically after the link ends. If it does, it MUST ask for a fresh grant each
  time (AUTH-5), back off from 1 s doubling to 60 s with ±20 % jitter, reset after a successful join, and keep
  its failsafe stopped until input after the rejoin (FS-5). Today the microcontroller SDK rejoins; JavaScript,
  Python and C++ resume only within the media server's own reconnect, and end for good after it.
- **LINK-3** An SDK MUST NOT rejoin after `superseded` (another connection took this identity) or `removed`
  (the room or an admin removed it): two devices with one identity would evict each other forever.
- **LINK-4** The reason a connection ended is one of: `superseded`, `removed`, `room_closed`, `estopped`,
  `server_shutdown`, `network`, `client` (the app ended it), never a transport's raw value.

## 10. Versions

- **VER-1** Every SDK follows semantic versioning and keeps a changelog; see the support policy
  (`docs/sdk/support`).
- **VER-2** Every API request sends `DroidHub-SDK: <sdk>/<version>`, where `<sdk>` is `js`, `python`, `cpp` or
  `arduino` and the version is that SDK's own version constant: `DroidHub-SDK: js/0.8.0`. Browsers send it
  too (a browser can't set `User-Agent`; the API's CORS allows this header). The relay hello carries the same
  value in `sdk`.
- **VER-3** The relay protocol is versioned in its hello (`v`). A relay that doesn't speak a client's version
  answers `unsupported_version`, not a generic error, so a device in the field can say so.
  `unsupported_version` is a reserved code: SDKs pass it through unchanged (ERR-2).
- **VER-4** This specification is versioned. A change that alters a MUST is a new version; SDKs say which
  version they conform to in their changelogs. The room's state in its metadata has its own version
  (`droidhub.v`, ESTOP-4), and so does the relay protocol (VER-3).

## Changes

- **Version 1, draft 2** (2026-12-29): decided ERR-6 (60 s timeouts), DATA-5 (sending while reconnecting),
  ESTOP-3 (the event at join), ESTOP-4 (the room-state version, fail safe), LINK-2 (automatic rejoin),
  VER-2 (the `DroidHub-SDK` header) and VER-3 (`unsupported_version`).
