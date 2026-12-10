# Hostability assessment

Assess against the facts below, measured from the upstream source. Numbers are
the platform's current limits; the bundled `scripts/limits.mjs` holds the same
values and `scripts/check-benchmark.mjs` enforces them.

## What Trunchbull runs

Each case is one isolated **trial**: a model gets a prompt (plus optional
system prompt, attachments and tools), produces a final answer, and an
evaluator scores it from 0 to 1. Two Repository types cover benchmarks:

- **Benchmark** (`benchmark.config.ts`): prompt → answer, optionally with
  tools the model calls. Graded by a built-in evaluator, an `evaluate()`
  function, or a grader container.
- **Agent tasks / Harbor** (`task.toml` per task): the model works as an agent
  in a fresh Linux sandbox and `tests/test.sh` verifies the result.

Multi-agent or stateful environments where several models act together are
**Simulator** Repositories (`simulation.config.ts`, the `@trunchbull/simulation`
SDK); treat a port there as a separate, larger project
(https://trunchbull.dev/docs/evals/simulation-evals).

## Hard limits

| Area | Limit |
| --- | --- |
| Cases per release | 25,000 |
| Prompt | 1–50,000 characters after trimming; system prompt up to 50,000 |
| Case ID | lowercase `[a-z0-9][a-z0-9._-]*`, up to 120 characters, unique across the release |
| Attachments | PDF, PNG, JPEG, GIF or WebP only, stored as protected files; 8 per case; 10 MB each; 20 MB per case; 25,000 files and 2 GB per release |
| Transformers | 1–16 sources, 50 MB each, 200 MB per Repository; run twice and must be deterministic |
| `evaluate()` function | no network, no secrets, 5 s deadline, 1 s CPU per call, result ≤ 64 KB, no state between calls |
| Grader container | up to 4 per Repository; build context ≤ 100 MB and 100,000 regular files; built for linux/amd64; **no internet** at run time; request ≤ 8 MB; response ≤ 64 KB (details ≤ 32 KB); 60 s per attempt, up to 3 attempts; inline attachments ≤ 4.5 MB per case; stateless |
| Scores and metrics | every score and declared metric is a number from 0 to 1 |
| Trial time | 5 minutes per trial unless the config declares settings profiles; at most 23 hours |
| Git | 32 MiB per file, 64 MiB and 50,000 objects per push, 1 GB per Repository |
| Protected files | 10 MB each; owner and admins only; never in public mirrors |

## Sandbox (Harbor) limits

| Requirement | Supported |
| --- | --- |
| OS | Linux only |
| Resources | 0.25–4 CPUs, 256 MB–12,288 MB memory, up to 20,480 MB storage; no GPU or TPU |
| Image | a fully qualified `docker.io/...@sha256:<digest>` reference (tags are mapped to digests in `trunchbull.harbor-images.json`), **or** an `environment/Dockerfile` context |
| Dockerfile contexts | partly supported: built once when the release is published (≤ 100 MB, regular unprotected files only); those cases do not run on self-hosted runners |
| Network | open by default; `allow_internet = false` blocks everything including DNS; `allowed_domains` / `allowed_cidrs` (≤ 100 entries, IPv4 CIDRs, TLS-by-SNI for domains) |
| Verifier | `tests/test.sh` in the same sandbox; embedded task files ≤ 12 MB each |
| Not supported | Docker Compose (multi-container), separate verifier environments, multi-step tasks, environment-managed MCP servers, Windows/macOS |
| Lifetime | every trial attempt gets a brand-new sandbox, destroyed afterwards; nothing persists across trials |

## Things that commonly make a benchmark not hostable

- **LLM-as-judge grading.** Evaluators and graders have no network and no model
  access, so a benchmark scored by a judge model (MT-Bench, AlpacaEval, most
  open-ended rubric grading) cannot be ported faithfully today.
- **Log-probability scoring.** Trials see generated text only. A benchmark
  scored by comparing answer likelihoods must be reformulated as generative
  multiple choice; that is a caveat, and the README must say so.
- **Prompts over 50,000 characters** (long-context suites), or documents that
  are not PDF or image files.
- **Grading that needs the internet**, a GPU, more than 60 s per answer, or
  shared state across cases.
- **Multi-container, GPU or non-Linux environments**, or environment-provided
  MCP servers.
- **More than 25,000 cases** in the intended release.
- **Unclear or non-redistributable licences.** Publishing makes the Repository
  public. Private cases stay private, but public samples and, with
  `"publicSource": "full"`, the whole source become public mirrors.

## Verdict rubric

- **Hostable**: every intended case fits, the upstream scoring logic runs as a
  built-in evaluator, an `evaluate()` function, a grader container or a Harbor
  verifier, and the licence allows redistribution.
- **Hostable with caveats**: a faithful port exists but something is excluded or
  reformulated. Typical caveats: one split only (for example the test labels
  are hidden), a minority of cases over a limit and excluded, log-probability
  scoring reformulated as generation, a task image built from a Dockerfile
  (no self-hosted runners), licence that allows hosting but needs attribution.
  Quantify each caveat (cases affected, share of the benchmark).
- **Not hostable yet**: excluding what does not fit would change what the
  benchmark measures (most cases over the prompt limit, judge-model scoring,
  GPU environments, required internet in grading). Say what platform change
  would unblock it. Do not build a misleading subset unless the user asks for
  one, and then name it as a subset, not the benchmark.

## Gather these facts

1. Upstream URL, exact commit or dataset revision, licence and citation.
2. Splits and the case count of each; which splits have public labels.
3. Prompt construction: the exact template, few-shot examples, the longest
   rendered prompt in characters.
4. Inputs other than text: files, images, documents, repositories, and their
   formats and sizes.
5. How the agent acts: single answer, tool calls, shell in an environment.
6. How scoring works: exact match, normalization, unit tests, a scoring
   script, a judge model; its dependencies, runtime and output range.
7. Environment needs: images, resources, network, services, time per task.
