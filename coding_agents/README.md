# Coding agents usage analytics in eazyBI

Imports the [OpenTelemetry events](https://code.claude.com/docs/en/monitoring-usage) of
[Claude Code](https://claude.com/claude-code) and of [Codex](https://developers.openai.com/codex) into
eazyBI as a cube named **Coding Agents**. You can then report on how your team uses its coding agents:
the sessions and prompts of every user, the model API requests with their tokens and cost, the tool
calls with their failures and rejections, the subagent runs and the skills — by user, repository, day,
hour, model, client and terminal.

The events are read from [Grafana Loki](https://grafana.com/oss/loki/), through the Loki data source
of a [Grafana](https://grafana.com/oss/grafana/) instance, with a Grafana service account token. It
works with a self-hosted Grafana and Loki and with Grafana Cloud. The events of GitHub Copilot are not
imported yet.

When you do not have Loki yet, [Grafana and Loki setup](doc/grafana_loki_setup.md) describes an example server
which collects the events of Claude Code and Codex with Docker Compose.

## Collecting the events in Loki

### Claude Code

Claude Code exports its events with the OpenTelemetry protocol (OTLP) when telemetry is enabled, for
example in the managed settings of your organization:

```sh
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_LOGS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_ENDPOINT=<the OTLP endpoint of Loki or of your collector>
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <token of the endpoint>
```

The events have to reach Loki through its native OTLP endpoint (`/otlp/v1/logs`, Loki 3.0 or later
with `allow_structured_metadata: true`, or the OTLP endpoint of Grafana Cloud), directly or through
an OpenTelemetry Collector or Grafana Alloy with an `otlphttp` exporter. Loki then keeps the
resource attributes as labels (`service_name`) and the event attributes as structured metadata,
with the dots of their names replaced by underscores (`session.id` is `session_id`), which is how
the import reads them. The text of every log line is the event name, `claude_code.api_request`.

These optional settings add more to the cube:

| Setting | Adds |
|---|---|
| `OTEL_LOG_TOOL_DETAILS=1` | the MCP server and tool names of the MCP tool calls, when Loki keeps the `tool_parameters` attribute. It also logs the Bash commands and the tool input, so decide whether you want that. |
| `OTEL_METRICS_INCLUDE_VERSION=true` | the Claude Code version of every event (not imported yet) |
| `OTEL_METRICS_INCLUDE_REPOSITORY=true` | the git repository of every event, from the `origin` remote of the working directory (Claude Code 2.1.269 or later) |

The prompt and response texts are not imported, only their lengths. Leave `OTEL_LOG_USER_PROMPTS`
and `OTEL_LOG_ASSISTANT_RESPONSES` off, or drop the `prompt` and `response` attributes in Loki with
the `drop` action of its `otlp_config`, if you do not want Loki to store them.

### Codex

Codex exports its events with the `[otel]` table of its `~/.codex/config.toml` (Codex ignores it in the
`.codex/config.toml` of a project), which the Codex CLI and the VS Code extension read. An
organization can enforce it with the `[otel]` table of the Codex `requirements.toml`.

```toml
[otel]
environment = "production"
log_user_prompt = false
log_agent_responses = false

[otel.exporter.otlp-http]
endpoint = "<the OTLP logs endpoint of Loki or of your collector, ending with /v1/logs>"
protocol = "binary"

[otel.exporter.otlp-http.headers]
Authorization = "Bearer <token of the endpoint>"
```

Unlike Claude Code, the endpoint is the full address of the logs, with `/v1/logs`. The service name of
the Codex events is `codex-app-server` for the CLI and the VS Code extension and `codex_exec` for
`codex exec`. A Codex line has no text, its event name is in the `event_name` attribute
(`codex.sse_event`).

Codex always logs the arguments and up to 2 KB of the output of every tool call — shell commands,
patches with the changed code, and what they printed — in the `arguments` and `output` attributes of
`codex.tool_result`, and no Codex setting turns them off. The import does not read them; drop them in
Loki with the `drop` action of its `otlp_config` if you do not want Loki to store them.

## Getting the Grafana service account token

The import reads the events with the token of a Grafana service account. A Grafana organization
admin creates it:

1. Sign in to Grafana and open **Administration > Users and access > Service accounts**.
2. Click **Add service account**, name it (for example `eazyBI Coding Agents`), select the
   **Viewer** role and click **Create**.
3. Click **Add service account token**, set an expiration date, and click **Generate token**.
4. Copy the token, which starts with `glsa_`. Grafana shows it only once.

A Viewer can query every data source in Grafana by default. When your Grafana restricts the data
source permissions (Grafana Enterprise and Grafana Cloud), give the service account the **Query**
permission on the Loki data source in its **Permissions** tab.

Before the token expires, add a new token to the same service account and enter it in the source
application. An import with a token which Grafana no longer accepts ends as unauthorized. When a reverse proxy in front of Grafana allows only some paths of the data source
proxy, it has to allow `GET` requests to `/api/org` and to
`/api/datasources/proxy/uid/<UID>/loki/api/v1/labels` and `.../query_range`.

## Connecting to Grafana

| Field | Value |
|---|---|
| Grafana URL | the address of Grafana, for example `https://grafana.example.com` or `https://<stack>.grafana.net` |
| Grafana service account token | the token from above |
| Loki data source UID | the UID at the end of the address of the Loki data source settings page, **Connections > Data sources > Loki**: `/connections/datasources/edit/<UID>` |
| Log selector | the LogQL stream selector of the Claude Code and Codex events, `{service_name=~"claude-code.*\|codex.*"}` by default, optionally followed by filters, for example `{service_name=~"claude-code.*\|codex.*"} \| user_email!~".+@contractor.example.com"` |

Testing the connection checks the token, then the data source, then a query with the log selector.

A filter of the log selector selects the events by their own attributes, before the import learns
their users. A Claude Code event which names no email, for example of Claude Code signed in with an API
key, is counted for the user of its session or installation, so a filter which keeps only some emails
(`user_email=~".+@example.com"`) leaves it out with its tokens and cost. Leave users out with a negative
filter (`user_email!~"..."`), which keeps the events without an email.

Add another source application of the same type for another Grafana or Loki data source. All of
them import into the same Coding Agents cube.

## Import options

| Option | Default | Effect |
|---|---|---|
| Import from | empty | the first day (`YYYY-MM-DD`, UTC) whose events the first import reads; empty reads every event Loki still retains, at most 390 days back |

The first import reads the events one day at a time. A later import reads the events since the
previous one, and reads the last 30 minutes before it again, for the events which Loki ingested
late. Reading an event again replaces its row and does not add a second one. The events of the last
2 minutes are left to the next import. The import can be scheduled hourly.

After you change the Grafana URL, the Loki data source UID or the log selector, the next import
reads the events again from the Import from day, or from the oldest event, like the first import.
The events which the new log selector does not select any more stay in eazyBI until a full reimport.

Loki keeps the events only for its retention period. The events which the retention removed stay in
eazyBI, but **a full reimport removes them**, because it can not read them again.

The import queries the events of every 2 hours of a day in parallel, 3 queries at a time, and one
Loki query reads at most 5000 events. When the `max_entries_limit_per_query` of your Loki is lower
(it is 5000 by default), enter a lower limit in the advanced settings of the source application, for
example `query_limit = 1000`. To put less load on Loki, lower the parallel queries with
`max_concurrent_requests = 1`. A Loki query may cover at most 30 days, the default
`max_query_length` of Loki, so do not set a shorter `max_query_length`.

## What is imported

Of the Claude Code events, the import reads these ones. It does not request the hook, plugin, MCP
server connection and settings events, which are more than half of the exported lines.

| Event | Measures |
|---|---|
| `api_request` | API requests, Input tokens, Output tokens, Cache read tokens, Cache creation tokens, Cost USD, API duration seconds |
| `api_error`, `api_refusal` | API errors, API refusals |
| `tool_result` | Tool calls, Tool calls succeeded, Tool calls failed, Tool duration seconds, Tool input size, Tool result size |
| `tool_decision` (rejections only) | Tool calls rejected |
| `user_prompt` | User prompts, Slash commands, Prompt characters |
| `assistant_response` | Assistant responses, Response characters |
| `subagent_completed` | Subagent runs, Subagent duration seconds, Subagent tokens, Subagent tool uses |
| `compaction` | Compactions, Compaction duration seconds, Tokens before compaction, Tokens after compaction |
| `skill_activated` | Skill activations |

Of the Codex events, the import reads these ones. It does not request the model list requests
(`codex.api_request`), the connection and startup events, and the other kinds of `codex.sse_event`, such
as the text deltas.

| Event | Measures |
|---|---|
| `codex.sse_event` of the `response.completed` kind | API requests, Input tokens, Output tokens, Cache read tokens, Cache creation tokens, Reasoning tokens, Cost USD |
| `codex.sse_event` of the `response.failed` kind, or failed | API errors |
| `codex.tool_result` | Tool calls, Tool calls succeeded, Tool calls failed, Tool duration seconds |
| `codex.tool_decision` (the decisions which did not approve the call) | Tool calls rejected |
| `codex.user_prompt` | User prompts, Prompt characters |

The input tokens of Codex include the cached ones. The import counts them as the Cache read tokens and
the rest as the Input tokens, as Claude Code counts them, so that Total tokens and Cache hit rate mean
the same for both. The output tokens of Codex include its reasoning tokens. The short warm-up requests
which Codex makes when a session starts are model requests too.

A tool which the model calls from a Codex code mode script is logged twice, as the `exec` call of the
script and as the called tool (`exec_command`, `apply_patch`); only the called tool is imported. A shell
command which exits with an error is a succeeded tool call, as Codex logs it. Codex logs no API duration
(Average API duration seconds is the average of the Claude Code requests), no tool input and result
sizes, no decision source of an approved tool call, no subagent, skill, query source or repository of
its events.

### Cost of the Codex requests

Codex logs the tokens of a model request but not its cost. The import computes it from the tokens and
the [OpenAI API prices](https://developers.openai.com/api/docs/pricing) of the model, in USD per 1M tokens
of the input, the cached input and the output, which the app holds for the GPT models that Codex uses
(the prices of November 2026). A cache write costs 1.25 times the input of the GPT-6 and GPT-5.6 models.
The requests of the Fast mode (the `priority` service tier) have the Fast prices. The long context
prices of more than 272K input tokens are not applied. The automatic approval review model of a
session signed in with ChatGPT (`codex-auto-review`) has no API price, so it is priced as
`gpt-5.6-luna`, which Codex reviews with when it is signed in with an API key. For a session signed
in with a ChatGPT plan the cost is what the same requests would have cost with the API, not what the
plan costs.

A request of a model without a price has no cost, and the import warns which models those were. Add
their prices, or replace the prices of the app, with the `model_prices` advanced setting of the source
application. An entry names the model and its `input`, `cached_input` and `output` prices in USD per
1M tokens, optionally its Fast prices (`fast_input`, `fast_cached_input` and `fast_output`, all three
or none) and the price of a cache write as a multiple of the input price (`cache_write_multiplier`,
1 when it is not given). An entry replaces all the prices of a model of the app, so a model without
Fast prices in its entry prices its Fast mode requests with its standard prices. A model id also
matches its dated snapshots (`gpt-6-astra-2026-08-01`). Run a full reimport to change the cost of the
imported requests.

```toml
model_prices = [
  {model = "gpt-oss-120b", input = 0.1, cached_input = 0.01, output = 0.5},
  {model = "gpt-6-astra", input = 10, cached_input = 1, output = 50, fast_input = 20, fast_cached_input = 2, fast_output = 100, cache_write_multiplier = 1.25}
]
```

### Users and sessions

A user is identified by the email of the Claude account (`user_email`), and named by the words of
the email (`janis.berzins@example.com` is Janis Berzins). An event which names no email is counted
for the user whom the other events of its session or of its account (`user_account_uuid`) name.
Only an account whose email no event names is shown as **Account** and the start of its uuid.

Claude Code signed in with an API key instead of a Claude account names no user at all, only the
anonymous id of its installation (`user_id`). Its events are counted for the user whom the other
events of the same installation name, unless they name two users. The import learns this one day at a
time: the days imported before the installation named a second user stay counted for the first one,
also after a full reimport.

When no event of the import names the user of a session or of an installation, the import searches
Loki for an event of the last 30 days which does, at most 200 times for each imported day. An event
whose user is still not found is counted for the **(unknown user)** member, and the import log says
how many such events there were. When a search fails, the import still imports the events of that day
without searching any more of their users, and warns how many of them are counted for the
**(unknown user)** member until a full reimport.

Claude Code starts a new session when the user clears the conversation.

A Codex user is identified by the email of the ChatGPT account (`user_email`), which Codex names on every
event of a session signed in with ChatGPT. A Codex session signed in with an API key names no user and is
counted for the **(unknown user)** member. A Codex conversation (`conversation_id`) is a session.

## Cube

Dimensions:

- **Time**, **Week Day** and **Hour**: when the event happened, in the Time dimension time zone.
- **User**: the Claude or ChatGPT account, with its Email property.
- **Coding Agent**: Agent (Claude Code, Codex) → Client (Claude Code CLI, Claude Code Desktop, Codex CLI,
  Codex VS Code, Codex Exec) → Terminal (`iTerm.app`, `vscode`, `tmux`, `non-interactive` for the Agent
  SDK and headless sessions of Claude Code, …). The terminal of the Codex VS Code extension and of
  `codex exec` is `(none)`.
- **Repository**: Owner → Repository (`example/web-app`, with its URL property): the git repository
  the session worked in. The sessions outside a git repository with an `origin` remote, and all
  events without `OTEL_METRICS_INCLUDE_REPOSITORY=true`, are the `(none)` member.
- **Model**: Family (Claude Opus, Claude Sonnet, Claude Haiku, Claude Fable, GPT Astra, GPT Sol,
  GPT Terra, GPT Luna, GPT Mini, …, GPT for a GPT model of no family, Other) → Model. A Claude model with
  the 1M token context window is its own member.
- **Query Source**: Category → Query source. The categories are Main thread (`repl_main_thread`,
  `sdk`), Subagent (`agent:builtin:Explore`, `agent:custom`, …) and Auxiliary (session titles, prompt
  suggestions, summaries, compactions).
- **Subagent**, **Skill**, **MCP Server**, **Plugin**: what the cost of a model request is
  attributed to, `(none)` for the requests of no subagent, skill, MCP server or plugin.
- **Effort** and **Speed** of the model requests: the reasoning effort and the service tier of Codex.
- **Tool**: Tool type (Built-in, MCP) → Tool. Without the tool details (`OTEL_LOG_TOOL_DETAILS`) all
  MCP tools are the one `mcp_tool` member.
- **Tool Status**: Status (Succeeded, Failed, Rejected) → Error type.
- **Decision Source**: who allowed or rejected the tool call: the permission configuration, or the user
  once or permanently.
- **Command**: the slash command of a user prompt.

Each measure group is linked to the dimensions its events have. For example, the model request
measures are empty for a Tool member, and the tool call measures are empty for a Model member.

Calculated measures: Total tokens, Cache hit rate, Average cost per API request, Cost per session,
Cost per user prompt, Cost per user, User prompts per session, Average API duration seconds,
Average tool duration seconds, Tool failure rate and Tool rejection rate.

**Sessions** and **Users** count the sessions and the users with model requests, each once. Users
counts the **(unknown user)** member as one user too. The cube has no dimension of the sessions.

The sample reports in the **Samples Coding Agents** folder, and their **Coding agents usage**
dashboard, show the cost and the tokens over time, the usage by user, by repository, by model, by
query source and by coding agent, the tool calls by tool and the prompts by hour.
