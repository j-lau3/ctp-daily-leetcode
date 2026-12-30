import os
import sys
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import leetcode_to_discord as lc

DAY = lc.START


class Pick(unittest.TestCase):
    def test_categories_rotate_daily(self):
        names = [lc.pick(DAY + timedelta(days=n))[0]["name"] for n in range(len(lc.PATTERNS))]
        self.assertEqual(names, [p["name"] for p in lc.PATTERNS])

    def test_next_turn_brings_new_problems(self):
        for n in range(len(lc.PATTERNS)):
            first, second = (lc.pick(DAY + timedelta(days=n + turn * len(lc.PATTERNS))) for turn in (0, 1))
            self.assertEqual(first[0], second[0])
            for level in lc.LEVELS:
                self.assertNotEqual(first[1][level], second[1][level])

    def test_no_problem_is_listed_twice(self):
        slugs = [p["slug"] for pattern in lc.PATTERNS for level in lc.LEVELS for p in pattern[level]]
        self.assertEqual(len(slugs), len(set(slugs)))


class Message(unittest.TestCase):
    def test_format(self):
        with mock.patch.dict(os.environ, {"LEETCODE_PING_ROLE_ID": ""}):
            m = lc.to_message(DAY)
        self.assertTrue(m["content"].startswith("## Pattern of the Day: Two Pointers\n**Spot it when** "))
        self.assertIn("all three", m["content"].lower())
        self.assertEqual(m["allowed_mentions"], {"parse": []})
        self.assertEqual([e["title"] for e in m["embeds"]],
                         ["🟢 Easy: 125. Valid Palindrome", "🟡 Medium: 167. Two Sum II - Input Array Is Sorted",
                          "🔴 Hard: 42. Trapping Rain Water"])
        self.assertEqual(m["embeds"][0]["url"], "https://leetcode.com/problems/valid-palindrome/")

    def test_every_message_fits_and_encourages_all_three(self):
        for n in range(len(lc.PATTERNS) * len(lc.CHEERS)):
            content = lc.to_message(DAY + timedelta(days=n))["content"]
            self.assertLessEqual(len(content), 2000)
            self.assertIn("all three", content.lower())

    def test_pings_only_the_role(self):
        with mock.patch.dict(os.environ, {"LEETCODE_PING_ROLE_ID": "123"}):
            m = lc.to_message(DAY)
        self.assertIn("\n<@&123>\n", m["content"])
        self.assertEqual(m["allowed_mentions"], {"parse": [], "roles": ["123"]})


class Check(unittest.TestCase):
    PATTERN = {"name": "Stack", "tags": ["stack"]}
    PROBLEM = {"id": 20, "title": "Valid Parentheses", "slug": "valid-parentheses"}

    def errors(self, **changes):
        q = {"questionFrontendId": "20", "title": "Valid Parentheses", "difficulty": "Easy", "isPaidOnly": False,
             "topicTags": [{"slug": "string"}, {"slug": "stack"}], **changes}
        return lc.problem_errors(self.PATTERN, "Easy", self.PROBLEM, q)

    def test_reports_each_problem(self):
        self.assertEqual(self.errors(), [])
        for change in ({"title": "Other"}, {"difficulty": "Hard"}, {"isPaidOnly": True}, {"topicTags": []}):
            self.assertEqual(len(self.errors(**change)), 1, change)
        self.assertEqual(lc.problem_errors(self.PATTERN, "Easy", self.PROBLEM, None), ["not on LeetCode"])


class Run(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.state = Path(tmp.name) / "last_posted.txt"
        self.send = mock.Mock()
        for p in (mock.patch.object(lc, "STATE", self.state), mock.patch.object(lc, "send", self.send),
                  mock.patch.dict(os.environ, {"LEETCODE_WEBHOOK_URL": "https://example.test/hook"})):
            p.start()
            self.addCleanup(p.stop)

    def test_once_a_day(self):
        for n in (0, 0, 1, 1, 3):
            self.assertEqual(lc.main([], DAY + timedelta(days=n)), 0)
        self.assertEqual(self.send.call_count, 3)

    def test_force_reposts(self):
        lc.main([], DAY)
        lc.main(["--force"], DAY)
        self.assertEqual(self.send.call_count, 2)

    def test_failed_send_is_retried(self):
        self.send.side_effect = RuntimeError("Discord 500")
        with self.assertRaises(RuntimeError):
            lc.main([], DAY)
        self.assertFalse(self.state.exists())

    def test_dry_run_sends_nothing(self):
        lc.main(["--dry-run"], DAY)
        self.send.assert_not_called()
        self.assertFalse(self.state.exists())


if __name__ == "__main__":
    unittest.main()
