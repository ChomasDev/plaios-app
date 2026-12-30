import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  AgentLoop,
  ApprovalGate,
  Capability,
  CapabilityDiscovery,
  CanvasDismissal,
  CanvasEntry,
  ContextProvider,
  DomainEvent,
  Environment,
  EventBus,
  EventBusProvider,
  HomeAnswer,
  HomeEntry,
  HomeOverviewEntry,
  MainEntry,
  System1,
  System2,
  Database,
  DatabaseProvider,
  InputInterface,
  Memory,
  MemoryEntry,
  MemoryQuery,
  Orchestrator,
  OutputInterface,
} from "@plaios/core";

import { AgentActivity } from "./agent-activity.js";
import { recallForUser } from "./agent-memory-context.js";
import { ArtifactStore } from "./artifact-store.js";
import { storageKey, validateAssetNamespace } from "./asset-access.js";
import { CanvasRegistry, contributesToCanvas } from "./canvas-directory.js";
import { CapabilityAccess } from "./capability-access.js";
import { chatComponents } from "./chat-components.js";
import { componentOptions, validateComponentConfig } from "./component-options.js";
import { contributesToHome, HomeRegistry } from "./home-directory.js";
import { contributesToMain, MainRegistry } from "./main-directory.js";
import { PluginBoundary, PluginBoundaryError, resolvePluginEntry } from "./plugin-boundary.js";
import { PluginPorts } from "./plugin-ports.js";
import { AgentRuntime } from "./agent-runtime.js";
import { CapabilityDocsCapability, type CapabilityDocsEntry } from "./capability-docs.js";
import { ConversationsCapability } from "./conversations-capability.js";
import { PlanCapability } from "./plan.js";
import { SubagentsCapability } from "./subagents.js";
import { approvalMarkdown, HeldCalls } from "./held-calls.js";
import { HOST_NAMESPACE, SeenNews } from "./seen-news.js";
import { sameImplementation, transportRole, type TransportRole } from "./transport-role.js";
import { Telemetry } from "./telemetry.js";
import { WebChat } from "./web-chat.js";
import { requiredUrl, writeDynamicAppConfig } from "./config.js";
import { mergeConfig, publicConfig } from "./public-config.js";
import { RuntimePackages, addInterfaces } from "./runtime-packages.js";
import { configurePort, instanceConfig, RuntimeChanges } from "./runtime-changes.js";
import { readHostSettings } from "./host-settings.js";
import {
  assertPackageName,
  installedPackageRoot,
} from "./installer.js";
import { loadPackageManifest } from "./manifest.js";
import { buildRuntimeSlots, planKindReplacement, replaceKindComponents } from "./runtime-slots.js";
import { searchRegistry } from "./store-catalog.js";
import type {
  BridgeActionMarker,
  ChatStep,
  DynamicAppConfig,
  DynamicComponentConfig,
  DynamicManifestInterface,
  HostSettingsDto,
  InterfaceKind,
  ManifestWebSurface,
  RuntimeComponentDto,
  RuntimeSnapshot,
  RuntimeWebSurface,
  OpenUIComponentSpec,
} from "./types.js";
import { CORE_KINDS, INTERFACE_KINDS, MODEL_KINDS, TOGGLE_KINDS, type ModelKind } from "./types.js";

/** The message runtime uses one of each; extra ones are ignored. */
const SINGLETON_KINDS: readonly InterfaceKind[] = ["memory", "orchestrator", "agent", "events", "approvals", "database", "discovery"];

type RuntimeModule = Record<string, unknown>;
type Constructor = new (options?: Record<string, unknown>) => unknown;

interface LoadedComponent {
  role: TransportRole;
  lifetime: AbortController;
  definition: DynamicComponentConfig;
  descriptor: RuntimeComponentDto;
  manifestInterface: DynamicManifestInterface;
  instance?: unknown;
}

interface RegisteredAction {
  invoke: (...args: unknown[]) => unknown;
}

interface InstalledPackageJson {
  main?: string;
  exports?: unknown;
}

type OnDelta = (delta: string) => void;
type OnStep = (step: ChatStep) => void;
interface ChatReply { text: string; components: string[] }

/** Work the web chat did not ask for but has to show, such as going on after an approval. */
export type ContinuedChat = (
  sessionId: string,
  question: string,
  work: (onDelta?: OnDelta, onStep?: OnStep) => Promise<ChatReply>,
) => void;

export class DynamicRuntime {
  /** Set by the server, which keeps the turns of the web chat. */
  onContinued?: ContinuedChat;
  private components: LoadedComponent[] = [];
  private readonly changes = new RuntimeChanges();
  private readonly actions = new Map<string, Map<string, RegisteredAction>>();
  private agentRuntime?: AgentRuntime;
  private unfollowApprovals?: () => void;
  private readonly held = new HeldCalls(() => this.hostDatabase(HOST_NAMESPACE));
  private webChat?: WebChat;
  private readonly hostDatabases = new Map<string, { provider: unknown; view: Database }>();
  readonly telemetry = new Telemetry();
  readonly activity = new AgentActivity();
  readonly pluginBoundary = new PluginBoundary();
  private portals?: PluginPorts;
  private generation = new AbortController();
  private access?: CapabilityAccess;
  private readonly main = new MainRegistry(
    () => this.components.flatMap(({ descriptor, instance, lifetime }) => {
      if (!descriptor.enabled || lifetime.signal.aborted || !contributesToMain(instance)) return [];

      return [{ instanceId: descriptor.instanceId, contributor: instance, lifetime: lifetime.signal }];
    }),
    () => this.ownerId(),
  );

  private readonly canvas = new CanvasRegistry(
    () => this.components.flatMap(({ descriptor, instance, lifetime }) => {
      if (!descriptor.enabled || lifetime.signal.aborted || !contributesToCanvas(instance)) return [];

      return [{ instanceId: descriptor.instanceId, contributor: instance }];
    }),
    () => this.ownerId(),
  );

  private readonly home = new HomeRegistry(
    () => this.components.flatMap(({ descriptor, instance, lifetime }) => {
      if (!descriptor.enabled || lifetime.signal.aborted || !contributesToHome(instance)) return [];

      return [{ instanceId: descriptor.instanceId, contributor: instance }];
    }),
    () => this.ownerId(),
    new SeenNews(() => this.hostDatabase(HOST_NAMESPACE)),
  );

  async homeItems(locale?: string): Promise<readonly HomeEntry[]> {
    const userId = this.ownerId();

    return userId ? this.home.items({ userId, signal: this.generation.signal, locale }) : [];
  }

