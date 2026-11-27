// Writes the fact rows of the events of one import window. Every event is the import scope of its
// own row — the line id and the event type — so an event which a later import reads again (the
// overlap of two imports) replaces its row instead of adding one.
app.importers.facts = {
  // The rows of one importRows call, at most 10000.
  BATCH_SIZE: 5000,

  // The measure group, the row importer and the source name of the rows of each event of each coding
  // agent.
  EVENTS: {
    claude_code: {
      api_request: {table: "api_requests", importer: "claudeApiRequests", sourceName: "api request"},
      api_error: {table: "api_requests", importer: "claudeApiRequests", sourceName: "api error"},
      api_refusal: {table: "api_requests", importer: "claudeApiRequests", sourceName: "api refusal"},
      tool_result: {table: "tool_calls", importer: "claudeToolCalls", sourceName: "tool result"},
      tool_decision: {table: "tool_calls", importer: "claudeToolCalls", sourceName: "tool decision"},
      user_prompt: {table: "messages", importer: "claudeMessages", sourceName: "user prompt"},
      assistant_response: {table: "messages", importer: "claudeMessages", sourceName: "assistant response"},
      subagent_completed: {table: "agent_events", importer: "claudeAgentEvents", sourceName: "subagent"},
      compaction: {table: "agent_events", importer: "claudeAgentEvents", sourceName: "compaction"},
      skill_activated: {table: "agent_events", importer: "claudeAgentEvents", sourceName: "skill activation"}
    },
    codex: {
      sse_event: {table: "api_requests", importer: "codexEvents", sourceName: "codex response"},
      tool_result: {table: "tool_calls", importer: "codexEvents", sourceName: "codex tool result"},
      tool_decision: {table: "tool_calls", importer: "codexEvents", sourceName: "codex tool decision"},
      user_prompt: {table: "messages", importer: "codexEvents", sourceName: "codex user prompt"}
    }
  },

  // Returns the number of imported rows.
  importAll(events) {
    var rowsByTable = {};
    events.forEach((event) => {
      var target = (this.EVENTS[event.agent] || {})[event.name];
      if (!target) return;
      var row = app.importers[target.importer].buildRow(event,
        app.importers.dimensions.commonRow(event, target.sourceName));
      if (!row) return;
      (rowsByTable[target.table] = rowsByTable[target.table] || []).push(row);
    });

    var count = 0;
    _.each(rowsByTable, (rows, table) => {
      for (let start = 0; start < rows.length; start += this.BATCH_SIZE) {
        dwh.measures[table].importRows(rows.slice(start, start + this.BATCH_SIZE));
      }
      count += rows.length;
    });
    return count;
  }
};
