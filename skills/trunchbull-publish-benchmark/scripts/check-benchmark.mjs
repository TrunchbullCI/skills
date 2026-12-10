#!/usr/bin/env node
// Preflight check for a Trunchbull benchmark Repository.
//
//   npx -y tsx <skill>/scripts/check-benchmark.mjs [root] [--json]
//
// It loads benchmark.config.ts and every eval the way the platform does,
// expands inline, CSV, JSONL and transformer cases, and checks them against
// the documented authoring contract and limits. A Harbor task Repository
// (task.toml files, no benchmark.config.ts) gets the Harbor checks instead.
// The build on Trunchbull remains the authority; this catches the common
// failures before a push.

import { createHash } from "node:crypto"
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { pathToFileURL } from "node:url"
import {
  ATTACHMENT_MEDIA_TYPES,
  BUILT_IN_EVALUATORS,
  CASE_FIELDS,
  CONFIG_FIELDS,
  CSV_COLUMNS,
  EVAL_FIELDS,
  GRADER_INSTANCE_TYPES,
  LIMITS,
} from "./limits.mjs"

const ID = /^[a-z0-9][a-z0-9._-]*$/
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const MODULE = /\.[cm]?[jt]s$/
const CONFIG_NAMES = [
  "benchmark.config.ts",
  "benchmark.config.mts",
  "benchmark.config.js",
  "benchmark.config.mjs",
]
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"])

const args = process.argv.slice(2)
const json = args.includes("--json")
const root = resolve(args.find((argument) => !argument.startsWith("--")) ?? ".")

const findings = []
const error = (where, message) =>
  findings.push({ level: "error", where, message })
const warn = (where, message) =>
  findings.push({ level: "warning", where, message })
const note = (where, message) =>
  findings.push({ level: "note", where, message })

const isRecord = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)
const label = (path) => relative(root, path).split(sep).join("/") || "."
const bytes = (value) => Buffer.byteLength(value, "utf8")
const mb = (value) =>
  (value / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 1 }) +
  " MB"
const count = (value) => value.toLocaleString("en-US")
const sha256 = (value) => createHash("sha256").update(value).digest("hex")

// Settles a function's result or throw as data, so one bad file becomes a
// finding instead of ending the check.
const attempt = (fn) =>
  Promise.resolve()
    .then(fn)
    .then(
      (value) => ({ ok: true, value }),
      (cause) => ({
        ok: false,
        error: cause instanceof Error ? cause.message : String(cause),
      })
    )

const fileStat = (path) => lstatSync(path, { throwIfNoEntry: false })
const isRegularFile = (path) => fileStat(path)?.isFile() === true

function walk(directory, visit) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIPPED_DIRECTORIES.has(entry.name)) continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) walk(path, visit)
    else visit(path, entry)
  }
}

// A repository-relative POSIX path without absolute, empty or parent segments.
function safePath(value) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !value.split("/").some((segment) => segment === ".." || segment === "")
  )
}

function checkText(where, field, value, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) error(where, field + " is required.")
    return
  }
  if (typeof value !== "string")
    return error(where, field + " must be a string.")
  const trimmed = value.trim()
  if (required && !trimmed) error(where, field + " must not be empty.")
  if (trimmed.length > max) {
    error(
      where,
      field +
        " is " +
        count(trimmed.length) +
        " characters; the limit is " +
        count(max) +
        "."
    )
  }
}

function checkId(where, field, value) {
  if (
    typeof value !== "string" ||
    !ID.test(value.trim()) ||
    value.trim().length > LIMITS.idCharacters
  ) {
    error(
      where,
      field +
        " " +
        JSON.stringify(value) +
        " must be 1-120 lowercase letters, numbers, dots, underscores or hyphens, starting with a letter or number."
    )
    return false
  }
  return true
}

function unknownFields(where, value, allowed) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key))
      error(where, "unknown field " + JSON.stringify(key) + ".")
  }
}

// Minimal gitattributes-style matching for root .trunchbullignore patterns.
// Like the platform, it ignores negated (!) patterns.
const isProtected = protectedMatcher()

function protectedMatcher() {
  const file = join(root, ".trunchbullignore")
  if (!isRegularFile(file)) return () => false
  const rules = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"))
    .map((line) => {
      let pattern = line
      const anchored =
        pattern.startsWith("/") || pattern.replace(/\/$/, "").includes("/")
      pattern = pattern.replace(/^\//, "")
      const directoryOnly = pattern.endsWith("/")
      pattern = pattern.replace(/\/$/, "")
      const body = pattern
        .split("**")
        .map((part) =>
          part
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*/g, "[^/]*")
            .replace(/\?/g, "[^/]")
        )
        .join(".*")
      const prefix = anchored ? "^" : "^(?:.*/)?"
      const suffix = directoryOnly ? "/.*$" : "(?:/.*)?$"
      return new RegExp(prefix + body + suffix)
    })
  return (path) => rules.some((rule) => rule.test(path))
}

// A protected file outside an owner's hydrated checkout is a small pointer.
const POINTER_PREFIX = "version https://trunchbull.dev/spec/protected-object/v1"

function protectedPointerSize(path) {
  if ((fileStat(path)?.size ?? 0) > 1_000) return null
  const text = readFileSync(path, "utf8")
  if (!text.startsWith(POINTER_PREFIX)) return null
  return Number(text.match(/^size (\d+)$/m)?.[1] ?? 0)
}

