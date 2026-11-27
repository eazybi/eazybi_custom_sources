// The cube: its dimensions and measure groups, and MDX queries over the imported fixture events that
// prove the rows aggregate per user, per tool and per session as intended.
const QUERY_RANGE_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/query_range";

function mockLoki() {
  mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                     log_selector: '{service_name=~"claude-code.*"}'});
  mock.extraOptions({time_dimension_time_zone: "UTC"});
  mock.advancedSettings({query_limit: 9});
  mock.get("/api/org", {json: {id: 1, name: "Main Org."}});
  mock.maxParams({events_imported_to: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
                  events_query: app.importer.queryHash()});
  mock.get(QUERY_RANGE_PATH, {json: {status: "success", data: {resultType: "streams", result: []}}});
  mock.get(QUERY_RANGE_PATH, {params: {query: app.api.eventsQuery()}, responses: [
    {fixture: "claude_query_range_page1"}, {fixture: "claude_query_range_page2"}, {fixture: "claude_query_range_page3"}]});
  mock.get(QUERY_RANGE_PATH, {params: {query: '{service_name=~"claude-code.*"} | session_id="sess-3" | user_email!=""'},
                              fixture: "claude_user_line_carol"});
}

function rounded(results) {
  return results.map((row) => row.map((value) =>
    typeof value === "number" ? Math.round(value * 10000) / 10000 : value));
}

describe("app.defineSchema", () => {
  test("defines one cube named after the application", () => {
    expect(schema.cubes()).toEqual(["Coding Agents"]);
  });

  test("defines the dimensions", () => {
    expect(schema.dimensions()).toEqual([
      "Coding Agent", "Command", "Decision Source", "Effort", "Hour", "MCP Server", "Model", "Plugin",
      "Query Source", "Repository", "Session", "Skill", "Speed", "Subagent", "Time", "Tool", "Tool Status",
      "User", "Week Day"
    ]);
  });

  test("defines the levels of the hierarchical dimensions", () => {
    expect(schema.dimension("Coding Agent").levels()).toEqual(["Agent", "Client", "Terminal"]);
    expect(schema.dimension("Model").levels()).toEqual(["Family", "Model"]);
    expect(schema.dimension("Query Source").levels()).toEqual(["Category", "Query Source"]);
    expect(schema.dimension("Tool").levels()).toEqual(["Tool Type", "Tool"]);
    expect(schema.dimension("Repository").levels()).toEqual(["Owner", "Repository"]);
    expect(schema.dimension("Repository").level("Repository").properties()).toContain("URL");
  });

  test("defines the measures of every measure group", () => {
    var measures = schema.measures();
    ["API requests", "Cost USD", "Input tokens", "Cache read tokens", "Reasoning tokens", "Sessions", "Users",
     "Tool calls", "Tool calls rejected", "Tool result size", "User prompts", "Assistant responses",
     "Subagent runs", "Compactions", "Skill activations"].forEach((name) => expect(measures).toContain(name));
  });
});

