// What each check means to a reader who does not know Azure property names. Reports lead with these words
// and keep the property and value as proof. Add an entry here for every rule in analyzers.js.

const publicAccess = what => ({
  problem: 'Public network access is on',
  impact: `The ${what} can be reached from outside your private network, unless its firewall rules block the caller.`,
});
const oldTls = what => ({
  problem: 'Old TLS versions are allowed',
  impact: `Clients can connect to the ${what} with TLS 1.0 or 1.1, which have known weaknesses.`,
});
const sharedKeys = (problem, what) => ({
  problem,
  impact: `Anyone who gets a key can use the ${what}, and the logs cannot show which person it was.`,
});
const passwords = problem => ({
  problem,
  impact: 'Passwords can be shared, guessed or leaked, and they skip multifactor sign-in and central offboarding.',
});
const noStandby = {
  problem: 'No standby server is set up',
  impact: 'If the server fails, the database stays down until it is repaired or restored.',
};
const oneRegionBackup = {
  problem: 'Backups stay in one region',
  impact: 'A regional outage could leave you without a backup to restore.',
};
const openFirewall = what => ({
  problem: 'The firewall lets every network in',
  impact: `Any network can reach the ${what}, because the default action is to allow.`,
});
const wafMode = { problem: 'The web application firewall only watches', impact: 'Attacks are logged but still reach the application.' };
const wafOff = { problem: 'The web application firewall policy is turned off', impact: 'Attacks such as SQL injection are neither blocked nor logged by this policy.' };
const publishingPassword = (name, impact) => ({
  problem: `${name} with a password is allowed`, impact,
  unset: `A normal export leaves this out. In the portal, look under Configuration, General settings, for ${name === 'FTP sign-in' ? 'FTP' : 'SCM'} Basic Auth Publishing Credentials.`,
});
const publicQueries = what => ({ problem: 'Logs can be queried from any network', impact: `Someone with a stolen sign-in can read the data in the ${what} from anywhere, not only from your network.` });
const publicIngestion = (what, sender) => ({ problem: `${what} is accepted from any network`, impact: `${sender} outside your network can send data, which can hide real events or raise the cost.` });
const plainHttp = {
  problem: 'Plain HTTP is allowed',
  impact: 'Sign-ins, cookies and content can be read or changed on their way over the network.',
};

/**
 * `problem` says what is wrong and `impact` why it matters. `unset` says what a missing value means,
 * only where Microsoft documents it.
 * @type {Record<string, { problem: string, impact: string, unset?: string }>}
 */
