#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  access,
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { get_encoding } from "tiktoken";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
);
const defaultManifest = join(
  repositoryRoot,
  "evaluation",
  "real-video",
  "opencv-vtest-rd-v0.1.json",
);
const defaultInputDir = join(
  repositoryRoot,
  "evaluation",
  "external",
  "opencv-vtest",
  "agent-rd",
);

const answerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["answers"],
  properties: {
    answers: {
      type: "array",
      minItems: 8,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["question_id", "answer", "evidence"],
        properties: {
          question_id: { type: "string" },
          answer: { type: "string" },
          evidence: { type: "string" },
        },
      },
    },
  },
};

function parseArgs(args) {
  const options = {
    manifest: defaultManifest,
    inputDir: defaultInputDir,
    report: undefined,
    providers: ["codex", "claude"],
    codexModel: "gpt-5.6-sol",
    claudeModel: "sonnet",
    claudeBudget: 0.25,
    dryRun: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--dry-run") {
      options.dryRun = true;
      continue;
    }
    const value = args[index + 1];
    if (
      ![
        "--manifest",
        "--input-dir",
        "--report",
        "--providers",
        "--codex-model",
        "--claude-model",
        "--max-claude-budget",
      ].includes(flag)
    ) {
      throw new Error(`Unknown option "${flag}".`);
    }
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Option "${flag}" requires a value.`);
    }
    index += 1;
    switch (flag) {
      case "--manifest":
        options.manifest = resolve(value);
        break;
      case "--input-dir":
        options.inputDir = resolve(value);
        break;
      case "--report":
        options.report = resolve(value);
        break;
      case "--providers":
        options.providers = value.split(",").map((item) => item.trim());
        break;
      case "--codex-model":
        options.codexModel = value;
        break;
      case "--claude-model":
        options.claudeModel = value;
        break;
      case "--max-claude-budget":
        options.claudeBudget = Number(value);
        break;
    }
  }

  for (const provider of options.providers) {
    if (!["codex", "claude"].includes(provider)) {
      throw new Error(`Unsupported provider "${provider}".`);
    }
  }
  if (!Number.isFinite(options.claudeBudget) || options.claudeBudget <= 0) {
    throw new Error("--max-claude-budget must be greater than zero.");
  }
  return options;
}

function run(command, args, options = {}) {
  const started = process.hrtime.bigint();
  const result = spawnSync(command, args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      [
        `"${command}" exited with ${result.status}.`,
        result.stdout,
        result.stderr,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return { ...result, elapsedMs };
}

async function claudeCommand() {
  if (process.platform !== "win32") {
    return { command: "claude", prefix: [] };
  }

  const pathEntries = (process.env.PATH ?? "").split(";");
  for (const pathEntry of pathEntries) {
    if (pathEntry.length === 0) {
      continue;
    }
    const cli = join(
      pathEntry,
      "node_modules",
      "@anthropic-ai",
      "claude-code",
      "cli.js",
    );
    try {
      await access(cli);
      return { command: process.execPath, prefix: [cli] };
    } catch {
      // Continue searching the PATH entry that owns the npm shim.
    }
  }
  throw new Error("Unable to resolve the installed Claude Code CLI.");
}

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function buildPrompt(
  conditionId,
  conditionLabel,
  representation,
  questions,
) {
  const coordinateLegend =
    conditionId === "source"
      ? "OpenLABEL bbox val is [center_x,center_y,width,height]."
      : "AVEL bbox_xywh is [top_left_x,top_left_y,width,height].";
  const questionText = questions
    .map(
      (question) =>
        `${question.question_id}: ${question.question}`,
    )
    .join("\n");
  return `Fixed metadata QA evaluation.

The DATA describes outputs from a people detector on sampled video frames. It
does not prove that every visible person was detected. Use only facts explicitly
present in DATA. Do not use tools or outside knowledge.

Coordinate rule: ${coordinateLegend}

Return one answer for every question using the exact requested answer format.
For evidence, use only compact locators such as
"frame=200;object=person:f0200:d00"; separate multiple locators with "|". The
response must match the provided JSON schema.

CONDITION: ${conditionLabel}

QUESTIONS
${questionText}

DATA
${representation}`;
}

function o200kTokens(text) {
  const encoding = get_encoding("o200k_base");
  try {
    return encoding.encode(text).length;
  } finally {
    encoding.free();
  }
}

function parseJsonText(text) {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/u);
    if (match?.[1] !== undefined) {
      return JSON.parse(match[1]);
    }
    throw new Error(`Model response is not JSON: ${trimmed.slice(0, 500)}`);
  }
}

function validateResponse(value, questions) {
  if (
    value === null ||
    typeof value !== "object" ||
    !Array.isArray(value.answers)
  ) {
    throw new Error("Model response does not contain an answers array.");
  }
  const expectedIds = new Set(
    questions.map((question) => question.question_id),
  );
  const seen = new Set();
  for (const answer of value.answers) {
    if (
      answer === null ||
      typeof answer !== "object" ||
      typeof answer.question_id !== "string" ||
      typeof answer.answer !== "string" ||
      typeof answer.evidence !== "string"
    ) {
      throw new Error("Model response contains a malformed answer.");
    }
    if (!expectedIds.has(answer.question_id)) {
      throw new Error(`Unexpected question ID "${answer.question_id}".`);
    }
    if (seen.has(answer.question_id)) {
      throw new Error(`Duplicate question ID "${answer.question_id}".`);
    }
    seen.add(answer.question_id);
  }
  if (seen.size !== expectedIds.size) {
    throw new Error(
      `Expected ${expectedIds.size} answers, received ${seen.size}.`,
    );
  }
  return value;
}

function scoreResponse(response, questions) {
  const answers = new Map(
    response.answers.map((answer) => [answer.question_id, answer]),
  );
  const perQuestion = questions.map((question) => {
    const actual = answers.get(question.question_id);
    const answerCorrect =
      actual.answer.trim().toLowerCase() ===
      question.expected_answer.toLowerCase();
    const evidence = actual.evidence.toLowerCase();
    const evidenceGrounded = question.evidence_terms.every((term) => {
      const normalized = String(term).toLowerCase();
      return /^\d+$/u.test(normalized)
        ? new RegExp(`(?:^|[|;])frame=${normalized}(?:[;|]|$)`, "u").test(
            evidence,
          )
        : evidence.includes(normalized);
    });
    return {
      question_id: question.question_id,
      expected_answer: question.expected_answer,
      actual_answer: actual.answer,
      evidence: actual.evidence,
      answer_correct: answerCorrect,
      evidence_grounded: evidenceGrounded,
    };
  });
  const answerCorrect = perQuestion.filter(
    (item) => item.answer_correct,
  ).length;
  const evidenceGrounded = perQuestion.filter(
    (item) => item.evidence_grounded,
  ).length;
  return {
    question_count: questions.length,
    answer_correct: answerCorrect,
    answer_accuracy: answerCorrect / questions.length,
    evidence_grounded: evidenceGrounded,
    evidence_grounding_rate: evidenceGrounded / questions.length,
    per_question: perQuestion,
  };
}

function parseCodexEvents(stdout) {
  return stdout
    .split(/\r?\n/u)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

async function runCodex({
  prompt,
  model,
  schemaPath,
  resultPath,
  questions,
}) {
  const execution = run("codex", [
    "exec",
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--model",
    model,
    "-c",
    'model_reasoning_effort="low"',
    "-C",
    repositoryRoot,
    "--output-schema",
    schemaPath,
    "--output-last-message",
    resultPath,
    prompt,
  ]);
  const events = parseCodexEvents(execution.stdout);
  const turnCompleted = [...events]
    .reverse()
    .find((event) => event.type === "turn.completed");
  const rawResponse = await readFile(resultPath, "utf8");
  const response = validateResponse(parseJsonText(rawResponse), questions);
  return {
    requested_model: model,
    actual_model: model,
    elapsed_ms: execution.elapsedMs,
    usage: turnCompleted?.usage ?? null,
    response,
    event_count: events.length,
  };
}

function claudeUsage(result) {
  const modelEntries = Object.entries(result.modelUsage ?? {});
  const aggregate = modelEntries.reduce(
    (sum, [, usage]) => ({
      input_tokens: sum.input_tokens + (usage.inputTokens ?? 0),
      output_tokens: sum.output_tokens + (usage.outputTokens ?? 0),
      cache_creation_input_tokens:
        sum.cache_creation_input_tokens +
        (usage.cacheCreationInputTokens ?? 0),
      cache_read_input_tokens:
        sum.cache_read_input_tokens + (usage.cacheReadInputTokens ?? 0),
      cost_usd: sum.cost_usd + (usage.costUSD ?? 0),
    }),
    {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      cost_usd: 0,
    },
  );
  return {
    ...aggregate,
    effective_input_tokens:
      aggregate.input_tokens +
      aggregate.cache_creation_input_tokens +
      aggregate.cache_read_input_tokens,
  };
}

async function runClaude({
  command,
  prefix,
  rawResultPath,
  prompt,
  model,
  budget,
  questions,
}) {
  const execution = run(command, [
    ...prefix,
    "-p",
    prompt,
    "--model",
    model,
    "--tools",
    "",
    "--system-prompt",
    "You are a deterministic metadata QA evaluator. Do not use tools.",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(answerSchema),
    "--max-turns",
    "2",
    "--max-budget-usd",
    String(budget),
    "--no-session-persistence",
    "--disable-slash-commands",
    "--no-chrome",
  ]);
  const result = JSON.parse(execution.stdout);
  await writeFile(rawResultPath, `${JSON.stringify(result, null, 2)}\n`);
  return parseClaudeResult(result, {
    model,
    questions,
    elapsedMs: execution.elapsedMs,
  });
}

function parseClaudeResult(
  result,
  {
    model,
    questions,
    elapsedMs,
  },
) {
  const objectCandidates = [
    result.structured_output,
    result.output,
  ].filter(
    (candidate) =>
      candidate !== undefined &&
      candidate !== null &&
      typeof candidate === "object",
  );
  let responseValue = objectCandidates.find(
    (candidate) =>
      Array.isArray(candidate.answers),
  );
  if (responseValue === undefined) {
    for (const candidate of [result.result, result.output]) {
      if (typeof candidate !== "string") {
        continue;
      }
      try {
        const parsed = parseJsonText(candidate);
        if (
          parsed !== null &&
          typeof parsed === "object" &&
          Array.isArray(parsed.answers)
        ) {
          responseValue = parsed;
          break;
        }
      } catch {
        // A human-readable completion may accompany structured_output.
      }
    }
  }
  if (responseValue === undefined) {
    throw new Error("Claude response did not satisfy the answer schema.");
  }
  const response = validateResponse(responseValue, questions);
  const actualModel =
    Object.keys(result.modelUsage ?? {})[0] ?? model;
  return {
    requested_model: model,
    actual_model: actualModel,
    elapsed_ms: elapsedMs,
    usage: claudeUsage(result),
    total_cost_usd: result.total_cost_usd ?? null,
    response,
    turns: result.num_turns ?? null,
  };
}

function summarize(runs, provider) {
  const providerRuns = runs.filter((run) => run.provider === provider);
  const source = providerRuns.find((run) => run.condition === "source");
  const avel = providerRuns.find((run) => run.condition === "avel");
  if (source === undefined || avel === undefined) {
    return undefined;
  }
  return {
    source_answer_accuracy: source.score.answer_accuracy,
    avel_answer_accuracy: avel.score.answer_accuracy,
    answer_accuracy_delta:
      avel.score.answer_accuracy - source.score.answer_accuracy,
    source_evidence_grounding_rate:
      source.score.evidence_grounding_rate,
    avel_evidence_grounding_rate:
      avel.score.evidence_grounding_rate,
    evidence_grounding_delta:
      avel.score.evidence_grounding_rate -
      source.score.evidence_grounding_rate,
    source_elapsed_ms: source.model_result.elapsed_ms,
    avel_elapsed_ms: avel.model_result.elapsed_ms,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(await readFile(options.manifest, "utf8"));
  const sourceDocument = JSON.parse(
    await readFile(
      join(options.inputDir, "vtest-hog.openlabel.json"),
      "utf8",
    ),
  );
  const agentView = JSON.parse(
    await readFile(
      join(options.inputDir, "vtest-hog.agent-view.json"),
      "utf8",
    ),
  );
  const representations = {
    source: JSON.stringify(sourceDocument),
    avel: JSON.stringify(agentView),
  };
  const prompts = Object.fromEntries(
    Object.entries(representations).map(([condition, representation]) => {
      const prompt = buildPrompt(
        condition,
        condition === "source"
          ? "minified OpenLABEL source metadata"
          : "AVEL temporal agent view",
        representation,
        manifest.agent_questions,
      );
      return [
        condition,
        {
          prompt,
          sha256: sha256(prompt),
          bytes: Buffer.byteLength(prompt),
          o200k_base_tokens: o200kTokens(prompt),
          representation_bytes: Buffer.byteLength(representation),
          representation_o200k_base_tokens: o200kTokens(representation),
        },
      ];
    }),
  );

  if (options.dryRun) {
    process.stdout.write(
      `${JSON.stringify(
        {
          report_version: "0.1",
          dry_run: true,
          experiment_id: manifest.experiment_id,
          question_count: manifest.agent_questions.length,
          prompts: Object.fromEntries(
            Object.entries(prompts).map(([condition, value]) => [
              condition,
              {
                sha256: value.sha256,
                bytes: value.bytes,
                o200k_base_tokens: value.o200k_base_tokens,
                representation_bytes: value.representation_bytes,
                representation_o200k_base_tokens:
                  value.representation_o200k_base_tokens,
              },
            ]),
          ),
        },
        null,
        2,
      )}\n`,
    );
    return;
  }

  await mkdir(options.inputDir, { recursive: true });
  const schemaPath = join(options.inputDir, "agent-answer.schema.json");
  await writeFile(schemaPath, `${JSON.stringify(answerSchema, null, 2)}\n`);

  const codexVersion = options.providers.includes("codex")
    ? run("codex", ["--version"]).stdout.trim()
    : null;
  const claudeExecutable = options.providers.includes("claude")
    ? await claudeCommand()
    : null;
  const claudeVersion =
    claudeExecutable === null
      ? null
      : run(claudeExecutable.command, [
          ...claudeExecutable.prefix,
          "--version",
        ]).stdout.trim();
  const runs = [];

  for (const provider of options.providers) {
    const order =
      provider === "codex"
        ? ["source", "avel"]
        : ["avel", "source"];
    for (let orderIndex = 0; orderIndex < order.length; orderIndex += 1) {
      const condition = order[orderIndex];
      const promptData = prompts[condition];
      let modelResult;
      if (provider === "codex") {
        modelResult = await runCodex({
          prompt: promptData.prompt,
          model: options.codexModel,
          schemaPath,
          resultPath: join(
            options.inputDir,
            `codex-${condition}-response.json`,
          ),
          questions: manifest.agent_questions,
        });
      } else {
        const rawResultPath = join(
          options.inputDir,
          `claude-${condition}-raw.json`,
        );
        modelResult = await runClaude({
          command: claudeExecutable.command,
          prefix: claudeExecutable.prefix,
          rawResultPath,
          prompt: promptData.prompt,
          model: options.claudeModel,
          budget: options.claudeBudget,
          questions: manifest.agent_questions,
        });
      }
      runs.push({
        provider,
        condition,
        order_index: orderIndex,
        prompt: {
          sha256: promptData.sha256,
          bytes: promptData.bytes,
          o200k_base_tokens: promptData.o200k_base_tokens,
          representation_bytes: promptData.representation_bytes,
          representation_o200k_base_tokens:
            promptData.representation_o200k_base_tokens,
        },
        model_result: modelResult,
        score: scoreResponse(
          modelResult.response,
          manifest.agent_questions,
        ),
      });
    }
  }

  const report = {
    report_version: "0.1",
    experiment_id: manifest.experiment_id,
    evidence_level: "E3-pilot",
    claim_boundary:
      "One run per condition on one fixed real-video detector trace. This is a pilot, not a statistical model benchmark.",
    design: {
      conditions: {
        source: "minified OpenLABEL source metadata",
        avel: "AVEL temporal agent view derived from the same observations",
      },
      models: {
        codex: options.codexModel,
        claude: options.claudeModel,
      },
      replications_per_model_condition: 1,
      question_count: manifest.agent_questions.length,
      structured_output_schema_sha256: sha256(
        JSON.stringify(answerSchema),
      ),
      provider_condition_order: {
        codex: ["source", "avel"],
        claude: ["avel", "source"],
      },
      coordinate_semantics_control:
        "Each condition receives its own equivalent bbox coordinate rule.",
      external_tools_disabled: true,
    },
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? "unknown",
      codex_cli: codexVersion,
      claude_code: claudeVersion,
      tokenizer: {
        implementation: "tiktoken",
        encoding: "o200k_base",
      },
    },
    prompts: Object.fromEntries(
      Object.entries(prompts).map(([condition, value]) => [
        condition,
        {
          sha256: value.sha256,
          bytes: value.bytes,
          o200k_base_tokens: value.o200k_base_tokens,
          representation_bytes: value.representation_bytes,
          representation_o200k_base_tokens:
            value.representation_o200k_base_tokens,
        },
      ]),
    ),
    runs,
    summary: Object.fromEntries(
      options.providers
        .map((provider) => [provider, summarize(runs, provider)])
        .filter(([, value]) => value !== undefined),
    ),
  };

  const output = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(join(options.inputDir, "agent-ab-report.json"), output);
  if (options.report !== undefined) {
    await mkdir(dirname(options.report), { recursive: true });
    await writeFile(options.report, output);
  }
  process.stdout.write(output);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
