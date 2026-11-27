// The user of every event: an event which names no email is counted for the user of its session, of
// its account or of its Claude Code installation, learned from the other events or looked up in Loki.
const QUERY_RANGE_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/query_range";
const SELECTOR = '{service_name=~"claude-code.*"}';
const EMPTY = {json: {status: "success", data: {resultType: "streams", result: []}}};

function mockSourceParams() {
  mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "test-token", datasource_uid: "loki",
                     log_selector: SELECTOR});
}

function fixtureStreams(fixture) {
  return mock.fixture(fixture).data.result;
}

function eventsOf(streams) {
  var events = [];
  streams.forEach((stream) => stream.values.forEach((value) =>
    events.push(app.importers.events.normalize(app.api.eventLine(stream.stream, value[0], value[1])))));
  return _.sortBy(events, "timestamp");
}

function fixtureEvents() {
  return _.uniq(eventsOf(fixtureStreams("claude_query_range_page1").concat(fixtureStreams("claude_query_range_page2"))),
                false, (event) => event.id);
}

// The event of the fixtures at a time of 2026-10-27 ("08:00:05").
function eventAt(events, time) {
  return _.find(events, (event) => event.timestamp === `2026-10-27T${time}.000Z`);
}

function lookupQuery(attribute, value) {
  return `${SELECTOR} | ${attribute}="${value}" | user_email!=""`;
}

function lookupQueries() {
  return mock.requests().map((request) => request.params.query);
}

// A Loki answer of one line with these attributes.
function lokiLine(attributes) {
  return {json: {status: "success", data: {resultType: "streams", result: [{stream: attributes,
    values: [["1793000000000000000", "claude_code.user_prompt"]]}]}}};
}

describe("app.importers.users.resolve", () => {
  var events;

  beforeEach(() => {
    mockSourceParams();
    mock.get(QUERY_RANGE_PATH, EMPTY);
    mock.get(QUERY_RANGE_PATH, {params: {query: lookupQuery("session_id", "sess-3")}, fixture: "claude_user_line_carol"});
    app.importers.users.reset();
    events = fixtureEvents();
  });

  test("attributes an API request to the user of its session", () => {
    app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");

    expect(app.importers.users.userOf(eventAt(events, "08:00:05")).key).toBe("alice.smith@example.com");
    expect(app.importers.users.userOf(eventAt(events, "09:00:05")).key).toBe("bob@example.com");
  });

  test("looks up the user of a session which no event of the window names", () => {
    app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");

    expect(app.importers.users.userOf(eventAt(events, "09:30:00")).key).toBe("carol@example.com");
    expect(app.importers.users.userOf(eventAt(events, "09:31:00")).key).toBe("carol@example.com");
  });

  test("counts a session signed in with an API key for the user of its installation", () => {
    app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");

    expect(app.importers.users.userOf(eventAt(events, "10:30:00")).key).toBe("alice.smith@example.com");
  });

  test("looks up every session and installation once, and counts the events which stay without a user", () => {
    app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");

    expect(lookupQueries()).toEqual([
      lookupQuery("session_id", "sess-3"), lookupQuery("session_id", "sess-4"), lookupQuery("user_id", "dddd")
    ]);
    expect(app.importers.users.userOf(eventAt(events, "10:00:00"))).toBeNull();
    expect(app.importers.users.unresolvedCount).toBe(1);
    expect(app.importers.users.lookupCount).toBe(3);
  });

  test("looks up at most LOOKUP_LIMIT times in one import window", () => {
    app.importers.users.LOOKUP_LIMIT = 1;
    try {
      app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");
    } finally {
      app.importers.users.LOOKUP_LIMIT = 200;
    }

    expect(mock.requests()).toHaveLength(1);
  });

  // A full import of many days must not use up the lookups of its last days in the first ones.
  test("looks up at most LOOKUP_LIMIT times in each window of an import", () => {
    var firstWindow = events.filter((event) => event.timestamp < "2026-10-27T10:00:00.000Z");
    var secondWindow = events.filter((event) => event.timestamp >= "2026-10-27T10:00:00.000Z");
    app.importers.users.LOOKUP_LIMIT = 1;
    try {
      app.importers.users.resolve(firstWindow, "2026-10-27T10:00:00.000Z");
      app.importers.users.resolve(secondWindow, "2026-10-27T11:00:00.000Z");
    } finally {
      app.importers.users.LOOKUP_LIMIT = 200;
    }

    expect(lookupQueries()).toEqual([lookupQuery("session_id", "sess-3"), lookupQuery("session_id", "sess-4")]);
    expect(app.importers.users.lookupCount).toBe(2);
  });
});

describe("app.importers.users.displayName", () => {
  test("names a user by the words of the email", () => {
    var users = app.importers.users;
    expect(users.displayName({key: "alice.smith@example.com", email: "alice.smith@example.com"})).
      toBe("Alice Smith");
    expect(users.displayName({key: "bob@example.com", email: "bob@example.com"})).toBe("Bob");
    expect(users.displayName({key: "a1111111-1111-4111", email: null})).toBe("Account a1111111");
  });
});

