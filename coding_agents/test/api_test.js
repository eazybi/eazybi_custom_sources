// The Loki queries through the data source proxy of Grafana: the connection test, the pages of the
// events, the first event of the first import and the user lookups.
const LOKI_PATH = "/api/datasources/proxy/uid/loki-1/loki/api/v1/";
const QUERY_RANGE_PATH = `${LOKI_PATH}query_range`;
const LABELS_PATH = `${LOKI_PATH}labels`;
const EMPTY = {json: {status: "success", data: {resultType: "streams", result: []}}};
// Loki answers no data when the index has no stream of the selector in the range.
const NO_LABELS = {json: {status: "success"}};
const LABELS = {json: {status: "success", data: ["service_name"]}};

function mockSourceParams(params) {
  mock.sourceParams(_.extend({grafana_url: "https://grafana.example.com", api_token: "test-token",
                              datasource_uid: " loki-1 ", log_selector: ' {service_name=~"claude-code.*"} '},
                             params || {}));
}

function queryRequests() {
  return mock.requests().filter((request) => request.path === QUERY_RANGE_PATH).map((request) => request.params);
}

function labelsRequests() {
  return mock.requests().filter((request) => request.path === LABELS_PATH).map((request) => request.params);
}

describe("app.api.testConnection", () => {
  beforeEach(() => {
    mockSourceParams();
    mock.get("/api/org", {json: {id: 1, name: "Main Org."}});
    mock.get(`${LOKI_PATH}labels`, {json: {status: "success", data: ["service_name"]}});
    mock.get(QUERY_RANGE_PATH, EMPTY);
  });

  test("accepts a token which can query the events of the Loki data source", () => {
    expect(app.api.testConnection()).toEqual({authentication: {organization: "Main Org."}});
    expect(queryRequests()[0]).toMatchObject({limit: "1", direction: "forward"});
    expect(queryRequests()[0].query).toContain('{service_name=~"claude-code.*"} | event_name="api_request" or ');
  });

  test("reports a token which Grafana does not accept at the token field", () => {
    mock.get("/api/org", {status: 401, json: {message: "invalid API key"}});

    expect(app.api.testConnection()).toEqual({errors: [{field: "api_token",
      message: "Grafana does not accept the service account token"}]});
  });

  test("reports a data source which the token can not query at the data source field", () => {
    mock.get(`${LOKI_PATH}labels`, {status: 404, json: {message: "Data source not found"}});

    expect(app.api.testConnection().errors[0].field).toBe("datasource_uid");
  });

  test("reports a log selector which Loki does not accept at the log selector field", () => {
    mockSourceParams({log_selector: "service_name"});
    mock.get(QUERY_RANGE_PATH, {status: 400, body: "parse error at line 1, col 1: syntax error"});

    expect(app.api.testConnection().errors[0].field).toBe("log_selector");
  });
});

