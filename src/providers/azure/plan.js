import { compare } from '../../core/policy/engine.js';

const types = {
  azurerm_resource_group: 'Microsoft.Resources/resourceGroups',
  azurerm_storage_account: 'Microsoft.Storage/storageAccounts',
  azurerm_key_vault: 'Microsoft.KeyVault/vaults',
  azurerm_linux_web_app: 'Microsoft.Web/sites',
  azurerm_windows_web_app: 'Microsoft.Web/sites',
  azurerm_mssql_server: 'Microsoft.Sql/servers',
  azurerm_mssql_database: 'Microsoft.Sql/servers/databases',
  azurerm_postgresql_flexible_server: 'Microsoft.DBforPostgreSQL/flexibleServers',
  azurerm_kubernetes_cluster: 'Microsoft.ContainerService/managedClusters',
  azurerm_container_app: 'Microsoft.App/containerApps',
  azurerm_virtual_network: 'Microsoft.Network/virtualNetworks',
  azurerm_linux_virtual_machine: 'Microsoft.Compute/virtualMachines',
};

const fields = {
  location: 'region', name: 'name', tags: 'tags',
  public_network_access_enabled: 'properties.publicNetworkAccess',
  rbac_authorization_enabled: 'properties.enableRbacAuthorization',
  enable_rbac_authorization: 'properties.enableRbacAuthorization',
  https_only: 'properties.httpsOnly',
  https_traffic_only_enabled: 'properties.supportsHttpsTrafficOnly',
  min_tls_version: 'properties.minimumTlsVersion',
};

function masked(mask) {
  return mask === true || (mask && typeof mask === 'object' && Object.values(mask).some(masked));
}

export function reviewPlan(plan, controls) {
  if (!Array.isArray(plan?.resource_changes) || plan.errored || (plan.format_version && !plan.format_version.startsWith('1.'))) {
    throw new Error('Provide a successful terraform show -json plan (format 1.x)');
  }
  if (!controls.length) throw new Error('No organization controls supplied or learned');
  const results = [];
  const skipped = [];
  for (const { address, type, mode, change } of plan.resource_changes) {
    if (!address || !type || !Array.isArray(change?.actions) || !change.actions.length) {
      throw new Error('Provide valid Terraform resource changes');
    }
    if (mode === 'data') continue;
    if (!change.actions.some(a => ['create', 'update'].includes(a))) {
      if (!change.actions.every(a => ['no-op', 'delete', 'read'].includes(a))) skipped.push(address);
      continue;
    }
    if (!Object.hasOwn(types, type) || !change.after) {
      skipped.push(address);
      continue;
    }
    const resource = { id: address, type: types[type], name: address, properties: {} };
    const available = new Set();
    for (const [key, path] of Object.entries(fields)) {
      if (!Object.hasOwn(change.after, key) || [change.after_unknown, change.after_sensitive].some(m => m === true || masked(m?.[key]))) continue;
      let value = change.after[key];
      if (path === 'tags') value ??= {};
      if (value == null) continue;
      if (key === 'public_network_access_enabled') value = value ? 'Enabled' : 'Disabled';
      if (path.startsWith('properties.')) resource.properties[path.slice(11)] = value;
      else resource[path] = value;
      available.add(path);
    }
    const review = compare({ provider: 'azure', resources: [resource] }, controls);
    if (!review.results.length) skipped.push(address);
    for (const { control, source, path, status, severity } of review.results) {
      const known = available.has(path) || (path.startsWith('tags.') && available.has('tags'));
      results.push({ address, control, source, path, severity, status: known ? status : 'unknown' });
    }
  }
  const counts = { pass: 0, fail: 0, unknown: 0 };
  for (const result of results) counts[result.status]++;
  return { counts, results, skipped, incomplete: plan.complete === false || !!plan.deferred_changes?.length,
    coverage: 'Mapped AzureRM creates and updates against explicit controls. Review skipped addresses and unknown values before deployment.' };
}
