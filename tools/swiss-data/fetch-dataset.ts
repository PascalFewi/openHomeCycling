/**
 * Download the road dataset this version of the app uses, and check it.
 *
 *   node tools/swiss-data/fetch-dataset.ts apps/web/dist/roads
 *
 * The release, file names, sizes and SHA-256 hashes are pinned in dataset.json next to this
 * script, so every build of the app gets exactly the same data. Files already present with
 * the right hash are not downloaded again.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

interface DatasetFile {
  name: string;
  bytes: number;
  sha256: string;
}

interface Dataset {
  release: string;
  repository: string;
  files: DatasetFile[];
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function fetchFile(url: string, path: string, attempts = 4): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok || !response.body)
        throw new Error(`${response.status} ${response.statusText}`);
      const part = `${path}.part`;
      await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
      await rename(part, path);
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

async function main(): Promise<void> {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node tools/swiss-data/fetch-dataset.ts <folder>');
    process.exit(2);
  }
  const here = dirname(new URL(import.meta.url).pathname);
  const dataset = JSON.parse(await readFile(join(here, 'dataset.json'), 'utf8')) as Dataset;
  await mkdir(target, { recursive: true });
  for (const file of dataset.files) {
    const path = join(target, file.name);
    if (existsSync(path) && (await sha256Of(path)) === file.sha256) {
      console.log(`${file.name}: already there`);
      continue;
    }
    const url = `https://github.com/${dataset.repository}/releases/download/${dataset.release}/${file.name}`;
    console.log(`${file.name}: downloading ${(file.bytes / 1e6).toFixed(1)} MB from ${url}`);
    await fetchFile(url, path);
    const sha256 = await sha256Of(path);
    if (sha256 !== file.sha256) {
      await rm(path);
      throw new Error(`${file.name}: SHA-256 is ${sha256}, expected ${file.sha256}`);
    }
  }
  console.log(`Road dataset ${dataset.release} is in ${target}`);
}

await main();