describe("app.api.eachEventsPage", () => {
  beforeEach(() => mockSourceParams());

  test("pages the events of a part by the time of the last line until a page which is not full", () => {
    mock.advancedSettings({query_limit: 9});
    mock.get(QUERY_RANGE_PATH, {responses: [{fixture: "claude_query_range_page1"}, {fixture: "claude_query_range_page2"},
                                            {fixture: "claude_query_range_page3"}]});
    var pages = [];

    app.api.eachEventsPage("2026-10-27T08:00:00.000Z", "2026-10-27T10:00:00.000Z", (lines) => pages.push(lines));

    expect(pages.map((lines) => lines.length)).toEqual([9, 10, 1]);
    var requests = queryRequests();
    expect(_.omit(requests[0], "query")).toEqual({end: "2026-10-27T10:00:00.000Z", since: "7200000ms", limit: "9",
                                                  direction: "forward"});
    expect(requests.slice(1).map((params) => [params.start, params.end])).toEqual([
      ["1793088013000000000", "2026-10-27T10:00:00.000Z"], ["1793097000000000000", "2026-10-27T10:00:00.000Z"]
    ]);
  });

  test("queries the parts of 2 hours of a day in parallel", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);

    app.api.eachEventsPage("2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z", () => {});

    var requests = _.sortBy(queryRequests(), "end");
    expect(requests.map((params) => params.end)).toEqual(_.range(1, 13).map((hour) =>
      new Date(Date.parse("2026-10-27T00:00:00.000Z") + hour * 2 * 60 * 60 * 1000).toISOString()));
    expect(_.uniq(_.pluck(requests, "since"))).toEqual(["7200000ms"]);
    expect(_.compact(_.pluck(requests, "start"))).toEqual([]);
  });

  test("answers the pages of the parts in the order of the parts", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);
    mock.get(QUERY_RANGE_PATH, {params: {end: "2026-10-27T12:00:00.000Z"}, fixture: "claude_query_range_page3"});
    mock.get(QUERY_RANGE_PATH, {params: {end: "2026-10-27T10:00:00.000Z"}, fixture: "claude_query_range_page1"});
    var pages = [];

    app.api.eachEventsPage("2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z", (lines) => pages.push(lines));

    expect(pages.map((lines) => [lines.length, lines[0].timestamp])).toEqual([
      [9, "2026-10-27T08:00:00.000Z"], [1, "2026-10-27T10:30:00.000Z"]
    ]);
  });

  test("answers the lines of all streams oldest first, with their labels as the attributes", () => {
    mock.get(QUERY_RANGE_PATH, {fixture: "claude_query_range_page1"});
    var lines = [];

    app.api.eachEventsPage("2026-10-27T08:00:00.000Z", "2026-10-27T10:00:00.000Z", (page) => { lines = page; });

    expect(lines.map((line) => line.timestamp.substring(11, 19))).toEqual([
      "08:00:00", "08:00:05", "08:00:06", "08:00:07", "08:00:08", "08:00:10", "08:00:11", "08:00:12", "08:00:13"
    ]);
    expect(lines[0].name).toBe("claude_code.user_prompt");
    expect(lines[0].attributes.user_email).toBe("alice.smith@example.com");
    expect(lines[0].id).toMatch(/^1793088000000000000-[0-9a-f]{16}$/);
    expect(queryRequests()[0].limit).toBe("5000");
  });

  test("requests only the imported events and the rejected tool calls", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);

    app.api.eachEventsPage("2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z", () => {});

    var query = queryRequests()[0].query;
    expect(query).toMatch(
      /^\{service_name=~"claude-code\.\*"\} \| event_name="api_request" or event_name="api_error" or /);
    expect(query).toContain('event_name="skill_activated" or (event_name="tool_decision" and decision="reject")');
    expect(query).not.toContain('event_name=~"api_request');
    expect(query).not.toContain("hook_execution");
  });

  test("requests the completed and failed Codex responses, tool results, rejections and prompts", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);

    app.api.eachEventsPage("2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z", () => {});

    var query = queryRequests()[0].query;
    expect(query).toContain(' or (event_name="codex.sse_event" and ' +
      '(event_kind=~"response.completed|response.failed" or success="false")) or ' +
      'event_name="codex.tool_result" or event_name="codex.user_prompt" or ' +
      '(event_name="codex.tool_decision" and decision!~"approved.*") | keep ');
    expect(query).not.toContain("codex.api_request");
  });

  test("requests only the labels which the importers read and the sequence of the event", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);

    app.api.eachEventsPage("2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z", () => {});

    var keep = /\| keep ([a-z_, ]+)$/.exec(queryRequests()[0].query);
    expect(keep).toBeTruthy();
    var labels = keep[1].split(", ");
    expect(labels).toEqual(app.api.KEPT_LABELS);
    ["event_sequence", "session_id", "user_email", "user_account_uuid", "user_id", "service_name",
     "event_timestamp", "tool_parameters", "cost_usd"].forEach((label) => expect(labels).toContain(label));
    ["event_name", "conversation_id", "originator", "input_token_count", "cached_token_count", "mcp_server"].
      forEach((label) => expect(labels).toContain(label));
    // The content which Codex logs is never requested.
    ["observed_timestamp", "detected_level", "host_name", "prompt_id", "prompt", "arguments", "output",
     "user_account_id"].forEach((label) => expect(labels).not.toContain(label));
  });

  test("fails instead of requesting the same page over and over", () => {
    mock.advancedSettings({query_limit: 1});
    mock.get(QUERY_RANGE_PATH, {fixture: "claude_query_range_page3"});

    expect(() => app.api.eachEventsPage("2026-10-27T10:00:00.000Z", "2026-10-27T12:00:00.000Z", () => {})).
      toThrow("More than 1 lines of Loki have the time 1793097000000000000");
  });
});

