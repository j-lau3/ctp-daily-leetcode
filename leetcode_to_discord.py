#!/usr/bin/env python3
"""
A daily pattern to practice, posted into a Discord channel: an easy, a medium and a
hard LeetCode problem that share one category.

The problems come from problems.json: NeetCode 150's categories, picked by hand because LeetCode's own tags are
too loose to teach a pattern. Categories rotate daily; each time one comes round it
moves on to its next three problems. The date decides the pick, so nothing but the
last date posted has to be remembered, and the schedule can fire often and late.

Secret: LEETCODE_WEBHOOK_URL. Variable (optional): LEETCODE_PING_ROLE_ID.

    python3 leetcode_to_discord.py              # post today's three if not posted yet
    python3 leetcode_to_discord.py --dry-run    # print what would be sent
    python3 leetcode_to_discord.py --force      # post them even if they already went out
    python3 leetcode_to_discord.py --check      # check problems.json against LeetCode
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

SITE = "https://leetcode.com"
HERE = Path(__file__).resolve().parent
STATE = HERE / "last_posted.txt"
PATTERNS = json.loads((HERE / "problems.json").read_text(encoding="utf-8"))
AGENT = "Mozilla/5.0 (compatible; ctp-daily-leetcode)"
ZONE = ZoneInfo("America/New_York")  # when a new day starts
START = date(2026, 12, 29)  # the day the rotation starts from the top of problems.json
LEVELS = {"Easy": ("🟢", 0x00B8A3), "Medium": ("🟡", 0xFFC01E), "Hard": ("🔴", 0xFF375F)}
CHEERS = (
    "Try all three! Warm up on the easy, carry the idea into the medium, then take a swing at the hard.",
    "Go for all three! It's the same idea each time, just better disguised.",
    "Give all three a shot! Getting stuck on the hard one still teaches you the pattern.",
    "See if you can do all three! After each one, ask what it had in common with the last.",
    "All three today? Even 20 honest minutes on the hard one counts.",
)


def pick(day: date) -> tuple[dict, dict]:
    """The day's category, and its problem for each level."""
    n = (day - START).days
    pattern = PATTERNS[n % len(PATTERNS)]
    turn = n // len(PATTERNS)
    return pattern, {level: pattern[level][turn % len(pattern[level])] for level in LEVELS}


def escape(text: str) -> str:
    return re.sub(r"([\\*_~`|])", r"\\\1", text)


def to_message(day: date) -> dict:
    """The webhook payload: the pattern on top, then one linked card per level."""
    pattern, problems = pick(day)
    role = os.environ.get("LEETCODE_PING_ROLE_ID", "").strip()
    role = role if role.isdigit() else None
    lines = [f"## Pattern of the Day: {pattern['name']}"]
    if role:
        lines.append(f"<@&{role}>")
    lines += [f"**Spot it when** {pattern['spot_it']}", "", CHEERS[(day - START).days % len(CHEERS)]]
    return {
        "content": "\n".join(lines),
        "embeds": [{
            "title": f"{LEVELS[level][0]} {level}: {p['id']}. {escape(p['title'])}",
            "url": f"{SITE}/problems/{p['slug']}/",
            "color": LEVELS[level][1],
        } for level, p in problems.items()],
        "allowed_mentions": {"parse": [], "roles": [role]} if role else {"parse": []},
    }


def send(webhook: str, payload: dict) -> None:
    for _ in range(5):
        req = urllib.request.Request(webhook + ("&" if "?" in webhook else "?") + "wait=true",
                                     data=json.dumps(payload).encode(),
                                     headers={"Content-Type": "application/json", "User-Agent": AGENT})
        try:
            with urllib.request.urlopen(req, timeout=30):
                return
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise RuntimeError(f"Discord {e.code}: {e.read()[:300]!r}") from None
            time.sleep(float(json.loads(e.read() or b"{}").get("retry_after", 2)) + 0.5)
    raise RuntimeError("Discord kept rate limiting")


def fetch_question(slug: str) -> dict | None:
    query = "query($s: String!) { question(titleSlug: $s) { questionFrontendId title difficulty isPaidOnly topicTags { slug } } }"
    req = urllib.request.Request(SITE + "/graphql", data=json.dumps({"query": query, "variables": {"s": slug}}).encode(),
                                 headers={"Content-Type": "application/json", "User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)["data"]["question"]


def problem_errors(pattern: dict, level: str, p: dict, q: dict | None) -> list[str]:
    """What's wrong with one entry of problems.json, given LeetCode's answer for its slug."""
    if q is None:
        return ["not on LeetCode"]
    errors = []
    if (q["questionFrontendId"], q["title"]) != (str(p["id"]), p["title"]):
        errors.append(f"is {q['questionFrontendId']}. {q['title']}")
    if q["difficulty"] != level:
        errors.append(f"is {q['difficulty']}, listed as {level}")
    if q["isPaidOnly"]:
        errors.append("is premium only")
    if not {t["slug"] for t in q["topicTags"]} & set(pattern["tags"]):
        errors.append(f"has none of the tags {pattern['tags']}")
    return errors


def check() -> int:
    entries = [(pattern, level, p) for pattern in PATTERNS for level in LEVELS for p in pattern[level]]
    with ThreadPoolExecutor(6) as pool:
        answers = pool.map(lambda e: fetch_question(e[2]["slug"]), entries)
        bad = [f"{pattern['name']}: {p['slug']} {error}" for (pattern, level, p), q in zip(entries, answers)
               for error in problem_errors(pattern, level, p, q)]
    print("\n".join(bad) or f"all {len(entries)} problems are fine")
    return 1 if bad else 0


def main(argv: list[str] | None = None, today: date | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="print instead of posting")
    ap.add_argument("--force", action="store_true", help="post even if today's already went out")
    ap.add_argument("--check", action="store_true", help="check problems.json against LeetCode, post nothing")
    args = ap.parse_args(argv)
    if args.check:
        return check()
    today = today or datetime.now(ZONE).date()
    if args.dry_run:
        print(json.dumps(to_message(today), indent=2, ensure_ascii=False))
        return 0
    webhook = os.environ.get("LEETCODE_WEBHOOK_URL")
    if not webhook:
        print("LEETCODE_WEBHOOK_URL is not set (use --dry-run to preview)", file=sys.stderr)
        return 1
    last = STATE.read_text().strip() if STATE.exists() else ""
    if today.isoformat() <= last and not args.force:
        print(f"{today} already posted")
        return 0
    send(webhook, to_message(today))
    STATE.write_text(f"{today}\n")
    print(f"posted {today}: {pick(today)[0]['name']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
