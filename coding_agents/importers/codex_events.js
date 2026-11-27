// The rows of the Codex events: the model responses with their tokens, the tool calls and the rejected
// tool calls, and the user prompts. Codex logs the tokens of a response but not its cost, so the cost is
// computed with the prices of app.importers.modelPrices.
app.importers.codexEvents = {
  buildRow(event, row) {
    if (event.name === "sse_event") return this.responseRow(event, row);
    if (event.name === "tool_result") return this.toolResultRow(event, row);
    if (event.name === "tool_decision") return this.toolDecisionRow(event, row);
    return this.userPromptRow(event, row);
  },

  // A completed model response (sse_event response.completed) is a model request, a failed one an API
  // error. The input tokens of Codex include the cached ones, which the cube counts as the cache read
  // tokens, and the output tokens include the reasoning ones. The short warm-up requests which Codex
  // makes when a session starts are model requests too.
  responseRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    var model = events.string(attributes.model), serviceTier = events.string(attributes.service_tier);
    row.model_id = dimensions.modelId(model);
    row.query_source_id = dimensions.querySourceId(null);
    row.subagent_id = dimensions.nameId("subagents", null);
    row.effort_id = dimensions.nameId("efforts", attributes.model_reasoning_effort);
    row.speed_id = dimensions.nameId("speeds", serviceTier);
    row.skill_id = dimensions.nameId("skills", null);
    row.mcp_server_id = dimensions.nameId("mcp_servers", null);
    row.plugin_id = dimensions.nameId("plugins", null);

    if (attributes.event_kind !== "response.completed") {
      row.api_errors = 1;
      return row;
    }
    var input = events.number(attributes.input_token_count) || 0;
    var cachedInput = events.number(attributes.cached_token_count) || 0;
    var cacheWrite = events.number(attributes.cache_write_token_count) || 0;
    var tokens = {input: Math.max(0, input - cachedInput - cacheWrite), cachedInput: cachedInput,
                  cacheWrite: cacheWrite, output: events.number(attributes.output_token_count) || 0};
    row.api_requests = 1;
    row.input_tokens = tokens.input;
    row.output_tokens = tokens.output;
    row.cache_read_tokens = cachedInput;
    row.cache_creation_tokens = cacheWrite;
    row.reasoning_tokens = events.number(attributes.reasoning_token_count);
    row.cost_usd = app.importers.modelPrices.cost(model, serviceTier, tokens);
    return row;
  },

  // A tool which the model calls from a code mode script is logged twice: as the exec tool call of the
  // script, and as the tool which the script called (exec_command, apply_patch). Only the called tool
  // is a row, the same tool call which Codex logs without the code mode. An MCP tool named exec is a
  // tool call of its own. A successful tool call of a shell command which exits with an error is a
  // succeeded tool call, as Codex logs it.
  toolResultRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    var toolName = events.string(attributes.tool_name), mcpServer = events.string(attributes.mcp_server);
    if (toolName === "exec" && !mcpServer) return null;
    this.addTool(row, toolName, mcpServer);
    var succeeded = events.boolean(attributes.success);
    row.tool_status_id = dimensions.toolStatusId(succeeded ? "Succeeded" : "Failed", null);
    row.decision_source_id = dimensions.nameId("decision_sources", null);
    row.tool_calls = 1;
    row.tool_calls_succeeded = succeeded ? 1 : null;
    row.tool_calls_failed = succeeded ? null : 1;
    row.tool_duration_seconds = events.seconds(attributes.duration_ms);
    return row;
  },

  // Only the decisions which did not approve the tool call are requested (denied, abort, timed_out),
  // but a log query of the user may answer the others too. The decision source is Config or User.
  toolDecisionRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    var decision = events.string(attributes.decision) || "";
    if (/^approved/.test(decision)) return null;
    this.addTool(row, events.string(attributes.tool_name), events.string(attributes.mcp_server));
    row.tool_status_id = dimensions.toolStatusId("Rejected", null);
    row.decision_source_id = dimensions.nameId("decision_sources", attributes.source);
    row.tool_calls_rejected = 1;
    return row;
  },

  // The text of a prompt is redacted unless Codex logs it, so only its length is imported.
  userPromptRow(event, row) {
    var dimensions = app.importers.dimensions;
    row.command_id = dimensions.nameId("commands", null);
    row.user_prompts = 1;
    row.prompt_characters = app.importers.events.number(event.attributes.prompt_length);
    return row;
  },

  // The tool and the MCP server of a tool call. An MCP tool names its server with the mcp_server
  // attribute, and is the same tool member as the MCP tool of Claude Code.
  addTool(row, toolName, mcpServer) {
    var dimensions = app.importers.dimensions;
    if (mcpServer && toolName) {
      var tool = toolName.indexOf(`mcp__${mcpServer}__`) === 0 ? toolName.substring(mcpServer.length + 7) : toolName;
      row.tool_id = dimensions.toolId(`mcp__${mcpServer}__${tool}`, {mcp_server_name: mcpServer, mcp_tool_name: tool});
    } else {
      row.tool_id = dimensions.toolId(toolName, {});
    }
    row.mcp_server_id = dimensions.nameId("mcp_servers", mcpServer);
  }
};