  async homeOverview(locale?: string): Promise<readonly HomeOverviewEntry[]> {
    const userId = this.ownerId();

    return userId ? this.home.overview({ userId, signal: this.generation.signal, locale }) : [];
  }

  async settleHomeItem(answer: HomeAnswer): Promise<boolean> {
    const userId = this.ownerId();

    return userId ? this.home.settle({ userId, signal: this.generation.signal }, answer) : false;
  }

  async canvasSuggestions(): Promise<readonly CanvasEntry[]> {
    const userId = this.ownerId();

    return userId ? this.canvas.suggestions({ userId, signal: this.generation.signal }) : [];
  }

  async dismissCanvasSuggestion(target: CanvasDismissal): Promise<boolean> {
    const userId = this.ownerId();

    return userId ? this.canvas.dismiss({ userId, signal: this.generation.signal }, target) : false;
  }

  async summaries(locale?: string): Promise<readonly MainEntry[]> {
    const userId = this.ownerId();

    return userId ? this.main.summaries({ userId, signal: this.generation.signal, locale }) : [];
  }

  async downloadArtifact(scope: string, id: string) {
    const owner = this.ownerId();
    if (!owner || !/^[a-f0-9]{64}$/.test(scope)) return;

    for (const { definition, manifestInterface, instance, lifetime } of this.components) {
      if (!instance || lifetime.signal.aborted || definition.enabled === false) continue;
      if (!manifestInterface.required?.includes("artifacts") && !manifestInterface.optional?.includes("artifacts")) continue;
      if (storageKey(definition, owner) !== scope) continue;

      const artifact = await new ArtifactStore(this.projectRoot, scope).download(id);
      if (lifetime.signal.aborted || this.ownerId() !== owner) {
        await artifact?.file.close();

        return;
      }

      return artifact;
    }
  }

  async startPortals(host?: string): Promise<void> {
    this.portals ??= new PluginPorts({ ...this.config.server, host: host ?? this.config.server.host });
    await this.portals.reconcile(this.config.components);
  }

  constructor(
    readonly projectRoot: string,
    readonly runtimeRoot: string,
    readonly configPath: string,
    private config: DynamicAppConfig,
  ) {}

  async load(): Promise<void> {
    await this.mount();
    this.startAgentRuntime();
  }

  private async mount(): Promise<void> {
    try {
      this.generation = new AbortController();
      validateNamespaces(this.config.components);

      for (const definition of this.config.components) {
        assertPackageName(definition.package);
        this.pluginBoundary.register(installedPackageRoot(this.runtimeRoot, definition.package), definition.package);
      }

      await this.compose();
      await this.portals?.reconcile(this.config.components);
    } catch (error) {
      await this.portals?.close();
      await this.disposeComponents();
      throw error;
    }
  }

  private async compose(): Promise<void> {
    this.components = [];
    const definitions = await Promise.all(this.config.components.map(async (definition, index) => ({
      definition,
      index,
      kind: await this.interfaceKind(definition),
    })));
    definitions.sort((left, right) => kindPriority(left.kind) - kindPriority(right.kind) || left.index - right.index);
    for (const { definition } of definitions) {
      const component = await this.loadComponent(definition);
      this.components.push(component);

      if (component.descriptor.kind === "discovery" && isCapabilityDiscovery(component.instance) && !this.access) {
        this.access = new CapabilityAccess(component.instance, {
          ownerId: () => this.ownerId(),
          gate: () => this.gate(),
          events: () => this.events(),
          hold: async (call) => this.unfollowApprovals ? this.held.hold(call) : false,
        });
      }
    }
    const configOrder = new Map(this.config.components.map((definition, index) => [definition.instanceId, index]));
    this.components.sort((left, right) => (configOrder.get(left.definition.instanceId) ?? 0) - (configOrder.get(right.definition.instanceId) ?? 0));
    await this.registerActionCapabilities(true);
  }

  async installPackage(packageName: string, version = "latest"): Promise<RuntimeSnapshot> {
    return this.reconfigure(async (next, packages) => {
      if (next.components.some((component) => component.package === packageName)) {
        throw new Error(`${packageName} is already installed`);
      }

      const manifest = await packages.install(packageName, version);
      const root = installedPackageRoot(this.runtimeRoot, packageName);
      const metadata = await readPackageJson(root);

      for (const entry of manifest.interfaces) {
        const { webError } = resolveWebSurface(root, metadata, entry);
        if (webError) throw new Error(`${packageName} cannot be installed. ${webError}`);
      }

      addInterfaces(next, packageName, manifest);
      if (!next.components.some((component) => component.package === packageName)) {
        throw new Error("The package has no automatically mounted interfaces");
      }
    });
  }

  async uninstallPackage(packageName: string): Promise<RuntimeSnapshot> {
    return this.reconfigure((next) => {
      if (!next.components.some((item) => item.package === packageName)) {
        throw new Error(`${packageName} is not installed`);
      }

      next.components = next.components.filter((component) => component.package !== packageName);
    });
  }

  async updatePackage(packageName: string, version = "latest"): Promise<RuntimeSnapshot> {
    return this.reconfigure(async (next, packages) => {
      const definitions = next.components.filter((item) => item.package === packageName);
      if (!definitions.length) throw new Error(`${packageName} is not installed`);

      const manifest = await packages.install(packageName, version);
      const available = new Set(manifest.interfaces.map(({ id }) => id));

      for (const definition of definitions) {
        if (!available.has(definition.interface)) {
          throw new Error(`${packageName}@${manifest.version} no longer provides ${definition.interface}`);
        }

        definition.version = manifest.version;
      }

      addInterfaces(next, packageName, manifest);
    });
  }

  snapshot(): RuntimeSnapshot {
    return {
      configPath: this.configPath,
      registry: this.config.registry,
      components: this.components.map(({ descriptor }) => ({
        ...descriptor,
        webPortError: this.portals?.errors.get(descriptor.instanceId),
      })),
    };
  }

  async hostSettings(): Promise<HostSettingsDto> {
    const settings = await readHostSettings({
      projectRoot: this.projectRoot,
      configPath: this.configPath,
      registry: this.config.registry,
      server: this.config.server,
    });
    let catalog: Awaited<ReturnType<typeof searchRegistry>> = [];
    try {
      catalog = await searchRegistry(this.config.registry);
    } catch (error) {
      console.warn("[dynamic] Could not load registry slots:", error instanceof Error ? error.message : error);
    }
    return {
      ...settings,
      slots: buildRuntimeSlots(
        this.components.map(({ descriptor, definition }) => ({
          kind: descriptor.kind,
          instanceId: descriptor.instanceId,
          packageName: descriptor.packageName,
          version: descriptor.version,
          interfaceId: descriptor.id,
          config: definition.config,
          enabled: definition.enabled !== false,
        })),
        catalog,
      ).map((slot) => ({ ...slot, active: this.activeInstanceId(slot.kind) })),
    };
  }

