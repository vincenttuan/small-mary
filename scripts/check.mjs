import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
for (const directory of ['js', 'server']) {
  for (const file of readdirSync(directory).filter(name => name.endsWith('.js'))) {
    const result = spawnSync(process.execPath, ['--check', `${directory}/${file}`], { stdio: 'inherit' });
    if (result.status) process.exit(result.status);
  }
}
console.log('All JavaScript modules passed syntax checks.');
