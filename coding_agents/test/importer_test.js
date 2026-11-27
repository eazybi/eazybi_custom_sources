// The mocked Loki events: three pages of the events of five sessions. Alice works in the CLI (session
// 1) and with an API key (session 5, which names only her Claude Code installation), Bob in the
// Desktop app (session 2), the user of session 3 is found by the user lookup, and the user of session
// 4 is not found at all.
const QUERY_RANGE_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/query_range";
const LABELS_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/labels";
const HOUR_MS = 60 * 60 * 1000;
const EMPTY = {json: {status: "success", data: {resultType: "streams", result: []}}};

function mockEvents(options) {
  mock.get(QUERY_RANGE_PATH, _.extend({params: {query: app.api.eventsQuery()}}, options));
}

// The answer of Loki to the events query, which keeps only the labels the importers read — every
// test of the imported rows fails when one of them is missing.
function keptFixture(name) {
  var answer = mock.fixture(name);
  answer.data.result.forEach((stream) => {
    var kept = {};
    app.api.KEPT_LABELS.forEach((label) => {
      if (_.has(stream.stream, label)) kept[label] = stream.stream[label];
    });
    stream.stream = kept;
  });
  return {json: answer};
}

function mockLoki() {
  mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                     log_selector: '{service_name=~"claude-code.*"}'});
  mock.extraOptions({time_dimension_time_zone: "UTC"});
  mock.advancedSettings({query_limit: 9});
  mock.get("/api/org", {json: {id: 1, name: "Main Org."}});
  mock.get(LABELS_PATH, {json: {status: "success", data: ["service_name"]}});
  mock.get(QUERY_RANGE_PATH, EMPTY);
  mockEvents({responses: [keptFixture("claude_query_range_page1"), keptFixture("claude_query_range_page2"),
                          keptFixture("claude_query_range_page3")]});
  mock.get(QUERY_RANGE_PATH, {params: {query: '{service_name=~"claude-code.*"} | session_id="sess-3" | user_email!=""'},
                              fixture: "claude_user_line_carol"});
}

function mockImportedHourAgo() {
  var importedTo = new Date(Date.now() - HOUR_MS).toISOString();
  mock.maxParams({events_imported_to: importedTo, events_query: app.importer.queryHash()});
  return importedTo;
}

function sumOf(rows, column) {
  return _.reduce(rows, (total, row) => total + (row[column] || 0), 0);
}

function eventsRequests() {
  var query = app.api.eventsQuery();
  return mock.requests().filter((request) => request.params.query === query).map((request) => request.params);
}

// The starts of the parts of the import windows, which are queried by their end and their length.
function partStarts(requests) {
  return requests.filter((params) => params.since).map((params) =>
    new Date(Date.parse(params.end) - parseInt(params.since, 10)).toISOString()).sort();
}

// The time of the event of a fact row, whose id starts with the nanoseconds of the Loki line.
function timeOf(row) {
  return new Date(parseInt(row._source_id.substring(0, 13), 10)).toISOString().substring(11, 19);
}