  async swapKind(kind: InterfaceKind, packageName: string, version = "latest"): Promise<RuntimeSnapshot> {
    if (!INTERFACE_KINDS.includes(kind)) throw new Error(`Unknown interface kind: ${kind}`);
    assertPackageName(packageName);

    return this.reconfigure(async (next, packages) => {
      const existing = this.components.filter(({ descriptor }) => descriptor.kind === kind);
      const samePackage = existing.length && existing.every(({ definition }) => definition.package === packageName);
      const sameVersion = version === "latest" || existing.every(({ descriptor }) => descriptor.version === version);
      if (samePackage && sameVersion) return false;

      const manifest = await packages.install(packageName, version);
      const interfaces = manifest.interfaces.filter((item) => item.kind === kind && item.startup?.when !== "manual");
      if (!interfaces.length) throw new Error(`${packageName}@${manifest.version} does not provide a ${kind} interface`);

      const replacements = planKindReplacement(
        existing.map(({ descriptor, definition }) => ({
          kind: descriptor.kind,
          instanceId: descriptor.instanceId,
          packageName: descriptor.packageName,
          version: descriptor.version,
          interfaceId: descriptor.id,
          enabled: definition.enabled,
          webPort: definition.webPort,
          assetNamespace: definition.assetNamespace,
          config: definition.config,
        })),
        interfaces,
        packageName,
        manifest.version,
      );
      const kinds = new Map(this.components.map(({ descriptor }) => [descriptor.instanceId, descriptor.kind]));
      next.components = replaceKindComponents(next.components, kinds, kind, replacements);
      assignUniqueInstanceIds(next.components);

      for (const item of next.components) {
        if (item.package === packageName) item.version = manifest.version;
      }
    });
  }

  async setComponentEnabled(instanceId: string, enabled: boolean): Promise<RuntimeSnapshot> {
    return this.reconfigure((next) => {
      const component = this.get(instanceId);
      if (!TOGGLE_KINDS.includes(component.descriptor.kind)) {
        throw new Error("Questo tipo di componente non può essere attivato o disattivato singolarmente.");
      }

      instanceConfig(next, instanceId).enabled = enabled;
    }, enabled ? instanceId : undefined);
  }

  async removeComponent(instanceId: string): Promise<RuntimeSnapshot> {
    return this.reconfigure((next) => {
      if (this.get(instanceId).descriptor.kind !== "action") {
        throw new Error("Only action instances can be removed from settings");
      }

      next.components = next.components.filter((item) => item.instanceId !== instanceId);
    });
  }

  async updateRegistry(registry: string): Promise<HostSettingsDto> {
    await this.changes.schedule(async () => {
      const url = requiredUrl(registry, "registry");
      await writeDynamicAppConfig(this.configPath, { ...this.config, registry: url });
      this.config.registry = url;
    });

    return this.hostSettings();
  }

  async setWebPort(instanceId: string, port: number | null): Promise<RuntimeSnapshot> {
    return this.changes.schedule(async () => {
      const { descriptor, definition } = this.get(instanceId);
      if (!descriptor.web && port !== null) throw new Error("Il plugin non espone un pannello web.");

      const next = structuredClone(this.config);
      configurePort(next, instanceId, port);
      await this.portals?.reconcile(next.components);
      try {
        const error = this.portals?.errors.get(instanceId);
        if (error) throw new Error(error);

        await writeDynamicAppConfig(this.configPath, next);
      } catch (error) {
        await this.portals?.reconcile(this.config.components);
        throw error;
      }

      if (port === null) delete definition.webPort;
      else definition.webPort = port;

      descriptor.webPort = definition.webPort;
      return this.snapshot();
    });
  }

  async bridgeData(instanceId: string): Promise<unknown> {
    const component = this.get(instanceId);
    const root = await this.getMicrofrontendData(component.instance);
    const registered = new Map<string, RegisteredAction>();
    const serialized = serializeBridge(root, "", registered, new WeakSet());
    if (component.lifetime.signal.aborted || this.get(instanceId) !== component) {
      throw new Error("The component was restarted while reading its data");
    }

    this.actions.set(instanceId, registered);
    return serialized;
  }

  async callAction(instanceId: string, path: string, args: unknown[]): Promise<unknown> {
    if (!this.actions.has(instanceId)) await this.bridgeData(instanceId);
    const action = this.actions.get(instanceId)?.get(path);
    if (!action) throw new Error(`Unknown component action: ${path}`);
    const value = await action.invoke(...args);
    return serializeTransport(value);
  }

  async updateConfig(instanceId: string, config: Record<string, unknown>): Promise<RuntimeComponentDto> {
    validateComponentConfig(config);
    const incoming = structuredClone(config);
    const result = await this.reconfigure((next) => {
      const { manifestInterface } = this.get(instanceId);
      const definition = instanceConfig(next, instanceId);
      definition.config = mergeConfig(manifestInterface, definition.config ?? {}, incoming);
    }, instanceId);

    return result.components.find((item) => item.instanceId === instanceId)!;
  }

  async close(): Promise<void> {
    await this.changes.drain();
    await this.portals?.close();
    await this.disposeComponents();
  }

  private async disposeComponents(): Promise<void> {
    try {
      const stopped = await this.stopAgent();
      this.generation.abort();
      this.access = undefined;
      this.actions.clear();
      this.hostDatabases.clear();

      const reverse = [...this.components].sort((a, b) => kindPriority(b.descriptor.kind) - kindPriority(a.descriptor.kind));
      const closed = new Set<unknown>();
      for (const component of reverse) {
        if (!component.instance || closed.has(component.instance)) continue;
        closed.add(component.instance);
        await closeInstance(component.instance, stopped.has(component.instance)).catch(() => {
          console.warn("[dynamic] Failed to close " + component.descriptor.instanceId);
        });
        component.lifetime.abort();
      }

      this.components = [];
    } finally {
      this.pluginBoundary.close();
    }
  }

