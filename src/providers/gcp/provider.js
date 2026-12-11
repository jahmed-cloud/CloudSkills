import { cliJson, inventoryProvider } from '../inventory.js';

async function read(project) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error('Provide a GCP project ID');
  const args = ['asset', 'list', '--project=' + project, '--content-type=resource', '--format=json', '--quiet'];
  if (process.platform === 'win32') return cliJson('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'gcloud.cmd ' + args.join(' ') + '; exit $LASTEXITCODE']);
  return cliJson('gcloud', args);
}

function convert(data) {
  if (!Array.isArray(data)) throw new Error('Snapshot provider does not match a gcloud asset list export');
  return data.map(({ name, assetType, resource }) => ({
    id: name, name: name.split('/').at(-1), type: assetType,
    region: resource?.location, tags: resource?.data?.labels ?? {},
    accountId: name.match(/\/projects\/([^/]+)/)?.[1],
  }));
}

export const gcp = inventoryProvider('gcp', read, convert, 'Cloud Asset Inventory visibility depends on project permissions. Review covers ownership labels.');
