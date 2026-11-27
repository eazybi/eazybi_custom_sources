// The rows of the Claude Code model API requests — the tokens, the cost and the duration of every
// request, and the failed and refused requests — with the model and what the request was made for:
// the query source, the subagent, the skill, the MCP server and the plugin the cost is attributed to.
app.importers.claudeApiRequests = {
  buildRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    row.model_id = dimensions.modelId(events.string(attributes.model));
    row.query_source_id = dimensions.querySourceId(events.string(attributes.query_source));
    row.subagent_id = dimensions.nameId("subagents", attributes.agent_name);
    row.effort_id = dimensions.nameId("efforts", attributes.effort);
    row.speed_id = dimensions.nameId("speeds", attributes.speed);
    row.skill_id = dimensions.nameId("skills", attributes.skill_name);
    row.mcp_server_id = dimensions.nameId("mcp_servers", attributes.mcp_server_name);
    row.plugin_id = dimensions.nameId("plugins", attributes.plugin_name);

    if (event.name === "api_request") {
      row.api_requests = 1;
      row.input_tokens = events.number(attributes.input_tokens);
      row.output_tokens = events.number(attributes.output_tokens);
      row.cache_read_tokens = events.number(attributes.cache_read_tokens);
      row.cache_creation_tokens = events.number(attributes.cache_creation_tokens);
      row.cost_usd = events.number(attributes.cost_usd);
      row.api_duration_seconds = events.seconds(attributes.duration_ms);
    } else if (event.name === "api_error") {
      row.api_errors = 1;
    } else {
      row.api_refusals = 1;
    }
    return row;
  }
};
