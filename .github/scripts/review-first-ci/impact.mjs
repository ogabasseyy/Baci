// This step runs before package installation. It can only narrow the main push
// following a verified green commit. A cancelled predecessor leaves no baseline.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isFullAffectedTrigger } from '../resolve-ci-test-plan.mjs';
import { isTargetableMobileStorefrontFile } from '../resolve-ci-test-plan-paths.mjs';
import { verifyMainCiGreen } from '../verify-main-ci-green.mjs';

const full = { main_app: '', main_base: '', checkout_browser: true, hook_tests: true };

function changedFiles(base) {
  execFileSync('git', ['merge-base', '--is-ancestor', base, 'HEAD']);
  const fields = execFileSync('git', [
    'diff', '--no-renames', '--name-status', '-z', base, 'HEAD', '--',
  ], { encoding: 'utf8' }).split('\0');
  const changes = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    changes.push({ status: fields[i], path: fields[i + 1] });
  }
  return changes;
}

function singleAppModule(path) {
  if (!/\.(?:[cm]?[jt]s|[jt]sx)$/.test(path) || isFullAffectedTrigger(path)) return '';
  if (/^apps\/web\/src\/(?:test|tests|testing|test-utils|__mocks__)\//.test(path)) return '';
  if (path.startsWith('apps/web/src/')) return 'web';
  if (isTargetableMobileStorefrontFile(path)) return 'mobile_storefront';
  if (/^apps\/mobile-admin\/(?:app|components|hooks|lib|schemas|services|stores)\//.test(path)) return 'mobile_admin';
  return '';
}

// Exempt only known unrelated inputs. Shared UI, routing, backend code,
// checkout and Oxygen harnesses, dependencies and unknown paths all run.
function unrelatedToCheckout(path) {
  return /^(?:docs\/.*\.md|apps\/mobile-(?:admin|storefront)\/.*|apps\/web\/src\/(?:lib\/seo|app\/dashboard)\/.*)$/.test(path);
}

function verifyBaseline(targetSha) {
  return verifyMainCiGreen({
    apiUrl: process.env.GITHUB_API_URL, repository: process.env.GITHUB_REPOSITORY,
    targetSha, token: process.env.GITHUB_TOKEN,
  });
}

export async function resolveImpact({ event, ref, base, diff = changedFiles, verify = verifyBaseline }) {
  const main = event === 'push' && ref === 'refs/heads/main';
  if (!main && event !== 'pull_request') return full;
  if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) return full;

  try {
    const changes = diff(base);
    if (!changes.length || changes.some(({ path, status }) =>
      !path || path !== path.trim() || /[\\\r\n\t\uFFFD]/.test(path) || !['M', 'A'].includes(status))) return full;
    const paths = changes.map(({ path }) => path);
    let app = '';
    if (main) {
      app = singleAppModule(paths[0]);
      if (!app || !paths.every(path => singleAppModule(path) === app)) return full;
      await verify(base);
    }
    return {
      main_app: app,
      main_base: main ? base : '',
      checkout_browser: !paths.every(unrelatedToCheckout),
      hook_tests: paths.some(path => !/^(?:apps\/|packages\/|docs\/)/.test(path)),
    };
  } catch {
    console.warn('No verified change scope available. Running all checks.');
    return full;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await resolveImpact({
    event: process.env.GITHUB_EVENT_NAME, ref: process.env.GITHUB_REF, base: process.env.BASE_SHA,
  });
  console.log('CI change scope', result);
  for (const [key, value] of Object.entries(result)) {
    appendFileSync(process.env.GITHUB_OUTPUT, key + '=' + value + '\n');
  }
}