describe("the Coding Agents cube", () => {
  beforeAll(() => {
    mockLoki();

    importRun.run();
  });

  test("attributes the cost to the users, also through the session and the installation", () => {
    expect(rounded(olap.results(`
      SELECT [User].[User].Members ON ROWS,
             {[Measures].[Cost USD], [Measures].[API requests], [Measures].[User prompts]} ON COLUMNS
      FROM [Coding Agents]
    `))).toEqual([
      ["(unknown user)", 0.01, 1, null],
      ["Alice Smith", 0.17, 3, 1],
      ["Bob", 0.5, 1, 1],
      ["Carol", 0.3, 1, null]
    ]);
  });

  // The Desktop tool result names only the account of Bob, whose email the other events name.
  test("attributes the events which name only the account to the user of its email", () => {
    expect(olap.results(`
      SELECT [User].[User].Members ON ROWS, {[Measures].[Tool calls]} ON COLUMNS
      FROM [Coding Agents]
    `)).toEqual([["(unknown user)", null], ["Alice Smith", 2], ["Bob", 1], ["Carol", null]]);
  });

  test("counts the sessions and the users of the model requests once each", () => {
    expect(olap.results(`
      SELECT {[Measures].[Sessions], [Measures].[Users]} ON COLUMNS,
             [Coding Agent].[Agent].Members ON ROWS
      FROM [Coding Agents]
    `)).toEqual([["Claude Code", 5, 4]]);
  });

  test("computes the token and the cost calculated members", () => {
    var results = rounded(olap.results(`
      SELECT {[Measures].[Total tokens], [Measures].[Cache hit rate], [Measures].[Cost per session],
              [Measures].[Cost per user prompt]} ON COLUMNS,
             [Coding Agent].[Agent].Members ON ROWS
      FROM [Coding Agents]
    `));
    // 120 input, 2051 output, 61000 cache read and 2500 cache creation tokens; $0.98 of 5 sessions
    // and 2 user prompts.
    expect(results).toEqual([["Claude Code", 65671, Math.round(61000 / 63620 * 10000) / 10000,
                              0.196, 0.49]]);
  });

  test("aggregates the tool calls by tool status", () => {
    expect(olap.results(`
      SELECT {[Measures].[Tool calls], [Measures].[Tool calls rejected]} ON COLUMNS,
             [Tool Status].[Status].Members ON ROWS
      FROM [Coding Agents]
    `)).toEqual([["Failed", 1, null], ["Rejected", null, 1], ["Succeeded", 2, null]]);
    expect(rounded(olap.results(`
      SELECT {[Measures].[Tool failure rate], [Measures].[Tool rejection rate]} ON COLUMNS,
             [Coding Agent].[Agent].Members ON ROWS
      FROM [Coding Agents]
    `))).toEqual([["Claude Code", 0.3333, 0.25]]);
  });

  test("splits the cost by the query source category", () => {
    expect(rounded(olap.results(`
      SELECT {[Measures].[Cost USD]} ON COLUMNS,
             [Query Source].[Category].Members ON ROWS
      FROM [Coding Agents]
    `))).toEqual([["Auxiliary", 0.01], ["Main thread", 0.95], ["Subagent", 0.02]]);
  });

  // The All member name is the one the Usage by repository sample report selects.
  test("splits the usage by the repository", () => {
    expect(rounded(olap.results(`
      SELECT {[Measures].[Cost USD], [Measures].[Sessions], [Measures].[Tool calls]} ON COLUMNS,
             {[Repository].[All Repositories], [Repository].[Repository].Members} ON ROWS
      FROM [Coding Agents]
    `))).toEqual([
      ["All Repositories", 0.98, 5, 3],
      ["(none)", 0.56, 3, 1],
      ["example/api", 0.3, 1, null],
      ["example/web-app", 0.12, 1, 2]
    ]);
  });

  test("splits the cost by the model family named with the vendor", () => {
    expect(rounded(olap.results(`
      SELECT {[Measures].[Cost USD]} ON COLUMNS, [Model].[Family].Members ON ROWS
      FROM [Coding Agents]
    `))).toEqual([["Claude Haiku", 0.02], ["Claude Opus", 0.61], ["Claude Sonnet", 0.35]]);
  });
});

describe("the Coding Agents cube of Claude Code and Codex", () => {
  beforeAll(() => {
    mockLoki();
    mock.advancedSettings({});
    var answer = mock.fixture("codex_query_range");
    answer.data.result = answer.data.result.concat(mock.fixture("claude_query_range_page3").data.result);
    mock.get(QUERY_RANGE_PATH, {params: {query: app.api.eventsQuery()}, json: answer});

    importRun.run();
  });

  // Codex logs no duration of its requests, so they do not lower the average of all requests.
  test("averages the API duration of the requests with a duration", () => {
    var results = rounded(olap.results(`
      SELECT {[Measures].[Average API duration seconds]} ON COLUMNS,
             {[Coding Agent].[All Coding Agents], [Coding Agent].[Agent].Members} ON ROWS
      FROM [Coding Agents]
    `));
    var average = _.object(results);
    expect(average["Codex"]).toBeNull();
    expect(average["Claude Code"]).toBeGreaterThan(0);
    expect(average["All Coding Agents"]).toBe(average["Claude Code"]);
  });
});