function sniffMediaType(head) {
  if (head.subarray(0, 5).toString("latin1") === "%PDF-")
    return "application/pdf"
  if (
    head
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "image/png"
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
    return "image/jpeg"
  if (["GIF87a", "GIF89a"].includes(head.subarray(0, 6).toString("latin1")))
    return "image/gif"
  if (
    head.subarray(0, 4).toString("latin1") === "RIFF" &&
    head.subarray(8, 12).toString("latin1") === "WEBP"
  )
    return "image/webp"
  return null
}

function parseCsv(content) {
  const rows = []
  let row = []
  let cell = ""
  let quoted = false
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (quoted) {
      if (character === '"' && content[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') quoted = false
      else cell += character
    } else if (character === '"') quoted = true
    else if (character === ",") {
      row.push(cell)
      cell = ""
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && content[index + 1] === "\n") index += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
    } else cell += character
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

async function importDefault(path) {
  const loaded = await attempt(() => import(pathToFileURL(path).href))
  if (!loaded.ok) return loaded
  return { ok: true, value: loaded.value.default }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonical(entry)])
    )
  }
  return value
}

// ---------------------------------------------------------------- benchmark

async function checkBenchmark(configPath) {
  const configDirectory = dirname(configPath)
  const configLabel = label(configPath)
  const loaded = await importDefault(configPath)
  if (!loaded.ok)
    return error(configLabel, "could not be loaded: " + loaded.error)
  const config = loaded.value
  if (!isRecord(config))
    return error(configLabel, "must default-export a plain object.")
  unknownFields(configLabel, config, CONFIG_FIELDS)
  if (config.protocolVersion !== undefined && config.protocolVersion !== 1) {
    error(configLabel, "protocolVersion must be 1.")
  }
  checkText(configLabel, "title", config.title, LIMITS.titleCharacters)
  checkText(
    configLabel,
    "description",
    config.description,
    LIMITS.descriptionCharacters
  )
  checkText(configLabel, "license", config.license, LIMITS.licenseCharacters)
  if (config.version === undefined) {
    warn(
      configLabel,
      "has no version; a v<semver> release tag needs a matching version."
    )
  } else if (
    typeof config.version !== "string" ||
    !SEMVER.test(config.version.trim())
  ) {
    error(
      configLabel,
      "version must be a semantic version without build metadata."
    )
  }
  if (!config.license)
    warn(configLabel, "declares no license; state the upstream licence.")
  if (Array.isArray(config.tags)) {
    if (config.tags.length > LIMITS.tags)
      error(configLabel, "has more than 24 tags.")
    config.tags.forEach((tag) => checkId(configLabel, "tag", tag))
  }
  checkText(
    configLabel,
    "defaults.systemPrompt",
    config.defaults?.systemPrompt,
    LIMITS.systemPromptCharacters
  )
  checkProvenance(configLabel, config.provenance)
  if (!Array.isArray(config.settings)) {
    note(
      configLabel,
      "declares no settings profiles, so every trial gets five minutes; declare settings with trialTimeoutSeconds for long or agentic tasks."
    )
  }

  const graders = checkGraders(configLabel, configDirectory, config.graders)

  let evalPaths
  if (config.evals === undefined) {
    evalPaths = []
    const evalsDirectory = join(configDirectory, "evals")
    if (existsSync(evalsDirectory)) {
      walk(evalsDirectory, (path) => {
        const name = basename(path)
        if (MODULE.test(name) && !/\.(?:test|spec)\./.test(name))
          evalPaths.push(path)
      })
    }
    evalPaths.sort()
    warn(
      configLabel,
      "has no explicit evals array; list eval paths so the release boundary is reviewable."
    )
  } else if (
    !Array.isArray(config.evals) ||
    config.evals.length === 0 ||
    config.evals.length > LIMITS.configEvals
  ) {
    return error(configLabel, "evals must list 1-1,000 module paths.")
  } else {
    evalPaths = config.evals.map((path) => {
      if (!safePath(path))
        error(
          configLabel,
          "eval path " +
            JSON.stringify(path) +
            " must be a relative POSIX path."
        )
      return resolve(configDirectory, String(path))
    })
  }
  if (evalPaths.length === 0) return error(configLabel, "has no eval modules.")
  if (Array.isArray(config.tools) && config.tools.length > LIMITS.configTools) {
    error(configLabel, "lists more than 64 tool modules.")
  }

  const release = {
    cases: [],
    ids: new Map(),
    attachments: new Map(),
    evaluators: new Map(),
    transformers: 0,
    transformerBytes: 0,
  }
  for (const evalPath of evalPaths) {
    await checkEval({ evalPath, configDirectory, graders, release })
  }

  const total = release.cases.length
  if (total > LIMITS.releaseCases) {
    error(
      configLabel,
      "the release has " + count(total) + " cases; the limit is 25,000."
    )
  }
  if (release.attachments.size > LIMITS.releaseAttachments) {
    error(configLabel, "the release attaches more than 25,000 distinct files.")
  }
  const attachmentBytes = [...release.attachments.values()].reduce(
    (sum, size) => sum + size,
    0
  )
  if (attachmentBytes > LIMITS.releaseAttachmentBytes) {
    error(
      configLabel,
      "the release attaches " + mb(attachmentBytes) + "; the limit is 2 GB."
    )
  }

  const publicCases = release.cases.filter(
    (entry) => entry.disclosure === "public_sample"
  ).length
  const repositoryConfig = await readJsonFile(
    join(root, "trunchbull.repository.json")
  )
  if (repositoryConfig?.publicSource === "full" && publicCases !== total) {
    error(
      "trunchbull.repository.json",
      '"publicSource": "full" needs every case to be public_sample; ' +
        count(total - publicCases) +
        " are private, so the build would fail."
    )
  }

  return {
    kind: "benchmark",
    config: configLabel,
    title: config.title ?? null,
    version: config.version ?? null,
    cases: total,
    publicSampleCases: publicCases,
    privateCases: total - publicCases,
    casesPerEval: casesPerEval(release.cases),
    evaluators: Object.fromEntries(release.evaluators),
    graders: Object.keys(graders),
    attachments: { files: release.attachments.size, bytes: attachmentBytes },
    transformers: release.transformers,
    longestPromptCharacters: release.cases.reduce(
      (max, entry) => Math.max(max, entry.promptLength),
      0
    ),
  }
}

