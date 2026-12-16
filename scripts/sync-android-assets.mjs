import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'web', 'dist');
const target = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  throw new Error('Run npm run build before syncing Android web assets.');
}

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });

function copy(directory, relative = '') {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const from = path.join(directory, entry.name);
    const to = path.join(target, relative, entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      copy(from, path.join(relative, entry.name));
    } else if (!entry.name.endsWith('.map')) {
      fs.copyFileSync(from, to);
    }
  }
}

copy(source);
console.log(`Android web assets synced to ${path.relative(root, target)}`);
