import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The CloudSkills folder: a clone of the repository, or the installed package inside node_modules. */
export const packageRoot = fileURLToPath(new URL('../../', import.meta.url));

/** True when CloudSkills runs from an installed npm package rather than a clone. */
export const installedAsPackage = packageRoot.split(sep).includes('node_modules');

/** Per-user data folder for an installed package. CLOUDSKILLS_HOME overrides it. */
export function userDataDirectory(env = process.env, platform = process.platform) {
  if (env.CLOUDSKILLS_HOME) return env.CLOUDSKILLS_HOME;
  if (platform === 'win32') return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'CloudSkills');
  if (platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'CloudSkills');
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'cloudskills');
}

/**
 * The organization policy store used when POLICY_DATABASE is not set. A clone keeps it in
 * knowledge/organization. An installed package keeps it in the user's data folder, because
 * npm replaces the package folder on every upgrade or reinstall.
 */
export function defaultPolicyDatabase({ packaged = installedAsPackage, env = process.env, platform = process.platform } = {}) {
  return packaged ? join(userDataDirectory(env, platform), 'policies.db') : join(packageRoot, 'knowledge', 'organization', 'policies.db');
}
