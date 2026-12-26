import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ClientSettings } from "@t3tools/contracts/settings";
import {
  collectLimitAccounts,
  collectLimitPools,
  collectProviderUsageLimits,
  displayLimitWindows,
  hubRoutes,
  instanceHubs,
  sortUsageWindows,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

export type ThreadDetailsLimits =
  | { readonly kind: "instance"; readonly limits: ServerProviderUsageLimits }
  | { readonly kind: "pool"; readonly windows: readonly LimitPoolWindow[] };

export interface ThreadDetailsUsageEntry {
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider | undefined;
  readonly resolved: ThreadDetailsLimits | null;
  readonly quotas: ReturnType<typeof resolveThreadHttpQuotas>;
}

export interface ThreadDetailsUsageProviderChoice {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ServerProvider["driver"] | undefined;
  readonly displayName: string | undefined;
}

export function disambiguateProviderLabels<
  T extends { readonly instanceId: string; readonly label: string },
>(items: readonly T[]): readonly T[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.label, (counts.get(item.label) ?? 0) + 1);
  }
  return items.map((item) =>
    (counts.get(item.label) ?? 0) > 1 && item.label !== item.instanceId
      ? { ...item, label: `${item.label} · ${item.instanceId}` }
      : item,
  );
}

// collectLimitAccounts keys its input by environment; the card reads one, so any id serves.
const CARD_ENVIRONMENT = EnvironmentId.make("thread-details");

function hasReadableLimits(resolved: ThreadDetailsLimits | null): boolean {
  if (resolved === null) return false;
  if (resolved.kind === "pool") return resolved.windows.length > 0;
  return limitsNotice(resolved.limits) === null && resolved.limits.windows.length > 0;
}