  private async stopAgent(): Promise<Set<unknown>> {
    const stopped = new Set(this.agentRuntime
      ? this.components.filter(({ descriptor, instance }) => descriptor.kind === "input" && isInputInterface(instance))
        .map(({ instance }) => instance)
      : []);

    this.unfollowApprovals?.();
    this.unfollowApprovals = undefined;
    await this.agentRuntime?.stop().catch((error: unknown) => console.warn("[dynamic] Could not stop message runtime:", error));
    this.agentRuntime = undefined;
    this.webChat = undefined;

    return stopped;
  }

  /**
   * Re-creates the given inputs, outputs and actions and leaves the other parts running.
   * Core parts are handed to other components when those are built, so restarting one reloads everything.
   */
  async restartComponents(instanceIds: readonly string[]): Promise<RuntimeSnapshot> {
    if (instanceIds.some((id) => CORE_KINDS.includes(this.get(id).descriptor.kind))) return this.reload();

    return this.changes.schedule(() => this.restartSelected(instanceIds));
  }

  private async restartSelected(instanceIds: readonly string[]): Promise<RuntimeSnapshot> {
    const targets = instanceIds.map((instanceId) => this.get(instanceId));
    // Interfaces of one package can share an object (cronjob's input is also its tool): they restart together.
    const group = this.components.filter((item) => targets.some((target) => item === target || (target.instance && item.instance === target.instance)));
    const stopped = await this.stopAgent();
    const instances = new Set(group.map(({ instance }) => instance).filter(Boolean));

    await Promise.allSettled([...instances].map((instance) => closeInstance(instance, stopped.has(instance))));
    for (const item of group) {
      item.lifetime.abort();
      item.instance = undefined;
      this.actions.delete(item.descriptor.instanceId);
    }
    group.sort((a, b) => kindPriority(a.descriptor.kind) - kindPriority(b.descriptor.kind));
    for (const item of group) this.components[this.components.indexOf(item)] = await this.loadComponent(item.definition);
    await this.registerActionCapabilities();
    this.startAgentRuntime();
    console.log(`[dynamic] restarted ${group.map(({ descriptor }) => descriptor.instanceId).join(", ")}`);
    return this.snapshot();
  }

  /** A database view for the host's own tables, such as chat history; the same view until the database component changes. */
  hostDatabase(namespace: string): Database | undefined {
    const provider = this.provider<DatabaseProvider>("database");
    if (typeof provider?.scope !== "function") return;
    const cached = this.hostDatabases.get(namespace);
    if (cached?.provider === provider) return cached.view;
    const view = provider.scope(namespace);
    this.hostDatabases.set(namespace, { provider, view });
    return view;
  }

  /** The owner's own memory entries, for the history the host shows. */
  async recall(query: MemoryQuery): Promise<MemoryEntry[]> {
    const memory = this.provider<Memory>("memory");
    const owner = this.ownerId();

    return memory && owner ? recallForUser(memory, owner, query) : [];
  }

  async reload(): Promise<RuntimeSnapshot> {
    return this.changes.schedule(() => this.rebuild(this.config));
  }

  private async rebuild(config: DynamicAppConfig): Promise<RuntimeSnapshot> {
    await this.disposeComponents();
    this.config = config;
    await this.load();
    return this.snapshot();
  }

  private reconfigure(
    prepare: (next: DynamicAppConfig, packages: RuntimePackages) => void | Promise<void | false>,
    expected?: string,
  ): Promise<RuntimeSnapshot> {
    return this.changes.schedule(async () => {
      const previous = this.config;
      const next = structuredClone(previous);
      const packages = new RuntimePackages(this.runtimeRoot, previous.registry, this.components.map((item) => item.descriptor));
      const running = new Set(this.components
        .filter((item) => item.instance && !item.descriptor.runtimeError)
        .map((item) => item.descriptor.instanceId));
      let rebuilding = false;
      let saved = false;

      try {
        if (await prepare(next, packages) === false) return this.snapshot();

        validateNamespaces(next.components);
        for (const kind of MODEL_KINDS) {
          if (next.active?.[kind] && !next.components.some((item) => item.instanceId === next.active?.[kind])) {
            delete next.active[kind];
          }
        }

        // A rejected edit must never start pollers, deliver a notification or consume a queued mission.
        rebuilding = true;
        await this.disposeComponents();
        this.config = next;
        await this.mount();

        if (expected) running.add(expected);
        for (const { descriptor, instance } of this.components) {
          if (!descriptor.enabled || !running.has(descriptor.instanceId)) continue;

          if (!instance || descriptor.runtimeError) {
            throw new Error(descriptor.instanceId + " · " + (descriptor.runtimeError ?? "The component could not start"));
          }
        }

        await writeDynamicAppConfig(this.configPath, next);
        saved = true;
        this.startAgentRuntime();
        await packages.retireUnused(next);

        return this.snapshot();
      } catch (error) {
        // Attempt each recovery independently, including when a registry is temporarily offline.
        const failures: unknown[] = [];
        const recover = async (operation: () => Promise<unknown>) => {
          try {
            await operation();
          } catch (failure) {
            failures.push(failure);
          }
        };

        if (saved) await recover(() => writeDynamicAppConfig(this.configPath, previous));
        await recover(() => packages.restore());
        if (rebuilding) await recover(() => this.rebuild(previous));

        if (failures.length) {
          throw new AggregateError([error, ...failures], "The runtime change and its rollback both failed");
        }

        throw error;
      }
    });
  }

  private get(instanceId: string): LoadedComponent {
    const component = this.components.find(({ descriptor }) => descriptor.instanceId === instanceId);
    if (!component) throw new Error(`Unknown component instance: ${instanceId}`);
    return component;
  }

  private async interfaceKind(definition: DynamicComponentConfig): Promise<DynamicManifestInterface["kind"]> {
    const manifest = await loadPackageManifest(installedPackageRoot(this.runtimeRoot, definition.package));
    const manifestInterface = manifest.interfaces.find(({ id }) => id === definition.interface);
    if (!manifestInterface) throw new Error(`${definition.package}@${manifest.version} does not provide interface ${definition.interface}`);
    return manifestInterface.kind;
  }

