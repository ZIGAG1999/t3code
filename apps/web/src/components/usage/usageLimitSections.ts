/* oxlint-disable t3code/no-untranslated-copy -- this fork's own view is English only */
import { getProviderSummary } from "@t3tools/client-runtime/provider-status";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { mSource } from "gt-react";

/** Limits always lists these providers, in this order, whether or not they have accounts. */
const SECTION_ORDER = ["claudeAgent", "codex", "opencode", "cursor", "antigravity"].map((driver) =>
  ProviderDriverKind.make(driver),
);

export type LimitSection =
  | {
      readonly driver: ServerProvider["driver"];
      readonly pool: LimitPool;
      /** The pool's windows in column order. */
      readonly columns: readonly LimitPoolWindow[];
    }
  | {
      readonly driver: ServerProvider["driver"];
      readonly pool: null;
      /** Why there are no accounts to show. */
      readonly empty: LimitsEmptyState;
    };

/** `Disabled` and why, or the status summary's checking state while configs load. */
export interface LimitsEmptyState {
  readonly headline: string;
  readonly detail: string | null;
}

/**
 * One section per provider: its accounts pooled when any reported a read,
 * otherwise the reason it has none. Providers outside the fixed order that
 * still report accounts follow at the end. Providers hidden on the Usage page
 * get no section.
 */
export function collectLimitSections(
  presentations: LimitPresentations,
  now: number,
  hidden: ReadonlySet<ServerProvider["driver"]> = new Set(),
  resolve = mSource,
): readonly LimitSection[] {
  const pools = collectLimitPools(
    collectLimitAccounts(presentations, { includeUnmetered: true }),
    now,
  );
  const providers = [...presentations.values()].flatMap(
    (presentation) => presentation.serverConfig?.providers ?? [],
  );
  // Until every environment has sent its config, a missing provider may just not have arrived.
  const loading = [...presentations.values()].some(
    (presentation) => presentation.serverConfig === null,
  );
  const drivers = [...new Set([...SECTION_ORDER, ...pools.map((pool) => pool.driver)])].filter(
    (driver) => !hidden.has(driver),
  );
  return drivers.map((driver): LimitSection => {
    const pool = pools.find((candidate) => candidate.driver === driver);
    return pool
      ? { driver, pool, columns: limitColumns(pool, resolve) }
      : {
          driver,
          pool: null,
          empty: limitsEmptyState(
            providers.filter((provider) => provider.driver === driver),
            loading,
            resolve,
          ),
        };
  });
}

/**
 * The next reset that hands quota back. An account blocked by a spent weekly
 * window only gets back what its session has left, so this reads the pool's
 * refill rather than the session's own usage.
 */
export function nextRefill(column: LimitPoolWindow, now: number) {
  return column.resets.find((reset) => reset.at > now && reset.member.refillPercent > 0) ?? null;
}

/** Claude's model allowance (`seven_day_<model>`) leads its account-wide windows. */
function limitColumns(pool: LimitPool, resolve: typeof mSource): readonly LimitPoolWindow[] {
  if (pool.driver === "cursor") {
    const shown = displayLimitWindows(pool);
    // The pool hides its total behind the split allowances, but some accounts report only the total.
    const onlyTotal = pool.windows.filter(
      (window) =>
        !shown.includes(window) &&
        window.members.some(({ account }) =>
          account.limits.windows.every(({ id }) => !shown.some((column) => column.id === id)),
        ),
    );
    return [...onlyTotal, ...shown].map((window) => ({
      ...window,
      label: cursorUsageWindowDetails(window.id, pool, resolve)?.label ?? window.label,
    }));
  }
  if (pool.driver !== "claudeAgent") return pool.windows;
  const scoped = (window: LimitPoolWindow) => window.id.startsWith("seven_day_");
  return [...pool.windows.filter(scoped), ...pool.windows.filter((window) => !scoped(window))].map(
    (window) => ({ ...window, label: claudeWindowLabel(window) }),
  );
}

/** Named by length here too: a stock server, such as the desktop app's, says "Session" and "Weekly". */
function claudeWindowLabel({ id, label }: LimitPoolWindow): string {
  if (id === "five_hour") return "5-hour limit";
  if (id === "seven_day") return "7-day limit";
  return id.startsWith("seven_day_") ? `7-day ${label.replace(/^7-day /, "")}` : label;
}

/**
 * Why a provider has no account rows. Setup problems use the provider's own
 * status summary; a working provider says what its limits read reported.
 */
export function limitsEmptyState(
  providers: readonly ServerProvider[],
  loading = false,
  resolve = mSource,
): LimitsEmptyState {
  const provider = providers.find((candidate) => candidate.enabled && candidate.installed);
  const shown = provider ?? providers[0];
  const disabled = (detail: string) => ({ headline: "Disabled", detail });
  if (!shown && loading) {
    return { headline: getProviderSummary(undefined, resolve).headline, detail: null };
  }
  if (!shown) return disabled("Not set up on the selected environments.");
  if (!provider || shown.auth.status === "unauthenticated") {
    const summary = getProviderSummary(shown, resolve);
    return disabled(summary.detail ?? summary.headline);
  }
  if (!shown.usageLimits) return disabled("Does not report usage limits.");
  return disabled(limitsNotice(shown.usageLimits, resolve) ?? "No limits reported.");
}
