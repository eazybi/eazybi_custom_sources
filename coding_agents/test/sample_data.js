// The sample data of the Coding Agents sample reports: the engineering team of an invented software
// company, whose ten developers work with Claude Code and Codex in seven GitHub repositories, and
// about five months of their OpenTelemetry events in Loki. The team adopts the coding agents one
// developer after another, so the usage grows over the months; Codex arrives three months ago. Each
// developer has an own mix of coding agents, clients, models and repositories, works mostly on
// weekdays during the office hours, and a nightly codex exec job runs in the data pipeline. Every
// name, email address and repository is invented.
//
// The importer reads the events of every UTC day in parts of two hours, each queried by its end and
// its length. The import starts at the Import from date, so the end of every part of a past day is
// known, and the lines of each part are mocked by it. Today's part ends depend on the time of the
// import and are answered with no lines, so the events end yesterday and none lies in the future.
sample.seed(5);

const HISTORY_DAYS = 150;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// The length of one queried part of a day, PART_MS of app.api.
const PART_MS = 2 * HOUR_MS;
const QUERY_RANGE_PATH = "/api/datasources/proxy/uid/loki/loki/api/v1/query_range";
const ORGANIZATION = "fernquill-labs";

var TODAY_MS = Date.parse(`${sample.today()}T00:00:00Z`);

mock.sourceParams({grafana_url: "https://grafana.example.com", api_token: "sample", datasource_uid: "loki",
                   log_selector: "{service_name=~\"claude-code.*|codex.*\"}"});
mock.extraOptions({import_from: sample.daysAgo(HISTORY_DAYS), time_dimension_time_zone: "UTC"});
mock.get("/api/org", {json: {id: 1, name: "Main Org."}});
// Today's parts, and any other request of the events, answer no lines. The parts of the past days
// are mocked after it, and the last matching mock answers a request.
mock.get(QUERY_RANGE_PATH, {json: {status: "success", data: {resultType: "streams", result: []}}});

// USD per 1M tokens of the Claude models — input, output, cache write and cache read — which Claude
// Code logs as the cost of every request. The Fast mode of Opus costs twice as much.
var CLAUDE_PRICES = {
  "claude-fable-5-2": [8, 40, 10, 0.2],
  "claude-opus-5-5": [4, 20, 5, 0.2],
  "claude-sonnet-5-5": [2, 10, 2.5, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.125, 0.01]
};

var REPOSITORIES = ["web-app", "mobile-app", "api-gateway", "billing-service", "data-pipeline", "infra",
                    "design-system"];

