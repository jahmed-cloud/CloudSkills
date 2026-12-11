#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defaultPolicyDatabase, installedAsPackage } from '../src/core/paths.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const prompt = 'Use the cloudskills skill to design Azure infrastructure for this application. Read the project profile, repository and relevant Azure Policy evidence first. Ask me one unresolved decision at a time. Record decisions under services and use cloud-build to generate reviewable Terraform or Azure PowerShell after the design is ready.';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const skillNames = ['cloud-build', 'cloudskills', 'architecture-board'];
// Where each client discovers project skills and its project MCP configuration.
const clients = {
  copilot: { name: 'VS Code with GitHub Copilot', command: 'code', skills: ['.github', 'skills'], config: ['.mcp.json'] },
  claude: { name: 'Claude Code', command: 'claude', skills: ['.claude', 'skills'], config: ['.mcp.json'] },
  cursor: { name: 'Cursor', command: 'cursor', skills: ['.agents', 'skills'], config: ['.cursor', 'mcp.json'] },
  codex: { name: 'Codex', command: 'codex', skills: ['.agents', 'skills'], config: ['.codex', 'config.toml'] },
  generic: { name: 'Other MCP client', skills: ['.agents', 'skills'], config: ['.cloudskills', 'mcp.json'] },
};

function powershell(script, options = {}) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], options);
}