  private async loadComponent(definition: DynamicComponentConfig): Promise<LoadedComponent> {
    const packageRoot = installedPackageRoot(this.runtimeRoot, definition.package);
    const [manifest, packageJson] = await Promise.all([
      loadPackageManifest(packageRoot),
      readPackageJson(packageRoot),
    ]);
    const manifestInterface = manifest.interfaces.find((candidate) => candidate.id === definition.interface);
    if (!manifestInterface) {
      throw new Error(`${definition.package}@${manifest.version} does not provide interface ${definition.interface}`);
    }
    const role = transportRole(manifestInterface, manifest.interfaces);
    let lifetime = new AbortController();
    let instance: unknown;
    let runtimeError: string | undefined;
    const enabled = definition.enabled !== false;
    if (enabled) {
      try {
        validateComponentConfig(definition.config ?? {});
        const shared = role.paired ? this.pairedInput(manifestInterface, definition) : undefined;
        if (shared) {
          lifetime = shared.lifetime;
          instance = shared.instance;
        } else {
          const entry = resolvePackageEntry(packageRoot, packageJson, manifestInterface.entry);
          const module = await import(versionedModuleUrl(entry, manifest.version)) as RuntimeModule;
          const options = this.optionsFor(manifestInterface, definition, lifetime.signal);
          instance = instantiate(module, manifestInterface, options);
          if (!instance) throw new Error("Missing runtime implementation");
        }

        if (role.capability && isCapability(instance)) await instance.initialize?.();
        if (manifestInterface.kind === "output" && isOutputInterface(instance)) await instance.open?.();
      } catch (error) {
        if (error instanceof PluginBoundaryError) throw error;

        if (!this.components.some((component) => component.lifetime === lifetime)) {
          await closeInstance(instance).catch(() => undefined);
          lifetime.abort();
        }
        instance = undefined;
        runtimeError = error instanceof Error ? error.message : String(error);
        console.warn(`[dynamic] ${definition.instanceId} is not active: ${runtimeError}`);
      }
    }
    const { web, webError } = resolveWebSurface(packageRoot, packageJson, manifestInterface);
    // A missing microfrontend is visible on the Build page, but the component itself keeps running.
    if (webError && !runtimeError) runtimeError = webError;
    const instanceId = definition.instanceId!;
    return {
      definition,
      manifestInterface,
      role,
      lifetime,
      instance,
      descriptor: {
        instanceId,
        kind: manifestInterface.kind,
        id: manifestInterface.id,
        packageId: manifest.id,
        packageName: definition.package,
        title: manifest.name,
        version: manifest.version,
        description: manifestInterface.description,
        ...publicConfig(manifestInterface, definition.config ?? {}),
        web,
        hasDataBridge: hasMicrofrontendData(instance),
        chatComponents: web && role.capability ? chatComponents(instance) : undefined,
        webPort: definition.webPort,
        contributesToMain: contributesToMain(instance) || contributesToHome(instance),
        channel: typeof (instance as { channel?: unknown } | undefined)?.channel === "string" ? (instance as { channel: string }).channel : undefined,
        enabled,
        runtimeError,
      },
    };
  }

  private async getMicrofrontendData(instance: unknown): Promise<unknown> {
    if (!instance || typeof instance !== "object") return {};
    const candidate = instance as {
      microfrontendData?: () => unknown | Promise<unknown>;
      webData?: () => unknown | Promise<unknown>;
    };
    if (typeof candidate.microfrontendData === "function") return candidate.microfrontendData();
    if (typeof candidate.webData === "function") return candidate.webData();
    return {};
  }

  private pairedInput(manifest: DynamicManifestInterface, definition: DynamicComponentConfig): LoadedComponent {

    const inputs = this.components.filter((component) =>
      component.descriptor.kind === "input" &&
      component.definition.package === definition.package &&
      sameImplementation(manifest, component.manifestInterface) &&
      component.instance,
    );

    if (!inputs.length) {
      throw new Error("A paired " + manifest.kind + " requires an active input of the same transport");
    }
    if (inputs.length > 1 || definition.config?.inputInstance !== undefined) {
      const match = inputs.find((component) => component.definition.instanceId === definition.config?.inputInstance);
      if (!match) throw new Error("Specify inputInstance when more than one transport is available");

      return match;
    }

    return inputs[0]!;
  }

  private provider<T>(kind: InterfaceKind): T | undefined {
    return this.components.find((component) => component.descriptor.kind === kind && component.instance)?.instance as T | undefined;
  }

  private gate(): ApprovalGate | null | undefined {
    const gates = this.components.filter((component) => component.descriptor.kind === "approvals");
    if (!gates.length) return undefined;
    if (gates.length !== 1) return null;

    const gate = gates[0]?.instance as ApprovalGate | undefined;

    return typeof gate?.authorize === "function" ? gate : null;
  }

  private events(): EventBus | undefined {
    return this.provider<EventBusProvider>("events")?.scope("host");
  }

  private environments(): Environment[] {
    return this.components.flatMap(({ descriptor, instance }) =>
      descriptor.kind === "env" && isEnvironment(instance) ? [instance] : [],
    );
  }

  private environmentInstance(): Environment | undefined {
    const composite = this.components.find(({ descriptor, manifestInterface, instance }) =>
      descriptor.kind === "env" && manifestInterface.required?.includes("env") && isEnvironment(instance),
    );

    return composite?.instance as Environment | undefined ?? this.environments()[0];
  }

  private ownerId(): string | undefined {
    const source = this.environmentInstance();
    const id = source ? source.get("AGENT_OS_USER_ID") : process.env.AGENT_OS_USER_ID;

    return id?.trim() || undefined;
  }

  private optionsFor(
    manifest: DynamicManifestInterface,
    definition: DynamicComponentConfig,
    signal: AbortSignal,
  ): Record<string, unknown> {
    const instanceId = definition.instanceId!;
    const select = (kind: ModelKind) => {
      const id = definition.config?.[kind + "Instance"];
      if (!id) return this.systemComponent(kind)?.instance;

      const model = this.get(String(id));
      if (model.descriptor.kind !== kind || !model.instance) throw new Error("Model unavailable: " + id);

      return model.instance;
    };
    const economy = definition.config?.economyModelInstance;
    const economyModel = economy ? this.components.find(({ descriptor }) =>
      descriptor.kind === "system2" && descriptor.instanceId === economy,
    )?.instance : undefined;

    return componentOptions(manifest, definition, {
      projectRoot: this.projectRoot,
      ownerId: this.ownerId(),
      env: this.environmentInstance(),
      providers: this.environments(),
      database: this.provider<DatabaseProvider>("database"),
      memory: this.provider<Memory>("memory"),
      events: this.provider<EventBusProvider>("events"),
      main: this.main.forComponent(instanceId, signal),
      discovery: this.access?.forComponent({
        kind: manifest.kind,
        instanceId,
        channel: () => this.get(instanceId).descriptor.channel,
        signal,
      }),
      system1: select("system1") as System1 | undefined,
      system2: select("system2") as System2 | undefined,
      economyModel: economyModel as System2 | undefined,
    }, signal);
  }

