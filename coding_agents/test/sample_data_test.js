// The generated sample data of test/sample_data.js imports without an unmocked request and fills
// every dimension which the sample reports group by in their default Time selection, the last 30 days.
const LAST_30_DAYS = "[Time].[Last 30 days]";

// The members of the set which have a value of the measure in the last 30 days.
function membersWith(set, measure) {
  return olap.results(`
    SELECT Filter(${set}, NOT IsEmpty([Measures].[${measure}])) ON ROWS,
           {[Measures].[${measure}]} ON COLUMNS
    FROM [Coding Agents] WHERE ${LAST_30_DAYS}`).map((row) => row[0]);
}

function total(measure, where) {
  return olap.results(`
    SELECT {[Measures].[${measure}]} ON COLUMNS, {[User].DefaultMember} ON ROWS
    FROM [Coding Agents] WHERE ${where}`)[0][1];
}

describe("sample data", () => {
  beforeAll(() => {
    mock.sampleData();
    importRun.run();
  });

  test("imports the events of the last 30 days without warnings", () => {
    expect(importRun.warnings()).toEqual([]);
    expect(total("API requests", LAST_30_DAYS)).toBeGreaterThan(3000);
    expect(total("Tool calls", LAST_30_DAYS)).toBeGreaterThan(3000);
    expect(total("User prompts", LAST_30_DAYS)).toBeGreaterThan(800);
  });

  test("grows the usage over the months", () => {
    expect(total("Cost USD", "[Time].[Previous month]")).toBeGreaterThan(total("Cost USD", "[Time].[Last 12 months]") / 6);
    expect(total("Cost USD", LAST_30_DAYS)).toBeGreaterThan(total("Cost USD", "[Time].[Last 12 months]") / 4);
  });

  test("has every user, repository and model of the usage reports", () => {
    expect(membersWith("[User].[User].Members", "Cost USD").length).toBe(10);
    expect(membersWith("[Repository].[Repository].Members", "Cost USD").sort()).toEqual([
      "(none)", "fernquill-labs/api-gateway", "fernquill-labs/billing-service", "fernquill-labs/data-pipeline",
      "fernquill-labs/design-system", "fernquill-labs/infra", "fernquill-labs/mobile-app", "fernquill-labs/web-app"
    ]);
    expect(membersWith("[Model].[Model].Members", "Cost USD").length).toBeGreaterThan(6);
  });

  // The Codex requests have no query source.
  test("has the cost of every query source category", () => {
    expect(membersWith("[Query Source].[Category].Members", "Cost USD")).toEqual(
      ["(none)", "Auxiliary", "Main thread", "Subagent"]);
  });

  test("has every coding agent client", () => {
    expect(membersWith("[Coding Agent].[Client].Members", "Sessions").sort()).toEqual([
      "Claude Code CLI", "Claude Code Desktop", "Codex CLI", "Codex Exec", "Codex VS Code"
    ]);
  });

  test("has the tool calls of the built-in and MCP tools", () => {
    expect(membersWith("[Tool].[Tool].Members", "Tool calls").length).toBeGreaterThan(15);
    expect(total("Tool calls rejected", LAST_30_DAYS)).toBeGreaterThan(10);
    expect(total("Tool calls failed", LAST_30_DAYS)).toBeGreaterThan(50);
  });

  test("has the prompts of the working hours", () => {
    expect(membersWith("[Hour].[Hour].Members", "User prompts").length).toBeGreaterThan(10);
  });
});
