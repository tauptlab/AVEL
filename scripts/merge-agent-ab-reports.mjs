#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!["--codex", "--claude", "--output"].includes(flag)) {
      throw new Error(`Unknown option "${flag ?? ""}".`);
    }
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Option "${flag}" requires a value.`);
    }
    options[flag.slice(2)] = resolve(value);
  }
  for (const name of ["codex", "claude", "output"]) {
    if (options[name] === undefined) {
      throw new Error(`--${name} is required.`);
    }
  }
  return options;
}

function conditionRun(report, condition) {
  const run = report.runs.find((item) => item.condition === condition);
  if (run === undefined) {
    throw new Error(`Report is missing condition "${condition}".`);
  }
  return run;
}

function reduction(source, avel) {
  return {
    source,
    avel,
    delta: avel - source,
    reduction_fraction: (source - avel) / source,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const codex = JSON.parse(await readFile(options.codex, "utf8"));
  const claude = JSON.parse(await readFile(options.claude, "utf8"));
  if (codex.experiment_id !== claude.experiment_id) {
    throw new Error("Experiment IDs differ.");
  }
  if (
    codex.design.structured_output_schema_sha256 !==
    claude.design.structured_output_schema_sha256
  ) {
    throw new Error("Structured output schemas differ.");
  }
  if (JSON.stringify(codex.prompts) !== JSON.stringify(claude.prompts)) {
    throw new Error("Prompt inputs differ.");
  }

  const codexSource = conditionRun(codex, "source");
  const codexAvel = conditionRun(codex, "avel");
  const claudeSource = conditionRun(claude, "source");
  const claudeAvel = conditionRun(claude, "avel");
  const runs = [...codex.runs, ...claude.runs];

  const answerCorrect = runs.reduce(
    (sum, run) => sum + run.score.answer_correct,
    0,
  );
  const questionCount = runs.reduce(
    (sum, run) => sum + run.score.question_count,
    0,
  );
  const evidenceGrounded = runs.reduce(
    (sum, run) => sum + run.score.evidence_grounded,
    0,
  );
  const codexSourceUsage = codexSource.model_result.usage;
  const codexAvelUsage = codexAvel.model_result.usage;
  const claudeSourceUsage = claudeSource.model_result.usage;
  const claudeAvelUsage = claudeAvel.model_result.usage;

  const report = {
    report_version: "0.1",
    experiment_id: codex.experiment_id,
    evidence_level: "E3-pilot",
    claim_boundary:
      "One run per model-condition pair on one fixed real-video detector trace. Accuracy is descriptive and not a statistical generalization.",
    design: {
      ...codex.design,
      coordinate_semantics_control:
        "Each condition receives its own equivalent bbox coordinate rule.",
    },
    environment: {
      node: codex.environment.node,
      platform: codex.environment.platform,
      arch: codex.environment.arch,
      cpu: codex.environment.cpu,
      codex_cli: codex.environment.codex_cli,
      claude_code: claude.environment.claude_code,
      tokenizer: codex.environment.tokenizer,
      actual_models: {
        codex: codexSource.model_result.actual_model,
        claude: claudeSource.model_result.actual_model,
      },
    },
    prompts: codex.prompts,
    runs,
    summary: {
      quality: {
        answer_correct: answerCorrect,
        answer_total: questionCount,
        answer_accuracy: answerCorrect / questionCount,
        evidence_grounded: evidenceGrounded,
        evidence_total: questionCount,
        evidence_grounding_rate: evidenceGrounded / questionCount,
        per_provider: {
          codex: codex.summary.codex,
          claude: claude.summary.claude,
        },
      },
      representation_tokens_o200k_base: reduction(
        codex.prompts.source.representation_o200k_base_tokens,
        codex.prompts.avel.representation_o200k_base_tokens,
      ),
      full_prompt_tokens_o200k_base: reduction(
        codex.prompts.source.o200k_base_tokens,
        codex.prompts.avel.o200k_base_tokens,
      ),
      codex_reported_input_tokens: reduction(
        codexSourceUsage.input_tokens,
        codexAvelUsage.input_tokens,
      ),
      codex_reported_total_tokens: reduction(
        codexSourceUsage.input_tokens + codexSourceUsage.output_tokens,
        codexAvelUsage.input_tokens + codexAvelUsage.output_tokens,
      ),
      claude_reported_effective_input_tokens: reduction(
        claudeSourceUsage.effective_input_tokens,
        claudeAvelUsage.effective_input_tokens,
      ),
      claude_reported_total_tokens: reduction(
        claudeSourceUsage.effective_input_tokens +
          claudeSourceUsage.output_tokens,
        claudeAvelUsage.effective_input_tokens +
          claudeAvelUsage.output_tokens,
      ),
      claude_reported_cost_usd: reduction(
        claudeSource.model_result.total_cost_usd,
        claudeAvel.model_result.total_cost_usd,
      ),
      elapsed_ms: {
        codex: reduction(
          codexSource.model_result.elapsed_ms,
          codexAvel.model_result.elapsed_ms,
        ),
        claude: reduction(
          claudeSource.model_result.elapsed_ms,
          claudeAvel.model_result.elapsed_ms,
        ),
        interpretation:
          "Single-run wall-clock values are informational and may reflect service variance and condition order.",
      },
    },
  };

  await writeFile(options.output, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(
    `${JSON.stringify(report.summary, null, 2)}\n`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
