import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const prompt = 'Use the cloudskills skill to design Azure infrastructure for this application. Read the project profile, repository and relevant Azure Policy evidence first. Ask me one unresolved decision at a time. Record decisions under services and use cloud-build to generate reviewable Terraform or Azure PowerShell after the design is ready.';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function powershell(script, options = {}) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], options);
}

function pickWorkspace() {
  if (process.platform !== 'win32') throw new Error('Supply the application folder as a command-line argument on this system.');
  return powershell(`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = 'Choose the application folder for the Cloud Build interview'
    $dialog.ShowNewFolderButton = $false
    try {
      if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
      }
    } finally { $dialog.Dispose() }
  `, { encoding: 'utf8', windowsHide: true }).trim();
}

function pickSubscriptions() {
  return powershell(`
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Console]::Write([Microsoft.VisualBasic.Interaction]::InputBox(
      'Enter comma-separated Azure subscription UUIDs to allow. Leave blank to keep existing settings. New installations start offline when blank.',
      'CloudSkills Azure access'))
  `, { encoding: 'utf8', windowsHide: true }).trim() || undefined;
}

function subscriptionList(value) {
  if (value === undefined) return undefined;
  const ids = value.trim() ? value.split(',').map(id => id.trim().toLowerCase()) : [];
  if (ids.length > 100 || ids.some(id => !uuid.test(id))) throw new Error('Enter up to 100 comma-separated Azure subscription UUIDs.');
  return [...new Set(ids)].join(',');
}

async function sameTree(left, right) {
  const a = await readdir(left, { withFileTypes: true });
  const b = new Map((await readdir(right, { withFileTypes: true })).map(entry => [entry.name, entry]));
  if (a.length !== b.size) return false;
  for (const entry of a) {
    const other = b.get(entry.name);
    if (!other) return false;
    const from = join(left, entry.name);
    const to = join(right, entry.name);
    if (entry.isDirectory() && other.isDirectory()) {
      if (!(await sameTree(from, to))) return false;
    } else if (entry.isFile() && other.isFile()) {
      if (!(await readFile(from)).equals(await readFile(to))) return false;
    } else {
      return false;
    }
  }
  return true;
}

