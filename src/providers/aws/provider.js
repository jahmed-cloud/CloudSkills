import { cliJson, inventoryProvider } from '../inventory.js';

async function read(account) {
  if (!/^\d{12}$/.test(account)) throw new Error('Provide a 12-digit AWS account');
  const identity = await cliJson('aws', ['sts', 'get-caller-identity', '--output', 'json', '--no-cli-pager']);
  if (identity.Account !== account) throw new Error('Provide credentials for the requested AWS account');
  return cliJson('aws', ['resourcegroupstaggingapi', 'get-resources', '--output', 'json', '--no-cli-pager']);
}

function convert(data) {
  if (!Array.isArray(data?.ResourceTagMappingList) || data.PaginationToken || data.NextToken) throw new Error('Snapshot provider does not match a complete AWS get-resources export');
  return data.ResourceTagMappingList.map(({ ResourceARN: id, Tags = [] }) => {
    const [prefix, , service, region, accountId, ...parts] = id.split(':');
    if (prefix !== 'arn' || !service || !parts.length) throw new Error('Invalid AWS ARN');
    const tags = Object.fromEntries(Tags.map(({ Key, Value }) => [Key, Value]));
    return { id, accountId, region, tags, type: service + ':' + (parts.join(':').split(/[/:]/).length > 1 ? parts[0].split('/')[0] : 'resource'), name: tags.Name || id.split(/[/:]/).at(-1) || id };
  });
}

export const aws = inventoryProvider('aws', read, convert, 'AWS tagging API, configured region only. Never-tagged and unsupported resources may be absent. Review covers ownership metadata.');
