// The coding agent events are read from Grafana Loki through the data source proxy of Grafana, with
// a token of a Grafana service account, so that eazyBI needs no access to Loki itself.

// The Claude Code OpenTelemetry events the cube is built from. The other events — the hook, plugin,
// MCP server connection and settings events — are more than half of the exported lines and describe
// no usage, so they are not requested at all. Of the tool permission decisions only the rejections
// are requested: an accepted tool call has its own tool_result event.
const IMPORTED_EVENTS = [
  "api_request", "api_error", "api_refusal", "tool_result", "user_prompt", "assistant_response",
  "subagent_completed", "compaction", "skill_activated"
];

// The Codex events the cube is built from, which name themselves with the agent prefix: the completed
// and the failed model responses of the sse_event — not its other kinds, such as the text deltas — the
// tool results, the decisions which did not approve a tool call, and the user prompts. The model
// requests to list the models (api_request) and the connections are not requested.
const CODEX_EVENTS = '(event_name="codex.sse_event" and (event_kind=~"response.completed|response.failed" or ' +
  'success="false")) or event_name="codex.tool_result" or event_name="codex.user_prompt" or ' +
  '(event_name="codex.tool_decision" and decision!~"approved.*")';

// The labels of the event lines which the importers read, and the event_sequence of the line id. Loki
// answers only these ones: the other attributes and the labels which Loki adds itself are about half
// of the answered JSON. An attribute which an importer reads has to be added here. The tool arguments
// and output of Codex are never requested.
const KEPT_LABELS = [
  "agent_name", "agent_type", "cache_creation_tokens", "cache_read_tokens", "cache_write_token_count",
  "cached_token_count", "command_name", "conversation_id", "cost_usd", "decision", "decision_source",
  "duration_ms", "effort", "error_type", "event_kind", "event_name", "event_sequence", "event_timestamp",
  "final_model", "input_token_count", "input_tokens", "mcp_server", "mcp_server_name", "model",
  "model_reasoning_effort", "originator", "output_token_count", "output_tokens", "plugin_name",
  "post_tokens", "pre_tokens", "prompt_length", "query_source", "reasoning_token_count", "response_length",
  "service_name", "service_tier", "session_id", "skill_name", "source", "speed", "success", "terminal_type",
  "tool_input_size_bytes", "tool_name", "tool_parameters", "tool_result_size_bytes", "total_tokens",
  "total_tool_uses", "user_account_uuid", "user_email", "user_id", "vcs_owner_name",
  "vcs_provider_name", "vcs_repository_name", "vcs_repository_url_full"
];

// The lines of one query. Loki refuses a query for more than its max_entries_limit_per_query lines
// (5000 by default), and 1000 lines of Claude Code events are about 0.7 MB of JSON.
const DEFAULT_QUERY_LIMIT = 5000;

// The longest part of an import window which one query reads. The parts of a window are queried in
// parallel, max_concurrent_requests (3 by default) at a time — a query waits for Loki most of its
// time, and the next page of a range can be queried only after the previous one.
const PART_MS = 2 * 60 * 60 * 1000;

// The longest time range of one query: Loki refuses a longer one than its max_query_length, which is
// 30 days and 1 hour by default.
const MAX_QUERY_DAYS = 30;

// How far back the first import looks for the oldest event when no Import from date is entered, in
// queries of MAX_QUERY_DAYS.
const FIRST_EVENT_QUERIES = 13;

const DAY_MS = 24 * 60 * 60 * 1000;

