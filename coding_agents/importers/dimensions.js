// The dimension members of the events. Every fact row carries the dimensions of its event — the time,
// the hour, the user, the coding agent, the session and the repository — and the fact importers add
// the dimensions of their own measure group.
app.importers.dimensions = {
  NONE: "(none)",
  UNKNOWN_USER: "(unknown)",

  // The foreign keys of the dimensions which every event has, on a new fact row of the event.
  commonRow(event, sourceName) {
    var users = app.importers.users;
    var user = users.userOf(event);
    var userId = this.userId(user);
    return {
      _source_id: event.id,
      _source_name: sourceName,
      time_id: dwh.lookupTimeId(event.timestamp, "event timestamp"),
      hour_id: this.hourId(event.timestamp),
      user_id: userId,
      coding_agent_id: this.codingAgentId(event),
      session_id: this.sessionId(event.sessionId),
      repository_id: this.repositoryId(this.repository(event))
    };
  },

  // The git repository of the origin remote of the working directory, which Claude Code logs with
  // OTEL_METRICS_INCLUDE_REPOSITORY=true (vcs.provider_name github, vcs.owner_name example,
  // vcs.repository_name web-app), or null.
  repository(event) {
    var events = app.importers.events, attributes = event.attributes;
    var name = events.string(attributes.vcs_repository_name);
    if (!name) return null;
    var provider = events.string(attributes.vcs_provider_name) || this.NONE;
    var owner = events.string(attributes.vcs_owner_name) || this.NONE;
    return {
      ownerKey: `${provider}/${owner}`,
      ownerName: owner,
      key: `${provider}/${owner}/${name}`,
      name: owner === this.NONE ? name : `${owner}/${name}`,
      url: events.string(attributes.vcs_repository_url_full)
    };
  },

  repositoryId(repository) {
    if (!repository) {
      return dwh.dimensions.repositories.createAndLookupId({owner_key: this.NONE, repository_key: this.NONE},
        {owner_name: this.NONE, name: this.NONE});
    }
    return dwh.dimensions.repositories.createAndLookupId(
      {owner_key: repository.ownerKey, repository_key: repository.key},
      {owner_name: repository.ownerName, name: repository.name, url: repository.url});
  },

  userId(user) {
    if (!user) {
      return dwh.dimensions.users.createAndLookupId({user_key: this.UNKNOWN_USER},
        {display_name: "(unknown user)"});
    }
    return dwh.dimensions.users.createAndLookupId({user_key: user.key}, () => ({
      display_name: app.importers.users.displayName(user),
      email: user.email
    }));
  },

  codingAgentId(event) {
    var mapping = app.importers.mapping;
    var client = event.client || this.NONE;
    var terminal = event.terminal || this.NONE;
    return dwh.dimensions.coding_agents.createAndLookupId(
      {agent_key: event.agent, client_key: client, terminal_key: terminal}, () => ({
        agent_name: mapping.AGENTS[event.agent] || event.agent,
        client_name: mapping.CLIENTS[client] || client,
        terminal_name: terminal
      }));
  },

  // An event of no known session has no session member, so that the Sessions measure counts only the
  // real sessions.
  sessionId(sessionId) {
    if (!sessionId) return null;
    return dwh.dimensions.sessions.lookupOrCreateId({session_key: sessionId});
  },

  // The hour of the day of the event in the Time dimension time zone, the same conversion the Time
  // member of the row is looked up with.
  hourId(timestamp) {
    var localTime = dwh.datetimeValue(timestamp, "event timestamp");
    var hour = localTime ? parseInt(String(localTime).substring(11, 13), 10) : NaN;
    if (isNaN(hour)) return null;
    return dwh.dimensions.hours.createAndLookupId({hour: hour}, {name: hour < 10 ? `0${hour}` : String(hour)});
  },

  modelId(model) {
    var mapping = app.importers.mapping;
    if (!model) return dwh.dimensions.models.createAndLookupId({family: this.NONE, model_key: this.NONE}, {name: this.NONE});
    return dwh.dimensions.models.createAndLookupId(
      {family: mapping.modelFamily(model), model_key: model}, {name: mapping.modelName(model)});
  },

  querySourceId(querySource) {
    return dwh.dimensions.query_sources.createAndLookupId({
      category: app.importers.mapping.querySourceCategory(querySource),
      query_source_key: querySource || this.NONE
    });
  },

  toolId(toolName, parameters) {
    var name = toolName || this.NONE;
    var isMcp = name === "mcp_tool" || /^mcp__/.test(name);
    var key = name, displayName = name;
    if (isMcp && parameters.mcp_server_name && parameters.mcp_tool_name) {
      key = `mcp__${parameters.mcp_server_name}__${parameters.mcp_tool_name}`;
      displayName = `${parameters.mcp_server_name}: ${parameters.mcp_tool_name}`;
    }
    return dwh.dimensions.tools.createAndLookupId({tool_type: isMcp ? "MCP" : "Built-in", tool_key: key},
      {name: displayName});
  },

  toolStatusId(status, errorType) {
    return dwh.dimensions.tool_statuses.createAndLookupId({status: status, error_type: errorType || this.NONE});
  },

  // A member of the single level dimensions which are named by the value itself — the effort, the
  // skill, the MCP server — or the (none) member of the events without the value.
  nameId(table, value) {
    var name = app.importers.events.string(value) || this.NONE;
    return dwh.dimensions[table].createAndLookupId({name: name});
  },

  // Called once at the end of the import, when every member of the import is stored.
  updateDuplicateNames() {
    dwh.dimensions.users.updateDuplicateNames({nameColumn: "display_name", addColumn: "user_key"});
  }
};