function casesPerEval(cases) {
  const counts = {}
  for (const entry of cases)
    counts[entry.evalId] = (counts[entry.evalId] ?? 0) + 1
  return counts
}

function checkProvenance(where, provenance) {
  if (provenance === undefined) {
    note(
      where,
      "has no provenance block; a port should pin upstream.url, upstream.revision and upstream.license."
    )
    return
  }
  if (!isRecord(provenance) || !isRecord(provenance.upstream)) {
    return error(where, "provenance.upstream must be an object.")
  }
  const upstream = provenance.upstream
  unknownFields(where + " provenance", provenance, [
    "upstream",
    "sourceFormat",
    "artifacts",
  ])
  unknownFields(where + " provenance.upstream", upstream, [
    "url",
    "revision",
    "license",
    "paperUrl",
  ])
  if (typeof upstream.url !== "string" || !/^https?:\/\//.test(upstream.url)) {
    error(where, "provenance.upstream.url must be an absolute URL.")
  }
  checkText(where, "provenance.upstream.revision", upstream.revision, 200, {
    required: true,
  })
  checkText(where, "provenance.upstream.license", upstream.license, 120, {
    required: true,
  })
  if (
    typeof upstream.revision === "string" &&
    /^(main|master|head|latest|dev)$/i.test(upstream.revision.trim())
  ) {
    error(
      where,
      "provenance.upstream.revision names a moving branch; pin a commit or dataset revision."
    )
  }
  const artifacts = provenance.artifacts ?? []
  if (!Array.isArray(artifacts) || artifacts.length > 128) {
    return error(
      where,
      "provenance.artifacts must be a list of at most 128 entries."
    )
  }
  for (const artifact of artifacts) {
    if (
      !isRecord(artifact) ||
      !["source", "generated"].includes(artifact.kind) ||
      !safePath(artifact.path) ||
      !/^[a-f0-9]{64}$/.test(String(artifact.sha256))
    ) {
      error(
        where,
        "each provenance artifact needs kind (source or generated), a relative path and a sha256."
      )
      continue
    }
    const path = resolve(root, artifact.path)
    if (!isRegularFile(path)) {
      error(
        where,
        "provenance artifact " +
          artifact.path +
          " does not exist (artifact paths are relative to the Repository root)."
      )
    } else if (sha256(readFileSync(path)) !== artifact.sha256) {
      error(
        where,
        "provenance artifact " + artifact.path + " does not match its sha256."
      )
    }
  }
}

function checkGraders(where, configDirectory, graders) {
  if (graders === undefined) return {}
  if (!isRecord(graders)) {
    error(where, "graders must be an object keyed by grader name.")
    return {}
  }
  const names = Object.keys(graders)
  if (names.length > LIMITS.graders)
    error(where, "declares " + names.length + " graders; the limit is 4.")
  for (const name of names) {
    const grader = graders[name]
    const at = where + " graders." + name
    if (!ID.test(name) || name.length > 64) {
      error(
        at,
        "grader names use lowercase letters, numbers, dots, underscores or hyphens, up to 64 characters."
      )
    }
    if (!isRecord(grader) || !safePath(grader.context)) {
      error(at, "needs a relative context folder.")
      continue
    }
    unknownFields(at, grader, ["context", "instanceType"])
    if (
      grader.instanceType !== undefined &&
      !GRADER_INSTANCE_TYPES.includes(grader.instanceType)
    ) {
      error(at, "instanceType must be basic, standard-1 or standard-2.")
    }
    const context = resolve(configDirectory, grader.context)
    if (!fileStat(context)?.isDirectory()) {
      error(at, "context " + label(context) + " does not exist.")
      continue
    }
    const dockerfilePath = join(context, "Dockerfile")
    if (!isRegularFile(dockerfilePath))
      error(at, "context has no Dockerfile at its root.")
    let files = 0
    let size = 0
    walk(context, (path, entry) => {
      files += 1
      if (entry.isSymbolicLink())
        error(
          at,
          label(path) +
            " is a symbolic link; grader contexts allow regular files only."
        )
      else size += fileStat(path)?.size ?? 0
    })
    if (files > LIMITS.graderContextFiles)
      error(at, "context has " + count(files) + " files; the limit is 100,000.")
    if (size > LIMITS.graderContextBytes)
      error(at, "context is " + mb(size) + "; the limit is 100 MB.")
    const dockerfile = isRegularFile(dockerfilePath)
      ? readFileSync(dockerfilePath, "utf8")
      : ""
    for (const match of dockerfile.matchAll(
      /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)/gim
    )) {
      if (!match[1].includes("@sha256:") && !/^[a-z0-9_-]+$/i.test(match[1])) {
        warn(
          at,
          "base image " +
            match[1] +
            " is not pinned by digest; pin it so the grader rebuilds identically."
        )
      }
    }
  }
  return graders
}

