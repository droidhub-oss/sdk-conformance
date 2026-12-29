"""Conformance adapter for the droidhub Python SDK: runs one action, prints its outcome as one JSON line.

    <python with droidhub installed> adapters/py.py '<action json>'

Action and outcome: the same as adapters/js.mjs.
"""

import asyncio
import json
import sys
from typing import Any, Dict

from droidhub import DroidHub, DroidHubError


async def run(action: Dict[str, Any]) -> Any:
    timeout = {"timeout": action["timeoutMs"] / 1000} if "timeoutMs" in action else {}
    dh = DroidHub(key=action["key"], base_url=action["baseUrl"], **timeout)
    op = action["op"]
    identity = {"identity": action["identity"]} if action.get("identity") else {}
    if op == "construct":
        return None
    if op == "rooms.list":
        return await dh.room.list()
    if op == "rooms.create":
        return await dh.room.create(name=action.get("name", "conformance"))
    if op == "grant":
        return await dh.room(action["room"]).grant(**identity)
    if op == "connect":
        conn = await dh.room(action["room"]).connect(**identity)
        return conn.identity
    if op == "events.iterate":
        return [e["id"] async for e in dh.events.iterate(page_size=1)]
    raise ValueError(f"unknown op {op}")


def main() -> None:
    action = json.loads(sys.argv[1])
    try:
        value = asyncio.run(run(action))
        print(json.dumps({"ok": True, "value": value}, default=str))
    except DroidHubError as err:
        print(
            json.dumps(
                {
                    "ok": False,
                    "code": err.code,
                    "status": err.status,
                    "retryAfter": err.retry_after,
                    "requestId": err.request_id,
                }
            )
        )
    except Exception as err:  # noqa: BLE001 - report, don't crash the harness
        print(json.dumps({"ok": False, "code": "adapter_crash", "message": str(err)}))


if __name__ == "__main__":
    main()
