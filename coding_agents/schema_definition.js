app.defineSchema((schema) => {
  var dimension = schema.dimension, timeDimension = schema.timeDimension,
      weekDayDimension = schema.weekDayDimension, cube = schema.cube, expr = schema.expr;

  // A dimension of one level whose members are named by their own value — the effort, the skill,
  // the MCP server — with the (none) member for the events without the value.
  function nameDimension(dimensionName, table) {
    dimension(dimensionName, (d) => {
      d.table(table);
      d.level((l) => l.string("name", {key: true, name: true}));
    });
  }

  // The user of the coding agent, identified by the email of the account.
  dimension("User", (d) => {
    d.table("users");
    d.level((l) => {
      l.string("user_key", {key: true});
      l.string("display_name", {name: true});
      l.string("email", {property: "Email"});
    });
  });

  // The coding agent, its client — the CLI, the Desktop app or the VS Code extension — and the terminal
  // it ran in ("non-interactive" for the Agent SDK and headless sessions of Claude Code).
  dimension("Coding Agent", (d) => {
    d.table("coding_agents");
    d.level("Agent", (l) => {
      l.string("agent_key", {key: true});
      l.string("agent_name", {name: true});
    });
    d.level("Client", (l) => {
      l.string("client_key", {key: true});
      l.string("client_name", {name: true});
    });
    d.level("Terminal", (l) => {
      l.string("terminal_key", {key: true});
      l.string("terminal_name", {name: true});
    });
  });

  // The coding agent sessions, which only the Sessions measure counts, so the dimension is hidden. The
  // session id is replaced by a new one when the user clears the conversation.
  dimension("Session", (d) => {
    d.table("sessions");
    d.level((l) => l.string("session_key", {key: true, name: true}));
  }, {visible: false});

  // The git repository the coding agent worked in, named by its owner and name, with (none) for the
  // sessions outside a repository or of a coding agent which does not log it.
  dimension("Repository", (d) => {
    d.table("repositories");
    d.level("Owner", (l) => {
      l.string("owner_key", {key: true});
      l.string("owner_name", {name: true});
    });
    d.level("Repository", (l) => {
      l.string("repository_key", {key: true});
      l.string("name", {name: true});
      l.string("url", {property: "URL"});
    });
  });

  dimension("Model", (d) => {
    d.table("models");
    d.level("Family", (l) => l.string("family", {key: true, name: true}));
    d.level("Model", (l) => {
      l.string("model_key", {key: true});
      l.string("name", {name: true});
    });
  });

  // What a model request was made for: the main conversation thread, a subagent, or an auxiliary
  // request such as a session title or a context compaction.
  dimension("Query Source", (d) => {
    d.table("query_sources");
    d.level("Category", (l) => l.string("category", {key: true, name: true}));
    d.level("Query Source", (l) => l.string("query_source_key", {key: true, name: true}));
  });

  nameDimension("Subagent", "subagents");
  nameDimension("Effort", "efforts");
  nameDimension("Speed", "speeds");
  nameDimension("Skill", "skills");
  nameDimension("MCP Server", "mcp_servers");
  nameDimension("Plugin", "plugins");

  // The built-in tools and the MCP tools. An MCP tool is named by its server and tool when the coding
  // agent logs the tool details, otherwise all of them are the one mcp_tool member.
  dimension("Tool", (d) => {
    d.table("tools");
    d.level("Tool Type", (l) => l.string("tool_type", {key: true, name: true}));
    d.level("Tool", (l) => {
      l.string("tool_key", {key: true});
      l.string("name", {name: true});
    });
  });

  dimension("Tool Status", (d) => {
    d.table("tool_statuses");
    d.level("Status", (l) => l.string("status", {key: true, name: true}));
    d.level("Error Type", (l) => l.string("error_type", {key: true, name: true}));
  });

  // Who decided that a tool may run: the permission configuration, or the user once or for good.
  nameDimension("Decision Source", "decision_sources");

  // The slash command of a user prompt, (none) for a prompt the user wrote.
  nameDimension("Command", "commands");

  // The hour of the day of an event, in the Time dimension time zone.
  dimension("Hour", (d) => {
    d.table("hours");
    d.level((l) => {
      l.integer("hour", {key: true, ordinal: true});
      l.string("name", {name: true, limit: 5});
    });
  });

  timeDimension("Time");
  weekDayDimension("Week Day");

  cube((c) => {
    c.table("api_requests");
    c.annotations({default_measures: ["Cost USD", "API requests"]});

    // One row per model API request, failed request and refused request. The cost of a Codex request is
    // computed from its tokens and the price of its model.
    c.measures((m) => {
      m.integer("api_requests", {name: "API requests"});
      m.integer("api_errors", {name: "API errors"});
      m.integer("api_refusals", {name: "API refusals"});
      m.integer("input_tokens", {name: "Input tokens", formatString: "#,##0"});
      m.integer("output_tokens", {name: "Output tokens", formatString: "#,##0"});
      m.integer("cache_read_tokens", {name: "Cache read tokens", formatString: "#,##0"});
      m.integer("cache_creation_tokens", {name: "Cache creation tokens", formatString: "#,##0"});
      // The reasoning tokens of Codex, which its output tokens include. Claude Code does not log them.
      m.integer("reasoning_tokens", {name: "Reasoning tokens", formatString: "#,##0"});
      m.decimal("cost_usd", {name: "Cost USD", precision: 19, scale: 6, formatString: "#,##0.00"});
      m.decimal("api_duration_seconds", {name: "API duration seconds", precision: 19, scale: 3,
        formatString: "#,##0.00"});
      // The model requests with a duration, for its average: Codex does not log the duration of a request.
      m.integerExpression(expr.caseNotNull("api_duration_seconds", "api_requests"),
        {name: "API requests with duration", visible: false});
      // The sessions and the users which made model requests, counted once each.
      m.integerExpression(expr.caseNotNull("api_requests", "session_id"),
        {name: "Sessions", aggregator: "distinct-count"});
      m.integerExpression(expr.caseNotNull("api_requests", "user_id"),
        {name: "Users", aggregator: "distinct-count"});
    });

    // One row per tool call result, and per tool call which the permission decision rejected.
    c.measures("Tool calls", (m) => {
      m.table("tool_calls");
      m.integer("tool_calls", {name: "Tool calls"});
      m.integer("tool_calls_succeeded", {name: "Tool calls succeeded"});
      m.integer("tool_calls_failed", {name: "Tool calls failed"});
      m.integer("tool_calls_rejected", {name: "Tool calls rejected"});
      m.decimal("tool_duration_seconds", {name: "Tool duration seconds", precision: 19, scale: 3,
        formatString: "#,##0.00"});
      m.integer("tool_input_bytes", {name: "Tool input size", limit: 8, formatString: "BytesFormatter"});
      m.integer("tool_result_bytes", {name: "Tool result size", limit: 8, formatString: "BytesFormatter"});
    });

    // One row per user prompt and per assistant response.
    c.measures("Messages", (m) => {
      m.table("messages");
      m.integer("user_prompts", {name: "User prompts"});
      m.integer("slash_commands", {name: "Slash commands"});
      m.integer("prompt_characters", {name: "Prompt characters", formatString: "#,##0"});
      m.integer("assistant_responses", {name: "Assistant responses"});
      m.integer("response_characters", {name: "Response characters", formatString: "#,##0"});
    });

    // One row per subagent run, context compaction and skill activation.
    c.measures("Agent events", (m) => {
      m.table("agent_events");
      m.integer("subagent_runs", {name: "Subagent runs"});
      m.decimal("subagent_duration_seconds", {name: "Subagent duration seconds", precision: 19, scale: 3,
        formatString: "#,##0.00"});
      m.integer("subagent_tokens", {name: "Subagent tokens", limit: 8, formatString: "#,##0"});
      m.integer("subagent_tool_uses", {name: "Subagent tool uses"});
      m.integer("compactions", {name: "Compactions"});
      m.decimal("compaction_duration_seconds", {name: "Compaction duration seconds", precision: 19,
        scale: 3, formatString: "#,##0.00"});
      m.integer("tokens_before_compaction", {name: "Tokens before compaction", limit: 8,
        formatString: "#,##0"});
      m.integer("tokens_after_compaction", {name: "Tokens after compaction", limit: 8,
        formatString: "#,##0"});
      m.integer("skill_activations", {name: "Skill activations"});
    });

    c.timeDimensionCalculatedMembers();

    c.calculatedMember("Total tokens", {
      formula: `
        [Measures].[Input tokens] + [Measures].[Output tokens] +
        [Measures].[Cache read tokens] + [Measures].[Cache creation tokens]`,
      formatString: "#,##0"
    });
    // The share of the prompt tokens which were read from the prompt cache.
    c.calculatedMember("Cache hit rate", {
      formula: `
        CASE WHEN [Measures].[Input tokens] + [Measures].[Cache read tokens] +
                  [Measures].[Cache creation tokens] > 0 THEN
          [Measures].[Cache read tokens] / ([Measures].[Input tokens] +
            [Measures].[Cache read tokens] + [Measures].[Cache creation tokens])
        END`,
      formatString: "#0.00%"
    });
    c.calculatedMember("Average cost per API request", {
      formula: `
        CASE WHEN [Measures].[API requests] > 0 THEN
          [Measures].[Cost USD] / [Measures].[API requests]
        END`,
      formatString: "#,##0.0000"
    });
    c.calculatedMember("Cost per session", {
      formula: `
        CASE WHEN [Measures].[Sessions] > 0 THEN
          [Measures].[Cost USD] / [Measures].[Sessions]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("Cost per user prompt", {
      formula: `
        CASE WHEN [Measures].[User prompts] > 0 THEN
          [Measures].[Cost USD] / [Measures].[User prompts]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("Cost per user", {
      formula: `
        CASE WHEN [Measures].[Users] > 0 THEN
          [Measures].[Cost USD] / [Measures].[Users]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("User prompts per session", {
      formula: `
        CASE WHEN [Measures].[Sessions] > 0 THEN
          [Measures].[User prompts] / [Measures].[Sessions]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("Average API duration seconds", {
      formula: `
        CASE WHEN [Measures].[API requests with duration] > 0 THEN
          [Measures].[API duration seconds] / [Measures].[API requests with duration]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("Average tool duration seconds", {
      formula: `
        CASE WHEN [Measures].[Tool calls] > 0 THEN
          [Measures].[Tool duration seconds] / [Measures].[Tool calls]
        END`,
      formatString: "#,##0.00"
    });
    c.calculatedMember("Tool failure rate", {
      formula: `
        CASE WHEN [Measures].[Tool calls] > 0 THEN
          [Measures].[Tool calls failed] / [Measures].[Tool calls]
        END`,
      formatString: "#0.00%"
    });
    // The share of the requested tool calls — the ones that ran and the rejected ones — which the
    // permission decision rejected.
    c.calculatedMember("Tool rejection rate", {
      formula: `
        CASE WHEN [Measures].[Tool calls] + [Measures].[Tool calls rejected] > 0 THEN
          [Measures].[Tool calls rejected] /
            ([Measures].[Tool calls] + [Measures].[Tool calls rejected])
        END`,
      formatString: "#0.00%"
    });
  });
});