async function checkEval({ evalPath, configDirectory, graders, release }) {
  const where = label(evalPath)
  if (!isRegularFile(evalPath)) return error(where, "does not exist.")
  const loaded = await importDefault(evalPath)
  if (!loaded.ok) return error(where, "could not be loaded: " + loaded.error)
  const evaluation = loaded.value
  if (!isRecord(evaluation))
    return error(where, "must default-export a plain object.")
  unknownFields(where, evaluation, EVAL_FIELDS)
  if (!checkId(where, "eval id", evaluation.id)) return
  checkText(where, "title", evaluation.title, LIMITS.titleCharacters)
  checkText(
    where,
    "description",
    evaluation.description,
    LIMITS.descriptionCharacters
  )
  checkText(
    where,
    "systemPrompt",
    evaluation.systemPrompt,
    LIMITS.systemPromptCharacters
  )
  if (
    evaluation.disclosure !== undefined &&
    !["public_sample", "private"].includes(evaluation.disclosure)
  ) {
    error(where, "disclosure must be public_sample or private.")
  }
  const evaluateIsFunction = typeof evaluation.evaluate === "function"
  if (!evaluateIsFunction && evaluation.evaluate !== undefined) {
    checkEvaluator(where, evaluation.evaluate, graders)
  }
  if (evaluateIsFunction) {
    note(
      where,
      "grades with an evaluate() function: no network, 5 s deadline and 1 s of CPU per call, result at most 64 KB."
    )
  }

  let cases
  const shape = evaluation.cases
  if (shape === undefined) {
    if (typeof evaluation.prompt !== "string")
      return error(where, "an eval without cases needs a prompt.")
    if (evaluation.evaluate === undefined)
      return error(where, "an eval without cases needs an evaluator.")
    cases = [{ id: evaluation.id, prompt: evaluation.prompt }]
  } else if (Array.isArray(shape)) {
    if (shape.length === 0) return error(where, "cases must not be empty.")
    cases = shape
  } else if (typeof shape === "string") {
    cases = await readCaseFile(
      where,
      resolve(dirname(evalPath), shape),
      shape,
      evaluation
    )
  } else if (isRecord(shape)) {
    cases = await runTransformer(where, evalPath, shape, release)
  } else {
    return error(
      where,
      "cases must be an array, a .csv or .jsonl path, or { transformer, sources }."
    )
  }
  if (!cases) return

  if (
    evaluation.evaluate === undefined &&
    cases.some((entry) => isRecord(entry) && entry.evaluate === undefined)
  ) {
    error(
      where,
      "some cases have no evaluator; set evaluate on the eval or on every case."
    )
  }

  cases.forEach((candidate, index) => {
    const at =
      where +
      " case " +
      (isRecord(candidate) && typeof candidate.id === "string"
        ? candidate.id
        : "#" + (index + 1))
    if (!isRecord(candidate)) return error(at, "must be an object.")
    unknownFields(at, candidate, CASE_FIELDS)
    if (checkId(at, "case id", candidate.id)) {
      const previous = release.ids.get(candidate.id)
      if (previous)
        error(
          at,
          "duplicates a case id from " +
            previous +
            "; ids are unique across the whole release."
        )
      else release.ids.set(candidate.id, where)
    }
    checkText(at, "prompt", candidate.prompt, LIMITS.promptCharacters, {
      required: true,
    })
    checkText(
      at,
      "systemPrompt",
      candidate.systemPrompt,
      LIMITS.systemPromptCharacters
    )
    checkText(
      at,
      "description",
      candidate.description,
      LIMITS.descriptionCharacters
    )
    if (
      Array.isArray(candidate.tools) &&
      candidate.tools.length > LIMITS.caseTools
    ) {
      error(at, "requests more than 64 tools.")
    }
    if (
      candidate.disclosure !== undefined &&
      !["public_sample", "private"].includes(candidate.disclosure)
    ) {
      error(at, "disclosure must be public_sample or private.")
    }
    if (typeof candidate.evaluate === "function") {
      error(
        at,
        "per-case evaluate functions are not supported; use one module-level evaluate()."
      )
    } else if (candidate.evaluate !== undefined) {
      checkEvaluator(at, candidate.evaluate, graders)
    }
    const evaluator = isRecord(candidate.evaluate)
      ? candidate.evaluate
      : evaluateIsFunction
        ? { kind: "function" }
        : evaluation.evaluate
    if (isRecord(evaluator)) {
      const kind =
        evaluator.kind === "container"
          ? "container:" + evaluator.grader
          : String(evaluator.kind)
      release.evaluators.set(kind, (release.evaluators.get(kind) ?? 0) + 1)
      if (
        (evaluator.kind === "exact" || evaluator.kind === "contains") &&
        typeof evaluator.expected !== "string"
      ) {
        error(at, evaluator.kind + " needs an expected value.")
      }
    }
    const attachmentBytes = checkAttachments(
      at,
      configDirectory,
      candidate.attachments ?? evaluation.attachments,
      release
    )
    if (candidate.data !== undefined) {
      const serialized = JSON.stringify(candidate.data)
      if (serialized === undefined) error(at, "data must be JSON-compatible.")
      if (isRecord(evaluator) && evaluator.kind === "container") {
        const inline = evaluator.attachmentContent
          ? Math.ceil((attachmentBytes * 4) / 3)
          : 0
        const requestBytes = bytes(serialized ?? "") + inline
        if (requestBytes > LIMITS.graderRequestBytes - 500_000) {
          error(
            at,
            "case data and inline attachments make a grader request of about " +
              mb(requestBytes) +
              " before the model output; requests are at most 8 MB. Bake large data into the grader image and pass a key."
          )
        }
      }
    }
    if (
      isRecord(evaluator) &&
      evaluator.kind === "container" &&
      evaluator.attachmentContent &&
      attachmentBytes > LIMITS.graderInlineAttachmentBytes
    ) {
      error(
        at,
        "sends " +
          mb(attachmentBytes) +
          " of attachments inline to its grader; the limit is 4.5 MB per case."
      )
    }
    release.cases.push({
      evalId: evaluation.id,
      disclosure: candidate.disclosure ?? evaluation.disclosure ?? "private",
      promptLength:
        typeof candidate.prompt === "string"
          ? candidate.prompt.trim().length
          : 0,
    })
  })
}

