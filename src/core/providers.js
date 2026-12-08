// @ts-check
// Plain JavaScript with JSDoc types: Node does not strip TypeScript types inside node_modules,
// so runtime modules stay .js for the package to run when installed.
/** @typedef {import('./interfaces/index.ts').ICloudProvider} ICloudProvider */
/** @typedef {import('./interfaces/index.ts').ICloudSnapshot} ICloudSnapshot */

export class ProviderRegistry {
  /** @private @readonly @type {Map<string, ICloudProvider>} */
  adapters = new Map();

  /**
   * @param {ICloudProvider[]} providers
   * @param {string} defaultId
   */
  constructor(providers, defaultId) {
    for (const provider of providers) {
      if (this.adapters.has(provider.id)) throw new Error(`Duplicate provider: ${provider.id}`);
      this.adapters.set(provider.id, provider);
    }
    /** @readonly */
    this.defaultId = defaultId;
    this.get(defaultId);
  }

  /**
   * @param {string} [id]
   * @returns {ICloudProvider}
   */
  get(id = this.defaultId) {
    const provider = this.adapters.get(id);
    if (!provider) throw new Error(`Unsupported provider: ${id}; configured: ${[...this.adapters.keys()].join(', ')}`);
    return provider;
  }

  /**
   * @param {Partial<ICloudSnapshot>} snapshot
   * @param {string} [explicit]
   * @returns {ICloudProvider}
   */
  forSnapshot(snapshot, explicit) {
    const declared = snapshot.provider && snapshot.provider !== 'unknown' ? snapshot.provider : undefined;
    if (explicit && declared && explicit !== declared) throw new Error('Snapshot provider does not match requested provider');
    return this.get(explicit || declared);
  }
}
