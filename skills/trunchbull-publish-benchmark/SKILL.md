---
name: trunchbull-publish-benchmark
description: Port an existing benchmark, or publish your own, to Trunchbull (trunchbull.dev). Use when asked to host, port, import, package, or publish an evaluation or benchmark on Trunchbull, or to decide whether Trunchbull can run one. First assesses whether Trunchbull can host it faithfully (hostable, hostable with caveats, or not hostable yet), then picks the import strategy, writes the Repository (benchmark.config.ts, evals, transformers, graders or Harbor tasks), validates it locally, and pushes and publishes it with the trunchbull CLI.
license: MIT
---

# Publish a benchmark to Trunchbull

Trunchbull hosts benchmarks as Git Repositories on trunchbull.dev. A push builds
an immutable release; a `v<semver>` tag versions it; `trunchbull repo publish`
lists it publicly. Authoring files are plain TypeScript objects with no SDK.

Work in four phases, in order. Do not write port code before phase 1 has a
verdict, and stop to report when the verdict is **not hostable yet**.

## 1. Assess hostability

Read [references/hostability.md](references/hostability.md), then gather facts
from the upstream source itself (pinned commit or dataset revision, licence,
case count per split, prompt sizes, attachments, how grading works, what the
agent needs at run time). Measure; don't estimate from the README.

Report a verdict before building:

- **Hostable**: every intended case and the upstream scoring fit the platform.
- **Hostable with caveats**: a faithful port is possible, but something differs
  or is excluded (a split, a modality, a scoring detail). Name each caveat and
  how many cases it affects.
- **Not hostable yet**: a hard limit breaks the benchmark's meaning. Name the
  limit and its value, what would have to change, and stop.

Give the verdict as a short table: requirement, what upstream needs, Trunchbull
limit, fits (yes / caveat / no).

## 2. Choose the import strategy

Read [references/strategy.md](references/strategy.md). Decide and state:

- Repository type: `benchmark` (prompt → answer, optional tools) or `harbor`
  (agent works in a Linux sandbox, verified by `tests/test.sh`). For Harbor,
  also read [references/harbor-tasks.md](references/harbor-tasks.md).
- Case source: inline cases, CSV/JSONL beside the eval, or a transformer over
  pinned upstream files.
- Grading: a built-in evaluator, an `evaluate()` function, or a grader
  container running upstream's own scoring code.
- Disclosure: which cases are `public_sample` and which stay private, and
  whether any data needs `.trunchbullignore` protection.
- Provenance: upstream URL, exact revision, licence, artifact hashes.

## 3. Build and validate locally

Follow [references/build-and-publish.md](references/build-and-publish.md) for
the layout and commands. Keep `benchmark.config.ts` at the Repository root,
pin every upstream input, and write a README that says exactly what was ported
and what was not.

Run the bundled preflight check from the benchmark root until it reports no
errors (it needs Node.js 20+; `tsx` loads the TypeScript modules):

```bash
npx -y tsx <this-skill-dir>/scripts/check-benchmark.mjs .
```

It checks the documented authoring contract and limits, runs transformers twice
for determinism, and prints case counts. It is not the server compiler: the
build on Trunchbull is the authority. For a grader container, also run
`npx trunchbull@latest repo grader test <grader> --root .` with Docker running.

## 4. Push, publish, verify

Only push or publish when the user asked for it; publishing makes the
Repository public. The sequence is `trunchbull auth login`, `repo create`,
`repo remote add`, `git push`, wait for the build, `git tag v<version>` and
push it, then `repo publish --make-public`. Verify the case count on the
Builds and Evals tabs and the public page at
`https://trunchbull.dev/<owner>/<repository>`.

Finish with: the verdict and caveats, the case count per split, the upstream
revision and licence, the Repository locator and version, and what was not
verified.

Docs: https://trunchbull.dev/docs (authoring contract:
https://trunchbull.dev/docs/evals/authoring-components).