function checkEvaluator(where, evaluator, graders) {
  if (!isRecord(evaluator) || typeof evaluator.kind !== "string") {
    return error(
      where,
      "evaluate must be an object with a kind, or a module-level function."
    )
  }
  if (evaluator.kind === "container") {
    unknownFields(where + " evaluate", evaluator, [
      "kind",
      "grader",
      "documentParsers",
      "attachmentContent",
    ])
    if (!Object.hasOwn(graders, evaluator.grader)) {
      error(
        where,
        "uses grader " +
          JSON.stringify(evaluator.grader) +
          ", which the config does not declare."
      )
    }
    return
  }
  if (evaluator.kind === "custom") {
    unknownFields(where + " evaluate", evaluator, [
      "kind",
      "evaluatorKey",
      "sourcePath",
    ])
    if (
      typeof evaluator.evaluatorKey !== "string" ||
      !safePath(evaluator.sourcePath)
    ) {
      error(
        where,
        "a custom evaluator needs evaluatorKey and a relative sourcePath."
      )
    }
    return
  }
  if (!BUILT_IN_EVALUATORS.includes(evaluator.kind)) {
    error(
      where,
      "evaluator kind " +
        JSON.stringify(evaluator.kind) +
        " is not built in; use " +
        BUILT_IN_EVALUATORS.join(", ") +
        ", container, or an evaluate() function."
    )
  }
  if (
    evaluator.kind === "gsm8k" &&
    !/^-?[0-9.]+$/.test(String(evaluator.expected))
  ) {
    error(where, "gsm8k expected must be a number string.")
  }
  if (
    evaluator.kind === "answer_bank" &&
    (!Array.isArray(evaluator.answers) || evaluator.answers.length === 0)
  ) {
    error(where, "answer_bank needs at least one answer.")
  }
}

function checkAttachments(where, configDirectory, attachments, release) {
  if (attachments === undefined) return 0
  if (!Array.isArray(attachments)) {
    error(where, "attachments must be a list.")
    return 0
  }
  if (attachments.length > LIMITS.caseAttachments) {
    error(
      where,
      "has " + attachments.length + " attachments; the limit is 8 per case."
    )
  }
  let total = 0
  for (const attachment of attachments) {
    if (!isRecord(attachment) || !safePath(attachment.path)) {
      error(
        where,
        "each attachment needs a relative path (from the config folder) and a mediaType."
      )
      continue
    }
    if (!ATTACHMENT_MEDIA_TYPES.includes(attachment.mediaType)) {
      error(
        where,
        attachment.path +
          " has mediaType " +
          JSON.stringify(attachment.mediaType) +
          "; supported: " +
          ATTACHMENT_MEDIA_TYPES.join(", ") +
          "."
      )
    }
    const path = resolve(configDirectory, attachment.path)
    if (!isRegularFile(path)) {
      error(
        where,
        "attachment " + attachment.path + " is missing or not a regular file."
      )
      continue
    }
    if (!isProtected(label(path))) {
      error(
        where,
        "attachment " +
          attachment.path +
          " is not protected. Repository builds read attachments only from protected objects: add a .trunchbullignore pattern for it (npx trunchbull repo protect init --pattern '<glob>') before you stage it."
      )
    }
    const pointerSize = protectedPointerSize(path)
    const size = pointerSize ?? fileStat(path).size
    total += size
    release.attachments.set(path, size)
    if (size === 0 || size > LIMITS.attachmentBytes) {
      error(
        where,
        "attachment " +
          attachment.path +
          " is " +
          mb(size) +
          "; each must be 1 byte to 10 MB."
      )
    }
    if (pointerSize !== null) continue
    const head = readFileSync(path).subarray(0, 16)
    const sniffed = sniffMediaType(head)
    if (sniffed && sniffed !== attachment.mediaType) {
      error(
        where,
        "attachment " +
          attachment.path +
          " is declared " +
          attachment.mediaType +
          " but is " +
          sniffed +
          "."
      )
    }
    if (!sniffed)
      error(
        where,
        "attachment " +
          attachment.path +
          " is not a PDF, PNG, JPEG, GIF or WebP file."
      )
  }
  if (total > LIMITS.caseAttachmentBytes)
    error(where, "attaches " + mb(total) + "; the limit is 20 MB per case.")
  return total
}

