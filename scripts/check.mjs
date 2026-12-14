import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
for (const file of readdirSync('js').filter(name => name.endsWith('.js'))) {
  const result = spawnSync(process.execPath, ['--check', `js/${file}`], { stdio: 'inherit' });
  if (result.status) process.exit(result.status);
}
console.log('All JavaScript modules passed syntax checks.');
