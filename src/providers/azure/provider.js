// @ts-check
// Plain JavaScript with JSDoc types: Node does not strip TypeScript types inside node_modules,
// so runtime modules stay .js for the package to run when installed.
import { AzureReader } from './collector.js';
import { normalize } from './model.js';
import { audit, costAnalysis } from './analyzers.js';
import { importDefinitions } from './policy.js';

/** @typedef {import('../../core/interfaces/index.ts').ICloudProvider} ICloudProvider */
/** @typedef {import('../../core/interfaces/index.ts').ICloudScope} ICloudScope */
/** @typedef {import('../../core/interfaces/index.ts').InventoryOptions} InventoryOptions */
/** @typedef {import('../../core/interfaces/index.ts').ICloudSnapshot} ICloudSnapshot */
/** @typedef {import('../../core/interfaces/index.ts').ICloudReport} ICloudReport */
/** @typedef {import('../../core/interfaces/index.ts').ICloudCostResult} ICloudCostResult */

/** @implements {ICloudProvider} */
export class AzureProvider {
  /** @readonly */
  id = 'azure';

  /** @param {AzureReader} [reader] */
  constructor(reader = new AzureReader()) {
    /** @readonly */
    this.reader = reader;
  }

  /**
   * @param {unknown} input
   * @returns {ICloudSnapshot}
   */
  normalize(input) { return normalize(input); }

  /**
   * @param {ICloudScope} scope
   * @param {InventoryOptions} [options]
   * @returns {Promise<ICloudSnapshot>}
   */
  async getInventory(scope, options = {}) {
    return this.reader.inventory(scope.accountIds, options);
  }

  /**
   * @param {ICloudScope} scope
   * @returns {Promise<ICloudCostResult>}
   */
  async getCost(scope) {
    if (scope.accountIds.length !== 1) throw new Error('Provide exactly one account for cost analysis');
    return { provider: this.id, ...costAnalysis(await this.reader.list(scope.accountIds[0], 'costs')) };
  }

  /** @param {Record<string, unknown>[]} definitions */
  importPolicies(definitions) { return importDefinitions(definitions); }

  /**
   * @param {ICloudSnapshot} snapshot
   * @param {string} [category]
   * @returns {ICloudReport}
   */
  review(snapshot, category = 'architecture') { return audit(snapshot, category); }
}