describe("app.importer.importAll", () => {
  describe("of an incremental import", () => {
    var importStartedMs;

    beforeAll(() => {
      mockLoki();
      mockImportedHourAgo();
      importStartedMs = Date.now();

      importRun.run();
    });

    test("reads the events since the previous import, with the overlap", () => {
      var requests = eventsRequests();
      expect(requests).toHaveLength(3);
      var fromMs = Date.parse(partStarts(requests)[0]), toMs = Date.parse(requests[0].end);
      expect(importStartedMs - fromMs).toBeGreaterThanOrEqual(90 * 60 * 1000 - 5000);
      expect(importStartedMs - fromMs).toBeLessThanOrEqual(90 * 60 * 1000 + 5000);
      expect(importStartedMs - toMs).toBeGreaterThanOrEqual(2 * 60 * 1000 - 5000);
    });

    test("imports the model requests, the failed and the refused ones", () => {
      var rows = dwh.measures.api_requests.rows({orderBy: "_source_id"});
      expect(rows.map(timeOf)).toEqual(["08:00:05", "08:00:11", "08:00:15", "09:00:05", "09:30:00", "09:31:00",
                                        "10:00:00", "10:30:00"]);
      expect([sumOf(rows, "api_requests"), sumOf(rows, "api_errors"), sumOf(rows, "api_refusals")]).
        toEqual([6, 1, 1]);
      expect(sumOf(rows, "cost_usd")).toBeCloseTo(0.98, 6);
      expect(sumOf(rows, "cache_read_tokens")).toBe(61000);
      expect(_.uniq(_.pluck(rows, "_source_name")).sort()).toEqual([
        "custom_coding_agents api error", "custom_coding_agents api refusal", "custom_coding_agents api request"
      ]);
    });

    test("imports the tool calls and the rejected tool call", () => {
      var rows = dwh.measures.tool_calls.rows({orderBy: "_source_id"});
      expect(rows.map((row) => [timeOf(row), row.tool_calls, row.tool_calls_failed, row.tool_calls_rejected])).
        toEqual([["08:00:06", 1, null, null], ["08:00:07", 1, 1, null], ["08:00:08", null, null, 1],
                 ["09:00:04", 1, null, null]]);
      expect(rows[0].tool_result_bytes).toBe(2048);
      expect(rows[0].tool_duration_seconds).toBeCloseTo(1.5, 3);
    });

    test("imports the prompts, the slash command and the assistant response", () => {
      var rows = dwh.measures.messages.rows({orderBy: "_source_id"});
      expect(rows.map((row) => [timeOf(row), row.user_prompts, row.slash_commands, row.assistant_responses])).
        toEqual([["08:00:00", 1, null, null], ["08:00:10", null, null, 1], ["09:00:00", 1, 1, null]]);
    });

    test("imports the subagent run, the compaction and the skill activation", () => {
      var rows = dwh.measures.agent_events.rows({orderBy: "_source_id"});
      expect(rows.map((row) => [timeOf(row), row.subagent_runs, row.compactions, row.skill_activations])).
        toEqual([["08:00:12", 1, null, null], ["08:00:13", null, 1, null], ["08:00:14", null, null, 1]]);
      expect(rows[1].tokens_before_compaction).toBe(373590);
    });

    test("imports the users, also the one of the looked up session and the unknown one", () => {
      expect(_.sortBy(dwh.dimensions.users.rows({columns: ["user_key", "display_name", "email"]}), "user_key")).
        toEqual([
          {user_key: "(unknown)", display_name: "(unknown user)", email: null},
          {user_key: "alice.smith@example.com", display_name: "Alice Smith", email: "alice.smith@example.com"},
          {user_key: "bob@example.com", display_name: "Bob", email: "bob@example.com"},
          {user_key: "carol@example.com", display_name: "Carol", email: "carol@example.com"}
        ]);
    });

    // The events without a session (none in the fixtures) have no session member.
    test("imports the sessions by their id", () => {
      expect(_.pluck(_.sortBy(dwh.dimensions.sessions.rows({columns: ["session_key"]}), "session_key"),
        "session_key")).toEqual(["sess-1", "sess-2", "sess-3", "sess-4", "sess-5"]);
    });

    test("imports the coding agent clients and terminals", () => {
      expect(_.sortBy(dwh.dimensions.coding_agents.rows(
        {columns: ["agent_name", "client_name", "terminal_name"]}),
        (row) => `${row.client_name}/${row.terminal_name}`)).toEqual([
        {agent_name: "Claude Code", client_name: "Claude Code CLI", terminal_name: "(none)"},
        {agent_name: "Claude Code", client_name: "Claude Code CLI", terminal_name: "iTerm.app"},
        {agent_name: "Claude Code", client_name: "Claude Code Desktop", terminal_name: "non-interactive"}
      ]);
    });

    test("imports the repositories, and (none) for the events outside a repository", () => {
      expect(_.sortBy(dwh.dimensions.repositories.rows(
        {columns: ["owner_key", "owner_name", "repository_key", "name", "url"]}), "repository_key")).toEqual([
        {owner_key: "(none)", owner_name: "(none)", repository_key: "(none)", name: "(none)", url: null},
        {owner_key: "github/example", owner_name: "example", repository_key: "github/example/api",
         name: "example/api", url: "https://github.com/example/api"},
        {owner_key: "github/example", owner_name: "example", repository_key: "github/example/web-app",
         name: "example/web-app", url: "https://github.com/example/web-app"}
      ]);
    });

    test("imports the models by the family named with the vendor", () => {
      expect(_.sortBy(dwh.dimensions.models.rows({columns: ["family", "model_key", "name"]}), "model_key")).
        toEqual([
          {family: "Claude Haiku", model_key: "claude-haiku-5-5", name: "claude-haiku-5-5"},
          {family: "Claude Opus", model_key: "claude-opus-5-5", name: "claude-opus-5-5"},
          {family: "Claude Opus", model_key: "claude-opus-5-5[1m]", name: "claude-opus-5-5 (1M context)"},
          {family: "Claude Sonnet", model_key: "claude-sonnet-5-5", name: "claude-sonnet-5-5"}
        ]);
    });

    test("imports the query sources by category", () => {
      expect(_.sortBy(dwh.dimensions.query_sources.rows({columns: ["category", "query_source_key"]}),
        "query_source_key")).toEqual([
        {category: "Subagent", query_source_key: "agent:builtin:Explore"},
        {category: "Auxiliary", query_source_key: "compact"},
        {category: "Auxiliary", query_source_key: "generate_session_title"},
        {category: "Main thread", query_source_key: "repl_main_thread"},
        {category: "Main thread", query_source_key: "sdk"}
      ]);
    });

    test("imports an MCP tool by its server and tool", () => {
      expect(_.sortBy(dwh.dimensions.tools.rows({columns: ["tool_type", "tool_key", "name"]}), "tool_key")).
        toEqual([
          {tool_type: "Built-in", tool_key: "Bash", name: "Bash"},
          {tool_type: "Built-in", tool_key: "Edit", name: "Edit"},
          {tool_type: "Built-in", tool_key: "Read", name: "Read"},
          {tool_type: "MCP", tool_key: "mcp__Claude Browser__navigate", name: "Claude Browser: navigate"}
        ]);
    });

    test("stores the end of the imported events", () => {
      var importedTo = Date.parse(importRun.maxParams().events_imported_to);
      expect(importStartedMs - importedTo).toBeGreaterThanOrEqual(2 * 60 * 1000 - 5000);
      expect(importStartedMs - importedTo).toBeLessThanOrEqual(2 * 60 * 1000 + 5000);
    });
  });

  describe("of other imports", () => {
    beforeEach(mockLoki);

    test("starts the first import at the UTC day of the oldest event", () => {
      var oldestMs = Date.now() - 3 * HOUR_MS;
      var oldest = _.extend({}, mock.fixture("claude_query_range_page3").data.result[0],
                            {values: [[`${oldestMs}000000`, "claude_code.api_request"]]});
      mockEvents({params: {query: app.api.eventsQuery(), limit: "1"},
                  json: {status: "success", data: {resultType: "streams", result: [oldest]}}});

      importRun.run();

      var requests = eventsRequests();
      expect(requests[0]).toMatchObject({limit: "1", direction: "forward"});
      expect(partStarts(requests)[0]).toBe(`${new Date(oldestMs).toISOString().substring(0, 10)}T00:00:00.000Z`);
      expect(requests[1].limit).toBe("9");
      expect(dwh.measures.messages.rows()).toHaveLength(3);
    });

    test("starts at the Import from day", () => {
      mock.extraOptions({time_dimension_time_zone: "UTC", import_from: "2026-10-27"});
      mockEvents(EMPTY);

      importRun.run();

      var requests = eventsRequests();
      expect(partStarts(requests)[0]).toBe("2026-10-27T00:00:00.000Z");
      expect(_.sortBy(requests, "end")[11].end).toBe("2026-10-28T00:00:00.000Z");
    });

    test("fails on an Import from value which is not a date", () => {
      mock.extraOptions({time_dimension_time_zone: "UTC", import_from: "27.10.2026"});

      expect(() => importRun.run()).toThrow("is not a date as YYYY-MM-DD");
    });

    test("reads everything again on a full reimport", () => {
      mockImportedHourAgo();
      mock.extraOptions({time_dimension_time_zone: "UTC", import_from: "2026-10-27"});
      mockEvents(EMPTY);

      importRun.run({reimport: true});

      expect(partStarts(eventsRequests())[0]).toBe("2026-10-27T00:00:00.000Z");
    });

    test("reads the events again from the Import from day after the log selector changed", () => {
      mock.maxParams({events_imported_to: new Date(Date.now() - HOUR_MS).toISOString(),
                      events_query: app.importer.queryHash()});
      mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                         log_selector: '{service_name=~"claude-code.*|codex.*"}'});
      mock.extraOptions({time_dimension_time_zone: "UTC", import_from: "2026-10-27"});
      mock.get(QUERY_RANGE_PATH, EMPTY);

      importRun.run();

      expect(partStarts(eventsRequests())[0]).toBe("2026-10-27T00:00:00.000Z");
      expect(importRun.maxParams().events_query).toBe(app.importer.queryHash());
    });

    test("replaces the rows of the events which the next import reads again", () => {
      mockImportedHourAgo();
      importRun.run();
      mockLoki();
      mockImportedHourAgo();

      importRun.run();

      expect(dwh.measures.api_requests.rows()).toHaveLength(8);
      expect(dwh.measures.tool_calls.rows()).toHaveLength(4);
    });

    test("reports a window whose events can not be read and keeps the incremental mark", () => {
      var importedTo = mockImportedHourAgo();
      mockEvents({status: 400, body: "parse error at line 1, col 1: syntax error"});

      importRun.run();

      expect(importRun.objectFailures()).toHaveLength(1);
      expect(importRun.warnings()[0].message).toContain("Import of the events from");
      expect(importRun.maxParams().events_imported_to || importedTo).toBe(importedTo);
    });

    test("imports the events of a window whose user lookup fails, and warns about their unknown users", () => {
      var importedTo = mockImportedHourAgo();
      mock.get(QUERY_RANGE_PATH, {params: {query: '{service_name=~"claude-code.*"} | session_id="sess-3" | user_email!=""'},
                                  status: 504, body: "upstream request timeout"});

      importRun.run();

      expect(importRun.objectFailures()).toHaveLength(0);
      expect(dwh.measures.api_requests.rows()).toHaveLength(8);
      // The failed lookup is retried by eazyBI, and no other lookup is sent after it.
      expect(_.uniq(mock.requests().map((request) => request.params.query).
        filter((query) => /\| (session_id|user_id)=/.test(query || "")))).
        toEqual(['{service_name=~"claude-code.*"} | session_id="sess-3" | user_email!=""']);
      expect(importRun.warnings().map((warning) => warning.message).join("\n")).
        toMatch(/A user lookup in Loki failed, so 3 events up to .* are counted for the \(unknown user\)/);
      expect(importRun.maxParams().events_imported_to).not.toBe(importedTo);
    });

    test("ends the import when Grafana does not accept the token, without reporting its windows", () => {
      mockImportedHourAgo();
      mock.get("/api/org", {status: 401, json: {message: "invalid API key"}});

      expect(() => importRun.run()).toThrow();
      expect(importRun.objectFailures()).toHaveLength(0);
      expect(mock.requests().filter((request) => request.path === QUERY_RANGE_PATH)).toEqual([]);
    });

    test("stops a canceled import instead of reporting its windows", () => {
      mockImportedHourAgo();
      mockEvents({status: 400, body: "parse error at line 1, col 1: syntax error"});
      var checkCanceling = source.checkCanceling;
      source.checkCanceling = () => { throw new Error("The import was canceled"); };
      try {
        expect(() => importRun.run()).toThrow("The import was canceled");
      } finally {
        source.checkCanceling = checkCanceling;
      }
      expect(importRun.objectFailures()).toHaveLength(0);
    });
  });
});

