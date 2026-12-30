// The Monday lesson for each category: the idea, a worked example with a Python template,
// what to notice afterwards, and where to read more. The examples aren't problems from
// problems.json. Lines like `# call -> result` in the code are checked by a test.
const handbook = (page) => `https://www.techinterviewhandbook.org/algorithms/${page}/`;

export const LESSONS = {
  "Array / String": {
    idea: "Most array and string problems start with a slow answer that compares everything with everything. The fix is usually one walk from left to right, keeping a few variables that sum up what you've seen so far. Ask yourself: standing at this item, what would I need to know about the ones before it?",
    example: "Find the second largest number. Sorting works, but one walk with two variables is enough.",
    code: `def second_largest(nums):
    best = second = float("-inf")
    for n in nums:
        if n > best:
            best, second = n, best
        elif best > n > second:
            second = n
    return second

# second_largest([4, 9, 2, 9, 7]) -> 7`,
    takeaway: "You replaced repeated scanning with a few remembered values. Before writing a second loop, ask what the first one could have remembered.",
    link: handbook("array"),
  },
  "Hash Map / Set": {
    idea: "A set answers \"have I seen this?\" right away, however much you've stored. A hash map does the same and also remembers something about each item, like its count or its position. You spend some memory, and an inner loop disappears.",
    example: "Find the first letter that appears only once. Count everything first, then look for a count of 1.",
    code: `from collections import Counter

def first_unique(text):
    counts = Counter(text)
    for letter in text:
        if counts[letter] == 1:
            return letter
    return None

# first_unique("level up") -> "v"
# first_unique("aabb") -> None`,
    takeaway: "Each problem came down to choosing the key: what to look things up by. Once the key is right, the rest is short.",
    link: handbook("hash-table"),
  },
  "Two Pointers": {
    idea: "Keep two positions in the data and move them by a rule, so that each step rules out many pairs at once. The usual setup is one pointer at each end of a sorted array, moving toward each other. Another is a slow and a fast pointer moving the same way.",
    example: "Count the pairs that add up to less than a target. If the smallest and largest fit, the smallest fits with everything in between too.",
    code: `def count_pairs(nums, target):
    nums = sorted(nums)
    left, right = 0, len(nums) - 1
    count = 0
    while left < right:
        if nums[left] + nums[right] < target:
            count += right - left
            left += 1
        else:
            right -= 1
    return count

# count_pairs([1, 5, 2, 3], 6) -> 3`,
    takeaway: "Every move was safe because it only skipped pairs that couldn't matter. If you can say why a move is safe, you have the solution.",
    link: "https://usaco.guide/silver/two-pointers",
  },
  "Sliding Window": {
    idea: "A window is a stretch of neighboring items. Instead of recomputing each stretch, slide it: add the item that enters on the right, remove the one that leaves on the left. When the size isn't fixed, grow the window until it breaks the rule, then shrink it until it's fine again.",
    example: "Find the longest stretch of positive numbers whose sum stays within a limit.",
    code: `def longest_within(nums, limit):
    left = total = best = 0
    for right, n in enumerate(nums):
        total += n                 # grow
        while total > limit:       # shrink until it's valid
            total -= nums[left]
            left += 1
        best = max(best, right - left + 1)
    return best

# longest_within([3, 1, 2, 1, 5], 5) -> 3`,
    takeaway: "It was the same loop each time: grow, fix, record. Only the rule for a valid window changed.",
    link: "https://usaco.guide/gold/sliding-window",
  },
  "Stack": {
    idea: "A stack gives you back the most recent thing you put in. That fits whenever the latest unfinished item has to be finished first: closing brackets, undoing, nested parts. It also works as a waiting list: items wait on the stack until something arrives that settles them.",
    example: "For each number, find the next one to its right that is bigger. Numbers wait on the stack until a bigger one shows up.",
    code: `def next_greater(nums):
    answer = [None] * len(nums)
    waiting = []                   # indexes without an answer yet
    for i, n in enumerate(nums):
        while waiting and nums[waiting[-1]] < n:
            answer[waiting.pop()] = n
        waiting.append(i)
    return answer

# next_greater([2, 1, 4, 3]) -> [4, 4, None, None]`,
    takeaway: "Ask two questions: what goes on the stack, and what makes it come off? Answer those and the code mostly writes itself.",
    link: handbook("stack"),
  },
  "Binary Search": {
    idea: "Look at the middle, rule out half, repeat. A million items take about 20 steps. It isn't only for sorted lists: it works on any question whose answers go no, no, no, yes, yes, yes. You're looking for the first yes.",
    example: "Find the smallest divisor that brings the sum of rounded-up divisions down to 6. Bigger divisors only make the sum smaller, so the answers go from no to yes once.",
    code: `def first_true(low, high, works):
    while low < high:
        mid = (low + high) // 2
        if works(mid):
            high = mid             # mid could be the answer
        else:
            low = mid + 1          # mid can't be
    return low

def small_enough(d):
    return sum((n + d - 1) // d for n in [1, 2, 5, 9]) <= 6

# first_true(1, 9, small_enough) -> 5`,
    takeaway: "The hard part was finding the yes/no question, not the loop. When a problem asks for the smallest or largest value that works, try guessing it.",
    link: "https://usaco.guide/silver/binary-search",
  },
  "Linked List": {
    idea: "Each node only knows the next one, so you can't jump to an index, but you can insert and remove by changing a pointer. Three habits solve most problems: save the next node before changing a pointer, put a dummy node in front so the head isn't special, and use a slow and a fast pointer to find places in the list.",
    example: "Remove every node with a given value. The dummy node means removing the head needs no extra code.",
    code: `class Node:
    def __init__(self, val, next=None):
        self.val, self.next = val, next

def remove(head, val):
    dummy = Node(0, head)
    node = dummy
    while node.next:
        if node.next.val == val:
            node.next = node.next.next
        else:
            node = node.next
    return dummy.next

# remove(Node(1, Node(1, Node(2))), 1).val -> 2`,
    takeaway: "Draw the arrows before you write the code. Nearly every bug here is a pointer changed before its old value was saved.",
    link: handbook("linked-list"),
  },
  "Trees": {
    idea: "A tree is a node with smaller trees below it, so most solutions are recursive. Decide what a function should return for one node, trust it to be right for the children, and combine the results. When the question is about levels, use a queue and go row by row instead.",
    example: "Add up every value in a tree. An empty tree adds 0. Any other is its own value plus both sides.",
    code: `class Node:
    def __init__(self, val, left=None, right=None):
        self.val, self.left, self.right = val, left, right

def total(node):
    if node is None:
        return 0
    return node.val + total(node.left) + total(node.right)

# total(Node(1, Node(2), Node(3, Node(4)))) -> 10`,
    takeaway: "Each time, the work was deciding what a node returns to its parent. Sometimes that isn't the final answer, just what the parent needs.",
    link: handbook("tree"),
  },
  "Tries": {
    idea: "A trie (say \"try\") stores words letter by letter, and words that start the same share the same path. Following a prefix takes as many steps as it has letters, however many words there are. In Python, a dictionary inside a dictionary is enough.",
    example: "Store some words, then check whether any of them starts with a prefix.",
    code: `END = "end"

def build(words):
    root = {}
    for word in words:
        node = root
        for letter in word:
            node = node.setdefault(letter, {})
        node[END] = True           # a word stops here
    return root

def any_starts_with(root, prefix):
    for letter in prefix:
        if letter not in root:
            return False
        root = root[letter]
    return True

# any_starts_with(build(["car", "cat"]), "ca") -> True
# any_starts_with(build(["car", "cat"]), "cu") -> False`,
    takeaway: "A trie pays off when you'd otherwise check the same prefixes again and again. If you only need whole words, a set is simpler.",
    link: handbook("trie"),
  },
  "Heap / Priority Queue": {
    idea: "A heap always hands you the smallest item quickly, and stays fast while you add and remove. Use one when you need the next smallest or largest over and over while the data changes. Python's heapq is a min-heap; for the largest first, store negative numbers.",
    example: "Join ropes into one, where each join costs the combined length. Always joining the two shortest is cheapest.",
    code: `import heapq

def join_cost(ropes):
    heap = list(ropes)
    heapq.heapify(heap)
    cost = 0
    while len(heap) > 1:
        joined = heapq.heappop(heap) + heapq.heappop(heap)
        cost += joined
        heapq.heappush(heap, joined)
    return cost

# join_cost([4, 3, 2, 6]) -> 29`,
    takeaway: "The word to listen for is \"repeatedly\". If you need the smallest only once, use min(); if the data never changes, sort it.",
    link: handbook("heap"),
  },
  "Backtracking": {
    idea: "Build an answer one choice at a time. Make a choice, explore everything that follows from it, then undo it and try the next. It's a careful way to try everything, and it gets fast when you stop early on choices that can't work.",
    example: "List every string of 0s and 1s of length n that never has two 1s in a row.",
    code: `def codes(n):
    found, path = [], []

    def explore():
        if len(path) == n:
            found.append("".join(path))
            return
        for bit in "01":
            if bit == "1" and path and path[-1] == "1":
                continue           # can't work, so skip it
            path.append(bit)       # choose
            explore()              # explore
            path.pop()             # undo

    explore()
    return found

# codes(3) -> ["000", "001", "010", "100", "101"]`,
    takeaway: "Choose, explore, undo. What changes is which choices you have, when you're done and what you can skip.",
    link: handbook("recursion"),
  },
  "Graphs": {
    idea: "A graph is things and the connections between them. A grid is one too: each cell connects to its neighbors. Breadth-first search spreads out one step at a time, so it finds the fewest steps. Depth-first search follows one path to its end, which suits \"what's connected to this?\" Either way, remember where you've been.",
    example: "Find the fewest steps between two points.",
    code: `from collections import deque

def steps(graph, start, goal):
    queue = deque([(start, 0)])
    seen = {start}
    while queue:
        node, distance = queue.popleft()
        if node == goal:
            return distance
        for neighbor in graph[node]:
            if neighbor not in seen:
                seen.add(neighbor)
                queue.append((neighbor, distance + 1))
    return -1

# steps({"a": "bc", "b": "d", "c": "d", "d": "e", "e": ""}, "a", "e") -> 3`,
    takeaway: "Once you'd named the nodes and the connections, the search itself was nearly the same every time.",
    link: handbook("graph"),
  },
  "Dynamic Programming": {
    idea: "Solve small versions of the problem first, save the answers, and build bigger ones from them. Start with the rule: how does this answer follow from smaller ones? Write that as a plain recursive function, then save results so nothing is worked out twice.",
    example: "Count the ways to cover a strip 2 squares high with 2 x 1 dominoes. The strip ends in one upright domino or in two flat ones, so its answer follows from two shorter strips.",
    code: `from functools import cache

@cache                             # saves every answer
def ways(length):
    if length <= 1:
        return 1
    return ways(length - 1) + ways(length - 2)

# ways(5) -> 8`,
    takeaway: "Say the rule in words before you code it: \"the best for this is the best of...\" If you can finish that sentence, you've solved it.",
    link: handbook("dynamic-programming"),
  },
  "Greedy": {
    idea: "Take the best-looking option at each step and never go back. It's short and fast, but only right for some problems, so the real work is convincing yourself. Try to break your rule with a small example before you trust it.",
    example: "Make an amount with the fewest US coins by always taking the largest that fits. It works for these coins. With coins 1, 3 and 4 it fails: 6 becomes 4 + 1 + 1 instead of 3 + 3.",
    code: `def fewest_coins(amount):
    count = 0
    for coin in (25, 10, 5, 1):
        count += amount // coin
        amount %= coin
    return count

# fewest_coins(67) -> 6`,
    takeaway: "Each solution needed a reason why grabbing now can't hurt later. No reason and an easy counterexample? It's probably dynamic programming.",
    link: "https://usaco.guide/bronze/intro-greedy",
  },
  "Intervals": {
    idea: "An interval is a start and an end, like a meeting. Unsorted, any two might clash. Sort them by start and each one only has to be compared with what came just before. Two intervals overlap when each starts before the other ends.",
    example: "Can one person attend every meeting?",
    code: `def can_attend_all(meetings):
    meetings = sorted(meetings)
    for before, after in zip(meetings, meetings[1:]):
        if after[0] < before[1]:   # starts before the last one ends
            return False
    return True

# can_attend_all([(9, 10), (13, 14), (10, 12)]) -> True
# can_attend_all([(9, 11), (10, 12)]) -> False`,
    takeaway: "Sorting did most of the work. Sort by start to merge, by end to fit in as many as possible.",
    link: handbook("interval"),
  },
  "Math & Geometry": {
    idea: "These look like they need a clever formula, but a few tools cover most of them: % 10 and // 10 to take a number apart digit by digit, the greatest common divisor for anything that repeats, and careful row and column bookkeeping for grids. Work a small case by hand first and look for the rule.",
    example: "Add up the digits of a number without turning it into text.",
    code: `def digit_sum(n):
    total = 0
    while n:
        total += n % 10            # the last digit
        n //= 10                   # drop it
    return total

# digit_sum(4072) -> 13`,
    takeaway: "Small cases on paper showed the rule faster than staring at the code. Then come the edge cases: zero, negatives, one row.",
    link: handbook("math"),
  },
  "Bit Manipulation": {
    idea: "Numbers are rows of 0s and 1s, and you can work on all of them at once. Three facts go a long way: x ^ x is 0, so pairs cancel; x & 1 is the last bit; and x & (x - 1) removes the lowest 1. A row of bits can also stand for a set, one yes or no per item.",
    example: "Is a number a power of two? Those have exactly one 1, so removing it leaves nothing.",
    code: `def is_power_of_two(n):
    return n > 0 and n & (n - 1) == 0

# is_power_of_two(64) -> True
# is_power_of_two(96) -> False`,
    takeaway: "Writing a few numbers in binary, one above the other, usually shows the trick.",
    link: handbook("binary"),
  },
};
