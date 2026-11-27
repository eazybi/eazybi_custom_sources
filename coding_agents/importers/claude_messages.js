// The rows of the Claude Code conversation messages: the prompts the user wrote (a slash command is a
// prompt too) and the responses of the assistant. Their texts are redacted unless Claude Code logs
// them, so only their lengths are imported.
app.importers.claudeMessages = {
  buildRow(event, row) {
    var attributes = event.attributes, events = app.importers.events, dimensions = app.importers.dimensions;
    if (event.name === "user_prompt") {
      var command = events.string(attributes.command_name);
      row.command_id = dimensions.nameId("commands", command && `/${command.replace(/^\//, "")}`);
      row.user_prompts = 1;
      row.slash_commands = command ? 1 : null;
      row.prompt_characters = events.number(attributes.prompt_length);
    } else {
      row.model_id = dimensions.modelId(events.string(attributes.model));
      row.query_source_id = dimensions.querySourceId(events.string(attributes.query_source));
      row.assistant_responses = 1;
      row.response_characters = events.number(attributes.response_length);
    }
    return row;
  }
};