  /** A component's own pick first, then the host's active model, then the routing one, then the first. */
  private systemComponent(kind: ModelKind, instanceId?: unknown): LoadedComponent | undefined {
    const models = this.components.filter(({ descriptor, instance }) => descriptor.kind === kind && instance);
    return models.find(({ definition }) => definition.instanceId === instanceId)
      ?? models.find(({ definition }) => definition.instanceId === this.config.active?.[kind])
      ?? models.find(({ definition }) => definition.config?.role === "routing")
      ?? models[0];
  }

  /** Which instance the runtime uses for a kind that several components can fill. */
  private activeInstanceId(kind: InterfaceKind): string | undefined {
    if (MODEL_KINDS.includes(kind as ModelKind)) return this.systemComponent(kind as ModelKind)?.descriptor.instanceId;
    if (!SINGLETON_KINDS.includes(kind)) return undefined;
    return this.components.find(({ descriptor, instance }) => descriptor.kind === kind && instance)?.descriptor.instanceId;
  }

  async setActiveModel(kind: ModelKind, instanceId: string): Promise<RuntimeSnapshot> {
    if (!MODEL_KINDS.includes(kind)) throw new Error(`Only ${MODEL_KINDS.join(" and ")} have an active model`);
    if (this.get(instanceId).descriptor.kind !== kind) throw new Error(`${instanceId} is not a ${kind} component`);
    return this.reconfigure((next) => {
      const model = this.get(instanceId);
      if (!model.instance) throw new Error("Model unavailable: " + instanceId);

      next.active = { ...next.active, [kind]: instanceId };
    }, instanceId);
  }

  private async registerActionCapabilities(includeHost = false): Promise<void> {
    const access = this.access;
    if (!access) return;

    if (includeHost) {
      const { signal } = this.generation;
      const discovery = access.forComponent({ kind: "agent", instanceId: "host", signal });

      await access.register(new CapabilityDocsCapability(() => this.capabilityDocsEntries()), signal, "host");
      await access.register(new PlanCapability((step) => this.showStep(step)), signal, "host");
      await access.register(new ConversationsCapability(() => this.provider<Memory>("memory")), signal, "host");
      await access.register(new SubagentsCapability({
        agentLoop: () => this.provider<AgentLoop>("agent"),
        discovery: () => discovery,
        step: (step) => this.showStep(step),
        event: (event, parentId) => {
          this.webChat?.onEvent(event, parentId);
          this.activity.event(event, parentId);
        },
        stopSignal: (id) => this.activity.stopSignal(id),
      }), signal, "host");
    }

    for (const component of this.components) {
      const { descriptor, instance, lifetime, role } = component;
      if (!role.capability || !descriptor.enabled || !isCapability(instance)) continue;

      try {
        await access.register(instance, lifetime.signal, role.capability);
      } catch (error) {
        descriptor.runtimeError = error instanceof Error ? error.message : "Capability unavailable";
      }
    }
  }

  /** The chat that asked shows its own steps; the home shows those of every channel. */
  private showStep(step: ChatStep): void {
    this.webChat?.step(step);
    this.activity.step(step);
  }

  /** Runs one chat turn and names the components whose capabilities the agent used, so the UI can show them. */
  async chat(text: string, sessionId: string, onDelta?: OnDelta, onStep?: OnStep, input?: Parameters<WebChat["ask"]>[4]): Promise<ChatReply> {
    return this.inWebChat((webChat) => webChat.ask(text, sessionId, onDelta, onStep, input));
  }

  /** Runs what the owner has just approved, and the agent goes on in the conversation that was waiting for it. */
  private async continueApproved(approvalId: string): Promise<void> {
    const agent = this.agentRuntime;
    const access = this.access;
    if (!agent || !access) return;

    const held = await this.held.take(approvalId);
    if (!held || held.message.userId !== this.ownerId()) return;

    const tools = access.forComponent({ kind: "agent", instanceId: "host", signal: this.generation.signal });
    const resume = () => agent.resume(held, tools);

    // Detached: whoever answered the request must not wait for the work it starts.
    if (held.message.channel !== this.webChat?.channel) {
      void resume().catch((error: unknown) => console.error("[dynamic] Approved work failed:", error));

      return;
    }

    const work = (onDelta?: OnDelta, onStep?: OnStep) =>
      this.inWebChat((webChat) => webChat.follow(resume, onDelta, onStep));

    if (this.onContinued) return this.onContinued(held.message.sessionId, approvalMarkdown(held), work);

    void work().catch((error: unknown) => console.error("[dynamic] Approved work failed:", error));
  }

  private async inWebChat(run: (webChat: WebChat) => ReturnType<WebChat["ask"]>): Promise<ChatReply> {
    if (!this.webChat) throw new Error("Message runtime is not running: it needs memory, orchestrator and agent components");
    this.webChat.setComponents(this.openUIComponents());
    const { text: reply, capabilityIds } = await run(this.webChat);
    const components = this.components
      .filter(({ descriptor, instance, role }) => role.capability && descriptor.web && isCapability(instance) && capabilityIds.includes((instance as { manifest: { id: string } }).manifest.id))
      .map(({ descriptor }) => descriptor.instanceId);
    return { text: reply, components: [...new Set(components)] };
  }

  /** Each capability declares its chat components in `uiComponents()`; its web module exports the matching renderers. */
  private openUIComponents(): OpenUIComponentSpec[] {
    const specs = this.components.flatMap(({ descriptor }) => descriptor.chatComponents ?? []);
    // Two instances of one package publish the same components; the model needs each name once.
    return specs.filter((spec, index) => specs.findIndex((other) => other.name === spec.name) === index);
  }

  private capabilityDocsEntries(): CapabilityDocsEntry[] {
    const environment = this.environmentInstance();
    return this.components.flatMap(({ definition, descriptor, manifestInterface, instance, role }) => {
      if (!role.capability || descriptor.enabled === false || !isCapability(instance)) return [];
      const effective: Record<string, unknown> = {};
      for (const field of manifestInterface.config ?? []) {
        if (typeof field.key !== "string") continue;

        const env = typeof field.env === "string"
          ? (environment ? environment.get(field.env) : process.env[field.env])
          : undefined;
        const value = definition.config?.[field.key];
        effective[field.key] = value === undefined || value === "" ? env ?? field.default : value;
      }

      const { configFields, config } = publicConfig(manifestInterface, effective);
      const secret = new Set(configFields?.filter((field) => field.type === "secret").map((field) => field.key));

      return [{
        capability: instance as CapabilityDocsEntry["capability"],
        packageName: descriptor.packageName,
        configFields: configFields ?? [],
        configValue(key: string) {
          if (!secret.has(key)) return config[key];

          const value = effective[key];
          return value == null || value === "" ? undefined : "set";
        },
      }];
    });
  }

