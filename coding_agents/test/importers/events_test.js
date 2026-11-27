// The events of the Loki lines: their agent, session, user and client, and the attribute values,
// which Loki answers as strings.
const QUERY_RANGE_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/query_range";

// The line of a fixture at a time of 2026-10-27 ("08:00:05").
function fixtureLine(fixture, time) {
  var lines = [];
  mock.fixture(fixture).data.result.forEach((stream) => stream.values.forEach((value) =>
    lines.push(app.api.eventLine(stream.stream, value[0], value[1]))));
  return _.find(lines, (line) => line.timestamp === `2026-10-27T${time}.000Z`);
}

describe("app.importers.events.normalize", () => {
  test("reads the agent, the event and the identities of a line", () => {
    var line = fixtureLine("claude_query_range_page1", "08:00:00");
    var event = app.importers.events.normalize(line);

    expect(_.omit(event, "attributes")).toEqual({
      id: line.id, agent: "claude_code", name: "user_prompt", timestamp: "2026-10-27T08:00:00.000Z",
      sessionId: "sess-1",
      user: {key: "alice.smith@example.com", email: "alice.smith@example.com",
             accountUuid: "a1111111-1111-4111-8111-111111111111"},
      installationId: "aaaa", client: "claude-code", terminal: "iTerm.app"
    });
  });

  test("reads a Desktop API request without a user", () => {
    var event = app.importers.events.normalize(fixtureLine("claude_query_range_page2", "09:00:05"));

    expect(event).toMatchObject({name: "api_request", sessionId: "sess-2", user: null,
                                 client: "claude-code-desktop", terminal: "non-interactive"});
  });

  test("identifies a user by the lowercase email", () => {
    var stream = mock.fixture("claude_user_line_carol").data.result[0];
    var event = app.importers.events.normalize(app.api.eventLine(stream.stream, stream.values[0][0],
                                                                 stream.values[0][1]));

    expect(event.user).toEqual({key: "carol@example.com", email: "carol@example.com",
                                accountUuid: "c3333333-3333-4333-8333-333333333333"});
  });

  test("identifies a user without an email by the account uuid", () => {
    expect(app.importers.events.user({user_account_uuid: "a1111111-1111"})).
      toEqual({key: "a1111111-1111", email: null, accountUuid: "a1111111-1111"});
    expect(app.importers.events.user({user_id: "anonymous"})).toBeNull();
  });

  test("reads a Codex line, which names its event with an attribute", () => {
    var stream = mock.fixture("codex_query_range").data.result[1];
    var event = app.importers.events.normalize(app.api.eventLine(stream.stream, stream.values[0][0],
                                                                 stream.values[0][1]));

    expect(_.omit(event, "attributes", "id")).toEqual({
      agent: "codex", name: "sse_event", timestamp: "2026-10-27T11:00:01.000Z", sessionId: "conv-1",
      user: {key: "dave@example.com", email: "dave@example.com", accountUuid: null},
      installationId: null, client: "codex-tui", terminal: "iTerm.app"
    });
  });

  test("reads the terminal without its version, and no unknown terminal", () => {
    var events = app.importers.events;
    expect([events.terminal("iTerm.app/3.6.6"), events.terminal("vscode"), events.terminal("unknown"),
            events.terminal(undefined)]).toEqual(["iTerm.app", "vscode", null, null]);
  });

  test("skips a line which is not an event of a known coding agent", () => {
    expect(app.importers.events.normalize({id: "x", name: "gemini_cli.api_request", attributes: {}})).toBeNull();
    expect(app.importers.events.normalize({id: "z", name: "", attributes: {event_name: "flushing"}})).toBeNull();
    expect(app.importers.events.normalize({id: "y", name: "Started GET /", attributes: {}})).toBeNull();
  });

  test("falls back to the line timestamp when the event timestamp is missing", () => {
    var event = app.importers.events.normalize({id: "x", timestamp: "2026-10-27T08:00:00.000Z",
      name: "claude_code.api_request", attributes: {event_timestamp: "soon"}});

    expect(event.timestamp).toBe("2026-10-27T08:00:00.000Z");
  });
});

describe("app.importers.events values", () => {
  test("reads numbers given as numbers and as strings", () => {
    var events = app.importers.events;
    expect([events.number(0.1), events.number("1500"), events.number("2.5"), events.number(0)]).
      toEqual([0.1, 1500, 2.5, 0]);
    expect([events.number(""), events.number("12 ms"), events.number(null), events.number(undefined)]).
      toEqual([null, null, null, null]);
  });

  test("reads booleans given as booleans and as strings", () => {
    var events = app.importers.events;
    expect([events.boolean(true), events.boolean("true"), events.boolean("false"), events.boolean(undefined)]).
      toEqual([true, true, false, false]);
  });

  test("converts milliseconds to seconds", () => {
    expect(app.importers.events.seconds("156264")).toBe(156.264);
    expect(app.importers.events.seconds(null)).toBeNull();
  });

  test("reads the MCP server and tool of the tool parameters", () => {
    var line = fixtureLine("claude_query_range_page1", "08:00:07");

    expect(app.importers.events.toolParameters(line.attributes)).
      toEqual({mcp_server_name: "Claude Browser", mcp_tool_name: "navigate"});
    expect(app.importers.events.toolParameters({tool_parameters: "{broken"})).toEqual({});
    expect(app.importers.events.toolParameters({})).toEqual({});
  });
});

describe("app.importers.events.fetch", () => {
  beforeEach(() => {
    mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                       log_selector: '{service_name=~"claude-code.*"}'});
  });

  // The next page starts at the nanosecond of the last line of the previous one, so it answers that
  // line again.
  test("reads a line which two pages answer once", () => {
    mock.advancedSettings({query_limit: 9});
    mock.get(QUERY_RANGE_PATH, {responses: [{fixture: "claude_query_range_page1"}, {fixture: "claude_query_range_page2"},
                                            {fixture: "claude_query_range_page3"}]});

    var events = app.importers.events.fetch("2026-10-27T08:00:00.000Z", "2026-10-27T10:00:00.000Z");

    expect(events).toHaveLength(18);
    expect(_.uniq(_.pluck(events, "id"))).toHaveLength(18);
    expect(events[17].timestamp).toBe("2026-10-27T10:30:00.000Z");
  });

  // The last two parts of a range overlap by a few milliseconds.
  test("reads a line which two parts answer once", () => {
    mock.get(QUERY_RANGE_PATH, {fixture: "claude_query_range_page3"});

    var events = app.importers.events.fetch("2026-10-27T08:00:00.000Z", "2026-10-27T12:00:00.000Z");

    expect(mock.requests()).toHaveLength(2);
    expect(events).toHaveLength(1);
  });
});
