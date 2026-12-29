# DroidHub SDK conformance

[`SPEC.md`](SPEC.md) is what every DroidHub SDK must do. This repository's suite runs the same cases against
each SDK, through a small adapter per SDK, and prints one table.

```
Case  Rules          js    python  cpp   arduino
C01   AUTH-1         pass  pass    pass  pass     A key that isn't a DroidHub key fails locally with invalid_key
C04   ERR-1,ERR-5    pass  pass    pass  pass     401 passes its code, status and requestId through
C12   REST-2         pass  pass    –     –        Iterating sends each page's next as before, and stops at null
C15   VER-2          todo  todo    todo  –        Requests name the SDK and its version in a DroidHub-SDK header
…
```

`pass` and `FAIL` are against agreed rules. `todo` is a case for a proposed rule no SDK follows yet; it
doesn't fail the run. `–` means the case doesn't apply to that SDK (a microcontroller has no REST client).

## Run it

Node 20 or later. Point it at the SDKs you have; any you leave out are skipped.

```sh
# JavaScript: a built checkout of droidhub-oss/sdk-js (npm install && npm run build)
export SDK_JS_DIR=~/src/sdk-js
# Python: an interpreter with droidhub installed (pip install -e ~/src/sdk-python)
export SDK_PYTHON=~/src/sdk-python/.venv/bin/python
# C++: the adapter, built against a checkout of droidhub-oss/sdk-cpp
cmake -S adapters/cpp -B /tmp/cpp-adapter -DSDK_CPP_DIR=~/src/sdk-cpp && cmake --build /tmp/cpp-adapter
export SDK_CPP_ADAPTER=/tmp/cpp-adapter/droidhub_cpp_adapter
# Microcontrollers: the core of droidhub-oss/sdk-arduino as a process
export CLIENT_HOST=/tmp/client_host
(cd ~/src/sdk-arduino && pio pkg install -e native && clang++ -std=c++17 -Isrc \
  -I.pio/libdeps/native/ArduinoJson/src test/host/client_host.cpp src/droidhub/*.cpp -o "$CLIENT_HOST")

npm test                       # the table; exit 1 if any agreed rule fails
node harness/run.mjs --json report.json
```

## How it works

- `harness/mock.mjs` stands in for the DroidHub API. Each request takes the next scripted answer, and every
  request is recorded (method, path, query, headers, body, time).
- `adapters/` holds one adapter per SDK. A REST adapter (`js.mjs`, `py.py`, `cpp/`) runs one action, such as
  `rooms.list` or `grant`, against the mock and prints the outcome as one JSON line:
  `{ok, value}` or `{ok: false, code, status, retryAfter, requestId}`. The microcontroller adapter
  (`arduino.mjs`) drives the core with a simulated clock, so a 15-minute wait takes milliseconds.
- `harness/cases.mjs` holds the cases. Each names the rules it checks, the scripted answers, the action, and a
  check over the outcome and the recorded requests.

## Adding an SDK

Write an adapter that takes the action JSON as its first argument and prints the outcome line. The ops are
`construct`, `rooms.list`, `rooms.create`, `grant`, `connect` and `events.iterate`; for an op the SDK
doesn't have, print `{"ok": false, "code": "unsupported_op"}` and the case shows `–`. Add it to the list at
the top of `harness/run.mjs`. A new SDK isn't released until its column has no `FAIL`.

## What's covered

Phase 1 covers keys and auth, errors and retries, REST paging and versions (SPEC sections 1–3 and 10). Data,
RPC, e-stop, failsafe and the link (sections 4–9) need a scripted room as well as a scripted API; that's
phase 2. Until then, each SDK's own tests check those rules.