// The developers: since how many days ago they use the coding agents, their sessions on a working
// day, their coding agent clients (Codex only since codexSince days ago), the models of their main
// conversation and their effort, their terminal, their repositories and the hour their day starts.
var DEVELOPERS = [
  {name: "nora.lindqvist", since: 150, sessions: 3.1, codexSince: 0, terminal: "iTerm.app", startHour: 8,
   clients: [["claude-cli", 95], ["claude-desktop", 5]],
   models: [["claude-opus-5-5", 75], ["claude-fable-5-2", 25]], efforts: [["high", 50], ["xhigh", 50]],
   fast: 0.15, repositories: [["web-app", 45], ["design-system", 30], ["api-gateway", 25]]},
  {name: "tomas.reyes", since: 148, sessions: 2.5, codexSince: 0, terminal: "vscode", startHour: 9,
   clients: [["claude-cli", 100]],
   models: [["claude-opus-5-5", 90], ["claude-sonnet-5-5", 10]], efforts: [["high", 80], ["medium", 20]],
   fast: 0, repositories: [["api-gateway", 55], ["billing-service", 45]]},
  {name: "priya.natarajan", since: 138, sessions: 2.1, codexSince: 95, terminal: "ghostty", startHour: 8,
   clients: [["claude-cli", 75], ["codex-vscode", 25]],
   models: [["claude-sonnet-5-5", 70], ["claude-opus-5-5", 30]], efforts: [["medium", 60], ["high", 40]],
   fast: 0, repositories: [["mobile-app", 70], ["design-system", 30]]},
  {name: "lukas.brenner", since: 126, sessions: 1.7, codexSince: 0, terminal: "iTerm.app", startHour: 10,
   clients: [["claude-cli", 100]],
   models: [["claude-opus-5-5", 100]], efforts: [["high", 100]],
   fast: 0, repositories: [["infra", 60], ["data-pipeline", 40]]},
  {name: "elena.marchetti", since: 115, sessions: 1.7, codexSince: 0, terminal: "Apple_Terminal", startHour: 8,
   clients: [["claude-desktop", 70], ["claude-cli", 30]],
   models: [["claude-sonnet-5-5", 60], ["claude-opus-5-5", 40]], efforts: [["medium", 100]],
   fast: 0, repositories: [["web-app", 50], ["billing-service", 50]]},
  {name: "samuel.okoro", since: 100, sessions: 2.5, codexSince: 92, terminal: "WezTerm/20240203", startHour: 9,
   clients: [["codex-tui", 60], ["claude-cli", 40]],
   models: [["claude-opus-5-5", 100]], efforts: [["high", 100]],
   fast: 0, repositories: [["api-gateway", 40], ["web-app", 35], ["mobile-app", 25]]},
  {name: "hana.sato", since: 84, sessions: 1.7, codexSince: 0, terminal: "vscode", startHour: 9,
   clients: [["claude-cli", 100]],
   models: [["claude-sonnet-5-5", 85], ["claude-opus-5-5", 15]], efforts: [["medium", 70], ["low", 30]],
   fast: 0, repositories: [["mobile-app", 60], ["web-app", 40]]},
  {name: "diego.alvarez", since: 66, sessions: 1.4, codexSince: 66, terminal: "iTerm.app/3.6.6", startHour: 10,
   clients: [["claude-cli", 55], ["codex-tui", 45]],
   models: [["claude-opus-5-5", 100]], efforts: [["high", 100]],
   fast: 0, repositories: [["data-pipeline", 70], ["infra", 30]]},
  {name: "aisha.rahman", since: 45, sessions: 1.7, codexSince: 45, terminal: "vscode", startHour: 8,
   clients: [["codex-vscode", 50], ["claude-cli", 50]],
   models: [["claude-opus-5-5", 60], ["claude-sonnet-5-5", 40]], efforts: [["high", 50], ["medium", 50]],
   fast: 0, repositories: [["billing-service", 60], ["api-gateway", 40]]},
  {name: "felix.wagner", since: 28, sessions: 1.1, codexSince: 0, terminal: "ghostty", startHour: 9,
   clients: [["claude-cli", 100]],
   models: [["claude-sonnet-5-5", 100]], efforts: [["medium", 100]],
   fast: 0, repositories: [["web-app", 50], ["design-system", 50]]}
].map((developer) => Object.assign(developer, {
  email: `${developer.name}@${ORGANIZATION}.example`,
  accountUuid: sample.uuid(),
  // The anonymous id of the Claude Code installation, a hex hash.
  installationId: (sample.uuid() + sample.uuid()).replace(/-/g, "")
}));

var NIGHTLY_JOB_DEVELOPER = _.find(DEVELOPERS, (developer) => developer.name === "diego.alvarez");

// The lines of each queried part, by the end of the part.
var linesByPartEnd = {};
var lineCount = 0;

