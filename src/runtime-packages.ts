import type { DynamicAppConfig, DynamicPackageManifest, RuntimeComponentDto } from "./types.js";
import {
  assertPackageName,
  assertRegistryVersion,
  installedPackageRoot,
  installRuntimePackage,
  uninstallRuntimePackage,
} from "./installer.js";
import { loadPackageManifest } from "./manifest.js";
import { manifestDefaults } from "./runtime-slots.js";

/** Record the installed version, including when the configuration says latest. */
export class RuntimePackages {
  private readonly previous = new Map<string, string>();
  private readonly changed = new Set<string>();

  constructor(
    private readonly root: string,
    private readonly registry: string,
    components: readonly RuntimeComponentDto[],
  ) {
    for (const component of components) this.previous.set(component.packageName, component.version);
  }

  async install(packageName: string, version: string): Promise<DynamicPackageManifest> {
    assertPackageName(packageName);
    assertRegistryVersion(version);
    this.changed.add(packageName);
    await installRuntimePackage(this.root, this.registry, packageName, version);

    return loadPackageManifest(installedPackageRoot(this.root, packageName));
  }

  async restore(): Promise<void> {
    for (const name of this.changed) {
      const version = this.previous.get(name);
      if (version) await installRuntimePackage(this.root, this.registry, name, version);
      else await this.remove(name);
    }
  }

  async retireUnused(next: DynamicAppConfig): Promise<void> {
    const keep = new Set(next.components.map(({ package: name }) => name));
    for (const name of this.previous.keys()) {
      if (!keep.has(name)) await this.remove(name);
    }
  }

  private async remove(name: string): Promise<void> {
    try {
      await uninstallRuntimePackage(this.root, name);
    } catch {
      console.warn("[dynamic] Could not remove unused package " + name);
    }
  }
}

export function addInterfaces(config: DynamicAppConfig, name: string, manifest: DynamicPackageManifest): void {
  const existing = new Set(config.components.filter((item) => item.package === name).map((item) => item.interface));
  const ids = new Set(config.components.map(({ instanceId }) => instanceId));

  for (const entry of manifest.interfaces) {
    if (existing.has(entry.id) || entry.startup?.when === "manual") continue;

    const baseId = entry.kind + ":" + manifest.id;
    let instanceId = baseId;
    let suffix = 2;
    while (ids.has(instanceId)) instanceId = baseId + ":" + suffix++;

    ids.add(instanceId);
    config.components.push({
      package: name,
      version: manifest.version,
      interface: entry.id,
      instanceId,
      config: manifestDefaults(entry),
    });
  }
}
