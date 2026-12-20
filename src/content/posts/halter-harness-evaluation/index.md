---
title: "Building harness evaluation"
description: "How Halter compares two harnesses on 67 coding tasks, how often its rule is fooled by noise, and what it found against mini-swe-agent."
date: 2026-12-20
draft: true
tags: ["Halter", "evals", "cost"]
---

## What a comparison needs

A harness change is worth keeping only if it makes the agent solve more tasks or spend less. [Halter](https://github.com/halter-harness/halter) tests that by running the old and new versions on the same tasks with the same model. The two versions are called the baseline and the candidate, and each one is an arm of the comparison.

One run of each arm can't settle it. Models are random, so the same build solves a task on one try and fails it on the next. The task set has to be fixed before the run, the arms have to run under the same conditions, and the rule that reads the result has to be chosen before anyone sees a number.

![A comparison passes through five parts, top to bottom. Task pool: 202 tasks, each checked twice with an agent that does nothing and one that runs the reference solution; 9 removed, the rest split. Plan: merged before the run, naming both arms, the model, the split, tries per task and what the change claims to improve. Job files: one Harbor job per benchmark with both arms in each. Batch on a rented server: runs the jobs, uploads them to Harbor Hub, then deletes the server. halter-result: checks every trial against the plan, applies the decision rule and writes result.json.](../../../assets/images/halter-harness-evaluation/parts.png)

*Each part fixes one thing before the next one runs.*

Halter's comparisons run on [Harbor](https://github.com/harbor-framework/harbor), which starts a container for each task, runs an agent in it and then runs the task's hidden tests to score the work 1 or 0. One attempt at one task is a trial. [The first article](/posts/halter-agent-loop/) describes how Halter plugs into Harbor.

## The task pool

The pool holds 202 tasks from two benchmarks. [Terminal-Bench 2.1](https://www.tbench.ai/) has 89 tasks done in a terminal, from training a model to configuring a server. [DeepSWE 1.1](https://raw.githubusercontent.com/datacurve-ai/deep-swe/main/README.md) has 113 feature tasks in open-source repositories, in TypeScript, Go, Python, JavaScript and Rust. A DeepSWE task runs with the network sealed except for the model's API, and its grader applies the agent's commits to a clean copy of the repository and runs the tests there.

Every task was checked before any model ran on it. Harbor has two agents for this. One does nothing, so its work must score 0. The other runs the task's reference solution, so it must score 1. Each ran twice on each task, 808 trials in all, and 9 tasks failed:

| Task | Check failed | Why |
|---|---|---|
| largest-eigenval | Doing nothing scored 1 once | The grader passed work left undone |
| build-cython-ext | Reference scored 0 twice | The repository's own tests fail after the reference solution |
| portfolio-optimization | Reference scored 0 twice | The speed test wants 1.2x, and the solution reached 0.96x on the server |
| qemu-startup | Reference scored 0 twice | The grader asks Debian 11 for package versions it no longer serves |
| qemu-alpine-ssh | Reference scored 0 twice | The same missing Debian 11 packages |
| git-multibranch | Reference ended with an error twice | The solution calls `tmux`, which the image lacks |
| mcmc-sampling-stan | Reference ended with an error twice | The solution loads the R package `rstan`, which the image lacks |
| protein-assembly | Reference ended with an error twice | The solution's DNA optimizer can't meet its own constraint and writes no output |
| eicrud-keyset-pagination-cursor | Reference scored 0 twice | 0 of 14 target tests pass after the reference solution |

The two qemu tasks depend on the date: they passed when they were written and fail since Debian stopped serving those packages. The 9 tasks are removed, with their reasons, in the split file described below.

## The two splits

A change tried on the same tasks it is judged on can look better than it is. So the 193 tasks that passed both checks are split once into two sets. The development split, 67 tasks, is where a change is tried as often as needed. The held-out split, 126 tasks, is run only to confirm a change that already did well on the development split.

| Benchmark | Development | Held-out | Removed |
|---|---|---|---|
| Terminal-Bench 2.1 | 27 | 54 | 8 |
| DeepSWE 1.1 | 40 | 72 | 1 |

Tasks that share material always land in the same split. Every DeepSWE task from one repository is one project. Terminal-Bench has no repositories, so a committed file lists 8 families of tasks built on the same files, such as two tasks that attack the same FEAL cipher, one in Python and one in C. A lesson learned on one task of a family can't help with its twin on the other side.

The split was drawn with a seed taken from the hash of the task checks' plan, so it was fixed before anyone saw a model's results. The file stores each task's content hash, and every result stores the split file's hash.

## Writing the plan first

Each comparison starts as a plan file, merged into the repository before the run. It names the two arms, the model, the split, the tries per task, the cost cap and what the change claims to improve: the score or the cost. This is the plan for the run against mini-swe-agent, shortened:

```toml
change = "The harness: mini-swe-agent as the baseline, Halter as the candidate."
claim = "score"
tries_per_task = 2

[baseline]
kind = "reference"
agent = "mini-swe-agent"
version = "2.4.6"
model = "deepseek/deepseek-flash"

[candidate]
kind = "halter"
commit = "787bad6da81280acbfd2a6bef877db3ab07d5c9b"
profile = "harbor/deepseek-flash.toml"

[tasks]
split_file = "splits/harness-board-2026-12.json"
split = "dev"
```

The merge time on GitHub shows the plan came first. The result stores the plan's SHA-256 hash, and the repository's checks fail if the plan changes after a result exists. Every random draw in the result, such as the bootstrap below, takes its seed from that hash.

## Running both arms in one job

`halter-plan-jobs` turns a plan into Harbor job files: one job per benchmark, with both arms in each. The two arms' tries of a task start side by side on the same server, so a slow hour at the model's API or a busy machine falls on both arms.

Each trial ends in one of four ways, set by a table of every error Harbor can report:

- graded: the grader's score counts, whether the agent finished or not;
- failed: the agent's work counts as 0, whatever the grader wrote;
- lost: the try says nothing about the harness, such as an image that failed to download, and leaves both the solved count and the total;
- unfinished: the job was stopped before the trial ran.

A trial that ends with an error missing from the table makes the result refuse to count until someone adds it. A run is void when more than 1 in 20 of an arm's tries were lost.

A grader that runs out of time counts as a failed try. One DeepSWE task, pwntools-tube-multiplexing, ran its grader into the 30-minute limit 10 times across the runs below, on the work of both harnesses. On the reference solution the same grader finished in under 30 seconds, so the agent's code hangs the tests, and the timeout is the agent's fail.

## The decision rule

`halter-result` reads the finished jobs and checks each trial against the plan: the planned task with the split file's hash, the planned arm and number of tries, and for Halter a session record naming the plan's commit and profile. It then gives each task one number per arm, its solved tries over its graded tries, and takes the candidate's number minus the baseline's. The estimate is the mean of those differences over tasks, in percentage points. Taking the difference task by task cancels out how hard each task is.

The rules run in a fixed order, and the result names the one that decided:

1. Vetoed, when the candidate lost at least 2 points more of its tries than the baseline and the 90% interval of that difference lies above 0.
2. Keep, for a plan that claims a better score, when the lower edges of two 90% intervals are both above 0.
3. Keep for cost, for a plan that claims a lower cost, when the 90% interval of the difference in cost per solve lies below 0 and the score estimate is no more than 2 points down.
4. Not proven, otherwise.

The two intervals in the keep rule answer different doubts. The paired t interval comes from the spread of the per-task differences, as in Evan Miller's [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1). The bootstrap interval redraws whole projects with replacement 10,000 times, so tasks from one repository rise and fall together, as they do in real runs. Only the rule for the plan's own claim applies. With both rules open to every run, a change that does nothing would be kept more often than the 90% level allows.

A keep rule at 90% should keep a change that does nothing about 1 time in 20. A run of one build against itself tests that. When both arms are the same build, the tries of a task can be dealt into the two arms in any way. The relabelling check deals them at random 2,000 times and applies the keep rule to each deal. It should keep 3% to 7% of the deals.

## Batches on a rented server

The trials run in Docker on a server rented by the hour. A DeepSWE trial takes 2 CPUs and 8 GB, and one job runs 12 trials at a time. `run-batch.sh` builds Halter, downloads the tasks and runs each job of each plan in turn, then resumes each job once to run any lost try again.

The batch ends with `halter-end-batch`, which uploads every job privately to Harbor Hub, Harbor's hosted store of jobs, and then deletes the server. It deletes the server only when every upload worked, since the server holds the only other copy. A timer set for the hours the batch was given runs the same command if the batch hangs.

An agent's log can echo the API key it was given. So before the upload, `halter-end-batch` replaces each key it was handed with `<key>` in every job file. It then searches every file again, including packed archives and file names, and keeps the server when a key is still found.

A health command counts each job's trials by how they ended, against the same error table. It reports a problem when a trial can't be counted, when more than 1 in 40 of a job's trials were lost, or when 10 trials ended and none passed.

## Checking the tasks

The 808 checking trials ran on one rented server with 32 vCPUs and 128 GB of memory, 12 trials at a time, in under 2 hours. No model was called, and the server cost $3.67, setup and uploads included.

| Benchmark | Agent | Tries | Scored 1 | Scored 0 |
|---|---|---|---|---|
| Terminal-Bench 2.1 | does nothing | 178 | 1 | 177 |
| Terminal-Bench 2.1 | reference solution | 178 | 166 | 12 |
| DeepSWE 1.1 | does nothing | 226 | 0 | 226 |
| DeepSWE 1.1 | reference solution | 226 | 224 | 2 |

Before the checks, one DeepSWE reference trial confirmed that the sealed network works on the server. It scored 1.

A pilot then ran both comparisons below at a small size, 32 trials in all, to test the path from plan to result. It found the grader hang on pwntools-tube-multiplexing. It also found that Phoenix, a trace viewer the batch ran beside the jobs, turns on logins by default, which failed every job before any model call.

## Halter against itself

The same Halter build and profile ran as both arms, three tries each, on all 67 development tasks: 402 trials on DeepSeek's `deepseek-flash` through DeepSeek's own API. The run took 4 hours 16 minutes, and no try was lost.

| Benchmark | Tasks | Baseline solved | Candidate solved |
|---|---|---|---|
| Terminal-Bench 2.1 | 27 | 69 of 81 (85.2%) | 72 of 81 (88.9%) |
| DeepSWE 1.1 | 40 | 81 of 120 (67.5%) | 89 of 120 (74.2%) |
| Both | 67 | 74.6% | 80.1% |

The difference is 5.5 points, with a 90% paired t interval of 0.5 to 10.4 and a bootstrap interval of 0.5 to 10.2. Both lower edges are above 0, so the rule says keep. The arms are the same build, so this keep is false.

The relabelling check kept 5.3% of its 2,000 deals, inside the planned 3% to 7%. The rule keeps a change that does nothing about as often as it should, and this run landed on the wrong side of it. The result marks the keep as worth a confirm, and a held-out run of 126 tasks is the step that would catch it.

![The difference in solve rate, candidate minus baseline, with the 90% paired t interval. Halter against itself, 3 tries per task: Terminal-Bench 27 tasks, +3.7 points, interval -0.9 to +8.3; DeepSWE 40 tasks, +6.7, interval -1.2 to +14.5; both, 67 tasks, +5.5, interval +0.5 to +10.4, the only interval that clears zero. Halter against mini-swe-agent, 2 tries per task: Terminal-Bench, -7.4, interval -17.3 to +2.5; DeepSWE, +3.8, interval -6.0 to +13.5; both, -0.7, interval -7.7 to +6.2.](../../../assets/images/halter-harness-evaluation/difference.png)

*Only the run of Halter against itself cleared zero, and it compared a build with itself.*

The run also shows how much one build disagrees with itself. With three tries each, the arms' solved counts differed on 5 of 27 Terminal-Bench tasks and 17 of 40 DeepSWE tasks. A task was solved on every try 55% of the time for one arm and 67% for the other, and solved at least once 91% of the time for each. At this size the paired t interval is about 10 points wide.

## Halter against mini-swe-agent

[mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent) is an agent of about 100 lines of Python from the team behind SWE-bench. It has one tool, bash, and sends the model its whole history on every step. It is the harness behind the DeepSWE leaderboard.

mini-swe-agent 2.4.6 was the baseline and Halter the candidate, on the same model, two tries each on all 67 development tasks: 268 trials. Halter was the build from the run above. The run took 4 hours 54 minutes, and no try was lost.

| Benchmark | Tasks | mini-swe-agent solved | Halter solved |
|---|---|---|---|
| Terminal-Bench 2.1 | 27 | 50 of 54 (92.6%) | 46 of 54 (85.2%) |
| DeepSWE 1.1 | 40 | 58 of 80 (72.5%) | 61 of 80 (76.3%) |
| Both | 67 | 80.6% | 79.9% |

The difference is −0.7 points, with a 90% paired t interval of −7.7 to 6.2. No rule fired, so the result is not proven. The plan claimed Halter would solve more, and the run doesn't show it. On this model the two harnesses score the same, within about 7 points either way.

The arms' solved counts differed on 7 of 27 Terminal-Bench tasks and 12 of 40 DeepSWE tasks. Neither harness solved 3 tasks. mini-swe-agent solved 2 tasks on both tries that Halter solved on neither.

## How the score compares

The published numbers come from the whole benchmarks. The runs above used only the development split, with the 9 broken tasks removed, so they don't line up exactly.

On [Vals' Terminal-Bench 2.1 board](https://vals.ai/benchmarks/terminal-bench-2-1), DeepSeek V4.1 Flash scores 74.53% on all 89 tasks with the Terminus 2 harness. On the 27 development tasks, Halter solved 85.2% and mini-swe-agent 92.6%. The development tasks may be easier than the whole set, and with 27 tasks this can't say more. The same development tasks are close to solved for this model, so most of the room for a harness change to show is on DeepSWE.

On [LLM Stats' DeepSWE 1.1 board](https://llm-stats.com/benchmarks/deepswe-1.1), DeepSeek-V4.1-Flash is listed at 74.2%, run with mini-swe-agent, and the snapshot DeepSeek-V4.1-Flash-1017 at 77.0%. The page says most of its results are reported by the model makers. On the 40 development tasks, mini-swe-agent solved 72.5% and Halter 76.3% with the snapshot DeepSeek-V4.1-Flash-1214.

## Where Halter failed

Halter ended 131 of its 134 tries by saying the task was done, and 3 at its 150-turn cap. Of the 131 tries it called done, 18.3% failed the grader. mini-swe-agent solved two tasks on both tries that Halter solved on neither, and they failed for different reasons.

The DeepSWE task scriggo-method-declarations asks for method declarations in Scriggo, a Go interpreter, and ends: "Please work on this in a new branch from main and commit everything when you are done." The grader builds its patch from commits only:

```sh
git diff --binary 11703bb5e02cca28d08fe83ac9a4bdd2e087235e HEAD > /logs/artifacts/model.patch
```

Both of Halter's tries hit the turn cap after about 15 minutes, while still testing edge cases in a scratch test file, and neither had committed. Both patches were empty, so all 48 target tests failed with Scriggo's original error: "method declarations are not supported in this release of Scriggo". mini-swe-agent ran with no step limit. Its two tries took 296 and 274 steps and 30 and 27 minutes, committed, and passed all 48 tests. The third Halter try that hit the cap, on wasmi-trap-coredumps, also ended with an empty patch.

The Terminal-Bench task mteb-retrieve asks for the document with the 5th highest cosine similarity to a query, using a named embedding model loaded and encoded through the `mteb` package. The grader expects "MTEB: Massive Text Embedding Benchmark". Both Halter tries encoded the query without the model's registered query prompt and wrote "HumanEval: Benchmarking Python code generation via functional examples". The first try noticed the other reading in its summary:

> noted that if the model's registered Chinese query prompt were prepended the 5th would instead be MTEB

The task names the package but not the prompt, so it allowed Halter's choice. This failure says nothing about the harness.

## What the run cost

DeepSeek charges half price outside its weekday peak hours. The run against mini-swe-agent fell on a Sunday, so it was all off-peak. `halter-result` prices both arms from their tokens at the peak price, so these costs are half of what the result file shows.

| Arm | Model cost | Per solve | Cached input | Uncached input | Output |
|---|---|---|---|---|---|
| mini-swe-agent | $13.02 | $0.121 | 1,355 M | 11.7 M | 12.0 M |
| Halter | $6.78 | $0.063 | 521 M | 6.8 M | 7.0 M |

Halter's cost per solve was lower by $0.09 to $0.14 at peak price, a 90% bootstrap interval well clear of 0. It was about half of mini-swe-agent's on both benchmarks.

![Model cost per solved try at DeepSeek's off-peak price. Terminal-Bench: mini-swe-agent $0.056, Halter $0.030. DeepSWE: mini-swe-agent $0.176, Halter $0.088. Both benchmarks: mini-swe-agent $0.121, Halter $0.063.](../../../assets/images/halter-harness-evaluation/cost.png)

*Halter solved the same share for about half the cost on both benchmarks.*

mini-swe-agent read 2.6 times as many cached tokens. On DeepSWE it made 92.9 model calls per trial against Halter's 57.5, and its mean request held 159,516 tokens against 100,865. On Terminal-Bench the ratios were about the same: 40.2 calls against 24.1, and 83,584 tokens per request against 49,108. Neither harness cleared old output in these runs, so the gap comes from more steps, each one resending a longer history.

The run of Halter against itself cost about $31. Part of it ran in DeepSeek's 01:00 to 04:00 UTC peak, which made it about half again as expensive as an off-peak run. On weekdays a batch of that size fits off-peak only if it starts between 10:00 and 20:30 UTC.

## Running the batches

Neither comparison lost a try, but the run against mini-swe-agent hit five failures on the way:

| What broke | Cause | Fix |
|---|---|---|
| Every Terminal-Bench trial of the first start failed at its first model call | The API key given to the batch was refused, and nothing tested it before the first trial | A two-trial batch runs before every long one |
| Phoenix's Harbor plugin stopped the Terminal-Bench job, and about 11 running trials ended unfinished | The plugin raises an error when a trace it holds doesn't match a finished trial, and Harbor ends the job on a plugin error | Batches run without the plugin. Traces stay in the job files and on Harbor Hub |
| 147 of 160 DeepSWE trials failed to start | A rerun of the cut-off trials ran beside the DeepSWE job, and with the crash's leftover networks the two jobs used up Docker's default pool of about 30 networks | Server setup gives Docker about 1,000 networks, and no job runs beside a batch |
| `halter-end-batch` refused the upload | mini-swe-agent runs inside the sandbox with the key in its environment, and one trial's log printed it | The key is swapped for `<key>` before the search |
| Harbor Hub took all 160 DeepSWE trials but failed to build the job's archive, with status 546 | Hub's archive worker hits a resource limit on large jobs; the 240-trial DeepSWE job of the earlier run failed the same way | Not fixed. Each trial was downloaded from Hub on its own |

The network failure was hidden for most of an hour by checks that couldn't see it. One check counted errors only in the Terminal-Bench folder and found 5. Another read plugin errors and a log tail, and counted no trial results. Both reported the batch as running normally while 147 DeepSWE trials failed. A count of every job's trials by how they ended showed the failures at once, and that count is the health command described above.

Halter keeps its own key out of the commands it runs, so its logs held no key. The key still reaches mini-swe-agent's sandbox, and the model provider sees it in the transcript.

## What the runs taught

| Finding | Change |
|---|---|
| The keep rule kept a build against itself, and the relabelling check kept 5.3% of deals | The rule stays as it is. A development keep is confirmed on the held-out split before it counts |
| A grader timeout on one task came from the agent's code | A grader timeout counts as a failed try and is not run again |
| All 3 of Halter's tries that hit the turn cap on DeepSWE had committed nothing, so they graded as empty | None yet. What Halter does near the turn cap is a candidate for a measured change |
| mini-swe-agent read 2.6 times the cached tokens for the same score | Cost per solve is reported in every comparison, beside the score |
| Terminal-Bench's development tasks are near their ceiling for this model | A change's effect is read mostly from DeepSWE |
| A batch that crossed DeepSeek's peak cost about half again as much | Weekday batches start between 10:00 and 20:30 UTC |

## Measuring a change

A change to Halter starts with a plan that claims a better score or a lower cost. It runs on the 67 development tasks, as often as needed, and the result says whether it is worth a confirm: yes unless it was vetoed or its estimate points the wrong way. A confirm runs all 126 held-out tasks, and only a keep there lets the change in.

At three tries per task, a development run is 402 trials. The run of Halter against itself would have cost about $20 of model calls had it all run off-peak. A confirm on the held-out split is about twice that size.

## What it doesn't do yet

Every number here comes from one model, `deepseek-flash`, on the development split. No held-out confirm has run. The batch reports a problem only when someone runs the health command, and it doesn't stop itself on one. A reference agent still holds the model key inside its sandbox, and a large DeepSWE job still can't be archived on Harbor Hub.

## What's next

Next, the same rule measures Halter's settings for each model, starting with open-weight models other than DeepSeek's.

## Read next

1. [Adding Error Bars to Evals](https://arxiv.org/html/2411.00640v1), Evan Miller's case for paired intervals over a single score.
2. [mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent), the baseline harness in the comparison above.
3. [DeepSWE](https://raw.githubusercontent.com/datacurve-ai/deep-swe/main/README.md), the benchmark's description of its tasks and grading.
4. [Harbor](https://github.com/harbor-framework/harbor), the framework that runs the tasks and grades them.