describe("app.api.parts", () => {
  test("is one part of a range of at most 2 hours", () => {
    expect(app.api.parts("2026-10-27T10:00:00.000Z", "2026-10-27T10:47:53.505Z")).toEqual(
      {ends: ["2026-10-27T10:47:53.505Z"], milliseconds: 2873505});
  });

  // The last part starts 2 milliseconds before the second one ends.
  test("splits a longer range into equally long parts, the last one ending at the end of the range", () => {
    expect(app.api.parts("2026-10-27T10:00:00.000Z", "2026-10-27T15:00:00.001Z")).toEqual({
      ends: ["2026-10-27T11:40:00.001Z", "2026-10-27T13:20:00.002Z", "2026-10-27T15:00:00.001Z"],
      milliseconds: 6000001
    });
  });
});

describe("app.api.eventLine", () => {
  function line(labels, nanoseconds, text) {
    return app.api.eventLine(_.extend({session_id: "s-1", event_sequence: "7", cost_usd: "0.01"}, labels),
                             nanoseconds || "1793088000123456789", text || "claude_code.api_request");
  }

  test("tells the events of the same time apart by their session and their sequence number", () => {
    var id = line({}).id;

    expect(id).toMatch(/^1793088000123456789-[0-9a-f]{16}$/);
    expect(line({cost_usd: "0.02", observed_timestamp: "1793088000200000000"}).id).toBe(id);
    expect(line({event_sequence: "8"}).id).not.toBe(id);
    expect(line({session_id: "s-2"}).id).not.toBe(id);
    expect(line({}, "1793088000123456789", "claude_code.tool_result").id).not.toBe(id);
  });

  // A resumed session numbers its events again.
  test("gives the event of the same session and sequence number at another time another id", () => {
    expect(line({}, "1793160000123456789").id).not.toBe(line({}).id);
  });

  test("gives a line without a session or a sequence number an id of all its labels", () => {
    var line = app.api.eventLine({session_id: "s-1", event_name: "api_request"}, "1793088000123456789",
                                 "claude_code.api_request");
    var same = app.api.eventLine({event_name: "api_request", session_id: "s-1"}, "1793088000123456789",
                                 "claude_code.api_request");
    var other = app.api.eventLine({session_id: "s-2", event_name: "api_request"}, "1793088000123456789",
                                  "claude_code.api_request");

    expect(same.id).toBe(line.id);
    expect(other.id).not.toBe(line.id);
    expect(line.timestamp).toBe("2026-10-27T08:00:00.123Z");
  });
});