async function existingInstallation(source, destination) {
  try {
    const entry = await lstat(destination);
    if (entry.isDirectory() && await sameTree(source, destination)) return true;
    throw new Error(`The skill already exists and differs from this copy. Review ${destination} before replacing it.`);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function workspaceDirectory(workspace, names) {
  let parent = workspace;
  for (const name of names) {
    const directory = join(parent, name);
    await mkdir(directory, { recursive: true });
    parent = await realpath(directory);
    const fromWorkspace = relative(workspace, parent);
    if (fromWorkspace === '..' || fromWorkspace.startsWith(`..${sep}`) || isAbsolute(fromWorkspace)) {
      throw new Error(`Directory points outside the selected application folder: ${directory}`);
    }
  }

  return parent;
}

async function installSkill(source, destination) {
  const parent = resolve(destination, '..');
  const staging = await mkdtemp(join(parent, '.cloudskills-install-'));
  try {
    const staged = join(staging, 'skill');
    await cp(source, staged, { recursive: true, errorOnExist: true, force: false });
    try {
      await rename(staged, destination);
    } catch (error) {
      if (!(await existingInstallation(source, destination))) throw error;
    }
    return destination;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function readWorkspaceFile(path) {
  try {
    if (!(await lstat(path)).isFile()) throw new Error(`Expected a regular file at ${path}`);
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function serverConfiguration(subscriptions) {
  return {
    type: 'stdio', command: process.execPath, args: [join(root, 'src', 'server.js')],
    env: { AZURE_SUBSCRIPTIONS: subscriptions, POLICY_DATABASE: join(root, 'knowledge', 'organization', 'policies.db') },
  };
}

function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

async function prepareConfiguration(workspace, subscriptions) {
  const path = join(workspace, '.mcp.json');
  const original = await readWorkspaceFile(path);
  let config;
  try { config = original === undefined ? {} : JSON.parse(original.replace(/^\uFEFF/, '')); }
  catch { throw new Error(`Fix invalid JSON in ${path} before installing CloudSkills.`); }
  if (!isObject(config) || (Object.hasOwn(config, 'mcpServers') && !isObject(config.mcpServers))) {
    throw new Error(`Expected a JSON object with an optional mcpServers object in ${path}.`);
  }
  config.mcpServers ??= {};
  const previous = config.mcpServers.cloudskills;
  if (Object.hasOwn(config.mcpServers, 'cloudskills')) {
    if (!isObject(previous)) throw new Error(`Expected a server configuration object for cloudskills in ${path}.`);
    if (subscriptions === undefined || isDeepStrictEqual(previous, serverConfiguration(subscriptions))) return;
    if (typeof previous?.env?.AZURE_SUBSCRIPTIONS !== 'string' ||
        !isDeepStrictEqual(previous, serverConfiguration(previous.env.AZURE_SUBSCRIPTIONS))) {
      throw new Error(`CloudSkills MCP has a custom configuration in ${path}. Update its subscription allowlist directly.`);
    }
  }
  config.mcpServers.cloudskills = serverConfiguration(subscriptions ?? '');
  return { path, original, content: `${JSON.stringify(config, null, 2)}\n` };
}

async function saveConfiguration(workspace, config) {
  if (!config) return;
  if (config.original === undefined) {
    await writeFile(config.path, config.content, { flag: 'wx', mode: 0o600 });
    return;
  }
  const staging = await mkdtemp(join(workspace, '.cloudskills-config-'));
  try {
    const staged = join(staging, 'mcp.json');
    if (await readWorkspaceFile(config.path) !== config.original) throw new Error('The MCP configuration changed during installation. Run the installer again.');
    if (process.platform === 'win32') {
      // The existing config can contain other servers' secrets. Keep its access rules on both copies.
      powershell(`
        $ErrorActionPreference = 'Stop'
        $acl = [IO.File]::GetAccessControl($env:CLOUDSKILLS_CONFIG)
        $stream = [IO.File]::Create($env:CLOUDSKILLS_STAGED, 4096, [IO.FileOptions]::None, $acl)
        try { [Console]::OpenStandardInput().CopyTo($stream) } finally { $stream.Dispose() }
        [IO.File]::Replace($env:CLOUDSKILLS_STAGED, $env:CLOUDSKILLS_CONFIG, [System.Management.Automation.Language.NullString]::Value)
      `, { input: config.content, env: { ...process.env, CLOUDSKILLS_CONFIG: config.path, CLOUDSKILLS_STAGED: staged } });
    } else {
      const { mode } = await lstat(config.path);
      await writeFile(staged, config.content, { flag: 'wx', mode: mode & 0o777 });
      await rename(staged, config.path);
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function ensureDependencies() {
  if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Install Node.js 24 to run the CloudSkills server.');
  const { packages } = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'));
  const { dependencies } = packages[''];
  try {
    for (const name of Object.keys(dependencies)) {
      const installed = JSON.parse(await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'));
      if (installed.version !== packages[`node_modules/${name}`].version) throw new Error('Installed dependency version differs from the lockfile');
    }
    return;
  } catch {
    console.log('Installing CloudSkills dependencies from the lockfile.');
    const options = { cwd: root, stdio: 'inherit' };
    try {
      if (process.platform === 'win32') powershell('npm.cmd ci --no-audit --no-fund; exit $LASTEXITCODE', options);
      else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], options);
    } catch {
      throw new Error('CloudSkills dependencies could not be installed. Check npm access and run the installer again.');
    }
  }
}

function openCopilot(workspace) {
  const options = { cwd: workspace, stdio: ['pipe', 'inherit', 'inherit'] };
  if (process.platform === 'win32') {
    // Use the installed VS Code CLI shim, including version-specific Electron paths.
    powershell(`
      $ErrorActionPreference = 'Stop'
      $cli = Get-Command code -CommandType Application -ErrorAction Stop | Select-Object -First 1
      $prompt = [Console]::In.ReadToEnd()
      & $cli.Source chat --mode agent $prompt
      exit $LASTEXITCODE
    `, { ...options, input: prompt });
  } else {
    execFileSync('code', ['chat', '--mode', 'agent', prompt], options);
  }
}

function openClaude(workspace) {
  const options = { cwd: workspace, stdio: 'inherit' };
  if (process.platform === 'win32') {
    powershell(`
      $ErrorActionPreference = 'Stop'
      $cli = Get-Command claude -CommandType Application -ErrorAction Stop | Select-Object -First 1
      & $cli.Source $env:CLOUDSKILLS_START_PROMPT
      exit $LASTEXITCODE
    `, { ...options, env: { ...process.env, CLOUDSKILLS_START_PROMPT: prompt } });
  } else {
    execFileSync('claude', [prompt], options);
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { pick: { type: 'boolean' }, 'install-only': { type: 'boolean' }, subscriptions: { type: 'string' }, client: { type: 'string', default: 'copilot' } },
  });
  if (positionals.length + Number(Boolean(values.pick)) !== 1 || !['copilot', 'claude'].includes(values.client)) {
    throw new Error('Usage: node scripts/start-cloud-build.js [--client copilot|claude] [--subscriptions UUID[,UUID]] [--install-only] <application-folder>');
  }
  const selected = values.pick ? pickWorkspace() : positionals[0];
  if (selected) {
    const workspace = await realpath(resolve(selected));
    if (!(await lstat(workspace)).isDirectory()) throw new Error('Choose an application folder.');
    const subscriptions = subscriptionList(values.subscriptions ?? (values.pick ? pickSubscriptions() : undefined));
    const config = await prepareConfiguration(workspace, subscriptions);
    const skillParent = await workspaceDirectory(workspace, [values.client === 'claude' ? '.claude' : '.github', 'skills']);
    const profileDirectory = await workspaceDirectory(workspace, ['.cloudskills']);
    const profile = join(profileDirectory, 'profile.json');
    const profileExists = (await readWorkspaceFile(profile)) !== undefined;
    const skills = [];
    for (const name of ['cloud-build', 'cloudskills']) {
      const source = join(root, '.agents', 'skills', name);
      const destination = join(skillParent, name);
      if (!(await existingInstallation(source, destination))) skills.push({ source, destination });
    }
    await ensureDependencies();
    for (const { source, destination } of skills) await installSkill(source, destination);
    if (!profileExists) {
      const example = JSON.parse(await readFile(join(root, 'examples', 'cloudskills-profile.json'), 'utf8'));
      if (subscriptions && !subscriptions.includes(',')) example.defaultSubscriptionId = subscriptions;
      try { await writeFile(profile, `${JSON.stringify(example, null, 2)}\n`, { flag: 'wx' }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    await saveConfiguration(workspace, config);
    console.log(`CloudSkills and Cloud Build are installed in ${skillParent}`);
    console.log(`Project preferences: ${profile}`);
    if (!values['install-only']) {
      const claude = values.client === 'claude';
      try {
        if (claude) openClaude(workspace);
        else openCopilot(workspace);
      } catch {
        const client = claude ? 'Claude Code' : 'VS Code with Copilot';
        throw new Error(`CloudSkills is installed. Open the selected folder in ${client} and run /cloudskills. Check that the ${claude ? 'claude' : 'code'} command is on PATH.`);
      }
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
