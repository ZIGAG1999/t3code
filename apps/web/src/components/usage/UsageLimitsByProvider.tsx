/* oxlint-disable t3code/no-untranslated-copy -- this fork's own view is English only */
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  censorEmails,
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
  limitAccountName,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  formatDuration,
  formatResetsIn,
} from "@t3tools/shared/usageLimitsCopy";
import { useMessages } from "gt-react";
import type { CSSProperties, ReactNode } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { OpenAI } from "../Icons";
import { providerClients } from "../settings/providerDriverMeta";
import { ResetCredits, WindowBar, barColor } from "./UsageLimits";
import { ExternalUsageMessage, LimitNotices, ManageUsageButton } from "./UsageLimitsPooled";
import { collectLimitSections, type LimitSection, nextRefill } from "./usageLimitSections";

/**
 * Every row on the page shares one template, so the columns line up down
 * each section and across providers.
 */
function Row({ columns, children }: { readonly columns: number; readonly children: ReactNode }) {
  return (
    <div
      style={{ "--limit-columns": Math.max(columns, 1) } as CSSProperties}
      className="grid gap-x-8 gap-y-3 border-t border-border/60 py-4 md:grid-cols-[minmax(0,13rem)_repeat(var(--limit-columns),minmax(0,1fr))]"
    >
      {children}
    </div>
  );
}

function CellHeading({ label, value }: { readonly label: string; readonly value: ReactNode }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2 text-xs">
      <span className="truncate text-muted-foreground">{label}</span>
      <span className="ms-auto shrink-0 font-medium text-foreground tabular-nums">{value}</span>
    </span>
  );
}

/** One window of one account: what is left, the bar, and when it resets. */
function WindowCell({
  window,
  color,
  now,
}: {
  readonly window: ServerProviderUsageWindow;
  readonly color: string;
  readonly now: number;
}) {
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const resetsIn = formatResetsIn(window, now, m, "in");
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <CellHeading
        label={window.label}
        value={`${usageLimitDisplayPercent(remainingPercent(window), showUsed)}%`}
      />
      <WindowBar color={color} window={window} now={now} />
      <span className="truncate text-xs text-muted-foreground tabular-nums">
        {window.resetsAt && resetsIn ? (
          <>
            <span className="text-foreground">{resetsIn.replace(/^resets /, "")}</span>
            {` · ${formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m)}`}
          </>
        ) : (
          "No reset pending"
        )}
      </span>
    </div>
  );
}

/**
 * One window summed over the accounts that report it: five untouched accounts
 * are 500%. The next reset that hands anything back is counted in the same
 * points.
 */
function TotalCell({ column, now }: { readonly column: LimitPoolWindow; readonly now: number }) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const next = nextRefill(column, now);
  const capacity = column.members.length * 100;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate text-xs text-muted-foreground">{column.label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className="text-2xl font-semibold text-foreground tabular-nums">
          {showUsed ? capacity - column.totalRemainingPercent : column.totalRemainingPercent}%
        </span>
        <span className="text-xs text-muted-foreground">{showUsed ? "used" : "remaining"}</span>
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {next ? (
          <>
            <span className="font-medium text-foreground">
              ↻ +{Math.round(next.member.refillPercent)}%
            </span>{" "}
            {`in ${formatDuration(next.at - now, m)}`}
          </>
        ) : (
          `of ${capacity}%`
        )}
      </span>
    </div>
  );
}

/** Who the account is (email censored), its plan, and its banked reset credits. */
function AccountCell({ account, now }: { readonly account: LimitAccount; readonly now: number }) {
  const driverLabel = providerClients.get(account.driver)?.label ?? String(account.driver);
  const name = limitAccountName(account) ?? driverLabel;
  // Hub accounts without an email carry their raw file name as a display name,
  // and a default instance's name only repeats the section heading.
  const instanceName =
    !account.sourceAccountId &&
    account.email &&
    account.displayName?.toLowerCase() !== driverLabel.toLowerCase()
      ? account.displayName
      : null;
  const detail = [account.plan, instanceName].filter(Boolean).join(" · ");
  const credits = account.limits.resetCredits;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="truncate font-mono text-sm font-medium text-foreground">{name}</span>
      {detail ? <span className="truncate text-xs text-muted-foreground">{detail}</span> : null}
      {account.redeem && credits ? (
        <ResetCredits
          environmentId={account.redeem.environmentId}
          input={account.redeem.input}
          credits={credits}
          now={now}
        />
      ) : null}
    </div>
  );
}

