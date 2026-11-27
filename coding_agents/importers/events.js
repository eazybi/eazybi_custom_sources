// The coding agent events of one import window, in the shape the fact importers read: an event line
// {id, timestamp, name, attributes} of app.api becomes {id, agent, name, timestamp, sessionId, user,
// installationId, client, terminal, attributes}. The attributes are named as Loki stores them, with
// underscores instead of the dots of the OpenTelemetry names: session_id, user_email.
app.importers.events = {
  // The events from `from` to `to`, oldest first. A line which two pages answer — the lines of the
  // nanosecond at which the next page starts — is read once.
  fetch(from, to) {
    var events = [], seenIds = {};
    app.api.eachEventsPage(from, to, (lines) => {
      lines.forEach((line) => {
        if (seenIds[line.id]) return;
        seenIds[line.id] = true;
        var event = this.normalize(line);
        if (event) events.push(event);
      });
    });
    return events;
  },

  // Null for a line which is not an event of a known coding agent. The text of a Claude Code line is
  // the event name (claude_code.api_request), a Codex line has no text and names its event with the
  // event_name attribute (codex.sse_event).
  normalize(line) {
    var attributes = line.attributes || {};
    var match = /^([a-z_]+)\.([a-z_]+)$/.exec(line.name || this.string(attributes.event_name) || "");
    if (!match || !app.importers.mapping.AGENTS[match[1]]) return null;
    return {
      id: line.id,
      agent: match[1],
      name: match[2],
      timestamp: this.timestamp(attributes.event_timestamp) || line.timestamp,
      // The conversation of Codex.
      sessionId: this.string(attributes.session_id) || this.string(attributes.conversation_id),
      user: this.user(attributes),
      // The anonymous id of the Claude Code installation, also of a session without a Claude account.
      installationId: this.string(attributes.user_id),
      client: this.string(attributes.originator) || this.string(attributes.service_name),
      terminal: this.terminal(attributes.terminal_type),
      attributes: attributes
    };
  },

  // The terminal without its version (Codex logs iTerm.app/3.6.6), and none for the unknown terminal
  // of the Codex VS Code extension and of codex exec.
  terminal(value) {
    var terminal = this.string(String(value || "").replace(/\/[^\/]*$/, ""));
    return terminal && terminal !== "unknown" ? terminal : null;
  },

  // The user is identified by the email, or by the account uuid when the event names no email (see
  // app.importers.users). The user_account_id of Codex is the id of the ChatGPT workspace, which all its
  // users share, so it identifies no user.
  user(attributes) {
    var email = this.string(attributes.user_email);
    var accountUuid = this.string(attributes.user_account_uuid);
    if (email) return {key: email.toLowerCase(), email: email.toLowerCase(), accountUuid: accountUuid};
    if (accountUuid) return {key: accountUuid, email: null, accountUuid: accountUuid};
    return null;
  },

  timestamp(value) {
    var text = this.string(value);
    return text && !isNaN(Date.parse(text)) ? text : null;
  },

  string(value) {
    if (value === null || value === undefined) return null;
    var text = String(value).trim();
    return text.length > 0 ? text : null;
  },

  // Loki answers every attribute as a string, so a number is read from a JSON number or from a string.
  number(value) {
    if (typeof value === "number") return isFinite(value) ? value : null;
    var text = this.string(value);
    if (!text || !/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(text)) return null;
    return parseFloat(text);
  },

  boolean(value) {
    return value === true || value === "true";
  },

  // Milliseconds as seconds with three decimals.
  seconds(milliseconds) {
    var value = this.number(milliseconds);
    return value === null ? null : Math.round(value) / 1000;
  },

  // The JSON of the tool_parameters attribute, which the events carry when the coding agent logs
  // the tool details (OTEL_LOG_TOOL_DETAILS=1), or an empty object.
  toolParameters(attributes) {
    var parameters = attributes.tool_parameters;
    if (typeof parameters === "string") {
      try {
        parameters = JSON.parse(parameters);
      } catch (error) {
        parameters = null;
      }
    }
    return parameters && typeof parameters === "object" ? parameters : {};
  }
};
