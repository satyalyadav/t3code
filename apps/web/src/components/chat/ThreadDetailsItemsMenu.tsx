import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { Fragment } from "react";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  getClientSettings,
  updateClientSettings,
  useClientSettings,
} from "../../hooks/useSettings";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { providerClients } from "../settings/providerDriverMeta";
import {
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
} from "../ui/menu";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  disambiguateProviderLabels,
  listThreadDetailsUsageProviderChoices,
} from "./ThreadDetailsUsage.logic";
import {
  isDefaultThreadDetailsOrder,
  isDefaultThreadDetailsUsageProviders,
  isDefaultThreadDetailsVisibility,
  isThreadDetailsUsageProviderSelected,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  RESET_THREAD_DETAILS_ITEMS,
  setThreadDetailsItem,
  THREAD_DETAILS_ITEMS,
  toggleThreadDetailsUsageProvider,
} from "./threadDetailsItems";

const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];

/** Menu body that shows and hides thread details items. The card's context menu and Settings share it. */
export function ThreadDetailsItemsMenuItems({
  environmentId,
  cwd,
}: {
  readonly environmentId?: EnvironmentId;
  readonly cwd?: string | null;
} = {}) {
  const visibility = useClientSettings(resolveThreadDetailsVisibility);
  const order = useClientSettings(resolveThreadDetailsOrder);
  const usageProviders = useClientSettings((settings) => settings.threadDetailsUsageProviders);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const nowMinute = useNowMinute();
  const gt = useGT();
  const m = useMessages();

  const targetEnvironmentId = environmentId ?? primaryEnvironmentId;
  const rawProviders = targetEnvironmentId
    ? (providersByEnvironment.get(targetEnvironmentId) ?? EMPTY_SERVER_PROVIDERS)
    : EMPTY_SERVER_PROVIDERS;
  const providers = cwd !== undefined ? resolveProvidersForCwd(rawProviders, cwd) : rawProviders;
  const sources = targetEnvironmentId
    ? (presentations.get(targetEnvironmentId)?.serverConfig?.usageLimitSources ??
      EMPTY_USAGE_LIMIT_SOURCES)
    : EMPTY_USAGE_LIMIT_SOURCES;
  const now = Date.parse(`${nowMinute}:00Z`);
  const extraProviders = [...providersByEnvironment.entries()].flatMap(([id, list]) =>
    id === targetEnvironmentId ? [] : list,
  );
  const providerChoices = disambiguateProviderLabels(
    listThreadDetailsUsageProviderChoices(
      providers,
      sources,
      now,
      usageProviders,
      extraProviders,
    ).map((choice) => ({
      ...choice,
      label:
        choice.displayName ??
        (choice.driver
          ? (providerClients.get(choice.driver)?.label ?? choice.driver)
          : choice.instanceId),
    })),
  );
  const providerChoiceIds = providerChoices.map((choice) => choice.instanceId);
  const selectedCount = Array.isArray(usageProviders) ? usageProviders.length : 0;
  const usageProvidersSummary =
    usageProviders === "active"
      ? gt({ context: "thread details usage providers mode" })`Current`
      : usageProviders === "all"
        ? gt({ context: "thread details usage providers mode" })`All`
        : gt`${plural(
            { count: selectedCount },
            {
              one: part`${{ count: selectedCount }} provider`,
              other: part`${{ count: selectedCount }} providers`,
            },
          )}`;

  return (
    <>
      <MenuGroup>
        <MenuGroupLabel>
          <T>Show in thread details</T>
        </MenuGroupLabel>
        {THREAD_DETAILS_ITEMS.map((item) => (
          <Fragment key={item.id}>
            <MenuCheckboxItem
              checked={visibility[item.id]}
              onCheckedChange={(checked) =>
                updateClientSettings({
                  threadDetailsItems: setThreadDetailsItem(getClientSettings(), item, checked),
                })
              }
            >
              {m(item.label)}
            </MenuCheckboxItem>
            {item.id === "usage" && visibility.usage ? (
              <MenuSub>
                <MenuSubTrigger inset>
                  <T>Usage limit providers</T>
                  <MenuItemDetail>{usageProvidersSummary}</MenuItemDetail>
                </MenuSubTrigger>
                <MenuSubPopup>
                  <MenuRadioGroup
                    value={
                      usageProviders === "active" || usageProviders === "all" ? usageProviders : ""
                    }
                    onValueChange={(value) => {
                      if (value === "active" || value === "all") {
                        updateClientSettings({ threadDetailsUsageProviders: value });
                      }
                    }}
                  >
                    <MenuRadioItem value="active">
                      <span className="flex items-center justify-between gap-2">
                        <T>Current thread</T>
                        <MenuRadioItemIndicator />
                      </span>
                    </MenuRadioItem>
                    <MenuRadioItem value="all">
                      <span className="flex items-center justify-between gap-2">
                        <T>All providers</T>
                        <MenuRadioItemIndicator />
                      </span>
                    </MenuRadioItem>
                  </MenuRadioGroup>
                  {providerChoices.length > 0 ? (
                    <>
                      <MenuSeparator />
                      <MenuGroup>
                        <MenuGroupLabel>
                          <T>Choose providers</T>
                        </MenuGroupLabel>
                        {providerChoices.map((choice) => (
                          <MenuCheckboxItem
                            key={choice.instanceId}
                            checked={isThreadDetailsUsageProviderSelected(
                              usageProviders,
                              choice.instanceId,
                            )}
                            onCheckedChange={() =>
                              updateClientSettings({
                                threadDetailsUsageProviders: toggleThreadDetailsUsageProvider(
                                  getClientSettings().threadDetailsUsageProviders,
                                  choice.instanceId,
                                  providerChoiceIds,
                                ),
                              })
                            }
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              {choice.driver ? (
                                <ProviderInstanceIcon
                                  driverKind={choice.driver}
                                  displayName={choice.label}
                                  iconClassName="size-4"
                                />
                              ) : null}
                              <span className="truncate">{choice.label}</span>
                            </span>
                          </MenuCheckboxItem>
                        ))}
                      </MenuGroup>
                    </>
                  ) : null}
                </MenuSubPopup>
              </MenuSub>
            ) : null}
          </Fragment>
        ))}
      </MenuGroup>
      <MenuSeparator />
      <MenuItem
        disabled={
          isDefaultThreadDetailsVisibility(visibility) &&
          isDefaultThreadDetailsOrder(order) &&
          isDefaultThreadDetailsUsageProviders(usageProviders)
        }
        onClick={() => updateClientSettings(RESET_THREAD_DETAILS_ITEMS)}
      >
        <T>Reset to default</T>
      </MenuItem>
    </>
  );
}
