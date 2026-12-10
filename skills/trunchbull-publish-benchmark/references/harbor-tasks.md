# Harbor task Repositories

A Harbor Repository holds one directory per task:

```text
<task-id>/
├── task.toml
├── instruction.md          # what the agent is asked to do
├── environment/Dockerfile  # optional: build context for the sandbox image
├── tests/test.sh           # the verifier, run in the same sandbox
└── solution/solve.sh       # optional reference solution
```

Create it with `npx trunchbull repo create <slug> --type harbor` (add
`--task-root <path>` when tasks live below the root). Every `task.toml` under
the task root becomes one case. A push builds one content-addressed package per
task; a task that does not fit is kept as an `unsupported` entry with a reason
instead of being dropped, so the inventory stays honest. List them with
`npx trunchbull repo tasks --json`.

## Images

- **Registry image**: `[environment] docker_image` must resolve to
  `docker.io/<namespace>/<repository>@sha256:<64 hex>`. If upstream uses tags,
  resolve each tag to its digest yourself (for example
  `docker buildx imagetools inspect <image:tag>`) and map it at the Repository
  root:

  ```json
  {
    "schemaVersion": 1,
    "images": {
      "acme/task-runner:1.4": "docker.io/acme/task-runner@sha256:<digest>"
    }
  }
  ```

  Save it as `trunchbull.harbor-images.json`. Bump the benchmark version when
  any digest changes.
- **Dockerfile context**: `environment/Dockerfile` is built once when the
  release is published, not per trial. Every file in `environment/` must be a
  regular, unprotected file; the context is at most 100 MB. Pin base images by
  digest. These cases run on Trunchbull sandboxes only, not on self-hosted
  runners.

## Per-task requirements read from task.toml

| Field | Effect |
| --- | --- |
| `[environment] cpus`, `memory_mb`, `storage_mb` | sandbox resources (≤ 4 CPUs, ≤ 12,288 MB, ≤ 20,480 MB) |
| `[agent] timeout_sec` | the trial's time limit, up to 23 hours |
| `allow_internet = false` | no outbound network at all, including DNS |
| `allowed_domains`, `allowed_cidrs` | only TLS to those domains and traffic to those IPv4 ranges (≤ 100 entries, internet must be allowed) |

Unsupported: `gpus`, TPUs, non-Linux `os`, Docker Compose, a separate verifier
environment, multi-step tasks (`[[steps]]`), `mcp_servers`.

## Disclosure

Tasks are private by default. To publish sanitized samples, add
`trunchbull.harbor-disclosure.json` keyed by normalized task ID; verifier files
and the private task package are never published.

## Validation

`check-benchmark.mjs` runs Harbor checks when the root has `task.toml` files
and no `benchmark.config.ts`. The authoritative compatibility result is the
Repository build: push to a private Repository and read
`npx trunchbull repo tasks` for each task's status and reason.