app.api = {
  // Checks the token first, then the data source and then the log selector, so that the error is
  // shown at the field which has to be corrected.
  testConnection() {
    var organization = source.getDocument("/api/org", {}, {ignoreErrors: [401, 403]});
    if (!organization) {
      return {errors: [{field: "api_token", message: "Grafana does not accept the service account token"}]};
    }
    var labels = source.getDocument(this.lokiPath("labels"), {}, {ignoreErrors: [400, 403, 404, 500, 502]});
    if (!labels || labels.status !== "success") {
      return {errors: [{field: "datasource_uid",
        message: "The service account can not query a Loki data source with this UID"}]};
    }
    var now = Date.now();
    var result = source.getDocument(this.lokiPath("query_range"), {
      query: this.eventsQuery(), start: new Date(now - 60 * 60 * 1000).toISOString(),
      end: new Date(now).toISOString(), limit: "1", direction: "forward"
    }, {ignoreErrors: [400]});
    if (!result || result.status !== "success") {
      return {errors: [{field: "log_selector", message: "Loki does not accept the log selector"}]};
    }
    return {authentication: {organization: organization.name}};
  },

  // A token which Grafana no longer accepts — expired or revoked — fails this request with HTTP 401,
  // which ends the import as unauthorized. The import calls it before the import windows, whose
  // failures are reported and retried by the next import instead.
  checkToken() {
    source.getDocument("/api/org");
  },

  // Calls the callback with the event lines of each page from `from` to `to` (ISO 8601 timestamps),
  // oldest first. Every line is answered in the shape the importers read: {id, timestamp, name,
  // attributes}.
  //
  // The first pages of the parts of the range are queried in parallel. A query answers the first
  // lines of its range, so the next page of a part starts at the time of the last line. The range
  // start is inclusive, so the lines of that last nanosecond are answered again, and the lines of the
  // overlap of the last two parts too; app.importers.events reads each of them once.
  eachEventsPage(from, to, callback) {
    var limit = this.queryLimit(), query = this.eventsQuery(), parts = this.parts(from, to);
    source.getAllDocuments(parts.ends, this.lokiPath("query_range"), {requestParams: {
      query: query, end: "{{id}}", since: `${parts.milliseconds}ms`, limit: String(limit), direction: "forward"
    }}, (end, result) => {
      var lines = this.linesOf(result), start = null;
      for (;;) {
        if (lines.length > 0) callback(lines);
        if (lines.length < limit) return;
        var last = lines[lines.length - 1].nanoseconds;
        if (last === start) throw new Error(`More than ${limit} lines of Loki have the time ${last}`);
        start = last;
        lines = this.queryLines({query: query, start: start, end: end, limit: limit, direction: "forward"});
      }
    });
  },

  // The parts of at most PART_MS of the range from `from` to `to`: the end of each part and their
  // length. The parts are queried with the same request params — their end and the duration before
  // it (Loki `since`) — so they are equally long, rounded up to a millisecond. The last one ends at
  // `to` and overlaps the one before it by less than a millisecond for each part.
  parts(from, to) {
    var fromMs = Date.parse(from), toMs = Date.parse(to);
    var count = Math.max(1, Math.ceil((toMs - fromMs) / PART_MS));
    var milliseconds = Math.ceil((toMs - fromMs) / count);
    var ends = [];
    for (let i = 1; i < count; i++) ends.push(new Date(fromMs + i * milliseconds).toISOString());
    ends.push(new Date(toMs).toISOString());
    return {ends: ends, milliseconds: milliseconds};
  },

  // The timestamp of the oldest imported event which Loki still retains, or null when there is none —
  // the start of the first import when no Import from date is entered. One query may cover at most
  // MAX_QUERY_DAYS, so the oldest range is queried first.
  //
  // A query of a range without events takes Loki more than a second, so the events of a range are
  // queried only when the index of Loki has a stream of the stream selector in it.
  firstEventTime(to) {
    var toMs = Date.parse(to), query = this.eventsQuery(), streamSelector = this.streamSelector();
    for (let i = FIRST_EVENT_QUERIES; i > 0; i--) {
      let start = new Date(toMs - i * MAX_QUERY_DAYS * DAY_MS).toISOString();
      let end = new Date(toMs - (i - 1) * MAX_QUERY_DAYS * DAY_MS).toISOString();
      if (streamSelector && !this.hasStreams(streamSelector, start, end)) continue;
      let lines = this.queryLines({query: query, start: start, end: end, limit: 1, direction: "forward"});
      if (lines.length > 0) return lines[0].timestamp;
    }
    return null;
  },

  // Whether Loki has a stream of the stream selector from `start` to `end`. The labels request reads
  // only the index, and Loki answers no data when there is none.
  hasStreams(streamSelector, start, end) {
    var result = source.getDocument(this.lokiPath("labels"), {query: streamSelector, start: start, end: end});
    return !!(result && result.data && result.data.length > 0);
  },

  // The most recent line up to `to` whose attribute has the value and which names the email of its
  // user, or null. It is the user of a session or of a Claude Code installation whose events in the
  // import window name none.
  findUserLine(attributeName, value, to) {
    var toMs = Date.parse(to);
    var lines = this.queryLines({
      query: `${this.logSelector()} | ${attributeName}=${this.queryString(value)} | user_email!=""`,
      start: new Date(toMs - MAX_QUERY_DAYS * DAY_MS).toISOString(), end: to, limit: 1, direction: "backward"
    });
    return lines.length > 0 ? lines[0] : null;
  },

  // The lines of one query_range request, oldest first.
  queryLines(params) {
    return this.linesOf(source.getDocument(this.lokiPath("query_range"), {
      query: params.query, start: String(params.start), end: String(params.end), limit: String(params.limit),
      direction: params.direction
    }));
  },

  // The lines of a query_range answer, oldest first. Loki answers every combination of labels and
  // structured metadata as its own stream — nearly every line of the coding agent events — so the
  // lines of all streams are sorted together.
  linesOf(result) {
    var lines = [];
    ((result && result.data && result.data.result) || []).forEach((stream) => {
      (stream.values || []).forEach((value) => lines.push(this.eventLine(stream.stream || {}, value[0], value[1])));
    });
    return lines.sort((a, b) => this.compareNanoseconds(a.nanoseconds, b.nanoseconds));
  },

  // The imported events of Claude Code and of Codex, selected by the log selector the user entered,
  // with the labels which the importers read. The Claude Code events are compared one by one: Loki 3
  // matches codex.api_request with the regular expression of all of them (api_request|api_error|...).
  eventsQuery() {
    var claudeCodeEvents = IMPORTED_EVENTS.map((name) => `event_name="${name}"`).join(" or ");
    return `${this.logSelector()} | ${claudeCodeEvents} or (event_name="tool_decision" and decision="reject") ` +
      `or ${CODEX_EVENTS} | keep ${KEPT_LABELS.join(", ")}`;
  },

  KEPT_LABELS: KEPT_LABELS,

  logSelector() {
    return String(source.getSourceParam("log_selector") || "").trim();
  },

  // The stream selector at the start of the log selector — {service_name=~"claude-code.*"} of
  // {service_name=~"claude-code.*"} | user_email=~".+@example.com" — or null when it starts with none.
  // A brace in a quoted label value does not end it.
  streamSelector() {
    var selector = this.logSelector(), quote = null;
    if (selector.charAt(0) !== "{") return null;
    for (let i = 1; i < selector.length; i++) {
      let char = selector.charAt(i);
      if (quote) {
        if (char === "\\" && quote === "\"") i++;
        else if (char === quote) quote = null;
      } else if (char === "\"" || char === "`") {
        quote = char;
      } else if (char === "}") {
        return selector.substring(0, i + 1);
      }
    }
    return null;
  },

  lokiPath(endpoint) {
    var uid = encodeURIComponent(String(source.getSourceParam("datasource_uid") || "").trim());
    return `/api/datasources/proxy/uid/${uid}/loki/api/v1/${endpoint}`;
  },

  // The advanced setting query_limit lowers the lines of one query for a Loki whose
  // max_entries_limit_per_query is lower than DEFAULT_QUERY_LIMIT.
  queryLimit() {
    var limit = parseInt(source.getAdvancedSetting("query_limit"), 10);
    return limit > 0 ? limit : DEFAULT_QUERY_LIMIT;
  },

  // Loki stores the OpenTelemetry attributes of an event as structured metadata, with the dots of
  // their names replaced by underscores (session.id is session_id), and answers them as the labels
  // of the stream together with the resource attributes (service_name). Loki gives a line no id,
  // so its id is the nanosecond time with a hash of what tells the events of that time apart — the
  // same line read by two imports has the same id.
  eventLine(labels, nanoseconds, text) {
    var milliseconds = nanoseconds.length > 6 ? parseInt(nanoseconds.substring(0, nanoseconds.length - 6), 10) : 0;
    var identity = this.identity(labels, text);
    return {
      id: `${nanoseconds}-${this.hash(identity, 0x811c9dc5)}${this.hash(identity, 0x050c5d1f)}`,
      nanoseconds: nanoseconds,
      timestamp: new Date(milliseconds).toISOString(),
      name: text,
      attributes: labels
    };
  },

  // A Claude Code event is told apart by its session and its sequence number in the session, which
  // the event of another time may repeat (a resumed session numbers its events again). A line without
  // them is told apart by all its labels. Hashing all the labels of every line took most of the
  // JavaScript time of an import.
  identity(labels, text) {
    if (labels.session_id && labels.event_sequence) {
      return `${text}\n${labels.session_id}\n${labels.event_sequence}`;
    }
    return Object.keys(labels).sort().map((key) => `${key}=${labels[key]}`).join("\n") + "\n" + text;
  },

  // The FNV-1a hash of a text as 8 hex digits.
  hash(text, seed) {
    var hash = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash = (hash ^ text.charCodeAt(i)) >>> 0;
      hash = ((hash << 24) + hash * 403) >>> 0;
    }
    var hex = hash.toString(16);
    return "00000000".substring(hex.length) + hex;
  },

  // Nanosecond times are longer than the exact integers of JavaScript, so they are compared as text.
  compareNanoseconds(a, b) {
    if (a.length !== b.length) return a.length - b.length;
    return a < b ? -1 : (a > b ? 1 : 0);
  },

  // A LogQL string, with its quotes and backslashes escaped.
  queryString(value) {
    return `"${String(value).replace(/[\\"]/g, "\\$&")}"`;
  }
};
