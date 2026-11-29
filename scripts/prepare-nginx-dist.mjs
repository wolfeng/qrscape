import fs from 'node:fs';
import path from 'node:path';

const projectRoot = process.cwd();
const distDirectory = path.join(projectRoot, 'dist');
const clientDirectory = path.join(distDirectory, 'client');
const stagingDirectory = path.join(projectRoot, '.nginx-dist-staging');

if (!fs.existsSync(path.join(clientDirectory, 'index.html'))) {
  throw new Error('Static export did not produce dist/client/index.html');
}

if (!fs.existsSync(path.join(clientDirectory, 'create.html'))) {
  throw new Error('Static export did not produce dist/client/create.html');
}

for (const duplicateAlias of [
  'index.html.html',
  'index.html.rsc',
  'create.html.html',
  'create.html.rsc',
]) {
  fs.rmSync(path.join(clientDirectory, duplicateAlias), { force: true });
}

fs.rmSync(stagingDirectory, { recursive: true, force: true });
fs.renameSync(clientDirectory, stagingDirectory);
fs.rmSync(distDirectory, { recursive: true, force: true });
fs.renameSync(stagingDirectory, distDirectory);

console.log('Nginx static bundle prepared in dist/');