describe("app.importers.users.userOf", () => {
  beforeEach(() => app.importers.users.reset());

  function event(attributes) {
    return app.importers.events.normalize({id: "x", timestamp: "2026-10-27T08:00:00.000Z",
      name: "claude_code.tool_result", attributes: attributes});
  }

  test("prefers the user of the email which another event names for the same account", () => {
    var withEmail = event({user_email: "bob@example.com", user_account_uuid: "b2222222", session_id: "s1"});
    var withAccount = event({user_account_uuid: "b2222222", session_id: "s2"});
    app.importers.users.learn(withEmail);
    app.importers.users.learn(withAccount);

    expect(app.importers.users.userOf(withAccount).key).toBe("bob@example.com");
  });

  test("prefers the user of the email of the session to an account without an email", () => {
    var withEmail = event({user_email: "bob@example.com", session_id: "s1"});
    var withAccount = event({user_account_uuid: "b2222222", session_id: "s1"});
    app.importers.users.learn(withAccount);
    app.importers.users.learn(withEmail);

    expect(app.importers.users.userOf(withAccount).key).toBe("bob@example.com");
  });

  test("keeps the account of a user whose email no event names", () => {
    var withAccount = event({user_account_uuid: "b2222222", session_id: "s1"});
    app.importers.users.learn(withAccount);

    expect(app.importers.users.userOf(withAccount)).toEqual({key: "b2222222", email: null, accountUuid: "b2222222"});
  });
});

describe("app.importers.users.resolve of an account without an email", () => {
  beforeEach(() => {
    mockSourceParams();
    app.importers.users.reset();
  });

  // The window holds only a tool result which names the account of Bob and no email.
  test("looks up the email of the account", () => {
    var events = [eventAt(fixtureEvents(), "09:00:04")];
    mock.get(QUERY_RANGE_PATH, {params: {query: lookupQuery("user_account_uuid", "b2222222-2222-4222-8222-222222222222")},
      json: {status: "success", data: {resultType: "streams", result: _.filter(fixtureStreams("claude_query_range_page2"),
        (stream) => stream.stream.event_name === "user_prompt")}}});

    app.importers.users.resolve(events, "2026-10-27T11:00:00.000Z");

    expect(app.importers.users.userOf(events[0]).key).toBe("bob@example.com");
    expect(app.importers.users.unresolvedCount).toBe(0);
  });
});

// Claude Code signed in with an API key names no user, only the anonymous id of its installation.
describe("app.importers.users.resolve of a session without an account", () => {
  function cliEvent(id, name, sessionId, installationId, email) {
    return app.importers.events.normalize({id: id, timestamp: "2026-11-12T09:00:00.000Z",
      name: `claude_code.${name}`,
      attributes: {service_name: "claude-code", session_id: sessionId, user_id: installationId, user_email: email}});
  }

  beforeEach(() => {
    mockSourceParams();
    mock.get(QUERY_RANGE_PATH, EMPTY);
    app.importers.users.reset();
  });

  test("counts it for the user whom the other events of the installation name", () => {
    var request = cliEvent("req", "api_request", "sess-key", "install-a", null);
    app.importers.users.resolve([cliEvent("prompt", "user_prompt", "sess-a", "install-a", "alice@example.com"),
      request, cliEvent("tool", "tool_result", "sess-key", "install-a", null)], "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request).key).toBe("alice@example.com");
    expect(app.importers.users.unresolvedCount).toBe(0);
  });

  test("counts an event without the installation for the user of the installation of its session", () => {
    var request = cliEvent("req", "api_request", "sess-key", null, null);
    app.importers.users.resolve([cliEvent("prompt", "user_prompt", "sess-a", "install-a", "alice@example.com"),
      request, cliEvent("tool", "tool_result", "sess-key", "install-a", null)], "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request).key).toBe("alice@example.com");
  });

  test("looks up the user of the installation after the user of the session", () => {
    mock.get(QUERY_RANGE_PATH, {params: {query: lookupQuery("user_id", "install-a")},
      json: lokiLine({session_id: "sess-a", user_id: "install-a", user_email: "alice@example.com"}).json});
    var request = cliEvent("req", "api_request", "sess-key", "install-a", null);
    app.importers.users.resolve([request, cliEvent("tool", "tool_result", "sess-key", "install-a", null)],
      "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request).key).toBe("alice@example.com");
    expect(lookupQueries()).toEqual([lookupQuery("session_id", "sess-key"), lookupQuery("user_id", "install-a")]);
  });

  test("keeps the user of the session", () => {
    var request = cliEvent("req", "api_request", "sess-b", "install-a", null);
    app.importers.users.resolve([cliEvent("prompt", "user_prompt", "sess-a", "install-a", "alice@example.com"),
      request, cliEvent("bob", "user_prompt", "sess-b", "install-b", "bob@example.com")],
      "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request).key).toBe("bob@example.com");
  });

  test("does not count it for an installation whose events name two users", () => {
    var request = cliEvent("req", "api_request", "sess-key", "install-a", null);
    app.importers.users.resolve([cliEvent("alice", "user_prompt", "sess-a", "install-a", "alice@example.com"),
      cliEvent("bob", "user_prompt", "sess-b", "install-a", "bob@example.com"), request],
      "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request)).toBeNull();
    expect(app.importers.users.unresolvedCount).toBe(1);
  });

  // Bob's event on the installation names only his account, whose email an event of another
  // installation names after it.
  test("does not count it for an installation whose events name a second user by the account", () => {
    function accountEvent(id, installationId, accountUuid, email) {
      return app.importers.events.normalize({id: id, timestamp: "2026-11-12T09:00:00.000Z",
        name: "claude_code.user_prompt", attributes: {service_name: "claude-code", session_id: `sess-${id}`,
          user_id: installationId, user_account_uuid: accountUuid, user_email: email}});
    }
    var request = cliEvent("req", "api_request", "sess-key", "install-a", null);
    app.importers.users.resolve([accountEvent("alice", "install-a", "a1111111", "alice@example.com"),
      accountEvent("bob-a", "install-a", "b2222222", null), request,
      accountEvent("bob-b", "install-b", "b2222222", "bob@example.com")], "2026-11-12T10:00:00.000Z");

    expect(app.importers.users.userOf(request)).toBeNull();
  });
});
