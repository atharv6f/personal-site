---
title: "Building context management"
description: "How Halter keeps each request inside the window and the prompt cache warm, and what ten Terminal-Bench tasks cost with it."
date: 2026-12-17
draft: true
tags: ["Halter", "context", "cost"]
---

## What goes into a request

A model keeps nothing between calls. Each time [Halter](https://github.com/halter-harness/halter) calls one, it sends a request holding its fixed instructions, the descriptions of its two tools, the task, and every reply and command result so far. That last part grows with every turn.

![One request, top to bottom: the system prompt and tool specs, the same 1,677 bytes in every session; AGENTS.md, the project's instructions, at most 32 KiB; the task; then every earlier reply and command result. The first three are set when the session starts and are read from the cache after the first call. The last part grows on every turn and is most of a long request.](../../../assets/images/halter-context-management/request.png)

*The top three parts stay the same for the whole session. The bottom part is what grows.*

The fixed part is small. The system prompt and the tool specs come to 1,677 bytes, and a first request with a 124-character task took 915 tokens on Claude Opus 5.5 and 695 on DeepSeek's `deepseek-flash`. In the benchmark runs described below, the mean request was 86,259 tokens over 23,438 calls, and the largest was 410,356. Nearly all of a long request is earlier command output.

That growth runs into three limits. The context window is the most tokens a model reads in one request. Every token sent is billed. And the prompt cache, which makes resent tokens cheap, works only when each request starts the same way as the last.

## Project instructions

Many projects keep instructions for coding agents in a file named [AGENTS.md](https://agents.md) at the root of the repository. Halter reads that file once, when a session starts, from the workspace root.

It refuses a file that is a link to somewhere else, so a task can't point Halter at a file outside the project. It keeps at most 32 KiB, cut at a line end with a note saying the rest was cut. The text is stored in the first line of the session record, the JSON Lines file where Halter writes every step, so a resumed session sends the same bytes even if the file changed in between.

The text goes at the top of the first user message, inside a block that names the file. A made-up example:

```text
<project_instructions file="AGENTS.md">
Run the tests with `make test`. Never edit files under vendor/.
</project_instructions>

Fix the failing date test.
```

Halter's text log says whether the file was read and how many bytes it held, or why it was skipped. An AGENTS.md in a subfolder is ignored.

## Keeping the cache warm

Providers keep recent requests in a prompt cache. When a new request starts with the same bytes as an earlier one, the matching part is read from the cache at a much lower price. On `deepseek-flash`, a cached token cost $0.006 per million at peak prices and an uncached one $0.30, a factor of 50. A single changed byte early in a request, such as a timestamp or a reordered tool list, makes everything after it miss.

Halter builds every request from the session record, in the same order each time, so each request starts with the previous one byte for byte. A test replays a recorded session plus two more tasks, with an AGENTS.md in the first line, and checks that every request starts with the one before it. On Claude, Halter puts one cache mark at the top level of the request, which lets the API place the cache point at the end of each request.

In the benchmark runs below, 1,994 million of the 2,022 million input tokens came from the cache, or 98.6%. The runs cost $53.18 at peak prices. The same tokens with no cache would have cost $639.52, 12 times as much.

## Long command output

One command can print megabytes, such as a test log or a database dump. Every byte sent to the model stays in every later request, so a single large result costs on every turn after it.

Halter sends the model the first 8 KiB and the last 8 KiB of each result. Between them is one line saying how many bytes were left out and where the whole output is. The whole output goes to a file in the session's outputs folder, named after the result's line in the record. Every command runs with an environment variable, `HALTER_OUTPUTS`, that holds the folder's path, so the model can read the file with any command.

This line comes from a trial in the benchmark runs, where a Python script printed a summary of every result file in a folder:

```text
[7412602 bytes left out. The full output is in $HALTER_OUTPUTS/132.txt]
```

The files have limits. One command's file holds at most 16 MiB, and a session's files at most 256 MiB, counted again when a session resumes. The folder and files are readable only by the user who runs Halter. Halter stops writing when the disk has less than 64 MiB free, and a result whose file couldn't be written still returns, with a line saying why.

In the benchmark runs, 928 results were cut, in 288 of the 536 trials. The cuts kept 27.9 MB of output out of the requests, about 7 million tokens. The model opened none of the 928 files.

## Clearing old tool output

In a long session, old command results stay in every request after they stop being useful. Clearing replaces them with a short line once a request comes near the window.

### When Halter clears

Clearing is on when the profile, the file that names the model and its settings, has a `[context]` table. The table has three settings: the request size that starts a clear (80% of the window by default), how many recent results are always kept (10), and the least a clear must free to be worth doing (10% of the window).

Halter carries no tokenizer, so before each turn it estimates the next request. The estimate is the size the provider reported for the last call, plus one token for every 4 bytes of text added since. When the estimate reaches the trigger and the clear would free enough, Halter clears every result except the newest 10 and writes a `context_cleared` line to the record. The model then reads this line in place of each cleared result:

```text
[Old tool output cleared to save context. Run the command again if you need it.]
```

A result the model hasn't read yet is never cleared. The rule is worked out from the record before each turn and keeps no state, so a resumed session clears the same results as the process that stopped. When a provider refuses a request as too long, Halter clears without the minimum and tries once more.

A clear changes the request at the first cleared result, so the next call misses the cache from that point on. Clearing all but the newest 10 at once means one miss per clear, where clearing one old result per turn would miss on every turn.

A live check on DeepSeek shows the pattern. The trigger was lowered to 20,000 tokens and the kept results to 2, and the task was to read about 40 Rust files one at a time with `cat`. The session made 56 calls and cleared 8 times. Each clear was followed by exactly one cold call, and the calls after it read 70% to 99% of the request from the cache again. The whole session cost $0.051.

![Tokens in each of the 56 requests of a deepseek-flash session set to clear old output from 20,000 tokens. The request grows as files are read, then drops at each of the 8 clears; call 13 went from 18,768 tokens down to 9,030. Each clear is followed by exactly one cold call, then the calls are warm again.](../../../assets/images/halter-context-management/clearing.png)

*Each clear costs one cold call, then the cache is warm again.*

The same check on Claude Opus 5.5 made 14 calls, cleared 3 times and cost $0.63. With only 2 results kept, its first file reads were cleared before it had written notes on them. Its next message said:

> I'll re-read in small batches and write a note on each file as I go, so nothing is lost if output gets cleared again.

It then read the larger files through `head -c` and said in its summary that those summaries covered only the first part of each file. A trigger of 20,000 tokens with 2 results kept is far below the defaults. The check shows what a model loses when results go before it has used them.

### Clearing on Claude

Anthropic's API refuses a history whose earlier turns have changed once the model's thinking is sent back. So on Claude, Halter sends cleared results unchanged and asks Anthropic's server to clear them, through the API's [context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing) feature. The request sets the server's trigger to 1 token and asks it to keep every result after the last one the record cleared.

The reply reports how many results the server cleared. When that count differs from the record, Halter treats the call as failed. On Claude, the model reads the server's own placeholder in place of Halter's line.

A six-call check against Claude Opus 5.5, for about 25 cents, tested the server's side. The server accepted a trigger of 1 token, a keep count that grows between calls, and a keep count of 0. The cache held across a clear: call 4 read 5,654 of call 3's 5,656 tokens from the cache. The size the server reports back is the size after the clear, so call 6 reported 768 tokens after 5 results were cleared.

## The meter

A provider's bill shows totals by day. To see which call cost what, and when the cache missed, each call needs its own numbers.

The meter gives one row per model call, worked out from the record: the request size, the share read from the cache, the output tokens, the call's cost, the session's running cost and the share of the window. `halter meter <session>` prints the table from a record without locking it, so it also works on a running session.

A call is marked cold when it read less than half of the previous request from the cache, the previous request held at least 4,096 tokens, and an earlier call in the session read from the cache. The row then says whether old output was cleared since the previous call, or how long the pause was, since a provider drops a cache entry some minutes after its last use. These rows are from the Claude check above:

```text
turn 2  request 1,241  cache 73%  output 531  $0.0125  session $0.0190  window 0%
turn 3  request 23,126  cache 5%  output 466  $0.1190  session $0.1380  window 2%
turn 4  request 40,392  cache 2% COLD (results cleared)  output 305  $0.2037  session $0.3417  window 4%
turn 5  request 9,328  cache 10% COLD (results cleared)  output 279  $0.0478  session $0.3896  window 1%
turn 6  request 15,194  cache 61%  output 252  $0.0362  session $0.4258  window 2%
```

Turn 3 read only 5% from the cache and isn't marked, because the request before it held 1,241 tokens, under the 4,096 minimum.

The cost uses the prices in the profile. When a profile has none, Halter takes the prices and the window from [models.dev](https://models.dev), an open list of models and their prices, downloaded at most once a day and kept in Halter's home folder, with a copy built into Halter for when the download fails. Providers' APIs don't return prices. The record notes where the prices came from and their date.

Each reply also records which backend answered, from the `system_fingerprint` field of OpenAI-compatible APIs. `deepseek-flash` is a name DeepSeek can move to a new model. In the benchmark runs, all 23,438 replies named the same backend.

## How it is tested

The tests that cover this part:

- A replay test checks that every request starts with the previous one byte for byte, across three tasks and with an AGENTS.md in the first line.
- The crash test from the first article, which kills Halter at every write to the record and resumes, includes a session with a clear in it. The resumed session must clear the same results.
- A test compares every fixed text the model reads with the changelog described under "Measuring a change", and fails when a text changed without a new entry.
- The meter's tests feed it records with clears, pauses and failed calls, and check each row.

The live checks on Claude and DeepSeek run by hand, outside the automatic checks, since they call real models.

## What broke and how it was fixed

| What broke | Cause | Fix |
|---|---|---|
| A test of a stalled model server failed on macOS only | The test started with a paused clock next to a real network socket | The test's server pauses the clock only once it has gone quiet |
| The cost showed blank for a profile with no prices | Prices came only from the profile | Prices come from models.dev when the profile has none |
| The window share showed 0% for a whole session on a 1,000,000-token window | The share was rounded to a whole percent | Shares under 0.1% show as "<0.1%", and the rest show tenths |

In the first row, Halter's tests run on a test clock that starts paused, and a paused clock jumps straight to the next timer whenever no task is ready. On Linux, connecting to a local socket finished before the clock checked. On macOS, the connection took a moment longer, so the clock jumped 30 seconds ahead and Halter's own connect limit fired. The fix pauses the clock only after the test's server has gone quiet. A test that opens a real socket never starts with the clock paused.

## The benchmark runs

The numbers come from two runs of the same Halter build on 67 tasks: 27 from [Terminal-Bench](https://www.tbench.ai/) 2.1 and 40 from DeepSWE v1.1. Each task comes with a container and hidden checks that score the result, and Halter runs them through Harbor, as [the first article](/posts/halter-agent-loop/) describes. The model was `deepseek-flash` through DeepSeek's own API, served on the day by DeepSeek-V4.1-Flash-1214.

In the [first run](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-17-halter-against-itself/notes.md), Halter ran against itself: the same build on both sides of the comparison, three tries per task each, 402 trials. In the [second](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-18-mini-swe-agent-against-halter/notes.md), Halter ran against mini-swe-agent, a minimal harness that gives the model one bash tool, with two tries per task each: 134 Halter trials. Together that is 536 Halter trials and 23,438 model calls. The profile named the 1,000,000-token window and had no `[context]` table, so nothing was cleared.

## How large the requests grew

A trial made 44 calls on average. Its largest request was a median of 1.7 times its mean request, among trials of 10 calls or more, because each request carries every result before it.

![The 536 trials grouped by their largest request, on deepseek-flash's 1,000k-token window: 150 under 50k tokens, 152 from 50k to 100k, 193 from 100k to 200k, 28 from 200k to 300k, 12 from 300k to 400k, and 1 at 400k or over, the largest being 410,356 tokens.](../../../assets/images/halter-context-management/largest-full.png)

*No trial came near the default clearing point of 800,000 tokens.*

The largest request in either run was 410,356 tokens, 41% of the window, in a try at scriggo-method-declarations. At the default trigger of 80%, no trial would have cleared.

One reply used the whole output limit. On the fourth call of an adaptive-rejection-sampler trial, the model spent all 64,000 output tokens and stopped in the middle of a tool call, so Halter ended the trial with `output_limit`.

## What the runs cost

The 536 trials cost $53.18 at peak prices, $0.099 a trial. DeepSeek charges half off-peak. The run against mini-swe-agent fell on a Sunday, so its $13.56 at peak prices was $6.78 paid. The run against itself crossed into DeepSeek's peak hours and paid about $31 of its $39.62.

The calls sent 2,022 million input tokens and got back 27.5 million output tokens. Output was 1.3% of the tokens and $33.00 of the $53.18, because the cache made input cheap. The most expensive 10% of trials cost 28% of the total.

The meter marked none of the 23,438 calls cold. With nothing cleared, a cold call could come only from a pause long enough for the cache to expire, and no trial paused that long.

On the same tasks and model, mini-swe-agent's trials averaged 10.2 million input tokens and Halter's 3.9 million. Harbor's trajectory files show about 74 steps a trial for mini-swe-agent and 46 for Halter, so mini-swe-agent made more calls and sent more with each one. Neither harness cleared old output.

![Model cost per solved task at off-peak prices, on the same 67 tasks and model. Terminal-Bench 2.1: mini-swe-agent $0.056, Halter $0.030. DeepSWE v1.1: mini-swe-agent $0.176, Halter $0.088.](../../../assets/images/halter-context-management/cost-per-solve.png)

*Halter paid about half as much per solved task on both benchmarks.*

## The score

Halter solved 79.9% of its tries in the run against mini-swe-agent, and mini-swe-agent solved 80.6%. The paired difference was -0.7 points, with a 90% interval from -7.7 to 6.2, so the run shows no difference in score. In the run against itself, the same build scored 74.6% in one arm and 80.1% in the other. The run notes have the per-benchmark tables.

## How the trials ended

| How it ended | Trials | Solved |
|---|---|---|
| Halter's model said it was done | 524 | 417 of the 519 that were graded |
| 150-turn cap | 9 | 0 |
| Stopped by Harbor's time limit for the task | 2 | 1 |
| A reply used all 64,000 output tokens | 1 | 0 |

The model said it was done and failed the checks on 102 of the 519 graded trials, or 19.7%. The other 5 had no grade, because the grader of pwntools-tube-multiplexing ran past its own time limit.

Seven of the nine capped trials were tries at scriggo-method-declarations, which hit the cap on 7 of its 8 tries. The capped tries sent requests of up to 395,379 tokens. The one solved try took 115 calls and sent the largest request in the runs, 410,356 tokens.

## What the runs taught

| Finding | Change |
|---|---|
| No request passed 41% of the window | A lower trigger is tested as a paired measurement before it becomes a default |
| The model opened none of the 928 output files | The note's wording stays as it is until the paired runs show how often files are read |
| scriggo-method-declarations hit the turn cap on 7 of 8 tries | None yet; the cap ended each one as designed |
| One reply spent all 64,000 output tokens on one call | The output limit stays at 64,000 |
| The meter marked no call cold in 23,438 calls with no clears or long pauses | The cold rule stays as it is |

## Measuring a change

Every fixed text the model reads is listed in a changelog file in the repository: the system prompt, the tool specs, and the lines for cut and cleared output, each with its size in bytes and its SHA-256 hash. A test compares the top entry with the texts in the code, so changing a text fails the checks until the changelog has an entry saying what changed and why.

A token budget file sets a limit for each part of a request, with the measured value beside it. Each record stores the system prompt's hash in its first line, so every result can be traced to the exact text the model read. A change to any of these texts is then tested with the paired comparison described in [the first article](/posts/halter-agent-loop/).

## What it doesn't do yet

Halter has no model-written summary of a long session, so clearing is the only way it shrinks a request. The benchmark profile has clearing switched off. It is still unproven whether Anthropic checks a request against the window before or after its server clears.

## What's next

Next is the paired comparison of a lower clearing trigger.

## Read next

1. [Effective context engineering for AI agents](https://anthropic.com/engineering/effective-context-engineering-for-ai-agents), Anthropic's case for clearing tool results as the lightest form of compaction.
2. [Context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing), the API feature Halter uses to clear on Claude.
3. [Context caching](https://api-docs.deepseek.com/guides/kv_cache), DeepSeek's description of how a request's start must match for a cache hit.