function AccountRows({
  pool,
  columns,
  gridColumns,
  now,
}: {
  readonly pool: LimitPool;
  readonly columns: readonly LimitPoolWindow[];
  readonly gridColumns: number;
  readonly now: number;
}) {
  const color = barColor(pool.driver);
  return (
    <div className="flex flex-col">
      {pool.accounts.length > 1 && columns.length > 0 ? (
        <Row columns={gridColumns}>
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-medium text-foreground">All accounts</span>
            <span className="text-xs text-muted-foreground">
              {pool.accounts.length} accounts pooled
            </span>
          </div>
          {columns.map((column) => (
            <TotalCell key={`${column.kind}:${column.id}`} column={column} now={now} />
          ))}
        </Row>
      ) : null}
      {pool.accounts.map((account, index) => (
        <Row key={account.key} columns={gridColumns}>
          <AccountCell account={account} now={now} />
          {account.limits.windows.length === 0 ? (
            <p className="text-xs text-muted-foreground md:col-[2/-1]">No usage reported yet.</p>
          ) : (
            columns.map((column) => {
              const window = column.columns[index]?.window;
              return window ? (
                <WindowCell
                  key={`${column.kind}:${column.id}`}
                  window={{ ...window, label: column.label }}
                  color={color}
                  now={now}
                />
              ) : (
                <span key={`${column.kind}:${column.id}`} className="text-xs text-muted-foreground">
                  {column.label}:{" "}
                  {column.kind === "monthly" && account.limits.zeroSpendCap
                    ? "$0 cap"
                    : "not reported"}
                </span>
              );
            })
          )}
        </Row>
      ))}
    </div>
  );
}

function ProviderSection({
  section,
  gridColumns,
  now,
}: {
  readonly section: LimitSection;
  readonly gridColumns: number;
  readonly now: number;
}) {
  const label = providerClients.get(section.driver)?.label ?? String(section.driver);
  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <ProviderInstanceIcon
          driverKind={section.driver}
          displayName={label}
          indicatorBackground="var(--background)"
          className="size-5"
          iconClassName="size-4 text-foreground/80"
        />
        {label}
        {section.pool ? (
          <span className="font-normal text-muted-foreground tabular-nums">
            {section.pool.accounts.length}
          </span>
        ) : null}
      </h2>
      {section.pool ? (
        <AccountRows
          pool={section.pool}
          columns={section.columns}
          gridColumns={gridColumns}
          now={now}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          {section.empty.headline}
          {section.empty.detail ? ` · ${section.empty.detail}` : null}
        </p>
      )}
    </section>
  );
}

/**
 * Subscription limits one provider at a time: the pooled total when there are
 * several accounts, then a row per account with a bar per window.
 */
export function UsageLimitsByProvider({
  presentations,
  now,
  hiddenDrivers,
}: {
  readonly presentations: LimitPresentations;
  readonly now: number;
  readonly hiddenDrivers?: ReadonlySet<ServerProvider["driver"]>;
}) {
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const m = useMessages();
  const sections = collectLimitSections(presentations, now, hiddenDrivers, m);
  const quotaSources = collectHttpQuotaSources(presentations);
  // Accounts can censor to the same text, and notices are keyed by it.
  const notices = [
    ...new Set(collectLimitNotices(presentations, m, { includeUnmetered: true }).map(censorEmails)),
  ];
  const externalLinks = collectExternalUsageLinks(presentations, m);
  // One column count for the whole page, so bars line up across providers.
  const gridColumns = Math.max(
    1,
    ...sections.map((section) => (section.pool ? section.columns.length : 0)),
  );
  return (
    <div className="flex flex-col gap-8">
      {sections.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No provider on the selected environments reports subscription limits.
        </p>
      ) : null}
      {sections.map((section) => (
        <ProviderSection
          key={section.driver}
          section={section}
          gridColumns={gridColumns}
          now={now}
        />
      ))}
      {quotaSources.map((source) => (
        <section key={source.key} className="space-y-3 rounded-xl border p-4">
          <h2 className="text-sm font-medium">{source.label}</h2>
          {source.quotaAccounts?.map((account) => (
            <div key={account.id} className="space-y-1">
              <h3 className="text-sm font-medium">{censorEmails(account.label)}</h3>
              {account.windows.map((window) => {
                const reset = formatResetsIn(window, now, m);
                return (
                  <div
                    key={window.id}
                    className="flex justify-between gap-3 text-sm text-muted-foreground"
                  >
                    <span>{window.label}</span>
                    <span>
                      {usageLimitDisplayPercent(remainingPercent(window), showUsed)}%{" "}
                      {showUsed ? "used" : "left"}
                      {reset ? ` · ${reset}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </section>
      ))}
      {externalLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-sm font-medium">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {censorEmails(link.accounts.join(", "))}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      <LimitNotices notices={notices} />
    </div>
  );
}
