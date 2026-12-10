# Import strategy

Decide each item below and record the decision in the README.

## Repository type

- Prompt → answer (with or without tools): **Benchmark** Repository.
- Agent must act in a shell or container, verified by tests: **Harbor**
  Repository; read [harbor-tasks.md](harbor-tasks.md).
- Several models acting together in one environment: **Simulator**; out of
  scope for this skill beyond the verdict.

## Where the cases come from

| Upstream data | Use |
| --- | --- |
| A handful of hand-written cases | inline `cases: [...]` in the eval module |
| A table with id, prompt, expected answer only, graded by `exact`, `contains` or `non_empty` | `cases: "./cases.csv"` (only `id`, `prompt`, `expected`, `description` columns) |
| Cases that need per-case evaluators, system prompts, tools, attachments or private `data` | `cases: "./cases.jsonl"` (one complete case object per line) |
| Upstream files in their own format (JSONL, JSON, Parquet exported to JSONL, CSV with other columns) | a **transformer** over the pinned upstream files |

Prefer a transformer for ports: commit the upstream files unchanged under
`data/`, record their SHA-256 hashes, and render prompts in
`transformers/index.ts`. A reviewer can then diff the port against upstream.
The transformer must live under a `transformers/` folder, default-export
`{ name, transform }`, and return the same cases every time (no network,
randomness, clock or environment). It receives
`{ sources: { <name>: { path, content, sha256 } } }` with text content; convert
binary formats such as Parquet to JSONL first, with a script you keep in the
Repository and mention in the README.

Case IDs are global across the release: prefix them by split or subset
(`validation-0001`) when upstream IDs can collide, and keep upstream IDs
where they exist.

## How to grade

Prefer the simplest evaluator that reproduces upstream scoring exactly.

| Upstream scoring | Evaluator |
| --- | --- |
| Exact string after trimming | `{ kind: "exact", expected }` |
| Answer appears in output (case-insensitive) | `{ kind: "contains", expected }` |
| Multiple choice with a fixed answer format | `answer_bank` with accepted and forbidden answers, or an `evaluate()` that parses the final label |
| GSM8K-style `#### 42` number | `{ kind: "gsm8k", expected: "42" }` |
| Tool calls with specific arguments | `tool_call_syntax` |
| Parsing, normalization, partial credit, several metrics, a few hundred lines of JS | module-level `evaluate({ output, caseData, toolCalls, ... })` |
| Upstream's own Python scorer, native code, big libraries, large private reference data | a **grader container** that runs the upstream scorer unchanged |

Put expected answers in the evaluator or in case `data`, never in the prompt;
`data` reaches only the evaluator. Declare `metrics` in the config for every
named metric an evaluator returns, and normalize each to 0–1.

### Grader containers

Use one when fidelity means running upstream's scorer. Declare it in
`graders: { <name>: { context: "grader", instanceType: "standard-1" } }` and
select it with `evaluate: { kind: "container", grader: "<name>" }`. The image
serves `GET /health` and `POST /evaluate` on port 8080, has no internet at run
time, and must answer within 60 s. Bake reference data into the image and pass
only a key in each case's `data` so requests stay under 8 MB. Pin the base
image by digest and pin package versions. Contract and a complete example:
https://trunchbull.dev/docs/evals/evaluators#grader-containers. JSON Schemas:
https://trunchbull.dev/schemas/grader/v1/evaluate-request.schema.json and
https://trunchbull.dev/schemas/grader/v1/evaluate-response.schema.json.

## Disclosure and protected data

- Every case is private unless the eval or case sets
  `disclosure: "public_sample"`. For a public dataset, mark all cases
  `public_sample`. For a dataset with a hidden test set, keep those cases
  private: others can then run them as a held-out evaluation without seeing
  them.
- `trunchbull.repository.json` with `"publicSource": "full"` publishes the whole
  source as a public mirror. It is only valid when every case is a public
  sample; otherwise list extra public files in `publicPaths`.
- **Attachments must be protected files.** Repository builds read case
  attachments (PDFs, images) only from protected storage and reject one
  committed as a Git blob. Run
  `npx trunchbull repo protect init --pattern 'documents/**'` (your attachment
  folder) **before the first commit**, and commit `.trunchbullignore` and
  `.gitattributes`. Staging a protected file uploads it, so it needs a signed-in
  CLI and the Trunchbull remote; in a dry run, write the patterns but do not
  stage the files.
- Protect other files that must never appear in Git or a public mirror
  (private answers, licensed reference data) the same way. Protected files are
  at most 10 MB each, only owners and admins can read them, and they can be
  part of a grader context, but not of a Harbor `environment/` build context.
  Unprotected files are limited to 32 MiB by Git.
- `.env` files are never published; never commit secrets anyway.

## Provenance and attribution

Record upstream identity in `benchmark.config.ts`:

```ts
provenance: {
  upstream: {
    url: "https://github.com/<org>/<project>",
    revision: "<full commit SHA or dataset revision>",
    license: "<SPDX id>",
    paperUrl: "https://arxiv.org/abs/<id>", // or null
  },
  sourceFormat: "<upstream file format>",
  artifacts: [
    { kind: "source", path: "data/test.jsonl", sha256: "<sha256>", caseCount: 1000 },
  ],
},
```

Artifact paths are relative to the Repository root and the hashes must match
the committed files. Set `license` to the upstream licence and `homepage` to
the upstream project. Keep the upstream `LICENSE` (as `LICENSE.upstream` if
your own differs) and any `NOTICE` file, cite the paper in the README, and
never imply the upstream authors maintain or endorse the port.

## What to exclude, and how to say it

Include every intended case of every split you port; never sample silently.
When you exclude something, the README gets a "Differences from upstream"
section that lists, with counts: excluded splits and why, cases over a limit,
reformulated scoring (for example log-probability → generated letter), prompt
template changes, and anything not verified. The run's numbers must mean the
same thing as upstream's, or the README must say how they differ.
