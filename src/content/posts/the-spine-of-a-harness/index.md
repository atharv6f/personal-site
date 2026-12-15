---
title: "The spine of a harness"
description: "Halter's first stage: the agent loop, two model adapters, a session record that survives a crash, two tools, and a first scored run on Terminal-Bench."
date: 2026-12-15
draft: true
tags: ["Halter", "agent loop", "evals"]
---

Halter can now take a task, work on it with a model in a terminal, write down every step, and get scored on a real benchmark. On its first ten [Terminal-Bench](https://www.tbench.ai/) tasks it solved 2, and the whole run cost $0.93.

That's the spine, the first of ten stages. Everything later hangs off it, from cost handling and a terminal UI to the eval tool and a sandbox. Below is what's in it, why each piece has the shape it has, and what the first run showed. Claude writes Halter's code and I read the design and the reports. The code is at [halter-harness/halter](https://github.com/halter-harness/halter).

## One turn

A turn is one pass round the loop. Halter sends the whole conversation to the model, the model answers with text, tool calls or both, Halter runs the calls and adds their results, and it goes again. When the model answers with no tool call, the prompt is done.

```mermaid
sequenceDiagram
  accTitle: One turn of Halter's loop
  participant H as Halter
  participant M as Model
  participant T as Tools
  H->>M: the whole conversation so far
  M-->>H: text and tool calls
  H->>T: run each call
  T-->>H: exit code and output
  Note over H: every step goes into the record
```

*One turn. The model never runs anything. It asks, and Halter runs it and writes down what happened.*

The loop has limits so a session can't run forever. By default `halter run` allows 150 turns and two hours, and a cost cap is optional. Halter checks the limits before each turn and before each model call. Every session ends with exactly one reason, and there are ten of them:

- `completed`: the model answered with no tool call
- `turn_cap`, `time_cap` and `cost_cap`: a limit ran out
- `cost_unknown`: a cost cap is set, but the server didn't say how many tokens a reply used, so Halter can't tell whether the cap was passed
- `cancelled`: someone stopped it
- `refused`, `output_limit` and `context_full`: the model declined, got cut off at its output limit, or the conversation outgrew its window
- `model_error`: a model call still failed after its retries

`completed` means the model thinks it's done. It says nothing about whether the task is done, and that gap shows up in the results further down.

## Two ways to talk to models

Halter's core names no provider and has no HTTP client. Adapters in their own crate turn Halter's plain messages into a provider's request format and back. Stage 1 has two, because no single format reaches every model with the features that matter:

- Anthropic Messages, for Claude. Anthropic's own OpenAI-compatible endpoint [has no prompt caching and doesn't return thinking](https://platform.claude.com/docs/en/api/openai-sdk), so Claude through a generic adapter would cost more and lose its reasoning between turns.
- OpenAI-compatible chat completions, for DeepSeek, Kimi, Qwen and local servers like vLLM or llama.cpp. DeepSeek does have an Anthropic-format endpoint, but it ignores the cache markers and only takes `claude*` model names.

Reasoning models want their reasoning sent back. DeepSeek answers 400 if a tool-using request leaves out the earlier `reasoning_content`. So each adapter keeps the provider's raw reply next to Halter's plain version and sends it back on later turns. Both adapters passed a check against the live APIs: Claude Opus 5.5 with its thinking sent back, and DeepSeek Flash with `reasoning_content` sent back and a cache split of 142 new and 256 cached input tokens on the second call.

OpenAI's own GPT models need a third format, the Responses API. That one comes in a later stage.

## The session record

Every session writes one JSON Lines file under `~/.halter/sessions`. Line 0 holds what you need to know what ran: the commit Halter was built from, the profile (model, prices, limits), the full system prompt and the tool definitions, each with a SHA-256 hash. After that it's one line per event, and each line points at its parent. Here's a trimmed piece of the test fixture, all made up:

```json
{"seq":1,"parent":0,"type":"prompt_started","prompt":1,"text":"make the failing test in tests/test_dates.py pass"}
{"seq":2,"parent":1,"type":"turn_started","turn":1,"request_sha256":"22e79a64…"}
{"seq":3,"parent":2,"type":"assistant_message","turn":1,"stop":"tool_use","blocks":[{"type":"tool_call","id":"call_1","name":"shell","input":{"command":"cat src/dates.py"}}]}
{"seq":4,"parent":3,"type":"tool_call_started","call_id":"call_1","name":"shell"}
{"seq":5,"parent":4,"type":"tool_call_finished","call_id":"call_1","status":"completed","exit_code":0}
{"seq":16,"parent":15,"type":"prompt_ended","prompt":1,"reason":"completed"}
```

Each `turn_started` line stores a hash of the request that turn sent. The request is built from the record alone, so it can be rebuilt later and checked against the hash to prove the record really holds what the model saw. Halter's tests do that check. `halter resume` doesn't yet, so a newer build that lays out requests differently could resume an old session without noticing.

A process can die halfway through writing a line. When Halter reads a record back it treats the last line like this:

- no newline at the end, or not JSON at all: cut off as a torn write
- whole JSON that breaks the format: refused, since a crash can't produce that and something else wrote it
- a `schema_version` other than the build's, or any field it doesn't know: refused, by name

`halter resume <ID>` picks a stopped session up. If a shell command was running when Halter died, nobody knows whether it finished, so Halter tells the model the result is unknown and carries on. Codex writes "aborted" for the same case. A crash test stops Halter just before and just after each line of a sample session's record, resumes it, and checks that the work ends the same and no command ran twice.

## Two tools

The model gets `shell` and `edit`, and the system prompt is eleven lines. `shell` runs a command with bash in the project's root folder. Each call is a fresh shell, so a `cd` doesn't carry over. The time limit is 120 seconds unless the model asks for more, up to an hour, and long output is cut in the middle so the start and the end both survive. `edit` replaces one exact piece of text that must appear in the file exactly once, or creates a new file.

Most of the work in `shell` goes into stopping commands. A command can start children and background jobs, and all of them have to die when the command times out, when the session is cancelled, and when Halter itself is killed. Each command runs in its own process group, and a small watchdog process kills that group if Halter disappears. Bash waits on a pipe until the watchdog is running, so no command ever runs unwatched.

On macOS a group kill sent while a member of the group is forking can miss the new child, and the bash 3.2 that ships with macOS forks its last command where bash 5 replaces itself with it. In the tests a `sleep 30` survived its group being killed, got adopted by init and held the output pipe open. Halter now sends a second kill to the group after bash has exited, and the watchdog kills the group once more on its way out.

## Running it on a benchmark

[Harbor](https://github.com/harbor-framework/harbor) runs agents inside each Terminal-Bench task's container and grades the result. Halter's Harbor adapter uploads a static Linux build of `halter`, CA certificates and the profile into the container, passes the task's instruction on stdin, and runs it. On Harbor's timeout it sends SIGTERM, so the record still closes with `cancelled`. Halter's end reasons map onto Harbor's error types, and tokens and cost flow from the record into Harbor's results.

The ten tasks were drawn with a fixed seed from Terminal-Bench 4.1.0 before any run, skipping tasks that need a GPU, so nobody could pick easy ones after seeing results.

### Check the tasks before the model

A benchmark task can be broken in two ways that make any score on it meaningless. The grader can pass a run that did nothing, or the task can't be solved as graded. The [Agentic Benchmark Checklist](https://arxiv.org/abs/2507.02825) has examples of both in widely used benchmarks, like TAU-bench counting empty answers as successes. Harbor has two agents for this, and neither calls a model:

- `nop` does nothing and must score 0
- `oracle` runs the task's own reference solution and must score 1

A task that failed either check was swapped for the next one the seed gave. Three of the first ten failed, and so did the first replacement:

| Task | nop | oracle | What went wrong |
|---|---|---|---|
| interleaved-vigenere | 0 | 0 | One of 6 tests hit a 60 second timeout on the reference solution |
| layout-config-recreation | 0 | error | The reference solution exited with code 1 |
| mvcc-lsm-compaction | timeout | timeout | The grader compiles C++ and couldn't finish in 900 seconds |
| distributed-dedup | no reward | no reward | The grader never wrote a reward |

The mvcc grader times out even on untouched work, so a failed attempt would show up as an infrastructure error and drop out of the score, which makes the pass rate look better than it is. production-planning, glycan-ms2-elucidation and bun-sourcemap-leak passed both checks and took the three places.

### The smoke run

The [plan](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/plan.toml) went into the repo before the run. It's one arm, one try per task, and it passes when every trial ends with one of Halter's end reasons, every line of every record fits the record schema, and Harbor shows tokens and cost for every trial. How many tasks get solved is written down but isn't part of the pass, because ten tries can't measure that.

The model was DeepSeek V4.1 Flash on DeepSeek's own API, with a $2 cap per task. The profile uses DeepSeek's peak prices ($0.30 per million input tokens, $1.20 output, $0.006 for a cache hit) so the cap can never under-count. (Prices this low will probably age badly.) Two trials ran at a time, and the job took 1 hour 10 minutes with 0 errors.

| Task | Solved | Halter's end | Input tokens | Output tokens | Cost at peak prices |
|---|---|---|---|---|---|
| atrx-vep-crispr | yes | completed | 4.18 M | 131 k | $0.200 |
| bun-sourcemap-leak | no | completed | 0.20 M | 30 k | $0.040 |
| glycan-ms2-elucidation | no | completed | 5.74 M | 157 k | $0.245 |
| gsea-proteomics | no | completed | 0.88 M | 33 k | $0.055 |
| ontology-kg-querying | no | completed | 5.74 M | 99 k | $0.186 |
| pretrain-shard-corruption | no | turn_cap | 37.10 M | 341 k | $0.678 |
| production-planning | yes | completed | 1.51 M | 85 k | $0.129 |
| risk-scorer-replay | no | completed | 5.19 M | 109 k | $0.177 |
| vllm-deepseek-streaming | no | completed | 2.57 M | 22 k | $0.067 |
| wal-recovery-ordering | no | completed | 1.32 M | 57 k | $0.082 |

The run met the plan's rule. In total it used 64.4 M input and 1.06 M output tokens, $1.86 at peak prices. DeepSeek charged $0.93, half, because the run fell in off-peak hours.

Prompt caching carries the whole cost. Each turn resends the entire conversation, and everything except the newest part is the same as last turn, so almost all of it is a cache hit at a fiftieth of the normal input price. Had every input token been a miss, the same run would have cost $20.61. Working back from the totals, roughly 99 in 100 input tokens were cache hits.

pretrain-shard-corruption ran into the 150 turn cap and used 37.1 M input tokens, more than half of the run's input on its own. That's about 250 k tokens a turn on average, and since each turn resends everything before it, the last turns cost the most.

7 of the 10 trials ended `completed` and still scored 0. The model decided it was done, and nothing in Halter checked its work before it stopped. The system prompt asks it to run the tests after a change, and nothing makes sure it did.

### What the run doesn't say

2 of 10 on one try says almost nothing about how good Halter is. A 95% [Wilson interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval) around 2 of 10 runs from about 6% to 51%. What the run does show is that the pipeline works end to end, and what a session costs.

The record also doesn't say which DeepSeek snapshot answered. `deepseek-flash` is an alias that moves to each new snapshot, so a later run may get a different model under the same name. Comparing two versions of Halter will need both arms to call the same dated snapshot.

## Read next

1. [Establishing Best Practices for Building Rigorous Agentic Benchmarks](https://arxiv.org/abs/2507.02825), the paper behind the nop and oracle checks, with a checklist for spotting broken tasks and graders.
2. [Harbor](https://github.com/harbor-framework/harbor), the framework that runs agents on Terminal-Bench and other benchmarks in containers.
3. [Anthropic's OpenAI SDK compatibility page](https://platform.claude.com/docs/en/api/openai-sdk), for exactly what a generic chat completions adapter loses with Claude.
4. [The smoke run's notes](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/notes.md), with the full task checks and per-trial numbers, and the [experiments folder](https://github.com/halter-harness/halter/tree/main/experiments) with the rules every later experiment follows.

Next up is cost, context and the terminal UI: showing what each turn costs as it happens, and what to do when a conversation outgrows the window.
