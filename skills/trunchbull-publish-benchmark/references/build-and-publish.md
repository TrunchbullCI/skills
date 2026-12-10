# Build, validate, push, publish

## Layout

Put the config at the Repository root (the Repository's default config path is
`benchmark.config.ts`):

```text
<benchmark>/
├── benchmark.config.ts      # title, version, license, homepage, provenance, evals, graders
├── README.md                # what it measures, provenance, differences from upstream
├── LICENSE.upstream         # upstream licence text (plus NOTICE when upstream has one)
├── .trunchbullignore        # protected paths: every attachment, private data
├── data/                    # pinned upstream files, unchanged
├── transformers/index.ts    # upstream files → cases (when needed)
├── evals/<eval>.ts          # one plain object per eval
├── grader/                  # grader container context (only when needed)
└── trunchbull.repository.json  # optional: publicSource / publicPaths
```

Author files are plain TypeScript or JavaScript objects: no Trunchbull SDK,
no network. List eval paths explicitly in `evals`. A minimal config:

```ts
export default {
  protocolVersion: 1,
  title: "<Name>",
  version: "1.0.0",
  description: "<one paragraph>",
  license: "<upstream SPDX licence>",
  homepage: "<upstream project URL>",
  tags: ["<tag>"],
  defaults: { systemPrompt: "<upstream instructions>" },
  provenance: { upstream: { url: "...", revision: "...", license: "...", paperUrl: null } },
  evals: ["evals/<eval>.ts"],
}
```

Full contract: https://trunchbull.dev/docs/evals/authoring-components.

## Validate locally

1. Run the preflight check from the benchmark root until it reports
   `OK`:

   ```bash
   npx -y tsx <this-skill-dir>/scripts/check-benchmark.mjs .
   ```

   Add `--json` for machine-readable output. Compare its case counts with the
   upstream split sizes you measured; they must match exactly unless the README
   documents the difference.
2. Spot-check rendered prompts: print three cases from the transformer and
   compare them with upstream's prompt template.
3. Test the evaluator on known answers: the gold answer must score 1 and a
   wrong answer 0 (or the expected partial score). For an `evaluate()`
   function, import the eval module and call it directly.
4. For a grader container, with Docker running:

   ```bash
   npx trunchbull@latest repo grader test <grader> --root . --limit 5
   ```

   It builds the context for linux/amd64 with no network and checks each
   response against the platform's validator, size limits and timeout. Needs
   CLI 0.6 or later; if `repo grader test` is unknown, build the image and post
   a request matching the grader request schema to `POST /evaluate` on port
   8080 yourself.

## Push (needs the user's Trunchbull account)

Install the CLI globally so Git's credential helper can find it, then sign in:

```bash
npm install --global trunchbull
trunchbull auth login          # device flow; the user approves in a browser
trunchbull auth status
```

Create the Repository (private by default), connect the checkout, then
commit. Connect before staging: staging a protected file (every attachment)
uploads it to the Repository.

```bash
trunchbull repo create <slug> --type benchmark --name "<Name>" --description "<text>"
git init -b main
trunchbull repo remote add <owner>/<slug>   # owner: from the URL repo create printed
trunchbull repo protect init --pattern '<attachment glob>'   # when cases attach files
git add -A && git commit -m "Port <Name> <upstream revision>"
git push -u trunchbull main
```

Use `--type harbor` (and `--task-root`) for Harbor tasks and
`--config-path <path>` if the config is not at the root. Run
`git rev-parse --show-toplevel` first: the remote attaches to that checkout.
Pushes over 64 MiB must be split into several commits and pushes.

The default-branch push starts a build. Open the Repository's **Builds** tab
(`https://trunchbull.dev/<owner>/<slug>` while signed in) and confirm it reaches
ready with the expected case count, evaluators and graders. Fix failures in a
new commit; builds are immutable.

## Release and publish

```bash
git tag v<version from benchmark.config.ts>
git push trunchbull v<version>
```

The tag builds a release. A ready release is private: the owner and members
can run it, for example
`npx trunchbull run <owner>/<slug> --model cf-openai-gpt-oss-120b --case <id> --wait`
(a single-case smoke run costs credits; ask first).

Publishing lists it on Explore and makes the Repository public. Ask the user
before doing it:

```bash
npx trunchbull repo publish <owner>/<slug> --make-public
```

It prints `<state> <owner/repository> <version>` and any blocking findings; it
exits 1 when the check blocks publication. A published version is immutable;
change it with a new version and tag.

## Check the result

- `https://trunchbull.dev/<owner>/<slug>`: the Benchmark view shows the
  current release, how it is graded and the run command.
- `https://trunchbull.dev/<owner>/<slug>/code`: the public mirror. Confirm it
  shows what you intended to publish and nothing more.
- The Evals tab lists every compiled case; the count must match the preflight.

## Dry run

When the user has not asked to push, stop after local validation and report
what the push would create: Repository type and slug, version, case count per
eval, public versus private cases, graders, and the commands above with the
values filled in.
