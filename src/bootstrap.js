// Composition root: the only shared application layer that selects concrete providers.
import { AzureProvider } from './providers/azure/provider.js';
import { registerAzureTools } from './providers/azure/tools.js';
import { ProviderRegistry } from './core/providers.js';
import { aws } from './providers/aws/provider.js';
import { gcp } from './providers/gcp/provider.js';

export function createDependencies({ azure, store } = {}) {
  const provider = new AzureProvider(azure);
  return { store, registry: new ProviderRegistry([provider, aws, gcp], provider.id), registerProviderTools: server => registerAzureTools(server, provider, store) };
}
