"""切口 12：双通道争用。正式口径：幂等编号不含通道名，跨物理线唯一，落选线拒写。"""

from __future__ import annotations

from drumcan.canfd.cuts.witness import report

TITLE = "双通道争用"


def _key(snapshot: dict, with_channel: bool) -> str:
    channel = snapshot.get("channel") or ""
    arb = snapshot.get("arb_id")
    extended = 1 if snapshot.get("extended") else 0
    sequence = snapshot.get("sequence")
    payload = snapshot.get("payload_hex") or ""
    dlc = snapshot.get("dlc")
    body = f"{arb}|{extended}|{sequence}|{payload}|{dlc}"
    if with_channel:
        return f"{channel}|{body}"
    return body


def inspect(snapshot: dict) -> dict:
    full = _key(snapshot, True)
    blind = _key(snapshot, False)
    return report(
        12,
        TITLE,
        "guard.idempotency",
        {
            "full_key": full,
            "blind_key": blind,
            "diverges": full != blind,
            "official_key": "blind",
            "loser": "rejected",
        },
    )
