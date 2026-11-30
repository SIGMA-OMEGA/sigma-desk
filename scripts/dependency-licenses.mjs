import fs from 'node:fs/promises';
import path from 'node:path';

const lock = JSON.parse(await fs.readFile('package-lock.json', 'utf8'));
const sections = new Map();
const licenseFile = /^(?:licen[sc]es?|copying|notice)(?:[._-].+)?$/i;

for (const location of Object.keys(lock.packages).sort()) {
  if (!location.startsWith('node_modules/')) continue;
  const manifest = await fs.readFile(path.join(location, 'package.json'), 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });
  if (!manifest) continue; // platform-specific optional dependency
  const { name, version, license } = JSON.parse(manifest);
  const id = `${name}@${version}`;
  if (sections.has(id)) continue;
  const files = (await fs.readdir(location, { withFileTypes: true }))
    .filter((file) => file.isFile() && licenseFile.test(file.name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const texts = await Promise.all(files.map(async ({ name: file }) => {
    const content = await fs.readFile(path.join(location, file), 'utf8');
    return `--- ${file} ---\n${content.trim()}`;
  }));
  sections.set(id, [`${id} · ${typeof license === 'string' ? license : 'See upstream notices'}`, ...texts].join('\n'));
}

await fs.writeFile('dist/DEPENDENCY-LICENSES.txt', `${[...sections.values()].join('\n\n')}\n`, 'utf8');