describe("app.api.firstEventTime", () => {
  beforeEach(() => {
    mockSourceParams({log_selector: '{service_name=~"claude-code.*"} | user_email=~".+@example.com"'});
    mock.get(LABELS_PATH, LABELS);
    mock.get(QUERY_RANGE_PATH, EMPTY);
  });

  test("is the time of the oldest event, queried from the oldest range of 30 days", () => {
    mock.get(QUERY_RANGE_PATH, {params: {start: "2026-09-28T00:00:00.000Z"}, fixture: "claude_query_range_page3"});

    expect(app.api.firstEventTime("2026-10-28T00:00:00.000Z")).toBe("2026-10-27T10:30:00.000Z");
    var requests = queryRequests();
    expect(requests).toHaveLength(13);
    expect(requests[0]).toMatchObject({start: "2025-10-03T00:00:00.000Z", end: "2025-11-02T00:00:00.000Z",
                                       limit: "1", direction: "forward"});
  });

  test("queries the events only of the ranges in which the index has a stream of the stream selector", () => {
    mock.get(LABELS_PATH, NO_LABELS);
    mock.get(LABELS_PATH, {params: {start: "2026-08-29T00:00:00.000Z"}, json: LABELS.json});
    mock.get(LABELS_PATH, {params: {start: "2026-09-28T00:00:00.000Z"}, json: LABELS.json});
    mock.get(QUERY_RANGE_PATH, {params: {start: "2026-09-28T00:00:00.000Z"}, fixture: "claude_query_range_page3"});

    expect(app.api.firstEventTime("2026-10-28T00:00:00.000Z")).toBe("2026-10-27T10:30:00.000Z");
    expect(queryRequests().map((params) => params.start)).toEqual(
      ["2026-08-29T00:00:00.000Z", "2026-09-28T00:00:00.000Z"]);
    var labels = labelsRequests();
    expect(labels).toHaveLength(13);
    expect(labels[0]).toEqual({query: '{service_name=~"claude-code.*"}', start: "2025-10-03T00:00:00.000Z",
                               end: "2025-11-02T00:00:00.000Z"});
  });

  test("queries the events of every range when the log selector starts with no stream selector", () => {
    mockSourceParams({log_selector: "service_name"});

    expect(app.api.firstEventTime("2026-10-28T00:00:00.000Z")).toBeNull();
    expect(labelsRequests()).toHaveLength(0);
    expect(queryRequests()).toHaveLength(13);
  });

  test("is null when Loki has no events", () => {
    mock.get(LABELS_PATH, NO_LABELS);

    expect(app.api.firstEventTime("2026-10-28T00:00:00.000Z")).toBeNull();
    expect(queryRequests()).toHaveLength(0);
  });
});

describe("app.api.streamSelector", () => {
  function streamSelectorOf(logSelector) {
    mockSourceParams({log_selector: logSelector});
    return app.api.streamSelector();
  }

  test("is the stream selector at the start of the log selector", () => {
    expect(streamSelectorOf(' {service_name=~"claude-code.*"} ')).toBe('{service_name=~"claude-code.*"}');
    expect(streamSelectorOf('{service_name="claude-code", env="prod"} | user_email!=""')).
      toBe('{service_name="claude-code", env="prod"}');
  });

  test("is not ended by a brace in a quoted label value", () => {
    expect(streamSelectorOf('{service_name=~"a}\\"}b"} | x="}"')).toBe('{service_name=~"a}\\"}b"}');
    expect(streamSelectorOf("{service_name=~`a}b`}")).toBe("{service_name=~`a}b`}");
  });

  test("is null when the log selector starts with no stream selector", () => {
    expect(streamSelectorOf("service_name")).toBeNull();
    expect(streamSelectorOf('{service_name="claude-code"')).toBeNull();
  });
});

describe("app.api.findUserLine", () => {
  beforeEach(() => mockSourceParams());

  test("requests the latest line of the session which names the email of its user", () => {
    mock.get(QUERY_RANGE_PATH, {fixture: "claude_user_line_carol"});

    var line = app.api.findUserLine("session_id", "sess-3", "2026-10-27T10:00:00.000Z");

    expect(line.attributes.user_email).toBe("Carol@Example.com");
    expect(queryRequests()[0]).toEqual({
      query: '{service_name=~"claude-code.*"} | session_id="sess-3" | user_email!=""',
      start: "2026-09-27T10:00:00.000Z", end: "2026-10-27T10:00:00.000Z", limit: "1", direction: "backward"
    });
  });

  test("escapes the quotes of the looked up value", () => {
    mock.get(QUERY_RANGE_PATH, EMPTY);

    expect(app.api.findUserLine("user_id", 'a"b\\c', "2026-10-27T10:00:00.000Z")).toBeNull();
    expect(queryRequests()[0].query).toContain('| user_id="a\\"b\\\\c" |');
  });
});
