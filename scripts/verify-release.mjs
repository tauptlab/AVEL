import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const repositoryRoot = resolve(import.meta.dirname, "..");
const temporaryRoot = mkdtempSync(join(tmpdir(), "avel-release-check-"));
const requirePublishable = process.argv.includes("--require-publishable");
const manifest = JSON.parse(
  readFileSync(join(repositoryRoot, "package.json"), "utf8"),
);
const licenseDeclared =
  typeof manifest.license === "string" &&
  manifest.license !== "UNLICENSED" &&
  existsSync(join(repositoryRoot, "LICENSE"));
const publishBlockers = [
  ...(manifest.private === true ? ["package is private"] : []),
  ...(licenseDeclared ? [] : ["license is not declared"]),
];

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(
      [
        `${command} ${args.join(" ")} failed with exit ${result.status}.`,
        result.stdout,
        result.stderr,
      ].join("\n"),
    );
  }
  return result.stdout;
}

function runNpm(args, cwd) {
  const npmEntry = process.env.npm_execpath;
  if (npmEntry !== undefined && existsSync(npmEntry)) {
    return run(process.execPath, [npmEntry, ...args], cwd);
  }
  if (process.platform === "win32") {
    for (const pathEntry of (process.env.PATH ?? "").split(delimiter)) {
      const candidate = join(
        pathEntry,
        "node_modules",
        "npm",
        "bin",
        "npm-cli.js",
      );
      if (existsSync(candidate)) {
        return run(process.execPath, [candidate, ...args], cwd);
      }
    }
  }
  return run("npm", args, cwd);
}

try {
  const packOutput = runNpm(
    [
      "pack",
      "--ignore-scripts",
      "--json",
      "--pack-destination",
      temporaryRoot,
    ],
    repositoryRoot,
  );
  const packed = JSON.parse(packOutput);
  assert.ok(Array.isArray(packed) && packed.length === 1);
  const descriptor = packed[0];
  assert.equal(descriptor.name, manifest.name);
  assert.equal(descriptor.version, manifest.version);

  const paths = new Set(
    descriptor.files.map((file) => file.path),
  );
  const requiredFiles = [
    "README.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "LICENSE",
    "NOTICE",
    "SECURITY.md",
    "benchmarks/baseline-node22-win32-x64.json",
    "benchmarks/evaluation-baseline-node22-win32-x64.json",
    "benchmarks/ffmpeg-media-evaluation-node22-win32-x64.json",
    "benchmarks/real-video-agent-prep-node22-win32-x64.json",
    "benchmarks/agent-ab-real-video-node22-win32-x64.json",
    "dist/src/index.js",
    "dist/src/index.d.ts",
    "dist/src/cli.js",
    "dist/src/agent-view.js",
    "dist/src/agent-view.d.ts",
    "dist/src/evaluation.js",
    "dist/src/evaluation-runner.js",
    "schema/avel-0.1.schema.json",
    "schema/avel-0.1.schema.sha256",
    "docs/spec-v0.1.md",
    "docs/evaluation.md",
    "evaluation/avel-eval-0.1.schema.json",
    "evaluation/avel-eval-0.1.schema.sha256",
    "evaluation/corpus-v0.1.json",
    "evaluation/fixtures/crossing-persons.onvif.xml",
    "evaluation/fixtures/crossing-persons.openlabel.json",
    "evaluation/fixtures/opencv-vtest-hog.openlabel.json",
    "evaluation/media/ffmpeg-crossing-markers-h264.mp4",
    "evaluation/media/ffmpeg-crossing-markers.openlabel.json",
    "evaluation/real-video/opencv-vtest-rd-v0.1.json",
    "evaluation/real-video/requirements.txt",
    "examples/onvif-metadata.xml",
    "examples/openlabel-camera.json",
  ];
  for (const required of requiredFiles) {
    assert.equal(paths.has(required), true, `package is missing ${required}`);
  }
  assert.equal(
    [...paths].some((path) => path.startsWith("evaluation/external/")),
    false,
    "package must exclude downloaded media and local Python environments",
  );
  assert.ok(
    descriptor.unpackedSize < 5_000_000,
    `package unpacked size is unexpectedly large: ${descriptor.unpackedSize}`,
  );

  const tarball = join(temporaryRoot, descriptor.filename);
  assert.equal(existsSync(tarball), true);
  runNpm(["init", "--yes"], temporaryRoot);
  runNpm(["install", "--ignore-scripts", tarball], temporaryRoot);

  run(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      [
        'const api = await import("avel-lang");',
        'if (typeof api.validateRecord !== "function") process.exit(1);',
        'if (typeof api.convertOnvifMetadata !== "function") process.exit(1);',
        'if (typeof api.convertOpenLabel !== "function") process.exit(1);',
        'if (typeof api.compareAdapters !== "function") process.exit(1);',
        'if (typeof api.evaluateCorpus !== "function") process.exit(1);',
        'if (typeof api.evaluateAdapterScenario !== "function") process.exit(1);',
        'if (typeof api.createTemporalAgentView !== "function") process.exit(1);',
        'const evalApi = await import("avel-lang/evaluation");',
        'if (typeof evalApi.evaluateCorpus !== "function") process.exit(1);',
      ].join(" "),
    ],
    temporaryRoot,
  );

  const executable = join(
    temporaryRoot,
    "node_modules",
    "avel-lang",
    "dist",
    "src",
    "cli.js",
  );
  const help = run(process.execPath, [executable], temporaryRoot);
  assert.match(help, /AVEL 0\.1 reference CLI/u);

  console.log(
    JSON.stringify(
      {
        package: descriptor.filename,
        files: descriptor.entryCount,
        packed_bytes: descriptor.size,
        unpacked_bytes: descriptor.unpackedSize,
        consumer_import: "passed",
        cli_smoke: "passed",
        registry_publishable: publishBlockers.length === 0,
        publish_blockers: publishBlockers,
      },
      null,
      2,
    ),
  );
  if (requirePublishable && publishBlockers.length > 0) {
    throw new Error(
      `Package is not publishable: ${publishBlockers.join(", ")}.`,
    );
  }
} finally {
  const resolvedTemporaryRoot = resolve(temporaryRoot);
  const resolvedSystemTemp = resolve(tmpdir());
  if (
    resolvedTemporaryRoot.startsWith(
      `${resolvedSystemTemp}${process.platform === "win32" ? "\\" : "/"}`,
    ) &&
    resolvedTemporaryRoot.includes("avel-release-check-")
  ) {
    rmSync(resolvedTemporaryRoot, { recursive: true, force: true });
  }
}
