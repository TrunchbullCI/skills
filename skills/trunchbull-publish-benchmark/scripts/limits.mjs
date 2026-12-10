// Trunchbull platform limits the preflight check enforces. Each value mirrors
// the platform's own constant; the Trunchbull repository tests that they
// still match.

export const LIMITS = {
  // Benchmark authoring
  releaseCases: 25_000,
  promptCharacters: 50_000,
  systemPromptCharacters: 50_000,
  descriptionCharacters: 2_000,
  titleCharacters: 120,
  licenseCharacters: 120,
  idCharacters: 120,
  tags: 24,
  configEvals: 1_000,
  configTools: 64,
  caseTools: 64,
  caseGroups: 64,
  // Attachments
  caseAttachments: 8,
  attachmentBytes: 10_000_000,
  caseAttachmentBytes: 20_000_000,
  releaseAttachments: 25_000,
  releaseAttachmentBytes: 2_000_000_000,
  // Transformers
  transformerSources: 16,
  transformerSourceBytes: 50_000_000,
  transformerTotalBytes: 200_000_000,
  // Graders
  graders: 4,
  graderContextBytes: 100_000_000,
  graderContextFiles: 100_000,
  graderRequestBytes: 8_000_000,
  graderResponseBytes: 64_000,
  graderInlineAttachmentBytes: 4_500_000,
  graderRequestTimeoutMs: 60_000,
  // Git storage
  gitFileBytes: 32 * 1_024 * 1_024,
  gitPushBytes: 64 * 1_024 * 1_024,
  gitPushObjects: 50_000,
  repositoryBytes: 1_000_000_000,
  protectedFileBytes: 10_000_000,
  // Harbor tasks
  harborTaskFileBytes: 12_000_000,
  harborEnvironmentBytes: 100_000_000,
  harborMaxCpus: 4,
  harborMinCpus: 0.25,
  harborMaxMemoryMb: 12_288,
  harborMinMemoryMb: 256,
  harborMaxStorageMb: 20_480,
  trialTimeoutSeconds: 23 * 60 * 60,
}

export const ATTACHMENT_MEDIA_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]

export const BUILT_IN_EVALUATORS = [
  "non_empty",
  "exact",
  "contains",
  "answer_bank",
  "gsm8k",
  "tool_call_syntax",
]

export const GRADER_INSTANCE_TYPES = ["basic", "standard-1", "standard-2"]

export const CONFIG_FIELDS = [
  "protocolVersion",
  "title",
  "version",
  "description",
  "license",
  "homepage",
  "provenance",
  "tags",
  "defaults",
  "tools",
  "evals",
  "graders",
  "metrics",
  "headline",
  "groups",
  "settings",
]

export const EVAL_FIELDS = [
  "id",
  "groups",
  "title",
  "description",
  "systemPrompt",
  "prompt",
  "tools",
  "attachments",
  "evaluate",
  "disclosure",
  "cases",
]

export const CASE_FIELDS = [
  "id",
  "groups",
  "prompt",
  "description",
  "systemPrompt",
  "tools",
  "attachments",
  "data",
  "evaluate",
  "disclosure",
]

export const CSV_COLUMNS = ["id", "prompt", "expected", "description"]