function resolveUsageEntry(
  instanceId: ProviderInstanceId,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsUsageEntry {
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  const resolved = resolveThreadDetailsLimits(instanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(instanceId, sources);
  return { instanceId, provider, resolved, quotas };
}

export function listThreadDetailsUsageProviderChoices(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  selected: ClientSettings["threadDetailsUsageProviders"] = "active",
  extraProviders: readonly ServerProvider[] = [],
): readonly ThreadDetailsUsageProviderChoice[] {
  const chosenIds = new Set(Array.isArray(selected) ? selected : []);
  const seen = new Set<string>();
  const choices: ThreadDetailsUsageProviderChoice[] = providers.flatMap((provider) => {
    const isChosen = chosenIds.has(provider.instanceId);
    if (!isChosen && !provider.enabled) return [];
    const entry = resolveUsageEntry(provider.instanceId, null, providers, sources, now);
    const hasQuotas = entry.quotas.length > 0;
    if (!isChosen && !provider.installed && !hasQuotas) return [];
    const needsAccess =
      entry.resolved?.kind === "instance" && entry.resolved.limits.needsUsageAccess === true;
    if (!isChosen && !hasReadableLimits(entry.resolved) && !hasQuotas && !needsAccess) return [];
    seen.add(provider.instanceId);
    return [
      {
        instanceId: provider.instanceId,
        driver: provider.driver,
        displayName: provider.displayName?.trim() || undefined,
      },
    ];
  });
  if (!Array.isArray(selected)) return choices;
  for (const id of selected) {
    if (seen.has(id)) continue;
    seen.add(id);
    const fallback = extraProviders.find((provider) => provider.instanceId === id);
    choices.push({
      instanceId: id as ProviderInstanceId,
      driver: fallback?.driver,
      displayName: fallback?.displayName?.trim() || undefined,
    });
  }
  return choices;
}

export function resolveThreadDetailsUsageEntries(input: {
  readonly selection: ClientSettings["threadDetailsUsageProviders"];
  readonly activeProviderInstanceId: ProviderInstanceId | null;
  readonly activeModel: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
}): readonly ThreadDetailsUsageEntry[] {
  const { selection, activeProviderInstanceId, activeModel, providers, sources, now } = input;
  const activeEntry = () => {
    if (activeProviderInstanceId === null) return [];
    const entry = resolveUsageEntry(activeProviderInstanceId, activeModel, providers, sources, now);
    return entry.resolved !== null || entry.quotas.length > 0 ? [entry] : [];
  };

  if (selection === "active") return activeEntry();

  if (selection === "all") {
    const entries = providers.flatMap((provider) => {
      if (!provider.enabled) return [];
      const model = provider.instanceId === activeProviderInstanceId ? activeModel : null;
      const entry = resolveUsageEntry(provider.instanceId, model, providers, sources, now);
      const hasQuotas = entry.quotas.length > 0;
      if (!provider.installed && !hasQuotas) return [];
      return hasReadableLimits(entry.resolved) || hasQuotas ? [entry] : [];
    });
    return entries.length > 0 ? entries : activeEntry();
  }

  const chosenIds = new Set(selection);
  const matchedProviders = providers.filter((provider) => chosenIds.has(provider.instanceId));
  // Fall back to the active provider on another environment whose instance ids differ.
  if (matchedProviders.length === 0) return activeEntry();
  return matchedProviders.flatMap((provider) => {
    const model = provider.instanceId === activeProviderInstanceId ? activeModel : null;
    const entry = resolveUsageEntry(provider.instanceId, model, providers, sources, now);
    return entry.resolved !== null || entry.quotas.length > 0 ? [entry] : [];
  });
}

export function resolveThreadDetailsLimits(
  providerInstanceId: ProviderInstanceId | null,
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  if (!provider) return null;
  const report = collectProviderUsageLimits(provider.instanceId, providers, sources, now, model);
  // Only this instance's data: the report keeps one instance per login, and any other entry may be
  // a different login or workspace, so fall back to the instance's own snapshot.
  const fallbackOwn = provider.usageLimits;
  const fallbackWindows = fallbackOwn
    ? sortUsageWindows(provider.driver, fallbackOwn.windows)
    : undefined;
  const own =
    report?.accounts.find((entry) => entry.instanceId === provider.instanceId)?.limits ??
    (fallbackOwn && fallbackWindows !== fallbackOwn.windows
      ? { ...fallbackOwn, windows: fallbackWindows! }
      : fallbackOwn);
  if (!own) return null;
  const hubs = instanceHubs(provider, sources);
  if (limitsNotice(own) === null || hubs.length === 0) return { kind: "instance", limits: own };
  // An instance sent to a hub reads no limits of its own; its hub pools the accounts it spends.
  return hubPool(provider.driver, model, providers, hubs, now) ?? { kind: "instance", limits: own };
}

function resolveThreadHttpQuotas(
  providerInstanceId: ProviderInstanceId | null,
  sources: UsageLimitSourceSnapshots,
) {
  if (providerInstanceId === null) return [];
  return sources.flatMap((source) =>
    source.kind === "http"
      ? (source.quotaAccounts ?? []).flatMap((account) =>
          account.providerInstanceId === providerInstanceId
            ? account.windows.map((window) => ({
                key: JSON.stringify([source.id, account.id, window.id]),
                accountLabel: account.label,
                window,
              }))
            : [],
        )
      : [],
  );
}

export function nextPoolReset(window: LimitPoolWindow, now: number) {
  const pooled = window.members.length > 1;
  return (
    window.resets.find((reset) => reset.at > now && (!pooled || reset.restoresPercent > 0)) ?? null
  );
}

function hubPool(
  driver: ServerProvider["driver"],
  model: string | null,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
): ThreadDetailsLimits | null {
  const routes = hubRoutes(sources, driver, model);
  const routed = sources.map((source) => ({
    ...source,
    accounts: source.accounts.filter(routes),
  }));
  const readable = routed
    .flatMap((source) => source.accounts)
    .filter((account) => limitsNotice(account.usageLimits) === null);
  if (readable.length === 0) return null;
  // A signed-in login joins the pool only as a fresher reading of an account the hub routes to.
  const signedIn = providers.filter((provider) =>
    readable.some(
      (account) =>
        account.driver === provider.driver &&
        account.workspaceId === provider.auth.workspaceId &&
        account.email !== undefined &&
        account.email.toLowerCase() === provider.auth.email?.toLowerCase(),
    ),
  );
  const presentations = new Map([
    [
      CARD_ENVIRONMENT,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers: signedIn, usageLimitSources: routed },
      },
    ],
  ]);
  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  return pools.length > 0 ? { kind: "pool", windows: pools.flatMap(displayLimitWindows) } : null;
}

export function poolSources(window: Pick<LimitPoolWindow, "members">) {
  const hubs = window.members.flatMap(({ account }) =>
    account.environments.length === 0 && account.sourceLabel ? [account.sourceLabel] : [],
  );
  const signedIn = window.members.some(({ account }) => account.environments.length > 0);
  return { hubs: [...new Set(hubs)], signedIn };
}
