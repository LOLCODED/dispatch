import { providerCatalog } from '../providers.mjs';

const checkEveryMs = 300_000;
const modelFields = ({ provider, model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts }) => ({ provider, model, displayName, isDefault, defaultReasoningEffort, supportedReasoningEfforts });

// What someone choosing where to run a chat sees of a device: enough to choose it, and nothing that signs in anywhere.
export class DeviceDetails {
  providers = [];
  checkedAt = 0;
  constructor(live, remotes) { this.live = live; this.remotes = remotes; }

  async refreshProviders() {
    const enabled = this.live.providers.enabledIds(), key = enabled.join();
    if (this.key === key && Date.now() - this.checkedAt < checkEveryMs) return;
    Object.assign(this, { key, checkedAt: Date.now() });
    const known = providerCatalog.filter(({ id }) => enabled.includes(id));
    this.providers = await Promise.all(known.map(async ({ id, name }) => ({ id, name, ready: await this.ready(id) })));
    await this.listModels();
  }
  // An agent that was just added or signed in has no models listed yet, and nobody opens the model settings on a server.
  async listModels() {
    const listed = this.live.modelCatalog?.allModels ?? [];
    if (this.providers.some(({ id, ready }) => ready && !listed.some(model => model.provider === id))) await this.live.refreshModels().catch(() => {});
  }
  async ready(id) {
    try { const { available, authenticated } = await this.live.providers.adapter(id).capabilities(); return Boolean(available && authenticated); } catch { return false; }
  }

  async read() {
    await this.refreshProviders();
    const { settingsRegistry, modelCatalog, projects } = this.live, remotes = await Promise.all(projects.map(project => this.remotes.of(project.repositoryPath)));
    return {
      platform: process.platform, account: settingsRegistry.get('devices.account'), providers: this.providers,
      models: (modelCatalog?.models ?? []).slice(0, 200).map(modelFields), repositories: [...new Set(remotes.filter(Boolean))].slice(0, 500),
    };
  }
}
