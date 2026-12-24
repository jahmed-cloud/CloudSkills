// A hand-written Azure estate: every service that has checks, once configured badly and once well.
// The values are the ones Azure uses, typed out here on purpose. Never derive them from the rules:
// the estate is the independent answer sheet that the rules are marked against.
const subscription = '00000000-0000-0000-0000-000000000001';
const clone = value => structuredClone(value);
export const resourceId = (type, name) => `/subscriptions/${subscription}/resourceGroups/rg-shop/providers/${type}/${name}`;

/** A resource the way `az resource show` and Resource Graph return it, including native kinds and explicit nulls. */
export const exported = (type, name, fields = {}) => ({
  id: resourceId(type, name), name, type, location: 'westeurope', resourceGroup: 'rg-shop',
  kind: null, identity: null, managedBy: null, plan: null, sku: null, tags: null, zones: null, properties: {}, ...fields,
});

const inbound = (name, port, more = {}) => ({ name, properties: { priority: 100, direction: 'Inbound', access: 'Allow', protocol: 'Tcp', sourcePortRange: '*', sourceAddressPrefix: '*', destinationAddressPrefix: '*', destinationPortRange: port, ...more } });
const nsgId = resourceId('Microsoft.Network/networkSecurityGroups', 'nsg-shop');

