// The rows of the Claude Code tool calls — one per tool result, succeeded or failed — and of the tool
// calls which the permission decision rejected, so that they never ran and have no result.
app.importers.claudeToolCalls = {
  buildRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    // The MCP server and tool of an MCP tool call are in the tool parameters, when the coding agent
    // logs the tool details and the event store keeps them.
    var parameters = events.toolParameters(attributes);
    row.tool_id = dimensions.toolId(events.string(attributes.tool_name), parameters);
    row.mcp_server_id = dimensions.nameId("mcp_servers", parameters.mcp_server_name);

    if (event.name === "tool_decision") {
      // Only the rejections are requested, but a log query of the user may answer the others too.
      if (attributes.decision !== "reject") return null;
      row.tool_status_id = dimensions.toolStatusId("Rejected", null);
      row.decision_source_id = dimensions.nameId("decision_sources", attributes.source);
      row.tool_calls_rejected = 1;
      return row;
    }

    var succeeded = events.boolean(attributes.success);
    row.tool_status_id = dimensions.toolStatusId(succeeded ? "Succeeded" : "Failed",
      succeeded ? null : events.string(attributes.error_type));
    row.decision_source_id = dimensions.nameId("decision_sources", attributes.decision_source);
    row.tool_calls = 1;
    row.tool_calls_succeeded = succeeded ? 1 : null;
    row.tool_calls_failed = succeeded ? null : 1;
    row.tool_duration_seconds = events.seconds(attributes.duration_ms);
    row.tool_input_bytes = events.number(attributes.tool_input_size_bytes);
    row.tool_result_bytes = events.number(attributes.tool_result_size_bytes);
    return row;
  }
};
