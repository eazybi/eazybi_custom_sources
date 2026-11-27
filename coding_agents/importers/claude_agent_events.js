// The rows of what Claude Code did besides the requests and the tool calls: the subagent runs, the
// context compactions and the skill activations.
app.importers.claudeAgentEvents = {
  buildRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    if (event.name === "subagent_completed") {
      row.model_id = dimensions.modelId(events.string(attributes.final_model) || events.string(attributes.model));
      row.subagent_id = dimensions.nameId("subagents", attributes.agent_type);
      row.subagent_runs = 1;
      row.subagent_duration_seconds = events.seconds(attributes.duration_ms);
      row.subagent_tokens = events.number(attributes.total_tokens);
      row.subagent_tool_uses = events.number(attributes.total_tool_uses);
    } else if (event.name === "compaction") {
      row.compactions = 1;
      row.compaction_duration_seconds = events.seconds(attributes.duration_ms);
      row.tokens_before_compaction = events.number(attributes.pre_tokens);
      row.tokens_after_compaction = events.number(attributes.post_tokens);
    } else {
      row.skill_id = dimensions.nameId("skills", attributes.skill_name);
      row.skill_activations = 1;
    }
    return row;
  }
};