async function readCaseFile(where, path, reference, evaluation) {
  if (!/\.(csv|jsonl)$/i.test(path)) {
    return void error(
      where,
      "case file " + reference + " must be .csv or .jsonl."
    )
  }
  if (!isRegularFile(path)) {
    return void error(
      where,
      "case file " +
        reference +
        " is missing (case files are relative to the eval module)."
    )
  }
  const content = readFileSync(path, "utf8").replace(/^\uFEFF/, "")
  if (/\.jsonl$/i.test(path)) {
    const cases = []
    for (const [index, line] of content.split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      const parsed = await attempt(() => JSON.parse(line))
      if (!parsed.ok)
        error(
          label(path) + ":" + (index + 1),
          "is not valid JSON: " + parsed.error
        )
      else if (!isRecord(parsed.value))
        error(label(path) + ":" + (index + 1), "is not a JSON object.")
      else cases.push(parsed.value)
    }
    if (cases.length === 0) error(where, label(path) + " has no cases.")
    return cases
  }
  if (
    !isRecord(evaluation.evaluate) ||
    !["non_empty", "exact", "contains"].includes(evaluation.evaluate.kind)
  ) {
    return void error(
      where,
      "CSV cases need an eval-level non_empty, exact or contains evaluator; use JSONL otherwise."
    )
  }
  const rows = parseCsv(content).filter((row) =>
    row.some((cell) => cell.trim())
  )
  const header = (rows.shift() ?? []).map((cell) => cell.trim().toLowerCase())
  const unknown = header.filter((column) => !CSV_COLUMNS.includes(column))
  if (unknown.length) {
    return void error(
      label(path),
      "unsupported CSV columns: " +
        unknown.join(", ") +
        ". Only id, prompt, expected and description."
    )
  }
  if (!header.includes("id") || !header.includes("prompt")) {
    return void error(label(path), "CSV cases need id and prompt columns.")
  }
  const expectedNeeded = evaluation.evaluate.kind !== "non_empty"
  if (expectedNeeded && !header.includes("expected")) {
    return void error(
      label(path),
      "exact and contains CSV cases need an expected column."
    )
  }
  return rows.map((cells, index) => {
    if (cells.length !== header.length) {
      error(
        label(path) + " row " + (index + 2),
        "has " + cells.length + " cells; the header has " + header.length + "."
      )
    }
    const row = Object.fromEntries(
      header.map((column, position) => [column, cells[position] ?? ""])
    )
    const entry = { id: row.id, prompt: row.prompt }
    if (row.description) entry.description = row.description
    if (expectedNeeded)
      entry.evaluate = {
        kind: evaluation.evaluate.kind,
        expected: row.expected,
      }
    return entry
  })
}

async function runTransformer(where, evalPath, shape, release) {
  unknownFields(where + " cases", shape, ["transformer", "sources"])
  if (typeof shape.transformer !== "string" || !isRecord(shape.sources)) {
    return void error(where, "cases needs { transformer, sources }.")
  }
  const transformerPath = resolve(dirname(evalPath), shape.transformer)
  if (
    !MODULE.test(transformerPath) ||
    !label(transformerPath).split("/").slice(0, -1).includes("transformers")
  ) {
    error(
      where,
      "transformer " +
        shape.transformer +
        " must be a JavaScript or TypeScript module under a transformers/ folder."
    )
  }
  const names = Object.keys(shape.sources).sort((left, right) =>
    left.localeCompare(right)
  )
  if (names.length === 0 || names.length > LIMITS.transformerSources) {
    return void error(where, "a transformer takes 1-16 named sources.")
  }
  const sources = {}
  for (const name of names) {
    checkId(where, "source name", name)
    const path = resolve(dirname(evalPath), String(shape.sources[name]))
    if (!isRegularFile(path)) {
      return void error(
        where,
        "transformer source " +
          shape.sources[name] +
          " is missing (sources are relative to the eval module)."
      )
    }
    const content = readFileSync(path, "utf8")
    const size = bytes(content)
    if (size > LIMITS.transformerSourceBytes) {
      error(
        where,
        "transformer source " +
          label(path) +
          " is " +
          mb(size) +
          "; the limit is 50 MB."
      )
    }
    release.transformerBytes += size
    sources[name] = { path: label(path), content, sha256: sha256(content) }
  }
  if (release.transformerBytes > LIMITS.transformerTotalBytes) {
    error(
      where,
      "transformer sources total " +
        mb(release.transformerBytes) +
        "; the limit is 200 MB per Repository."
    )
  }
  const loaded = await importDefault(transformerPath)
  if (!loaded.ok)
    return void error(where, "transformer could not be loaded: " + loaded.error)
  const transformer = loaded.value
  if (
    !isRecord(transformer) ||
    typeof transformer.name !== "string" ||
    !transformer.name.trim() ||
    typeof transformer.transform !== "function"
  ) {
    return void error(
      label(transformerPath),
      "must default-export { name, transform }."
    )
  }
  const first = await attempt(() =>
    transformer.transform(structuredClone({ sources }))
  )
  const second = await attempt(() =>
    transformer.transform(structuredClone({ sources }))
  )
  if (!first.ok)
    return void error(label(transformerPath), "threw: " + first.error)
  if (!second.ok)
    return void error(
      label(transformerPath),
      "threw on the second run: " + second.error
    )
  if (!Array.isArray(first.value))
    return void error(label(transformerPath), "must return an array of cases.")
  if (
    JSON.stringify(canonical(first.value)) !==
    JSON.stringify(canonical(second.value))
  ) {
    error(
      label(transformerPath),
      "is nondeterministic: two runs returned different cases."
    )
  }
  if (first.value.length === 0 || first.value.length > LIMITS.releaseCases) {
    error(label(transformerPath), "must return 1-25,000 cases.")
  }
  release.transformers += 1
  return first.value
}

