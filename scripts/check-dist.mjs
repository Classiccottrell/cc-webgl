// Fails unless dist/ was built from this checkout's commit, so `npm run check` proves what consumers import.
import { execFileSync } from 'node:child_process';

const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const { BUILD } = await import(new URL('../dist/build.js', import.meta.url).href);
if (BUILD.commit !== head) {
  console.error(`dist/ was built from ${BUILD.commit}, but HEAD is ${head}. Run npm run build.`);
  process.exit(1);
}
console.log(`dist/ is stamped with ${head.slice(0, 12)}${BUILD.dirty ? ' plus uncommitted changes' : ''}.`);