export const wording = {
  'AZ-KV-001': { problem: 'Purge protection is off', impact: 'A mistake or an attacker can permanently delete keys and secrets before the recovery period ends.' },
  'AZ-KV-002': { problem: 'Access is managed with old access policies, not Azure RBAC', impact: 'Vault permissions are harder to review, and a Contributor on the vault can grant themselves access to its secrets.', unset: 'Access policies are the default when no value is set.' },
  'AZ-KV-003': publicAccess('vault'),
  'AZ-KV-004': { problem: 'Soft delete is turned off', impact: 'A deleted vault, key or secret cannot be recovered, and data encrypted with a lost key is lost too.' },
  'AZ-KV-005': openFirewall('vault'),
  'AZ-ST-001': { problem: 'Unencrypted HTTP connections are allowed', impact: 'Data can be read or changed on its way over the network.' },
  'AZ-ST-002': { problem: 'Anonymous blob access is allowed', impact: 'Any container set to public can be read by anyone, without signing in.' },
  'AZ-ST-003': { ...oldTls('storage account'), unset: 'Microsoft documents TLS 1.0 as the default when no value is set.' },
  'AZ-ST-004': publicAccess('storage account'),
  'AZ-ST-005': { problem: 'Shared key access is allowed', impact: 'Anyone who gets an account key has full access to the data, and the logs cannot show which person it was.', unset: 'Azure returns no value until someone sets this, and shared key access stays allowed until then.' },
  'AZ-ST-006': { problem: 'Data can be replicated to other organizations', impact: 'Someone with enough rights can set up copying of blobs to a storage account in another Microsoft Entra tenant.' },
  'AZ-ST-007': openFirewall('storage account'),
  'AZ-WEB-001': plainHttp,
  'AZ-WEB-002': oldTls('app'),
  'AZ-WEB-003': { problem: 'Plain FTP is allowed', impact: 'Deployment passwords and code can travel over the network unencrypted.' },
  'AZ-WEB-004': oldTls('deployment site of the app'),
  'AZ-WEB-005': { problem: 'Remote debugging is left on', impact: 'It opens extra inbound ports on the app and is only needed while someone is debugging.' },
  'AZ-WEB-006': publishingPassword('FTP sign-in', 'Anyone who gets the publishing password can replace the files of the app. It skips multifactor sign-in, and the logs cannot show which person it was.'),
  'AZ-WEB-007': publishingPassword('Deployment', 'Anyone who gets the publishing password can deploy code to the app. It skips multifactor sign-in, and the logs cannot show which person it was.'),
  'AZ-SQL-001': publicAccess('SQL server'),
  'AZ-SQL-002': oldTls('SQL server'),
  'AZ-SQL-003': passwords('SQL password sign-in is allowed'),
  'AZ-SQL-004': { problem: 'The server can connect to any outside address', impact: 'Someone who gets into the database could copy its data to storage outside your control.' },
  'AZ-SQLMI-001': { problem: 'The public endpoint is on', impact: 'The database can be reached from the internet, unless a network security group blocks the caller.' },
  'AZ-SQLMI-002': oldTls('managed instance'),
  'AZ-SQLMI-003': passwords('SQL password sign-in is allowed'),
  'AZ-PG-001': publicAccess('PostgreSQL server'),
  'AZ-PG-002': passwords('Database password sign-in is allowed'),
  'AZ-PG-003': noStandby,
  'AZ-PG-004': oneRegionBackup,
  'AZ-MY-001': noStandby,
  'AZ-MY-002': oneRegionBackup,
  'AZ-MY-003': publicAccess('MySQL server'),
  'AZ-COS-001': publicAccess('Cosmos DB account'),
  'AZ-COS-002': sharedKeys('Account keys are accepted', 'Cosmos DB account'),
  'AZ-COS-003': oldTls('Cosmos DB account'),
  'AZ-AKS-001': { problem: 'Kubernetes RBAC is off', impact: 'Permissions inside the cluster cannot be limited per person or team.' },
  'AZ-AKS-002': { problem: 'Local cluster accounts are on', impact: 'A shared admin certificate works outside Microsoft Entra ID, so its use cannot be tied to a person.' },
  'AZ-AKS-003': { problem: 'The cluster API is not private', impact: 'The control point of the whole cluster can be reached from outside your network, unless authorized IP ranges block the caller.' },
  'AZ-AKS-004': { problem: 'Traffic between pods is not restricted', impact: 'One compromised container can reach every other workload in the cluster.' },
  'AZ-AKS-005': { problem: 'Cluster permissions are not managed in Azure', impact: 'Access to the cluster has to be granted and reviewed apart from your other Azure permissions, so old access is easily missed.' },
  'AZ-AKS-006': { problem: 'Cluster nodes have public IP addresses', impact: 'The machines that run your workloads can be addressed directly from the internet, unless a network security group blocks the caller.' },
  'AZ-AKS-007': { problem: 'The private cluster has a public DNS name', impact: 'Anyone who knows the name can look up the internal address of the cluster API. They cannot connect to it from outside.' },
  'AZ-ACR-001': { problem: 'The shared admin account is on', impact: 'One shared password can pull and push images, and its use cannot be tied to a person.' },
  'AZ-ACR-002': { problem: 'Images can be pulled without signing in', impact: 'Anyone who can reach the registry can download your images, with any code and settings inside them.' },
  'AZ-ACR-003': publicAccess('registry'),
  'AZ-CA-001': plainHttp,
  'AZ-CAE-001': { problem: 'The environment is not spread across zones', impact: 'An outage in one zone can take down every app in the environment.' },
  'AZ-VM-001': { problem: 'Encryption at host is off', impact: 'Data in temporary disks and disk caches is not encrypted on the physical host.' },
  'AZ-VM-002': passwords('Password sign-in is allowed on the Linux VM'),
  'AZ-DISK-001': { problem: 'The disk can be exported from any network', impact: 'Anyone who gets an export link can copy the whole disk.' },
  'AZ-DISK-002': { problem: 'The disk is not attached to anything', impact: 'You keep paying for a disk that nothing uses.' },
  'AZ-PIP-001': { problem: 'The public IP uses the retired Basic SKU', impact: 'Basic is no longer supported and lets inbound traffic through by default.' },
  'AZ-LB-001': { problem: 'The load balancer uses the retired Basic SKU', impact: 'Basic is no longer supported and has no service guarantee.' },
  'AZ-FWP-001': { problem: 'Known malicious traffic is not blocked', impact: 'The firewall can log traffic to known bad addresses but still lets it through.' },
  'AZ-AGW-001': { problem: 'The gateway does not use the WAF_v2 tier', impact: 'Without a current web application firewall, attacks such as SQL injection reach the app unless something upstream blocks them.' },
  'AZ-EH-001': sharedKeys('Shared access keys are accepted', 'Event Hubs namespace'),
  'AZ-EH-002': oldTls('Event Hubs namespace'),
  'AZ-EH-003': publicAccess('Event Hubs namespace'),
  'AZ-SB-001': sharedKeys('Shared access keys are accepted', 'Service Bus namespace'),
  'AZ-SB-002': oldTls('Service Bus namespace'),
  'AZ-SB-003': publicAccess('Service Bus namespace'),
  'AZ-RED-001': { problem: 'Unencrypted connections are allowed on port 6379', impact: 'Cached data and the access key can be read on their way over the network.' },
  'AZ-RED-002': oldTls('cache'),
  'AZ-RED-003': publicAccess('cache'),
  'AZ-RED-004': { ...sharedKeys('Access keys are accepted', 'cache'), unset: 'Access keys are accepted by default when no value is set.' },
  'AZ-AI-001': sharedKeys('API keys are accepted', 'AI service'),
  'AZ-AI-002': publicAccess('AI service'),
  'AZ-AI-003': openFirewall('AI service'),
  'AZ-SRCH-001': sharedKeys('API keys are accepted', 'search service'),
  'AZ-SRCH-002': publicAccess('search service'),
  'AZ-APPCS-001': sharedKeys('Access keys are accepted', 'configuration store'),
  'AZ-APPCS-002': publicAccess('configuration store'),
  'AZ-APPCS-003': { problem: 'Purge protection is off', impact: 'A mistake or an attacker can permanently delete the configuration before the recovery period ends.' },
  'AZ-EGT-001': { ...sharedKeys('Access keys are accepted', 'topic'), unset: 'Access keys are accepted by default when no value is set.' },
  'AZ-EGT-002': oldTls('topic'),
  'AZ-EGT-003': publicAccess('topic'),
  'AZ-ADF-001': publicAccess('data factory'),
  'AZ-ML-001': publicAccess('workspace'),
  'AZ-WAF-001': wafMode,
  'AZ-WAF-002': wafOff,
  'AZ-FDWAF-001': wafMode,
  'AZ-FDWAF-002': wafOff,
  'AZ-LAW-002': publicQueries('workspace'),
  'AZ-LAW-003': publicIngestion('Log data', 'Senders'),
  'AZ-APPI-002': publicQueries('application telemetry'),
  'AZ-APPI-003': publicIngestion('Telemetry', 'Anyone'),
  'AZ-LAW-001': { problem: 'The workspace key is accepted', impact: 'Anyone with the key can send log data, and the sender cannot be verified.' },
  'AZ-APPI-001': { problem: 'Telemetry is accepted without a Microsoft Entra sign-in', impact: 'Anyone with the connection string can send false telemetry.' },
  'AZ-AA-001': { problem: 'Local authentication is accepted', impact: 'Keys can be used in place of an identity that you can trace and revoke centrally.' },
  'AZ-AA-002': publicAccess('Automation account'),
  'AZ-RSV-003': publicAccess('backup vault'),
  'AZ-RSV-001': { problem: 'Soft delete is off for backups', impact: 'If someone deletes the backups, by mistake or on purpose, there is nothing to restore.' },
  'AZ-RSV-002': { problem: 'Backups can be deleted early', impact: 'A mistake or an attacker can remove recovery points before they expire.' },
  'AZ-NSG-001': { problem: 'SSH or RDP is allowed from any source', impact: 'Attackers scan for these ports all the time and try stolen or guessed passwords.' },
  'AZ-NSG-002': { problem: 'A database, file sharing or remote control port is open to any source', impact: 'Anyone on the internet can try to sign in to, or exploit, the service behind that port.' },
  'AZ-VNET-001': { problem: 'Some subnets have no network security group', impact: 'Traffic in and out of those subnets is not filtered at the subnet.' },
  'AZ-TAG-owner': { problem: 'The owner tag is missing', impact: 'Nobody can tell from Azure who to ask about this resource.' },
  'AZ-TAG-environment': { problem: 'The environment tag is missing', impact: 'Production and test resources are hard to tell apart.' },
  'AZ-TAG-costCenter': { problem: 'The costCenter tag is missing', impact: 'The cost cannot be assigned to a team or budget.' },
};
