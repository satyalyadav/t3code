import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageLimits,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { describe, expect, it } from "vite-plus/test";

import {
  disambiguateProviderLabels,
  listThreadDetailsUsageProviderChoices,
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadDetailsUsageEntries,
} from "./ThreadDetailsUsage.logic";

const now = Date.parse("2026-10-30T12:00:00.000Z");
const checkedAt = "2026-10-30T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");
const codex = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("claudeAgent");

function limitsAt(usedPercent: number): ServerProviderUsageLimits {
  return {
    checkedAt,
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        windowDurationMins: 300,
        resetsAt: "2026-10-30T13:17:00.000Z",
      },
    ],
  };
}

const unsupported: ServerProviderUsageLimits = {
  checkedAt,
  windows: [],
  unavailable: { reason: "unsupported" },
};

function claudeInstance(usageLimits: ServerProviderUsageLimits): ServerProvider {
  return {
    instanceId,
    driver: claude,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: {
      status: "authenticated",
      type: "customEndpoint",
      label: "Custom API endpoint",
      endpoint: "http://127.0.0.1:8317",
    },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits,
  };
}

interface HubAccountInput {
  readonly id: string;
  readonly driver?: ProviderDriverKind;
  readonly models?: readonly string[];
  readonly limits: ServerProviderUsageLimits;
}

function hub(
  label: string,
  accounts: readonly HubAccountInput[],
  origin = "http://127.0.0.1:8317",
): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make(label),
    kind: "cliproxy",
    label,
    origin,
    checkedAt,
    accounts: accounts.map((account) => ({
      id: account.id,
      driver: account.driver ?? claude,
      ...(account.models ? { models: account.models } : {}),
      usageLimits: account.limits,
    })),
  };
}

function shown(
  own: ServerProviderUsageLimits,
  sources: readonly UsageLimitSourceSnapshot[],
  model: string | null,
) {
  const resolved = resolveThreadDetailsLimits(
    instanceId,
    model,
    [claudeInstance(own)],
    sources,
    now,
  );
  if (resolved?.kind !== "pool") return resolved;
  return {
    kind: resolved.kind,
    rows: resolved.windows.map((window) => ({
      label: window.label,
      left: window.remainingPercent,
      accounts: window.members.length,
      from: poolSources(window),
    })),
  };
}

describe("resolveThreadDetailsLimits", () => {
  it("pools only the accounts the hub routes the model to, even of another driver", () => {
    const sources = [
      hub("Hub", [
        { id: "a.json", models: ["claude-opus-5-5"], limits: limitsAt(10) },
        { id: "c.json", driver: codex, models: ["gpt-5.6-sol"], limits: limitsAt(30) },
      ]),
    ];
    expect(shown(unsupported, sources, "gpt-5.6-sol[1m]")).toEqual({
      kind: "pool",
      rows: [{ label: "Session", left: 70, accounts: 1, from: { hubs: ["Hub"], signedIn: false } }],
    });
  });
});

describe("resolveThreadDetailsUsageEntries", () => {
  const codexInstanceId = ProviderInstanceId.make("codex");
  const piInstanceId = ProviderInstanceId.make("pi");
  const providerWith = (
    id: ProviderInstanceId,
    driver: ProviderDriverKind,
    usageLimits: ServerProviderUsageLimits | undefined,
    enabled = true,
  ): ServerProvider => ({
    ...claudeInstance(usageLimits ?? unsupported),
    instanceId: id,
    driver,
    enabled,
    auth: { status: "authenticated", type: "oauth", label: "Signed in" },
    ...(usageLimits === undefined ? { usageLimits: undefined } : { usageLimits }),
  });

  it("shows only enabled providers with readable limits in all mode", () => {
    const providers = [
      providerWith(instanceId, claude, limitsAt(20)),
      providerWith(codexInstanceId, codex, limitsAt(45)),
      providerWith(piInstanceId, ProviderDriverKind.make("pi"), unsupported),
    ];
    const entries = resolveThreadDetailsUsageEntries({
      selection: "all",
      activeProviderInstanceId: instanceId,
      activeModel: null,
      providers,
      sources: [],
      now,
    });
    expect(entries.map((entry) => entry.instanceId)).toEqual([instanceId, codexInstanceId]);
    expect(
      listThreadDetailsUsageProviderChoices(providers, [], now).map((choice) => choice.instanceId),
    ).toEqual([instanceId, codexInstanceId]);
  });

  it("respects custom provider choices and falls back to the active provider when none match", () => {
    const providers = [
      providerWith(instanceId, claude, limitsAt(20)),
      providerWith(codexInstanceId, codex, limitsAt(45)),
    ];
    expect(
      resolveThreadDetailsUsageEntries({
        selection: ["codex"],
        activeProviderInstanceId: instanceId,
        activeModel: null,
        providers,
        sources: [],
        now,
      }).map((entry) => entry.instanceId),
    ).toEqual([codexInstanceId]);
    expect(
      resolveThreadDetailsUsageEntries({
        selection: ["remote-only-codex"],
        activeProviderInstanceId: instanceId,
        activeModel: null,
        providers,
        sources: [],
        now,
      }).map((entry) => entry.instanceId),
    ).toEqual([instanceId]);
    expect(
      listThreadDetailsUsageProviderChoices(providers, [], now, ["remote-only-codex"]).map(
        (choice) => choice.instanceId,
      ),
    ).toEqual([instanceId, codexInstanceId, "remote-only-codex"]);
    expect(
      disambiguateProviderLabels([
        { instanceId: "codex", label: "Codex" },
        { instanceId: "codex-work", label: "Codex" },
        { instanceId: "antigravity", label: "Antigravity" },
      ]).map((item) => item.label),
    ).toEqual(["Codex · codex", "Codex · codex-work", "Antigravity"]);
  });
});