function pickClient() {
  if (process.platform !== 'win32') throw new Error('Supply --client on this system.');
  const options = Object.entries(clients).map(([id, { name }]) => `${id}=${name}`).join(';');
  return powershell(`
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Windows.Forms
    $form = New-Object System.Windows.Forms.Form
    $form.Text = 'CloudSkills'
    $form.FormBorderStyle = 'FixedDialog'
    $form.StartPosition = 'CenterScreen'
    $form.MinimizeBox = $false
    $form.MaximizeBox = $false
    $form.AutoSize = $true
    $form.AutoSizeMode = 'GrowAndShrink'
    $form.Padding = New-Object System.Windows.Forms.Padding(16)
    $layout = New-Object System.Windows.Forms.FlowLayoutPanel
    $layout.FlowDirection = 'TopDown'
    $layout.AutoSize = $true
    $label = New-Object System.Windows.Forms.Label
    $label.Text = 'Choose the AI client you use in your application folder.'
    $label.AutoSize = $true
    $layout.Controls.Add($label)
    $buttons = @()
    foreach ($option in $env:CLOUDSKILLS_CLIENTS.Split(';')) {
      $id, $name = $option.Split('=', 2)
      $radio = New-Object System.Windows.Forms.RadioButton
      $radio.Text = $name
      $radio.Tag = $id
      $radio.AutoSize = $true
      $radio.Checked = $buttons.Count -eq 0
      $buttons += $radio
      $layout.Controls.Add($radio)
    }
    $ok = New-Object System.Windows.Forms.Button
    $ok.Text = 'Continue'
    $ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $layout.Controls.Add($ok)
    $form.AcceptButton = $ok
    $form.Controls.Add($layout)
    try {
      if ($form.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write(($buttons | Where-Object Checked | Select-Object -First 1).Tag)
      }
    } finally { $form.Dispose() }
  `, { encoding: 'utf8', windowsHide: true, env: { ...process.env, CLOUDSKILLS_CLIENTS: options } }).trim();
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

import { createHash } from 'node:crypto';

// Previous release fingerprints ignore platform line endings. Never replace custom files.
const previousRelease = {
  cloudskills: '8136366d4decca2a7f8ffb525537760cfca3f0a2a089bdb1478439e079dab891',
  'cloud-build': '44da986bdae07ae124cab1bf208d185761ecbd22f0de160b4b8075ae3e06aeec',
  'architecture-board': '4e5c58dc560d6e325e0b789e78af3d76a31effdb64215d6c876535e03985b4f0',
};
async function fingerprint(path) {
  const hash = createHash('sha256');
  for (const name of (await readdir(path)).sort()) {
    const file = join(path, name);
    const stat = await lstat(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error('Unexpected skill entry ' + file);
    const data = stat.isDirectory() ? await fingerprint(file) : (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    hash.update(JSON.stringify([name, stat.isDirectory(), data]));
  }
  return hash.digest('hex');
}

async function existingInstallation(source, destination, name) {
  try {
    const entry = await lstat(destination);
    if (entry.isDirectory() && await sameTree(source, destination)) return true;
    if (name && entry.isDirectory() && await fingerprint(destination) === previousRelease[name]) return 'upgrade';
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
    env: { AZURE_SUBSCRIPTIONS: subscriptions, POLICY_DATABASE: defaultPolicyDatabase() },
  };
}

function isObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

const tomlString = value => JSON.stringify(value).replace(/\x7f/g, '\\u007f');
function tomlServer(subscriptions) {
  const { command, args, env } = serverConfiguration(subscriptions);
  return [
    '[mcp_servers.cloudskills]',
    `command = ${tomlString(command)}`,
    `args = [${args.map(tomlString).join(', ')}]`,
    `env = { AZURE_SUBSCRIPTIONS = ${tomlString(env.AZURE_SUBSCRIPTIONS)}, POLICY_DATABASE = ${tomlString(env.POLICY_DATABASE)} }`,
  ].join('\n');
}

// Codex reads TOML. Manage only a [mcp_servers.cloudskills] table that this installer wrote, and leave the rest untouched.
async function prepareTomlConfiguration(path, subscriptions) {
  const original = await readWorkspaceFile(path);
  const text = (original ?? '').replace(/^\uFEFF/, '');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const header = /^\s*\[\s*mcp_servers\s*\.\s*(?:cloudskills|"cloudskills")\s*\]\s*(?:#.*)?$/;
  const start = lines.findIndex(line => header.test(line));
  let end = start + 1;
  while (start >= 0 && end < lines.length && !/^\s*\[/.test(lines[end])) end++;
  const outside = start < 0 ? lines : [...lines.slice(0, start), ...lines.slice(end)];
  if (outside.some(line => /^\s*\[\s*mcp_servers\s*\.\s*"?cloudskills"?\s*[.\]]/.test(line) || /^\s*"?cloudskills"?\s*=/.test(line))) {
    throw new Error(`CloudSkills MCP has a custom configuration in ${path}. Update its subscription allowlist directly.`);
  }
  if (start >= 0) {
    const block = lines.slice(start, end).join('\n').trimEnd();
    const previous = /AZURE_SUBSCRIPTIONS = ("(?:[^"\\]|\\.)*")/.exec(block)?.[1];
    if (!previous || block !== tomlServer(JSON.parse(previous))) {
      throw new Error(`CloudSkills MCP has a custom configuration in ${path}. Update its subscription allowlist directly.`);
    }
    if (subscriptions === undefined || block === tomlServer(subscriptions)) return;
    const blank = lines.slice(start, end).length - block.split('\n').length;
    lines.splice(start, end - start, ...tomlServer(subscriptions).split('\n'), ...Array(blank).fill(''));
    return { path, original, content: lines.join(eol) };
  }
  const prefix = text.trim() ? `${text.replace(/\s*$/, '')}${eol}${eol}` : '';
  return { path, original, content: `${prefix}${tomlServer(subscriptions ?? '').split('\n').join(eol)}${eol}` };
}

async function prepareConfiguration(workspace, subscriptions, client) {
  const directory = client.config.length > 1 ? await workspaceDirectory(workspace, client.config.slice(0, -1)) : workspace;
  const path = join(directory, client.config.at(-1));
  if (path.endsWith('.toml')) return prepareTomlConfiguration(path, subscriptions);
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
  // npm installed the dependencies with the package, and a package has no lockfile to check against.
  if (installedAsPackage) return;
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

function openClient(id, workspace) {
  const { command } = clients[id];
  // Copilot opens an agent chat, Claude Code and Codex take the prompt as their first argument, and Cursor opens the folder.
  const args = { copilot: ['chat', '--mode', 'agent', prompt], claude: [prompt], codex: [prompt], cursor: ['.'] }[id];
  const options = { cwd: workspace, stdio: 'inherit' };
  if (process.platform === 'win32') {
    // Resolve the installed CLI shim and pass arguments through the environment to avoid shell quoting.
    powershell(`
      $ErrorActionPreference = 'Stop'
      $cli = Get-Command $env:CLOUDSKILLS_CLIENT -CommandType Application -ErrorAction Stop | Select-Object -First 1
      $arguments = @($env:CLOUDSKILLS_ARGUMENTS | ConvertFrom-Json)
      & $cli.Source @arguments
      exit $LASTEXITCODE
    `, { ...options, env: { ...process.env, CLOUDSKILLS_CLIENT: command, CLOUDSKILLS_ARGUMENTS: JSON.stringify(args) } });
  } else {
    execFileSync(command, args, options);
  }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { pick: { type: 'boolean' }, 'install-only': { type: 'boolean' }, subscriptions: { type: 'string' }, client: { type: 'string' } },
  });
  if (positionals.length + Number(Boolean(values.pick)) !== 1 || (values.client !== undefined && !Object.hasOwn(clients, values.client))) {
    throw new Error(`Usage: cloudskills-install [--client ${Object.keys(clients).join('|')}] [--subscriptions UUID[,UUID]] [--install-only] <application-folder>`);
  }
  const clientId = values.client ?? (values.pick ? pickClient() : 'copilot');
  const selected = clientId && (values.pick ? pickWorkspace() : positionals[0]);
  if (selected) {
    const client = clients[clientId];
    const workspace = await realpath(resolve(selected));
    if (!(await lstat(workspace)).isDirectory()) throw new Error('Choose an application folder.');
    const subscriptions = subscriptionList(values.subscriptions ?? (values.pick ? pickSubscriptions() : undefined));
    const config = await prepareConfiguration(workspace, subscriptions, client);
    const skillParent = await workspaceDirectory(workspace, client.skills);
    const profileDirectory = await workspaceDirectory(workspace, ['.cloudskills']);
    const profile = join(profileDirectory, 'profile.json');
    const profileExists = (await readWorkspaceFile(profile)) !== undefined;
    const skills = [];
    for (const name of skillNames) {
      const source = join(root, '.agents', 'skills', name);
      const destination = join(skillParent, name);
      const status = await existingInstallation(source, destination, name);
      if (status !== true) skills.push({ source, destination, upgrade: status === 'upgrade' && name });
    }
    await ensureDependencies();
    for (const { source, destination, upgrade } of skills) {
      if (!upgrade) { await installSkill(source, destination); continue; }
      const backup = await mkdtemp(join(profileDirectory, 'previous-skills-'));
      const previous = join(backup, upgrade);
      await rename(destination, previous);
      try {
        if (await fingerprint(previous) !== previousRelease[upgrade]) throw new Error('Skill changed during update');
        await installSkill(source, destination);
      } catch (error) {
        await rename(previous, destination);
        throw error;
      }
      console.log('Previous version saved to ' + previous);
    }
    if (!profileExists) {
      const example = JSON.parse(await readFile(join(root, 'examples', 'cloudskills-profile.json'), 'utf8'));
      if (subscriptions && !subscriptions.includes(',')) example.defaultSubscriptionId = subscriptions;
      try { await writeFile(profile, `${JSON.stringify(example, null, 2)}\n`, { flag: 'wx' }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    await saveConfiguration(workspace, config);
    console.log(`CloudSkills skills for ${client.name} are installed in ${skillParent}`);
    console.log(`MCP server configuration: ${join(workspace, ...client.config)}`);
    console.log(`Project preferences: ${profile}`);
    if (installedAsPackage) console.log(`Organization policy store: ${defaultPolicyDatabase()}`);
    if (root.split(sep).includes('_npx')) console.log('CloudSkills ran from the npx cache, which npm may clear. Install it with npm install -g so the MCP server path stays valid.');
    if (clientId === 'codex') console.log('Codex reads .codex/config.toml only in trusted projects. Trust this folder when Codex asks.');
    if (clientId === 'generic') {
      console.log('Import the cloudskills server entry from .cloudskills/mcp.json into your client. Then ask it to use the cloudskills skill.');
      if (values.pick) {
        powershell(`
          Add-Type -AssemblyName System.Windows.Forms
          [void][System.Windows.Forms.MessageBox]::Show('Import the cloudskills server from .cloudskills/mcp.json in your application folder. Skills are in .agents/skills.', 'CloudSkills installed')
        `);
      }
    } else if (!values['install-only']) {
      try {
        openClient(clientId, workspace);
      } catch {
        throw new Error(`CloudSkills is installed. Open the selected folder in ${client.name} and use the cloudskills skill. Check that the ${client.command} command is on PATH.`);
      }
      if (clientId === 'cursor') console.log(`In Cursor Agent chat, ask: ${prompt}`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