  private startAgentRuntime(): void {
    const inputs = [...new Set(this.components.filter(({ descriptor }) => descriptor.kind === "input").map(({ instance }) => instance).filter(isInputInterface))];
    const outputs = [...new Set(this.components.filter(({ descriptor }) => descriptor.kind === "output").map(({ instance }) => instance).filter(isOutputInterface))];
    const memory = this.components.find(({ descriptor, instance }) => descriptor.kind === "memory" && isMemory(instance))?.instance as Memory | undefined;
    const orchestrator = this.components.find(({ descriptor, instance }) => descriptor.kind === "orchestrator" && isOrchestrator(instance))?.instance as Orchestrator | undefined;
    const agentLoop = this.components.find(({ descriptor, instance }) => descriptor.kind === "agent" && isAgentLoop(instance))?.instance as AgentLoop | undefined;
    for (const warning of ignoredSingletons(this.components.filter(({ instance }) => instance).map(({ descriptor }) => descriptor))) console.warn(`[dynamic] ${warning}`);
    if (!memory || !orchestrator || !agentLoop) return;
    const webChat = new WebChat(this.ownerId());
    inputs.push(webChat);
    outputs.push(webChat);
    this.webChat = webChat;
    this.agentRuntime = new AgentRuntime({
      inputs,
      outputs: outputs.filter((output) => !output.companion),
      ownerId: this.ownerId(),
      events: this.events(),
      contextProviders: this.components.flatMap(({ descriptor, instance }) =>
        descriptor.kind === "context" && isContextProvider(instance) ? [instance] : [],
      ),
      memory,
      orchestrator,
      agentLoop,
      stream: this.environmentInstance()?.get("AI_STREAM") !== "false",
      onTurn: (turn) => this.activity.start(turn),
      onRun: (run, turn) => {
        this.telemetry.record(run);
        this.activity.end(turn);
        webChat.onRun(run);
      },
      onEvent: (event) => {
        webChat.onEvent(event);
        this.activity.event(event);
      },
    });
    this.agentRuntime.start();
    this.followApprovals();
    console.log(`[dynamic] message runtime started (${inputs.map(({ channel }) => channel).join(", ")})`);
  }

  private followApprovals(): void {
    const events = this.events();
    const isOwner = ({ userId }: DomainEvent) => userId === this.ownerId();
    if (!events) return;

    const granted = events.subscribe("approval.granted", async (event) => {
      if (isOwner(event)) await this.continueApproved(String(event.data.approvalId));
    });
    const denied = events.subscribe("approval.denied", async (event) => {
      if (isOwner(event)) await this.held.take(String(event.data.approvalId));
    });

    this.unfollowApprovals = () => {
      granted();
      denied();
    };
  }
}

/** The message runtime uses one memory, orchestrator and agent loop; extra ones would otherwise be ignored silently. */
export function ignoredSingletons(components: readonly Pick<RuntimeComponentDto, "kind" | "instanceId">[]): string[] {
  return SINGLETON_KINDS.flatMap((kind) => {
    const [used, ...ignored] = components.filter((component) => component.kind === kind);
    return used && ignored.length
      ? [`Only one ${kind} is used: ${used.instanceId} is active, ${ignored.map(({ instanceId }) => instanceId).join(", ")} ignored`]
      : [];
  });
}

function assignUniqueInstanceIds(components: DynamicComponentConfig[]): void {
  const used = new Set<string>();
  for (const component of components) {
    const base = component.instanceId ?? `${component.interface}:1`;
    let instanceId = base;
    let suffix = 2;
    while (used.has(instanceId)) instanceId = `${base}:${suffix++}`;
    component.instanceId = instanceId;
    used.add(instanceId);
  }
}

function kindPriority(kind: DynamicManifestInterface["kind"]): number {
  return {
    env: 0,
    database: 1,
    events: 2,
    memory: 3,
    system1: 4,
    system2: 4,
    approvals: 5,
    discovery: 6,
    context: 7,
    input: 8,
    output: 9,
    action: 10,
    agent: 11,
    orchestrator: 12,
  }[kind];
}

function validateNamespaces(components: readonly DynamicComponentConfig[]): void {
  const namespaces = new Set(["plaios_chat", "host"]);
  const collections = new Set<string>();

  for (const definition of components) {
    const id = definition.instanceId;
    if (!id) throw new Error("Every component needs an instance id");

    // SQLite folds case and punctuation. Its double underscore separates a namespace from a table.
    const normalized = id.trim().replace(/[^A-Za-z0-9_]+/g, "_").toLowerCase();
    if (namespaces.has(normalized) || normalized.includes("__") || !/^[a-z_]/.test(normalized)) {
      throw new Error("Unsafe or duplicate component namespace: " + id);
    }

    namespaces.add(normalized);

    if (definition.assetNamespace !== undefined) {
      const key = validateAssetNamespace(definition.assetNamespace);
      if (collections.has(key)) throw new Error("Duplicate asset namespace: " + key);

      collections.add(key);
    }
  }
}

function isContextProvider(value: unknown): value is ContextProvider {
  return typeof (value as ContextProvider | undefined)?.contextFor === "function";
}

function isEnvironment(value: unknown): value is Environment {
  return Boolean(value && typeof value === "object" && typeof (value as { get?: unknown }).get === "function");
}

function isCapabilityDiscovery(value: unknown): value is CapabilityDiscovery {
  return Boolean(value && typeof value === "object" && typeof (value as { register?: unknown }).register === "function" && typeof (value as { discover?: unknown }).discover === "function");
}

function isCapability(value: unknown): value is Capability {
  return Boolean(value && typeof value === "object" && (value as { manifest?: unknown }).manifest && typeof (value as { execute?: unknown }).execute === "function");
}

function isInputInterface(value: unknown): value is InputInterface {
  return Boolean(value && typeof value === "object" && typeof (value as { start?: unknown }).start === "function" && typeof (value as { stop?: unknown }).stop === "function");
}

function isOutputInterface(value: unknown): value is OutputInterface {
  return Boolean(value && typeof value === "object" && typeof (value as { channel?: unknown }).channel === "string" && typeof (value as { write?: unknown }).write === "function");
}

