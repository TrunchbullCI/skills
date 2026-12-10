# Trunchbull agent skills

Skills that teach coding agents (Claude Code, Codex, Cursor, Gemini CLI,
OpenCode and others that read the Agent Skills format) to work with
[Trunchbull](https://trunchbull.dev).

| Skill | What it does |
| --- | --- |
| `trunchbull-publish-benchmark` | Assesses whether Trunchbull can host a benchmark, picks the import strategy, builds the Repository, validates it locally, and pushes and publishes it with the `trunchbull` CLI. |

## Install

From trunchbull.dev, for any agent the [skills CLI](https://skills.sh) supports:

```bash
npx skills add trunchbull.dev
```

From this repository:

```bash
npx skills add TrunchbullCI/skills
```

As a Claude Code plugin:

```text
/plugin marketplace add TrunchbullCI/skills
/plugin install trunchbull@trunchbull
```

Add `-a claude-code`, `-a codex` or another agent to choose where `npx skills`
installs, and `-g` to install for your user instead of the current project.

Then ask your agent, for example: "Port <benchmark> to Trunchbull."

Documentation: https://trunchbull.dev/docs/guides/agent-skill

## Source

These files are generated from the Trunchbull repository, which also serves
them at https://trunchbull.dev/.well-known/agent-skills/index.json. A scheduled
check keeps the two byte-identical. Changes land in the Trunchbull repository
first; do not edit this repository by hand.

## License

MIT
