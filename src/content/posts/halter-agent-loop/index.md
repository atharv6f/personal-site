---
title: "Building Halter's agent loop and first benchmark run"
description: "Halter's first stage built a small agent harness in Rust and ran it on ten Terminal-Bench tasks. It solved 2, and the run cost $0.93."
date: 2026-12-15
draft: true
tags: ["Halter", "agent loop", "evals"]
---

Halter is an open-source agent harness. Its first stage built the smallest version that does real work. Halter now takes a coding task, works on it with a model in a terminal, records every step, and gets scored on a benchmark. On its first ten [Terminal-Bench](https://www.tbench.ai/) tasks it solved 2, and the whole run cost $0.93.

This first stage is one of ten planned stages. Claude writes Halter's code, and Atharv sets the design and reviews the evidence. The code is open at [halter-harness/halter](https://github.com/halter-harness/halter).

## What a harness is

A language model only produces text. It can't open a file or run a test by itself. A harness is the program around the model that turns its text into work. It chooses what the model sees, runs the actions the model asks for, keeps a record of what happened, and decides when to stop.

![The model writes text and asks for actions. Halter picks what the model sees, checks and runs each action against the environment, decides when to stop, and writes every step to the session record.](../../../assets/images/halter-agent-loop/harness.png)

*The model only asks for actions. Halter checks and runs each one and writes every step to the record.*

Claude Code, Codex, OpenCode and Cline are all harnesses. Many coding agents run the same few models, so much of what people compare between them is the harness.

## Why build another harness

We started by asking what a harness changes when the model stays the same. The clearest answer came from [HarnessTax](https://alphaxiv.org/abs/2612.05657), a UC Berkeley study that ran Claude Code, Codex and Pi with eight models on four benchmarks. On three of those benchmarks it compared the harnesses in pairs, 72 comparisons in all. It counted a gap only when a paired test over the tasks was significant at 5%.

![Same model, different harness. A cost gap could be detected in 51 of 72 pairs, 37 after correction. A gap in solved tasks in 2 of 72, none after correction.](../../../assets/images/halter-agent-loop/cost-vs-score.png)

*With the same model, a cost gap showed up in 51 of 72 pairs. A gap in solved tasks showed up in 2, and in none after correcting for the number of comparisons.*

With the model fixed, the harness mostly decides what a task costs. A claim that one harness solves more tasks than another needs far more evidence than it usually gets. This result set four aims for Halter:

- Stay thin. A part goes in only when the harness can't run without it, and anything extra has to show what it buys.
- Report cost turn by turn, since cost is where harnesses differ most.
- Change only on evidence. A change that claims to make Halter better is tested against the version before it, and the result is kept whether it passed or failed.
- Work well with open-weight and cheap models. Those are the models cheap enough to run as often as a measurement needs.

## Three rings and ten stages

Halter's design has three rings, one inside the next.

![Three rings. The core in the middle, built in stage 1. Around it the profile, settings for one model. Around that the additions, which can be switched off. All of it inside a safety boundary that comes in stage 4. Grading is done by a separate program.](../../../assets/images/halter-agent-loop/rings.png)

*The core can't be switched off. A new model needs a new profile and no new code. Additions stay off until a test shows they help.*

- The core is what the harness can't run without: the loop, the model adapters, two tools and the session record.
- The profile is a small settings file for one model. It names the model, its endpoint, its prices and its reasoning effort.
- Additions are features such as memory, tools from MCP servers, or sub-agents. Each one can be switched off, and switching it off is also how its effect gets measured.

Grading is always done by a separate program, so Halter never marks its own work.

Halter is built from the inside out, in ten stages.

![The ten stages: 1 the core (done), 2 cost, context and the terminal UI, 3 measuring, where the gate arrives, 4 the safety boundary, 5 profiles, 6 state, 7 extensions and memory, 8 long runs, 9 tested additions, 10 boards and publishing.](../../../assets/images/halter-agent-loop/stages.png)

*The first stage is done. Measuring comes third because every later part has to pass a test, and the test has to exist before those parts.*

The first stage had three goals, written down before any code. The example task gets solved. A session that was killed resumes from its record. Ten benchmark tasks run inside Harbor, after two checks on the tasks themselves. All three goals now pass.

## Choices made before any code

### Rust in one binary

Halter's core is written in Rust and ships as one program, `halter`, with nothing else to install. Three well-known harnesses moved their core to Rust. [Codex](https://github.com/openai/codex/discussions/1174) left TypeScript, [Goose](https://goose-docs.ai/blog/2024/12/06/previewing-goose-v10-beta) left Python, and GitHub moved the [Copilot runtime](https://github.blog/ai-and-ml/generative-ai/migrating-the-github-copilot-runtime-to-rust-using-copilot/) off TypeScript. Each gave install, memory or sandboxing as the reason, and none claimed a better score.

![Time to start: Rust 2 ms, Go 1 ms, Bun 102 ms, Node 162 ms, Python 1,512 ms. Memory: Rust 5 MB, Go 10 MB, Bun 49 MB, Node 77 MB, Python 113 MB.](../../../assets/images/halter-agent-loop/startup.png)

*Start-up time and memory, measured in a cloud container with each language's usual libraries loaded. A laptop will give different numbers.*

Launching one shell command took 0.8 to 1.7 ms in every language, which is tiny next to one model call. So the language affects the install, the start-up time and the memory, and it leaves the score alone. Go came a close second. Rust is harder to read and slower to build. Anthropic has no Rust SDK, so Halter's model adapters make their HTTP calls by hand.

Python stays at the edges. A small Python package holds the Harbor adapter and the eval tools, and it starts the `halter` program the way any script would.

The Rust code is split into three crates, Rust's word for a package. `halter-core` holds the loop, the record and the tools. `halter-models` holds the adapters, and `halter` is the command. `halter-core` has no HTTP library at all, so the compiler itself keeps provider details out of the loop.

### Two model API formats

Every model provider takes requests in some format, and three formats cover nearly all of them:

- Anthropic Messages, for Claude.
- OpenAI-compatible chat completions, the format most others copied. DeepSeek, Kimi, Qwen and local servers such as vLLM and llama.cpp use it.
- OpenAI's Responses API, which OpenAI's newest models need for tool calls.

Some providers offer a bridge from one format to another, and the bridges drop features an agent needs. Anthropic's own OpenAI-compatible endpoint [has no prompt caching and returns no thinking](https://platform.claude.com/docs/en/api/openai-sdk). DeepSeek's Anthropic-format endpoint ignores cache markers and accepts only `claude*` model names. So the first stage has one adapter for each of the first two formats, and the Responses adapter comes in stage 5. A router such as OpenRouter or LiteLLM is one more OpenAI-compatible endpoint. It works with Halter, and nothing in Halter depends on it.

### One record per session

Every session writes one file with a line per event. Every turn's request is rebuilt from that file and from nothing else, so a crash can't lose what the model was shown. Resume, audits and later evaluation all read the same file.

### The gate for changes

Run the same agent twice on the same tasks and the score moves, because models are random and some tasks are flaky. A change counts as an improvement only if it beats that noise. Halter's rule for this is called the gate, and it arrives in stage 3. It works in three steps:

- Run the old and new versions side by side, on the same model and the same held-out tasks. Held-out tasks are ones nobody looked at while designing the change.
- Average the tries on each task, then take new minus old for each task. Comparing each task with itself is what "paired" means, and it cancels out how hard each task is.
- Compute a 90% interval around the average difference. Keep the change only if the whole interval sits above zero. Any other result is "not proven".

![Three made-up results of the gate. Kept: the 90% interval of the paired difference lies wholly above zero. Not proven: the interval crosses zero. Not proven: the baseline run against itself, which should come back this way.](../../../assets/images/halter-agent-loop/gate.png)

*Made-up numbers. Before any real comparison, the baseline runs against itself. The gate should answer "not proven", and by chance it says "kept" about 1 time in 20.*

A simulation run for Halter's design tested 130 tasks at 3 tries each. The gate kept a real 5-point gain 46% of the time and a real 10-point gain 92% of the time. It kept a change that does nothing about 1 time in 20. The paired standard error follows Evan Miller's [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1).

Every experiment gets a folder in the repo with three files. `plan.toml` holds the hypothesis and the pass rule. It is merged before the run, so GitHub's merge time proves the rule came first. `result.json` is written by the eval tool and never by hand. `notes.md` says what happened. Failed experiments keep their folders too.

### Harbor and Terminal-Bench

A Terminal-Bench task has an instruction, a container to work in, and a set of tests. The tests run after the agent stops and write a reward: 1 for solved and 0 for not. [Harbor](https://github.com/harbor-framework/harbor) is the framework that starts those containers, runs an agent in them and collects the rewards. An agent plugs in through an adapter, a small Python class that tells Harbor how to install the agent and start it.

### A cheap open model for the first runs

The first runs use DeepSeek V4.1 Flash, an open-weight model, on DeepSeek's own API, because it costs little. [Vals](https://www.vals.ai/benchmarks/terminal-bench-4-1) measured $0.54 a trial for its October snapshot on Terminal-Bench 4.1, which has 66 tasks. A full gate run covers 130 tasks at 3 tries for both versions, which is 780 trials. That comes to roughly $420 on this model and about $11,400 on Claude Fable 5.2, in tokens alone.

## How it was built

A detailed design came first and was approved before any code was written. The stage was then built in five rounds, each a series of small pull requests.

![Stage 1 in five builds. Build 1, foundation: three crates, the record's lines, file and lock, the profile, prompt and run manifest. Build 2, talking to models: the model interface, a scripted test model, the Anthropic and OpenAI-compatible adapters. Build 3, the agent works: the shell tool with its watchdog, the edit tool, the context builder and caps, the loop. Build 4, usable from a terminal: halter run, halter resume, the crash test. Build 5, first measurement: the Harbor adapter, a seeded task draw, static Linux builds, the first experiment. 14 pull requests built the parts and 16 more fixed what reviews, CI and macOS found.](../../../assets/images/halter-agent-loop/builds.png)

*Five builds and 30 merged pull requests. Build 3 needed only the model interface from build 2, so the two ran side by side.*

Every pull request had to pass the same three checks:

- One check script runs formatting, lint, strict types and every test.
- Mutation testing. A tool called cargo-mutants changes the code in small ways, such as turning a `<` into `<=`, and lists every change the tests didn't catch. Each one gets a new test or a written reason it can't matter.
- A fresh code review, plus a security review for any change that runs commands, writes files or touches the network.

Two independent reviews also read all the merged code, one after build 1 and one after build 3. At the end of the stage Halter had about 17,700 lines of Rust with about 375 tests, and about 1,100 lines of Python with 44 tests. The tests use a scripted stand-in model and a clock they control, so none of them calls a real model, reaches the internet or sleeps.

## One turn of the loop

A turn is one pass round the loop. Halter rebuilds the request from the record and sends the whole conversation to the model. The model answers with text, tool calls or both. Halter runs each call, writes down the result, and starts the next turn. When a reply has no tool call, the prompt is done.

![One turn. Halter rebuilds the request from the record and writes turn_started with the request's hash. It sends the whole conversation and the tools to the model, which streams back text and tool calls. Halter writes the assistant message, writes tool_call_started before running each call, runs it, gets the exit code and output, and writes tool_call_finished. This repeats until a reply has no tool call.](../../../assets/images/halter-agent-loop/turn.png)

*The model never runs anything itself. Halter writes down each call before it runs it, so a crash halfway through leaves a trace.*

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

The loop has caps so a session can't run forever. By default `halter run` allows 150 turns and two hours, and a cost cap in dollars is optional. Halter checks the caps before each turn and before each model call. Every prompt ends with exactly one of ten reasons.

![Every prompt ends with exactly one of ten reasons, in four groups. The model says it is done: completed. A limit ran out: turn_cap, time_cap, cost_cap, cost_unknown. The model stopped short: refused, output_limit, context_full. Stopped from outside: cancelled, model_error. Completed only means the model stopped asking for tools.](../../../assets/images/halter-agent-loop/end-reasons.png)

*`cost_unknown` exists because a cost cap can't be kept when the server doesn't report token counts. Halter stops in that case.*

`completed` means the model thinks it's done. Whether the task is done is a separate question, and the benchmark results below show how far apart the two can be.

## The model adapters

The core works with plain messages and never sees a provider's format. The adapters translate in both directions.

![halter-core holds the loop, record and tools and has no HTTP library. It passes plain messages to halter-models, which has an Anthropic Messages adapter for Claude and an OpenAI-compatible adapter for DeepSeek, Kimi, Qwen, vLLM, llama.cpp and routers, both in stage 1. An OpenAI Responses adapter for OpenAI's GPT models comes in stage 5.](../../../assets/images/halter-agent-loop/adapters.png)

*Two adapters in the first stage and a third in stage 5. Each one also turns the provider's errors into plain values the loop can act on.*

Reasoning models want their earlier reasoning sent back. DeepSeek returns an error if a request that uses tools leaves out the earlier `reasoning_content`, and Claude expects its thinking blocks returned as they came. So each assistant message keeps the provider's raw reply next to Halter's plain version, and the adapter sends the raw one back on later turns. Both adapters passed a check against the live APIs. Claude Opus 5.5 accepted its thinking blocks sent back, and DeepSeek Flash accepted its `reasoning_content`. On DeepSeek's second call, 142 input tokens were new and 256 came from the cache.

## The session record

Every session writes one [JSON Lines](https://jsonlines.org/) file under `~/.halter/sessions`, with one JSON object per line. Line 0 holds everything needed to know what ran: the commit Halter was built from, the profile, the full system prompt and the tool definitions, each with a hash. After that there is one line per event, and each line points at its parent.

![The session record is one JSON line per event. Line 0, session_started, holds the build, the profile, the prompt and the tools. Each later line points at its parent. A last line with no newline or that is not JSON is cut off as a torn write. Whole JSON that breaks the format is refused, since a crash can't write that. Another schema version or an unknown field is refused by name.](../../../assets/images/halter-agent-loop/record.png)

*A crash can only damage the last line, so the last line is the only one Halter will cut.*

A trimmed piece of the test fixture, all made up, looks like this:

```json
{"seq":1,"parent":0,"type":"prompt_started","prompt":1,"text":"make the failing test in tests/test_dates.py pass"}
{"seq":2,"parent":1,"type":"turn_started","turn":1,"request_sha256":"22e79a64…"}
{"seq":3,"parent":2,"type":"assistant_message","turn":1,"stop":"tool_use","blocks":[{"type":"tool_call","id":"call_1","name":"shell","input":{"command":"cat src/dates.py"}}]}
{"seq":4,"parent":3,"type":"tool_call_started","call_id":"call_1","name":"shell"}
{"seq":5,"parent":4,"type":"tool_call_finished","call_id":"call_1","status":"completed","exit_code":0}
{"seq":16,"parent":15,"type":"prompt_ended","prompt":1,"reason":"completed"}
```

Each `turn_started` line stores a hash of the exact request that turn sent. The request is built from the record alone, so it can be rebuilt later and checked against that hash. A match proves the record holds what the model saw. Halter's tests run that check, and `halter resume` doesn't yet. A newer build that lays out requests differently could therefore resume an old session without noticing.

## Resuming after a crash

A process can be killed at any moment, including halfway through a command. `halter resume <ID>` picks a stopped session back up from its record.

![Resume after a crash. In the first run Halter writes tool_call_started for a shell command and dies, so nobody knows whether the command finished. halter resume opens the record, takes its lock and cuts a torn last line, finds each call with no result, writes its result as unknown without running it again, and starts the next turn, where the model reads that the result is unknown. The crash test stops Halter just before and just after each line of a sample session and resumes it; every time the session ends the same way and no command runs twice.](../../../assets/images/halter-agent-loop/resume.png)

*Halter never guesses whether an interrupted command ran. It tells the model that the result is unknown.*

Running the command again could do it twice, and skipping it could lose it. So Halter records the result as unknown and lets the model check. Codex writes "aborted" for the same case. An interrupted edit is easier, because the record holds the file's hash from before and after the edit, and Halter can tell whether it landed. `halter resume <ID> "<next prompt>"` also gives a finished session its next prompt, with the whole history before it.

## The shell and edit tools

The model gets two tools, `shell` and `edit`.

- `shell` runs a command with bash in the project's root folder. Each call is a fresh shell, so a `cd` doesn't carry over. The time limit is 120 seconds unless the model asks for more, up to an hour. Output longer than 16 KB is cut in the middle, keeping the first and last 8 KB.
- `edit` replaces one exact piece of text, which must appear in the file exactly once, or creates a new file.

Most of the code in `shell` exists to stop commands. A command can start child processes, and all of them have to die on a timeout, on a cancel, and when Halter itself is killed. A job started with `&` is the one exception once its command has finished. Halter leaves it running, so the model can start a server in one call and use it in the next.

![halter starts each command in its own process group: bash, its child processes, and anything started with &. A watchdog, a tiny bash script, holds a pipe from halter that closes if halter dies, and then kills the whole group. bash waits on a pipe until the watchdog has started, so no command runs unwatched. A job started with & is left running once bash exits. On a timeout or cancel, halter sends the group SIGTERM, then SIGKILL two seconds later, and SIGKILL again after bash exits.](../../../assets/images/halter-agent-loop/watchdog.png)

*A process group lets one signal reach the command and everything it started. The watchdog covers the case where Halter dies too fast to clean up.*

## What broke and how it was fixed

The reviews, CI and the macOS test machine found real problems. Each one got a test that failed first, and then a fix.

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

Finding the macOS kill bug took four pull requests. After the shell tool landed, session tests that stop a running `sleep 30` hung on the macOS machine, about 4 of 6 per run. They never hung on Linux, even with bash 3.2 built from source, the version macOS ships. One theory was that the macOS runner ignored SIGTERM, and a test showed it was wrong. The next step made each hanging test report every process still alive. The report showed the `sleep 30` still running, adopted by the system, still in the command's group, and holding the output pipe open. On macOS, a kill sent to a whole group can miss a child that is being forked at that instant. bash 3.2 forks its last command, while bash 5 replaces itself with it. Halter now sends the group a second kill once bash has exited.

## Running Halter on Terminal-Bench

The Harbor adapter is about 300 lines of Python.

![Harbor, on the host, starts the task's container and runs the adapter. The adapter uploads a static Linux halter, CA certificates and the profile into /installed-agent, and runs halter with the task's instruction on stdin. halter writes its session record under /logs/agent, and the adapter reads tokens, cost and the end reason back. The task's own tests run after halter stops and write a reward of 1 or 0. On Harbor's timeout the adapter sends SIGTERM, so the record closes as cancelled.](../../../assets/images/halter-agent-loop/harbor.png)

*The binary is built as a static Linux program, so it runs in any task's container without installing anything.*

The adapter uploads the `halter` binary, the profile and a set of CA certificates. A bare container may have no certificates, and without them Halter can't open an HTTPS connection to the model. The task's instruction goes in on stdin. Halter's end reasons map onto Harbor's error types, so a provider outage stays out of the score while a turn cap still gets graded. Tokens and cost flow from the record into Harbor's results.

The ten tasks were drawn from Terminal-Bench 4.1.0 with a fixed seed before any run, leaving out tasks that need a GPU. A fixed draw means nobody could pick easy tasks after seeing results.

### Checking the tasks

A benchmark task can be broken in two ways that make any score on it meaningless. The grader can pass a run that did nothing, or the task can't be solved as graded. The [Agentic Benchmark Checklist](https://arxiv.org/abs/2507.02825), built from problems found in widely used agent benchmarks, covers both. Harbor has two built-in agents that test for them, and neither calls a model.

![Two checks on every task before any model call. The nop agent does nothing and must score 0; if it passes, the grader rewards no work. The oracle agent runs the task's own solution and must score 1; if it fails, the task can't be solved as graded. Fourteen tasks were drawn with a fixed seed until ten passed both. Four failed a check and were swapped: interleaved-vigenere, layout-config-recreation, mvcc-lsm-compaction and distributed-dedup.](../../../assets/images/halter-agent-loop/task-checks.png)

*14 tasks were tried to find 10 that passed both checks.*

Three of the first ten failed a check, and so did the first replacement:

| Task | nop | oracle | What went wrong |
|---|---|---|---|
| interleaved-vigenere | 0 | 0 | One of 6 tests hit a 60 second timeout on the reference solution |
| layout-config-recreation | 0 | error | The reference solution exited with code 1 |
| mvcc-lsm-compaction | timeout | timeout | The grader compiles C++ and couldn't finish in 900 seconds |
| distributed-dedup | no reward | no reward | The grader never wrote a reward |

The mvcc grader times out even on untouched work. A failed attempt there would be filed as an infrastructure error and dropped from the average, and the pass rate would look better than it is.

### The smoke run

A smoke run is a small first run that checks the whole pipeline works before anything gets measured. Before it, Harbor's hello-world task was solved in 24 seconds with 2,961 input and 485 output tokens, for $0.0009.

The [plan](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/plan.toml) was merged before the run. It allowed one try per task, two trials at a time, and at most an hour and $2 per task. The run passes when every trial ends with one of Halter's end reasons, every line of every record fits the record's schema, and Harbor shows tokens and cost for every trial. The number of solved tasks is written down and left out of the pass rule, because ten tries can't measure it.

The run passed that rule in 1 hour 10 minutes, with 0 errors.

![The ten trials of the smoke run. Solved: atrx-vep-crispr and production-planning. Said it was done but scored 0: seven tasks. Hit the 150-turn cap and scored 0: pretrain-shard-corruption.](../../../assets/images/halter-agent-loop/smoke-outcomes.png)

*2 tasks solved, 7 that said they were done and weren't, and 1 that ran out of turns.*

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

Seven trials ended `completed` and scored 0. In each one the model decided it was done, and nothing in Halter checked its work before it stopped. The system prompt asks the model to run the tests after a change, and nothing makes sure it did.

### What the run cost

The run used 64.4 million input tokens and 1.06 million output tokens. The profile counts cost at DeepSeek's peak prices so the cost cap can never under-count. At those prices the run came to $1.86. DeepSeek billed $0.93, half that, because the run fell in off-peak hours.

![Input tokens per trial, in millions: pretrain-shard-corruption 37.10, glycan-ms2-elucidation 5.74, ontology-kg-querying 5.74, risk-scorer-replay 5.19, atrx-vep-crispr 4.18, vllm-deepseek-streaming 2.57, production-planning 1.51, wal-recovery-ordering 1.32, gsea-proteomics 0.88, bun-sourcemap-leak 0.20.](../../../assets/images/halter-agent-loop/smoke-tokens.png)

*One task used more input than the other nine together.*

pretrain-shard-corruption hit the 150-turn cap and used 37.1 million input tokens on its own, about 250 thousand a turn on average. Input grows that fast because every turn resends the whole conversation so far.

![An illustration with made-up sizes. Each turn sends the whole conversation. Everything except what is new since the last turn is a cache hit at $0.006 per million tokens; the new part costs $0.30 per million at peak prices. The conversation grows every turn, so later turns send more.](../../../assets/images/halter-agent-loop/caching.png)

*Each turn resends everything before it. Only the newest part is new to the provider.*

Prompt caching keeps this affordable. The provider keeps the start of a recent request. When the next request starts with exactly the same text, that part is charged as a cache hit, here at a fiftieth of the normal input price. Halter only ever appends to the conversation, so everything except the newest part of each turn is a hit. Working back from the totals, about 99 of every 100 input tokens were cache hits.

![Cost of the whole smoke run: $20.61 with no cache at all, $1.86 with the cache at peak prices, and $0.93 billed because the run fell in off-peak hours.](../../../assets/images/halter-agent-loop/cost.png)

*Without the cache, the same run would have cost eleven times as much.*

### What the run can't show

Two solved tasks out of ten, on one try each, say almost nothing about how good Halter is.

![2 of 10 solved is 20%, with a 95% Wilson interval from about 6% to 51%.](../../../assets/images/halter-agent-loop/interval.png)

*With ten tries, a true solve rate anywhere from about 6% to 51% could easily give 2 of 10.*

That range is a 95% [Wilson interval](https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval). The run does show that the pipeline works end to end, that every record closed cleanly, and what a session costs. Measuring how good Halter is takes the stage 3 gate and hundreds of trials.

The record also doesn't say which DeepSeek snapshot answered. `deepseek-flash` is an alias that moves to each new snapshot, so a later run may get a different model under the same name. A comparison of two Halter versions will need both to call the same dated snapshot.

## What it doesn't do yet

Commands run with the user's own permissions, because the sandbox comes in stage 4. There is no terminal UI and no live cost meter yet, and nothing limits how much one tool result adds to the conversation. `halter resume` doesn't check the stored request hashes, and the record doesn't name the model snapshot that answered. Nothing checks the model's work before it reports `completed`.

## What's next

Stage 2 covers cost, context and the terminal UI. It limits how much tool output goes into the conversation, without breaking the cache hits the run above depended on. It also adds a live cost meter and a full-screen view of a running session. The seven false reports of `completed` are the target of stage 8's outside check, which runs the task's own tests before a session may say it finished.

## Read next

1. [HarnessTax](https://alphaxiv.org/abs/2612.05657), the study behind the finding that the harness moves cost much more than score.
2. [Establishing Best Practices for Building Rigorous Agentic Benchmarks](https://arxiv.org/abs/2507.02825), the paper behind the nop and oracle checks, with a checklist for spotting broken tasks and graders.
3. [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1), on why paired differences beat comparing two scores.
4. [The smoke run's notes](https://github.com/halter-harness/halter/blob/main/experiments/2026-12-15-first-smoke-run/notes.md), with the task checks and per-trial numbers, and the [experiments folder](https://github.com/halter-harness/halter/tree/main/experiments) with the rules every later experiment follows.
