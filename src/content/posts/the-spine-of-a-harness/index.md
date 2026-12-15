---
title: "The spine of a harness"
description: "Halter's first stage, start to finish: why build a harness, the choices behind it, how it was built, what broke, and what its first benchmark run showed."
date: 2026-12-15
draft: true
tags: ["Halter", "agent loop", "evals"]
---

Halter can now take a coding task, work on it with a model in a terminal, write down every step, and get scored on a real benchmark. On its first ten [Terminal-Bench](https://www.tbench.ai/) tasks it solved 2, and the whole run cost $0.93.

That's stage 1 of 10, the spine everything else hangs off. This is the whole road to that number: why Halter exists, the choices made before any code, how the stage was built, what broke on the way, and what the first run does and doesn't tell us. Claude writes Halter's code and I read the design and the reports. The code is open at [halter-harness/halter](https://github.com/halter-harness/halter).

## What a harness is

A language model only produces text. It can't open a file or run a test on its own. A harness is the program around the model that turns that text into work. It picks what the model sees, runs the actions the model asks for, keeps a record of what happened, and decides when to stop.

![The model writes text and asks for actions. Halter picks what the model sees, checks and runs each action against the environment, decides when to stop, and writes every step to the session record.](../../../assets/images/the-spine-of-a-harness/harness.png)

*The model asks. The harness checks, runs and writes everything down. The environment is whatever the actions touch.*

Claude Code, Codex, OpenCode and Cline are all harnesses. When people compare coding agents, a lot of what they compare is the harness around the same few models.

## Why build another one

Halter's research started from one question: with the model held fixed, what does the harness change? The clearest answer came from [HarnessTax](https://alphaxiv.org/abs/2612.05657), a Berkeley study that ran Claude Code, Codex and Pi across eight models and four benchmarks.

![Same model, different harness. A cost gap could be detected in 51 of 72 pairs, 37 after correction. A gap in solved tasks in 2 of 72, none after correction.](../../../assets/images/the-spine-of-a-harness/cost-vs-score.png)

*Same model, different harness. A cost gap showed up in 51 of 72 pairs. A gap in solved tasks showed up in 2, and in none after correcting for the number of comparisons.*

So with the model fixed, the harness mostly decides what a task costs. A claim that one harness solves more tasks than another needs a lot more evidence than it usually gets. That shaped what Halter aims to be:

- Thin. A part goes in only if the harness can't run without it, and anything extra has to show what it buys.
- Honest about cost, turn by turn, since cost is where harnesses really differ.
- Changed only by evidence. A change that claims to make Halter better is tested against the version before it, and the result is kept whether it passed or not.
- Good with open-weight and cheap models, which are the ones you can afford to run often enough to measure anything.

## The plan

Halter is designed as three rings, one inside the next.

![Three rings. The core in the middle, built in stage 1. Around it the profile, settings for one model. Around that the additions, which can be switched off. All of it inside a safety boundary that comes in stage 4. Grading is done by a separate program.](../../../assets/images/the-spine-of-a-harness/rings.png)

*The core can't be switched off. A new model needs a new profile and no new code. Additions stay off until a test shows they help.*

- The core is what the harness can't run without: the loop, the model adapters, two tools and the session record.
- The profile is a small settings file for one model: which model, its endpoint, its prices and its reasoning effort.
- Additions are features like a sandbox, memory or sub-agents. Each one can be switched off, which is also the only way to measure what it does.

Grading is always done by a separate program, so Halter never marks its own work.

It gets built from the inside out, in ten stages.

![The ten stages: 1 the spine (done), 2 cost, context and the terminal UI, 3 measuring, where the gate arrives, 4 the safety boundary, 5 profiles, 6 state, 7 extensions and memory, 8 long runs, 9 tested additions, 10 boards and publishing.](../../../assets/images/the-spine-of-a-harness/stages.png)

*Stage 1 is done. Measuring comes third, early, because every later part has to pass a test, and the test has to exist first.*

Stage 1's finish line was written down before any code. The example task gets solved, a session that was killed resumes from its record, and ten benchmark tasks run inside Harbor after two checks on the tasks themselves. All three now pass.

## The choices made before any code

### Rust, one binary

Halter's core is written in Rust and ships as one program, `halter`, with nothing else to install. Three well-known harnesses moved their core to Rust: [Codex](https://github.com/openai/codex/discussions/1174) left TypeScript, [Goose](https://goose-docs.ai/blog/2024/12/06/previewing-goose-v10-beta) left Python, and GitHub moved the [Copilot runtime](https://github.blog/ai-and-ml/generative-ai/migrating-the-github-copilot-runtime-to-rust-using-copilot/) off TypeScript. Each gave install, memory or sandboxing as the reason. None gave a better score.

![Time to start: Rust 2 ms, Go 1 ms, Bun 102 ms, Node 162 ms, Python 1,512 ms. Memory: Rust 5 MB, Go 10 MB, Bun 49 MB, Node 77 MB, Python 113 MB.](../../../assets/images/the-spine-of-a-harness/startup.png)

*Start-up and memory with each language's usual libraries loaded. A laptop will give different numbers.*

Launching one shell command took about the same time in every language, 0.8 to 1.7 ms, and that's tiny next to one model call. So the language decides the install, the start-up and the memory, and leaves the score alone. Go came a close second. Rust's costs are real: it's harder to read, builds are slow, and Anthropic has no Rust SDK, so the model adapters are hand-written HTTP.

Python stays at the edges. A small Python package holds the Harbor adapter and the eval tools, and it starts the `halter` program the way any script would.

The Rust code is three crates (Rust's word for a package). `halter-core` holds the loop, the record and the tools. `halter-models` holds the adapters. `halter` is the command. `halter-core` has no HTTP library at all, so the compiler itself keeps provider details out of the loop.

### Two ways to talk to models

Every model provider takes requests in some format, and three formats cover nearly everything:

- Anthropic Messages, for Claude
- OpenAI-compatible chat completions, the format most others copied, used by DeepSeek, Kimi, Qwen and local servers like vLLM and llama.cpp
- OpenAI's Responses API, which OpenAI's newest models need for tool calls

Some providers offer a bridge into another format, and the bridges drop what an agent needs. Anthropic's own OpenAI-compatible endpoint [has no prompt caching and returns no thinking](https://platform.claude.com/docs/en/api/openai-sdk). DeepSeek's Anthropic-format endpoint ignores the cache markers and only accepts `claude*` model names. So stage 1 builds one adapter for each of the first two formats, and the Responses adapter comes in stage 5. A router such as OpenRouter or LiteLLM is one more OpenAI-compatible endpoint, so it works as an option and nothing depends on it.

### A record to rebuild from

Every session writes one file with a line per event, and every turn is rebuilt from that file and nothing else. Resume, audit and later evaluation all read that one file.

### A gate for every change

Run the same agent twice on the same tasks and the score moves, because models are random and some tasks are flaky. So a change only counts as an improvement if it beats that noise. Halter's rule for this, the gate, arrives in stage 3:

- Run the old and new versions side by side, on the same model and the same held-out tasks (tasks never looked at while designing).
- Average the tries on each task, then take new minus old for each task. Comparing each task with itself is what "paired" means, and it cancels out how hard each task is.
- Compute a 90% interval around the average difference. Keep the change only if the whole interval sits above zero. Anything else is "not proven".

![Three made-up results of the gate. Kept: the 90% interval of the paired difference lies wholly above zero. Not proven: the interval crosses zero. Not proven: the baseline run against itself, which must always come back this way.](../../../assets/images/the-spine-of-a-harness/gate.png)

*Made-up numbers. Before any real comparison, the baseline runs against itself, and the gate has to answer "not proven".*

In a simulation run for Halter's design, 130 tasks at 3 tries each kept a real 5-point gain 46% of the time and a 10-point gain 92% of the time, while a change that does nothing got kept about 1 time in 20. The paired standard error follows Evan Miller's [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1).

Every experiment gets a folder in the repo with three files. `plan.toml` holds the hypothesis and the pass rule, and it's merged before the run, so GitHub's merge time proves the rule came first. `result.json` is written by the eval tool and never by hand. `notes.md` says what happened. Failed experiments keep their folders too.

### Harbor and Terminal-Bench

A Terminal-Bench task is an instruction, a container to work in, and a set of tests that run afterwards and write a reward, 1 for solved and 0 for not. [Harbor](https://github.com/harbor-framework/harbor) is the framework that starts those containers, runs an agent in them and collects the rewards. An agent plugs in through an adapter, a small Python class that tells Harbor how to install it and start it.

### A cheap open model for the first runs

The first runs use DeepSeek V4.1 Flash, an open-weight model, on DeepSeek's own API. Cost decided it. [Vals](https://www.vals.ai/benchmarks/terminal-bench-4-1) measured about $0.54 a trial for it on Terminal-Bench 4.1. A full gate run is about 780 trials, which comes to roughly $420 on this model and about $11,400 on Claude Fable 5.2, in tokens alone. (Prices this low will probably age badly.)

## How stage 1 was built

A detailed design came first and was approved before any code. Then the stage was built in five rounds, each a run of small pull requests.

![Stage 1 in five builds. Build 1, foundation: three crates, the record's lines, file and lock, the profile, prompt and run manifest. Build 2, talking to models: the model interface, a scripted test model, the Anthropic and OpenAI-compatible adapters. Build 3, the agent works: the shell tool with its watchdog, the edit tool, the context builder and caps, the loop. Build 4, usable from a terminal: halter run, halter resume, the crash test. Build 5, first measurement: the Harbor adapter, a seeded task draw, static Linux builds, the first experiment. 14 pull requests built the parts and 16 more fixed what reviews, CI and macOS found.](../../../assets/images/the-spine-of-a-harness/builds.png)

*Five builds, 30 merged pull requests. Build 3 only needed the model interface from build 2, so the two ran side by side.*

Every pull request had to pass the same bar:

- One check script: formatting, lint, strict types and every test.
- Mutation testing. A tool called cargo-mutants changes the code in small ways, like turning a `<` into `<=`, and lists every change the tests didn't catch. Each one gets a new test or a written reason it can't matter.
- A fresh code review, plus a security review for anything that runs commands, writes files or touches the network.

On top of that, two independent reviews read all the merged code, one after build 1 and one after build 3. By the end, stage 1 was about 17,700 lines of Rust with about 375 tests, and about 1,100 lines of Python with 44 tests. A scripted stand-in model and a clock the tests control mean none of them calls a real model, reaches the internet or sleeps.

## One turn

A turn is one pass round the loop. Halter rebuilds the request from the record, sends the whole conversation to the model, and the model answers with text, tool calls or both. Halter runs each call, writes down the result, and goes again. When a reply has no tool call, the prompt is done.

![One turn. Halter rebuilds the request from the record and writes turn_started with the request's hash. It sends the whole conversation and the tools to the model, which streams back text and tool calls. Halter writes the assistant message, writes tool_call_started before running each call, runs it, gets the exit code and output, and writes tool_call_finished. This repeats until a reply has no tool call.](../../../assets/images/the-spine-of-a-harness/turn.png)

*The model never runs anything. It asks. Halter writes the intent down before it runs a call, so a crash halfway leaves a trace.*

The whole system prompt is eleven lines:

```text
You are Halter, a coding agent working in a terminal.

You have two tools. `shell` runs a command with bash and returns its exit code and output.
Every call starts in the project's root folder, so a `cd` does not carry over to the next call.
`edit` replaces one exact piece of text in a file, or creates a new file.

Look before you change things, and keep each step small. After a change, run the project's
tests or the command the task names, and read the result.

When the task is done, reply with a short summary of what you changed and how you checked
it, and call no tool. If you cannot finish, say what stopped you.
```

The loop has caps so a session can't run forever. By default `halter run` allows 150 turns and two hours, and a cost cap in dollars is optional. Halter checks them before each turn and before each model call, and every prompt ends with exactly one of ten reasons.

![Every prompt ends with exactly one of ten reasons, in four groups. The model says it is done: completed. A limit ran out: turn_cap, time_cap, cost_cap, cost_unknown. The model stopped short: refused, output_limit, context_full. Stopped from outside: cancelled, model_error. Completed only means the model stopped asking for tools.](../../../assets/images/the-spine-of-a-harness/end-reasons.png)

*`cost_unknown` exists because a server that doesn't report its token counts makes a cost cap impossible to keep, and Halter would rather stop than guess.*

`completed` means the model thinks it's done. Whether the task is done is a separate question, and the results further down show how far apart the two can be.

## Talking to models

The core speaks in plain messages and never sees a provider's format. The adapters translate both ways.

![halter-core holds the loop, record and tools and has no HTTP library. It passes plain messages to halter-models, which has an Anthropic Messages adapter for Claude and an OpenAI-compatible adapter for DeepSeek, Kimi, Qwen, vLLM, llama.cpp and routers, both in stage 1. An OpenAI Responses adapter for OpenAI's GPT models comes in stage 5.](../../../assets/images/the-spine-of-a-harness/adapters.png)

*Two adapters in stage 1, a third in stage 5. Each one also turns the provider's errors into plain values the loop can act on.*

Reasoning models want their reasoning back. DeepSeek answers with an error if a request that uses tools leaves out the earlier `reasoning_content`, and Claude expects its thinking blocks returned as they came. So each assistant message keeps the provider's raw reply next to Halter's plain version, and the adapter sends the raw one back on later turns. Both adapters passed a check against the live APIs: Claude Opus 5.5 with its thinking sent back, and DeepSeek Flash with `reasoning_content` sent back and a cache split of 142 new and 256 cached input tokens on the second call.

## The session record

Every session writes one [JSON Lines](https://jsonlines.org/) file under `~/.halter/sessions`, one JSON object per line. Line 0 holds everything needed to know what ran: the commit Halter was built from, the profile, the full system prompt and the tool definitions, with hashes. After that there's one line per event, and each line points at its parent.

![The session record is one JSON line per event. Line 0, session_started, holds the build, the profile, the prompt and the tools. Each later line points at its parent. A last line with no newline or that is not JSON is cut off as a torn write. Whole JSON that breaks the format is refused, since a crash can't write that. Another schema version or an unknown field is refused by name.](../../../assets/images/the-spine-of-a-harness/record.png)

*A crash can only damage the last line, so that's the only line Halter forgives.*

Here's a trimmed piece of the test fixture, all made up:

```json
{"seq":1,"parent":0,"type":"prompt_started","prompt":1,"text":"make the failing test in tests/test_dates.py pass"}
{"seq":2,"parent":1,"type":"turn_started","turn":1,"request_sha256":"22e79a64…"}
{"seq":3,"parent":2,"type":"assistant_message","turn":1,"stop":"tool_use","blocks":[{"type":"tool_call","id":"call_1","name":"shell","input":{"command":"cat src/dates.py"}}]}
{"seq":4,"parent":3,"type":"tool_call_started","call_id":"call_1","name":"shell"}
{"seq":5,"parent":4,"type":"tool_call_finished","call_id":"call_1","status":"completed","exit_code":0}
{"seq":16,"parent":15,"type":"prompt_ended","prompt":1,"reason":"completed"}
```

Each `turn_started` line stores a hash of the exact request that turn sent. Since the request is built from the record alone, it can be rebuilt later and checked against that hash, which proves the record holds what the model saw. Halter's tests do that check. `halter resume` doesn't yet, so a newer build that lays out requests differently could resume an old session without noticing.

## Resume

A process can be killed at any moment, including halfway through running a command. `halter resume <ID>` picks a stopped session back up from its record.

![Resume after a crash. In the first run Halter writes tool_call_started for a shell command and dies, so nobody knows whether the command finished. halter resume opens the record, takes its lock and cuts a torn last line, finds each call with no result, writes its result as unknown without running it again, and starts the next turn, where the model reads that the result is unknown. The crash test stops Halter just before and just after each line of a sample session and resumes it; every time the session ends the same way and no command runs twice.](../../../assets/images/the-spine-of-a-harness/resume.png)

*Halter never guesses whether an interrupted command ran. It tells the model it doesn't know.*

Running the command again could do it twice, and skipping it could lose it, so Halter reports the result as unknown and lets the model look. Codex writes "aborted" for the same case. An interrupted edit is easier, because the record holds the file's hash from before and after, so Halter can tell whether the edit landed. `halter resume <ID> "<next prompt>"` also gives a finished session its next prompt, with the whole history before it.

## Two tools

The model gets `shell` and `edit`.

- `shell` runs a command with bash in the project's root folder. Each call is a fresh shell, so a `cd` doesn't carry over. The time limit is 120 seconds unless the model asks for more, up to an hour. Output past 8 KB is cut in the middle, so the start and the end both survive.
- `edit` replaces one exact piece of text, which must appear in the file exactly once, or creates a new file.

Most of the work in `shell` goes into stopping commands. A command can start children and background jobs, and all of them have to die on a timeout, on a cancel, and when Halter itself is killed.

![halter starts each command in its own process group: bash, its child processes, and anything started with &. A watchdog, a tiny bash script, holds a pipe from halter that closes if halter dies, and then kills the whole group. bash waits on a pipe until the watchdog has started, so no command runs unwatched. On a timeout or cancel, halter sends the group SIGTERM, then SIGKILL two seconds later, and SIGKILL again after bash exits.](../../../assets/images/the-spine-of-a-harness/watchdog.png)

*A process group lets one signal reach the command and everything it started. The watchdog covers the case where Halter dies too fast to clean up.*

## What broke and got fixed

The reviews, CI and the macOS test machine found real problems. Every one got a test that failed first, then a fix.

| What went wrong | How it showed up | The fix |
|---|---|---|
| Reading a record silently dropped fields it didn't know | First independent review | Any unknown field or other format version is refused, by name |
| An OpenAI-compatible profile could leave out its endpoint, and there's no default | First independent review | The profile must name `base_url` |
| A command could read the API key from Halter's own process on Linux | Second independent review | Halter marks its process as not dumpable, so an ordinary command can't read it. A command running as root still can, which the stage 4 sandbox is for |
| Tokens from a failed or cut-off model call weren't counted, so the cost cap could be passed | Second independent review | Every attempt's tokens count, and `cost_unknown` stops a capped session that can't be counted |
| A command could start a moment before its watchdog | Second independent review | bash waits on a pipe until the watchdog is up |
| macOS tests timed out at random | macOS CI | Shell processes start one at a time, so one test's process can't inherit another's pipe |
| A killed command's child kept running on macOS | macOS CI | A second kill once bash has exited |
| Command tests ran past their 3 second limit when the CI disk stalled on syncs | Linux CI | Test scratch folders live in memory |

Finding the macOS kill bug took four pull requests. After the shell tool landed, session tests that stop a running `sleep 30` hung on the macOS machine, about 4 of 6 per run, and never on Linux. Not even on Linux with bash 3.2 built from source, which is the version macOS ships. One theory, that the macOS runner ignored SIGTERM, got tested and was wrong. What worked was making the hanging test report every process still alive. That showed the `sleep 30` alive, adopted by the system, still in the command's group, and holding the output pipe open. On macOS a kill sent to a whole group can miss a child that's being forked at that instant, and bash 3.2 forks its last command where bash 5 replaces itself with it. That's why Halter now sends the group a second kill once bash has exited.

## Running it on a benchmark

The Harbor adapter is about 300 lines of Python.

![Harbor, on the host, starts the task's container and runs the adapter. The adapter uploads a static Linux halter, CA certificates and the profile into /installed-agent, and runs halter with the task's instruction on stdin. halter writes its session record under /logs/agent, and the adapter reads tokens, cost and the end reason back. The task's own tests run after halter stops and write a reward of 1 or 0. On Harbor's timeout the adapter sends SIGTERM, so the record closes as cancelled.](../../../assets/images/the-spine-of-a-harness/harbor.png)

*The binary is built as a static Linux program so it runs in any task's container without installing anything.*

It uploads the `halter` binary, a set of CA certificates (a bare container may have none, and without them Halter can't open an HTTPS connection to the model) and the profile. The task's instruction goes in on stdin. Halter's end reasons map onto Harbor's error types, so a provider outage is kept out of the score while a turn cap still gets graded. Tokens and cost flow from the record into Harbor's results.

The ten tasks were drawn from Terminal-Bench 4.1.0 with a fixed seed before any run, skipping tasks that need a GPU, so nobody could pick easy ones after seeing results.

### Checking the tasks first

A benchmark task can be broken in two ways that make any score on it meaningless. The grader can pass a run that did nothing, or the task can't be solved as graded. The [Agentic Benchmark Checklist](https://arxiv.org/abs/2507.02825) found both in widely used benchmarks. Harbor has two built-in agents for this, and neither calls a model.

![Two checks on every task before any model call. The nop agent does nothing and must score 0; if it passes, the grader rewards no work. The oracle agent runs the task's own solution and must score 1; if it fails, the task can't be solved as graded. Fourteen tasks were drawn with a fixed seed until ten passed both. Four failed a check and were swapped: interleaved-vigenere, layout-config-recreation, mvcc-lsm-compaction and distributed-dedup.](../../../assets/images/the-spine-of-a-harness/task-checks.png)

*14 tasks were tried to find 10 good ones.*

Three of the first ten failed, and so did the first replacement:

| Task | nop | oracle | What went wrong |
|---|---|---|---|
| interleaved-vigenere | 0 | 0 | One of 6 tests hit a 60 second timeout on the reference solution |
| layout-config-recreation | 0 | error | The reference solution exited with code 1 |
| mvcc-lsm-compaction | timeout | timeout | The grader compiles C++ and couldn't finish in 900 seconds |
| distributed-dedup | no reward | no reward | The grader never wrote a reward |

The mvcc grader times out even on untouched work. A failed attempt there would show up as an infrastructure error and drop out of the average, which makes the pass rate look better than it is.

### Hello world

Harbor's hello-world task went first: solved in 24 seconds, with 2,961 input and 485 output tokens, for $0.0009.

### The smoke run

The [plan](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/plan.toml) was merged before the run. One try per task, two trials at a time, at most an hour and $2 per task. It passes when every trial ends with one of Halter's end reasons, every line of every record fits the record's schema, and Harbor shows tokens and cost for every trial. How many tasks get solved is written down but isn't part of the pass, because ten tries can't measure it.

The run passed that rule in 1 hour 10 minutes, with 0 errors.

![The ten trials of the smoke run. Solved: atrx-vep-crispr and production-planning. Said it was done but scored 0: seven tasks. Hit the 150-turn cap and scored 0: pretrain-shard-corruption.](../../../assets/images/the-spine-of-a-harness/smoke-outcomes.png)

*2 solved, 7 that said they were done and weren't, 1 that ran out of turns.*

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

Seven trials ended `completed` and scored 0. The model decided it was done, and nothing in Halter checked its work before it stopped. The system prompt asks it to run the tests after a change, and nothing makes sure it did.

### Where the money went

In total the run used 64.4 million input tokens and 1.06 million output tokens. The profile counts at DeepSeek's peak prices so the cost cap can never under-count, and at those prices the run came to $1.86. DeepSeek billed $0.93, half, because the run fell in off-peak hours.

![Input tokens per trial, in millions: pretrain-shard-corruption 37.10, glycan-ms2-elucidation 5.74, ontology-kg-querying 5.74, risk-scorer-replay 5.19, atrx-vep-crispr 4.18, vllm-deepseek-streaming 2.57, production-planning 1.51, wal-recovery-ordering 1.32, gsea-proteomics 0.88, bun-sourcemap-leak 0.20.](../../../assets/images/the-spine-of-a-harness/smoke-tokens.png)

*One task used more input than the other nine together.*

pretrain-shard-corruption ran into the 150-turn cap and used 37.1 million input tokens on its own, about 250 thousand a turn on average. Input piles up like that because every turn resends the whole conversation so far.

![An illustration with made-up sizes. Each turn sends the whole conversation. Everything except what is new since the last turn is a cache hit at $0.006 per million tokens; the new part costs $0.30 per million at peak prices. The conversation grows every turn, so later turns send more.](../../../assets/images/the-spine-of-a-harness/caching.png)

*Each turn resends everything before it. Only the newest part is new to the provider.*

Prompt caching is what keeps this affordable. The provider keeps the start of a recent request, and when the next request starts with exactly the same text, that part is charged as a cache hit, here at a fiftieth of the normal input price. Halter only ever appends to the conversation, so everything but the newest part of each turn is a hit. Working back from the totals, about 99 of every 100 input tokens were.

![Cost of the whole smoke run: $20.61 with no cache at all, $1.86 with the cache at peak prices, and $0.93 billed because the run fell in off-peak hours.](../../../assets/images/the-spine-of-a-harness/cost.png)

*Without the cache, the same run would have cost eleven times as much.*

### What the run doesn't say

2 of 10 on one try says almost nothing about how good Halter is.

![2 of 10 solved is 20%, with a 95% Wilson interval from about 6% to 51%.](../../../assets/images/the-spine-of-a-harness/interval.png)

*With ten tries, a true solve rate anywhere from about 6% to 51% could easily give 2 of 10.*

That range is a 95% [Wilson interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval). What the run does show is that the pipeline works end to end, every record closed cleanly, and what a session costs. Measuring how good Halter is takes the stage 3 gate, with hundreds of trials.

The record also doesn't say which DeepSeek snapshot answered. `deepseek-flash` is an alias that moves to each new snapshot, so a later run may get a different model under the same name. Comparing two versions of Halter will need both to call the same dated snapshot.

## What the run points at

One long session ate more than half the input tokens, and the cache was the only thing keeping it cheap. Both belong to stage 2, which keeps the prompt's start stable so the cache keeps hitting, bounds what one tool result can add, and shows what each turn costs as it happens. The seven false "done"s point further ahead, to stage 8's outside check, which runs the task's own tests before a session may claim it finished.

## Read next

1. [HarnessTax](https://alphaxiv.org/abs/2612.05657), the study behind "the harness moves cost more than score".
2. [Establishing Best Practices for Building Rigorous Agentic Benchmarks](https://arxiv.org/abs/2507.02825), the paper behind the nop and oracle checks, with a checklist for spotting broken tasks and graders.
3. [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1), for why paired differences beat comparing two scores.
4. [Harbor](https://github.com/harbor-framework/harbor), the framework that runs agents on Terminal-Bench and other benchmarks in containers.
5. [Anthropic's OpenAI SDK compatibility page](https://platform.claude.com/docs/en/api/openai-sdk), for exactly what a generic chat completions adapter loses with Claude.
6. [The smoke run's notes](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/notes.md), with the task checks and per-trial numbers, and the [experiments folder](https://github.com/halter-harness/halter/tree/main/experiments) with the rules every later experiment follows.

That's it for stage 1. Next up is stage 2: cost, context, and a full-screen terminal UI for watching a session as it runs.
