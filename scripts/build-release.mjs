import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const repositoryRoot = resolve(import.meta.dirname, "..");
const releaseDirectory = join(repositoryRoot, "release");

mkdirSync(releaseDirectory, { recursive: true });

const npmEntry = process.env.npm_execpath;
if (npmEntry === undefined || !existsSync(npmEntry)) {
  throw new Error(
    "npm_execpath is unavailable; run this script through npm run release:build.",
  );
}

const packed = spawnSync(
  process.execPath,
  [
    npmEntry,
    "pack",
    "--ignore-scripts",
    "--json",
    "--pack-destination",
    releaseDirectory,
  ],
  {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: process.env,
  },
);
if (packed.status !== 0) {
  throw new Error(
    `npm pack failed.\n${packed.stdout}\n${packed.stderr}`,
  );
}

const descriptors = JSON.parse(packed.stdout);
if (!Array.isArray(descriptors) || descriptors.length !== 1) {
  throw new Error("npm pack returned an unexpected descriptor.");
}
const descriptor = descriptors[0];
const tarball = join(releaseDirectory, descriptor.filename);
const digest = createHash("sha256")
  .update(readFileSync(tarball))
  .digest("hex");
const checksumFile = `${tarball}.sha256`;
writeFileSync(
  checksumFile,
  `${digest}  ${descriptor.filename}\n`,
  "utf8",
);

console.log(
  JSON.stringify(
    {
      package: tarball,
      checksum: checksumFile,
      sha256: digest,
      packed_bytes: descriptor.size,
      unpacked_bytes: descriptor.unpackedSize,
      files: descriptor.entryCount,
    },
    null,
    2,
  ),
);