// The mocked Codex events: Dave works in the Codex CLI (conversation 1) with a warm-up request, a request
// of the auto-review model, a failed response, three tool calls — one of them also logged
// as the exec call of its code mode script — and a rejected tool call; Erin works in the VS Code
// extension (conversation 2) in the Fast mode, with an MCP tool call.
function mockCodexLoki() {
  mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                     log_selector: '{service_name=~"codex.*"}'});
  mock.extraOptions({time_dimension_time_zone: "UTC"});
  mock.get("/api/org", {json: {id: 1, name: "Main Org."}});
  mock.get(LABELS_PATH, {json: {status: "success", data: ["service_name"]}});
  mock.get(QUERY_RANGE_PATH, EMPTY);
  mockEvents(keptFixture("codex_query_range"));
  mockImportedHourAgo();
}

describe("app.importer.importAll of the Codex events", () => {
  describe("of an incremental import", () => {
    beforeAll(() => {
      mockCodexLoki();

      importRun.run();
    });

    // 14120 input, 6912 cached input and 30 output tokens of gpt-6-astra at $10, $1 and $50 per 1M tokens,
    // the warm-up request with 2 input tokens, 1000 input and 10 output tokens of the auto-review model at
    // the gpt-5.6-luna prices of $0.2 and $1.2, and 6000 input, 9000 cached input and 34 output tokens of
    // gpt-6-luna at the Fast prices of $0.2, $0.02 and $1.
    test("imports the model requests with the cost of their tokens, and the failed response", () => {
      var rows = dwh.measures.api_requests.rows({orderBy: "_source_id"});
      expect(rows.map((row) => [timeOf(row), row.api_requests, row.api_errors, row.input_tokens,
                                row.cache_read_tokens, row.output_tokens])).toEqual([
        ["11:00:01", 1, null, 2, 0, 0],
        ["11:00:05", 1, null, 14120, 6912, 30],
        ["11:00:10", 1, null, 1000, 0, 10],
        ["11:00:11", null, 1, null, null, null],
        ["11:00:20", 1, null, 6000, 9000, 34]
      ]);
      expect(rows.map((row) => row.cost_usd)).toEqual([0.00002, 0.149612, 0.000212, null, 0.001414]);
      expect(sumOf(rows, "reasoning_tokens")).toBe(4);
      expect(_.uniq(_.pluck(rows, "_source_name"))).toEqual(["custom_coding_agents codex response"]);
    });

    test("warns about no model, as every model has a price", () => {
      expect(importRun.warnings()).toEqual([]);
    });

    test("imports the tool calls once, and the rejected tool call", () => {
      var rows = dwh.measures.tool_calls.rows({orderBy: "_source_id"});
      expect(rows.map((row) => [timeOf(row), row.tool_calls, row.tool_calls_failed, row.tool_calls_rejected])).
        toEqual([["11:00:07", 1, null, null], ["11:00:08", 1, 1, null], ["11:00:09", null, null, 1],
                 ["11:00:21", 1, null, null]]);
      expect(rows[0].tool_duration_seconds).toBeCloseTo(0.054, 3);
      expect(_.sortBy(dwh.dimensions.tools.rows({columns: ["tool_type", "tool_key", "name"]}), "tool_key")).
        toEqual([
          {tool_type: "Built-in", tool_key: "apply_patch", name: "apply_patch"},
          {tool_type: "Built-in", tool_key: "exec_command", name: "exec_command"},
          {tool_type: "MCP", tool_key: "mcp__playwright__navigate", name: "playwright: navigate"}
        ]);
      expect(_.pluck(dwh.dimensions.decision_sources.rows({columns: ["name"]}), "name").sort()).
        toEqual(["(none)", "User"]);
    });

    test("imports the user prompt", () => {
      expect(dwh.measures.messages.rows().map((row) => [timeOf(row), row.user_prompts, row.prompt_characters])).
        toEqual([["11:00:00", 1, 69]]);
    });

    test("imports the users by their email and the conversations as the sessions", () => {
      expect(_.pluck(_.sortBy(dwh.dimensions.users.rows({columns: ["user_key"]}), "user_key"), "user_key")).
        toEqual(["dave@example.com", "erin@example.com"]);
      expect(_.pluck(_.sortBy(dwh.dimensions.sessions.rows({columns: ["session_key"]}), "session_key"),
        "session_key")).toEqual(["conv-1", "conv-2"]);
      // A Codex session is not looked up for its user.
      expect(mock.requests().filter((request) => /\| (conversation_id|session_id)=/.test(request.params.query))).
        toEqual([]);
    });

    test("imports the clients by the originator and the terminals without their version", () => {
      expect(_.sortBy(dwh.dimensions.coding_agents.rows(
        {columns: ["agent_key", "agent_name", "client_key", "client_name", "terminal_name"]}), "client_key")).
        toEqual([
          {agent_key: "codex", agent_name: "Codex", client_key: "codex-tui", client_name: "Codex CLI",
           terminal_name: "iTerm.app"},
          {agent_key: "codex", agent_name: "Codex", client_key: "codex_vscode", client_name: "Codex VS Code",
           terminal_name: "(none)"}
        ]);
    });

    test("imports the models, the reasoning efforts and the service tier", () => {
      expect(_.sortBy(dwh.dimensions.models.rows({columns: ["family", "model_key"]}), "model_key")).toEqual([
        {family: "Other", model_key: "codex-auto-review"},
        {family: "GPT Astra", model_key: "gpt-6-astra"},
        {family: "GPT Luna", model_key: "gpt-6-luna"}
      ]);
      expect(_.pluck(dwh.dimensions.efforts.rows({columns: ["name"]}), "name").sort()).
        toEqual(["(none)", "low", "medium"]);
      expect(_.pluck(dwh.dimensions.speeds.rows({columns: ["name"]}), "name").sort()).toEqual(["(none)", "priority"]);
    });
  });

  describe("with the model_prices advanced setting", () => {
    beforeEach(mockCodexLoki);

    test("replaces the prices of a model with the ones of the setting", () => {
      mock.advancedSettings({model_prices: [
        {model: "codex-auto-review", input: 1, cached_input: 0.1, output: 10}]});

      importRun.run();

      var rows = dwh.measures.api_requests.rows({orderBy: "_source_id"});
      // 1000 input tokens at $1 and 10 output tokens at $10 per 1M tokens.
      expect(rows[2].cost_usd).toBeCloseTo(0.0011, 6);
      expect(importRun.warnings()).toEqual([]);
    });

    test("fails on a model without its prices", () => {
      mock.advancedSettings({model_prices: [{model: "codex-auto-review", input: 1}]});

      expect(() => importRun.run()).toThrow("The model_prices advanced setting needs");
    });
  });
});

describe("app.importer.windows", () => {
  test("splits the import range into days", () => {
    expect(app.importer.windows("2026-10-26T18:00:00.000Z", "2026-10-28T12:00:00.000Z")).toEqual([
      {from: "2026-10-26T18:00:00.000Z", to: "2026-10-27T18:00:00.000Z"},
      {from: "2026-10-27T18:00:00.000Z", to: "2026-10-28T12:00:00.000Z"}
    ]);
    expect(app.importer.windows("2026-10-28T12:00:00.000Z", "2026-10-28T12:00:00.000Z")).toEqual([]);
  });
});