async function readJsonFile(path) {
  if (!isRegularFile(path)) return null
  const parsed = await attempt(() => JSON.parse(readFileSync(path, "utf8")))
  if (!parsed.ok) error(label(path), "is not valid JSON: " + parsed.error)
  return parsed.ok ? parsed.value : null
}

// ------------------------------------------------------------------- harbor

// Reads one flat key = value pair from task.toml. Enough for a preflight;
// the build parses the full TOML.
function tomlValue(text, key) {
  const match = text.match(
    new RegExp("^\\s*" + key + "\\s*=\\s*(.+?)\\s*(?:#.*)?$", "m")
  )
  if (!match) return undefined
  const raw = match[1]
  if (/^".*"$/.test(raw) || /^'.*'$/.test(raw)) return raw.slice(1, -1)
  if (raw === "true" || raw === "false") return raw === "true"
  if (/^-?[0-9.]+$/.test(raw)) return Number(raw)
  return raw
}

async function checkHarbor(taskFiles) {
  const pins =
    (await readJsonFile(join(root, "trunchbull.harbor-images.json")))?.images ??
    {}
  const pinned =
    /^docker\.io\/[a-z0-9._-]+(?:\/[a-z0-9._-]+)+@sha256:[a-f0-9]{64}$/
  const tasks = { ready: 0, unsupported: 0 }
  for (const taskToml of taskFiles) {
    const directory = dirname(taskToml)
    const where = label(directory)
    const before = findings.filter(
      (finding) => finding.level === "error"
    ).length
    const text = readFileSync(taskToml, "utf8")
    const instruction = join(directory, "instruction.md")
    if (
      !isRegularFile(instruction) ||
      !readFileSync(instruction, "utf8").trim()
    ) {
      error(where, "needs a non-empty instruction.md.")
    }
    if (!isRegularFile(join(directory, "tests", "test.sh")))
      error(where, "needs tests/test.sh (the Linux verifier).")
    const hasDockerfile = isRegularFile(
      join(directory, "environment", "Dockerfile")
    )
    const image = tomlValue(text, "docker_image")
    if (!image && !hasDockerfile)
      error(
        where,
        "has neither environment.docker_image nor environment/Dockerfile."
      )
    if (
      image &&
      !hasDockerfile &&
      !pinned.test(image) &&
      !pinned.test(String(pins[image] ?? ""))
    ) {
      error(
        where,
        "image " +
          image +
          " is not pinned; map it to docker.io/...@sha256:<digest> in trunchbull.harbor-images.json."
      )
    }
    if (hasDockerfile) {
      let size = 0
      walk(join(directory, "environment"), (path, entry) => {
        if (entry.isSymbolicLink())
          error(
            where,
            label(path) +
              " is a symbolic link; build contexts allow regular files only."
          )
        else size += fileStat(path)?.size ?? 0
      })
      if (size > LIMITS.harborEnvironmentBytes)
        error(
          where,
          "environment/ is " + mb(size) + "; the build-context limit is 100 MB."
        )
      note(
        where,
        "builds from environment/Dockerfile: built once when the release is published; these cases cannot run on self-hosted runners."
      )
    }
    for (const name of [
      "docker-compose.yaml",
      "docker-compose.yml",
      "compose.yaml",
      "compose.yml",
    ]) {
      if (isRegularFile(join(directory, "environment", name)))
        error(
          where,
          "multi-container Docker Compose environments are not supported."
        )
    }
    if (/^\s*\[\[\s*steps\s*\]\]/m.test(text))
      error(where, "multi-step Harbor tasks are not supported.")
    if (
      /^\s*\[\[\s*environment\.mcp_servers\s*\]\]/m.test(text) ||
      /^\s*mcp_servers\s*=\s*\[\s*[^\]\s]/m.test(text)
    ) {
      error(where, "environment-managed MCP servers are not supported.")
    }
    if (
      Number(tomlValue(text, "gpus") ?? 0) > 0 ||
      /^\s*\[environment\.tpu\]/m.test(text)
    ) {
      error(where, "GPU and TPU environments are not supported.")
    }
    const os = tomlValue(text, "os")
    if (os !== undefined && os !== "linux")
      error(where, "requires " + os + "; only Linux sandboxes are supported.")
    const cpus = tomlValue(text, "cpus")
    const memory = tomlValue(text, "memory_mb")
    const storage = tomlValue(text, "storage_mb")
    if (cpus !== undefined && cpus > LIMITS.harborMaxCpus)
      error(where, "requests " + cpus + " CPUs; the sandbox provides 4.")
    if (memory !== undefined && memory > LIMITS.harborMaxMemoryMb)
      error(
        where,
        "requests " + memory + " MB of memory; the maximum is 12,288 MB."
      )
    if (storage !== undefined && storage > LIMITS.harborMaxStorageMb)
      error(
        where,
        "requests " + storage + " MB of storage; the maximum is 20,480 MB."
      )
    if (
      (cpus !== undefined && cpus < LIMITS.harborMinCpus) ||
      (memory !== undefined && memory < LIMITS.harborMinMemoryMb)
    ) {
      error(where, "sandboxes need at least 0.25 CPUs and 256 MB of memory.")
    }
    const timeout = tomlValue(text, "timeout_sec")
    if (timeout !== undefined && timeout > LIMITS.trialTimeoutSeconds) {
      warn(
        where,
        "asks for " +
          timeout +
          " s of agent time; trials are capped at 23 hours."
      )
    }
    const environmentDirectory = join(directory, "environment") + sep
    walk(directory, (path) => {
      if (
        !path.startsWith(environmentDirectory) &&
        (fileStat(path)?.size ?? 0) > LIMITS.harborTaskFileBytes
      ) {
        error(
          where,
          label(path) +
            " is over 12 MB; embedded task and verifier files are limited to 12 MB."
        )
      }
    })
    if (findings.filter((finding) => finding.level === "error").length > before)
      tasks.unsupported += 1
    else tasks.ready += 1
  }
  return { kind: "harbor", tasks: taskFiles.length, ...tasks }
}