function isMemory(value: unknown): value is Memory {
  return Boolean(value && typeof value === "object" && typeof (value as { remember?: unknown }).remember === "function" && typeof (value as { recall?: unknown }).recall === "function");
}

function isOrchestrator(value: unknown): value is Orchestrator {
  return Boolean(value && typeof value === "object" && typeof (value as { orchestrate?: unknown }).orchestrate === "function");
}

function isAgentLoop(value: unknown): value is AgentLoop {
  return Boolean(value && typeof value === "object" && typeof (value as { run?: unknown }).run === "function");
}

async function readPackageJson(packageRoot: string): Promise<InstalledPackageJson> {
  return JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8")) as InstalledPackageJson;
}

function resolveWebSurface(packageRoot: string, packageJson: InstalledPackageJson, manifestInterface: DynamicManifestInterface): { web?: RuntimeWebSurface; webError?: string } {
  const surface = manifestInterface.web;
  if (!surface) return { webError: "Missing microfrontend: the interface declares no web entry" };
  let moduleUrl: string;
  try {
    moduleUrl = viteFileUrl(resolvePackageEntry(packageRoot, packageJson, surface.entry));
  } catch (error) {
    if (error instanceof PluginBoundaryError) throw error;
    const hint = surface.conventional ? ` (no \`web:\` in agent-os.package.yaml, so ${surface.entry} was expected)` : "";
    return { webError: `Missing microfrontend: ${error instanceof Error ? error.message : String(error)}${hint}` };
  }
  return {
    web: {
      moduleUrl,
      exportName: surface.export,
      styleUrl: optionalStyleUrl(packageRoot, packageJson, surface),
      canvas: surface.canvas,
    },
  };
}

/** Styles are optional: the conventional `./web/styles.css` may simply not exist. */
function optionalStyleUrl(packageRoot: string, packageJson: InstalledPackageJson, surface: ManifestWebSurface): string | undefined {
  if (!surface.styles) return undefined;
  try {
    return viteFileUrl(resolvePackageEntry(packageRoot, packageJson, surface.styles));
  } catch (error) {
    if (error instanceof PluginBoundaryError) throw error;
    if (!surface.conventional) console.warn(`[dynamic] ${surface.styles} not found: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

function resolvePackageEntry(
  packageRoot: string,
  packageJson: InstalledPackageJson,
  entry: string,
): string {
  const key = entry === "." ? "." : `./${entry.replace(/^\.\//, "")}`;
  const target = exportTarget(packageJson.exports, key) ??
    (key === "." ? packageJson.main : undefined);
  if (!target || !target.startsWith("./")) {
    throw new Error(`Package export ${key} is not defined in ${join(packageRoot, "package.json")}`);
  }
  return resolvePluginEntry(packageRoot, target);
}

export function versionedModuleUrl(entry: string, version: string): string {
  const url = pathToFileURL(entry);
  url.searchParams.set("agent-os-package-version", version);
  return url.href;
}

function exportTarget(exportsValue: unknown, key: string): string | undefined {
  if (typeof exportsValue === "string") return key === "." ? exportsValue : undefined;
  if (!exportsValue || typeof exportsValue !== "object" || Array.isArray(exportsValue)) return undefined;
  const record = exportsValue as Record<string, unknown>;
  if (!Object.keys(record).some((entry) => entry.startsWith("."))) {
    return key === "." ? conditionalTarget(record) : undefined;
  }
  if (record[key] !== undefined) return conditionalTarget(record[key]);
  for (const [pattern, value] of Object.entries(record)) {
    const wildcard = pattern.indexOf("*");
    if (wildcard < 0) continue;
    const prefix = pattern.slice(0, wildcard);
    const suffix = pattern.slice(wildcard + 1);
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue;
    const replacement = key.slice(prefix.length, key.length - suffix.length);
    return conditionalTarget(value, replacement);
  }
  return undefined;
}

function conditionalTarget(value: unknown, wildcard?: string): string | undefined {
  if (typeof value === "string") return wildcard === undefined ? value : value.replaceAll("*", wildcard);
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  for (const condition of ["import", "browser", "default"]) {
    const target = conditionalTarget(record[condition], wildcard);
    if (target) return target;
  }
  return undefined;
}

function instantiate(
  module: RuntimeModule,
  manifestInterface: DynamicManifestInterface,
  options: Record<string, unknown>,
): unknown {
  const exportName = manifestInterface.className ??
    (manifestInterface.export !== "." ? manifestInterface.export : undefined);
  if (!exportName) return undefined;
  const candidate = module[exportName];
  if (typeof candidate !== "function") {
    throw new Error(`Runtime module does not export ${exportName}`);
  }
  return new (candidate as Constructor)(options);
}

function hasMicrofrontendData(instance: unknown): boolean {
  if (!instance || typeof instance !== "object") return false;
  const value = instance as { microfrontendData?: unknown; webData?: unknown };
  return typeof value.microfrontendData === "function" || typeof value.webData === "function";
}

function serializeBridge(
  value: unknown,
  path: string,
  actions: Map<string, RegisteredAction>,
  seen: WeakSet<object>,
): unknown {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { type: "bytes", byteLength: value.byteLength };
  if (typeof value === "function") {
    actions.set(path, { invoke: value as (...args: unknown[]) => unknown });
    return { __agentOsAction: path } satisfies BridgeActionMarker;
  }
  if (typeof value !== "object") return String(value);
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item, index) => serializeBridge(item, `${path}.${index}`, actions, seen));

  const output: Record<string, unknown> = {};
  const plain = Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null;
  if (!plain) return undefined;
  for (const [key, item] of Object.entries(value)) {
    output[key] = serializeBridge(item, joinPath(path, key), actions, seen);
  }
  seen.delete(value);
  return output;
}

function serializeTransport(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Uint8Array) return { type: "bytes", byteLength: value.byteLength };
  if (Array.isArray(value)) return value.map(serializeTransport);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeTransport(item)]));
  }
  return value;
}

function joinPath(parent: string, child: string): string {
  return parent ? `${parent}.${child}` : child;
}

function viteFileUrl(path: string): string {
  return `/@fs/${path}`;
}

async function closeInstance(instance: unknown, stopped = false): Promise<void> {
  if (!instance || typeof instance !== "object") return;

  const adapter = instance as { close?: () => unknown; stop?: () => unknown };
  if (typeof adapter.close === "function" && (!stopped || adapter.close !== adapter.stop)) {
    await adapter.close();
  } else if (!stopped && typeof adapter.stop === "function") {
    await adapter.stop();
  }
}