const services = [
  ['Microsoft.KeyVault/vaults', 'kv-shop', {},
    { enablePurgeProtection: false, enableSoftDelete: false, enableRbacAuthorization: false, publicNetworkAccess: 'Enabled', networkAcls: { defaultAction: 'Allow', bypass: 'AzureServices', ipRules: [] } },
    { enablePurgeProtection: true, enableSoftDelete: true, enableRbacAuthorization: true, publicNetworkAccess: 'Disabled', networkAcls: { defaultAction: 'Deny', bypass: 'None', ipRules: [] } }],
  ['Microsoft.Storage/storageAccounts', 'stshop', { kind: 'StorageV2', sku: { name: 'Standard_LRS', tier: 'Standard' } },
    { supportsHttpsTrafficOnly: false, allowBlobPublicAccess: true, minimumTlsVersion: 'TLS1_0', publicNetworkAccess: 'Enabled', allowSharedKeyAccess: true, allowCrossTenantReplication: true, networkAcls: { defaultAction: 'Allow', bypass: 'AzureServices' } },
    { supportsHttpsTrafficOnly: true, allowBlobPublicAccess: false, minimumTlsVersion: 'TLS1_2', publicNetworkAccess: 'Disabled', allowSharedKeyAccess: false, allowCrossTenantReplication: false, networkAcls: { defaultAction: 'Deny', bypass: 'None' } }],
  ['Microsoft.Web/sites', 'app-shop', { kind: 'app,linux' },
    { httpsOnly: false, siteConfig: { minTlsVersion: '1.0', scmMinTlsVersion: '1.1', ftpsState: 'AllAllowed', remoteDebuggingEnabled: true }, basicPublishingCredentialsPolicies: { ftp: { allow: true }, scm: { allow: true } } },
    { httpsOnly: true, siteConfig: { minTlsVersion: '1.2', scmMinTlsVersion: '1.3', ftpsState: 'FtpsOnly', remoteDebuggingEnabled: false }, basicPublishingCredentialsPolicies: { ftp: { allow: false }, scm: { allow: false } } }],
  ['Microsoft.Sql/servers', 'sql-shop', { kind: 'v12.0' },
    { publicNetworkAccess: 'Enabled', minimalTlsVersion: '1.0', restrictOutboundNetworkAccess: 'Disabled', administrators: { azureADOnlyAuthentication: false } },
    { publicNetworkAccess: 'Disabled', minimalTlsVersion: '1.2', restrictOutboundNetworkAccess: 'Enabled', administrators: { azureADOnlyAuthentication: true } }],
  ['Microsoft.Sql/managedInstances', 'sqlmi-shop', { sku: { name: 'GP_Gen5', tier: 'GeneralPurpose' } },
    { publicDataEndpointEnabled: true, minimalTlsVersion: '1.1', administrators: { azureADOnlyAuthentication: false } },
    { publicDataEndpointEnabled: false, minimalTlsVersion: '1.2', administrators: { azureADOnlyAuthentication: true } }],
  ['Microsoft.DBforPostgreSQL/flexibleServers', 'psql-shop', {},
    { network: { publicNetworkAccess: 'Enabled' }, authConfig: { passwordAuth: 'Enabled' }, highAvailability: { mode: 'Disabled' }, backup: { geoRedundantBackup: 'Disabled' } },
    { network: { publicNetworkAccess: 'Disabled' }, authConfig: { passwordAuth: 'Disabled' }, highAvailability: { mode: 'ZoneRedundant' }, backup: { geoRedundantBackup: 'Enabled' } }],
  ['Microsoft.DBforMySQL/flexibleServers', 'mysql-shop', {},
    { network: { publicNetworkAccess: 'Enabled' }, highAvailability: { mode: 'Disabled' }, backup: { geoRedundantBackup: 'Disabled' } },
    { network: { publicNetworkAccess: 'Disabled' }, highAvailability: { mode: 'SameZone' }, backup: { geoRedundantBackup: 'Enabled' } }],
  ['Microsoft.DocumentDB/databaseAccounts', 'cosmos-shop', { kind: 'GlobalDocumentDB' },
    { publicNetworkAccess: 'Enabled', disableLocalAuth: false, minimalTlsVersion: 'Tls' },
    { publicNetworkAccess: 'SecuredByPerimeter', disableLocalAuth: true, minimalTlsVersion: 'Tls12' }],
  ['Microsoft.ContainerService/managedClusters', 'aks-shop', { kind: 'Base' },
    { enableRBAC: false, disableLocalAccounts: false, aadProfile: { managed: true, enableAzureRBAC: false }, apiServerAccessProfile: { enablePrivateCluster: false }, networkProfile: { networkPolicy: 'none' }, agentPoolProfiles: [{ name: 'system', enableNodePublicIP: false }, { name: 'games', enableNodePublicIP: true }] },
    { enableRBAC: true, disableLocalAccounts: true, aadProfile: { managed: true, enableAzureRBAC: true }, apiServerAccessProfile: { enablePrivateCluster: true, enablePrivateClusterPublicFQDN: false }, networkProfile: { networkPolicy: 'cilium' }, agentPoolProfiles: [{ name: 'system', enableNodePublicIP: false }] }],
  ['Microsoft.ContainerRegistry/registries', 'crshop', { sku: { name: 'Premium', tier: 'Premium' } },
    { adminUserEnabled: true, anonymousPullEnabled: true, publicNetworkAccess: 'Enabled' },
    { adminUserEnabled: false, anonymousPullEnabled: false, publicNetworkAccess: 'Disabled' }],
  ['Microsoft.App/containerApps', 'ca-shop', {},
    { configuration: { ingress: { external: true, allowInsecure: true } } },
    { configuration: { ingress: { external: true, allowInsecure: false } } }],
  ['Microsoft.App/managedEnvironments', 'cae-shop', {}, { zoneRedundant: false }, { zoneRedundant: true }],
  ['Microsoft.Compute/virtualMachines', 'vm-shop', {},
    { securityProfile: { encryptionAtHost: false }, osProfile: { linuxConfiguration: { disablePasswordAuthentication: false } } },
    { securityProfile: { encryptionAtHost: true }, osProfile: { linuxConfiguration: { disablePasswordAuthentication: true } } }],
  ['Microsoft.Compute/disks', 'disk-shop', {},
    { networkAccessPolicy: 'AllowAll', diskState: 'Unattached' },
    { networkAccessPolicy: 'DenyAll', diskState: 'Attached' }],
  ['Microsoft.Network/publicIPAddresses', 'pip-shop', {}, { weakSku: { name: 'Basic' } }, { strongSku: { name: 'Standard' } }],
  ['Microsoft.Network/loadBalancers', 'lb-shop', {}, { weakSku: { name: 'Basic' } }, { strongSku: { name: 'Standard' } }],
  ['Microsoft.Network/firewallPolicies', 'afwp-shop', {},
    { sku: { tier: 'Standard' }, threatIntelMode: 'Alert' },
    { sku: { tier: 'Standard' }, threatIntelMode: 'Deny' }],
  ['Microsoft.Network/applicationGateways', 'agw-shop', {},
    { sku: { name: 'Standard_v2', tier: 'Standard_v2' } },
    { sku: { name: 'WAF_v2', tier: 'WAF_v2' } }],
  ['Microsoft.Network/ApplicationGatewayWebApplicationFirewallPolicies', 'waf-shop', {},
    { policySettings: { mode: 'Detection', state: 'Disabled' } },
    { policySettings: { mode: 'Prevention', state: 'Enabled' } }],
  ['Microsoft.Network/frontdoorWebApplicationFirewallPolicies', 'fdwaf-shop', {},
    { policySettings: { mode: 'Detection', enabledState: 'Disabled' } },
    { policySettings: { mode: 'Prevention', enabledState: 'Enabled' } }],
  ['Microsoft.EventHub/namespaces', 'evhns-shop', { sku: { name: 'Standard', tier: 'Standard' } },
    { disableLocalAuth: false, minimumTlsVersion: '1.0', publicNetworkAccess: 'Enabled' },
    { disableLocalAuth: true, minimumTlsVersion: '1.2', publicNetworkAccess: 'Disabled' }],
  ['Microsoft.ServiceBus/namespaces', 'sbns-shop', { sku: { name: 'Premium', tier: 'Premium' } },
    { disableLocalAuth: false, minimumTlsVersion: '1.1', publicNetworkAccess: 'Enabled' },
    { disableLocalAuth: true, minimumTlsVersion: '1.2', publicNetworkAccess: 'Disabled' }],
  ['Microsoft.Cache/Redis', 'redis-shop', {},
    { enableNonSslPort: true, minimumTlsVersion: '1.0', publicNetworkAccess: 'Enabled', disableAccessKeyAuthentication: false },
    { enableNonSslPort: false, minimumTlsVersion: '1.2', publicNetworkAccess: 'Disabled', disableAccessKeyAuthentication: true }],
  ['Microsoft.CognitiveServices/accounts', 'oai-shop', { kind: 'OpenAI', sku: { name: 'S0' } },
    { disableLocalAuth: false, publicNetworkAccess: 'Enabled', networkAcls: { defaultAction: 'Allow' } },
    { disableLocalAuth: true, publicNetworkAccess: 'Disabled', networkAcls: { defaultAction: 'Deny' } }],
  ['Microsoft.Search/searchServices', 'srch-shop', { sku: { name: 'standard' } },
    { disableLocalAuth: false, publicNetworkAccess: 'enabled' },
    { disableLocalAuth: true, publicNetworkAccess: 'disabled' }],
  ['Microsoft.AppConfiguration/configurationStores', 'appcs-shop', { sku: { name: 'standard' } },
    { disableLocalAuth: false, publicNetworkAccess: 'Enabled', enablePurgeProtection: false },
    { disableLocalAuth: true, publicNetworkAccess: 'Disabled', enablePurgeProtection: true }],
  ['Microsoft.EventGrid/topics', 'evgt-shop', { kind: 'Azure' },
    { disableLocalAuth: false, minimumTlsVersionAllowed: '1.0', publicNetworkAccess: 'Enabled' },
    { disableLocalAuth: true, minimumTlsVersionAllowed: '1.2', publicNetworkAccess: 'Disabled' }],
  ['Microsoft.DataFactory/factories', 'adf-shop', {}, { publicNetworkAccess: 'Enabled' }, { publicNetworkAccess: 'Disabled' }],
  ['Microsoft.MachineLearningServices/workspaces', 'mlw-shop', { kind: 'Default' }, { publicNetworkAccess: 'Enabled' }, { publicNetworkAccess: 'Disabled' }],
  ['Microsoft.OperationalInsights/workspaces', 'log-shop', {},
    { retentionInDays: 7, features: { disableLocalAuth: false }, publicNetworkAccessForIngestion: 'Enabled', publicNetworkAccessForQuery: 'Enabled' },
    { retentionInDays: 90, features: { disableLocalAuth: true }, publicNetworkAccessForIngestion: 'Disabled', publicNetworkAccessForQuery: 'Disabled' }],
  ['Microsoft.Insights/components', 'appi-shop', { kind: 'web' },
    { DisableLocalAuth: false, publicNetworkAccessForIngestion: 'Enabled', publicNetworkAccessForQuery: 'Enabled' },
    { DisableLocalAuth: true, publicNetworkAccessForIngestion: 'Disabled', publicNetworkAccessForQuery: 'Disabled' }],
  ['Microsoft.Automation/automationAccounts', 'aa-shop', {}, { publicNetworkAccess: true, disableLocalAuth: false }, { publicNetworkAccess: false, disableLocalAuth: true }],
  ['Microsoft.RecoveryServices/vaults', 'rsv-shop', { sku: { name: 'Standard' } },
    { publicNetworkAccess: 'Enabled', securitySettings: { softDeleteSettings: { softDeleteState: 'Disabled' }, immutabilitySettings: { state: 'Disabled' } } },
    { publicNetworkAccess: 'Disabled', securitySettings: { softDeleteSettings: { softDeleteState: 'AlwaysON' }, immutabilitySettings: { state: 'Locked' } } }],
  ['Microsoft.Network/networkSecurityGroups', 'nsg-shop', {},
    { securityRules: [inbound('rdp', '3389'), inbound('sql', '1433')] },
    { securityRules: [inbound('https', '443'), inbound('rdp-from-bastion', '3389', { sourceAddressPrefix: '10.0.1.0/26' }), inbound('no-sql', '1433', { access: 'Deny' })] }],
  ['Microsoft.Network/virtualNetworks', 'vnet-shop', {},
    { subnets: [{ name: 'app', properties: { addressPrefix: '10.0.0.0/24', networkSecurityGroup: null } }] },
    { subnets: [{ name: 'app', properties: { addressPrefix: '10.0.0.0/24', networkSecurityGroup: { id: nsgId } } }, { name: 'GatewaySubnet', properties: { addressPrefix: '10.0.2.0/27' } }] }],
];

function build(index, tags) {
  return services.map(([type, name, fields, ...variants]) => {
    const { weakSku, strongSku, ...properties } = clone(variants[index]);
    const sku = weakSku ?? strongSku;
    return exported(type, name, { ...clone(fields), ...(sku && { sku }), tags, properties });
  });
}

/** Everything set the wrong way, with no tags. */
export const weakEstate = () => build(0, null);
/** Everything set the right way, with the tag names spelled the way people usually write them. */
export const strongEstate = () => build(1, { Owner: 'team-shop', Environment: 'prod', CostCenter: '4711' });