// --------------------------------------------------------------- repository

function checkRepositoryFiles() {
  let total = 0
  let files = 0
  let protectedFiles = 0
  walk(root, (path, entry) => {
    if (!entry.isFile()) return
    const size = fileStat(path).size
    const relativePath = label(path)
    total += size
    files += 1
    const name = basename(path)
    if (name === ".env" || name.startsWith(".env.")) {
      warn(
        relativePath,
        "is an .env file; it is never published. Do not commit secrets."
      )
    }
    if (isProtected(relativePath)) {
      protectedFiles += 1
      if (size > LIMITS.protectedFileBytes) {
        error(
          relativePath,
          "is protected and " +
            mb(size) +
            "; protected files are limited to 10 MB each."
        )
      }
    } else if (size > LIMITS.gitFileBytes) {
      error(
        relativePath,
        "is " +
          mb(size) +
          "; Git files are limited to 32 MiB. Split it, or protect it if it is under 10 MB."
      )
    }
  })
  if (total > LIMITS.repositoryBytes) {
    error(
      ".",
      "the working tree is " + mb(total) + "; a Repository is limited to 1 GB."
    )
  } else if (total > LIMITS.gitPushBytes) {
    note(
      ".",
      "the working tree is " +
        mb(total) +
        "; one push is limited to 64 MiB, so push the history in several commits."
    )
  }
  if (files > LIMITS.gitPushObjects) {
    note(
      ".",
      "there are " +
        count(files) +
        " files; one push is limited to 50,000 Git objects."
    )
  }
  return { files, bytes: total, protectedFiles }
}

// --------------------------------------------------------------------- main

const configPath = CONFIG_NAMES.map((name) => join(root, name)).find(
  isRegularFile
)
const taskFiles = []
if (!configPath) {
  walk(root, (path) => {
    if (basename(path) === "task.toml") taskFiles.push(path)
  })
  taskFiles.sort()
}

let summary
if (configPath) summary = await checkBenchmark(configPath)
else if (taskFiles.length) summary = await checkHarbor(taskFiles)
else
  error(
    ".",
    "found neither benchmark.config.ts nor any Harbor task.toml under " +
      root +
      "."
  )
const files = checkRepositoryFiles()

const errors = findings.filter((finding) => finding.level === "error")
const warnings = findings.filter((finding) => finding.level === "warning")
if (json) {
  process.stdout.write(
    JSON.stringify(
      { ok: errors.length === 0, summary: summary ?? null, files, findings },
      null,
      2
    ) + "\n"
  )
} else {
  const shown = 60
  for (const finding of findings.slice(0, shown)) {
    process.stdout.write(
      finding.level.toUpperCase().padEnd(8) +
        finding.where +
        ": " +
        finding.message +
        "\n"
    )
  }
  if (findings.length > shown) {
    process.stdout.write(
      "... and " +
        count(findings.length - shown) +
        " more; rerun with --json for all of them.\n"
    )
  }
  if (summary)
    process.stdout.write(
      "\nSummary\n" + JSON.stringify({ ...summary, files }, null, 2) + "\n"
    )
  process.stdout.write(
    "\n" +
      (errors.length ? "FAILED" : "OK") +
      ": " +
      errors.length +
      " error(s), " +
      warnings.length +
      " warning(s).\n"
  )
}
process.exitCode = errors.length ? 1 : 0
