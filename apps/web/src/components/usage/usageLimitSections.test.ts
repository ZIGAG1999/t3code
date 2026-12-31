import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { collectLimitSections, limitsEmptyState, nextRefill } from "./usageLimitSections";

const now = Date.parse("2026-09-25T12:00:00.000Z");
const checkedAt = "2026-09-25T11:00:00.000Z";

function provider(overrides: Partial<ServerProvider>): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const presentations = (providers: ServerProvider[]) =>
  new Map([
    [
      EnvironmentId.make("env"),
      { entry: { target: { label: "Laptop" } }, serverConfig: { providers } },
    ],
  ]);

const claudeWindow = (id: string, label: string): ServerProviderUsageWindow => ({
  id,
  kind: id === "five_hour" ? "session" : "weekly",
  label,
  usedPercent: 10,
});

describe("collectLimitSections", () => {
  it("names a stock server's Claude windows by length and leads with the model allowance", () => {
    const claude = provider({
      instanceId: ProviderInstanceId.make("claude"),
      driver: ProviderDriverKind.make("claudeAgent"),
      auth: { status: "authenticated", email: "someone@example.com" },
      usageLimits: {
        checkedAt,
        windows: [
          claudeWindow("five_hour", "Session"),
          claudeWindow("seven_day", "Weekly"),
          claudeWindow("seven_day_fable_5", "Fable 5"),
        ],
      },
    });
    const sections = collectLimitSections(presentations([claude]), now);
    expect(sections.map((section) => [section.driver, section.pool !== null])).toEqual([
      ["claudeAgent", true],
      ["codex", false],
      ["opencode", false],
      ["cursor", false],
      ["antigravity", false],
    ]);
    const [first] = sections;
    expect(first?.pool ? first.columns.map((column) => column.label) : null).toEqual([
      "7-day Fable 5",
      "5-hour limit",
      "7-day limit",
    ]);
  });

  it("keeps a provider outside the fixed order when it reports accounts", () => {
    const other = provider({
      driver: ProviderDriverKind.make("future"),
      usageLimits: { checkedAt, windows: [claudeWindow("five_hour", "Session")] },
    });
    expect(collectLimitSections(presentations([other]), now).at(-1)?.driver).toBe("future");
  });

  it("keeps Cursor's total for an account that reports nothing else", () => {
    const cursor = (id: string, windowIds: string[]) =>
      provider({
        instanceId: ProviderInstanceId.make(id),
        driver: ProviderDriverKind.make("cursor"),
        auth: { status: "authenticated", email: `${id}@example.com` },
        usageLimits: {
          checkedAt,
          windows: windowIds.map((windowId) => ({
            id: windowId,
            kind: "monthly" as const,
            label: windowId,
            usedPercent: 10,
          })),
        },
      });
    const split = cursor("split", ["totalPercentUsed", "autoPercentUsed", "apiPercentUsed"]);
    const columnsOf = (providers: ServerProvider[]) => {
      const section = collectLimitSections(presentations(providers), now).find(
        ({ driver }) => driver === "cursor",
      );
      return section?.pool ? section.columns.map(({ id }) => id) : null;
    };
    expect(columnsOf([split])).toEqual(["autoPercentUsed", "apiPercentUsed"]);
    expect(columnsOf([split, cursor("total", ["totalPercentUsed"])])).toEqual([
      "totalPercentUsed",
      "autoPercentUsed",
      "apiPercentUsed",
    ]);
  });

  it("leaves out providers hidden on the Usage page", () => {
    const hidden = new Set([ProviderDriverKind.make("codex")]);
    expect(
      collectLimitSections(presentations([]), now, hidden).map((section) => section.driver),
    ).toEqual(["claudeAgent", "opencode", "cursor", "antigravity"]);
  });
});

describe("nextRefill", () => {
  it("counts only what a weekly-blocked session gets back", () => {
    // The spent week resets first, and the session still has 60% left to give back.
    const claude = provider({
      driver: ProviderDriverKind.make("claudeAgent"),
      usageLimits: {
        checkedAt,
        windows: [
          {
            ...claudeWindow("five_hour", "5-hour limit"),
            usedPercent: 40,
            resetsAt: "2026-09-25T15:00:00.000Z",
          },
          {
            ...claudeWindow("seven_day", "7-day limit"),
            usedPercent: 100,
            resetsAt: "2026-09-25T14:00:00.000Z",
          },
        ],
      },
    });
    const [section] = collectLimitSections(presentations([claude]), now);
    const session = section?.pool
      ? section.columns.find((column) => column.kind === "session")
      : undefined;
    const next = session ? nextRefill(session, now) : null;
    expect(next?.member.refillPercent).toBe(60);
    expect(next?.at).toBe(Date.parse("2026-09-25T14:00:00.000Z"));
  });
});

describe("limitsEmptyState", () => {
  const detailOf = (providers: ServerProvider[]) => limitsEmptyState(providers).detail;

  it("explains a missing account without calling it an error", () => {
    expect(limitsEmptyState([]).detail).toBe("Not set up on the selected environments.");
    // Before an environment's config arrives, nothing is known yet.
    expect(limitsEmptyState([], true)).toEqual({
      headline: "Checking provider status",
      detail: null,
    });
    expect(
      detailOf([provider({ enabled: false, message: "Grok is disabled in T3 Code settings." })]),
    ).toBe("Grok is disabled in T3 Code settings.");
    // Antigravity has no limits probe at all.
    expect(detailOf([provider({ driver: ProviderDriverKind.make("antigravity") })])).toBe(
      "Does not report usage limits.",
    );
    expect(
      detailOf([
        provider({
          usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
        }),
      ]),
    ).toBe("This account has no subscription limits.");
    // A working instance speaks for the driver over a disabled one.
    expect(
      detailOf([
        provider({ enabled: false }),
        provider({
          usageLimits: { checkedAt, windows: [], unavailable: { reason: "unsupported" } },
        }),
      ]),
    ).toBe("This account has no subscription limits.");
  });
});