// A Loki line of the event at `ms`: the stream labels are the kept labels of the events query, and the
// nanosecond time has random digits after the millisecond, so that no two lines have the same time.
// A session of yesterday evening which goes on past midnight ends at midnight: today's parts answer no
// lines.
function emit(ms, text, labels) {
  if (ms >= TODAY_MS) return;
  var dayStartMs = ms - ms % DAY_MS;
  var partEnd = new Date(dayStartMs + (Math.floor((ms - dayStartMs) / PART_MS) + 1) * PART_MS).toISOString();
  var nanoseconds = `${ms}${String(1000000 + sample.integer(0, 999999)).substring(1)}`;
  (linesByPartEnd[partEnd] = linesByPartEnd[partEnd] || []).push({stream: labels, values: [[nanoseconds, text]]});
  lineCount++;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function seconds(from, to) {
  return sample.integer(from * SECOND_MS, to * SECOND_MS);
}

function cost(model, speed, tokens) {
  var prices = CLAUDE_PRICES[model];
  var usd = (tokens.input * prices[0] + tokens.output * prices[1] + tokens.cacheCreation * prices[2] +
             tokens.cacheRead * prices[3]) / 1000000;
  return (speed === "fast" ? usd * 2 : usd).toFixed(6);
}

// The built-in tools of Claude Code, how often they are called, how long they run and how often they
// fail, and the MCP tools of the team.
var CLAUDE_TOOLS = [
  ["Read", 28], ["Bash", 21], ["Edit", 17], ["Grep", 10], ["Glob", 6], ["Write", 5], ["TodoWrite", 4],
  ["WebFetch", 2], ["WebSearch", 1], ["mcp", 6]
];
var TOOL_PROFILES = {
  Read: {duration: [0.01, 0.2], failure: 0.02, input: [60, 200], result: [800, 40000]},
  Bash: {duration: [0.3, 45], failure: 0.09, input: [40, 600], result: [100, 20000]},
  Edit: {duration: [0.05, 0.4], failure: 0.05, input: [200, 4000], result: [100, 600]},
  Grep: {duration: [0.1, 1.2], failure: 0.01, input: [50, 200], result: [100, 12000]},
  Glob: {duration: [0.05, 0.6], failure: 0.01, input: [40, 120], result: [100, 4000]},
  Write: {duration: [0.05, 0.3], failure: 0.02, input: [500, 12000], result: [80, 200]},
  TodoWrite: {duration: [0.01, 0.05], failure: 0, input: [300, 1500], result: [60, 200]},
  WebFetch: {duration: [1, 9], failure: 0.08, input: [80, 300], result: [2000, 30000]},
  WebSearch: {duration: [2, 8], failure: 0.03, input: [60, 200], result: [3000, 12000]},
  mcp: {duration: [0.4, 6], failure: 0.06, input: [60, 800], result: [400, 16000]}
};
var MCP_TOOLS = [
  [["github", "get_pull_request"], 30], [["github", "list_issues"], 20], [["github", "create_pull_request"], 10],
  [["postgres", "query"], 25], [["playwright", "browser_navigate"], 10], [["playwright", "browser_snapshot"], 5]
];
var DECISION_SOURCES = [["config", 78], ["user_permanent", 12], ["user_temporary", 10]];
var SLASH_COMMANDS = [["commit", 35], ["review", 20], ["clear", 20], ["compact", 10], ["init", 5], ["model", 10]];
var SKILLS = ["code-review", "frontend-design", "release-notes", "sql-migrations"];

// The prompts of a session, and the model requests (steps) of a prompt.
var PROMPT_COUNTS = [[1, 14], [2, 16], [3, 16], [4, 13], [5, 10], [6, 9], [8, 9], [10, 7], [14, 6]];
var STEP_COUNTS = [[1, 18], [2, 24], [3, 20], [4, 14], [6, 12], [9, 8], [12, 4]];

// The events of one Claude Code session from `startMs`.
function claudeSession(developer, client, startMs) {
  var desktop = client === "claude-desktop";
  var repository = sample.chance(0.05) ? null : sample.pickWeighted(developer.repositories);
  var base = {
    service_name: desktop ? "claude-code-desktop" : "claude-code",
    session_id: sample.uuid(),
    terminal_type: desktop ? "non-interactive" : developer.terminal,
    user_email: developer.email,
    user_account_uuid: developer.accountUuid,
    user_id: developer.installationId
  };
  if (repository) {
    Object.assign(base, {vcs_provider_name: "github", vcs_owner_name: ORGANIZATION,
      vcs_repository_name: repository, vcs_repository_url_full: `https://github.com/${ORGANIZATION}/${repository}`});
  }
  var model = sample.pickWeighted(developer.models);
  var effort = sample.pickWeighted(developer.efforts);
  var speed = sample.chance(developer.fast) ? "fast" : "normal";
  var mainSource = desktop ? "sdk" : "repl_main_thread";
  var sequence = 0, t = startMs;
  var context = sample.integer(22000, 40000);

  function event(name, attributes) {
    sequence++;
    emit(t, `claude_code.${name}`, Object.assign({}, base, attributes,
      {event_name: name, event_sequence: String(sequence), event_timestamp: iso(t)}));
  }

  // A model request with the context of the conversation read from the prompt cache, and the new part
  // of it written to the cache.
  function apiRequest(requestModel, querySource, options) {
    var requestContext = options.context, output = sample.integer(options.output[0], options.output[1]);
    var tokens = {input: sample.integer(3, 60), output: output, cacheRead: requestContext,
                  cacheCreation: sample.integer(options.written[0], options.written[1])};
    var duration = sample.integer(1500, 4000) + Math.round(output * sample.integer(12, 25));
    if (sample.chance(0.006)) {
      event("api_error", {model: requestModel, query_source: querySource, effort: effort, speed: speed,
                          duration_ms: String(sample.integer(5000, 60000))});
      t += seconds(2, 10);
    }
    var attributes = {
      model: requestModel, query_source: querySource, effort: effort, speed: options.speed || "normal",
      input_tokens: String(tokens.input), output_tokens: String(tokens.output),
      cache_read_tokens: String(tokens.cacheRead), cache_creation_tokens: String(tokens.cacheCreation),
      cost_usd: cost(requestModel, options.speed, tokens), duration_ms: String(duration)
    };
    if (options.agentName) attributes.agent_name = options.agentName;
    if (options.skill) attributes.skill_name = options.skill;
    t += duration;
    event("api_request", attributes);
    return tokens;
  }

  function toolCall(toolName) {
    var profile = TOOL_PROFILES[toolName];
    var attributes = {tool_name: toolName};
    if (toolName === "mcp") {
      var mcpTool = sample.pickWeighted(MCP_TOOLS);
      attributes.tool_name = "mcp_tool";
      attributes.tool_parameters = JSON.stringify({mcp_server_name: mcpTool[0], mcp_tool_name: mcpTool[1]});
    }
    if (/^(Bash|Edit|Write|mcp)$/.test(toolName) && sample.chance(0.03)) {
      t += seconds(2, 20);
      event("tool_decision", {tool_name: attributes.tool_name, tool_parameters: attributes.tool_parameters,
                              decision: "reject", source: "user_reject"});
      return;
    }
    var duration = sample.integer(profile.duration[0] * SECOND_MS, profile.duration[1] * SECOND_MS);
    var succeeded = !sample.chance(profile.failure);
    t += duration;
    Object.assign(attributes, {
      success: String(succeeded), duration_ms: String(duration),
      decision_source: sample.pickWeighted(DECISION_SOURCES),
      tool_input_size_bytes: String(sample.integer(profile.input[0], profile.input[1])),
      tool_result_size_bytes: String(sample.integer(profile.result[0], profile.result[1]))
    });
    if (!succeeded && toolName === "mcp") attributes.error_type = "McpToolCallError";
    event("tool_result", attributes);
  }

  // A subagent which explores the code with its own model requests and tool calls.
  function subagent(agentType, agentModel) {
    var subagentStart = t, steps = sample.integer(3, 9), subagentContext = sample.integer(8000, 14000);
    var totalTokens = 0, toolUses = 0;
    for (let step = 0; step < steps; step++) {
      let tokens = apiRequest(agentModel, `agent:builtin:${agentType}`,
        {context: subagentContext, output: [80, 900], written: [1500, 9000], agentName: agentType});
      subagentContext += tokens.cacheCreation;
      totalTokens += tokens.input + tokens.output + tokens.cacheRead + tokens.cacheCreation;
      let calls = sample.integer(1, 3);
      for (let call = 0; call < calls; call++) {
        toolCall(sample.pickWeighted([["Read", 50], ["Grep", 30], ["Glob", 20]]));
        toolUses++;
      }
    }
    event("subagent_completed", {agent_type: agentType, model: agentModel, final_model: agentModel,
      duration_ms: String(t - subagentStart), total_tokens: String(totalTokens), total_tool_uses: String(toolUses)});
  }

  apiRequest("claude-haiku-5-5", "generate_session_title", {context: 0, output: [8, 20], written: [200, 600]});
  var prompts = sample.pickWeighted(PROMPT_COUNTS);
  for (let prompt = 0; prompt < prompts; prompt++) {
    t += seconds(20, 420);
    let command = prompt > 0 && sample.chance(0.12) ? sample.pickWeighted(SLASH_COMMANDS) : null;
    event("user_prompt", command ? {command_name: command, prompt_length: String(command.length + 1)} :
                                   {prompt_length: String(sample.integer(25, 1800))});
    if (command === "clear" || command === "model") continue;
    let skill = null;
    if (sample.chance(0.05)) {
      skill = sample.pick(SKILLS);
      t += seconds(1, 3);
      event("skill_activated", {skill_name: skill});
    }
    let steps = command === "commit" ? 2 : sample.pickWeighted(STEP_COUNTS);
    for (let step = 0; step < steps; step++) {
      let tokens = apiRequest(model, mainSource, {context: context, output: [80, 3200], written: [1500, 16000],
                                                  speed: speed, skill: skill});
      context += tokens.cacheCreation + tokens.output;
      if (step === 0 && sample.chance(0.12)) subagent("Explore", "claude-haiku-5-5");
      if (step === 0 && sample.chance(0.07)) subagent("general-purpose", model);
      if (step < steps - 1) {
        let calls = sample.pickWeighted([[1, 60], [2, 25], [3, 15]]);
        for (let call = 0; call < calls; call++) toolCall(sample.pickWeighted(CLAUDE_TOOLS));
      }
    }
    t += seconds(1, 3);
    event("assistant_response", {model: model, query_source: mainSource,
                                 response_length: String(sample.integer(80, 4000))});
    // Claude Code compacts the conversation when its context nears the limit, or on /compact.
    if (context > 180000 || command === "compact") {
      let compactionStart = t;
      apiRequest(model, "compact", {context: context, output: [2500, 7000], written: [500, 2000], speed: speed});
      let after = sample.integer(18000, 32000);
      event("compaction", {pre_tokens: String(context), post_tokens: String(after),
                           duration_ms: String(t - compactionStart)});
      context = after;
    }
  }
}

// The Codex tools, and the share of its tool calls which the automatic approval review checks.
var CODEX_TOOLS = [["exec_command", 62], ["apply_patch", 24], ["view_image", 2], ["web_search", 4], ["mcp", 8]];
var CODEX_MCP_TOOLS = [[["github", "get_pull_request"], 50], [["github", "list_issues"], 30], [["postgres", "query"], 20]];
var CODEX_TOOL_DURATIONS = {exec_command: [0.2, 40], apply_patch: [0.05, 0.5], view_image: [0.05, 0.3],
                            web_search: [1.5, 7], mcp: [0.4, 6]};

// The events of one Codex session from `startMs`: the codex-tui CLI, the codex_vscode extension, or
// codex exec.
function codexSession(developer, client, startMs, options) {
  var originator = {"codex-tui": "codex-tui", "codex-vscode": "codex_vscode", "codex-exec": "codex_exec"}[client];
  var base = {
    service_name: client === "codex-exec" ? "codex_exec" : "codex-app-server",
    originator: originator,
    terminal_type: client === "codex-tui" ? developer.terminal : "unknown",
    conversation_id: sample.uuid(),
    user_email: developer.email
  };
  var model = options.model || sample.pickWeighted([["gpt-6.2-sol", 70], ["gpt-6.2-astra", 20], ["gpt-6.1-terra", 10]]);
  var effort = sample.pickWeighted([["medium", 55], ["high", 35], ["low", 10]]);
  var serviceTier = sample.chance(0.1) ? "priority" : null;
  var t = startMs, context = sample.integer(16000, 30000);

  function event(name, attributes) {
    emit(t, "", Object.assign({}, base, attributes, {event_name: `codex.${name}`, event_timestamp: iso(t)}));
  }

  function response(responseModel, responseContext, output) {
    t += sample.integer(1500, 5000) + output * sample.integer(10, 20);
    if (sample.chance(0.005)) {
      event("sse_event", {model: responseModel, event_kind: "response.failed", success: "false"});
      t += seconds(2, 8);
    }
    var cached = Math.round(responseContext * sample.integer(82, 96) / 100);
    var attributes = {
      model: responseModel, model_reasoning_effort: effort, event_kind: "response.completed",
      input_token_count: String(responseContext + sample.integer(50, 3000)), cached_token_count: String(cached),
      cache_write_token_count: "0", output_token_count: String(output),
      reasoning_token_count: String(Math.round(output * sample.integer(20, 60) / 100))
    };
    if (serviceTier) attributes.service_tier = serviceTier;
    event("sse_event", attributes);
  }

  function toolCall() {
    var toolName = sample.pickWeighted(CODEX_TOOLS), mcpServer = "";
    if (toolName === "mcp") {
      var mcpTool = sample.pickWeighted(CODEX_MCP_TOOLS);
      mcpServer = mcpTool[0];
      toolName = mcpTool[1];
    }
    if (toolName === "exec_command" && client !== "codex-exec") {
      if (sample.chance(0.12)) response("codex-auto-review", sample.integer(3000, 8000), sample.integer(20, 200));
      if (sample.chance(0.03)) {
        t += seconds(2, 20);
        event("tool_decision", {tool_name: toolName, decision: "denied", source: "User"});
        return;
      }
    }
    var range = CODEX_TOOL_DURATIONS[mcpServer ? "mcp" : toolName];
    var duration = sample.integer(range[0] * SECOND_MS, range[1] * SECOND_MS);
    t += duration;
    event("tool_result", {tool_name: toolName, mcp_server: mcpServer, success: String(!sample.chance(0.04)),
                          duration_ms: String(duration)});
  }

  var prompts = options.prompts || sample.pickWeighted(PROMPT_COUNTS);
  for (let prompt = 0; prompt < prompts; prompt++) {
    t += seconds(20, 420);
    event("user_prompt", {prompt_length: String(sample.integer(25, 1500))});
    let steps = options.steps || sample.pickWeighted(STEP_COUNTS);
    for (let step = 0; step < steps; step++) {
      let output = sample.integer(80, 2800);
      response(model, context, output);
      context += output + sample.integer(1500, 12000);
      if (step < steps - 1) {
        let calls = sample.pickWeighted([[1, 70], [2, 20], [3, 10]]);
        for (let call = 0; call < calls; call++) toolCall();
      }
    }
    // Codex compacts the conversation itself when its context nears the limit.
    if (context > 200000) context = sample.integer(15000, 30000);
  }
}

// The hours of the day a developer starts a session, with a dip at lunch.
function startHour(developer) {
  var hours = [];
  for (let offset = 0; offset < 10; offset++) {
    hours.push([developer.startHour + offset, offset === 4 ? 4 : (offset < 2 || offset > 7 ? 7 : 12)]);
  }
  return sample.pickWeighted(hours);
}

for (let daysAgo = HISTORY_DAYS; daysAgo >= 1; daysAgo--) {
  let dayMs = TODAY_MS - daysAgo * DAY_MS;
  let weekday = new Date(dayMs).getUTCDay();
  let weekend = weekday === 0 || weekday === 6;
  // The team uses the coding agents more and more over the months.
  let growth = 0.8 + 0.4 * (1 - daysAgo / HISTORY_DAYS);
  DEVELOPERS.forEach((developer) => {
    if (daysAgo > developer.since || !sample.chance(weekend ? 0.08 : 0.88)) return;
    // A developer takes a month to make the coding agents part of the daily work.
    let ramp = Math.min(1, (developer.since - daysAgo) / 30);
    let mean = developer.sessions * growth * (0.4 + 0.6 * ramp) * (weekend ? 0.5 : 1);
    let sessions = Math.max(1, Math.round(mean * (0.4 + sample.random() * 1.2)));
    let clients = developer.clients.filter((client) => !/^codex/.test(client[0]) || daysAgo <= developer.codexSince);
    for (let session = 0; session < sessions; session++) {
      let client = sample.pickWeighted(clients);
      let startMs = dayMs + startHour(developer) * HOUR_MS + sample.integer(0, HOUR_MS - 1);
      if (/^codex/.test(client)) codexSession(developer, client, startMs, {});
      else claudeSession(developer, client, startMs);
    }
  });
  // The nightly codex exec job which updates the data pipeline documentation, run as Diego.
  if (daysAgo <= 60) {
    codexSession(NIGHTLY_JOB_DEVELOPER, "codex-exec", dayMs + 2 * HOUR_MS + sample.integer(0, 5 * MINUTE_MS),
                 {model: "gpt-6.1-terra", prompts: 1, steps: sample.integer(6, 14)});
  }
}

Object.keys(linesByPartEnd).forEach((partEnd) => {
  var streams = linesByPartEnd[partEnd];
  if (streams.length >= 5000) throw new Error(`More than the query limit of lines end at ${partEnd}`);
  mock.get(QUERY_RANGE_PATH, {params: {end: partEnd, since: `${PART_MS}ms`},
                              json: {status: "success", data: {resultType: "streams", result: streams}}});
});
